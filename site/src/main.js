import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { PointCloudLayer } from '@deck.gl/layers';
import { COORDINATE_SYSTEM } from '@deck.gl/core';

// ============================================================
// EASY VISUAL & MAP TUNING VARIABLES (Edit these & run .\push)
// ============================================================
const ATLAS_TUNING = {
  defaultExtent: { center: [72.85135, 19.28457], zoom: 11.62, pitch: 0, bearing: 0 }, // matches site-config.json so there is no angled-to-top jump
  buildingColor: '#dfd8cc',
  buildingOpacity: 0.92,
  buildingEdgeColor: '#111827',
  buildingEdgeOpacity: 0.72,
  buildingEdgeWidthMin: 0.35,
  buildingEdgeWidthMax: 0.95,
  lightIntensity: 0.38,
  lensRadiusPx: 110,
  pointCloudMinZoom: 15.5,
  githubRepo: 'ankush-chandran/TAP',
  configPathInRepo: 'site/public/data/site-config.json'
};

const STORAGE_KEY = 'atlas_site_config_v12';
const GH_TOKEN_KEY = 'atlas_gh_token';
const EDIT_ACCESS_KEY = 'tap_editor_unlocked';

const FONT_STACKS = {
  sans: "'Inter', system-ui, sans-serif",
  mono: "ui-monospace, SFMono-Regular, Menlo, monospace",
  serif: "Georgia, 'Times New Roman', serif"
};

const VIEW_PRESETS = {
  ortho:       { pitch: 0, bearing: 0, zoom: 16.2 },
  axo:         { pitch: 58, bearing: -35, zoom: 16.5 },
  perspective: { pitch: 74, bearing: 18, zoom: 17.0 }
};

// =========================================================
// 0. EDITOR ACCESS GATE (Hidden from visitors by default)
// Unlock via ?edit=1 in URL or Ctrl+Shift+E on keyboard
// =========================================================
function setEditorAccess(unlocked) {
  document.body.classList.toggle('can-edit', unlocked);
  try {
    if (unlocked) sessionStorage.setItem(EDIT_ACCESS_KEY, '1');
    else sessionStorage.removeItem(EDIT_ACCESS_KEY);
  } catch { /* ignore */ }
  if (!unlocked && editMode) {
    closeAllPopovers();
    editMode = false;
    document.body.classList.remove('edit-mode');
    document.getElementById('orb-edit')?.classList.remove('active');
  }
}

(() => {
  const params = new URLSearchParams(window.location.search);
  const urlUnlock = params.has('edit') && params.get('edit') !== '0' && params.get('edit') !== 'false';
  const sessionUnlock = sessionStorage.getItem(EDIT_ACCESS_KEY) === '1';
  if (urlUnlock || sessionUnlock) setEditorAccess(true);
})();

window.addEventListener('keydown', e => {
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'e') {
    e.preventDefault();
    const next = !document.body.classList.contains('can-edit');
    setEditorAccess(next);
    showToast(next ? 'Editor unlocked' : 'Editor hidden');
  }
});

// =========================================================
// 1. CONFIG & STATE (Includes Per-Button Layer Rules)
// =========================================================
let savedConfig = { extent: null, styles: {}, dataOverrides: {}, modeLayerRules: {} };
try {
  const local = localStorage.getItem(STORAGE_KEY);
  if (local) savedConfig = { extent: null, styles: {}, dataOverrides: {}, modeLayerRules: {}, ...JSON.parse(local) };
} catch { /* ignore */ }

let workingConfig = structuredClone(savedConfig);
let editMode = false;
let hasUnsavedChanges = false;
let repoDataLoaded = false;

// ---- Loading helpers (start fetching immediately, never wait on the basemap) ----
const sleep = ms => new Promise(r => setTimeout(r, ms));
function safeStep(label, fn) {
  try { fn(); } catch (err) { console.error(`[Atlas] ${label} failed:`, err); }
}
async function fetchBody(url, kind = 'json', timeoutMs = 20000, missingLabel = 'File missing') {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const bust = `${url}${url.includes('?') ? '&' : '?'}v=${Date.now()}`;
    const res = await fetch(bust, { cache: 'no-store', signal: ctrl.signal });
    if (!res.ok) throw new Error(`${missingLabel} (${res.status})`);
    return kind === 'buffer' ? await res.arrayBuffer() : await res.json();
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s`);
    throw err;
  } finally { clearTimeout(timer); }
}

// Kick off the repo config download right now (before the map even exists)
const repoConfigPromise = fetchBody('./data/site-config.json', 'json', 8000, 'site-config.json missing').catch(() => null);
let repoConfigApplied = false;
let userMovedCamera = false;
let styleReady = false;

function applyRepoConfig(repoCfg) {
  if (repoConfigApplied || !repoCfg) return false;
  repoConfigApplied = true;
  savedConfig = {
    extent: savedConfig.extent || repoCfg.extent || null,
    styles: { ...(repoCfg.styles || {}), ...(savedConfig.styles || {}) },
    dataOverrides: { ...(repoCfg.dataOverrides || {}), ...(savedConfig.dataOverrides || {}) },
    modeLayerRules: { ...(repoCfg.modeLayerRules || {}), ...(savedConfig.modeLayerRules || {}) }
  };
  workingConfig = structuredClone(savedConfig);
  if (workingConfig.extent && !userMovedCamera) safeStep('camera jump', () => map.jumpTo(workingConfig.extent));
  return true;
}

// Apply styles -> (re)build all layers -> apply styles again. Safe to call any number of times.
function requestRebuild() {
  if (!styleReady || !repoDataLoaded) return;
  safeStep('apply saved styles', applyAllSavedStyles);
  safeStep('rebuild collections', rebuildDynamicCollections);
  safeStep('apply saved styles', applyAllSavedStyles);
}

// If the config arrives after the data, re-apply it
repoConfigPromise.then(cfg => { if (applyRepoConfig(cfg)) requestRebuild(); });

// =========================================================
// 2. MAP + ARCHITECTURAL SKETCH STYLE + DECK.GL OVERLAY
// =========================================================
const startCam = workingConfig.extent || ATLAS_TUNING.defaultExtent;
const map = new maplibregl.Map({
  container: 'map',
  style: 'https://tiles.openfreemap.org/styles/liberty',
  center: startCam.center,
  zoom: startCam.zoom,
  pitch: startCam.pitch,
  bearing: startCam.bearing,
  antialias: true
});

const deckOverlay = new MapboxOverlay({ interleaved: false, layers: [] });
map.addControl(deckOverlay);

const northNeedle = document.getElementById('north-needle');
const syncNorthNeedle = () => { northNeedle.style.transform = `rotate(${-map.getBearing()}deg)`; };
map.on('rotate', syncNorthNeedle);
map.on('load', syncNorthNeedle);
document.getElementById('btn-north').addEventListener('click', () => map.easeTo({ bearing: 0, duration: 500 }));

const infoModalBg = document.getElementById('info-modal-bg');
document.getElementById('btn-info').addEventListener('click', () => infoModalBg.classList.add('show'));
document.getElementById('btn-close-info').addEventListener('click', () => infoModalBg.classList.remove('show'));
infoModalBg.addEventListener('click', e => { if (e.target === infoModalBg) infoModalBg.classList.remove('show'); });

function getZoomScale() { return Math.max(0.22, Math.min(1.12, (map.getZoom() - 9.2) * 0.165)); }
function getTooltipZoomScale() { return Math.max(0.82, Math.min(1.18, 0.72 + (map.getZoom() - 10) * 0.065)); }
function syncZoomScale() {
  document.documentElement.style.setProperty('--zoom-scale', getZoomScale().toFixed(3));
  document.documentElement.style.setProperty('--tt-zoom-scale', getTooltipZoomScale().toFixed(3));
}
map.on('zoom', syncZoomScale);
map.on('load', syncZoomScale);

// =========================================================
// 3. DATA COLLECTIONS, MUTED THESIS THEMES, POINT CLOUDS & STYLES
// =========================================================
function defaultLayerStyle(color = '#2563eb', extra = {}) {
  return {
    fillColor: color, fillOpacity: 0.28,
    lineColor: color, lineWidth: 3.5, lineOpacity: 0.9, lineDash: 'solid',
    pointColor: color, pointRadius: 5, pointScale: 1.0, dotSize: 14,
    pointOpacity: 0.95, pointStrokeColor: '#ffffff', pointStrokeWidth: 1.5,
    labelField: 'name', clipToLens: false, showTooltip: true,
    tooltipFields: ['name', 'description'],
    ttTheme: 'dark', ttFont: 'sans', ttFontSize: 12, ttBoxWidth: 230, ttPadding: 8, ttRadius: 10, ttDelay: 1.0,
    clickZoom: null, clickPitch: null, clickBearing: null,
    lensSaturation: 1.15,
    thesisDotSize: 15, thesisOpacity: 0.54, thesisRadialSpread: 88, thesisPulseSpeed: 3.2, thesisLinkRadius: 270,
    pcPointSize: 2.5, pcSparseness: 1, pcSaturation: 1.0, pcMinZoom: ATLAS_TUNING.pointCloudMinZoom,
    clipVolumeType: 'none', clipSizeX: 120, clipSizeY: 120, clipSizeZ: 120, clipRadius: 80, clipHeight: 120,
    ...extra
  };
}

const PLACE_DUMMY_GEOJSON = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { name: 'Mira Road Station Spine', description: 'Axonometric View', _color: '#f43f5e', _viewType: 'axo', _cam: { center: [72.8568, 19.2813], zoom: 16.5, pitch: 58, bearing: -40 } }, geometry: { type: 'Point', coordinates: [72.8568, 19.2813] } },
    { type: 'Feature', properties: { name: 'Kashimira Highway Node', description: 'Ortho Top View', _color: '#f59e0b', _viewType: 'ortho', _cam: { center: [72.8765, 19.2805], zoom: 15.8, pitch: 0, bearing: 0 } }, geometry: { type: 'Point', coordinates: [72.8765, 19.2805] } },
    { type: 'Feature', properties: { name: 'Shanti Park Precinct', description: 'Perspective View', _color: '#8b5cf6', _viewType: 'perspective', _cam: { center: [72.8645, 19.2782], zoom: 16.8, pitch: 72, bearing: 20 } }, geometry: { type: 'Point', coordinates: [72.8645, 19.2782] } },
    { type: 'Feature', properties: { name: 'Creek & Mangrove Edge', description: 'Axonometric View', _color: '#14b8a6', _viewType: 'axo', _cam: { center: [72.8485, 19.2865], zoom: 15.6, pitch: 58, bearing: -35 } }, geometry: { type: 'Point', coordinates: [72.8485, 19.2865] } }
  ]
};

// Restrained 3-tone muted architectural palette (+ graphite fallback)
const THESIS_THEMES = [
  { id: 'living',  label: 'Living & Domesticity', color: '#b56e57', keywords: ['housing', 'residential', 'res-comm', 'modular', 'home', 'domestic', 'chawl', 'co-living', 'hospitality'] },
  { id: 'civic',   label: 'Civic & Public',       color: '#5b768e', keywords: ['public realm', 'public', 'institutional', 'sports', 'healthcare', 'health', 'medical', 'civic', 'market', 'cultural', 'educational'] },
  { id: 'ecology', label: 'Ecology & Systems',    color: '#62816f', keywords: ['ecological', 'ecology', 'agricultural', 'agro', 'water', 'creek', 'mangrove', 'wetland', 'landscape', 'nature', 'infrastructure', 'mobility', 'transit', 'station', 'commute', 'highway', 'rail', 'metro', 'transport'] }
];
const THESIS_FALLBACK = { id: 'unclassified', label: 'Other', color: '#6b7280' };

function pickProp(props, candidates, fallback = '') {
  if (!props) return fallback;
  const mapLower = Object.fromEntries(Object.entries(props).map(([k, v]) => [k.trim().toLowerCase(), v]));
  for (const key of candidates) {
    const val = mapLower[key];
    if (val != null && String(val).trim() !== '') return String(val).trim();
  }
  return fallback;
}

function resolveThesisMeta(props) {
  const student     = pickProp(props, ['student name', 'student_name', 'student', 'author', 'name'], 'Thesis Student');
  const topic       = pickProp(props, ['thesis title', 'thesis_title', 'topic', 'title', 'project'], 'Untitled Thesis');
  const description = pickProp(props, ['description', 'abstract', 'summary', 'brief', 'desc'], '');
  const location    = pickProp(props, ['location', 'site', 'place', 'area', 'precinct'], '');
  const rawCategory = pickProp(props, ['category', 'theme', 'domain', 'typology'], '');

  const primaryText = rawCategory.toLowerCase();
  const contextText = `${rawCategory} ${topic} ${description}`.toLowerCase();

  let matched = THESIS_THEMES.find(t => t.keywords.some(kw => primaryText.includes(kw)));
  let inferred = false;
  if (!matched) {
    matched = THESIS_THEMES.find(t => t.keywords.some(kw => contextText.includes(kw)));
    inferred = Boolean(matched);
  }
  return { student, topic, description, location, rawCategory: rawCategory || 'Uncategorized', theme: matched || THESIS_FALLBACK, inferred };
}

let repoGeojsonItems = [];
let repoPointCloudItems = [];
const pointCloudRevealedByClick = new Map();

const lensCollections = { place: [PLACE_DUMMY_GEOJSON], networks: [], school: [] };
const schoolThesisCollections = [];
const fnftpCollections = [];

const lensLayerStyles = {
  place:    defaultLayerStyle('#f43f5e', { showTooltip: false, ttFontSize: 11, ttPadding: 5, lensSaturation: 1.15 }),
  networks: defaultLayerStyle('#6366f1', { showTooltip: true, lensSaturation: 1.15 }),
  school:   defaultLayerStyle('#0f172a', { showTooltip: true, lensSaturation: 1.1, thesisDotSize: 15, thesisOpacity: 0.54, thesisRadialSpread: 88, thesisPulseSpeed: 3.2, thesisLinkRadius: 270 }),
  fnftp:    defaultLayerStyle('#f87171', { showTooltip: true, tooltipFields: ['name', 'description'], dotSize: 14, lensSaturation: 1.15 })
};

const layerMetaMap = new Map();
const baselineIds = [];

function getLayerRuleForMode(modeKey, layerId) {
  const custom = workingConfig.modeLayerRules?.[modeKey]?.[layerId];
  if (custom === 'off' || custom === 'lens' || custom === 'always') return custom;
  const info = layerMetaMap.get(layerId);
  if (modeKey === 'baseline') {
    if (!info || !info.visible) return 'off';
    return info.style.clipToLens ? 'lens' : 'always';
  }
  return 'off';
}

function setLayerRuleForMode(modeKey, layerId, rule) {
  if (!workingConfig.modeLayerRules[modeKey]) workingConfig.modeLayerRules[modeKey] = {};
  workingConfig.modeLayerRules[modeKey][layerId] = rule;
  if (modeKey === 'baseline') {
    const info = layerMetaMap.get(layerId);
    if (info) {
      info.visible = rule !== 'off';
      info.style.clipToLens = rule === 'lens';
      workingConfig.styles[layerId] = { ...info.style };
    }
  }
  hasUnsavedChanges = true;
  renderBaselineOrbit();
  syncBaselineLensVisibility();
}

function syncLensFeatureSaturation() {
  const activeMode = state.lensMode;
  const sat = activeMode && lensLayerStyles[activeMode]?.lensSaturation != null ? lensLayerStyles[activeMode].lensSaturation : 1.1;
  document.documentElement.style.setProperty('--lens-feature-saturation', sat);
}

function adjustColorSaturation(r, g, b, satFactor) {
  const sat = Number(satFactor ?? 1.0);
  if (Math.abs(sat - 1.0) < 0.01) return [r, g, b, 225];
  const gray = 0.299 * r + 0.587 * g + 0.114 * b;
  return [
    Math.max(0, Math.min(255, Math.round(gray + (r - gray) * sat))),
    Math.max(0, Math.min(255, Math.round(gray + (g - gray) * sat))),
    Math.max(0, Math.min(255, Math.round(gray + (b - gray) * sat))),
    225
  ];
}

function isPointInsideVolume(x, y, z, vol) {
  if (!vol || !vol.clipVolumeType || vol.clipVolumeType === 'none') return true;
  if (vol.clipVolumeType === 'cube') { const h = (Number(vol.clipSizeX) || 120) / 2; return Math.abs(x) <= h && Math.abs(y) <= h && Math.abs(z) <= h; }
  if (vol.clipVolumeType === 'cuboid') { return Math.abs(x) <= (Number(vol.clipSizeX) || 120) / 2 && Math.abs(y) <= (Number(vol.clipSizeY) || 120) / 2 && Math.abs(z) <= (Number(vol.clipSizeZ) || 120) / 2; }
  if (vol.clipVolumeType === 'sphere') return Math.hypot(x, y, z) <= (Number(vol.clipRadius) || 80);
  if (vol.clipVolumeType === 'cylinder') return Math.hypot(x, y) <= (Number(vol.clipRadius) || 80) && Math.abs(z) <= (Number(vol.clipHeight) || 120) / 2;
  return true;
}

function getActiveVolumeSpec(item) {
  const ov = workingConfig.dataOverrides?.[item.id] || {};
  const lensStyle = lensLayerStyles[getEffectiveTarget(item)] || {};
  return {
    clipVolumeType: ov.clipVolumeType || lensStyle.clipVolumeType || 'none',
    clipSizeX: ov.clipSizeX ?? lensStyle.clipSizeX ?? 120,
    clipSizeY: ov.clipSizeY ?? lensStyle.clipSizeY ?? 120,
    clipSizeZ: ov.clipSizeZ ?? lensStyle.clipSizeZ ?? 120,
    clipRadius: ov.clipRadius ?? lensStyle.clipRadius ?? 80,
    clipHeight: ov.clipHeight ?? lensStyle.clipHeight ?? 120
  };
}

function parsePlyBuffer(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const decoder = new TextDecoder();
  let headerEnd = -1;
  for (let i = 0; i < Math.min(bytes.length - 10, 8192); i++) {
    if (
      bytes[i] === 101 && bytes[i + 1] === 110 && bytes[i + 2] === 100 && bytes[i + 3] === 95 &&
      bytes[i + 4] === 104 && bytes[i + 5] === 101 && bytes[i + 6] === 97 && bytes[i + 7] === 100 &&
      bytes[i + 8] === 101 && bytes[i + 9] === 114
    ) {
      let nl = i + 10;
      while (nl < bytes.length && bytes[nl] !== 10) nl++;
      headerEnd = nl + 1;
      break;
    }
  }
  if (headerEnd === -1) return null;

  const lines = decoder.decode(bytes.slice(0, headerEnd)).split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const isAscii = lines.some(l => l.includes('format ascii'));
  let vertexCount = 0, inVertexElement = false;
  const props = [];

  for (const line of lines) {
    if (line.startsWith('element ')) {
      const parts = line.split(/\s+/);
      inVertexElement = parts[1] === 'vertex';
      if (inVertexElement) vertexCount = Number(parts[2]) || 0;
    } else if (inVertexElement && line.startsWith('property ')) {
      const parts = line.split(/\s+/);
      props.push({ type: parts[1].toLowerCase(), name: parts[parts.length - 1].toLowerCase() });
    }
  }
  if (!vertexCount) return null;

  const xIdx = props.findIndex(p => p.name === 'x'), yIdx = props.findIndex(p => p.name === 'y'), zIdx = props.findIndex(p => p.name === 'z');
  const rIdx = props.findIndex(p => p.name === 'red' || p.name === 'r');
  const gIdx = props.findIndex(p => p.name === 'green' || p.name === 'g');
  const bIdx = props.findIndex(p => p.name === 'blue' || p.name === 'b');
  const hasColor = rIdx !== -1 && gIdx !== -1 && bIdx !== -1;

  const normalizeColor = (val, type) => {
    if (!Number.isFinite(val)) return 128;
    if ((type === 'float' || type === 'float32' || type === 'double' || type === 'float64') && val >= 0 && val <= 1) return Math.max(0, Math.min(255, Math.round(val * 255)));
    return Math.max(0, Math.min(255, Math.round(val)));
  };

  const rawPositions = [], rawColors = [];
  if (isAscii) {
    const bodyLines = decoder.decode(bytes.slice(headerEnd)).split(/\r?\n/);
    let pCount = 0;
    for (const raw of bodyLines) {
      if (pCount >= vertexCount) break;
      const tok = raw.trim().split(/\s+/);
      if (tok.length <= Math.max(xIdx, yIdx, zIdx)) continue;
      const vx = Number(tok[xIdx]), vy = Number(tok[yIdx]), vz = zIdx !== -1 ? Number(tok[zIdx]) : 0;
      if (!Number.isFinite(vx) || !Number.isFinite(vy) || !Number.isFinite(vz)) continue;
      rawPositions.push(vx, vy, vz);
      if (hasColor) rawColors.push(normalizeColor(Number(tok[rIdx]), props[rIdx].type), normalizeColor(Number(tok[gIdx]), props[gIdx].type), normalizeColor(Number(tok[bIdx]), props[bIdx].type));
      pCount++;
    }
  } else {
    const bodyByteLength = bytes.byteLength - headerEnd;
    if (bodyByteLength <= 0) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset + headerEnd, bodyByteLength);
    const typeSize = t => (t === 'uchar' || t === 'uint8' || t === 'char' || t === 'int8') ? 1 : (t === 'short' || t === 'int16' || t === 'ushort' || t === 'uint16') ? 2 : (t === 'double' || t === 'float64') ? 8 : 4;
    const offsets = [];
    let stride = 0;
    for (const p of props) { offsets.push(stride); stride += typeSize(p.type); }
    const readVal = (byteOff, type) => {
      if (type === 'float' || type === 'float32') return view.getFloat32(byteOff, true);
      if (type === 'double' || type === 'float64') return view.getFloat64(byteOff, true);
      if (type === 'uchar' || type === 'uint8') return view.getUint8(byteOff);
      if (type === 'char' || type === 'int8') return view.getInt8(byteOff);
      if (type === 'short' || type === 'int16') return view.getInt16(byteOff, true);
      if (type === 'ushort' || type === 'uint16') return view.getUint16(byteOff, true);
      if (type === 'int' || type === 'int32') return view.getInt32(byteOff, true);
      return view.getUint32(byteOff, true);
    };
    for (let i = 0; i < vertexCount; i++) {
      const base = i * stride;
      if (base + stride > view.byteLength) break;
      const vx = xIdx !== -1 ? readVal(base + offsets[xIdx], props[xIdx].type) : 0;
      const vy = yIdx !== -1 ? readVal(base + offsets[yIdx], props[yIdx].type) : 0;
      const vz = zIdx !== -1 ? readVal(base + offsets[zIdx], props[zIdx].type) : 0;
      if (!Number.isFinite(vx) || !Number.isFinite(vy) || !Number.isFinite(vz)) continue;
      rawPositions.push(vx, vy, vz);
      if (hasColor) rawColors.push(
        normalizeColor(readVal(base + offsets[rIdx], props[rIdx].type), props[rIdx].type),
        normalizeColor(readVal(base + offsets[gIdx], props[gIdx].type), props[gIdx].type),
        normalizeColor(readVal(base + offsets[bIdx], props[bIdx].type), props[bIdx].type)
      );
    }
  }

  const total = Math.floor(rawPositions.length / 3);
  if (!total) return null;
  const step = Math.max(1, Math.floor(total / 5000));
  const xs = [], ys = [], zs = [];
  for (let i = 0; i < total; i += step) { xs.push(rawPositions[i * 3]); ys.push(rawPositions[i * 3 + 1]); zs.push(rawPositions[i * 3 + 2]); }
  xs.sort((a, b) => a - b); ys.sort((a, b) => a - b); zs.sort((a, b) => a - b);
  const mid = Math.floor(xs.length / 2);
  const cx = xs[mid], cy = ys[mid], cz = zs[mid];

  const filteredPos = [], filteredCol = [];
  for (let i = 0; i < total; i++) {
    const px = rawPositions[i * 3], py = rawPositions[i * 3 + 1], pz = rawPositions[i * 3 + 2];
    if (Math.hypot(px - cx, py - cy) > 2000 || Math.abs(pz - cz) > 2000) continue;
    filteredPos.push(px, py, pz);
    if (hasColor) filteredCol.push(rawColors[i * 3], rawColors[i * 3 + 1], rawColors[i * 3 + 2]);
  }
  const count = Math.floor(filteredPos.length / 3);
  return count ? { positions: new Float32Array(filteredPos), colors: hasColor ? new Uint8Array(filteredCol) : null, count } : null;
}

function syncDeckPointClouds() {
  const deckLayers = [];
  const currentZoom = map.getZoom();

  for (const { item, parsedCloud } of repoPointCloudItems) {
    if (!parsedCloud || !parsedCloud.count || !item.anchor) continue;
    const ov = workingConfig.dataOverrides?.[item.id] || {};
    const lensStyle = lensLayerStyles[getEffectiveTarget(item)] || {};
    const minZoom = Number(ov.pcMinZoom ?? lensStyle.pcMinZoom ?? ATLAS_TUNING.pointCloudMinZoom);
    if (!pointCloudRevealedByClick.get(item.id) || currentZoom < minZoom) continue;

    const sparseness = Math.max(1, Math.min(20, Number(ov.pcSparseness ?? lensStyle.pcSparseness ?? 1)));
    const sat = Number(ov.pcSaturation ?? lensStyle.pcSaturation ?? 1.0);
    const ptSize = Number(ov.pcPointSize ?? lensStyle.pcPointSize ?? 2.5);
    const vol = getActiveVolumeSpec(item);
    const hex = ov.color || item.color || '#7c3aed';
    const baseR = parseInt(hex.slice(1, 3), 16) || 124, baseG = parseInt(hex.slice(3, 5), 16) || 58, baseB = parseInt(hex.slice(5, 7), 16) || 237;

    const outPos = [], outCol = [];
    for (let i = 0; i < parsedCloud.count; i += sparseness) {
      const px = parsedCloud.positions[i * 3], py = parsedCloud.positions[i * 3 + 1], pz = parsedCloud.positions[i * 3 + 2];
      if (!isPointInsideVolume(px, py, pz, vol)) continue;
      outPos.push(px, py, pz);
      const rgba = adjustColorSaturation(
        parsedCloud.colors ? parsedCloud.colors[i * 3] : baseR,
        parsedCloud.colors ? parsedCloud.colors[i * 3 + 1] : baseG,
        parsedCloud.colors ? parsedCloud.colors[i * 3 + 2] : baseB,
        sat
      );
      outCol.push(rgba[0], rgba[1], rgba[2], rgba[3]);
    }
    if (!outPos.length) continue;
    const posArr = new Float32Array(outPos), colArr = new Uint8Array(outCol);

    deckLayers.push(new PointCloudLayer({
      id: `pc-${item.id}`,
      data: { length: Math.floor(posArr.length / 3) },
      coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS,
      coordinateOrigin: [Number(item.anchor.longitude), Number(item.anchor.latitude), Number(item.anchor.altitude || 0)],
      getPosition: (_, { index }) => [posArr[index * 3], posArr[index * 3 + 1], posArr[index * 3 + 2]],
      getColor: (_, { index }) => [colArr[index * 4], colArr[index * 4 + 1], colArr[index * 4 + 2], colArr[index * 4 + 3]],
      pointSize: ptSize,
      pickable: true
    }));
  }
  deckOverlay.setProps({ layers: deckLayers });
}

function collectPropertyKeys(collections) {
  const keys = new Set(['name', 'description']);
  const visit = obj => {
    if (!obj) return;
    if (Array.isArray(obj)) { obj.forEach(visit); return; }
    if (obj.type === 'FeatureCollection') (obj.features || []).forEach(visit);
    else if (obj.type === 'Feature' && obj.properties) Object.keys(obj.properties).forEach(k => { if (!k.startsWith('_')) keys.add(k); });
  };
  visit(collections);
  return [...keys];
}

function detectGeometries(geojson) {
  const geom = { poly: false, line: false, point: false };
  const visit = g => {
    if (!g) return;
    if (g.type === 'FeatureCollection') (g.features || []).forEach(visit);
    else if (g.type === 'Feature') visit(g.geometry);
    else if (g.type === 'GeometryCollection') (g.geometries || []).forEach(visit);
    else if (g.type === 'Polygon' || g.type === 'MultiPolygon') geom.poly = true;
    else if (g.type === 'LineString' || g.type === 'MultiLineString') geom.line = true;
    else if (g.type === 'Point' || g.type === 'MultiPoint') geom.point = true;
  };
  visit(geojson);
  return geom;
}

function applyTooltipBoxStyle(el, s) {
  el.classList.remove('tt-theme-dark', 'tt-theme-light', 'tt-theme-glass', 'tt-theme-minimal');
  el.classList.add('tt-box', `tt-theme-${s.ttTheme || 'dark'}`);
  el.style.setProperty('--tt-size', `${s.ttFontSize ?? 12}px`);
  el.style.setProperty('--tt-width', `${s.ttBoxWidth ?? 230}px`);
  el.style.setProperty('--tt-pad', `${s.ttPadding ?? 8}px`);
  el.style.setProperty('--tt-radius', `${s.ttRadius ?? 10}px`);
  el.style.setProperty('--tt-font', FONT_STACKS[s.ttFont || 'sans'] || FONT_STACKS.sans);
}

// =========================================================
// 4. BASELINE GEOJSON LAYERS (Per-Mode Visibility & Lens Scope)
// =========================================================
const tooltipEl = document.getElementById('attr-tooltip');
const outsideFilterEl = document.getElementById('outside-lens-filter');
let ttTimer = null, ttActiveKey = null, ttPos = { x: 0, y: 0 };

function renderTooltipNow(props, style) {
  const rows = (style.tooltipFields || [])
    .filter(k => props && props[k] != null && String(props[k]).trim() !== '')
    .map(k => `<div class="tt-row"><span class="tt-key">${k}:</span>${props[k]}</div>`).join('');
  if (!rows) { tooltipEl.style.display = 'none'; return; }
  applyTooltipBoxStyle(tooltipEl, style);
  tooltipEl.innerHTML = rows;
  tooltipEl.style.display = 'block';
  tooltipEl.style.left = `${ttPos.x + 14}px`;
  tooltipEl.style.top = `${ttPos.y + 14}px`;
}

function showAttrTooltip(x, y, props, style, key = 'default') {
  ttPos = { x, y };
  if (tooltipEl.style.display === 'block' && ttActiveKey === key) { tooltipEl.style.left = `${x + 14}px`; tooltipEl.style.top = `${y + 14}px`; return; }
  if (ttActiveKey !== key) {
    clearTimeout(ttTimer); tooltipEl.style.display = 'none'; ttActiveKey = key;
    const delayMs = Math.max(0, Number(style.ttDelay ?? 1.0) * 1000);
    if (delayMs === 0) renderTooltipNow(props, style);
    else ttTimer = setTimeout(() => { if (ttActiveKey === key) renderTooltipNow(props, style); }, delayMs);
  }
}

function hideAttrTooltip() { clearTimeout(ttTimer); ttTimer = null; ttActiveKey = null; tooltipEl.style.display = 'none'; }

function addStyledGeoJson(id, title, geojson, baseColor, { initialVis = 'visible', namespace = 'baseline' } = {}) {
  const srcId = `src-${id}`;
  if (map.getSource(srcId)) {
    const existing = layerMetaMap.get(id);
    if (existing) { existing.title = title; existing.rawGeojson = geojson; map.getSource(srcId).setData(geojson); applyGeoLayerStyle(id, existing.style); }
    return;
  }
  const geom = detectGeometries(geojson), propKeys = collectPropertyKeys([geojson]);
  const defaultClip = workingConfig.styles.basemap?.clipToLens ?? false;
  const style = { ...defaultLayerStyle(baseColor, { labelField: '', clipToLens: defaultClip, showTooltip: false }), ...(workingConfig.styles[id] || {}) };

  map.addSource(srcId, { type: 'geojson', data: geojson });
  const subLayerIds = [];

  if (geom.poly) {
    map.addLayer({ id: `${srcId}-fill`, type: 'fill', source: srcId, filter: ['==', '$type', 'Polygon'], layout: { visibility: initialVis }, paint: { 'fill-color': style.fillColor, 'fill-opacity': style.fillOpacity } });
    map.addLayer({ id: `${srcId}-poly-outline`, type: 'line', source: srcId, filter: ['==', '$type', 'Polygon'], layout: { visibility: initialVis }, paint: { 'line-color': style.lineColor, 'line-opacity': style.lineOpacity } });
    subLayerIds.push(`${srcId}-fill`, `${srcId}-poly-outline`);
  }
  if (geom.line) {
    map.addLayer({ id: `${srcId}-line`, type: 'line', source: srcId, filter: ['==', '$type', 'LineString'], layout: { visibility: initialVis, 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': style.lineColor, 'line-opacity': style.lineOpacity } });
    subLayerIds.push(`${srcId}-line`);
  }
  if (geom.point) {
    map.addLayer({ id: `${srcId}-pt`, type: 'circle', source: srcId, filter: ['==', '$type', 'Point'], layout: { visibility: initialVis }, paint: { 'circle-color': style.pointColor, 'circle-opacity': style.pointOpacity, 'circle-stroke-color': style.pointStrokeColor } });
    map.addLayer({
      id: `${srcId}-label`, type: 'symbol', source: srcId, filter: ['==', '$type', 'Point'],
      layout: { visibility: initialVis === 'visible' && style.labelField ? 'visible' : 'none', 'text-field': style.labelField ? ['get', style.labelField] : '', 'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10, 14, 12, 17, 14], 'text-offset': [0, 1.2], 'text-anchor': 'top' },
      paint: { 'text-color': '#0f172a', 'text-halo-color': '#f6f5f0', 'text-halo-width': 1.5 }
    });
    subLayerIds.push(`${srcId}-pt`, `${srcId}-label`);
    map.on('mousemove', `${srcId}-pt`, e => {
      const info = layerMetaMap.get(id);
      if (!info?.style.showTooltip || !e.features?.[0]) { hideAttrTooltip(); return; }
      showAttrTooltip(e.originalEvent.clientX, e.originalEvent.clientY, e.features[0].properties, info.style, `${id}-${JSON.stringify(e.features[0].geometry.coordinates)}`);
    });
    map.on('mouseleave', `${srcId}-pt`, hideAttrTooltip);
  }

  layerMetaMap.set(id, { id, title, namespace, srcId, geom, propKeys, rawGeojson: geojson, style, subLayerIds, visible: initialVis === 'visible' });
  applyGeoLayerStyle(id, style);
}

function applyGeoLayerStyle(id, s) {
  const info = layerMetaMap.get(id);
  if (!info) return;
  info.style = s;
  const dash = s.lineDash === 'dashed' ? [4, 3] : s.lineDash === 'dotted' ? [1, 2] : [1, 0];
  const lw = Number(s.lineWidth), pr = Number(s.pointRadius), sw = Number(s.pointStrokeWidth), ts = Number(s.ttFontSize ?? 12);
  const zoomLineW = ['interpolate', ['linear'], ['zoom'], 10, Math.max(0.4, lw * 0.22), 13, Math.max(0.8, lw * 0.55), 15, lw, 17.5, lw * 1.45];
  const zoomPtR   = ['interpolate', ['linear'], ['zoom'], 10, Math.max(1.2, pr * 0.25), 13, Math.max(2.2, pr * 0.55), 15, pr, 17.5, pr * 1.4];
  const zoomSw    = ['interpolate', ['linear'], ['zoom'], 10, sw * 0.3, 15, sw];
  const zoomTxt   = ['interpolate', ['linear'], ['zoom'], 11, Math.max(9, ts * 0.85), 14.5, ts, 17.5, ts * 1.15];

  if (map.getLayer(`${info.srcId}-fill`)) { map.setPaintProperty(`${info.srcId}-fill`, 'fill-color', s.fillColor); map.setPaintProperty(`${info.srcId}-fill`, 'fill-opacity', Number(s.fillOpacity)); }
  if (map.getLayer(`${info.srcId}-poly-outline`)) { map.setPaintProperty(`${info.srcId}-poly-outline`, 'line-color', s.lineColor); map.setPaintProperty(`${info.srcId}-poly-outline`, 'line-width', zoomLineW); map.setPaintProperty(`${info.srcId}-poly-outline`, 'line-opacity', Number(s.lineOpacity)); map.setPaintProperty(`${info.srcId}-poly-outline`, 'line-dasharray', dash); }
  if (map.getLayer(`${info.srcId}-line`)) { map.setPaintProperty(`${info.srcId}-line`, 'line-color', s.lineColor); map.setPaintProperty(`${info.srcId}-line`, 'line-width', zoomLineW); map.setPaintProperty(`${info.srcId}-line`, 'line-opacity', Number(s.lineOpacity)); map.setPaintProperty(`${info.srcId}-line`, 'line-dasharray', dash); }
  if (map.getLayer(`${info.srcId}-pt`)) { map.setPaintProperty(`${info.srcId}-pt`, 'circle-color', s.pointColor); map.setPaintProperty(`${info.srcId}-pt`, 'circle-radius', zoomPtR); map.setPaintProperty(`${info.srcId}-pt`, 'circle-opacity', Number(s.pointOpacity)); map.setPaintProperty(`${info.srcId}-pt`, 'circle-stroke-color', s.pointStrokeColor); map.setPaintProperty(`${info.srcId}-pt`, 'circle-stroke-width', zoomSw); }
  if (map.getLayer(`${info.srcId}-label`)) {
    map.setLayoutProperty(`${info.srcId}-label`, 'visibility', info.visible && Boolean(s.labelField) ? 'visible' : 'none');
    map.setLayoutProperty(`${info.srcId}-label`, 'text-size', zoomTxt);
    if (s.labelField) map.setLayoutProperty(`${info.srcId}-label`, 'text-field', ['get', s.labelField]);
  }
  syncBaselineLensVisibility();
}

function setGeoLayerVisibility(id, visible) {
  const info = layerMetaMap.get(id);
  if (!info) return;
  info.visible = visible;
  setLayerRuleForMode('baseline', id, visible ? (info.style.clipToLens ? 'lens' : 'always') : 'off');
}

function getAllCoordsFromGeometry(geom, out = []) {
  if (!geom) return out;
  if (geom.type === 'Point') { if (Array.isArray(geom.coordinates) && typeof geom.coordinates[0] === 'number') out.push(geom.coordinates); }
  else if (Array.isArray(geom.coordinates)) {
    const walk = arr => { if (!Array.isArray(arr)) return; if (typeof arr[0] === 'number' && typeof arr[1] === 'number') out.push(arr); else arr.forEach(walk); };
    walk(geom.coordinates);
  }
  return out;
}

function doesFeatureTouchLens(feat, radiusPx) {
  if (state.mouseX < 0 || state.mouseY < 0) return false;
  const g = feat?.type === 'Feature' ? feat.geometry : feat;
  const coords = getAllCoordsFromGeometry(g);
  if (!coords.length) return false;
  for (const c of coords) {
    const pt = map.project(c);
    if (Math.hypot(pt.x - state.mouseX, pt.y - state.mouseY) <= radiusPx) return true;
  }
  if (g?.type === 'Polygon' || g?.type === 'MultiPolygon') {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const c of coords) { const pt = map.project(c); if (pt.x < minX) minX = pt.x; if (pt.y < minY) minY = pt.y; if (pt.x > maxX) maxX = pt.x; if (pt.y > maxY) maxY = pt.y; }
    if (state.mouseX >= minX - radiusPx && state.mouseX <= maxX + radiusPx && state.mouseY >= minY - radiusPx && state.mouseY <= maxY + radiusPx) return true;
  }
  return false;
}

function syncOutsideCutout(lensVisible) {
  if (lensVisible && state.mouseX >= 0 && state.mouseY >= 0) {
    document.documentElement.style.setProperty('--lens-x', `${state.mouseX}px`);
    document.documentElement.style.setProperty('--lens-y', `${state.mouseY}px`);
    document.documentElement.style.setProperty('--lens-r', `${ATLAS_TUNING.lensRadiusPx}px`);
    outsideFilterEl.classList.add('has-cutout');
  } else {
    outsideFilterEl.classList.remove('has-cutout');
  }
}

function syncBaselineLensVisibility() {
  const activeModeKey = state.lensMode || 'baseline';
  const anyClippedInBaseline = activeModeKey === 'baseline' && state.showBaseline && baselineIds.some(id => getLayerRuleForMode('baseline', id) === 'lens');

  if (state.lensMode === null) {
    const showBaseLens = anyClippedInBaseline && state.mouseX >= 0 && state.mouseY >= 0;
    if (showBaseLens) {
      lensEl.style.display = 'block'; lensEl.style.left = `${state.mouseX}px`; lensEl.style.top = `${state.mouseY}px`; lensHint.textContent = 'Sweep to reveal baseline';
    } else lensEl.style.display = 'none';
    syncOutsideCutout(showBaseLens);
  }

  baselineIds.forEach(id => {
    const info = layerMetaMap.get(id), src = map.getSource(info?.srcId);
    if (!info || !src) return;

    const rule = activeModeKey === 'baseline'
      ? (state.showBaseline ? getLayerRuleForMode('baseline', id) : 'off')
      : getLayerRuleForMode(activeModeKey, id);

    if (rule === 'off') {
      info.subLayerIds.forEach(lid => { if (map.getLayer(lid)) map.setLayoutProperty(lid, 'visibility', 'none'); });
      return;
    }

    if (rule === 'always' || state.mouseX < 0 || state.mouseY < 0) {
      if (info.rawGeojson) src.setData(info.rawGeojson);
      info.subLayerIds.forEach(lid => { if (map.getLayer(lid)) map.setLayoutProperty(lid, 'visibility', lid.endsWith('-label') ? (info.style.labelField ? 'visible' : 'none') : 'visible'); });
      return;
    }

    const raw = info.rawGeojson, feats = raw?.type === 'FeatureCollection' ? raw.features || [] : raw ? [raw] : [];
    const visibleFeats = feats.filter(f => doesFeatureTouchLens(f, ATLAS_TUNING.lensRadiusPx));
    src.setData({ type: 'FeatureCollection', features: visibleFeats });
    info.subLayerIds.forEach(lid => {
      if (map.getLayer(lid)) map.setLayoutProperty(lid, 'visibility', lid.endsWith('-label') ? (visibleFeats.length && info.style.labelField ? 'visible' : 'none') : (visibleFeats.length ? 'visible' : 'none'));
    });
  });
}

function applyBasemapStyle(bm) {
  if (!bm) return;
  if (bm.opacity != null) document.documentElement.style.setProperty('--map-opacity', bm.opacity);
  if (bm.brightness != null) document.documentElement.style.setProperty('--map-brightness', bm.brightness);
  if (bm.saturation != null) document.documentElement.style.setProperty('--map-saturation', bm.saturation);
  if (bm.lensSaturation != null) document.documentElement.style.setProperty('--lens-saturation', bm.lensSaturation);
  if (bm.lensSize != null) {
    document.documentElement.style.setProperty('--lens-size', `${bm.lensSize}px`);
    ATLAS_TUNING.lensRadiusPx = Number(bm.lensSize) / 2;
    document.documentElement.style.setProperty('--lens-r', `${ATLAS_TUNING.lensRadiusPx}px`);
  }
  if (bm.edgeScale != null && map.getLayer('atlas-building-ink-edges')) {
    const k = Number(bm.edgeScale);
    map.setPaintProperty('atlas-building-ink-edges', 'line-width', ['interpolate', ['linear'], ['zoom'], 13, ATLAS_TUNING.buildingEdgeWidthMin * k, 16, ATLAS_TUNING.buildingEdgeWidthMax * k]);
  }
  syncBaselineLensVisibility();
}

function applyAllSavedStyles() {
  layerMetaMap.forEach((info, id) => { if (workingConfig.styles[id]) applyGeoLayerStyle(id, { ...info.style, ...workingConfig.styles[id] }); });
  ['place', 'networks', 'school', 'fnftp'].forEach(k => { if (workingConfig.styles[k]) lensLayerStyles[k] = { ...lensLayerStyles[k], ...workingConfig.styles[k] }; });
  applyBasemapStyle(workingConfig.styles.basemap);
  syncLensFeatureSaturation();
  renderLensFeatures();
  renderSchoolThesisPoints();
  renderFnftpPoints();
  syncBaselineLensVisibility();
  syncDeckPointClouds();
}

function initMapLayersOnceReady() {
  map.setLight({ anchor: 'viewport', color: '#fffdf8', intensity: ATLAS_TUNING.lightIntensity, position: [1.15, 210, 35] });
  let buildingSource = null, buildingSourceLayer = null;
  for (const layer of map.getStyle().layers || []) {
    const id = layer.id.toLowerCase();
    try {
      if (layer.type === 'background') map.setPaintProperty(layer.id, 'background-color', '#f2f0ea');
      else if (id.includes('water')) { if (layer.type === 'fill') map.setPaintProperty(layer.id, 'fill-color', '#9fc5de'); if (layer.type === 'line') map.setPaintProperty(layer.id, 'line-color', '#7baac9'); }
      else if (id.includes('park') || id.includes('grass') || id.includes('wood') || id.includes('landcover') || id.includes('landuse')) { if (layer.type === 'fill') { map.setPaintProperty(layer.id, 'fill-color', '#b9d4ab'); map.setPaintProperty(layer.id, 'fill-opacity', 0.72); } }
      else if (layer.type === 'line' && (id.includes('road') || id.includes('highway') || id.includes('street') || id.includes('path') || id.includes('rail'))) {
        map.setPaintProperty(layer.id, 'line-color', (id.includes('motorway') || id.includes('trunk') || id.includes('primary')) ? '#c49a6c' : '#c7c5bc');
      } else if (layer.type === 'fill-extrusion' && id.includes('building')) {
        buildingSource = layer.source; buildingSourceLayer = layer['source-layer'];
        map.setPaintProperty(layer.id, 'fill-extrusion-color', ATLAS_TUNING.buildingColor);
        map.setPaintProperty(layer.id, 'fill-extrusion-opacity', ATLAS_TUNING.buildingOpacity);
        map.setPaintProperty(layer.id, 'fill-extrusion-vertical-gradient', true);
      } else if (layer.type === 'fill' && id.includes('building')) {
        if (!buildingSource) { buildingSource = layer.source; buildingSourceLayer = layer['source-layer']; }
        map.setPaintProperty(layer.id, 'fill-color', ATLAS_TUNING.buildingColor);
        map.setPaintProperty(layer.id, 'fill-outline-color', ATLAS_TUNING.buildingEdgeColor);
      } else if (layer.type === 'symbol') {
        map.setPaintProperty(layer.id, 'text-color', '#475569'); map.setPaintProperty(layer.id, 'text-halo-color', '#f2f0ea');
      }
    } catch { /* ignore */ }
  }
  if (buildingSource && buildingSourceLayer && !map.getLayer('atlas-building-ink-edges')) {
    map.addLayer({
      id: 'atlas-building-ink-edges', type: 'line', source: buildingSource, 'source-layer': buildingSourceLayer, minzoom: 13,
      paint: { 'line-color': ATLAS_TUNING.buildingEdgeColor, 'line-width': ['interpolate', ['linear'], ['zoom'], 13, ATLAS_TUNING.buildingEdgeWidthMin, 16, ATLAS_TUNING.buildingEdgeWidthMax], 'line-opacity': ATLAS_TUNING.buildingEdgeOpacity }
    });
  }
}
// Map init is idempotent and does not depend on the heavy 'load' event (which waits for every visible tile).
let initDone = false;
function styleUsable() {
  try { const s = map.getStyle(); return !!(s && Array.isArray(s.layers) && s.layers.length); } catch { return false; }
}
function tryInitMapLayers() {
  if (initDone || !styleUsable()) return;
  initDone = true;
  safeStep('map init', initMapLayersOnceReady);
  styleReady = true;
  safeStep('north needle / zoom scale', () => { syncNorthNeedle(); syncZoomScale(); });
  loadRepoAnnotations();
  requestRebuild();
}
map.on('style.load', tryInitMapLayers);
map.on('styledata', tryInitMapLayers);
map.on('load', tryInitMapLayers);
const initPoll = setInterval(() => { tryInitMapLayers(); if (initDone) clearInterval(initPoll); }, 400);
setTimeout(() => clearInterval(initPoll), 60000);
map.on('error', e => console.warn('[Atlas] Map error:', (e && e.error && e.error.message) || e));
map.on('movestart', e => { if (e && e.originalEvent) userMovedCamera = true; });

// Start downloading layer data immediately; do not wait for the basemap.
loadRepoLayers().catch(err => { console.error('[Atlas] loadRepoLayers crashed:', err); repoDataLoaded = true; requestRebuild(); });

// =========================================================
// 5. AUTO-LOAD REPO LAYERS + SCHOOL SUBTYPE DETECTION
// =========================================================
function getFirstCoord(geojson) {
  const f = geojson.type === 'FeatureCollection' ? geojson.features?.[0] : geojson;
  let c = f?.geometry?.coordinates;
  while (Array.isArray(c) && Array.isArray(c[0])) c = c[0];
  return Array.isArray(c) && typeof c[0] === 'number' ? c : null;
}

function getEffectiveTarget(item) {
  const ov = workingConfig.dataOverrides?.[item.id] || {};
  if (ov.target) return ov.target;
  if (item.format === 'pointcloud') return 'place';
  if (item.namespace === 'places') return 'place';
  if (item.namespace === 'networks') return 'networks';
  if (item.namespace === 'school' || item.namespace === 'thesis' || item.namespace === 'scenarios') return 'school';
  if (item.namespace === 'fnftp') return 'fnftp';
  return 'baseline';
}

function getEffectiveSchoolSubtype(item) {
  const ov = workingConfig.dataOverrides?.[item.id] || {};
  if (ov.subtype && ov.subtype !== 'auto') return ov.subtype;
  const hay = `${item.namespace || ''} ${item.url || ''} ${item.id || ''}`.toLowerCase();
  return hay.includes('thesis') ? 'thesis' : 'studio';
}

function getEffectiveTitle(item) { return workingConfig.dataOverrides?.[item.id]?.title || item.title; }
function getEffectiveViewType(item) { return workingConfig.dataOverrides?.[item.id]?.viewType || item.viewType || 'axo'; }

function buildMarkerCamera(center, viewType, modeKey) {
  const preset = VIEW_PRESETS[viewType] || VIEW_PRESETS.axo;
  const s = lensLayerStyles[modeKey] || {};
  return {
    center,
    zoom: s.clickZoom != null && s.clickZoom !== '' ? Number(s.clickZoom) : preset.zoom,
    pitch: s.clickPitch != null && s.clickPitch !== '' ? Number(s.clickPitch) : preset.pitch,
    bearing: s.clickBearing != null && s.clickBearing !== '' ? Number(s.clickBearing) : preset.bearing
  };
}

function rebuildDynamicCollections() {
  lensCollections.place = [PLACE_DUMMY_GEOJSON];
  lensCollections.networks = [];
  lensCollections.school = [];
  schoolThesisCollections.length = 0;
  fnftpCollections.length = 0;

  for (const { item, geojson } of repoGeojsonItems) {
    if (!geojson) continue;
    const target = getEffectiveTarget(item);
    const title = getEffectiveTitle(item);
    if (target === 'place') lensCollections.place.push(geojson);
    else if (target === 'networks') lensCollections.networks.push(geojson);
    else if (target === 'school') {
      if (getEffectiveSchoolSubtype(item) === 'thesis') schoolThesisCollections.push(geojson);
      else lensCollections.school.push(geojson);
    } else if (target === 'fnftp') fnftpCollections.push(geojson);
    else {
      addStyledGeoJson(item.id, title, geojson, item.color || '#2563eb', { initialVis: 'visible', namespace: item.namespace });
      if (!baselineIds.includes(item.id)) baselineIds.push(item.id);
    }
  }

  for (const { item } of repoPointCloudItems) {
    const target = getEffectiveTarget(item);
    if (target !== 'place' || !item.anchor) continue;
    const title = getEffectiveTitle(item), viewType = getEffectiveViewType(item);
    const coord = [Number(item.anchor.longitude), Number(item.anchor.latitude)];
    lensCollections.place.push({
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: {
          name: title, description: `Point Cloud (${viewType.toUpperCase()})`,
          _color: workingConfig.dataOverrides?.[item.id]?.color || item.color || '#7c3aed',
          _viewType: viewType, _pointCloudId: item.id, _cam: buildMarkerCamera(coord, viewType, 'place')
        },
        geometry: { type: 'Point', coordinates: coord }
      }]
    });
  }

  renderBaselineOrbit();
  renderLensFeatures();
  renderSchoolThesisPoints();
  renderFnftpPoints();
  syncBaselineLensVisibility();
  syncDeckPointClouds();
  renderDataCentreList();
}

function renderBaselineOrbit() {
  const baseOrbit = document.getElementById('baseline-orbit');
  baseOrbit.innerHTML = '';
  if (!baselineIds.length) {
    baseOrbit.innerHTML = '<span style="font-size:10px;color:#64748b;background:#fff;padding:4px 9px;border-radius:999px;">No baseline layers</span>';
    return;
  }
  for (const id of baselineIds) {
    const info = layerMetaMap.get(id);
    if (!info) continue;
    const isOn = getLayerRuleForMode('baseline', id) !== 'off';
    const subBtn = document.createElement('button');
    subBtn.className = `sub-orb ${isOn ? 'on' : ''}`;
    subBtn.textContent = info.title;
    subBtn.addEventListener('click', () => { setGeoLayerVisibility(id, !isOn); });
    const badge = document.createElement('span');
    badge.className = 'edit-badge'; badge.textContent = '✎'; badge.title = `Edit ${info.title}`;
    badge.addEventListener('click', ev => { ev.stopPropagation(); openStyleEditor('geo', id); });
    subBtn.appendChild(badge);
    baseOrbit.appendChild(subBtn);
  }
}

async function loadRepoLayers() {
  const listEl = document.getElementById('repo-layer-list');
  const showErr = html => { if (listEl) listEl.innerHTML = `<span style="color:#dc2626;font-size:11px;">${html}</span>`; };
  repoGeojsonItems = [];
  repoPointCloudItems = [];
  let registry = [];

  try {
    try {
      registry = await fetchBody('./data/layers.json', 'json', 15000, 'Could not load layers.json');
      if (!Array.isArray(registry)) { showErr('layers.json is not an array.'); registry = []; }
    } catch (err) {
      showErr(`${err.message}. Run .\\push.`);
      registry = [];
    }

    const geoItems = registry.filter(i => i && i.url && i.format === 'geojson');
    const cloudItems = registry.filter(i => i && i.url && i.format === 'pointcloud');

    // 1) All GeoJSON files download in parallel
    repoGeojsonItems = await Promise.all(geoItems.map(async item => {
      try {
        const geojson = await fetchBody(item.url, 'json', 30000, 'File missing');
        const coord = getFirstCoord(geojson);
        if (coord && (Math.abs(coord[0]) > 180 || Math.abs(coord[1]) > 90)) return { item, geojson: null, error: 'Wrong CRS (export as EPSG:4326)' };
        return { item, geojson, coord };
      } catch (err) {
        return { item, geojson: null, error: err.message || 'Could not load GeoJSON' };
      }
    }));

    // 2) Give the repo config a brief moment so styles/extent are in place before first render
    await Promise.race([repoConfigPromise.then(cfg => applyRepoConfig(cfg)), sleep(1500)]);

    // 3) Render everything that is not a point cloud right away
    repoDataLoaded = true;
    requestRebuild();
  } catch (err) {
    console.error('[Atlas] Layer loading failed:', err);
    repoDataLoaded = true;
    showErr(`Failed loading layers: ${err.message}`);
    requestRebuild();
  }

  // 4) Point clouds load afterwards in the background, one by one; they can never block the layers above
  for (const item of registry.filter(i => i && i.url && i.format === 'pointcloud')) {
    try {
      const buffer = await fetchBody(item.url, 'buffer', 180000, 'Point cloud missing');
      await sleep(0); // let the UI breathe before the heavy parse
      const parsedCloud = parsePlyBuffer(buffer);
      if (!parsedCloud || !parsedCloud.count) throw new Error('Could not parse PLY vertices');
      if (!item.anchor) throw new Error('Missing georeference anchor (.rsinfo / shift)');
      if (!pointCloudRevealedByClick.has(item.id)) pointCloudRevealedByClick.set(item.id, false);
      repoPointCloudItems.push({ item, parsedCloud });
    } catch (err) {
      repoPointCloudItems.push({ item, parsedCloud: null, error: err.message || 'Could not load point cloud' });
    }
    requestRebuild();
  }
}

// =========================================================
// 6. UNIFIED DISCOVERY LENS (Place, Networks, School) + BEZIER THESIS WEB
// =========================================================
const state = { viewMode: 'axo', showBaseline: true, lensMode: null, activePointKey: null, mouseX: -999, mouseY: -999 };
const webCursor = { x: -999, y: -999 };
let webAnimFrame = null;
let thesisClickFlyDone = false;
let thesisPeakZoom = 0;

function forwardWheelToMap(el) {
  el.addEventListener('wheel', ev => {
    ev.preventDefault();
    map.getCanvas().dispatchEvent(new WheelEvent('wheel', {
      deltaX: ev.deltaX, deltaY: ev.deltaY, deltaZ: ev.deltaZ, deltaMode: ev.deltaMode,
      clientX: ev.clientX, clientY: ev.clientY, ctrlKey: ev.ctrlKey, shiftKey: ev.shiftKey, bubbles: true, cancelable: true
    }));
  }, { passive: false });
}

const lensSvg = document.getElementById('lens-svg');
const thesisWebSvg = document.getElementById('thesis-web-svg');
const lensPointsOverlay = document.getElementById('lens-points-overlay');
const fnftpOverlay = document.getElementById('fnftp-overlay');
const thesisOverlay = document.getElementById('thesis-overlay');
const lensEl = document.getElementById('place-lens');
const lensHint = document.getElementById('lens-hint');

let lensPointEntries = [], fnftpEntries = [], thesisEntries = [];
forwardWheelToMap(lensSvg);

function ringToPath(ring) {
  return ring.map((c, idx) => { const pt = map.project(c); return `${idx === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`; }).join(' ');
}

function renderLensFeatures() {
  lensSvg.innerHTML = '';
  lensPointsOverlay.innerHTML = '';
  lensPointEntries = [];
  hideAttrTooltip();

  if (!['place', 'networks', 'school'].includes(state.lensMode)) {
    lensSvg.style.display = 'none';
    updateLens();
    return;
  }

  const mode = state.lensMode;
  const style = lensLayerStyles[mode];
  const collections = lensCollections[mode] || [];
  lensSvg.style.display = collections.length ? 'block' : 'none';
  if (!collections.length) { updateLens(); return; }

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const zScale = getZoomScale();
  const scaledLineW = Math.max(0.8, Number(style.lineWidth) * zScale);
  const dashAttr = style.lineDash === 'dashed' ? '8 5' : style.lineDash === 'dotted' ? '2 5' : '';
  let idxCounter = 0;

  const processFeature = feat => {
    if (!feat) return;
    if (feat.type === 'FeatureCollection') { (feat.features || []).forEach(processFeature); return; }
    const g = feat.type === 'Feature' ? feat.geometry : feat, props = feat.properties || {};
    if (!g) return;

    const drawPolygon = rings => {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('class', 'lens-poly');
      p.setAttribute('d', rings.map(r => ringToPath(r) + ' Z').join(' '));
      p.setAttribute('fill', style.fillColor); p.setAttribute('fill-opacity', String(style.fillOpacity));
      p.setAttribute('stroke', style.lineColor); p.setAttribute('stroke-width', String(scaledLineW)); p.setAttribute('stroke-opacity', String(style.lineOpacity));
      if (dashAttr) p.setAttribute('stroke-dasharray', dashAttr);
      lensSvg.appendChild(p);
    };

    const drawLine = coords => {
      const d = ringToPath(coords);
      const grp = document.createElementNS(SVG_NS, 'g');
      grp.setAttribute('class', 'lens-line-group'); grp.style.setProperty('--line-w', `${scaledLineW}px`);
      const casing = document.createElementNS(SVG_NS, 'path'); casing.setAttribute('class', 'lens-line-casing'); casing.setAttribute('d', d); casing.setAttribute('stroke-width', String(scaledLineW + 4));
      const main = document.createElementNS(SVG_NS, 'path'); main.setAttribute('class', 'lens-line-main'); main.setAttribute('d', d); main.setAttribute('stroke', style.lineColor); main.setAttribute('stroke-width', String(scaledLineW)); main.setAttribute('stroke-opacity', String(style.lineOpacity));
      if (dashAttr) main.setAttribute('stroke-dasharray', dashAttr);
      const hit = document.createElementNS(SVG_NS, 'path'); hit.setAttribute('class', 'lens-line-hit'); hit.setAttribute('d', d);
      grp.append(casing, main, hit);
      lensSvg.appendChild(grp);
    };

    const drawPoint = coord => {
      const key = `${mode}-${idxCounter++}`;
      const el = document.createElement('div');
      el.className = 'place-node';
      el.style.setProperty('--p-color', props._color || style.pointColor);
      el.style.setProperty('--pt-scale', String(style.pointScale ?? 1.0));
      const lblField = style.labelField, lblText = lblField && props[lblField] != null ? String(props[lblField]) : '';
      const subText = mode === 'place' || mode === 'school' ? (props.description || '') : '';
      const ring = document.createElement('div'); ring.className = 'place-ring'; ring.innerHTML = '<div class="place-core"></div>';
      el.appendChild(ring);
      if (lblText) {
        const card = document.createElement('div'); card.className = 'place-card';
        applyTooltipBoxStyle(card, style);
        card.innerHTML = `${lblText}${subText ? `<small>${subText}</small>` : ''}`;
        el.appendChild(card);
      }
      el.addEventListener('click', ev => {
        ev.stopPropagation();
        state.activePointKey = key;
        if (props._pointCloudId) pointCloudRevealedByClick.set(props._pointCloudId, true);
        const vType = props._viewType || state.viewMode || 'axo';
        const baseCam = props._cam || { center: [coord[0], coord[1]], ...(VIEW_PRESETS[vType] || VIEW_PRESETS.axo) };
        const finalCam = {
          center: baseCam.center || [coord[0], coord[1]],
          zoom: style.clickZoom != null && style.clickZoom !== '' ? Number(style.clickZoom) : baseCam.zoom,
          pitch: style.clickPitch != null && style.clickPitch !== '' ? Number(style.clickPitch) : baseCam.pitch,
          bearing: style.clickBearing != null && style.clickBearing !== '' ? Number(style.clickBearing) : baseCam.bearing
        };
        setViewMode(vType, finalCam);
        syncDeckPointClouds();
        renderDataCentreList();
        updateLens();
      });
      el.addEventListener('mousemove', ev => { if (style.showTooltip) showAttrTooltip(ev.clientX, ev.clientY, props, style, key); });
      el.addEventListener('mouseleave', hideAttrTooltip);
      forwardWheelToMap(el);
      lensPointsOverlay.appendChild(el);
      lensPointEntries.push({ key, coords: coord, el });
    };

    if (g.type === 'Polygon') drawPolygon(g.coordinates);
    else if (g.type === 'MultiPolygon') g.coordinates.forEach(drawPolygon);
    else if (g.type === 'LineString') drawLine(g.coordinates);
    else if (g.type === 'MultiLineString') g.coordinates.forEach(drawLine);
    else if (g.type === 'Point') drawPoint(g.coordinates);
    else if (g.type === 'MultiPoint') g.coordinates.forEach(drawPoint);
  };

  collections.forEach(processFeature);
  updateLens();
}

const THESIS_TAG_OFFSETS = [
  { key: 'topic',       cls: 'tag-title',   angle: -78, mult: 1.05, delay: 0 },
  { key: 'student',     cls: 'tag-student', angle: -18, mult: 1.15, delay: 50 },
  { key: 'rawCategory', cls: 'tag-cat',     angle: 162, mult: 1.08, delay: 95 },
  { key: 'location',    cls: 'tag-loc',     angle: 32,  mult: 1.02, delay: 140 }
];

function renderSchoolThesisPoints() {
  thesisOverlay.innerHTML = '';
  thesisEntries = [];
  if (state.lensMode !== 'school') {
    thesisWebSvg.style.display = 'none';
    thesisWebSvg.innerHTML = '';
    return;
  }

  const style = lensLayerStyles.school;
  const spread = Number(style.thesisRadialSpread ?? 88);
  const baseDur = Number(style.thesisPulseSpeed ?? 3.2);
  let idx = 0;

  const processFeature = feat => {
    if (!feat) return;
    if (feat.type === 'FeatureCollection') { (feat.features || []).forEach(processFeature); return; }
    const g = feat.type === 'Feature' ? feat.geometry : feat, props = feat.properties || {};
    if (!g) return;

    const addThesisNode = coord => {
      const key = `thesis-${idx++}`;
      const meta = resolveThesisMeta(props);
      const el = document.createElement('div');
      el.className = `thesis-node ${meta.theme.id === 'unclassified' ? 'unclassified' : ''}`;
      el.style.setProperty('--t-color', meta.theme.color);
      el.style.setProperty('--t-size', `${style.thesisDotSize ?? 15}px`);
      el.style.setProperty('--t-opacity', String(style.thesisOpacity ?? 0.54));
      el.style.setProperty('--t-radial', `${spread}px`);
      el.style.setProperty('--pulse-delay', `${-(Math.random() * baseDur).toFixed(2)}s`);
      el.style.setProperty('--pulse-dur', `${(baseDur * (0.8 + Math.random() * 0.45)).toFixed(2)}s`);

      const orb = document.createElement('div'); orb.className = 'thesis-orb';
      el.appendChild(orb);

      const tagVectors = [];
      THESIS_TAG_OFFSETS.forEach(cfg => {
        const val = cfg.key === 'location' ? (meta.location || 'Click for brief') : meta[cfg.key];
        const rad = (cfg.angle * Math.PI) / 180;
        const dx = Math.cos(rad) * spread * cfg.mult, dy = Math.sin(rad) * spread * cfg.mult;
        tagVectors.push({ dx, dy });

        const tag = document.createElement('div');
        tag.className = `thesis-tag ${cfg.cls}`;
        tag.textContent = val;
        tag.style.setProperty('--dx', `${dx.toFixed(1)}px`);
        tag.style.setProperty('--dy', `${dy.toFixed(1)}px`);
        tag.style.setProperty('--tag-delay', `${cfg.delay}ms`);
        el.appendChild(tag);
      });

      const detail = document.createElement('div');
      detail.className = 'thesis-detail tt-box';
      detail.innerHTML = `
        <div style="font-weight:700;margin-bottom:3px;font-size:1.05em;">${meta.topic}</div>
        <div style="font-size:0.88em;color:#475569;margin-bottom:6px;text-transform:uppercase;letter-spacing:0.04em;">${meta.student} · ${meta.rawCategory}${meta.location ? ` · ${meta.location}` : ''}</div>
        <div style="font-size:0.92em;line-height:1.48;color:#1e293b;">${meta.description || 'No description provided.'}</div>
      `;
      el.appendChild(detail);

      el.addEventListener('click', ev => {
        ev.stopPropagation();
        const opening = state.activePointKey !== key;
        state.activePointKey = opening ? key : null;
        thesisClickFlyDone = false;
        if (opening) {
          const cam = buildMarkerCamera(coord, state.viewMode || 'axo', 'school');
          map.flyTo({ ...cam, duration: 950 });
          map.once('moveend', () => {
            if (state.activePointKey === key) {
              thesisClickFlyDone = true;
              thesisPeakZoom = map.getZoom();
            }
          });
        }
        updateLens();
      });

      forwardWheelToMap(el);
      thesisOverlay.appendChild(el);
      thesisEntries.push({ key, coords: coord, el, meta, tagVectors, screenX: -999, screenY: -999 });
    };

    if (g.type === 'Point') addThesisNode(g.coordinates);
    else if (g.type === 'MultiPoint') g.coordinates.forEach(addThesisNode);
  };

  schoolThesisCollections.forEach(processFeature);
  startThesisWebLoop();
  updateLens();
}

// Continuous 60fps damped Bezier web renderer: curved leader filaments + proximity category links trailing the mouse
function renderThesisWebFrame() {
  if (state.lensMode !== 'school' || !thesisEntries.length) {
    thesisWebSvg.style.display = 'none';
    thesisWebSvg.innerHTML = '';
    webAnimFrame = null;
    return;
  }

  if (state.mouseX >= 0 && state.mouseY >= 0) {
    if (webCursor.x < 0) { webCursor.x = state.mouseX; webCursor.y = state.mouseY; }
    else { webCursor.x += (state.mouseX - webCursor.x) * 0.14; webCursor.y += (state.mouseY - webCursor.y) * 0.14; }
  }

  thesisWebSvg.style.display = 'block';
  const linkRadius = Number(lensLayerStyles.school.thesisLinkRadius ?? 270);
  const parts = [];
  const nearbyByTheme = new Map();

  for (const entry of thesisEntries) {
    const x = entry.screenX, y = entry.screenY;
    if (x < -100 || y < -100) continue;

    // 1. Curved Bezier leader lines from orb to each typographic tag
    if (entry.el.classList.contains('lensed') || entry.el.classList.contains('is-active')) {
      for (const v of entry.tagVectors) {
        const tx = x + v.dx, ty = y + v.dy;
        const mx = x + v.dx * 0.45, my = y + v.dy * 0.18;
        parts.push(`<path d="M${x.toFixed(1)},${y.toFixed(1)} Q${mx.toFixed(1)},${my.toFixed(1)} ${tx.toFixed(1)},${ty.toFixed(1)}" fill="none" stroke="#0f172a" stroke-width="0.9" stroke-opacity="0.72" />`);
        parts.push(`<circle cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="2" fill="${entry.meta.theme.color}" stroke="#0f172a" stroke-width="0.7" />`);
      }
    }

    if (webCursor.x >= 0 && webCursor.y >= 0) {
      const dist = Math.hypot(x - webCursor.x, y - webCursor.y);
      if (dist <= linkRadius) {
        const tid = entry.meta.theme.id;
        if (!nearbyByTheme.has(tid)) nearbyByTheme.set(tid, []);
        nearbyByTheme.get(tid).push({ entry, dist });
      }
    }
  }

  // 2. Curved Bezier proximity web between same-category theses pulled gently toward the trailing cursor
  nearbyByTheme.forEach(group => {
    if (group.length < 2) return;
    group.sort((a, b) => a.dist - b.dist);
    const activeGroup = group.slice(0, 6);
    const themeColor = activeGroup[0].entry.meta.theme.color;

    for (let i = 0; i < activeGroup.length; i++) {
      const a = activeGroup[i].entry, proxA = 1 - activeGroup[i].dist / linkRadius;
      const cMx = (a.screenX + webCursor.x) / 2, cMy = (a.screenY + webCursor.y) / 2;
      parts.push(`<path d="M${a.screenX.toFixed(1)},${a.screenY.toFixed(1)} L${cMx.toFixed(1)},${cMy.toFixed(1)} L${webCursor.x.toFixed(1)},${webCursor.y.toFixed(1)}" fill="none" stroke="#0f172a" stroke-width="0.65" stroke-dasharray="2 4" stroke-opacity="${(proxA * 0.36).toFixed(2)}" />`);
      for (let j = i + 1; j < activeGroup.length; j++) {
        const b = activeGroup[j].entry, prox = Math.min(proxA, 1 - activeGroup[j].dist / linkRadius);
        const midX = (a.screenX + b.screenX) / 2, midY = (a.screenY + b.screenY) / 2, pull = 0.28 * prox;
        const ctrlX = midX + (webCursor.x - midX) * pull, ctrlY = midY + (webCursor.y - midY) * pull;
        parts.push(`<path d="M${a.screenX.toFixed(1)},${a.screenY.toFixed(1)} Q${ctrlX.toFixed(1)},${ctrlY.toFixed(1)} ${b.screenX.toFixed(1)},${b.screenY.toFixed(1)}" fill="none" stroke="#0f172a" stroke-width="1.05" stroke-opacity="${(0.18 + prox * 0.55).toFixed(2)}" />`);
        parts.push(`<circle cx="${ctrlX.toFixed(1)}" cy="${ctrlY.toFixed(1)}" r="2.2" fill="${themeColor}" fill-opacity="${(0.38 + prox * 0.58).toFixed(2)}" />`);
      }
    }
  });

  thesisWebSvg.innerHTML = parts.join('');
  webAnimFrame = requestAnimationFrame(renderThesisWebFrame);
}

function startThesisWebLoop() {
  if (webAnimFrame) cancelAnimationFrame(webAnimFrame);
  webAnimFrame = requestAnimationFrame(renderThesisWebFrame);
}

function renderFnftpPoints() {
  fnftpOverlay.innerHTML = '';
  fnftpEntries = [];
  if (state.lensMode !== 'fnftp') return;
  const style = lensLayerStyles.fnftp;

  const processFeature = feat => {
    if (!feat) return;
    if (feat.type === 'FeatureCollection') { (feat.features || []).forEach(processFeature); return; }
    const g = feat.type === 'Feature' ? feat.geometry : feat, props = feat.properties || {};
    if (!g) return;

    const addDot = coord => {
      const el = document.createElement('div');
      el.className = 'fnftp-node';
      el.style.setProperty('--fnftp-c', style.pointColor);
      el.style.setProperty('--dot-size', `${style.dotSize ?? 14}px`);
      el.style.setProperty('--dot-opacity', String(style.pointOpacity ?? 0.95));
      el.style.setProperty('--pulse-delay', `${-(Math.random() * 2.8).toFixed(2)}s`);
      el.style.setProperty('--pulse-dur', `${(2.0 + Math.random() * 1.2).toFixed(2)}s`);
      const dot = document.createElement('div'); dot.className = 'fnftp-dot'; el.appendChild(dot);

      const titleField = style.labelField || 'name', titleVal = props[titleField] || props.name || 'FNFTP Point';
      const attrHtml = style.showTooltip
        ? (style.tooltipFields || ['name', 'description']).filter(k => k !== titleField && props[k] != null && String(props[k]).trim() !== '').map(k => `<div class="fn-attr"><strong>${k}:</strong> ${props[k]}</div>`).join('')
        : '';
      const card = document.createElement('div'); card.className = 'fnftp-card';
      applyTooltipBoxStyle(card, style);
      card.innerHTML = `${style.labelField ? `<div class="fn-title">${titleVal}</div>` : ''}${attrHtml}`;
      el.appendChild(card);

      forwardWheelToMap(el);
      fnftpOverlay.appendChild(el);
      fnftpEntries.push({ coords: coord, el });
    };

    if (g.type === 'Point') addDot(g.coordinates);
    else if (g.type === 'MultiPoint') g.coordinates.forEach(addDot);
  };

  fnftpCollections.forEach(processFeature);
  updateLens();
}

function updateLens() {
  const active = state.lensMode !== null;
  lensEl.style.display = active ? 'block' : 'none';
  if (active) { lensEl.style.left = `${state.mouseX}px`; lensEl.style.top = `${state.mouseY}px`; }
  if (active) syncOutsideCutout(true);

  if (state.lensMode === 'fnftp') {
    lensSvg.style.display = 'none';
    let found = false;
    const delayMs = Math.max(0, Number(lensLayerStyles.fnftp.ttDelay ?? 1.0) * 1000);
    fnftpEntries.forEach(({ coords, el }) => {
      const pt = map.project(coords);
      el.style.left = `${pt.x}px`; el.style.top = `${pt.y}px`;
      const inside = Math.hypot(pt.x - state.mouseX, pt.y - state.mouseY) < ATLAS_TUNING.lensRadiusPx;
      if (inside) found = true;
      if (!inside) { clearTimeout(el._fnftpTimer); el._fnftpTimer = null; el.classList.remove('lensed'); }
      else if (!el.classList.contains('lensed') && !el._fnftpTimer) {
        if (delayMs === 0) el.classList.add('lensed');
        else el._fnftpTimer = setTimeout(() => { el._fnftpTimer = null; el.classList.add('lensed'); }, delayMs);
      }
    });
    lensEl.classList.toggle('locked', found); lensEl.classList.remove('warm');
    lensHint.textContent = fnftpEntries.length ? 'Hover FNFTP points with lens' : 'Drop GeoJSONs in data/fnftp/';
    return;
  }

  if (['place', 'networks', 'school'].includes(state.lensMode)) {
    const hasSvgContent = lensCollections[state.lensMode]?.length > 0;
    lensSvg.style.display = hasSvgContent ? 'block' : 'none';
    if (hasSvgContent) {
      lensSvg.style.clipPath = `circle(${ATLAS_TUNING.lensRadiusPx}px at ${state.mouseX}px ${state.mouseY}px)`;
      lensSvg.style.webkitClipPath = `circle(${ATLAS_TUNING.lensRadiusPx}px at ${state.mouseX}px ${state.mouseY}px)`;
    }

    let closestDist = Infinity, foundInside = false;
    lensPointEntries.forEach(({ key, coords, el }) => {
      const pt = map.project(coords);
      el.style.left = `${pt.x}px`; el.style.top = `${pt.y}px`;
      const isActive = state.activePointKey === key;
      el.classList.toggle('is-active', isActive);
      const dist = Math.hypot(pt.x - state.mouseX, pt.y - state.mouseY);
      if (dist < closestDist) closestDist = dist;
      if (dist < ATLAS_TUNING.lensRadiusPx || isActive) { el.classList.add('revealed'); if (dist < ATLAS_TUNING.lensRadiusPx) foundInside = true; }
      else el.classList.remove('revealed');
    });

    if (state.lensMode === 'school') {
      thesisEntries.forEach(entry => {
        const pt = map.project(entry.coords);
        entry.screenX = pt.x; entry.screenY = pt.y;
        entry.el.style.left = `${pt.x}px`; entry.el.style.top = `${pt.y}px`;
        const isActive = state.activePointKey === entry.key;
        entry.el.classList.toggle('is-active', isActive);
        const dist = Math.hypot(pt.x - state.mouseX, pt.y - state.mouseY);
        if (dist < closestDist) closestDist = dist;
        const inside = dist < ATLAS_TUNING.lensRadiusPx;
        entry.el.classList.toggle('lensed', inside);
        if (inside) foundInside = true;
      });
    }

    lensEl.classList.toggle('locked', foundInside);
    lensEl.classList.toggle('warm', !foundInside && closestDist < 260);
    lensHint.textContent = foundInside
      ? (state.lensMode === 'school' ? 'Click node for full brief' : 'Hover & click to explore')
      : `Sweep to reveal ${state.lensMode}`;
  } else {
    lensSvg.style.display = 'none';
  }
}

window.addEventListener('mousemove', e => {
  state.mouseX = e.clientX; state.mouseY = e.clientY;
  if (state.lensMode) updateLens();
  syncBaselineLensVisibility();
});

map.on('move', () => {
  syncZoomScale();
  // Auto-collapse clicked thesis when zooming back out
  if (state.activePointKey && state.activePointKey.startsWith('thesis-') && thesisClickFlyDone) {
    const z = map.getZoom();
    if (z > thesisPeakZoom) thesisPeakZoom = z;
    if (z < thesisPeakZoom - 1.1) {
      state.activePointKey = null;
      thesisClickFlyDone = false;
    }
  }
  if (state.lensMode === 'fnftp') updateLens();
  else if (state.lensMode === 'school') { renderLensFeatures(); updateLens(); }
  else if (state.lensMode) renderLensFeatures();
  syncBaselineLensVisibility();
  syncDeckPointClouds();
});

// =========================================================
// 7. DATA CENTRE LIST RENDERER
// =========================================================
function renderDataCentreList() {
  const listEl = document.getElementById('repo-layer-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  const allEntries = [
    ...repoPointCloudItems.map(e => ({ ...e, kind: 'pointcloud' })),
    ...repoGeojsonItems.map(e => ({ ...e, kind: 'geojson' }))
  ];
  if (!allEntries.length) {
    listEl.innerHTML = '<span style="color:#64748b;font-size:11px;">No files indexed yet. Drop files into data/ folders and run .\\push.</span>';
    return;
  }

  for (const entry of allEntries) {
    const { item, kind, error } = entry;
    const ov = workingConfig.dataOverrides[item.id] || {};
    const title = ov.title ?? item.title;
    const target = getEffectiveTarget(item);
    const subtype = ov.subtype || 'auto';
    const viewType = getEffectiveViewType(item);

    const card = document.createElement('div'); card.className = 'dc-card';
    card.innerHTML = `<div class="dc-top"><div><strong>${title}</strong><div class="dc-meta">Folder: <code>${item.namespace}</code> · Type: <code>${kind}</code>${target === 'school' ? ` · Subtype: <code>${getEffectiveSchoolSubtype(item)}</code>` : ''}</div>${error ? `<div style="color:#dc2626;font-size:10px;">${error}</div>` : ''}</div></div>`;

    const titleInput = document.createElement('input');
    titleInput.value = title; titleInput.placeholder = 'Layer / Marker Title';
    titleInput.addEventListener('change', e => { workingConfig.dataOverrides[item.id] = { ...ov, title: e.target.value.trim() || item.title }; hasUnsavedChanges = true; rebuildDynamicCollections(); });

    const controls = document.createElement('div'); controls.className = 'dc-controls';
    const targetSel = document.createElement('select');
    targetSel.innerHTML = ['baseline', 'place', 'networks', 'school', 'fnftp'].map(t => `<option value="${t}" ${target === t ? 'selected' : ''}>Button: ${t}</option>`).join('');
    targetSel.addEventListener('change', e => { workingConfig.dataOverrides[item.id] = { ...workingConfig.dataOverrides[item.id], target: e.target.value }; hasUnsavedChanges = true; rebuildDynamicCollections(); });

    const secondSel = document.createElement('select');
    if (target === 'school') {
      secondSel.innerHTML = ['auto', 'thesis', 'studio'].map(st => `<option value="${st}" ${subtype === st ? 'selected' : ''}>Subtype: ${st}</option>`).join('');
      secondSel.addEventListener('change', e => { workingConfig.dataOverrides[item.id] = { ...workingConfig.dataOverrides[item.id], subtype: e.target.value }; hasUnsavedChanges = true; rebuildDynamicCollections(); });
    } else {
      secondSel.innerHTML = ['axo', 'ortho', 'perspective'].map(v => `<option value="${v}" ${viewType === v ? 'selected' : ''}>View: ${v}</option>`).join('');
      secondSel.addEventListener('change', e => { workingConfig.dataOverrides[item.id] = { ...workingConfig.dataOverrides[item.id], viewType: e.target.value }; hasUnsavedChanges = true; rebuildDynamicCollections(); });
    }
    controls.append(targetSel, secondSel);

    const actions = document.createElement('div'); actions.className = 'dc-actions';
    if (kind === 'pointcloud' && item.anchor) {
      const isOn = Boolean(pointCloudRevealedByClick.get(item.id));
      const visBtn = document.createElement('button'); visBtn.className = `mini-btn ${isOn ? 'on' : ''}`; visBtn.textContent = isOn ? 'Cloud: ON' : 'Cloud: OFF';
      visBtn.addEventListener('click', () => { pointCloudRevealedByClick.set(item.id, !isOn); syncDeckPointClouds(); renderDataCentreList(); });
      const flyBtn = document.createElement('button'); flyBtn.className = 'mini-btn'; flyBtn.textContent = 'Show & Fly';
      flyBtn.addEventListener('click', () => { pointCloudRevealedByClick.set(item.id, true); map.flyTo({ ...buildMarkerCamera([Number(item.anchor.longitude), Number(item.anchor.latitude)], viewType, 'place'), duration: 1000 }); syncDeckPointClouds(); renderDataCentreList(); });
      actions.append(visBtn, flyBtn);
    } else if (kind === 'geojson') {
      if (entry.coord) {
        const zBtn = document.createElement('button'); zBtn.className = 'mini-btn'; zBtn.textContent = 'Zoom';
        zBtn.addEventListener('click', () => map.flyTo({ center: [entry.coord[0], entry.coord[1]], zoom: 16 }));
        actions.appendChild(zBtn);
      }
      if (layerMetaMap.has(item.id)) {
        const stBtn = document.createElement('button'); stBtn.className = 'mini-btn'; stBtn.textContent = 'Style';
        stBtn.addEventListener('click', () => openStyleEditor('geo', item.id));
        actions.appendChild(stBtn);
      }
    }
    card.append(titleInput, controls, actions);
    listEl.appendChild(card);
  }
}

// =========================================================
// 8. STRUCTURED TABBED INSPECTOR (Layers | Appearance | Camera & 3D | Tooltips)
// =========================================================
const popStyle = document.getElementById('pop-style');
const styleTabsEl = document.getElementById('style-tabs');
const styleControlsEl = document.getElementById('style-controls');

let editorState = { kind: null, id: null, tab: 'layers' };

function makeCard(title) {
  const d = document.createElement('div'); d.className = 'ed-card';
  if (title) d.innerHTML = `<div class="ed-card-title"><span>${title}</span></div>`;
  return d;
}
function makeColorField(l, v, fn) {
  const d = document.createElement('div'); d.className = 'field';
  d.innerHTML = `<label>${l}</label><input type="color" value="${v}" />`;
  d.querySelector('input').addEventListener('input', e => fn(e.target.value));
  return d;
}
function makeRangeField(l, v, min, max, step, fn) {
  const d = document.createElement('div'); d.className = 'field';
  d.innerHTML = `<label><span>${l}</span><span class="val-pill">${v}</span></label><input type="range" min="${min}" max="${max}" step="${step}" value="${v}" />`;
  const pill = d.querySelector('.val-pill');
  d.querySelector('input').addEventListener('input', e => { pill.textContent = e.target.value; fn(Number(e.target.value)); });
  return d;
}
function makeSelectField(l, v, opts, fn) {
  const d = document.createElement('div'); d.className = 'field';
  d.innerHTML = `<label>${l}</label><select>${opts.map(o => `<option value="${o}" ${o === v ? 'selected' : ''}>${o}</option>`).join('')}</select>`;
  d.querySelector('select').addEventListener('change', e => fn(e.target.value));
  return d;
}

function buildModeLayerRulesCard(modeKey) {
  const card = makeCard(`Baseline Layers While In "${modeKey.toUpperCase()}"`);
  if (!baselineIds.length) {
    card.innerHTML += '<div style="font-size:11px;color:#64748b;">No baseline GeoJSON layers loaded.</div>';
    return card;
  }

  baselineIds.forEach(layerId => {
    const info = layerMetaMap.get(layerId);
    if (!info) return;
    const curRule = getLayerRuleForMode(modeKey, layerId);

    const row = document.createElement('div'); row.className = 'layer-rule-row';
    row.innerHTML = `<div class="layer-rule-name">${info.title}<span class="layer-rule-ns">${info.namespace}</span></div>`;

    const seg = document.createElement('div'); seg.className = 'seg-group';
    [
      { val: 'off',    label: 'Off',  cls: 'on' },
      { val: 'lens',   label: 'Lens', cls: 'on-lens' },
      { val: 'always', label: 'All',  cls: 'on' }
    ].forEach(opt => {
      const btn = document.createElement('button');
      btn.className = `seg-btn ${curRule === opt.val ? opt.cls : ''}`;
      btn.textContent = opt.label;
      btn.addEventListener('click', () => { setLayerRuleForMode(modeKey, layerId, opt.val); renderStyleInspector(); });
      seg.appendChild(btn);
    });

    const stBtn = document.createElement('button');
    stBtn.className = 'mini-btn'; stBtn.textContent = '✎'; stBtn.title = `Style ${info.title}`;
    stBtn.addEventListener('click', () => openStyleEditor('geo', layerId, 'appearance'));

    row.append(seg, stBtn);
    card.appendChild(row);
  });

  return card;
}

function buildClippingVolumeCard(styleObj, onUpdate) {
  const card = makeCard('Clipping Volume');
  card.appendChild(makeSelectField('Volume Shape', styleObj.clipVolumeType || 'none', ['none', 'cube', 'cuboid', 'sphere', 'cylinder'], v => { styleObj.clipVolumeType = v; onUpdate(true); }));
  if (styleObj.clipVolumeType === 'cube') card.appendChild(makeRangeField('Cube Edge (m)', styleObj.clipSizeX ?? 120, 10, 800, 5, v => { styleObj.clipSizeX = v; onUpdate(); }));
  else if (styleObj.clipVolumeType === 'cuboid') card.append(
    makeRangeField('Width X (m)', styleObj.clipSizeX ?? 120, 10, 800, 5, v => { styleObj.clipSizeX = v; onUpdate(); }),
    makeRangeField('Depth Y (m)', styleObj.clipSizeY ?? 120, 10, 800, 5, v => { styleObj.clipSizeY = v; onUpdate(); }),
    makeRangeField('Height Z (m)', styleObj.clipSizeZ ?? 120, 10, 800, 5, v => { styleObj.clipSizeZ = v; onUpdate(); })
  );
  else if (styleObj.clipVolumeType === 'sphere') card.appendChild(makeRangeField('Sphere Radius (m)', styleObj.clipRadius ?? 80, 5, 500, 5, v => { styleObj.clipRadius = v; onUpdate(); }));
  else if (styleObj.clipVolumeType === 'cylinder') card.append(
    makeRangeField('Cylinder Radius (m)', styleObj.clipRadius ?? 80, 5, 500, 5, v => { styleObj.clipRadius = v; onUpdate(); }),
    makeRangeField('Cylinder Height (m)', styleObj.clipHeight ?? 120, 10, 800, 5, v => { styleObj.clipHeight = v; onUpdate(); })
  );
  return card;
}

function buildCameraAnd3DTab(styleObj, includeClickCam, onUpdate) {
  const frag = document.createDocumentFragment();
  if (includeClickCam) {
    const camCard = makeCard('Marker Click Camera / Extent');
    camCard.append(
      makeRangeField('Click Zoom Level', styleObj.clickZoom ?? 16.5, 11, 20, 0.1, v => { styleObj.clickZoom = v; onUpdate(); }),
      makeRangeField('Click Pitch (deg)', styleObj.clickPitch ?? 58, 0, 80, 1, v => { styleObj.clickPitch = v; onUpdate(); }),
      makeRangeField('Click Bearing (deg)', styleObj.clickBearing ?? -35, -180, 180, 5, v => { styleObj.clickBearing = v; onUpdate(); })
    );
    const capBtn = document.createElement('button'); capBtn.className = 'mini-btn'; capBtn.style.marginTop = '4px'; capBtn.textContent = 'Use Current Camera Zoom / Pitch / Bearing';
    capBtn.addEventListener('click', () => {
      styleObj.clickZoom = Number(map.getZoom().toFixed(2)); styleObj.clickPitch = Math.round(map.getPitch()); styleObj.clickBearing = Math.round(map.getBearing());
      onUpdate(true);
    });
    camCard.appendChild(capBtn);
    frag.appendChild(camCard);
  }

  const pcCard = makeCard('Point Cloud Controls');
  pcCard.append(
    makeRangeField('Point Size', styleObj.pcPointSize ?? 2.5, 0.5, 12, 0.5, v => { styleObj.pcPointSize = v; onUpdate(); }),
    makeRangeField('Point Sparseness (Step)', styleObj.pcSparseness ?? 1, 1, 15, 1, v => { styleObj.pcSparseness = v; onUpdate(); }),
    makeRangeField('PC Saturation', styleObj.pcSaturation ?? 1.0, 0, 2.5, 0.05, v => { styleObj.pcSaturation = v; onUpdate(); }),
    makeRangeField('Auto-Hide Below Zoom', styleObj.pcMinZoom ?? ATLAS_TUNING.pointCloudMinZoom, 12, 19, 0.1, v => { styleObj.pcMinZoom = v; onUpdate(); })
  );
  frag.append(pcCard, buildClippingVolumeCard(styleObj, onUpdate));
  return frag;
}

function buildTooltipsTab(styleObj, propKeys, onUpdate) {
  const frag = document.createDocumentFragment();
  const lblCard = makeCard('Label & Attribute Fields');
  const lblDiv = document.createElement('div'); lblDiv.className = 'field';
  lblDiv.innerHTML = `<label>Point Label Field</label><select><option value="">(None)</option>${propKeys.map(k => `<option value="${k}" ${k === styleObj.labelField ? 'selected' : ''}>${k}</option>`).join('')}</select>`;
  lblDiv.querySelector('select').addEventListener('change', e => { styleObj.labelField = e.target.value; onUpdate(); });
  lblCard.appendChild(lblDiv);

  const ttToggle = document.createElement('label'); ttToggle.className = 'chk-row';
  ttToggle.innerHTML = `<input type="checkbox" ${styleObj.showTooltip ? 'checked' : ''} /> <strong>Enable Attribute Tooltip</strong>`;
  ttToggle.querySelector('input').addEventListener('change', e => { styleObj.showTooltip = e.target.checked; onUpdate(); });
  lblCard.appendChild(ttToggle);

  const attrWrap = document.createElement('div'); attrWrap.className = 'attr-grid';
  propKeys.forEach(k => {
    const pill = document.createElement('label'); pill.className = 'attr-pill';
    pill.innerHTML = `<input type="checkbox" ${(styleObj.tooltipFields || []).includes(k) ? 'checked' : ''} /> ${k}`;
    pill.querySelector('input').addEventListener('change', e => {
      const set = new Set(styleObj.tooltipFields || []);
      if (e.target.checked) set.add(k); else set.delete(k);
      styleObj.tooltipFields = [...set]; onUpdate();
    });
    attrWrap.appendChild(pill);
  });
  lblCard.appendChild(attrWrap);

  const boxCard = makeCard('Tooltip Box Styling');
  boxCard.append(
    makeSelectField('Style Theme', styleObj.ttTheme || 'dark', ['dark', 'light', 'glass', 'minimal'], v => { styleObj.ttTheme = v; onUpdate(); }),
    makeSelectField('Font Family', styleObj.ttFont || 'sans', ['sans', 'mono', 'serif'], v => { styleObj.ttFont = v; onUpdate(); }),
    makeRangeField('Text Size (px)', styleObj.ttFontSize ?? 12, 9, 20, 0.5, v => { styleObj.ttFontSize = v; onUpdate(); }),
    makeRangeField('Box Max Width (px)', styleObj.ttBoxWidth ?? 230, 120, 380, 10, v => { styleObj.ttBoxWidth = v; onUpdate(); }),
    makeRangeField('Box Padding (px)', styleObj.ttPadding ?? 8, 3, 18, 1, v => { styleObj.ttPadding = v; onUpdate(); }),
    makeRangeField('Corner Radius (px)', styleObj.ttRadius ?? 10, 0, 20, 1, v => { styleObj.ttRadius = v; onUpdate(); }),
    makeRangeField('Hover Delay (s)', styleObj.ttDelay ?? 1.0, 0, 3, 0.1, v => { styleObj.ttDelay = v; onUpdate(); })
  );

  frag.append(lblCard, boxCard);
  return frag;
}

function openStyleEditor(kind, id, initialTab = null) {
  closeAllPopovers();
  const defaultTab = kind === 'geo' ? 'appearance' : 'layers';
  editorState = { kind, id, tab: initialTab || defaultTab };
  renderStyleInspector();
  popStyle.classList.add('show');
}

function renderStyleInspector() {
  const { kind, id, tab } = editorState;
  styleTabsEl.innerHTML = '';
  styleControlsEl.innerHTML = '';

  const tabs = kind === 'basemap'
    ? [{ id: 'layers', label: 'Layers' }, { id: 'appearance', label: 'Map & Lens' }]
    : kind === 'geo'
    ? [{ id: 'appearance', label: 'Style' }, { id: 'tooltips', label: 'Tooltips' }, { id: 'camera', label: 'Clipping' }]
    : [{ id: 'layers', label: 'Layers' }, { id: 'appearance', label: 'Appearance' }, { id: 'camera', label: 'Camera & 3D' }, { id: 'tooltips', label: 'Tooltips' }];

  if (!tabs.some(t => t.id === tab)) editorState.tab = tabs[0].id;

  tabs.forEach(t => {
    const b = document.createElement('button');
    b.className = `ed-tab ${editorState.tab === t.id ? 'active' : ''}`;
    b.textContent = t.label;
    b.addEventListener('click', () => { editorState.tab = t.id; renderStyleInspector(); });
    styleTabsEl.appendChild(b);
  });

  if (kind === 'basemap') {
    document.getElementById('style-title').textContent = 'Baseline · Map & Lens';
    if (editorState.tab === 'layers') { styleControlsEl.appendChild(buildModeLayerRulesCard('baseline')); return; }
    const cur = {
      opacity: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--map-opacity')) || 0.78,
      brightness: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--map-brightness')) || 1.06,
      saturation: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--map-saturation')) || 0.15,
      lensSaturation: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--lens-saturation')) || 1.15,
      lensSize: ATLAS_TUNING.lensRadiusPx * 2, edgeScale: 1.0,
      ...(workingConfig.styles.basemap || {})
    };
    const update = () => { workingConfig.styles.basemap = { ...cur }; hasUnsavedChanges = true; applyBasemapStyle(cur); updateLens(); };

    const satCard = makeCard('Absolute Saturation Controls');
    satCard.append(
      makeRangeField('Outside Lens Saturation', cur.saturation, 0, 2, 0.05, v => { cur.saturation = v; update(); }),
      makeRangeField('Inside Lens Saturation', cur.lensSaturation, 0, 3, 0.05, v => { cur.lensSaturation = v; update(); })
    );
    const mapCard = makeCard('Basemap & Lens Geometry');
    mapCard.append(
      makeRangeField('Map Opacity', cur.opacity, 0.2, 1, 0.05, v => { cur.opacity = v; update(); }),
      makeRangeField('Map Lightness', cur.brightness, 0.85, 1.3, 0.02, v => { cur.brightness = v; update(); }),
      makeRangeField('Building Edge Size', cur.edgeScale, 0.3, 2.5, 0.1, v => { cur.edgeScale = v; update(); }),
      makeRangeField('Lens Diameter (px)', cur.lensSize, 130, 360, 10, v => { cur.lensSize = v; update(); })
    );
    styleControlsEl.append(satCard, mapCard);
    return;
  }

  if (kind === 'lens' || kind === 'fnftp' || kind === 'school') {
    const key = kind === 'lens' ? id : kind;
    const s = { ...lensLayerStyles[key] };
    const propSrc = key === 'fnftp' ? fnftpCollections : key === 'school' ? [...lensCollections.school, ...schoolThesisCollections] : lensCollections[key];
    const propKeys = collectPropertyKeys(propSrc);
    document.getElementById('style-title').textContent = `${key.toUpperCase()} Inspector`;

    const update = (rebuild = false) => {
      lensLayerStyles[key] = { ...s };
      workingConfig.styles[key] = { ...s };
      hasUnsavedChanges = true;
      syncLensFeatureSaturation();
      if (key === 'fnftp') renderFnftpPoints();
      else if (key === 'school') { renderLensFeatures(); renderSchoolThesisPoints(); }
      else renderLensFeatures();
      syncDeckPointClouds();
      if (rebuild) renderStyleInspector();
    };

    if (editorState.tab === 'layers') { styleControlsEl.appendChild(buildModeLayerRulesCard(key)); return; }

    if (editorState.tab === 'appearance') {
      const lensCard = makeCard('Lens Saturation');
      lensCard.appendChild(makeRangeField('Feature Saturation in Lens', s.lensSaturation ?? 1.15, 0, 3, 0.05, v => { s.lensSaturation = v; update(); }));
      styleControlsEl.appendChild(lensCard);

      if (key === 'school') {
        const thCard = makeCard('Thesis Subtype · Bezier Web & Pulses');
        thCard.append(
          makeRangeField('Orb Size (px)', s.thesisDotSize ?? 15, 8, 30, 1, v => { s.thesisDotSize = v; update(); }),
          makeRangeField('Translucency', s.thesisOpacity ?? 0.54, 0.2, 0.95, 0.02, v => { s.thesisOpacity = v; update(); }),
          makeRangeField('Web Callout Spread (px)', s.thesisRadialSpread ?? 88, 50, 150, 2, v => { s.thesisRadialSpread = v; update(); }),
          makeRangeField('Category Link Radius (px)', s.thesisLinkRadius ?? 270, 120, 480, 10, v => { s.thesisLinkRadius = v; update(); }),
          makeRangeField('Pulse Speed (s)', s.thesisPulseSpeed ?? 3.2, 1.2, 6.0, 0.2, v => { s.thesisPulseSpeed = v; update(); })
        );
        styleControlsEl.appendChild(thCard);
      }

      const ptCard = makeCard(key === 'school' ? 'Studio Subtype · Markers' : 'Point Markers');
      ptCard.appendChild(makeColorField('Point Color', s.pointColor, v => { s.pointColor = v; update(); }));
      if (key === 'fnftp') {
        ptCard.append(makeRangeField('Dot Size (px)', s.dotSize ?? 14, 6, 30, 1, v => { s.dotSize = v; update(); }), makeRangeField('Dot Opacity', s.pointOpacity ?? 0.95, 0.2, 1, 0.05, v => { s.pointOpacity = v; update(); }));
      } else {
        ptCard.appendChild(makeRangeField('Marker Size Scale', s.pointScale ?? 1.0, 0.4, 2.0, 0.05, v => { s.pointScale = v; update(); }));
      }
      styleControlsEl.appendChild(ptCard);

      if (key !== 'fnftp') {
        const vecCard = makeCard(key === 'school' ? 'Studio Subtype · Lines & Fills' : 'Lines & Polygons');
        vecCard.append(
          makeColorField('Fill Color', s.fillColor, v => { s.fillColor = v; update(); }),
          makeRangeField('Fill Opacity', s.fillOpacity, 0, 1, 0.05, v => { s.fillOpacity = v; update(); }),
          makeColorField('Line Color', s.lineColor, v => { s.lineColor = v; update(); }),
          makeRangeField('Line Thickness (px)', s.lineWidth, 1, 14, 0.5, v => { s.lineWidth = v; update(); }),
          makeRangeField('Line Opacity', s.lineOpacity, 0, 1, 0.05, v => { s.lineOpacity = v; update(); }),
          makeSelectField('Line Pattern', s.lineDash, ['solid', 'dashed', 'dotted'], v => { s.lineDash = v; update(); })
        );
        styleControlsEl.appendChild(vecCard);
      }
      return;
    }

    if (editorState.tab === 'camera') { styleControlsEl.appendChild(buildCameraAnd3DTab(s, ['place', 'networks', 'school'].includes(key), update)); return; }
    if (editorState.tab === 'tooltips') { styleControlsEl.appendChild(buildTooltipsTab(s, propKeys, update)); return; }
  }

  if (kind === 'geo') {
    const info = layerMetaMap.get(id);
    if (!info) return;
    document.getElementById('style-title').textContent = `Layer · ${info.title}`;
    const s = { ...info.style };
    const update = (rebuild = false) => {
      workingConfig.styles[id] = { ...s };
      hasUnsavedChanges = true;
      applyGeoLayerStyle(id, s);
      if (rebuild) renderStyleInspector();
    };

    if (editorState.tab === 'appearance') {
      const scopeCard = makeCard('Default Baseline Display');
      const curRule = getLayerRuleForMode('baseline', id);
      const seg = document.createElement('div'); seg.className = 'seg-group';
      [{ val: 'off', label: 'Off', cls: 'on' }, { val: 'lens', label: 'Lens Only', cls: 'on-lens' }, { val: 'always', label: 'Everywhere', cls: 'on' }].forEach(opt => {
        const btn = document.createElement('button'); btn.className = `seg-btn ${curRule === opt.val ? opt.cls : ''}`; btn.textContent = opt.label;
        btn.addEventListener('click', () => { setLayerRuleForMode('baseline', id, opt.val); renderStyleInspector(); });
        seg.appendChild(btn);
      });
      scopeCard.appendChild(seg);
      styleControlsEl.appendChild(scopeCard);

      if (info.geom.poly) {
        const c = makeCard('Polygon Fill');
        c.append(makeColorField('Fill Color', s.fillColor, v => { s.fillColor = v; update(); }), makeRangeField('Fill Opacity', s.fillOpacity, 0, 1, 0.05, v => { s.fillOpacity = v; update(); }));
        styleControlsEl.appendChild(c);
      }
      if (info.geom.line || info.geom.poly) {
        const c = makeCard(info.geom.poly ? 'Outline / Stroke' : 'Line Style');
        c.append(makeColorField('Line Color', s.lineColor, v => { s.lineColor = v; update(); }), makeRangeField('Thickness (px)', s.lineWidth, 0.5, 14, 0.5, v => { s.lineWidth = v; update(); }), makeRangeField('Line Opacity', s.lineOpacity, 0, 1, 0.05, v => { s.lineOpacity = v; update(); }), makeSelectField('Line Pattern', s.lineDash, ['solid', 'dashed', 'dotted'], v => { s.lineDash = v; update(); }));
        styleControlsEl.appendChild(c);
      }
      if (info.geom.point) {
        const c = makeCard('Point Style & Size');
        c.append(makeColorField('Point Color', s.pointColor, v => { s.pointColor = v; update(); }), makeRangeField('Point Radius (px)', s.pointRadius, 1.5, 20, 0.5, v => { s.pointRadius = v; update(); }), makeRangeField('Point Opacity', s.pointOpacity, 0, 1, 0.05, v => { s.pointOpacity = v; update(); }), makeColorField('Stroke Color', s.pointStrokeColor, v => { s.pointStrokeColor = v; update(); }), makeRangeField('Stroke Width', s.pointStrokeWidth, 0, 5, 0.5, v => { s.pointStrokeWidth = v; update(); }));
        styleControlsEl.appendChild(c);
      }
      return;
    }

    if (editorState.tab === 'tooltips') { styleControlsEl.appendChild(buildTooltipsTab(s, info.propKeys, update)); return; }
    if (editorState.tab === 'camera') { styleControlsEl.appendChild(buildClippingVolumeCard(s, update)); }
  }
}

document.querySelectorAll('.edit-badge[data-edit-kind]').forEach(badge => {
  badge.addEventListener('click', ev => { ev.stopPropagation(); openStyleEditor(badge.dataset.editKind, badge.dataset.editId); });
});

const orbEdit = document.getElementById('orb-edit'), saveModalBg = document.getElementById('save-modal-bg'), ghTokenInput = document.getElementById('gh-token'), saveStatus = document.getElementById('save-status');

orbEdit.addEventListener('click', () => {
  if (!editMode) { editMode = true; document.body.classList.add('edit-mode'); orbEdit.classList.add('active'); }
  else {
    closeAllPopovers();
    if (hasUnsavedChanges) { ghTokenInput.value = localStorage.getItem(GH_TOKEN_KEY) || ''; saveStatus.textContent = ''; saveModalBg.classList.add('show'); }
    else { editMode = false; document.body.classList.remove('edit-mode'); orbEdit.classList.remove('active'); }
  }
});

document.getElementById('btn-extent').addEventListener('click', e => {
  const c = map.getCenter();
  workingConfig.extent = { center: [Number(c.lng.toFixed(5)), Number(c.lat.toFixed(5))], zoom: Number(map.getZoom().toFixed(2)), pitch: Math.round(map.getPitch()), bearing: Math.round(map.getBearing()) };
  hasUnsavedChanges = true; e.currentTarget.textContent = '✓ Extent Captured';
  setTimeout(() => { e.currentTarget.textContent = '⌖ Set Extent'; }, 1600);
});

function finishEditSession() { saveModalBg.classList.remove('show'); editMode = false; hasUnsavedChanges = false; document.body.classList.remove('edit-mode'); orbEdit.classList.remove('active'); }
document.getElementById('btn-save-browser').addEventListener('click', () => { savedConfig = structuredClone(workingConfig); localStorage.setItem(STORAGE_KEY, JSON.stringify(savedConfig)); finishEditSession(); });
document.getElementById('btn-download-cfg').addEventListener('click', () => {
  savedConfig = structuredClone(workingConfig); localStorage.setItem(STORAGE_KEY, JSON.stringify(savedConfig));
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(savedConfig, null, 2)], { type: 'application/json' })); a.download = 'site-config.json'; a.click();
  finishEditSession();
});
document.getElementById('btn-save-github').addEventListener('click', async () => {
  const token = ghTokenInput.value.trim();
  if (!token) { saveStatus.textContent = 'Paste a GitHub token above, or click "Save Changes Now".'; return; }
  localStorage.setItem(GH_TOKEN_KEY, token); savedConfig = structuredClone(workingConfig); localStorage.setItem(STORAGE_KEY, JSON.stringify(savedConfig));
  saveStatus.textContent = 'Publishing site-config.json to GitHub...';
  const apiUrl = `https://api.github.com/repos/${ATLAS_TUNING.githubRepo}/contents/${ATLAS_TUNING.configPathInRepo}`;
  try {
    let sha;
    const getRes = await fetch(apiUrl, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' } });
    if (getRes.ok) sha = (await getRes.json()).sha;
    const putRes = await fetch(apiUrl, {
      method: 'PUT', headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Update Atlas styles, layer rules and extent from Inspector', content: btoa(unescape(encodeURIComponent(JSON.stringify(savedConfig, null, 2) + '\n'))), ...(sha ? { sha } : {}) })
    });
    if (!putRes.ok) throw new Error('Check token permissions (Contents: Read & Write)');
    saveStatus.textContent = 'Saved & published to GitHub! Live in ~1 min.';
    setTimeout(finishEditSession, 1200);
  } catch (err) { saveStatus.textContent = `GitHub publish failed: ${err.message}`; }
});
document.getElementById('btn-discard-edits').addEventListener('click', () => { workingConfig = structuredClone(savedConfig); applyAllSavedStyles(); rebuildDynamicCollections(); finishEditSession(); });

// =========================================================
// 9. BOTTOM DOCK, VIEW MODES, "COMING SOON" & ANNOTATIONS
// =========================================================
let toastTimer;
function showToast(msg) { const el = document.getElementById('toast'); el.textContent = msg; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 1800); }
document.getElementById('orb-vector').addEventListener('click', () => showToast('Coming Soon!'));
document.querySelectorAll('[data-vec-soon]').forEach(b => b.addEventListener('click', () => showToast('Coming Soon!')));

document.getElementById('orb-baseline').addEventListener('click', e => {
  state.showBaseline = !state.showBaseline; e.currentTarget.classList.toggle('active', state.showBaseline);
  syncBaselineLensVisibility();
});

function setLensMode(mode) {
  state.lensMode = state.lensMode === mode ? null : mode;
  state.activePointKey = null;
  thesisClickFlyDone = false;
  document.getElementById('orb-place').classList.toggle('active', state.lensMode === 'place');
  document.getElementById('orb-networks').classList.toggle('active', state.lensMode === 'networks');
  document.getElementById('orb-school').classList.toggle('active', state.lensMode === 'school');
  document.getElementById('orb-fnftp').classList.toggle('active', state.lensMode === 'fnftp');

  syncLensFeatureSaturation();
  renderLensFeatures();
  renderSchoolThesisPoints();
  renderFnftpPoints();
  syncBaselineLensVisibility();
}

document.getElementById('orb-place').addEventListener('click', () => setLensMode('place'));
document.getElementById('orb-networks').addEventListener('click', () => setLensMode('networks'));
document.getElementById('orb-school').addEventListener('click', () => setLensMode('school'));
document.getElementById('orb-fnftp').addEventListener('click', () => setLensMode('fnftp'));

function setViewMode(mode, customCam) {
  state.viewMode = mode;
  document.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === mode));
  const presets = { ortho: { pitch: 0, bearing: 0, zoom: 14.4 }, axo: { pitch: 58, bearing: -35, zoom: 14.8 }, perspective: { pitch: 74, bearing: 18, zoom: 16.4 } };
  map.flyTo({ ...(customCam || presets[mode]), duration: 1100 });
}
document.querySelectorAll('[data-view]').forEach(btn => btn.addEventListener('click', () => { state.activePointKey = null; thesisClickFlyDone = false; setViewMode(btn.dataset.view); updateLens(); }));

function closeAllPopovers() { ['pop-data', 'pop-anno', 'pop-style'].forEach(p => document.getElementById(p).classList.remove('show')); ['orb-data', 'orb-anno'].forEach(o => document.getElementById(o).classList.remove('active')); }
function togglePopover(id, orbId) {
  const el = document.getElementById(id), wasOpen = el.classList.contains('show');
  closeAllPopovers();
  if (!wasOpen) { el.classList.add('show'); document.getElementById(orbId).classList.add('active'); if (id === 'pop-data') renderDataCentreList(); }
}
document.getElementById('orb-data').addEventListener('click', () => togglePopover('pop-data', 'orb-data'));
document.getElementById('orb-anno').addEventListener('click', () => togglePopover('pop-anno', 'orb-anno'));
document.querySelectorAll('[data-close]').forEach(btn => btn.addEventListener('click', closeAllPopovers));

document.getElementById('file-geojson').addEventListener('change', async e => {
  const file = e.target.files[0]; if (!file) return;
  const color = document.getElementById('d-color').value || '#2563eb';
  if (file.name.toLowerCase().endsWith('.ply')) {
    const parsedCloud = parsePlyBuffer(await file.arrayBuffer());
    const id = `local-pc-${Date.now()}`, c = map.getCenter();
    pointCloudRevealedByClick.set(id, true);
    repoPointCloudItems.push({ item: { id, title: document.getElementById('d-title').value || file.name, namespace: 'pointclouds', format: 'pointcloud', color, anchor: { longitude: c.lng, latitude: c.lat, altitude: 0 } }, parsedCloud });
    rebuildDynamicCollections();
  } else {
    const id = `local-${Date.now()}`;
    addStyledGeoJson(id, file.name, JSON.parse(await file.text()), color);
    if (!baselineIds.includes(id)) baselineIds.push(id);
    renderBaselineOrbit();
  }
});

document.getElementById('btn-gen-meta').addEventListener('click', () => {
  const sidecar = { title: document.getElementById('d-title').value || 'Untitled Layer', source: document.getElementById('d-source').value || 'School Survey', as_of: new Date().toISOString().slice(0, 10), licence: 'CC-BY-4.0', liveness_tier: document.getElementById('d-tier').value, color: document.getElementById('d-color').value || '#2563eb' };
  const out = document.getElementById('meta-out'); out.style.display = 'block'; out.textContent = JSON.stringify(sidecar, null, 2);
  navigator.clipboard.writeText(out.textContent);
});

// Annotations
let droppingPin = false;
const annotations = [];
function createAnnotationPin({ id, title, note, coords, as_of }) {
  const pinEl = document.createElement('div'); pinEl.className = 'anno-pin'; pinEl.textContent = title;
  const popupContent = document.createElement('div'); popupContent.innerHTML = `<strong>${title}</strong><br/><span style="font-size:11px;">${note}</span><br/>`;
  const delBtn = document.createElement('button'); delBtn.className = 'popup-del'; delBtn.textContent = 'Delete Annotation';
  delBtn.addEventListener('click', () => deleteAnnotation(id));
  popupContent.appendChild(delBtn);
  const marker = new maplibregl.Marker({ element: pinEl }).setLngLat(coords).setPopup(new maplibregl.Popup({ offset: 18 }).setDOMContent(popupContent)).addTo(map);
  annotations.push({ id, title, note, coords, as_of, marker });
  renderAnnotationList();
}
async function loadRepoAnnotations() {
  try {
    const res = await fetch(`./data/annotations.json?v=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    (await res.json()).forEach(item => createAnnotationPin({ ...item, id: item.id || `anno-${Math.random()}` }));
  } catch { /* none */ }
}
function deleteAnnotation(id) { const idx = annotations.findIndex(a => a.id === id); if (idx === -1) return; annotations[idx].marker.remove(); annotations.splice(idx, 1); renderAnnotationList(); }
function renderAnnotationList() {
  const list = document.getElementById('anno-list'); list.innerHTML = '';
  annotations.forEach(a => {
    const row = document.createElement('div'); row.className = 'anno-row'; row.innerHTML = `<span><strong>${a.title}</strong></span>`;
    const del = document.createElement('button'); del.className = 'del-btn'; del.textContent = 'Delete';
    del.addEventListener('click', () => deleteAnnotation(a.id));
    row.appendChild(del); list.appendChild(row);
  });
}
document.getElementById('btn-drop-pin').addEventListener('click', e => {
  droppingPin = !droppingPin; e.currentTarget.textContent = droppingPin ? 'Click anywhere on the map...' : '📍 Activate Drop Pin Mode';
  map.getCanvas().style.cursor = droppingPin ? 'crosshair' : '';
});
map.on('click', e => {
  if (!droppingPin) return;
  createAnnotationPin({ id: `anno-${Date.now()}`, title: document.getElementById('a-title').value.trim() || 'Scene Note', note: document.getElementById('a-note').value.trim() || 'No description', coords: [Number(e.lngLat.lng.toFixed(5)), Number(e.lngLat.lat.toFixed(5))], as_of: new Date().toISOString().slice(0, 10) });
  droppingPin = false; document.getElementById('btn-drop-pin').textContent = '📍 Activate Drop Pin Mode'; map.getCanvas().style.cursor = '';
});
document.getElementById('btn-export-anno').addEventListener('click', () => {
  navigator.clipboard.writeText(JSON.stringify(annotations.map(({ marker, ...rest }) => rest), null, 2));
  alert(`Copied ${annotations.length} annotation(s)! Paste into site/public/data/annotations.json and run .\\push.`);
});
