import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { IconLayer, PolygonLayer, LineLayer } from '@deck.gl/layers';
import { GaussianSplatControl } from 'maplibre-gl-splat';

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
  githubRepo: 'ankush-chandran/TAP',
  configPathInRepo: 'site/public/data/site-config.json'
};

const STORAGE_KEY = 'atlas_site_config_v1';
const GH_TOKEN_KEY = 'atlas_gh_token';

// =========================================================
// 1. LOAD SAVED CONFIG (LocalStorage + Repo site-config.json)
// =========================================================
let savedConfig = { extent: null, styles: {} };
try {
  const local = localStorage.getItem(STORAGE_KEY);
  if (local) savedConfig = JSON.parse(local);
} catch { /* ignore */ }

let workingConfig = structuredClone(savedConfig);
let editMode = false;
let hasUnsavedChanges = false;

async function syncRepoConfig() {
  try {
    const res = await fetch(`./data/site-config.json?v=${Date.now()}`);
    if (!res.ok) return;
    const repoCfg = await res.json();
    // Merge repo defaults under any newer local browser edits
    savedConfig = {
      extent: savedConfig.extent || repoCfg.extent || null,
      styles: { ...(repoCfg.styles || {}), ...(savedConfig.styles || {}) }
    };
    workingConfig = structuredClone(savedConfig);
    if (workingConfig.extent) map.jumpTo(workingConfig.extent);
    applyAllSavedStyles();
  } catch { /* no site-config.json yet */ }
}

// =========================================================
// 2. MAP + LIGHT ARCHITECTURAL SKETCH STYLE + NORTH BUTTON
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

const splatControl = new GaussianSplatControl({ collapsed: true, title: 'Gaussian Splats (3DGS)' });
map.addControl(splatControl, 'top-right');

const northNeedle = document.getElementById('north-needle');
const syncNorthNeedle = () => { northNeedle.style.transform = `rotate(${-map.getBearing()}deg)`; };
map.on('rotate', syncNorthNeedle);
map.on('load', syncNorthNeedle);
document.getElementById('btn-north').addEventListener('click', () => map.easeTo({ bearing: 0, duration: 500 }));

// Track all GeoJSON layers (Baseline & Studio) with their detected geometry types
const layerMetaMap = new Map(); // id -> { title, srcId, geom: { poly, line, point }, style, studio, visible }
const dynamicStudioLayers = { blueatlas: [], renaturalisation: [], hydropulse: [] };
const baselineIds = [];

const STUDIO_DATA = {
  blueatlas: {
    label: 'BlueAtlas', color: '#0284c7',
    geojson: { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[72.843, 19.280], [72.852, 19.281], [72.853, 19.291], [72.844, 19.290], [72.843, 19.280]]] } }] }
  },
  renaturalisation: {
    label: 'Renaturalisation', color: '#16a34a',
    geojson: { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'LineString', coordinates: [[72.848, 19.286], [72.856, 19.281], [72.865, 19.278], [72.874, 19.282]] } }] }
  },
  hydropulse: {
    label: 'HydroPulse', color: '#0d9488',
    geojson: { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'LineString', coordinates: [[72.876, 19.290], [72.868, 19.286], [72.858, 19.283], [72.847, 19.284]] } }] }
  }
};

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

function defaultLayerStyle(color = '#2563eb') {
  return {
    fillColor: color, fillOpacity: 0.28,
    lineColor: color, lineWidth: 2.5, lineOpacity: 0.9, lineDash: 'solid',
    pointColor: color, pointRadius: 5, pointOpacity: 0.95, pointStrokeColor: '#ffffff', pointStrokeWidth: 1.5
  };
}

function addStyledGeoJson(id, title, geojson, baseColor, { studio = null, initialVis = 'visible' } = {}) {
  const srcId = `src-${id}`;
  if (map.getSource(srcId)) return;

  const geom = detectGeometries(geojson);
  const style = { ...defaultLayerStyle(baseColor), ...(workingConfig.styles[id] || {}) };

  map.addSource(srcId, { type: 'geojson', data: geojson });
  const subLayerIds = [];

  // Strict geometry filters: polygons ONLY get fill+outline, lines ONLY get lines, points ONLY get circles
  if (geom.poly) {
    map.addLayer({
      id: `${srcId}-fill`, type: 'fill', source: srcId,
      filter: ['==', '$type', 'Polygon'],
      layout: { visibility: initialVis },
      paint: { 'fill-color': style.fillColor, 'fill-opacity': style.fillOpacity }
    });
    map.addLayer({
      id: `${srcId}-poly-outline`, type: 'line', source: srcId,
      filter: ['==', '$type', 'Polygon'],
      layout: { visibility: initialVis },
      paint: { 'line-color': style.lineColor, 'line-width': style.lineWidth, 'line-opacity': style.lineOpacity }
    });
    subLayerIds.push(`${srcId}-fill`, `${srcId}-poly-outline`);
  }

  if (geom.line) {
    map.addLayer({
      id: `${srcId}-line`, type: 'line', source: srcId,
      filter: ['==', '$type', 'LineString'],
      layout: { visibility: initialVis, 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': style.lineColor, 'line-width': style.lineWidth, 'line-opacity': style.lineOpacity }
    });
    subLayerIds.push(`${srcId}-line`);
  }

  if (geom.point) {
    map.addLayer({
      id: `${srcId}-pt`, type: 'circle', source: srcId,
      filter: ['==', '$type', 'Point'],
      layout: { visibility: initialVis },
      paint: {
        'circle-radius': style.pointRadius, 'circle-color': style.pointColor, 'circle-opacity': style.pointOpacity,
        'circle-stroke-color': style.pointStrokeColor, 'circle-stroke-width': style.pointStrokeWidth
      }
    });
    subLayerIds.push(`${srcId}-pt`);
  }

  layerMetaMap.set(id, { id, title, srcId, geom, style, studio, subLayerIds, visible: initialVis === 'visible' });
  applyGeoLayerStyle(id, style);
  if (studio && dynamicStudioLayers[studio]) dynamicStudioLayers[studio].push(...subLayerIds);
}

function applyGeoLayerStyle(id, s) {
  const info = layerMetaMap.get(id);
  if (!info) return;
  info.style = s;
  const dash = s.lineDash === 'dashed' ? [4, 3] : s.lineDash === 'dotted' ? [1, 2] : [1, 0];

  if (map.getLayer(`${info.srcId}-fill`)) {
    map.setPaintProperty(`${info.srcId}-fill`, 'fill-color', s.fillColor);
    map.setPaintProperty(`${info.srcId}-fill`, 'fill-opacity', Number(s.fillOpacity));
  }
  if (map.getLayer(`${info.srcId}-poly-outline`)) {
    map.setPaintProperty(`${info.srcId}-poly-outline`, 'line-color', s.lineColor);
    map.setPaintProperty(`${info.srcId}-poly-outline`, 'line-width', Number(s.lineWidth));
    map.setPaintProperty(`${info.srcId}-poly-outline`, 'line-opacity', Number(s.lineOpacity));
    map.setPaintProperty(`${info.srcId}-poly-outline`, 'line-dasharray', dash);
  }
  if (map.getLayer(`${info.srcId}-line`)) {
    map.setPaintProperty(`${info.srcId}-line`, 'line-color', s.lineColor);
    map.setPaintProperty(`${info.srcId}-line`, 'line-width', Number(s.lineWidth));
    map.setPaintProperty(`${info.srcId}-line`, 'line-opacity', Number(s.lineOpacity));
    map.setPaintProperty(`${info.srcId}-line`, 'line-dasharray', dash);
  }
  if (map.getLayer(`${info.srcId}-pt`)) {
    map.setPaintProperty(`${info.srcId}-pt`, 'circle-color', s.pointColor);
    map.setPaintProperty(`${info.srcId}-pt`, 'circle-radius', Number(s.pointRadius));
    map.setPaintProperty(`${info.srcId}-pt`, 'circle-opacity', Number(s.pointOpacity));
    map.setPaintProperty(`${info.srcId}-pt`, 'circle-stroke-color', s.pointStrokeColor);
    map.setPaintProperty(`${info.srcId}-pt`, 'circle-stroke-width', Number(s.pointStrokeWidth));
  }
}

function setGeoLayerVisibility(id, visible) {
  const info = layerMetaMap.get(id);
  if (!info) return;
  info.visible = visible;
  info.subLayerIds.forEach(lid => {
    if (map.getLayer(lid)) map.setLayoutProperty(lid, 'visibility', visible ? 'visible' : 'none');
  });
}

function applyAllSavedStyles() {
  layerMetaMap.forEach((info, id) => {
    if (workingConfig.styles[id]) applyGeoLayerStyle(id, { ...info.style, ...workingConfig.styles[id] });
  });
  Object.keys(VECTOR_CONFIGS).forEach(v => {
    const vs = workingConfig.styles[`vec-${v}`];
    if (vs) {
      if (vs.hex) VECTOR_CONFIGS[v].color = hexToRgb(vs.hex);
      if (vs.sizeScale != null) VECTOR_CONFIGS[v].sizeScale = Number(vs.sizeScale);
      if (vs.opacityScale != null) VECTOR_CONFIGS[v].opacityScale = Number(vs.opacityScale);
    }
  });
  const bm = workingConfig.styles.basemap;
  if (bm) {
    if (bm.opacity != null) document.documentElement.style.setProperty('--map-opacity', bm.opacity);
    if (bm.brightness != null) document.documentElement.style.setProperty('--map-brightness', bm.brightness);
    if (bm.saturation != null) document.documentElement.style.setProperty('--map-saturation', bm.saturation);
  }
  updateDeck(0);
}

map.on('style.load', () => {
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

  // Default Studio demo layers
  Object.entries(STUDIO_DATA).forEach(([key, cfg]) => {
    addStyledGeoJson(`studio-${key}`, cfg.label, cfg.geojson, cfg.color, { studio: key, initialVis: 'none' });
  });

  loadRepoLayers();
  loadRepoAnnotations();
  syncRepoConfig();
});

// =========================================================
// 3. AUTO-LOAD REPO LAYERS -> POPULATE BASELINE SUB-ORBIT
// =========================================================
function getFirstCoord(geojson) {
  const f = geojson.type === 'FeatureCollection' ? geojson.features?.[0] : geojson;
  let c = f?.geometry?.coordinates;
  while (Array.isArray(c) && Array.isArray(c[0])) c = c[0];
  return Array.isArray(c) && typeof c[0] === 'number' ? c : null;
}

async function loadRepoLayers() {
  const listEl = document.getElementById('repo-layer-list');
  const baseOrbit = document.getElementById('baseline-orbit');

  try {
    const res = await fetch(`./data/layers.json?v=${Date.now()}`);
    if (!res.ok) {
      listEl.innerHTML = '<span style="color:#64748b;font-size:11px;">No layers indexed yet.</span>';
      baseOrbit.innerHTML = '<span style="font-size:10px;color:#64748b;background:#fff;padding:4px 9px;border-radius:999px;">No baseline files</span>';
      return;
    }
    const registry = await res.json();
    listEl.innerHTML = '';
    baseOrbit.innerHTML = '';

    for (const item of registry) {
      if (item.format !== 'geojson' || !item.url) continue;
      const row = document.createElement('div');
      row.className = 'anno-row';

      try {
        const gRes = await fetch(`${item.url}?v=${Date.now()}`);
        if (!gRes.ok) throw new Error('File not found');
        const geojson = await gRes.json();
        const coord = getFirstCoord(geojson);
        if (coord && (Math.abs(coord[0]) > 180 || Math.abs(coord[1]) > 90)) {
          row.innerHTML = `<span><strong>${item.title}</strong><br/><span style="color:#dc2626;">Wrong CRS (export as EPSG:4326)</span></span>`;
          listEl.appendChild(row);
          continue;
        }

        const isStudio = item.studio && dynamicStudioLayers[item.studio];
        const initialVis = isStudio ? 'none' : 'visible';
        addStyledGeoJson(item.id, item.title, geojson, item.color || '#2563eb', { studio: isStudio ? item.studio : null, initialVis });

        // NOTE: Baseline features intentionally have NO click attribute popup per user preference.
        if (!isStudio) {
          baselineIds.push(item.id);
          const subBtn = document.createElement('button');
          subBtn.className = 'sub-orb on';
          subBtn.textContent = item.title;
          subBtn.addEventListener('click', () => {
            const info = layerMetaMap.get(item.id);
            const nextVis = !info.visible;
            setGeoLayerVisibility(item.id, nextVis);
            subBtn.classList.toggle('on', nextVis);
          });

          const badge = document.createElement('span');
          badge.className = 'edit-badge';
          badge.textContent = '✎';
          badge.title = `Edit ${item.title} style`;
          badge.addEventListener('click', ev => { ev.stopPropagation(); openStyleEditor('geo', item.id); });
          subBtn.appendChild(badge);
          baseOrbit.appendChild(subBtn);
        }

        row.innerHTML = `<span><strong>${item.title}</strong><br/><small style="color:#64748b;">${item.studio ? `Studio: ${item.studio}` : item.namespace}</small></span>`;
        if (coord) {
          const zBtn = document.createElement('button');
          zBtn.className = 'del-btn'; zBtn.style.background = '#e2e8f0'; zBtn.style.color = '#0f172a'; zBtn.textContent = 'Zoom';
          zBtn.addEventListener('click', () => map.flyTo({ center: [coord[0], coord[1]], zoom: 16 }));
          row.appendChild(zBtn);
        }
        listEl.appendChild(row);
      } catch {
        row.innerHTML = `<span><strong>${item.title}</strong><br/><span style="color:#dc2626;">Could not load file</span></span>`;
        listEl.appendChild(row);
      }
    }

    if (!baselineIds.length) {
      baseOrbit.innerHTML = '<span style="font-size:10px;color:#64748b;background:#fff;padding:4px 9px;border-radius:999px;">Drop files in data/baseline/</span>';
    }
  } catch {
    listEl.innerHTML = '<span style="color:#64748b;font-size:11px;">Run .\\push to scan data folders.</span>';
  }
}

// =========================================================
// 4. ORGANIC CITY-ACTIVITY MIST PARTICLES
// =========================================================
function hexToRgb(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbToHex([r, g, b]) {
  return '#' + [r, g, b].map(x => x.toString(16).padStart(2, '0')).join('');
}

function createMistSprite() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0.0, 'rgba(255,255,255,0.85)'); g.addColorStop(0.3, 'rgba(255,255,255,0.32)');
  g.addColorStop(0.65, 'rgba(255,255,255,0.07)'); g.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
  return c.toDataURL();
}
const MIST_ATLAS = createMistSprite();
const MIST_MAPPING = { mist: { x: 0, y: 0, width: 64, height: 64, mask: true } };

function mulberry32(seed) {
  return function () {
    let t = (seed += 0x6D2B79F5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gaussian(rand) {
  return Math.sqrt(-2.0 * Math.log(Math.max(1e-6, rand()))) * Math.cos(2.0 * Math.PI * rand());
}

const CORRIDORS = {
  rail:    [[72.8548, 19.2710], [72.8562, 19.2813], [72.8580, 19.2930]],
  mbRoad:  [[72.8562, 19.2813], [72.8630, 19.2845], [72.8695, 19.2880], [72.8755, 19.2925]],
  weh:     [[72.8742, 19.2685], [72.8762, 19.2795], [72.8780, 19.2915], [72.8805, 19.3010]],
  shanti:  [[72.8562, 19.2813], [72.8615, 19.2790], [72.8665, 19.2775], [72.8720, 19.2765]],
  kanakia: [[72.8650, 19.2855], [72.8700, 19.2820], [72.8755, 19.2800]]
};

function sampleCorridor(line, rand, spreadDeg) {
  const seg = Math.floor(rand() * (line.length - 1)), t = rand(), a = line[seg], b = line[seg + 1];
  return [a[0] + (b[0] - a[0]) * t + gaussian(rand) * spreadDeg, a[1] + (b[1] - a[1]) * t + gaussian(rand) * spreadDeg];
}

const VECTOR_CONFIGS = {
  sound:      { color: [234, 88, 12], sizeScale: 1, opacityScale: 1, corridors: [CORRIDORS.rail, CORRIDORS.shanti, CORRIDORS.mbRoad], curve: h => 0.2 + 0.8 * Math.exp(-Math.pow((h - 18.5) / 5.2, 2)) },
  congestion: { color: [220, 38, 38], sizeScale: 1, opacityScale: 1, corridors: [CORRIDORS.weh, CORRIDORS.mbRoad, CORRIDORS.kanakia], curve: h => 0.12 + 0.88 * Math.max(Math.exp(-Math.pow((h - 9) / 2.1, 2)), Math.exp(-Math.pow((h - 19) / 2.3, 2))) },
  uhi:        { color: [217, 119, 6], sizeScale: 1, opacityScale: 1, corridors: [CORRIDORS.weh, CORRIDORS.kanakia, CORRIDORS.shanti], curve: h => 0.1 + 0.9 * Math.exp(-Math.pow((h - 14.5) / 3.3, 2)) },
  traffic:    { color: [37, 99, 235], sizeScale: 1, opacityScale: 1, corridors: [CORRIDORS.weh, CORRIDORS.mbRoad, CORRIDORS.shanti], curve: h => 0.15 + 0.85 * Math.max(Math.exp(-Math.pow((h - 8.5) / 2.4, 2)), Math.exp(-Math.pow((h - 18.5) / 2.7, 2))) }
};

const VECTOR_PARTICLES = {};
Object.entries(VECTOR_CONFIGS).forEach(([key, cfg], vIdx) => {
  const rand = mulberry32(918273 + vIdx * 7919);
  VECTOR_PARTICLES[key] = Array.from({ length: 550 }, () => {
    const corr = cfg.corridors[Math.floor(rand() * cfg.corridors.length)];
    const [offLon, offLat] = sampleCorridor(corr, rand, 0.0042);
    const [peakLon, peakLat] = sampleCorridor(corr, rand, 0.0011);
    return { offLon, offLat, peakLon, peakLat, sizeWeight: 0.45 + Math.pow(rand(), 2.2) * 1.45, alphaWeight: 0.35 + rand() * 0.65 };
  });
});

// =========================================================
// 5. PLACES (Discovery Lens + Scroll-Through) & SPLIT AXO
// =========================================================
const PLACES = [
  { id: 'place-station', name: 'Mira Road Station Spine', viewType: 'split', viewLabel: 'Exploded Split Axonometric', color: '#f43f5e', coords: [72.8568, 19.2813], camera: { center: [72.8568, 19.2813], zoom: 17.3, pitch: 58, bearing: -40 } },
  { id: 'place-weh',     name: 'Kashimira Highway Node',  viewType: 'ortho', viewLabel: 'Ortho Top View',             color: '#f59e0b', coords: [72.8765, 19.2805], camera: { center: [72.8765, 19.2805], zoom: 15.8, pitch: 0, bearing: 0 } },
  { id: 'place-splat',   name: 'Shanti Park 3D Scan Zone',viewType: 'splat', viewLabel: 'Gaussian Splat Viewer',      color: '#8b5cf6', coords: [72.8645, 19.2782], camera: { center: [72.8645, 19.2782], zoom: 17.2, pitch: 66, bearing: 25 } },
  { id: 'place-creek',   name: 'Creek & Mangrove Edge',   viewType: 'axo',   viewLabel: 'Axonometric View',           color: '#14b8a6', coords: [72.8485, 19.2865], camera: { center: [72.8485, 19.2865], zoom: 15.6, pitch: 58, bearing: -35 } }
];

const SPLIT_FOOTPRINT = [[72.8563, 19.2809], [72.8573, 19.2809], [72.8573, 19.2817], [72.8563, 19.2817]];
const SPLIT_FLOORS = [
  { name: 'Ground Plaza & Mobility', color: [226, 232, 240, 235] },
  { name: 'Floor 1 — Informal Market', color: [253, 186, 116, 235] },
  { name: 'Floor 2 — Civic / School Studio', color: [167, 243, 208, 235] },
  { name: 'Floor 3 — Mixed Housing', color: [196, 181, 253, 235] },
  { name: 'Floor 4 — Shared Terrace', color: [125, 211, 252, 235] },
  { name: 'Roof — Solar & Rainwater', color: [251, 113, 133, 235] }
];

const deckOverlay = new MapboxOverlay({ interleaved: false, layers: [] });
map.addControl(deckOverlay);

const getNowHour = () => { const d = new Date(); return Number((d.getHours() + d.getMinutes() / 60).toFixed(2)); };
const formatHour = h => `${String(Math.floor(h) % 24).padStart(2, '0')}:${String(Math.round((h - Math.floor(h)) * 60) % 60).padStart(2, '0')}`;

const state = {
  hour: 9.0, playing: false, viewMode: 'axo', showVectors: true, showBaseline: true,
  activeVectors: new Set(['sound', 'congestion']),
  placeLensActive: false, activePlaceId: null, activeStudios: new Set(),
  mouseX: -999, mouseY: -999
};

const placeOverlay = document.getElementById('place-overlay');
const lensEl = document.getElementById('place-lens');
const lensHint = document.getElementById('lens-hint');
const placeNodes = new Map();

PLACES.forEach(p => {
  const el = document.createElement('div');
  el.className = 'place-node';
  el.style.setProperty('--p-color', p.color);
  el.innerHTML = `<div class="place-ring"><div class="place-core"></div></div><div class="place-card">${p.name}<small>${p.viewLabel}</small></div>`;
  el.addEventListener('click', ev => { ev.stopPropagation(); state.activePlaceId = p.id; setViewMode(p.viewType, p.camera); updatePlaceLens(); });
  el.addEventListener('wheel', ev => {
    ev.preventDefault();
    map.getCanvas().dispatchEvent(new WheelEvent('wheel', {
      deltaX: ev.deltaX, deltaY: ev.deltaY, deltaZ: ev.deltaZ, deltaMode: ev.deltaMode,
      clientX: ev.clientX, clientY: ev.clientY, ctrlKey: ev.ctrlKey, shiftKey: ev.shiftKey, bubbles: true, cancelable: true
    }));
  }, { passive: false });
  placeOverlay.appendChild(el);
  placeNodes.set(p.id, el);
});

function updatePlaceLens() {
  lensEl.style.display = state.placeLensActive ? 'block' : 'none';
  if (state.placeLensActive) { lensEl.style.left = `${state.mouseX}px`; lensEl.style.top = `${state.mouseY}px`; }

  let closestDist = Infinity, foundInside = false;
  PLACES.forEach(p => {
    const node = placeNodes.get(p.id), pt = map.project(p.coords);
    node.style.left = `${pt.x}px`; node.style.top = `${pt.y}px`;
    const isActive = state.activePlaceId === p.id;
    node.classList.toggle('is-active', isActive);
    if (!state.placeLensActive) { node.classList.remove('revealed'); return; }
    const dist = Math.hypot(pt.x - state.mouseX, pt.y - state.mouseY);
    if (dist < closestDist) closestDist = dist;
    if (dist < 115 || isActive) { node.classList.add('revealed'); if (dist < 115) foundInside = true; }
    else node.classList.remove('revealed');
  });

  if (state.placeLensActive) {
    lensEl.classList.toggle('locked', foundInside);
    lensEl.classList.toggle('warm', !foundInside && closestDist < 260);
    lensHint.textContent = foundInside ? 'Hover & click to enter' : closestDist < 260 ? 'Getting closer...' : 'Sweep to discover places';
  }
}

window.addEventListener('mousemove', e => { state.mouseX = e.clientX; state.mouseY = e.clientY; if (state.placeLensActive) updatePlaceLens(); });
map.on('move', () => { if (state.placeLensActive) updatePlaceLens(); });

function updateDeck(smoothMs = 450) {
  const layers = [];
  if (state.showVectors) {
    state.activeVectors.forEach(vecKey => {
      const cfg = VECTOR_CONFIGS[vecKey], intensity = cfg.curve(state.hour);
      layers.push(new IconLayer({
        id: `vec-mist-${vecKey}`, data: VECTOR_PARTICLES[vecKey],
        iconAtlas: MIST_ATLAS, iconMapping: MIST_MAPPING, getIcon: () => 'mist', sizeUnits: 'pixels',
        getPosition: d => [d.offLon + (d.peakLon - d.offLon) * intensity, d.offLat + (d.peakLat - d.offLat) * intensity],
        getSize: d => (6 + 13 * intensity) * d.sizeWeight * (cfg.sizeScale || 1),
        getColor: d => [...cfg.color, Math.min(255, Math.round((12 + 64 * intensity) * d.alphaWeight * (cfg.opacityScale || 1)))],
        transitions: smoothMs > 0 ? { getPosition: smoothMs, getSize: smoothMs, getColor: smoothMs } : undefined,
        updateTriggers: { getPosition: [state.hour], getSize: [state.hour, cfg.sizeScale], getColor: [state.hour, cfg.color, cfg.opacityScale] }
      }));
    });
  }

  if (state.viewMode === 'split') {
    const floorData = SPLIT_FLOORS.map((f, idx) => ({ ...f, polygon: SPLIT_FOOTPRINT.map(([lng, lat]) => [lng, lat, idx * 24]) }));
    const guideLines = SPLIT_FOOTPRINT.map(([lng, lat]) => ({ src: [lng, lat, 0], dst: [lng, lat, (SPLIT_FLOORS.length - 1) * 24 + 4] }));
    layers.push(new LineLayer({ id: 'split-axo-guides', data: guideLines, getSourcePosition: d => d.src, getTargetPosition: d => d.dst, getColor: [15, 23, 42, 130], getWidth: 1.5 }));
    layers.push(new PolygonLayer({
      id: 'split-axo-floors', data: floorData, extruded: true, wireframe: true, pickable: true,
      getPolygon: d => d.polygon, getElevation: 3.2, getFillColor: d => d.color, getLineColor: [15, 23, 42, 220], lineWidthMinPixels: 1.5,
      onHover: info => {
        const tip = document.getElementById('hover-tip');
        if (info.object) { tip.style.display = 'block'; tip.style.left = `${info.x + 14}px`; tip.style.top = `${info.y + 14}px`; tip.innerHTML = `<strong>Split Axonometric</strong><br/>${info.object.name}`; }
        else tip.style.display = 'none';
      }
    }));
  }
  deckOverlay.setProps({ layers });
}
updateDeck(0);

// =========================================================
// 6. EDIT MODE, LIVE STYLE EDITOR, EXTENT SETTER & SAVE MODAL
// =========================================================
const popStyle = document.getElementById('pop-style');
const styleControlsEl = document.getElementById('style-controls');

function openStyleEditor(kind, id) {
  closeAllPopovers();
  styleControlsEl.innerHTML = '';

  if (kind === 'basemap') {
    document.getElementById('style-title').textContent = 'Edit Base Map Style';
    const cur = workingConfig.styles.basemap || {
      opacity: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--map-opacity')) || 0.75,
      brightness: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--map-brightness')) || 1.08,
      saturation: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--map-saturation')) || 0.15
    };
    const update = () => {
      workingConfig.styles.basemap = { ...cur };
      hasUnsavedChanges = true;
      document.documentElement.style.setProperty('--map-opacity', cur.opacity);
      document.documentElement.style.setProperty('--map-brightness', cur.brightness);
      document.documentElement.style.setProperty('--map-saturation', cur.saturation);
    };
    styleControlsEl.append(
      makeRangeField('Map Opacity', cur.opacity, 0.2, 1, 0.05, v => { cur.opacity = v; update(); }),
      makeRangeField('Map Lightness', cur.brightness, 0.85, 1.3, 0.02, v => { cur.brightness = v; update(); }),
      makeRangeField('Map Saturation', cur.saturation, 0, 1, 0.05, v => { cur.saturation = v; update(); })
    );
  } else if (kind === 'vector') {
    const cfg = VECTOR_CONFIGS[id];
    document.getElementById('style-title').textContent = `Edit Vector: ${id.toUpperCase()}`;
    const cur = { hex: rgbToHex(cfg.color), sizeScale: cfg.sizeScale || 1, opacityScale: cfg.opacityScale || 1 };
    const update = () => {
      cfg.color = hexToRgb(cur.hex); cfg.sizeScale = cur.sizeScale; cfg.opacityScale = cur.opacityScale;
      workingConfig.styles[`vec-${id}`] = { ...cur };
      hasUnsavedChanges = true;
      updateDeck(0);
    };
    styleControlsEl.append(
      makeColorField('Mist Color', cur.hex, v => { cur.hex = v; update(); }),
      makeRangeField('Particle Size', cur.sizeScale, 0.4, 2.5, 0.1, v => { cur.sizeScale = v; update(); }),
      makeRangeField('Mist Opacity', cur.opacityScale, 0.2, 2.2, 0.1, v => { cur.opacityScale = v; update(); })
    );
  } else if (kind === 'geo' || kind === 'studio') {
    const targetId = kind === 'studio' ? `studio-${id}` : id;
    const info = layerMetaMap.get(targetId);
    if (!info) return;
    document.getElementById('style-title').textContent = `Edit Style: ${info.title}`;
    const s = { ...info.style };
    const update = () => {
      workingConfig.styles[targetId] = { ...s };
      hasUnsavedChanges = true;
      applyGeoLayerStyle(targetId, s);
    };

    if (info.geom.poly) {
      const grp = makeGroup('Polygon Fill');
      grp.append(
        makeColorField('Fill Color', s.fillColor, v => { s.fillColor = v; update(); }),
        makeRangeField('Fill Opacity', s.fillOpacity, 0, 1, 0.05, v => { s.fillOpacity = v; update(); })
      );
      styleControlsEl.append(grp);
    }
    if (info.geom.line || info.geom.poly) {
      const grp = makeGroup(info.geom.poly ? 'Outline / Stroke' : 'Line Style');
      grp.append(
        makeColorField('Line Color', s.lineColor, v => { s.lineColor = v; update(); }),
        makeRangeField('Thickness (px)', s.lineWidth, 0.5, 14, 0.5, v => { s.lineWidth = v; update(); }),
        makeRangeField('Line Opacity', s.lineOpacity, 0, 1, 0.05, v => { s.lineOpacity = v; update(); }),
        makeSelectField('Line Pattern', s.lineDash, ['solid', 'dashed', 'dotted'], v => { s.lineDash = v; update(); })
      );
      styleControlsEl.append(grp);
    }
    if (info.geom.point) {
      const grp = makeGroup('Point Style');
      grp.append(
        makeColorField('Point Color', s.pointColor, v => { s.pointColor = v; update(); }),
        makeRangeField('Point Radius (px)', s.pointRadius, 1.5, 18, 0.5, v => { s.pointRadius = v; update(); }),
        makeRangeField('Point Opacity', s.pointOpacity, 0, 1, 0.05, v => { s.pointOpacity = v; update(); }),
        makeColorField('Stroke Color', s.pointStrokeColor, v => { s.pointStrokeColor = v; update(); }),
        makeRangeField('Stroke Width', s.pointStrokeWidth, 0, 5, 0.5, v => { s.pointStrokeWidth = v; update(); })
      );
      styleControlsEl.append(grp);
    }
  }

  popStyle.classList.add('show');
}

function makeGroup(title) {
  const d = document.createElement('div'); d.className = 'style-group';
  d.innerHTML = `<div class="style-group-title">${title}</div>`;
  return d;
}
function makeColorField(label, val, onChange) {
  const d = document.createElement('div'); d.className = 'field';
  d.innerHTML = `<label>${label}</label><input type="color" value="${val}" />`;
  d.querySelector('input').addEventListener('input', e => onChange(e.target.value));
  return d;
}
function makeRangeField(label, val, min, max, step, onChange) {
  const d = document.createElement('div'); d.className = 'field';
  d.innerHTML = `<label><span>${label}</span><span>${val}</span></label><input type="range" min="${min}" max="${max}" step="${step}" value="${val}" />`;
  const span = d.querySelectorAll('span')[1];
  d.querySelector('input').addEventListener('input', e => { span.textContent = e.target.value; onChange(Number(e.target.value)); });
  return d;
}
function makeSelectField(label, val, opts, onChange) {
  const d = document.createElement('div'); d.className = 'field';
  d.innerHTML = `<label>${label}</label><select>${opts.map(o => `<option value="${o}" ${o === val ? 'selected' : ''}>${o}</option>`).join('')}</select>`;
  d.querySelector('select').addEventListener('change', e => onChange(e.target.value));
  return d;
}

// Static top-right edit badges (Basemap, Vectors, Studios)
document.querySelectorAll('.edit-badge[data-edit-kind]').forEach(badge => {
  badge.addEventListener('click', ev => {
    ev.stopPropagation();
    openStyleEditor(badge.dataset.editKind, badge.dataset.editId);
  });
});

// Edit Mode Toggle (Bottom-Left)
const orbEdit = document.getElementById('orb-edit');
const saveModalBg = document.getElementById('save-modal-bg');
const ghTokenInput = document.getElementById('gh-token');
const saveStatus = document.getElementById('save-status');

orbEdit.addEventListener('click', () => {
  if (!editMode) {
    editMode = true;
    document.body.classList.add('edit-mode');
    orbEdit.classList.add('active');
  } else {
    closeAllPopovers();
    if (hasUnsavedChanges) {
      ghTokenInput.value = localStorage.getItem(GH_TOKEN_KEY) || '';
      saveStatus.textContent = '';
      saveModalBg.classList.add('show');
    } else {
      editMode = false;
      document.body.classList.remove('edit-mode');
      orbEdit.classList.remove('active');
    }
  }
});

// Set Starting Extent Button (Bottom-Left, visible in Edit Mode)
document.getElementById('btn-extent').addEventListener('click', e => {
  const c = map.getCenter();
  workingConfig.extent = {
    center: [Number(c.lng.toFixed(5)), Number(c.lat.toFixed(5))],
    zoom: Number(map.getZoom().toFixed(2)),
    pitch: Math.round(map.getPitch()),
    bearing: Math.round(map.getBearing())
  };
  hasUnsavedChanges = true;
  e.currentTarget.textContent = '✓ Extent Captured';
  setTimeout(() => { e.currentTarget.textContent = '⌖ Set Extent'; }, 1600);
});

function finishEditSession() {
  saveModalBg.classList.remove('show');
  editMode = false;
  hasUnsavedChanges = false;
  document.body.classList.remove('edit-mode');
  orbEdit.classList.remove('active');
}

document.getElementById('btn-save-browser').addEventListener('click', () => {
  savedConfig = structuredClone(workingConfig);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(savedConfig));
  finishEditSession();
});

document.getElementById('btn-download-cfg').addEventListener('click', () => {
  savedConfig = structuredClone(workingConfig);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(savedConfig));
  const blob = new Blob([JSON.stringify(savedConfig, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'site-config.json'; a.click();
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
        message: 'Update Atlas styles and starting extent from web editor',
        content: btoa(unescape(encodeURIComponent(JSON.stringify(savedConfig, null, 2) + '\n'))),
        ...(sha ? { sha } : {})
      })
    });
    if (!putRes.ok) throw new Error('Check token permissions (Contents: Read & Write)');
    saveStatus.textContent = 'Saved & published to GitHub! Live in ~1 min.';
    setTimeout(finishEditSession, 1200);
  } catch (err) {
    saveStatus.textContent = `GitHub publish failed: ${err.message}`;
  }
});

document.getElementById('btn-discard-edits').addEventListener('click', () => {
  workingConfig = structuredClone(savedConfig);
  applyAllSavedStyles();
  finishEditSession();
});

// =========================================================
// 7. TIME SLIDER, BOTTOM DOCK, ADD DATA & ANNOTATIONS
// =========================================================
const slider = document.getElementById('time-slider');
const clockEl = document.getElementById('clock-readout');
const nowBtn = document.getElementById('btn-now');
const playBtn = document.getElementById('btn-play');

function syncClockUI() {
  slider.value = state.hour;
  clockEl.textContent = formatHour(state.hour);
  nowBtn.classList.toggle('is-now', Math.abs(state.hour - getNowHour()) < 0.2);
}

slider.addEventListener('input', e => { state.playing = false; playBtn.classList.remove('playing'); playBtn.textContent = '▶'; state.hour = Number(e.target.value); syncClockUI(); updateDeck(380); });
nowBtn.addEventListener('click', () => { state.playing = false; playBtn.classList.remove('playing'); playBtn.textContent = '▶'; state.hour = getNowHour(); syncClockUI(); updateDeck(500); });

let lastFrame = 0;
function timelapseStep(ts) {
  if (!state.playing) return;
  if (!lastFrame) lastFrame = ts;
  const dt = (ts - lastFrame) / 1000; lastFrame = ts;
  const targetNow = getNowHour();
  state.hour += dt * 1.8;
  if (state.hour >= targetNow) { state.hour = targetNow; state.playing = false; playBtn.classList.remove('playing'); playBtn.textContent = '▶'; }
  syncClockUI(); updateDeck(0);
  if (state.playing) requestAnimationFrame(timelapseStep);
}
playBtn.addEventListener('click', () => {
  state.playing = !state.playing;
  playBtn.classList.toggle('playing', state.playing);
  playBtn.textContent = state.playing ? '❚❚' : '▶';
  if (state.playing) { if (state.hour >= getNowHour() - 0.15) state.hour = 0; lastFrame = 0; requestAnimationFrame(timelapseStep); }
});
document.getElementById('time-toggle-btn').addEventListener('click', e => {
  e.currentTarget.textContent = document.getElementById('time-rail').classList.toggle('hidden') ? '▸' : '▾';
});

// Master Baseline toggle
document.getElementById('orb-baseline').addEventListener('click', e => {
  state.showBaseline = !state.showBaseline;
  e.currentTarget.classList.toggle('active', state.showBaseline);
  baselineIds.forEach(id => setGeoLayerVisibility(id, state.showBaseline));
  document.querySelectorAll('#baseline-orbit .sub-orb').forEach(b => b.classList.toggle('on', state.showBaseline));
});

const vecClassMap = { sound: 'on-sound', congestion: 'on-congestion', uhi: 'on-uhi', traffic: 'on-traffic' };
document.querySelectorAll('[data-vec]').forEach(btn => {
  btn.addEventListener('click', () => {
    const v = btn.dataset.vec;
    if (state.activeVectors.has(v)) { state.activeVectors.delete(v); btn.classList.remove(vecClassMap[v]); }
    else { state.activeVectors.add(v); btn.classList.add(vecClassMap[v]); state.showVectors = true; document.getElementById('orb-vector').classList.add('active'); }
    updateDeck(300);
  });
});
document.getElementById('orb-vector').addEventListener('click', e => { state.showVectors = !state.showVectors; e.currentTarget.classList.toggle('active', state.showVectors); updateDeck(250); });
document.getElementById('orb-place').addEventListener('click', e => { state.placeLensActive = !state.placeLensActive; e.currentTarget.classList.toggle('active', state.placeLensActive); updatePlaceLens(); });

const studioClassMap = { blueatlas: 'on-blue', renaturalisation: 'on-renat', hydropulse: 'on-hydro' };
document.querySelectorAll('[data-studio]').forEach(btn => {
  btn.addEventListener('click', () => {
    const s = btn.dataset.studio;
    const on = !state.activeStudios.has(s);
    if (on) state.activeStudios.add(s); else state.activeStudios.delete(s);
    btn.classList.toggle(studioClassMap[s], on);
    (dynamicStudioLayers[s] || []).forEach(lid => { if (map.getLayer(lid)) map.setLayoutProperty(lid, 'visibility', on ? 'visible' : 'none'); });
    const banner = document.getElementById('spec-banner');
    if (!state.activeStudios.size) { banner.style.display = 'none'; document.getElementById('orb-studio').classList.remove('active'); }
    else { banner.textContent = `STUDIO (SPECULATIVE): ${[...state.activeStudios].map(k => STUDIO_DATA[k].label).join(' · ')}`; banner.style.display = 'block'; document.getElementById('orb-studio').classList.add('active'); }
  });
});

function setViewMode(mode, customCam) {
  state.viewMode = mode;
  document.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === mode));
  const presets = {
    ortho: { pitch: 0, bearing: 0, zoom: 14.4 }, axo: { pitch: 58, bearing: -35, zoom: 14.8 },
    split: { center: [72.8568, 19.2813], pitch: 60, bearing: -42, zoom: 17.4 },
    '3d':  { pitch: 72, bearing: 20, zoom: 16.5 }, splat: { center: [72.8645, 19.2782], pitch: 66, bearing: 25, zoom: 17.2 }
  };
  map.flyTo({ ...(customCam || presets[mode]), duration: 1100 });
  if (mode === 'splat') document.querySelector('.maplibregl-ctrl-top-right button')?.click();
  updateDeck(300);
}
document.querySelectorAll('[data-view]').forEach(btn => {
  btn.addEventListener('click', () => { state.activePlaceId = null; setViewMode(btn.dataset.view); updatePlaceLens(); });
});

function closeAllPopovers() {
  ['pop-data', 'pop-anno', 'pop-style'].forEach(p => document.getElementById(p).classList.remove('show'));
  ['orb-data', 'orb-anno'].forEach(o => document.getElementById(o).classList.remove('active'));
}
function togglePopover(id, orbId) {
  const el = document.getElementById(id), wasOpen = el.classList.contains('show');
  closeAllPopovers();
  if (!wasOpen) { el.classList.add('show'); document.getElementById(orbId).classList.add('active'); }
}
document.getElementById('orb-data').addEventListener('click', () => togglePopover('pop-data', 'orb-data'));
document.getElementById('orb-anno').addEventListener('click', () => togglePopover('pop-anno', 'orb-anno'));
document.querySelectorAll('[data-close]').forEach(btn => btn.addEventListener('click', closeAllPopovers));

document.getElementById('file-geojson').addEventListener('change', async e => {
  const file = e.target.files[0]; if (!file) return;
  const geojson = JSON.parse(await file.text());
  addStyledGeoJson(`local-${Date.now()}`, file.name, geojson, document.getElementById('d-color').value || '#2563eb');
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
    const res = await fetch(`./data/annotations.json?v=${Date.now()}`);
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