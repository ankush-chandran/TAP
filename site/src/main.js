import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { IconLayer, PolygonLayer, LineLayer } from '@deck.gl/layers';
import { GaussianSplatControl } from 'maplibre-gl-splat';

// =========================================================
// 1. MAP + ARCHITECTURAL SKETCH STYLE + THIN BLACK BUILDING EDGES
// =========================================================
const map = new maplibregl.Map({
  container: 'map',
  style: 'https://tiles.openfreemap.org/styles/liberty',
  center: [72.8615, 19.2825],
  zoom: 14.3,
  pitch: 55,
  bearing: -25,
  antialias: true
});

const splatControl = new GaussianSplatControl({ collapsed: true, title: 'Gaussian Splats (3DGS)' });
map.addControl(splatControl, 'top-right');

// Minimalist North Button
const northNeedle = document.getElementById('north-needle');
function syncNorthNeedle() {
  northNeedle.style.transform = `rotate(${-map.getBearing()}deg)`;
}
map.on('rotate', syncNorthNeedle);
map.on('load', syncNorthNeedle);
document.getElementById('btn-north').addEventListener('click', () => {
  map.easeTo({ bearing: 0, duration: 500 });
});

// Tracks auto-loaded Studio layers from data/scenarios/<studio>/
const dynamicStudioLayers = {
  blueatlas: [],
  renaturalisation: [],
  hydropulse: []
};

// Default Studio demo layers (shown alongside any GeoJSONs you drop into data/scenarios/<studio>/)
const STUDIO_DATA = {
  blueatlas: {
    label: 'BlueAtlas',
    color: '#0284c7',
    geojson: {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[72.843, 19.280], [72.852, 19.281], [72.853, 19.291], [72.844, 19.290], [72.843, 19.280]]] } }]
    }
  },
  renaturalisation: {
    label: 'Renaturalisation',
    color: '#16a34a',
    geojson: {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', geometry: { type: 'LineString', coordinates: [[72.848, 19.286], [72.856, 19.281], [72.865, 19.278], [72.874, 19.282]] } }]
    }
  },
  hydropulse: {
    label: 'HydroPulse',
    color: '#0d9488',
    geojson: {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', geometry: { type: 'LineString', coordinates: [[72.876, 19.290], [72.868, 19.286], [72.858, 19.283], [72.847, 19.284]] } }]
    }
  }
};

map.on('style.load', () => {
  // Architectural raking light so 3D buildings have gentle shadow contrast instead of looking washed out
  map.setLight({
    anchor: 'viewport',
    color: '#fffdf8',
    intensity: 0.42,
    position: [1.15, 210, 35]
  });

  let buildingSource = null;
  let buildingSourceLayer = null;

  for (const layer of map.getStyle().layers || []) {
    const id = layer.id.toLowerCase();
    try {
      if (layer.type === 'background') {
        map.setPaintProperty(layer.id, 'background-color', '#eceae2');
      } else if (id.includes('water')) {
        if (layer.type === 'fill') map.setPaintProperty(layer.id, 'fill-color', '#d5e2ea');
        if (layer.type === 'line') map.setPaintProperty(layer.id, 'line-color', '#b9ccd8');
      } else if (id.includes('park') || id.includes('grass') || id.includes('wood') || id.includes('landcover') || id.includes('landuse')) {
        if (layer.type === 'fill') {
          map.setPaintProperty(layer.id, 'fill-color', '#dfe5da');
          map.setPaintProperty(layer.id, 'fill-opacity', 0.7);
        }
      } else if (layer.type === 'line' && (id.includes('road') || id.includes('highway') || id.includes('street') || id.includes('path') || id.includes('rail'))) {
        const major = id.includes('motorway') || id.includes('trunk') || id.includes('primary');
        map.setPaintProperty(layer.id, 'line-color', major ? '#8e8c84' : '#bfbdb4');
      } else if (layer.type === 'fill-extrusion' && id.includes('building')) {
        buildingSource = layer.source;
        buildingSourceLayer = layer['source-layer'];
        map.setPaintProperty(layer.id, 'fill-extrusion-color', '#d8d4c9');
        map.setPaintProperty(layer.id, 'fill-extrusion-opacity', 0.94);
        map.setPaintProperty(layer.id, 'fill-extrusion-vertical-gradient', true);
      } else if (layer.type === 'fill' && id.includes('building')) {
        if (!buildingSource) {
          buildingSource = layer.source;
          buildingSourceLayer = layer['source-layer'];
        }
        map.setPaintProperty(layer.id, 'fill-color', '#d8d4c9');
        map.setPaintProperty(layer.id, 'fill-outline-color', '#1e293b');
      } else if (layer.type === 'symbol') {
        map.setPaintProperty(layer.id, 'text-color', '#475569');
        map.setPaintProperty(layer.id, 'text-halo-color', '#eceae2');
      }
    } catch { /* ignore */ }
  }

  // Add thin black architectural ink edges to every building
  if (buildingSource && buildingSourceLayer && !map.getLayer('atlas-building-ink-edges')) {
    map.addLayer({
      id: 'atlas-building-ink-edges',
      type: 'line',
      source: buildingSource,
      'source-layer': buildingSourceLayer,
      minzoom: 13,
      paint: {
        'line-color': '#111827',
        'line-width': ['interpolate', ['linear'], ['zoom'], 13, 0.35, 16, 0.95],
        'line-opacity': 0.72
      }
    });
  }

  // Register default Studio layers
  Object.entries(STUDIO_DATA).forEach(([key, cfg]) => {
    map.addSource(`studio-${key}`, { type: 'geojson', data: cfg.geojson });
    map.addLayer({ id: `studio-${key}-fill`, type: 'fill', source: `studio-${key}`, layout: { visibility: 'none' }, paint: { 'fill-color': cfg.color, 'fill-opacity': 0.25 } });
    map.addLayer({ id: `studio-${key}-line`, type: 'line', source: `studio-${key}`, layout: { visibility: 'none', 'line-cap': 'round' }, paint: { 'line-color': cfg.color, 'line-width': 5, 'line-opacity': 0.85 } });
    dynamicStudioLayers[key].push(`studio-${key}-fill`, `studio-${key}-line`);
  });

  loadRepoLayers();
  loadRepoAnnotations();
});

// =========================================================
// 2. AUTO-LOAD ALL GEOJSONS SCANNED INTO data/layers.json
// =========================================================
async function loadRepoLayers() {
  try {
    const res = await fetch('./data/layers.json');
    if (!res.ok) return;
    const registry = await res.json();
    for (const item of registry) {
      if (item.format !== 'geojson' || !item.url) continue;
      try {
        const gRes = await fetch(item.url);
        if (!gRes.ok) continue;
        const geojson = await gRes.json();
        const srcId = `repo-${item.id}`;
        if (map.getSource(srcId)) continue;

        const color = item.color || '#2563eb';
        const isStudio = item.studio && dynamicStudioLayers[item.studio];
        const initialVis = isStudio ? 'none' : 'visible';

        map.addSource(srcId, { type: 'geojson', data: geojson });
        map.addLayer({ id: `${srcId}-fill`, type: 'fill', source: srcId, layout: { visibility: initialVis }, paint: { 'fill-color': color, 'fill-opacity': 0.28 } });
        map.addLayer({ id: `${srcId}-line`, type: 'line', source: srcId, layout: { visibility: initialVis }, paint: { 'line-color': color, 'line-width': 2.5 } });
        map.addLayer({ id: `${srcId}-pt`, type: 'circle', source: srcId, layout: { visibility: initialVis }, paint: { 'circle-radius': 5, 'circle-color': color, 'circle-stroke-width': 1.5, 'circle-stroke-color': '#fff' } });

        if (isStudio) {
          dynamicStudioLayers[item.studio].push(`${srcId}-fill`, `${srcId}-line`, `${srcId}-pt`);
        }

        // Provenance popup on click (White Paper v0.1)
        [`${srcId}-fill`, `${srcId}-line`, `${srcId}-pt`].forEach(lid => {
          map.on('click', lid, e => {
            new maplibregl.Popup()
              .setLngLat(e.lngLat)
              .setHTML(`<strong>${item.title}</strong><br/><small>Source: ${item.source} · As of: ${item.as_of}<br/>Tier: ${item.liveness_tier} · ${item.licence}</small>`)
              .addTo(map);
          });
        });
      } catch { /* skip broken file */ }
    }
  } catch { /* no layers.json yet */ }
}

// =========================================================
// 3. ORGANIC CITY-ACTIVITY MIST PARTICLES (Corridor-Hugging)
// =========================================================
function createMistSprite() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0.0, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.3, 'rgba(255,255,255,0.32)');
  g.addColorStop(0.65, 'rgba(255,255,255,0.07)');
  g.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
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
  const u = Math.max(1e-6, rand());
  const v = rand();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

const CORRIDORS = {
  rail:    [[72.8548, 19.2710], [72.8562, 19.2813], [72.8580, 19.2930]],
  mbRoad:  [[72.8562, 19.2813], [72.8630, 19.2845], [72.8695, 19.2880], [72.8755, 19.2925]],
  weh:     [[72.8742, 19.2685], [72.8762, 19.2795], [72.8780, 19.2915], [72.8805, 19.3010]],
  shanti:  [[72.8562, 19.2813], [72.8615, 19.2790], [72.8665, 19.2775], [72.8720, 19.2765]],
  kanakia: [[72.8650, 19.2855], [72.8700, 19.2820], [72.8755, 19.2800]]
};

function sampleCorridor(line, rand, spreadDeg) {
  const seg = Math.floor(rand() * (line.length - 1));
  const t = rand();
  const a = line[seg], b = line[seg + 1];
  return [
    a[0] + (b[0] - a[0]) * t + gaussian(rand) * spreadDeg,
    a[1] + (b[1] - a[1]) * t + gaussian(rand) * spreadDeg
  ];
}

const VECTOR_CONFIGS = {
  sound: {
    color: [234, 88, 12],
    corridors: [CORRIDORS.rail, CORRIDORS.shanti, CORRIDORS.mbRoad],
    curve: h => 0.2 + 0.8 * Math.exp(-Math.pow((h - 18.5) / 5.2, 2))
  },
  congestion: {
    color: [220, 38, 38],
    corridors: [CORRIDORS.weh, CORRIDORS.mbRoad, CORRIDORS.kanakia],
    curve: h => 0.12 + 0.88 * Math.max(Math.exp(-Math.pow((h - 9) / 2.1, 2)), Math.exp(-Math.pow((h - 19) / 2.3, 2)))
  },
  uhi: {
    color: [217, 119, 6],
    corridors: [CORRIDORS.weh, CORRIDORS.kanakia, CORRIDORS.shanti],
    curve: h => 0.1 + 0.9 * Math.exp(-Math.pow((h - 14.5) / 3.3, 2))
  },
  traffic: {
    color: [37, 99, 235],
    corridors: [CORRIDORS.weh, CORRIDORS.mbRoad, CORRIDORS.shanti],
    curve: h => 0.15 + 0.85 * Math.max(Math.exp(-Math.pow((h - 8.5) / 2.4, 2)), Math.exp(-Math.pow((h - 18.5) / 2.7, 2)))
  }
};

const VECTOR_PARTICLES = {};
Object.entries(VECTOR_CONFIGS).forEach(([key, cfg], vIdx) => {
  const rand = mulberry32(918273 + vIdx * 7919);
  VECTOR_PARTICLES[key] = Array.from({ length: 550 }, () => {
    const corr = cfg.corridors[Math.floor(rand() * cfg.corridors.length)];
    const [offLon, offLat] = sampleCorridor(corr, rand, 0.0042);
    const [peakLon, peakLat] = sampleCorridor(corr, rand, 0.0011);
    const sizeWeight = 0.45 + Math.pow(rand(), 2.2) * 1.45;
    const alphaWeight = 0.35 + rand() * 0.65;
    return { offLon, offLat, peakLon, peakLat, sizeWeight, alphaWeight };
  });
});

// =========================================================
// 4. PLACES (Discovery Lens — 75% size, 100% only on hover)
// =========================================================
const PLACES = [
  {
    id: 'place-station',
    name: 'Mira Road Station Spine',
    viewType: 'split',
    viewLabel: 'Exploded Split Axonometric',
    color: '#f43f5e',
    coords: [72.8568, 19.2813],
    camera: { center: [72.8568, 19.2813], zoom: 17.3, pitch: 58, bearing: -40 }
  },
  {
    id: 'place-weh',
    name: 'Kashimira Highway Node',
    viewType: 'ortho',
    viewLabel: 'Ortho Top View',
    color: '#f59e0b',
    coords: [72.8765, 19.2805],
    camera: { center: [72.8765, 19.2805], zoom: 15.8, pitch: 0, bearing: 0 }
  },
  {
    id: 'place-splat',
    name: 'Shanti Park 3D Scan Zone',
    viewType: 'splat',
    viewLabel: 'Gaussian Splat Viewer',
    color: '#8b5cf6',
    coords: [72.8645, 19.2782],
    camera: { center: [72.8645, 19.2782], zoom: 17.2, pitch: 66, bearing: 25 }
  },
  {
    id: 'place-creek',
    name: 'Creek & Mangrove Edge',
    viewType: 'axo',
    viewLabel: 'Axonometric View',
    color: '#14b8a6',
    coords: [72.8485, 19.2865],
    camera: { center: [72.8485, 19.2865], zoom: 15.6, pitch: 58, bearing: -35 }
  }
];

const SPLIT_FOOTPRINT = [
  [72.8563, 19.2809], [72.8573, 19.2809], [72.8573, 19.2817], [72.8563, 19.2817]
];
const SPLIT_FLOORS = [
  { name: 'Ground Plaza & Mobility', color: [226, 232, 240, 235] },
  { name: 'Floor 1 — Informal Market', color: [253, 186, 116, 235] },
  { name: 'Floor 2 — Civic / School Studio', color: [167, 243, 208, 235] },
  { name: 'Floor 3 — Mixed Housing', color: [196, 181, 253, 235] },
  { name: 'Floor 4 — Shared Terrace', color: [125, 211, 252, 235] },
  { name: 'Roof — Solar & Rainwater', color: [251, 113, 133, 235] }
];

// =========================================================
// 5. STATE & PLACE DISCOVERY LENS ENGINE
// =========================================================
const deckOverlay = new MapboxOverlay({ interleaved: false, layers: [] });
map.addControl(deckOverlay);

function getNowHour() {
  const d = new Date();
  return Number((d.getHours() + d.getMinutes() / 60).toFixed(2));
}
function formatHour(h) {
  const hrs = Math.floor(h) % 24;
  const mins = Math.round((h - Math.floor(h)) * 60) % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

const state = {
  hour: 9.0,
  playing: false,
  viewMode: 'axo',
  showVectors: true,
  activeVectors: new Set(['sound', 'congestion']),
  placeLensActive: false,
  activePlaceId: null,
  activeStudios: new Set(),
  mouseX: -999,
  mouseY: -999
};

const placeOverlay = document.getElementById('place-overlay');
const lensEl = document.getElementById('place-lens');
const lensHint = document.getElementById('lens-hint');
const placeNodes = new Map();

PLACES.forEach(p => {
  const el = document.createElement('div');
  el.className = 'place-node';
  el.style.setProperty('--p-color', p.color);
  el.innerHTML = `
    <div class="place-ring"><div class="place-core"></div></div>
    <div class="place-card">${p.name}<small>${p.viewLabel}</small></div>
  `;
  el.addEventListener('click', ev => {
    ev.stopPropagation();
    enterPlace(p);
  });
  placeOverlay.appendChild(el);
  placeNodes.set(p.id, el);
});

function enterPlace(place) {
  state.activePlaceId = place.id;
  setViewMode(place.viewType, place.camera);
  updatePlaceLens();
}

function updatePlaceLens() {
  lensEl.style.display = state.placeLensActive ? 'block' : 'none';
  if (state.placeLensActive) {
    lensEl.style.left = `${state.mouseX}px`;
    lensEl.style.top = `${state.mouseY}px`;
  }

  let closestDist = Infinity;
  let foundInside = false;

  PLACES.forEach(p => {
    const node = placeNodes.get(p.id);
    const pt = map.project(p.coords);
    node.style.left = `${pt.x}px`;
    node.style.top = `${pt.y}px`;

    const isActive = state.activePlaceId === p.id;
    node.classList.toggle('is-active', isActive);

    if (!state.placeLensActive) {
      node.classList.remove('revealed');
      return;
    }

    const dist = Math.hypot(pt.x - state.mouseX, pt.y - state.mouseY);
    if (dist < closestDist) closestDist = dist;

    const LENS_RADIUS = 115;
    if (dist < LENS_RADIUS || isActive) {
      node.classList.add('revealed');
      if (dist < LENS_RADIUS) foundInside = true;
    } else {
      node.classList.remove('revealed');
    }
  });

  if (state.placeLensActive) {
    lensEl.classList.toggle('locked', foundInside);
    lensEl.classList.toggle('warm', !foundInside && closestDist < 260);
    lensHint.textContent = foundInside
      ? 'Hover & click to enter'
      : closestDist < 260
        ? 'Getting closer...'
        : 'Sweep to discover places';
  }
}

window.addEventListener('mousemove', e => {
  state.mouseX = e.clientX;
  state.mouseY = e.clientY;
  if (state.placeLensActive) updatePlaceLens();
});
map.on('move', () => {
  if (state.placeLensActive) updatePlaceLens();
});

// =========================================================
// 6. DECK.GL RENDERER (Organic Mist + Exploded Split Axo)
// =========================================================
function updateDeck(smoothMs = 450) {
  const layers = [];

  if (state.showVectors) {
    state.activeVectors.forEach(vecKey => {
      const cfg = VECTOR_CONFIGS[vecKey];
      const intensity = cfg.curve(state.hour);
      layers.push(new IconLayer({
        id: `vec-mist-${vecKey}`,
        data: VECTOR_PARTICLES[vecKey],
        iconAtlas: MIST_ATLAS,
        iconMapping: MIST_MAPPING,
        getIcon: () => 'mist',
        sizeUnits: 'pixels',
        getPosition: d => [
          d.offLon + (d.peakLon - d.offLon) * intensity,
          d.offLat + (d.peakLat - d.offLat) * intensity
        ],
        getSize: d => (6 + 13 * intensity) * d.sizeWeight,
        getColor: d => [...cfg.color, Math.round((12 + 64 * intensity) * d.alphaWeight)],
        transitions: smoothMs > 0 ? {
          getPosition: smoothMs,
          getSize: smoothMs,
          getColor: smoothMs
        } : undefined,
        updateTriggers: {
          getPosition: [state.hour],
          getSize: [state.hour],
          getColor: [state.hour]
        }
      }));
    });
  }

  if (state.viewMode === 'split') {
    const floorData = SPLIT_FLOORS.map((f, idx) => ({
      ...f,
      polygon: SPLIT_FOOTPRINT.map(([lng, lat]) => [lng, lat, idx * 24])
    }));
    const guideLines = SPLIT_FOOTPRINT.map(([lng, lat]) => ({
      src: [lng, lat, 0],
      dst: [lng, lat, (SPLIT_FLOORS.length - 1) * 24 + 4]
    }));

    layers.push(new LineLayer({
      id: 'split-axo-guides',
      data: guideLines,
      getSourcePosition: d => d.src,
      getTargetPosition: d => d.dst,
      getColor: [15, 23, 42, 130],
      getWidth: 1.5
    }));

    layers.push(new PolygonLayer({
      id: 'split-axo-floors',
      data: floorData,
      extruded: true,
      wireframe: true,
      pickable: true,
      getPolygon: d => d.polygon,
      getElevation: 3.2,
      getFillColor: d => d.color,
      getLineColor: [15, 23, 42, 220],
      lineWidthMinPixels: 1.5,
      onHover: info => {
        const tip = document.getElementById('hover-tip');
        if (info.object) {
          tip.style.display = 'block';
          tip.style.left = `${info.x + 14}px`;
          tip.style.top = `${info.y + 14}px`;
          tip.innerHTML = `<strong>Split Axonometric</strong><br/>${info.object.name}`;
        } else {
          tip.style.display = 'none';
        }
      }
    }));
  }

  deckOverlay.setProps({ layers });
}
updateDeck(0);

// =========================================================
// 7. INTEGRATED VERTICAL TIME SLIDER, "NOW" & TIMELAPSE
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

slider.addEventListener('input', e => {
  state.playing = false;
  playBtn.classList.remove('playing');
  playBtn.textContent = '▶';
  state.hour = Number(e.target.value);
  syncClockUI();
  updateDeck(380);
});

nowBtn.addEventListener('click', () => {
  state.playing = false;
  playBtn.classList.remove('playing');
  playBtn.textContent = '▶';
  state.hour = getNowHour();
  syncClockUI();
  updateDeck(500);
});

let lastFrame = 0;
function timelapseStep(ts) {
  if (!state.playing) return;
  if (!lastFrame) lastFrame = ts;
  const dt = (ts - lastFrame) / 1000;
  lastFrame = ts;

  const targetNow = getNowHour();
  state.hour += dt * 1.8;
  if (state.hour >= targetNow) {
    state.hour = targetNow;
    state.playing = false;
    playBtn.classList.remove('playing');
    playBtn.textContent = '▶';
  }
  syncClockUI();
  updateDeck(0);
  if (state.playing) requestAnimationFrame(timelapseStep);
}

playBtn.addEventListener('click', () => {
  state.playing = !state.playing;
  playBtn.classList.toggle('playing', state.playing);
  playBtn.textContent = state.playing ? '❚❚' : '▶';
  if (state.playing) {
    if (state.hour >= getNowHour() - 0.15) state.hour = 0;
    lastFrame = 0;
    requestAnimationFrame(timelapseStep);
  }
});

document.getElementById('time-toggle-btn').addEventListener('click', e => {
  const rail = document.getElementById('time-rail');
  const hidden = rail.classList.toggle('hidden');
  e.currentTarget.textContent = hidden ? '▸' : '▾';
});

// =========================================================
// 8. BOTTOM CIRCULAR CONTROLS (Vector, Place, Studio, View)
// =========================================================
const vecClassMap = { sound: 'on-sound', congestion: 'on-congestion', uhi: 'on-uhi', traffic: 'on-traffic' };
document.querySelectorAll('[data-vec]').forEach(btn => {
  btn.addEventListener('click', () => {
    const v = btn.dataset.vec;
    if (state.activeVectors.has(v)) {
      state.activeVectors.delete(v);
      btn.classList.remove(vecClassMap[v]);
    } else {
      state.activeVectors.add(v);
      btn.classList.add(vecClassMap[v]);
      state.showVectors = true;
      document.getElementById('orb-vector').classList.add('active');
    }
    updateDeck(300);
  });
});

document.getElementById('orb-vector').addEventListener('click', e => {
  state.showVectors = !state.showVectors;
  e.currentTarget.classList.toggle('active', state.showVectors);
  updateDeck(250);
});

document.getElementById('orb-place').addEventListener('click', e => {
  state.placeLensActive = !state.placeLensActive;
  e.currentTarget.classList.toggle('active', state.placeLensActive);
  updatePlaceLens();
});

const studioClassMap = { blueatlas: 'on-blue', renaturalisation: 'on-renat', hydropulse: 'on-hydro' };
function updateStudioBanner() {
  const banner = document.getElementById('spec-banner');
  if (state.activeStudios.size === 0) {
    banner.style.display = 'none';
    document.getElementById('orb-studio').classList.remove('active');
  } else {
    const names = [...state.activeStudios].map(k => STUDIO_DATA[k].label).join(' · ');
    banner.textContent = `STUDIO (SPECULATIVE): ${names}`;
    banner.style.display = 'block';
    document.getElementById('orb-studio').classList.add('active');
  }
}

document.querySelectorAll('[data-studio]').forEach(btn => {
  btn.addEventListener('click', () => {
    const s = btn.dataset.studio;
    const on = !state.activeStudios.has(s);
    if (on) state.activeStudios.add(s); else state.activeStudios.delete(s);
    btn.classList.toggle(studioClassMap[s], on);
    (dynamicStudioLayers[s] || []).forEach(lid => {
      if (map.getLayer(lid)) map.setLayoutProperty(lid, 'visibility', on ? 'visible' : 'none');
    });
    updateStudioBanner();
  });
});

function setViewMode(mode, customCam) {
  state.viewMode = mode;
  document.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === mode));
  const presets = {
    ortho: { pitch: 0, bearing: 0, zoom: 14.4 },
    axo:   { pitch: 58, bearing: -35, zoom: 14.8 },
    split: { center: [72.8568, 19.2813], pitch: 60, bearing: -42, zoom: 17.4 },
    '3d':  { pitch: 72, bearing: 20, zoom: 16.5 },
    splat: { center: [72.8645, 19.2782], pitch: 66, bearing: 25, zoom: 17.2 }
  };
  map.flyTo({ ...(customCam || presets[mode]), duration: 1100 });
  if (mode === 'splat') {
    const btn = document.querySelector('.maplibregl-ctrl-top-right button');
    if (btn) btn.click();
  }
  updateDeck(300);
}

document.querySelectorAll('[data-view]').forEach(btn => {
  btn.addEventListener('click', () => {
    state.activePlaceId = null;
    setViewMode(btn.dataset.view);
    updatePlaceLens();
  });
});

function togglePopover(id, orbId) {
  const el = document.getElementById(id);
  const wasOpen = el.classList.contains('show');
  ['pop-data', 'pop-anno'].forEach(p => document.getElementById(p).classList.remove('show'));
  ['orb-data', 'orb-anno'].forEach(o => document.getElementById(o).classList.remove('active'));
  if (!wasOpen) {
    el.classList.add('show');
    document.getElementById(orbId).classList.add('active');
  }
}
document.getElementById('orb-data').addEventListener('click', () => togglePopover('pop-data', 'orb-data'));
document.getElementById('orb-anno').addEventListener('click', () => togglePopover('pop-anno', 'orb-anno'));
document.querySelectorAll('[data-close]').forEach(btn => {
  btn.addEventListener('click', () => {
    ['pop-data', 'pop-anno'].forEach(p => document.getElementById(p).classList.remove('show'));
    ['orb-data', 'orb-anno'].forEach(o => document.getElementById(o).classList.remove('active'));
  });
});

// =========================================================
// 9. ADD DATA (Local GeoJSON Preview + Optional .meta.json Sidecar)
// =========================================================
document.getElementById('file-geojson').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  const geojson = JSON.parse(await file.text());
  const id = `local-${Date.now()}`;
  const color = document.getElementById('d-color').value || '#2563eb';
  map.addSource(id, { type: 'geojson', data: geojson });
  map.addLayer({ id: `${id}-fill`, type: 'fill', source: id, paint: { 'fill-color': color, 'fill-opacity': 0.3 } });
  map.addLayer({ id: `${id}-line`, type: 'line', source: id, paint: { 'line-color': color, 'line-width': 2.5 } });
  map.addLayer({ id: `${id}-pt`, type: 'circle', source: id, paint: { 'circle-radius': 5, 'circle-color': color, 'circle-stroke-width': 1.5, 'circle-stroke-color': '#fff' } });
});

document.getElementById('btn-gen-meta').addEventListener('click', () => {
  const sidecar = {
    title: document.getElementById('d-title').value || 'Untitled Layer',
    source: document.getElementById('d-source').value || 'School Survey',
    as_of: new Date().toISOString().slice(0, 10),
    licence: 'CC-BY-4.0',
    liveness_tier: document.getElementById('d-tier').value,
    color: document.getElementById('d-color').value || '#2563eb'
  };
  const out = document.getElementById('meta-out');
  out.style.display = 'block';
  out.textContent = JSON.stringify(sidecar, null, 2);
  navigator.clipboard.writeText(out.textContent);
});

// =========================================================
// 10. SCENE ANNOTATIONS (Auto-load + Add + Delete + Export)
// =========================================================
let droppingPin = false;
const annotations = [];

function createAnnotationPin({ id, title, note, coords, as_of }) {
  const pinEl = document.createElement('div');
  pinEl.className = 'anno-pin';
  pinEl.textContent = title;

  const popupContent = document.createElement('div');
  popupContent.innerHTML = `<strong>${title}</strong><br/><span style="font-size:11px;">${note}</span><br/>`;
  const delBtn = document.createElement('button');
  delBtn.className = 'popup-del';
  delBtn.textContent = 'Delete Annotation';
  delBtn.addEventListener('click', () => deleteAnnotation(id));
  popupContent.appendChild(delBtn);

  const marker = new maplibregl.Marker({ element: pinEl })
    .setLngLat(coords)
    .setPopup(new maplibregl.Popup({ offset: 18 }).setDOMContent(popupContent))
    .addTo(map);

  annotations.push({ id, title, note, coords, as_of, marker });
  renderAnnotationList();
}

async function loadRepoAnnotations() {
  try {
    const res = await fetch('./data/annotations.json');
    if (!res.ok) return;
    const saved = await res.json();
    saved.forEach(item => createAnnotationPin({ ...item, id: item.id || `anno-${Math.random()}` }));
  } catch { /* none yet */ }
}

function deleteAnnotation(id) {
  const idx = annotations.findIndex(a => a.id === id);
  if (idx === -1) return;
  annotations[idx].marker.remove();
  annotations.splice(idx, 1);
  renderAnnotationList();
}

function renderAnnotationList() {
  const list = document.getElementById('anno-list');
  list.innerHTML = '';
  annotations.forEach(a => {
    const row = document.createElement('div');
    row.className = 'anno-row';
    row.innerHTML = `<span><strong>${a.title}</strong></span>`;
    const del = document.createElement('button');
    del.className = 'del-btn';
    del.textContent = 'Delete';
    del.addEventListener('click', () => deleteAnnotation(a.id));
    row.appendChild(del);
    list.appendChild(row);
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
    id: `anno-${Date.now()}`,
    title: document.getElementById('a-title').value.trim() || 'Scene Note',
    note: document.getElementById('a-note').value.trim() || 'No description',
    coords: [Number(e.lngLat.lng.toFixed(5)), Number(e.lngLat.lat.toFixed(5))],
    as_of: new Date().toISOString().slice(0, 10)
  });
  droppingPin = false;
  document.getElementById('btn-drop-pin').textContent = '📍 Activate Drop Pin Mode';
  map.getCanvas().style.cursor = '';
});

document.getElementById('btn-export-anno').addEventListener('click', () => {
  const clean = annotations.map(({ marker, ...rest }) => rest);
  navigator.clipboard.writeText(JSON.stringify(clean, null, 2));
  alert(`Copied ${clean.length} annotation(s)! Paste into site/public/data/annotations.json and push to save.`);
});