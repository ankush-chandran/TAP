import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { PointCloudLayer } from '@deck.gl/layers';
import { COORDINATE_SYSTEM } from '@deck.gl/core';

// ============================================================
// EASY VISUAL & MAP TUNING VARIABLES (Edit these & run .\push)
// ============================================================
const ATLAS_TUNING = {
  defaultExtent: { center: [72.8615, 19.2825], zoom: 14.3, pitch: 55, bearing: -25 },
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

const STORAGE_KEY = 'atlas_site_config_v7';
const GH_TOKEN_KEY = 'atlas_gh_token';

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
// 1. CONFIG & STATE
// =========================================================
let savedConfig = { extent: null, styles: {}, dataOverrides: {} };
try {
  const local = localStorage.getItem(STORAGE_KEY);
  if (local) savedConfig = { extent: null, styles: {}, dataOverrides: {}, ...JSON.parse(local) };
} catch { /* ignore */ }

let workingConfig = structuredClone(savedConfig);
let editMode = false;
let hasUnsavedChanges = false;
let repoDataLoaded = false;

async function syncRepoConfig() {
  try {
    const res = await fetch(`./data/site-config.json?v=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    const repoCfg = await res.json();
    savedConfig = {
      extent: savedConfig.extent || repoCfg.extent || null,
      styles: { ...(repoCfg.styles || {}), ...(savedConfig.styles || {}) },
      dataOverrides: { ...(repoCfg.dataOverrides || {}), ...(savedConfig.dataOverrides || {}) }
    };
    workingConfig = structuredClone(savedConfig);
    if (workingConfig.extent) map.jumpTo(workingConfig.extent);
    applyAllSavedStyles();
    if (repoDataLoaded) rebuildDynamicCollections();
  } catch { /* no site-config.json yet */ }
}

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

const deckOverlay = new MapboxOverlay({ interleaved: true, layers: [] });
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

function getZoomScale() {
  const z = map.getZoom();
  return Math.max(0.22, Math.min(1.12, (z - 9.2) * 0.165));
}
function getTooltipZoomScale() {
  const z = map.getZoom();
  return Math.max(0.82, Math.min(1.18, 0.72 + (z - 10) * 0.065));
}
function syncZoomScale() {
  document.documentElement.style.setProperty('--zoom-scale', getZoomScale().toFixed(3));
  document.documentElement.style.setProperty('--tt-zoom-scale', getTooltipZoomScale().toFixed(3));
}
map.on('zoom', syncZoomScale);
map.on('load', syncZoomScale);

// =========================================================
// 3. DATA COLLECTIONS, POINT CLOUDS, CLIPPING VOLUMES & STYLES
// =========================================================
function defaultLayerStyle(color = '#2563eb', extra = {}) {
  return {
    fillColor: color, fillOpacity: 0.28,
    lineColor: color, lineWidth: 3.5, lineOpacity: 0.9, lineDash: 'solid',
    pointColor: color, pointRadius: 5, pointScale: 1.0, dotSize: 14,
    pointOpacity: 0.95, pointStrokeColor: '#ffffff', pointStrokeWidth: 1.5,
    labelField: 'name',
    clipToLens: false,
    showTooltip: true,
    tooltipFields: ['name', 'description'],
    ttTheme: 'dark',
    ttFont: 'sans',
    ttFontSize: 12,
    ttBoxWidth: 230,
    ttPadding: 8,
    ttRadius: 10,
    ttDelay: 1.0,
    clickZoom: null,
    clickPitch: null,
    clickBearing: null,
    lensSaturation: 1.35,
    pcPointSize: 2.5,
    pcSparseness: 1,
    pcSaturation: 1.0,
    pcMinZoom: ATLAS_TUNING.pointCloudMinZoom,
    clipVolumeType: 'none',
    clipSizeX: 120,
    clipSizeY: 120,
    clipSizeZ: 120,
    clipRadius: 80,
    clipHeight: 120,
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

const STUDIO_DUMMY_GEOJSON = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { name: 'BlueAtlas Creek Basin', description: 'Tidal edge restoration zone' }, geometry: { type: 'Polygon', coordinates: [[[72.843, 19.280], [72.852, 19.281], [72.853, 19.291], [72.844, 19.290], [72.843, 19.280]]] } },
    { type: 'Feature', properties: { name: 'Renaturalisation Spine', description: 'Continuous shaded ecological corridor' }, geometry: { type: 'LineString', coordinates: [[72.848, 19.286], [72.856, 19.281], [72.865, 19.278], [72.874, 19.282]] } },
    { type: 'Feature', properties: { name: 'HydroPulse Corridor', description: 'Permeable stormwater channel' }, geometry: { type: 'LineString', coordinates: [[72.876, 19.290], [72.868, 19.286], [72.858, 19.283], [72.847, 19.284]] } },
    { type: 'Feature', properties: { name: 'BlueAtlas Tidal Basin', description: 'Ortho Plan Study', _color: '#0284c7', _viewType: 'ortho', _cam: { center: [72.8485, 19.2855], zoom: 16.0, pitch: 0, bearing: 0 } }, geometry: { type: 'Point', coordinates: [72.8485, 19.2855] } },
    { type: 'Feature', properties: { name: 'Renaturalisation Micro-Forest', description: 'Axonometric Study', _color: '#16a34a', _viewType: 'axo', _cam: { center: [72.8615, 19.2795], zoom: 16.6, pitch: 58, bearing: -35 } }, geometry: { type: 'Point', coordinates: [72.8615, 19.2795] } },
    { type: 'Feature', properties: { name: 'HydroPulse Retention Park', description: 'Perspective Street View', _color: '#0d9488', _viewType: 'perspective', _cam: { center: [72.8685, 19.2862], zoom: 17.0, pitch: 74, bearing: 25 } }, geometry: { type: 'Point', coordinates: [72.8685, 19.2862] } },
    { type: 'Feature', properties: { name: 'Station Civic Terrace', description: 'Low-Angle Perspective', _color: '#9333ea', _viewType: 'perspective', _cam: { center: [72.8572, 19.2818], zoom: 17.2, pitch: 76, bearing: -55 } }, geometry: { type: 'Point', coordinates: [72.8572, 19.2818] } },
    { type: 'Feature', properties: { name: 'Mangrove Boardwalk Edge', description: 'High Axo Overview', _color: '#0ea5e9', _viewType: 'axo', _cam: { center: [72.8465, 19.2890], zoom: 15.8, pitch: 52, bearing: 15 } }, geometry: { type: 'Point', coordinates: [72.8465, 19.2890] } }
  ]
};

let repoGeojsonItems = [];
let repoPointCloudItems = [];
const pointCloudRevealedByClick = new Map();

const lensCollections = {
  place: [PLACE_DUMMY_GEOJSON],
  networks: [],
  studio: [STUDIO_DUMMY_GEOJSON]
};
const fnftpCollections = [];

const lensLayerStyles = {
  place:    defaultLayerStyle('#f43f5e', { showTooltip: false, ttFontSize: 11, ttPadding: 5, lensSaturation: 1.4 }),
  networks: defaultLayerStyle('#6366f1', {
    showTooltip: true, lensSaturation: 1.4,
    netLinks: true, netMode: 'nearest', netK: 2, netMaxKm: 0,
    netColor: '#6366f1', netWidth: 1.2, netOpacity: 0.85, netDash: 'solid'
  }),
  studio:   defaultLayerStyle('#0d9488', { showTooltip: true, lensSaturation: 1.4 }),
  fnftp:    defaultLayerStyle('#f87171', { showTooltip: true, tooltipFields: ['name', 'description'], dotSize: 14, lensSaturation: 1.4 })
};

const layerMetaMap = new Map();
const baselineIds = [];

function syncLensFeatureSaturation() {
  const activeMode = state.lensMode;
  if (activeMode && lensLayerStyles[activeMode]?.lensSaturation != null) {
    document.documentElement.style.setProperty('--lens-feature-saturation', lensLayerStyles[activeMode].lensSaturation);
  } else {
    document.documentElement.style.setProperty('--lens-feature-saturation', 1.35);
  }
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
  if (vol.clipVolumeType === 'cube') {
    const half = (Number(vol.clipSizeX) || 120) / 2;
    return Math.abs(x) <= half && Math.abs(y) <= half && Math.abs(z) <= half;
  }
  if (vol.clipVolumeType === 'cuboid') {
    const hx = (Number(vol.clipSizeX) || 120) / 2;
    const hy = (Number(vol.clipSizeY) || 120) / 2;
    const hz = (Number(vol.clipSizeZ) || 120) / 2;
    return Math.abs(x) <= hx && Math.abs(y) <= hy && Math.abs(z) <= hz;
  }
  if (vol.clipVolumeType === 'sphere') {
    const rad = Number(vol.clipRadius) || 80;
    return Math.hypot(x, y, z) <= rad;
  }
  if (vol.clipVolumeType === 'cylinder') {
    const rad = Number(vol.clipRadius) || 80;
    const halfH = (Number(vol.clipHeight) || 120) / 2;
    return Math.hypot(x, y) <= rad && Math.abs(z) <= halfH;
  }
  return true;
}

function getActiveVolumeSpec(item) {
  const ov = workingConfig.dataOverrides?.[item.id] || {};
  const target = getEffectiveTarget(item);
  const lensStyle = lensLayerStyles[target] || {};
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
      bytes[i] === 101 && bytes[i + 1] === 110 && bytes[i + 2] === 100 &&
      bytes[i + 3] === 95 && bytes[i + 4] === 104 && bytes[i + 5] === 101 &&
      bytes[i + 6] === 97 && bytes[i + 7] === 100 && bytes[i + 8] === 101 &&
      bytes[i + 9] === 114
    ) {
      let nl = i + 10;
      while (nl < bytes.length && bytes[nl] !== 10) nl++;
      headerEnd = nl + 1;
      break;
    }
  }
  if (headerEnd === -1) return null;

  const headerText = decoder.decode(bytes.slice(0, headerEnd));
  const lines = headerText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const isAscii = lines.some(l => l.includes('format ascii'));

  let vertexCount = 0;
  let inVertexElement = false;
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

  const xIdx = props.findIndex(p => p.name === 'x');
  const yIdx = props.findIndex(p => p.name === 'y');
  const zIdx = props.findIndex(p => p.name === 'z');
  const rIdx = props.findIndex(p => p.name === 'red' || p.name === 'r');
  const gIdx = props.findIndex(p => p.name === 'green' || p.name === 'g');
  const bIdx = props.findIndex(p => p.name === 'blue' || p.name === 'b');

  const rawPositions = [];
  const rawColors = [];
  const hasColor = rIdx !== -1 && gIdx !== -1 && bIdx !== -1;

  const normalizeColor = (val, type) => {
    if (!Number.isFinite(val)) return 128;
    if ((type === 'float' || type === 'float32' || type === 'double' || type === 'float64') && val >= 0 && val <= 1) {
      return Math.max(0, Math.min(255, Math.round(val * 255)));
    }
    return Math.max(0, Math.min(255, Math.round(val)));
  };

  if (isAscii) {
    const bodyLines = decoder.decode(bytes.slice(headerEnd)).split(/\r?\n/);
    let pCount = 0;
    for (const raw of bodyLines) {
      if (pCount >= vertexCount) break;
      const tok = raw.trim().split(/\s+/);
      if (tok.length <= Math.max(xIdx, yIdx, zIdx)) continue;
      const vx = Number(tok[xIdx]);
      const vy = Number(tok[yIdx]);
      const vz = zIdx !== -1 ? Number(tok[zIdx]) : 0;
      if (!Number.isFinite(vx) || !Number.isFinite(vy) || !Number.isFinite(vz)) continue;
      rawPositions.push(vx, vy, vz);
      if (hasColor) {
        rawColors.push(
          normalizeColor(Number(tok[rIdx]), props[rIdx].type),
          normalizeColor(Number(tok[gIdx]), props[gIdx].type),
          normalizeColor(Number(tok[bIdx]), props[bIdx].type)
        );
      }
      pCount++;
    }
  } else {
    const bodyByteOffset = bytes.byteOffset + headerEnd;
    const bodyByteLength = bytes.byteLength - headerEnd;
    if (bodyByteLength <= 0) return null;
    const view = new DataView(bytes.buffer, bodyByteOffset, bodyByteLength);
    const typeSize = t =>
      t === 'uchar' || t === 'uint8' || t === 'char' || t === 'int8' ? 1 :
      t === 'short' || t === 'int16' || t === 'ushort' || t === 'uint16' ? 2 :
      t === 'double' || t === 'float64' ? 8 : 4;
    const offsets = [];
    let stride = 0;
    for (const p of props) {
      offsets.push(stride);
      stride += typeSize(p.type);
    }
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
      if (hasColor) {
        rawColors.push(
          normalizeColor(readVal(base + offsets[rIdx], props[rIdx].type), props[rIdx].type),
          normalizeColor(readVal(base + offsets[gIdx], props[gIdx].type), props[gIdx].type),
          normalizeColor(readVal(base + offsets[bIdx], props[bIdx].type), props[bIdx].type)
        );
      }
    }
  }

  const total = Math.floor(rawPositions.length / 3);
  if (!total) return null;

  const step = Math.max(1, Math.floor(total / 5000));
  const xs = [], ys = [], zs = [];
  for (let i = 0; i < total; i += step) {
    xs.push(rawPositions[i * 3]);
    ys.push(rawPositions[i * 3 + 1]);
    zs.push(rawPositions[i * 3 + 2]);
  }
  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);
  zs.sort((a, b) => a - b);
  const mid = Math.floor(xs.length / 2);
  const cx = xs[mid], cy = ys[mid], cz = zs[mid];
  const maxOffsetMeters = 2000;

  const filteredPos = [];
  const filteredCol = [];
  for (let i = 0; i < total; i++) {
    const px = rawPositions[i * 3];
    const py = rawPositions[i * 3 + 1];
    const pz = rawPositions[i * 3 + 2];
    if (Math.hypot(px - cx, py - cy) > maxOffsetMeters || Math.abs(pz - cz) > maxOffsetMeters) continue;
    filteredPos.push(px, py, pz);
    if (hasColor) filteredCol.push(rawColors[i * 3], rawColors[i * 3 + 1], rawColors[i * 3 + 2]);
  }

  const count = Math.floor(filteredPos.length / 3);
  if (!count) return null;

  return {
    positions: new Float32Array(filteredPos),
    colors: hasColor ? new Uint8Array(filteredCol) : null,
    count
  };
}

function syncDeckPointClouds() {
  const deckLayers = [];
  const currentZoom = map.getZoom();

  for (const entry of repoPointCloudItems) {
    const { item, parsedCloud } = entry;
    if (!parsedCloud || !parsedCloud.count || !item.anchor) continue;

    const ov = workingConfig.dataOverrides?.[item.id] || {};
    const target = getEffectiveTarget(item);
    const lensStyle = lensLayerStyles[target] || {};
    const minZoom = Number(ov.pcMinZoom ?? lensStyle.pcMinZoom ?? ATLAS_TUNING.pointCloudMinZoom);

    const isRevealed = Boolean(pointCloudRevealedByClick.get(item.id));
    if (!isRevealed || currentZoom < minZoom) continue;

    const sparseness = Math.max(1, Math.min(20, Number(ov.pcSparseness ?? lensStyle.pcSparseness ?? 1)));
    const sat = Number(ov.pcSaturation ?? lensStyle.pcSaturation ?? 1.0);
    const ptSize = Number(ov.pcPointSize ?? lensStyle.pcPointSize ?? 2.5);
    const vol = getActiveVolumeSpec(item);

    const hex = ov.color || item.color || '#7c3aed';
    const baseR = parseInt(hex.slice(1, 3), 16) || 124;
    const baseG = parseInt(hex.slice(3, 5), 16) || 58;
    const baseB = parseInt(hex.slice(5, 7), 16) || 237;

    const outPos = [];
    const outCol = [];

    for (let i = 0; i < parsedCloud.count; i += sparseness) {
      const px = parsedCloud.positions[i * 3];
      const py = parsedCloud.positions[i * 3 + 1];
      const pz = parsedCloud.positions[i * 3 + 2];
      if (!isPointInsideVolume(px, py, pz, vol)) continue;

      outPos.push(px, py, pz);
      const cr = parsedCloud.colors ? parsedCloud.colors[i * 3] : baseR;
      const cg = parsedCloud.colors ? parsedCloud.colors[i * 3 + 1] : baseG;
      const cb = parsedCloud.colors ? parsedCloud.colors[i * 3 + 2] : baseB;
      const rgba = adjustColorSaturation(cr, cg, cb, sat);
      outCol.push(rgba[0], rgba[1], rgba[2], rgba[3]);
    }

    if (!outPos.length) continue;
    const posArr = new Float32Array(outPos);
    const colArr = new Uint8Array(outCol);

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
    else if (obj.type === 'Feature' && obj.properties) {
      Object.keys(obj.properties).forEach(k => { if (!k.startsWith('_')) keys.add(k); });
    }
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
// 4. BASELINE GEOJSON LAYERS (Reliable Load + Lens Clipping)
// =========================================================
const tooltipEl = document.getElementById('attr-tooltip');
let ttTimer = null;
let ttActiveKey = null;
let ttPos = { x: 0, y: 0 };

function renderTooltipNow(props, style) {
  const rows = (style.tooltipFields || [])
    .filter(k => props && props[k] != null && String(props[k]).trim() !== '')
    .map(k => `<div class="tt-row"><span class="tt-key">${k}:</span>${props[k]}</div>`)
    .join('');
  if (!rows) { tooltipEl.style.display = 'none'; return; }
  applyTooltipBoxStyle(tooltipEl, style);
  tooltipEl.innerHTML = rows;
  tooltipEl.style.display = 'block';
  tooltipEl.style.left = `${ttPos.x + 14}px`;
  tooltipEl.style.top = `${ttPos.y + 14}px`;
}

function showAttrTooltip(x, y, props, style, key = 'default') {
  ttPos = { x, y };
  if (tooltipEl.style.display === 'block' && ttActiveKey === key) {
    tooltipEl.style.left = `${x + 14}px`;
    tooltipEl.style.top = `${y + 14}px`;
    return;
  }
  if (ttActiveKey !== key) {
    clearTimeout(ttTimer);
    tooltipEl.style.display = 'none';
    ttActiveKey = key;
    const delayMs = Math.max(0, Number(style.ttDelay ?? 1.0) * 1000);
    if (delayMs === 0) {
      renderTooltipNow(props, style);
    } else {
      ttTimer = setTimeout(() => {
        if (ttActiveKey === key) renderTooltipNow(props, style);
      }, delayMs);
    }
  }
}

function hideAttrTooltip() {
  clearTimeout(ttTimer);
  ttTimer = null;
  ttActiveKey = null;
  tooltipEl.style.display = 'none';
}

function addStyledGeoJson(id, title, geojson, baseColor, { initialVis = 'visible' } = {}) {
  const srcId = `src-${id}`;
  if (map.getSource(srcId)) {
    const existing = layerMetaMap.get(id);
    if (existing) {
      existing.title = title;
      existing.rawGeojson = geojson;
      map.getSource(srcId).setData(geojson);
      applyGeoLayerStyle(id, existing.style);
    }
    return;
  }

  const geom = detectGeometries(geojson);
  const propKeys = collectPropertyKeys([geojson]);
  const savedLayerStyle = workingConfig.styles[id] || {};
  const defaultClip = workingConfig.styles.basemap?.clipToLens ?? false;
  const style = {
    ...defaultLayerStyle(baseColor, { labelField: '', clipToLens: defaultClip, showTooltip: false }),
    ...savedLayerStyle
  };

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
      layout: {
        visibility: initialVis === 'visible' && style.labelField ? 'visible' : 'none',
        'text-field': style.labelField ? ['get', style.labelField] : '',
        'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10, 14, 12, 17, 14],
        'text-offset': [0, 1.2], 'text-anchor': 'top'
      },
      paint: { 'text-color': '#0f172a', 'text-halo-color': '#f6f5f0', 'text-halo-width': 1.5 }
    });
    subLayerIds.push(`${srcId}-pt`, `${srcId}-label`);

    map.on('mousemove', `${srcId}-pt`, e => {
      const info = layerMetaMap.get(id);
      if (!info?.style.showTooltip || !e.features?.[0]) { hideAttrTooltip(); return; }
      showAttrTooltip(
        e.originalEvent.clientX,
        e.originalEvent.clientY,
        e.features[0].properties,
        info.style,
        `${id}-${JSON.stringify(e.features[0].geometry.coordinates)}`
      );
    });
    map.on('mouseleave', `${srcId}-pt`, hideAttrTooltip);
  }

  layerMetaMap.set(id, {
    id,
    title,
    srcId,
    geom,
    propKeys,
    rawGeojson: geojson,
    style,
    subLayerIds,
    visible: initialVis === 'visible'
  });
  applyGeoLayerStyle(id, style);
}

function applyGeoLayerStyle(id, s) {
  const info = layerMetaMap.get(id);
  if (!info) return;
  info.style = s;
  const dash = s.lineDash === 'dashed' ? [4, 3] : s.lineDash === 'dotted' ? [1, 2] : [1, 0];
  const lw = Number(s.lineWidth), pr = Number(s.pointRadius), sw = Number(s.pointStrokeWidth);
  const ts = Number(s.ttFontSize ?? 12);

  const zoomLineW = ['interpolate', ['linear'], ['zoom'], 10, Math.max(0.4, lw * 0.22), 13, Math.max(0.8, lw * 0.55), 15, lw, 17.5, lw * 1.45];
  const zoomPtR   = ['interpolate', ['linear'], ['zoom'], 10, Math.max(1.2, pr * 0.25), 13, Math.max(2.2, pr * 0.55), 15, pr, 17.5, pr * 1.4];
  const zoomSw    = ['interpolate', ['linear'], ['zoom'], 10, sw * 0.3, 15, sw];
  const zoomTxt   = ['interpolate', ['linear'], ['zoom'], 11, Math.max(9, ts * 0.85), 14.5, ts, 17.5, ts * 1.15];

  if (map.getLayer(`${info.srcId}-fill`)) {
    map.setPaintProperty(`${info.srcId}-fill`, 'fill-color', s.fillColor);
    map.setPaintProperty(`${info.srcId}-fill`, 'fill-opacity', Number(s.fillOpacity));
  }
  if (map.getLayer(`${info.srcId}-poly-outline`)) {
    map.setPaintProperty(`${info.srcId}-poly-outline`, 'line-color', s.lineColor);
    map.setPaintProperty(`${info.srcId}-poly-outline`, 'line-width', zoomLineW);
    map.setPaintProperty(`${info.srcId}-poly-outline`, 'line-opacity', Number(s.lineOpacity));
    map.setPaintProperty(`${info.srcId}-poly-outline`, 'line-dasharray', dash);
  }
  if (map.getLayer(`${info.srcId}-line`)) {
    map.setPaintProperty(`${info.srcId}-line`, 'line-color', s.lineColor);
    map.setPaintProperty(`${info.srcId}-line`, 'line-width', zoomLineW);
    map.setPaintProperty(`${info.srcId}-line`, 'line-opacity', Number(s.lineOpacity));
    map.setPaintProperty(`${info.srcId}-line`, 'line-dasharray', dash);
  }
  if (map.getLayer(`${info.srcId}-pt`)) {
    map.setPaintProperty(`${info.srcId}-pt`, 'circle-color', s.pointColor);
    map.setPaintProperty(`${info.srcId}-pt`, 'circle-radius', zoomPtR);
    map.setPaintProperty(`${info.srcId}-pt`, 'circle-opacity', Number(s.pointOpacity));
    map.setPaintProperty(`${info.srcId}-pt`, 'circle-stroke-color', s.pointStrokeColor);
    map.setPaintProperty(`${info.srcId}-pt`, 'circle-stroke-width', zoomSw);
  }
  if (map.getLayer(`${info.srcId}-label`)) {
    const showLbl = info.visible && Boolean(s.labelField);
    map.setLayoutProperty(`${info.srcId}-label`, 'visibility', showLbl ? 'visible' : 'none');
    map.setLayoutProperty(`${info.srcId}-label`, 'text-size', zoomTxt);
    if (s.labelField) map.setLayoutProperty(`${info.srcId}-label`, 'text-field', ['get', s.labelField]);
  }
  syncBaselineLensVisibility();
}

function setGeoLayerVisibility(id, visible) {
  const info = layerMetaMap.get(id);
  if (!info) return;
  info.visible = visible;
  if (!visible) {
    info.subLayerIds.forEach(lid => {
      if (map.getLayer(lid)) map.setLayoutProperty(lid, 'visibility', 'none');
    });
    return;
  }
  syncBaselineLensVisibility();
}

function getAllCoordsFromGeometry(geom, out = []) {
  if (!geom) return out;
  if (geom.type === 'Point') {
    if (Array.isArray(geom.coordinates) && typeof geom.coordinates[0] === 'number') {
      out.push(geom.coordinates);
    }
  } else if (Array.isArray(geom.coordinates)) {
    const walk = arr => {
      if (!Array.isArray(arr)) return;
      if (typeof arr[0] === 'number' && typeof arr[1] === 'number') {
        out.push(arr);
      } else {
        arr.forEach(walk);
      }
    };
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
    if (Math.hypot(pt.x - state.mouseX, pt.y - state.mouseY) <= radiusPx) {
      return true;
    }
  }

  if (g?.type === 'Polygon' || g?.type === 'MultiPolygon') {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const c of coords) {
      const pt = map.project(c);
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
    }
    if (
      state.mouseX >= minX - radiusPx &&
      state.mouseX <= maxX + radiusPx &&
      state.mouseY >= minY - radiusPx &&
      state.mouseY <= maxY + radiusPx
    ) {
      return true;
    }
  }
  return false;
}

function syncBaselineLensVisibility() {
  const anyClipped = baselineIds.some(id => {
    const info = layerMetaMap.get(id);
    return info && info.visible && Boolean(info.style.clipToLens);
  });

  if (state.lensMode === null) {
    if (anyClipped && state.showBaseline && state.mouseX >= 0 && state.mouseY >= 0) {
      lensEl.style.display = 'block';
      lensEl.style.left = `${state.mouseX}px`;
      lensEl.style.top = `${state.mouseY}px`;
      setLensHole(state.mouseX, state.mouseY, true);
      lensHint.textContent = 'Sweep to reveal baseline';
    } else {
      lensEl.style.display = 'none';
      setLensHole(0, 0, false);
    }
  }

  baselineIds.forEach(id => {
    const info = layerMetaMap.get(id);
    const src = map.getSource(info?.srcId);
    if (!info || !src) return;

    if (!info.visible || !state.showBaseline) {
      info.subLayerIds.forEach(lid => {
        if (map.getLayer(lid)) map.setLayoutProperty(lid, 'visibility', 'none');
      });
      return;
    }

    if (!info.style.clipToLens || state.mouseX < 0 || state.mouseY < 0) {
      if (info.rawGeojson) src.setData(info.rawGeojson);
      info.subLayerIds.forEach(lid => {
        if (!map.getLayer(lid)) return;
        if (lid.endsWith('-label')) {
          map.setLayoutProperty(lid, 'visibility', info.style.labelField ? 'visible' : 'none');
        } else {
          map.setLayoutProperty(lid, 'visibility', 'visible');
        }
      });
      return;
    }

    const raw = info.rawGeojson;
    const feats = raw?.type === 'FeatureCollection' ? raw.features || [] : raw ? [raw] : [];
    const visibleFeats = feats.filter(f => doesFeatureTouchLens(f, ATLAS_TUNING.lensRadiusPx));

    src.setData({ type: 'FeatureCollection', features: visibleFeats });

    info.subLayerIds.forEach(lid => {
      if (!map.getLayer(lid)) return;
      if (lid.endsWith('-label')) {
        map.setLayoutProperty(lid, 'visibility', visibleFeats.length && info.style.labelField ? 'visible' : 'none');
      } else {
        map.setLayoutProperty(lid, 'visibility', visibleFeats.length ? 'visible' : 'none');
      }
    });
  });
}

// Moves the cut-out in the base-map desaturation overlay so the lens shows the unfiltered map.
function setLensHole(x, y, visible) {
  const st = document.documentElement.style;
  st.setProperty('--lens-x', visible ? `${x}px` : '-9999px');
  st.setProperty('--lens-y', visible ? `${y}px` : '-9999px');
}

function applyBasemapStyle(bm) {
  if (!bm) return;
  if (bm.opacity != null) document.documentElement.style.setProperty('--map-opacity', bm.opacity);
  if (bm.brightness != null) document.documentElement.style.setProperty('--map-brightness', bm.brightness);
  if (bm.saturation != null) {
    document.documentElement.style.setProperty('--map-saturation', bm.saturation);
    const d = document.getElementById('base-desat');
    if (d) d.style.display = Math.abs(Number(bm.saturation) - 1) < 0.01 ? 'none' : 'block';
  }
  if (bm.lensSaturation != null) document.documentElement.style.setProperty('--lens-saturation', bm.lensSaturation);
  if (bm.lensSize != null) {
    document.documentElement.style.setProperty('--lens-size', `${bm.lensSize}px`);
    ATLAS_TUNING.lensRadiusPx = Number(bm.lensSize) / 2;
  }
  if (bm.edgeScale != null && map.getLayer('atlas-building-ink-edges')) {
    const k = Number(bm.edgeScale);
    map.setPaintProperty('atlas-building-ink-edges', 'line-width', [
      'interpolate', ['linear'], ['zoom'],
      13, ATLAS_TUNING.buildingEdgeWidthMin * k,
      16, ATLAS_TUNING.buildingEdgeWidthMax * k
    ]);
  }
  if (bm.clipToLens != null) {
    baselineIds.forEach(bid => {
      const info = layerMetaMap.get(bid);
      if (info) info.style.clipToLens = Boolean(bm.clipToLens);
    });
  }
  syncBaselineLensVisibility();
}

function applyAllSavedStyles() {
  layerMetaMap.forEach((info, id) => {
    if (workingConfig.styles[id]) applyGeoLayerStyle(id, { ...info.style, ...workingConfig.styles[id] });
  });
  ['place', 'networks', 'studio', 'fnftp'].forEach(k => {
    if (workingConfig.styles[k]) lensLayerStyles[k] = { ...lensLayerStyles[k], ...workingConfig.styles[k] };
  });
  applyBasemapStyle(workingConfig.styles.basemap);
  syncLensFeatureSaturation();
  renderLensFeatures();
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
      else if (id.includes('water')) {
        if (layer.type === 'fill') map.setPaintProperty(layer.id, 'fill-color', '#9fc5de');
        if (layer.type === 'line') map.setPaintProperty(layer.id, 'line-color', '#7baac9');
      } else if (id.includes('park') || id.includes('grass') || id.includes('wood') || id.includes('landcover') || id.includes('landuse')) {
        if (layer.type === 'fill') { map.setPaintProperty(layer.id, 'fill-color', '#b9d4ab'); map.setPaintProperty(layer.id, 'fill-opacity', 0.72); }
      } else if (layer.type === 'line' && (id.includes('road') || id.includes('highway') || id.includes('street') || id.includes('path') || id.includes('rail'))) {
        const major = id.includes('motorway') || id.includes('trunk') || id.includes('primary');
        map.setPaintProperty(layer.id, 'line-color', major ? '#c49a6c' : '#c7c5bc');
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
        map.setPaintProperty(layer.id, 'text-color', '#475569');
        map.setPaintProperty(layer.id, 'text-halo-color', '#f2f0ea');
      }
    } catch { /* ignore */ }
  }

  if (buildingSource && buildingSourceLayer && !map.getLayer('atlas-building-ink-edges')) {
    map.addLayer({
      id: 'atlas-building-ink-edges', type: 'line', source: buildingSource, 'source-layer': buildingSourceLayer, minzoom: 13,
      paint: {
        'line-color': ATLAS_TUNING.buildingEdgeColor,
        'line-width': ['interpolate', ['linear'], ['zoom'], 13, ATLAS_TUNING.buildingEdgeWidthMin, 16, ATLAS_TUNING.buildingEdgeWidthMax],
        'line-opacity': ATLAS_TUNING.buildingEdgeOpacity
      }
    });
  }

  loadRepoLayers().then(() => syncRepoConfig());
  loadRepoAnnotations();
}

map.on('load', () => {
  initMapLayersOnceReady();
});

// =========================================================
// 5. AUTO-LOAD REPO LAYERS + AUTO PLACE MARKERS FOR POINT CLOUDS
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
  if (item.namespace === 'scenarios') return 'studio';
  if (item.namespace === 'fnftp') return 'fnftp';
  return 'baseline';
}

function getEffectiveTitle(item) {
  return workingConfig.dataOverrides?.[item.id]?.title || item.title;
}

function getEffectiveViewType(item) {
  return workingConfig.dataOverrides?.[item.id]?.viewType || item.viewType || 'axo';
}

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
  lensCollections.studio = [STUDIO_DUMMY_GEOJSON];
  fnftpCollections.length = 0;

  for (const { item, geojson } of repoGeojsonItems) {
    if (!geojson) continue;
    const target = getEffectiveTarget(item);
    const title = getEffectiveTitle(item);
    if (target === 'place') lensCollections.place.push(geojson);
    else if (target === 'networks') lensCollections.networks.push(geojson);
    else if (target === 'studio') lensCollections.studio.push(geojson);
    else if (target === 'fnftp') fnftpCollections.push(geojson);
    else {
      addStyledGeoJson(item.id, title, geojson, item.color || '#2563eb', { initialVis: 'visible' });
      if (!baselineIds.includes(item.id)) baselineIds.push(item.id);
    }
  }

  for (const { item } of repoPointCloudItems) {
    const target = getEffectiveTarget(item);
    if (target !== 'place' || !item.anchor) continue;
    const title = getEffectiveTitle(item);
    const viewType = getEffectiveViewType(item);
    const coord = [Number(item.anchor.longitude), Number(item.anchor.latitude)];

    lensCollections.place.push({
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: {
          name: title,
          description: `Point Cloud (${viewType.toUpperCase()})`,
          _color: workingConfig.dataOverrides?.[item.id]?.color || item.color || '#7c3aed',
          _viewType: viewType,
          _pointCloudId: item.id,
          _cam: buildMarkerCamera(coord, viewType, 'place')
        },
        geometry: {
          type: 'Point',
          coordinates: coord
        }
      }]
    });
  }

  renderBaselineOrbit();
  renderLensFeatures();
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
    const subBtn = document.createElement('button');
    subBtn.className = `sub-orb ${info.visible ? 'on' : ''}`;
    subBtn.textContent = info.title;
    subBtn.addEventListener('click', () => {
      const nextVis = !info.visible;
      setGeoLayerVisibility(id, nextVis);
      subBtn.classList.toggle('on', nextVis);
    });
    const badge = document.createElement('span');
    badge.className = 'edit-badge'; badge.textContent = '✎'; badge.title = `Edit ${info.title}`;
    badge.addEventListener('click', ev => { ev.stopPropagation(); openStyleEditor('geo', id); });
    subBtn.appendChild(badge);
    baseOrbit.appendChild(subBtn);
  }
}

async function loadRepoLayers() {
  const listEl = document.getElementById('repo-layer-list');
  repoGeojsonItems = [];
  repoPointCloudItems = [];

  try {
    const res = await fetch(`./data/layers.json?v=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) {
      listEl.innerHTML = `<span style="color:#dc2626;font-size:11px;">Could not load layers.json (${res.status}). Run .\\push.</span>`;
      repoDataLoaded = true;
      rebuildDynamicCollections();
      return;
    }
    const registry = await res.json();
    if (!Array.isArray(registry)) {
      listEl.innerHTML = '<span style="color:#dc2626;font-size:11px;">layers.json is not an array.</span>';
      repoDataLoaded = true;
      rebuildDynamicCollections();
      return;
    }

    for (const item of registry) {
      if (!item || !item.url) continue;
      if (item.format === 'pointcloud') {
        try {
          const pRes = await fetch(`${item.url}?v=${Date.now()}`, { cache: 'no-store' });
          if (!pRes.ok) throw new Error(`Point cloud missing (${pRes.status})`);
          const buf = await pRes.arrayBuffer();
          const parsedCloud = parsePlyBuffer(buf);
          if (!parsedCloud || !parsedCloud.count) throw new Error('Could not parse PLY vertices');
          if (!item.anchor) throw new Error('Missing georeference anchor (.rsinfo / shift)');
          if (!pointCloudRevealedByClick.has(item.id)) pointCloudRevealedByClick.set(item.id, false);
          repoPointCloudItems.push({ item, parsedCloud });
        } catch (err) {
          repoPointCloudItems.push({ item, parsedCloud: null, error: err.message });
        }
        continue;
      }

      if (item.format === 'geojson') {
        try {
          const gRes = await fetch(`${item.url}?v=${Date.now()}`, { cache: 'no-store' });
          if (!gRes.ok) throw new Error(`File missing (${gRes.status})`);
          const geojson = await gRes.json();
          const coord = getFirstCoord(geojson);
          if (coord && (Math.abs(coord[0]) > 180 || Math.abs(coord[1]) > 90)) {
            repoGeojsonItems.push({ item, geojson: null, error: 'Wrong CRS (export as EPSG:4326)' });
            continue;
          }
          repoGeojsonItems.push({ item, geojson, coord });
        } catch (err) {
          repoGeojsonItems.push({ item, geojson: null, error: err.message || 'Could not load GeoJSON' });
        }
      }
    }

    repoDataLoaded = true;
    rebuildDynamicCollections();
  } catch (err) {
    repoDataLoaded = true;
    listEl.innerHTML = `<span style="color:#dc2626;font-size:11px;">Failed loading layers: ${err.message}</span>`;
    rebuildDynamicCollections();
  }
}

// =========================================================
// 6. UNIFIED DISCOVERY LENS (Place, Networks, Studio) + FNFTP
// =========================================================
const state = {
  viewMode: 'axo',
  showBaseline: true,
  lensMode: null,
  activePointKey: null,
  mouseX: -999,
  mouseY: -999
};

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
const lensPointsOverlay = document.getElementById('lens-points-overlay');
const fnftpOverlay = document.getElementById('fnftp-overlay');
const lensEl = document.getElementById('place-lens');
const lensHint = document.getElementById('lens-hint');

let lensPointEntries = [];
let fnftpEntries = [];

forwardWheelToMap(lensSvg);

function ringToPath(ring) {
  return ring.map((c, idx) => {
    const pt = map.project(c);
    return `${idx === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
  }).join(' ');
}

// ---------- Network links between Networks-layer markers ----------
// Topology is computed in lon/lat space (stable under pan/zoom) and cached; the lens SVG is already
// clipped to the lens circle, so the links only ever appear inside the lens.
let netEdgeCache = { key: '', edges: [] };

function buildNetworkEdges(pts, mode, k, maxKm) {
  const n = pts.length;
  if (n < 2) return [];
  const key = `${mode}|${k}|${maxKm}|${n}|${pts[0]}|${pts[n - 1]}`;
  if (netEdgeCache.key === key) return netEdgeCache.edges;

  const lat0 = pts.reduce((a, p) => a + p[1], 0) / n;
  const cx = Math.cos(lat0 * Math.PI / 180);
  const P = pts.map(p => [p[0] * cx, p[1]]);
  const dist = (i, j) => Math.hypot(P[i][0] - P[j][0], P[i][1] - P[j][1]);
  const maxDeg = Number(maxKm) > 0 ? Number(maxKm) / 111.32 : Infinity;
  const seen = new Set();
  const edges = [];
  const add = (i, j) => {
    if (i === j || dist(i, j) > maxDeg) return;
    const a = Math.min(i, j), b = Math.max(i, j), id = a * n + b;
    if (seen.has(id)) return;
    seen.add(id); edges.push([a, b]);
  };

  let useMode = mode;
  if (useMode === 'all' && n * (n - 1) / 2 > 3000) useMode = 'nearest';

  if (useMode === 'all') {
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) add(i, j);
  } else if (useMode === 'mst') {
    const inTree = new Array(n).fill(false), best = new Array(n).fill(Infinity), from = new Array(n).fill(-1);
    best[0] = 0;
    for (let it = 0; it < n; it++) {
      let u = -1;
      for (let i = 0; i < n; i++) if (!inTree[i] && (u === -1 || best[i] < best[u])) u = i;
      inTree[u] = true;
      if (from[u] >= 0) add(from[u], u);
      for (let v = 0; v < n; v++) if (!inTree[v]) { const d = dist(u, v); if (d < best[v]) { best[v] = d; from[v] = u; } }
    }
  } else {
    const kk = Math.max(1, Math.round(Number(k) || 2));
    for (let i = 0; i < n; i++) {
      const order = [];
      for (let j = 0; j < n; j++) if (j !== i) order.push([dist(i, j), j]);
      order.sort((a, b) => a[0] - b[0]);
      order.slice(0, kk).forEach(([, j]) => add(i, j));
    }
  }
  netEdgeCache = { key, edges };
  return edges;
}

function drawNetworkLinks(svg, pts, style, zScale) {
  if (!style.netLinks || pts.length < 2) return;
  const edges = buildNetworkEdges(pts, style.netMode || 'nearest', style.netK, style.netMaxKm);
  if (!edges.length) return;
  const proj = pts.map(c => map.project(c));
  const d = edges.map(([a, b]) =>
    `M${proj[a].x.toFixed(1)},${proj[a].y.toFixed(1)}L${proj[b].x.toFixed(1)},${proj[b].y.toFixed(1)}`).join('');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('class', 'lens-net-links');
  path.setAttribute('d', d);
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', style.netColor || style.lineColor);
  path.setAttribute('stroke-width', String(Math.max(0.6, Number(style.netWidth ?? 1.2) * zScale)));
  path.setAttribute('stroke-opacity', String(style.netOpacity ?? 0.6));
  path.setAttribute('stroke-linecap', 'round');
  const dash = style.netDash === 'dashed' ? '6 4' : style.netDash === 'dotted' ? '1.5 4' : '';
  if (dash) path.setAttribute('stroke-dasharray', dash);
  path.style.pointerEvents = 'none';
  svg.appendChild(path);
}

function renderLensFeatures() {
  lensSvg.innerHTML = '';
  lensPointsOverlay.innerHTML = '';
  lensPointEntries = [];
  hideAttrTooltip();

  if (!['place', 'networks', 'studio'].includes(state.lensMode)) {
    lensSvg.style.display = 'none';
    updateLens();
    return;
  }

  lensSvg.style.display = 'block';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const mode = state.lensMode;
  const style = lensLayerStyles[mode];
  const collections = lensCollections[mode] || [];
  const zScale = getZoomScale();
  const scaledLineW = Math.max(0.8, Number(style.lineWidth) * zScale);
  const dashAttr = style.lineDash === 'dashed' ? '8 5' : style.lineDash === 'dotted' ? '2 5' : '';
  let idxCounter = 0;
  const netPts = [];
  // Representative anchor for linking: the point itself, or the centre of a polygon / line.
  const addNetAnchor = (coords) => {
    if (mode !== 'networks' || !coords || !coords.length) return;
    let sx = 0, sy = 0, n = 0;
    coords.forEach(c => { if (Number.isFinite(c[0]) && Number.isFinite(c[1])) { sx += c[0]; sy += c[1]; n++; } });
    if (n) netPts.push([sx / n, sy / n]);
  };

  const processFeature = (feat) => {
    if (!feat) return;
    if (feat.type === 'FeatureCollection') { (feat.features || []).forEach(processFeature); return; }
    const g = feat.type === 'Feature' ? feat.geometry : feat;
    const props = feat.properties || {};
    if (!g) return;

    const drawPolygon = (rings) => {
      addNetAnchor(rings[0]);
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('class', 'lens-poly');
      p.setAttribute('d', rings.map(r => ringToPath(r) + ' Z').join(' '));
      p.setAttribute('fill', style.fillColor);
      p.setAttribute('fill-opacity', String(style.fillOpacity));
      p.setAttribute('stroke', style.lineColor);
      p.setAttribute('stroke-width', String(scaledLineW));
      p.setAttribute('stroke-opacity', String(style.lineOpacity));
      if (dashAttr) p.setAttribute('stroke-dasharray', dashAttr);
      lensSvg.appendChild(p);
    };

    const drawLine = (coords) => {
      addNetAnchor(coords);
      const d = ringToPath(coords);
      const grp = document.createElementNS(SVG_NS, 'g');
      grp.setAttribute('class', 'lens-line-group');
      grp.style.setProperty('--line-w', `${scaledLineW}px`);

      const casing = document.createElementNS(SVG_NS, 'path');
      casing.setAttribute('class', 'lens-line-casing');
      casing.setAttribute('d', d);
      casing.setAttribute('stroke-width', String(scaledLineW + 4));

      const main = document.createElementNS(SVG_NS, 'path');
      main.setAttribute('class', 'lens-line-main');
      main.setAttribute('d', d);
      main.setAttribute('stroke', style.lineColor);
      main.setAttribute('stroke-width', String(scaledLineW));
      main.setAttribute('stroke-opacity', String(style.lineOpacity));
      if (dashAttr) main.setAttribute('stroke-dasharray', dashAttr);

      const hit = document.createElementNS(SVG_NS, 'path');
      hit.setAttribute('class', 'lens-line-hit');
      hit.setAttribute('d', d);

      grp.append(casing, main, hit);
      lensSvg.appendChild(grp);
    };

    const drawPoint = (coord) => {
      const key = `${mode}-${idxCounter++}`;
      if (mode === 'networks') netPts.push(coord);
      const el = document.createElement('div');
      el.className = 'place-node';
      el.style.setProperty('--p-color', props._color || style.pointColor);
      el.style.setProperty('--pt-scale', String(style.pointScale ?? 1.0));

      const lblField = style.labelField;
      const lblText = lblField && props[lblField] != null ? String(props[lblField]) : '';
      const subText = mode === 'place' || mode === 'studio' ? (props.description || '') : '';

      const ring = document.createElement('div');
      ring.className = 'place-ring';
      ring.innerHTML = '<div class="place-core"></div>';
      el.appendChild(ring);

      if (lblText) {
        const card = document.createElement('div');
        card.className = 'place-card';
        applyTooltipBoxStyle(card, style);
        card.innerHTML = `${lblText}${subText ? `<small>${subText}</small>` : ''}`;
        el.appendChild(card);
      }

      el.addEventListener('click', ev => {
        ev.stopPropagation();
        state.activePointKey = key;

        if (props._pointCloudId) {
          pointCloudRevealedByClick.set(props._pointCloudId, true);
        }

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

      el.addEventListener('mousemove', ev => {
        if (style.showTooltip) showAttrTooltip(ev.clientX, ev.clientY, props, style, key);
      });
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
  if (mode === 'networks') drawNetworkLinks(lensSvg, netPts, style, zScale);
  updateLens();
}

function renderFnftpPoints() {
  fnftpOverlay.innerHTML = '';
  fnftpEntries = [];

  if (state.lensMode !== 'fnftp') return;
  const style = lensLayerStyles.fnftp;

  const processFeature = (feat) => {
    if (!feat) return;
    if (feat.type === 'FeatureCollection') { (feat.features || []).forEach(processFeature); return; }
    const g = feat.type === 'Feature' ? feat.geometry : feat;
    const props = feat.properties || {};
    if (!g) return;

    const addDot = (coord) => {
      const el = document.createElement('div');
      el.className = 'fnftp-node';
      el.style.setProperty('--fnftp-c', style.pointColor);
      el.style.setProperty('--dot-size', `${style.dotSize ?? 14}px`);
      el.style.setProperty('--dot-opacity', String(style.pointOpacity ?? 0.95));
      el.style.setProperty('--pulse-delay', `${-(Math.random() * 2.8).toFixed(2)}s`);
      el.style.setProperty('--pulse-dur', `${(2.0 + Math.random() * 1.2).toFixed(2)}s`);

      const dot = document.createElement('div');
      dot.className = 'fnftp-dot';
      el.appendChild(dot);

      const titleField = style.labelField || 'name';
      const titleVal = props[titleField] || props.name || 'FNFTP Point';
      const attrHtml = style.showTooltip
        ? (style.tooltipFields || ['name', 'description'])
            .filter(k => k !== titleField && props[k] != null && String(props[k]).trim() !== '')
            .map(k => `<div class="fn-attr"><strong>${k}:</strong> ${props[k]}</div>`)
            .join('')
        : '';

      const card = document.createElement('div');
      card.className = 'fnftp-card';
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
  setLensHole(state.mouseX, state.mouseY, active);

  if (state.lensMode === 'fnftp') {
    lensSvg.style.display = 'none';
    let found = false;
    const delayMs = Math.max(0, Number(lensLayerStyles.fnftp.ttDelay ?? 1.0) * 1000);

    fnftpEntries.forEach(({ coords, el }) => {
      const pt = map.project(coords);
      el.style.left = `${pt.x}px`; el.style.top = `${pt.y}px`;
      const inside = Math.hypot(pt.x - state.mouseX, pt.y - state.mouseY) < ATLAS_TUNING.lensRadiusPx;
      if (inside) found = true;

      if (!inside) {
        clearTimeout(el._fnftpTimer);
        el._fnftpTimer = null;
        el.classList.remove('lensed');
      } else if (!el.classList.contains('lensed') && !el._fnftpTimer) {
        if (delayMs === 0) {
          el.classList.add('lensed');
        } else {
          el._fnftpTimer = setTimeout(() => {
            el._fnftpTimer = null;
            el.classList.add('lensed');
          }, delayMs);
        }
      }
    });

    lensEl.classList.toggle('locked', found);
    lensEl.classList.remove('warm');
    lensHint.textContent = fnftpEntries.length ? 'Hover FNFTP points with lens' : 'Drop GeoJSONs in data/fnftp/';
    return;
  }

  if (['place', 'networks', 'studio'].includes(state.lensMode)) {
    lensSvg.style.display = 'block';
    lensSvg.style.clipPath = `circle(${ATLAS_TUNING.lensRadiusPx}px at ${state.mouseX}px ${state.mouseY}px)`;
    lensSvg.style.webkitClipPath = `circle(${ATLAS_TUNING.lensRadiusPx}px at ${state.mouseX}px ${state.mouseY}px)`;

    let closestDist = Infinity, foundInside = false;
    lensPointEntries.forEach(({ key, coords, el }) => {
      const pt = map.project(coords);
      el.style.left = `${pt.x}px`; el.style.top = `${pt.y}px`;
      const isActive = state.activePointKey === key;
      el.classList.toggle('is-active', isActive);
      const dist = Math.hypot(pt.x - state.mouseX, pt.y - state.mouseY);
      if (dist < closestDist) closestDist = dist;
      if (dist < ATLAS_TUNING.lensRadiusPx || isActive) {
        el.classList.add('revealed');
        if (dist < ATLAS_TUNING.lensRadiusPx) foundInside = true;
      } else el.classList.remove('revealed');
    });

    lensEl.classList.toggle('locked', foundInside);
    lensEl.classList.toggle('warm', !foundInside && closestDist < 260);
    lensHint.textContent = foundInside ? 'Hover & click to explore' : `Sweep to reveal ${state.lensMode}`;
  } else {
    lensSvg.style.display = 'none';
  }
}

window.addEventListener('mousemove', e => {
  state.mouseX = e.clientX;
  state.mouseY = e.clientY;
  if (state.lensMode) updateLens();
  syncBaselineLensVisibility();
});

map.on('move', () => {
  syncZoomScale();
  if (state.lensMode === 'fnftp') updateLens();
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
    const viewType = getEffectiveViewType(item);

    const card = document.createElement('div');
    card.className = 'dc-card';

    const top = document.createElement('div');
    top.className = 'dc-top';
    top.innerHTML = `
      <div>
        <strong>${title}</strong>
        <div class="dc-meta">Folder: <code>${item.namespace}</code> · Type: <code>${kind}</code>${item.anchor ? ` · [${item.anchor.longitude}, ${item.anchor.latitude}]` : ''}</div>
        ${error ? `<div style="color:#dc2626;font-size:10px;">${error}</div>` : ''}
      </div>
    `;
    card.appendChild(top);

    const titleInput = document.createElement('input');
    titleInput.value = title;
    titleInput.placeholder = 'Layer / Marker Title';
    titleInput.addEventListener('change', e => {
      workingConfig.dataOverrides[item.id] = { ...ov, title: e.target.value.trim() || item.title };
      hasUnsavedChanges = true;
      rebuildDynamicCollections();
    });

    const controls = document.createElement('div');
    controls.className = 'dc-controls';

    const targetSel = document.createElement('select');
    targetSel.innerHTML = ['baseline', 'place', 'networks', 'studio', 'fnftp']
      .map(t => `<option value="${t}" ${target === t ? 'selected' : ''}>Button: ${t}</option>`)
      .join('');
    targetSel.addEventListener('change', e => {
      workingConfig.dataOverrides[item.id] = { ...workingConfig.dataOverrides[item.id], target: e.target.value };
      hasUnsavedChanges = true;
      rebuildDynamicCollections();
    });

    const viewSel = document.createElement('select');
    viewSel.innerHTML = ['axo', 'ortho', 'perspective']
      .map(v => `<option value="${v}" ${viewType === v ? 'selected' : ''}>View: ${v}</option>`)
      .join('');
    viewSel.addEventListener('change', e => {
      workingConfig.dataOverrides[item.id] = { ...workingConfig.dataOverrides[item.id], viewType: e.target.value };
      hasUnsavedChanges = true;
      rebuildDynamicCollections();
    });

    controls.append(targetSel, viewSel);

    const actions = document.createElement('div');
    actions.className = 'dc-actions';

    if (kind === 'pointcloud' && item.anchor) {
      const isOn = Boolean(pointCloudRevealedByClick.get(item.id));
      const visBtn = document.createElement('button');
      visBtn.className = `mini-btn ${isOn ? 'on' : ''}`;
      visBtn.textContent = isOn ? 'Cloud: ON' : 'Cloud: OFF';
      visBtn.addEventListener('click', () => {
        pointCloudRevealedByClick.set(item.id, !isOn);
        syncDeckPointClouds();
        renderDataCentreList();
      });
      actions.appendChild(visBtn);

      const flyBtn = document.createElement('button');
      flyBtn.className = 'mini-btn';
      flyBtn.textContent = 'Show & Fly';
      flyBtn.addEventListener('click', () => {
        pointCloudRevealedByClick.set(item.id, true);
        const cam = buildMarkerCamera([Number(item.anchor.longitude), Number(item.anchor.latitude)], viewType, 'place');
        map.flyTo({ ...cam, duration: 1000 });
        syncDeckPointClouds();
        renderDataCentreList();
      });
      actions.appendChild(flyBtn);
    } else if (kind === 'geojson') {
      if (entry.coord) {
        const zBtn = document.createElement('button');
        zBtn.className = 'mini-btn';
        zBtn.textContent = 'Zoom';
        zBtn.addEventListener('click', () => map.flyTo({ center: [entry.coord[0], entry.coord[1]], zoom: 16 }));
        actions.appendChild(zBtn);
      }
      if (layerMetaMap.has(item.id)) {
        const stBtn = document.createElement('button');
        stBtn.className = 'mini-btn';
        stBtn.textContent = 'Style';
        stBtn.addEventListener('click', () => openStyleEditor('geo', item.id));
        actions.appendChild(stBtn);
      }
    }

    card.append(titleInput, controls, actions);
    listEl.appendChild(card);
  }
}

// =========================================================
// 8. EDIT MODE, STYLE + SIZE + EXTENT + VOLUME + TOOLTIP EDITOR
// =========================================================
const popStyle = document.getElementById('pop-style');
const styleControlsEl = document.getElementById('style-controls');

function buildClippingVolumeControls(styleObj, onUpdate) {
  const grp = makeGroup('Clipping Volume (Point Cloud)');
  const volSel = makeSelectField(
    'Volume Shape',
    styleObj.clipVolumeType || 'none',
    ['none', 'cube', 'cuboid', 'sphere', 'cylinder'],
    v => { styleObj.clipVolumeType = v; onUpdate(); }
  );
  grp.appendChild(volSel);

  if (styleObj.clipVolumeType === 'cube') {
    grp.appendChild(makeRangeField('Cube Edge (m)', styleObj.clipSizeX ?? 120, 10, 800, 5, v => { styleObj.clipSizeX = v; onUpdate(); }));
  } else if (styleObj.clipVolumeType === 'cuboid') {
    grp.append(
      makeRangeField('Width X (m)', styleObj.clipSizeX ?? 120, 10, 800, 5, v => { styleObj.clipSizeX = v; onUpdate(); }),
      makeRangeField('Depth Y (m)', styleObj.clipSizeY ?? 120, 10, 800, 5, v => { styleObj.clipSizeY = v; onUpdate(); }),
      makeRangeField('Height Z (m)', styleObj.clipSizeZ ?? 120, 10, 800, 5, v => { styleObj.clipSizeZ = v; onUpdate(); })
    );
  } else if (styleObj.clipVolumeType === 'sphere') {
    grp.appendChild(makeRangeField('Sphere Radius (m)', styleObj.clipRadius ?? 80, 5, 500, 5, v => { styleObj.clipRadius = v; onUpdate(); }));
  } else if (styleObj.clipVolumeType === 'cylinder') {
    grp.append(
      makeRangeField('Cylinder Radius (m)', styleObj.clipRadius ?? 80, 5, 500, 5, v => { styleObj.clipRadius = v; onUpdate(); }),
      makeRangeField('Cylinder Height (m)', styleObj.clipHeight ?? 120, 10, 800, 5, v => { styleObj.clipHeight = v; onUpdate(); })
    );
  }
  return grp;
}

function buildPointCloudControls(styleObj, onUpdate) {
  const grp = makeGroup('Point Cloud & Zoom Auto-Hide');
  grp.append(
    makeRangeField('PC Point Size', styleObj.pcPointSize ?? 2.5, 0.5, 12, 0.5, v => { styleObj.pcPointSize = v; onUpdate(); }),
    makeRangeField('Point Sparseness (Step)', styleObj.pcSparseness ?? 1, 1, 15, 1, v => { styleObj.pcSparseness = v; onUpdate(); }),
    makeRangeField('PC Saturation', styleObj.pcSaturation ?? 1.0, 0, 2.5, 0.05, v => { styleObj.pcSaturation = v; onUpdate(); }),
    makeRangeField('Hide Below Zoom', styleObj.pcMinZoom ?? ATLAS_TUNING.pointCloudMinZoom, 12, 19, 0.1, v => { styleObj.pcMinZoom = v; onUpdate(); })
  );
  grp.appendChild(buildClippingVolumeControls(styleObj, () => {
    openStyleEditorCurrentRebuild = true;
    onUpdate();
  }));
  return grp;
}

function buildClickZoomExtentControls(styleObj, onUpdate) {
  const grp = makeGroup('Marker Click Zoom / Extent');
  const zVal = styleObj.clickZoom != null && styleObj.clickZoom !== '' ? Number(styleObj.clickZoom) : 16.5;
  const pVal = styleObj.clickPitch != null && styleObj.clickPitch !== '' ? Number(styleObj.clickPitch) : 58;
  const bVal = styleObj.clickBearing != null && styleObj.clickBearing !== '' ? Number(styleObj.clickBearing) : -35;

  grp.append(
    makeRangeField('Click Zoom Level', zVal, 11, 20, 0.1, v => { styleObj.clickZoom = v; onUpdate(); }),
    makeRangeField('Click Pitch (deg)', pVal, 0, 80, 1, v => { styleObj.clickPitch = v; onUpdate(); }),
    makeRangeField('Click Bearing (deg)', bVal, -180, 180, 5, v => { styleObj.clickBearing = v; onUpdate(); })
  );

  const capBtn = document.createElement('button');
  capBtn.className = 'mini-btn';
  capBtn.style.marginTop = '4px';
  capBtn.textContent = 'Use Current Camera Zoom / Pitch / Bearing';
  capBtn.addEventListener('click', () => {
    styleObj.clickZoom = Number(map.getZoom().toFixed(2));
    styleObj.clickPitch = Math.round(map.getPitch());
    styleObj.clickBearing = Math.round(map.getBearing());
    onUpdate();
    openStyleEditorActiveRefresh();
  });
  grp.appendChild(capBtn);
  return grp;
}

function buildLabelTooltipControls(styleObj, propKeys, onUpdate) {
  const grp = makeGroup('Labels & Tooltip Box');

  const lblDiv = document.createElement('div'); lblDiv.className = 'field';
  lblDiv.innerHTML = `<label>Point Label Field</label><select>
    <option value="">(None)</option>
    ${propKeys.map(k => `<option value="${k}" ${k === styleObj.labelField ? 'selected' : ''}>${k}</option>`).join('')}
  </select>`;
  lblDiv.querySelector('select').addEventListener('change', e => { styleObj.labelField = e.target.value; onUpdate(); });
  grp.appendChild(lblDiv);

  const ttToggle = document.createElement('label'); ttToggle.className = 'chk-row';
  ttToggle.innerHTML = `<input type="checkbox" ${styleObj.showTooltip ? 'checked' : ''} /> <strong>Enable Attribute Tooltip</strong>`;
  ttToggle.querySelector('input').addEventListener('change', e => { styleObj.showTooltip = e.target.checked; onUpdate(); });
  grp.appendChild(ttToggle);

  const attrWrap = document.createElement('div'); attrWrap.className = 'attr-grid';
  propKeys.forEach(k => {
    const pill = document.createElement('label'); pill.className = 'attr-pill';
    const checked = (styleObj.tooltipFields || []).includes(k);
    pill.innerHTML = `<input type="checkbox" ${checked ? 'checked' : ''} /> ${k}`;
    pill.querySelector('input').addEventListener('change', e => {
      const set = new Set(styleObj.tooltipFields || []);
      if (e.target.checked) set.add(k); else set.delete(k);
      styleObj.tooltipFields = [...set];
      onUpdate();
    });
    attrWrap.appendChild(pill);
  });
  grp.appendChild(attrWrap);

  grp.append(
    makeSelectField('Tooltip Style', styleObj.ttTheme || 'dark', ['dark', 'light', 'glass', 'minimal'], v => { styleObj.ttTheme = v; onUpdate(); }),
    makeSelectField('Tooltip Font', styleObj.ttFont || 'sans', ['sans', 'mono', 'serif'], v => { styleObj.ttFont = v; onUpdate(); }),
    makeRangeField('Text Size (px)', styleObj.ttFontSize ?? 12, 9, 20, 0.5, v => { styleObj.ttFontSize = v; onUpdate(); }),
    makeRangeField('Box Max Width (px)', styleObj.ttBoxWidth ?? 230, 120, 380, 10, v => { styleObj.ttBoxWidth = v; onUpdate(); }),
    makeRangeField('Box Padding (px)', styleObj.ttPadding ?? 8, 3, 18, 1, v => { styleObj.ttPadding = v; onUpdate(); }),
    makeRangeField('Corner Radius (px)', styleObj.ttRadius ?? 10, 0, 20, 1, v => { styleObj.ttRadius = v; onUpdate(); }),
    makeRangeField('Hover Delay (s)', styleObj.ttDelay ?? 1.0, 0, 3, 0.1, v => { styleObj.ttDelay = v; onUpdate(); })
  );
  return grp;
}

let lastEditorTarget = null;
let openStyleEditorCurrentRebuild = false;

function openStyleEditorActiveRefresh() {
  if (lastEditorTarget) openStyleEditor(lastEditorTarget.kind, lastEditorTarget.id, true);
}

function openStyleEditor(kind, id, keepOpen = false) {
  lastEditorTarget = { kind, id };
  if (!keepOpen) closeAllPopovers();
  styleControlsEl.innerHTML = '';

  if (kind === 'basemap') {
    document.getElementById('style-title').textContent = 'Edit Base Map & Lens';
    const cur = {
      opacity: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--map-opacity')) || 0.72,
      brightness: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--map-brightness')) || 1.06,
      saturation: (() => { const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--map-saturation')); return Number.isFinite(v) ? v : 1; })(),
      lensSaturation: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--lens-saturation')) || 2.2,
      lensSize: ATLAS_TUNING.lensRadiusPx * 2,
      edgeScale: 1.0,
      clipToLens: false,
      ...(workingConfig.styles.basemap || {})
    };
    const update = () => {
      workingConfig.styles.basemap = { ...cur };
      hasUnsavedChanges = true;
      applyBasemapStyle(cur);
      updateLens();
    };
    const clipChk = document.createElement('label');
    clipChk.className = 'chk-row';
    clipChk.innerHTML = `<input type="checkbox" ${cur.clipToLens ? 'checked' : ''} /> <strong>Clip Baseline to Lens</strong>`;
    clipChk.querySelector('input').addEventListener('change', e => {
      cur.clipToLens = e.target.checked;
      baselineIds.forEach(bid => {
        const info = layerMetaMap.get(bid);
        if (info) {
          info.style.clipToLens = cur.clipToLens;
          workingConfig.styles[bid] = { ...info.style };
        }
      });
      update();
    });
    styleControlsEl.append(
      clipChk,
      makeRangeField('Map Opacity', cur.opacity, 0.2, 1, 0.05, v => { cur.opacity = v; update(); }),
      makeRangeField('Map Lightness', cur.brightness, 0.85, 1.3, 0.02, v => { cur.brightness = v; update(); }),
      makeRangeField('Base Map Saturation', cur.saturation, 0, 2, 0.05, v => { cur.saturation = v; update(); }),
      makeRangeField('Lens Map Saturation (unfiltered copy)', cur.lensSaturation, 0, 12, 0.2, v => { cur.lensSaturation = v; update(); }),
      makeRangeField('Building Edge Size', cur.edgeScale, 0.3, 2.5, 0.1, v => { cur.edgeScale = v; update(); }),
      makeRangeField('Lens Diameter (px)', cur.lensSize, 130, 360, 10, v => { cur.lensSize = v; update(); })
    );
  } else if (kind === 'lens' || kind === 'fnftp') {
    const key = kind === 'fnftp' ? 'fnftp' : id;
    const s = { ...lensLayerStyles[key] };
    const propKeys = collectPropertyKeys(key === 'fnftp' ? fnftpCollections : lensCollections[key]);
    document.getElementById('style-title').textContent = `Edit ${key.toUpperCase()} Style`;

    const update = () => {
      lensLayerStyles[key] = { ...s };
      workingConfig.styles[key] = { ...s };
      hasUnsavedChanges = true;
      syncLensFeatureSaturation();
      if (key === 'fnftp') renderFnftpPoints(); else renderLensFeatures();
      syncDeckPointClouds();
      if (openStyleEditorCurrentRebuild) {
        openStyleEditorCurrentRebuild = false;
        openStyleEditor(kind, id, true);
      }
    };

    const lensGrp = makeGroup('Lens Appearance & Saturation');
    lensGrp.appendChild(
      makeRangeField('Saturation in Lens', s.lensSaturation ?? 1.4, 0, 3.5, 0.05, v => { s.lensSaturation = v; update(); })
    );
    styleControlsEl.appendChild(lensGrp);

    if (key !== 'fnftp') {
      const fillGrp = makeGroup('Polygon Fill');
      fillGrp.append(makeColorField('Fill Color', s.fillColor, v => { s.fillColor = v; update(); }), makeRangeField('Fill Opacity', s.fillOpacity, 0, 1, 0.05, v => { s.fillOpacity = v; update(); }));
      const lineGrp = makeGroup('Line & Outline');
      lineGrp.append(makeColorField('Line Color', s.lineColor, v => { s.lineColor = v; update(); }), makeRangeField('Line Thickness (px)', s.lineWidth, 1, 14, 0.5, v => { s.lineWidth = v; update(); }), makeRangeField('Line Opacity', s.lineOpacity, 0, 1, 0.05, v => { s.lineOpacity = v; update(); }), makeSelectField('Line Pattern', s.lineDash, ['solid', 'dashed', 'dotted'], v => { s.lineDash = v; update(); }));
      styleControlsEl.append(fillGrp, lineGrp);
    }

    const ptGrp = makeGroup('Point Style & Size');
    ptGrp.append(makeColorField('Point Color', s.pointColor, v => { s.pointColor = v; update(); }));
    if (key === 'fnftp') {
      ptGrp.append(
        makeRangeField('Dot Size (px)', s.dotSize ?? 14, 6, 30, 1, v => { s.dotSize = v; update(); }),
        makeRangeField('Dot Opacity', s.pointOpacity ?? 0.95, 0.2, 1, 0.05, v => { s.pointOpacity = v; update(); })
      );
    } else {
      ptGrp.append(makeRangeField('Marker Size Scale', s.pointScale ?? 1.0, 0.4, 2.0, 0.05, v => { s.pointScale = v; update(); }));
    }

    styleControlsEl.append(ptGrp);
    if (key === 'networks') styleControlsEl.appendChild(buildNetworkLinkControls(s, update));
    if (['place', 'networks', 'studio'].includes(key)) {
      styleControlsEl.appendChild(buildClickZoomExtentControls(s, update));
    }
    styleControlsEl.appendChild(buildPointCloudControls(s, update));
    styleControlsEl.appendChild(buildLabelTooltipControls(s, propKeys, update));
  } else if (kind === 'geo') {
    const info = layerMetaMap.get(id);
    if (!info) return;
    document.getElementById('style-title').textContent = `Edit Style: ${info.title}`;
    const s = { ...info.style };
    const update = () => {
      workingConfig.styles[id] = { ...s };
      hasUnsavedChanges = true;
      applyGeoLayerStyle(id, s);
      if (openStyleEditorCurrentRebuild) {
        openStyleEditorCurrentRebuild = false;
        openStyleEditor(kind, id, true);
      }
    };

    const clipChk = document.createElement('label');
    clipChk.className = 'chk-row';
    clipChk.innerHTML = `<input type="checkbox" ${s.clipToLens ? 'checked' : ''} /> <strong>Clip Layer to Lens</strong>`;
    clipChk.querySelector('input').addEventListener('change', e => { s.clipToLens = e.target.checked; update(); });
    styleControlsEl.appendChild(clipChk);

    if (info.geom.poly) {
      const grp = makeGroup('Polygon Fill');
      grp.append(makeColorField('Fill Color', s.fillColor, v => { s.fillColor = v; update(); }), makeRangeField('Fill Opacity', s.fillOpacity, 0, 1, 0.05, v => { s.fillOpacity = v; update(); }));
      styleControlsEl.append(grp);
    }
    if (info.geom.line || info.geom.poly) {
      const grp = makeGroup(info.geom.poly ? 'Outline / Stroke' : 'Line Style');
      grp.append(makeColorField('Line Color', s.lineColor, v => { s.lineColor = v; update(); }), makeRangeField('Thickness (px)', s.lineWidth, 0.5, 14, 0.5, v => { s.lineWidth = v; update(); }), makeRangeField('Line Opacity', s.lineOpacity, 0, 1, 0.05, v => { s.lineOpacity = v; update(); }), makeSelectField('Line Pattern', s.lineDash, ['solid', 'dashed', 'dotted'], v => { s.lineDash = v; update(); }));
      styleControlsEl.append(grp);
    }
    if (info.geom.point) {
      const grp = makeGroup('Point Style & Size');
      grp.append(makeColorField('Point Color', s.pointColor, v => { s.pointColor = v; update(); }), makeRangeField('Point Radius (px)', s.pointRadius, 1.5, 20, 0.5, v => { s.pointRadius = v; update(); }), makeRangeField('Point Opacity', s.pointOpacity, 0, 1, 0.05, v => { s.pointOpacity = v; update(); }), makeColorField('Stroke Color', s.pointStrokeColor, v => { s.pointStrokeColor = v; update(); }), makeRangeField('Stroke Width', s.pointStrokeWidth, 0, 5, 0.5, v => { s.pointStrokeWidth = v; update(); }));
      styleControlsEl.append(grp, buildLabelTooltipControls(s, info.propKeys, update));
    }
    styleControlsEl.appendChild(buildClippingVolumeControls(s, () => {
      openStyleEditorCurrentRebuild = true;
      update();
    }));
  }
  popStyle.classList.add('show');
}

function buildNetworkLinkControls(s, update) {
  const grp = makeGroup('Network Links (inside lens)');
  const chk = document.createElement('label');
  chk.className = 'chk-row';
  chk.innerHTML = `<input type="checkbox" ${s.netLinks !== false ? 'checked' : ''} /> <strong>Connect markers with lines</strong>`;
  chk.querySelector('input').addEventListener('change', e => { s.netLinks = e.target.checked; update(); });
  const modeLabels = { nearest: 'Nearest neighbours', mst: 'Minimum spanning tree', all: 'All pairs (small sets)' };
  const modeSel = makeSelectField('Connection Pattern', modeLabels[s.netMode] || modeLabels.nearest, Object.values(modeLabels), v => {
    s.netMode = Object.keys(modeLabels).find(k => modeLabels[k] === v) || 'nearest'; update();
  });
  grp.append(
    chk,
    modeSel,
    makeRangeField('Links per Marker (nearest)', s.netK ?? 2, 1, 6, 1, v => { s.netK = v; update(); }),
    makeRangeField('Max Link Length (km, 0 = none)', s.netMaxKm ?? 0, 0, 30, 0.1, v => { s.netMaxKm = v; update(); }),
    makeColorField('Link Color', s.netColor || s.lineColor || '#6366f1', v => { s.netColor = v; update(); }),
    makeRangeField('Link Thickness (px)', s.netWidth ?? 1.2, 0.2, 4, 0.1, v => { s.netWidth = v; update(); }),
    makeRangeField('Link Opacity', s.netOpacity ?? 0.85, 0.05, 1, 0.05, v => { s.netOpacity = v; update(); }),
    makeSelectField('Link Pattern', s.netDash || 'solid', ['solid', 'dashed', 'dotted'], v => { s.netDash = v; update(); })
  );
  return grp;
}

function makeGroup(t) { const d = document.createElement('div'); d.className = 'style-group'; d.innerHTML = `<div class="style-group-title">${t}</div>`; return d; }
function makeColorField(l, v, fn) { const d = document.createElement('div'); d.className = 'field'; d.innerHTML = `<label>${l}</label><input type="color" value="${v}" />`; d.querySelector('input').addEventListener('input', e => fn(e.target.value)); return d; }
function makeRangeField(l, v, min, max, step, fn) {
  const d = document.createElement('div'); d.className = 'field';
  d.innerHTML = `<label><span>${l}</span><span>${v}</span></label><input type="range" min="${min}" max="${max}" step="${step}" value="${v}" />`;
  const span = d.querySelectorAll('span')[1];
  d.querySelector('input').addEventListener('input', e => { span.textContent = e.target.value; fn(Number(e.target.value)); });
  return d;
}
function makeSelectField(l, v, opts, fn) {
  const d = document.createElement('div'); d.className = 'field';
  d.innerHTML = `<label>${l}</label><select>${opts.map(o => `<option value="${o}" ${o === v ? 'selected' : ''}>${o}</option>`).join('')}</select>`;
  d.querySelector('select').addEventListener('change', e => fn(e.target.value));
  return d;
}

document.querySelectorAll('.edit-badge[data-edit-kind]').forEach(badge => {
  badge.addEventListener('click', ev => { ev.stopPropagation(); openStyleEditor(badge.dataset.editKind, badge.dataset.editId); });
});

const orbEdit = document.getElementById('orb-edit');
const saveModalBg = document.getElementById('save-modal-bg');
const ghTokenInput = document.getElementById('gh-token');
const saveStatus = document.getElementById('save-status');

orbEdit.addEventListener('click', () => {
  if (!editMode) {
    editMode = true; document.body.classList.add('edit-mode'); orbEdit.classList.add('active');
  } else {
    closeAllPopovers();
    if (hasUnsavedChanges) { ghTokenInput.value = localStorage.getItem(GH_TOKEN_KEY) || ''; saveStatus.textContent = ''; saveModalBg.classList.add('show'); }
    else { editMode = false; document.body.classList.remove('edit-mode'); orbEdit.classList.remove('active'); }
  }
});

document.getElementById('btn-extent').addEventListener('click', e => {
  const c = map.getCenter();
  workingConfig.extent = { center: [Number(c.lng.toFixed(5)), Number(c.lat.toFixed(5))], zoom: Number(map.getZoom().toFixed(2)), pitch: Math.round(map.getPitch()), bearing: Math.round(map.getBearing()) };
  hasUnsavedChanges = true;
  e.currentTarget.textContent = '✓ Extent Captured';
  setTimeout(() => { e.currentTarget.textContent = '⌖ Set Extent'; }, 1600);
});

function finishEditSession() {
  saveModalBg.classList.remove('show');
  editMode = false; hasUnsavedChanges = false;
  document.body.classList.remove('edit-mode'); orbEdit.classList.remove('active');
}

document.getElementById('btn-save-browser').addEventListener('click', () => {
  savedConfig = structuredClone(workingConfig);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(savedConfig));
  finishEditSession();
});

document.getElementById('btn-download-cfg').addEventListener('click', () => {
  savedConfig = structuredClone(workingConfig);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(savedConfig));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(savedConfig, null, 2)], { type: 'application/json' }));
  a.download = 'site-config.json'; a.click();
  finishEditSession();
});

document.getElementById('btn-save-github').addEventListener('click', async () => {
  const token = ghTokenInput.value.trim();
  if (!token) { saveStatus.textContent = 'Paste a GitHub token above, or click "Save Changes Now".'; return; }
  localStorage.setItem(GH_TOKEN_KEY, token);
  savedConfig = structuredClone(workingConfig);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(savedConfig));

  saveStatus.textContent = 'Publishing site-config.json to GitHub...';
  const apiUrl = `https://api.github.com/repos/${ATLAS_TUNING.githubRepo}/contents/${ATLAS_TUNING.configPathInRepo}`;
  try {
    let sha;
    const getRes = await fetch(apiUrl, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' } });
    if (getRes.ok) sha = (await getRes.json()).sha;
    const putRes = await fetch(apiUrl, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: 'Update Atlas styles, data overrides and extent from Data Centre',
        content: btoa(unescape(encodeURIComponent(JSON.stringify(savedConfig, null, 2) + '\n'))),
        ...(sha ? { sha } : {})
      })
    });
    if (!putRes.ok) throw new Error('Check token permissions (Contents: Read & Write)');
    saveStatus.textContent = 'Saved & published to GitHub! Live in ~1 min.';
    setTimeout(finishEditSession, 1200);
  } catch (err) { saveStatus.textContent = `GitHub publish failed: ${err.message}`; }
});

document.getElementById('btn-discard-edits').addEventListener('click', () => {
  workingConfig = structuredClone(savedConfig);
  applyAllSavedStyles();
  rebuildDynamicCollections();
  finishEditSession();
});

// =========================================================
// 9. BOTTOM DOCK, VIEW MODES, "COMING SOON" & ANNOTATIONS
// =========================================================
let toastTimer;
function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
}
document.getElementById('orb-vector').addEventListener('click', () => showToast('Coming Soon!'));
document.querySelectorAll('[data-vec-soon]').forEach(b => b.addEventListener('click', () => showToast('Coming Soon!')));

document.getElementById('orb-baseline').addEventListener('click', e => {
  state.showBaseline = !state.showBaseline; e.currentTarget.classList.toggle('active', state.showBaseline);
  baselineIds.forEach(id => setGeoLayerVisibility(id, state.showBaseline));
  document.querySelectorAll('#baseline-orbit .sub-orb').forEach(b => b.classList.toggle('on', state.showBaseline));
  syncBaselineLensVisibility();
});

function setLensMode(mode) {
  state.lensMode = state.lensMode === mode ? null : mode;
  state.activePointKey = null;
  document.getElementById('orb-place').classList.toggle('active', state.lensMode === 'place');
  document.getElementById('orb-networks').classList.toggle('active', state.lensMode === 'networks');
  document.getElementById('orb-studio').classList.toggle('active', state.lensMode === 'studio');
  document.getElementById('orb-fnftp').classList.toggle('active', state.lensMode === 'fnftp');

  syncLensFeatureSaturation();
  renderLensFeatures();
  renderFnftpPoints();
  syncBaselineLensVisibility();
}

document.getElementById('orb-place').addEventListener('click', () => setLensMode('place'));
document.getElementById('orb-networks').addEventListener('click', () => setLensMode('networks'));
document.getElementById('orb-studio').addEventListener('click', () => setLensMode('studio'));
document.getElementById('orb-fnftp').addEventListener('click', () => setLensMode('fnftp'));

function setViewMode(mode, customCam) {
  state.viewMode = mode;
  document.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === mode));
  const presets = {
    ortho:       { pitch: 0, bearing: 0, zoom: 14.4 },
    axo:         { pitch: 58, bearing: -35, zoom: 14.8 },
    perspective: { pitch: 74, bearing: 18, zoom: 16.4 }
  };
  map.flyTo({ ...(customCam || presets[mode]), duration: 1100 });
}
document.querySelectorAll('[data-view]').forEach(btn => {
  btn.addEventListener('click', () => { state.activePointKey = null; setViewMode(btn.dataset.view); updateLens(); });
});

function closeAllPopovers() {
  ['pop-data', 'pop-anno', 'pop-style'].forEach(p => document.getElementById(p).classList.remove('show'));
  ['orb-data', 'orb-anno'].forEach(o => document.getElementById(o).classList.remove('active'));
}
function togglePopover(id, orbId) {
  const el = document.getElementById(id), wasOpen = el.classList.contains('show');
  closeAllPopovers();
  if (!wasOpen) {
    el.classList.add('show');
    document.getElementById(orbId).classList.add('active');
    if (id === 'pop-data') renderDataCentreList();
  }
}
document.getElementById('orb-data').addEventListener('click', () => togglePopover('pop-data', 'orb-data'));
document.getElementById('orb-anno').addEventListener('click', () => togglePopover('pop-anno', 'orb-anno'));
document.querySelectorAll('[data-close]').forEach(btn => btn.addEventListener('click', closeAllPopovers));

document.getElementById('file-geojson').addEventListener('change', async e => {
  const file = e.target.files[0]; if (!file) return;
  const color = document.getElementById('d-color').value || '#2563eb';
  if (file.name.toLowerCase().endsWith('.ply')) {
    const parsedCloud = parsePlyBuffer(await file.arrayBuffer());
    const id = `local-pc-${Date.now()}`;
    const c = map.getCenter();
    const item = {
      id,
      title: document.getElementById('d-title').value || file.name,
      namespace: 'pointclouds',
      format: 'pointcloud',
      color,
      anchor: { longitude: c.lng, latitude: c.lat, altitude: 0 }
    };
    pointCloudRevealedByClick.set(id, true);
    repoPointCloudItems.push({ item, parsedCloud });
    rebuildDynamicCollections();
  } else {
    addStyledGeoJson(`local-${Date.now()}`, file.name, JSON.parse(await file.text()), color);
  }
});

document.getElementById('btn-gen-meta').addEventListener('click', () => {
  const sidecar = {
    title: document.getElementById('d-title').value || 'Untitled Layer',
    source: document.getElementById('d-source').value || 'School Survey',
    as_of: new Date().toISOString().slice(0, 10), licence: 'CC-BY-4.0',
    liveness_tier: document.getElementById('d-tier').value,
    color: document.getElementById('d-color').value || '#2563eb'
  };
  const out = document.getElementById('meta-out');
  out.style.display = 'block'; out.textContent = JSON.stringify(sidecar, null, 2);
  navigator.clipboard.writeText(out.textContent);
});

// Annotations
let droppingPin = false;
const annotations = [];
function createAnnotationPin({ id, title, note, coords, as_of }) {
  const pinEl = document.createElement('div');
  pinEl.className = 'anno-pin'; pinEl.textContent = title;
  const popupContent = document.createElement('div');
  popupContent.innerHTML = `<strong>${title}</strong><br/><span style="font-size:11px;">${note}</span><br/>`;
  const delBtn = document.createElement('button');
  delBtn.className = 'popup-del'; delBtn.textContent = 'Delete Annotation';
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
function deleteAnnotation(id) {
  const idx = annotations.findIndex(a => a.id === id);
  if (idx === -1) return;
  annotations[idx].marker.remove(); annotations.splice(idx, 1); renderAnnotationList();
}
function renderAnnotationList() {
  const list = document.getElementById('anno-list'); list.innerHTML = '';
  annotations.forEach(a => {
    const row = document.createElement('div'); row.className = 'anno-row';
    row.innerHTML = `<span><strong>${a.title}</strong></span>`;
    const del = document.createElement('button'); del.className = 'del-btn'; del.textContent = 'Delete';
    del.addEventListener('click', () => deleteAnnotation(a.id));
    row.appendChild(del); list.appendChild(row);
  });
}
document.getElementById('btn-drop-pin').addEventListener('click', e => {
  droppingPin = !droppingPin;
  e.currentTarget.textContent = droppingPin ? 'Click anywhere on the map...' : '📍 Activate Drop Pin Mode';
  map.getCanvas().style.cursor = droppingPin ? 'crosshair' : '';
});
map.on('click', e => {
  if (!droppingPin) return;
  createAnnotationPin({
    id: `anno-${Date.now()}`, title: document.getElementById('a-title').value.trim() || 'Scene Note',
    note: document.getElementById('a-note').value.trim() || 'No description',
    coords: [Number(e.lngLat.lng.toFixed(5)), Number(e.lngLat.lat.toFixed(5))],
    as_of: new Date().toISOString().slice(0, 10)
  });
  droppingPin = false; document.getElementById('btn-drop-pin').textContent = '📍 Activate Drop Pin Mode'; map.getCanvas().style.cursor = '';
});
document.getElementById('btn-export-anno').addEventListener('click', () => {
  navigator.clipboard.writeText(JSON.stringify(annotations.map(({ marker, ...rest }) => rest), null, 2));
  alert(`Copied ${annotations.length} annotation(s)! Paste into site/public/data/annotations.json and run .\\push.`);
});