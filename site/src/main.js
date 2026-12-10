import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { IconLayer, PolygonLayer, LineLayer } from '@deck.gl/layers';
import { GaussianSplatControl } from 'maplibre-gl-splat';

// =========================================================
// 1. MAP + LIGHT ARCHITECTURAL SKETCH STYLE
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

// Studio placeholder GeoJSONs (swap these URLs for your real shapefiles exported as GeoJSON)
const STUDIO_DATA = {
  blueatlas: {
    label: 'BlueAtlas (Water & Creek Systems)',
    color: '#0284c7',
    geojson: {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [[[72.843, 19.280], [72.852, 19.281], [72.853, 19.291], [72.844, 19.290], [72.843, 19.280]]] }
      }]
    }
  },
  renaturalisation: {
    label: 'Renaturalisation (Green Spines & Canopy)',
    color: '#16a34a',
    geojson: {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: [[72.848, 19.286], [72.856, 19.281], [72.865, 19.278], [72.874, 19.282]] }
      }]
    }
  },
  hydropulse: {
    label: 'HydroPulse (Stormwater & Runoff Corridors)',
    color: '#0d9488',
    geojson: {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: [[72.876, 19.290], [72.868, 19.286], [72.858, 19.283], [72.847, 19.284]] }
      }]
    }
  }
};

map.on('style.load', () => {
  for (const layer of map.getStyle().layers || []) {
    const id = layer.id.toLowerCase();
    try {
      if (layer.type === 'background') map.setPaintProperty(layer.id, 'background-color', '#f6f5f0');
      else if (id.includes('water')) {
        if (layer.type === 'fill') map.setPaintProperty(layer.id, 'fill-color', '#e3ebf0');
        if (layer.type === 'line') map.setPaintProperty(layer.id, 'line-color', '#cbd8e0');
      } else if (id.includes('park') || id.includes('grass') || id.includes('wood') || id.includes('landcover') || id.includes('landuse')) {
        if (layer.type === 'fill') {
          map.setPaintProperty(layer.id, 'fill-color', '#eceee9');
          map.setPaintProperty(layer.id, 'fill-opacity', 0.65);
        }
      } else if (layer.type === 'line' && (id.includes('road') || id.includes('highway') || id.includes('street') || id.includes('path') || id.includes('rail'))) {
        const major = id.includes('motorway') || id.includes('trunk') || id.includes('primary');
        map.setPaintProperty(layer.id, 'line-color', major ? '#9c9b94' : '#cbc9c1');
      } else if (layer.type === 'fill-extrusion' && id.includes('building')) {
        map.setPaintProperty(layer.id, 'fill-extrusion-color', '#efeee9');
        map.setPaintProperty(layer.id, 'fill-extrusion-opacity', 0.9);
      } else if (layer.type === 'fill' && id.includes('building')) {
        map.setPaintProperty(layer.id, 'fill-color', '#e8e6df');
        map.setPaintProperty(layer.id, 'fill-outline-color', '#c6c4bc');
      } else if (layer.type === 'symbol') {
        map.setPaintProperty(layer.id, 'text-color', '#64748b');
        map.setPaintProperty(layer.id, 'text-halo-color', '#f6f5f0');
      }
    } catch { /* ignore */ }
  }

  // Register Studio layers (all hidden initially)
  Object.entries(STUDIO_DATA).forEach(([key, cfg]) => {
    map.addSource(`studio-${key}`, { type: 'geojson', data: cfg.geojson });
    map.addLayer({
      id: `studio-${key}-fill`,
      type: 'fill',
      source: `studio-${key}`,
      layout: { visibility: 'none' },
      paint: { 'fill-color': cfg.color, 'fill-opacity': 0.25 }
    });
    map.addLayer({
      id: `studio-${key}-line`,
      type: 'line',
      source: `studio-${key}`,
      layout: { visibility: 'none', 'line-cap': 'round' },
      paint: { 'line-color': cfg.color, 'line-width': 6, 'line-opacity': 0.85 }
    });
  });
});

// =========================================================
// 2. LIVE WEATHER & AQI (Open-Meteo)
// =========================================================
async function loadLive() {
  const el = document.getElementById('live-text');
  try {
    const [wRes, aRes] = await Promise.all([
      fetch('https://api.open-meteo.com/v1/forecast?latitude=19.2813&longitude=72.8562&current=temperature_2m'),
      fetch('https://air-quality-api.open-meteo.com/v1/air-quality?latitude=19.2813&longitude=72.8562&current=european_aqi')
    ]);
    const w = await wRes.json();
    const a = await aRes.json();
    const t = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    el.textContent = `LIVE · ${w.current.temperature_2m}°C · AQI ${a.current.european_aqi} · Open-Meteo (${t})`;
  } catch {
    el.textContent = 'LIVE · Open-Meteo offline';
  }
}
loadLive();

// =========================================================
// 3. SOFT SMOKY/MISTY PARTICLE TEXTURE (Generated in-browser)
// =========================================================
function createMistSprite() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0.0, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.35)');
  g.addColorStop(0.7, 'rgba(255,255,255,0.08)');
  g.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return c.toDataURL();
}
const MIST_ATLAS = createMistSprite();
const MIST_MAPPING = { mist: { x: 0, y: 0, width: 64, height: 64, mask: true } };

// =========================================================
// 4. VECTOR SNAPSHOT DATASETS (Sound, Congestion, UHI, Traffic)
// =========================================================
const VECTOR_CONFIGS = {
  sound: {
    color: [234, 88, 12],
    hotspots: [[72.8562, 19.2813], [72.8635, 19.2782], [72.8680, 19.2865]],
    curve: h => 0.25 + 0.75 * Math.exp(-Math.pow((h - 18) / 5.5, 2))
  },
  congestion: {
    color: [220, 38, 38],
    hotspots: [[72.8765, 19.2805], [72.8575, 19.2816], [72.8755, 19.2915]],
    curve: h => 0.15 + 0.85 * Math.max(Math.exp(-Math.pow((h - 9) / 2.2, 2)), Math.exp(-Math.pow((h - 19) / 2.4, 2)))
  },
  uhi: {
    color: [217, 119, 6],
    hotspots: [[72.8720, 19.2840], [72.8620, 19.2830], [72.8690, 19.2770]],
    curve: h => 0.12 + 0.88 * Math.exp(-Math.pow((h - 14.5) / 3.4, 2))
  },
  traffic: {
    color: [37, 99, 235],
    hotspots: [[72.8758, 19.2750], [72.8660, 19.2855], [72.8565, 19.2815]],
    curve: h => 0.2 + 0.8 * Math.max(Math.exp(-Math.pow((h - 8.5) / 2.5, 2)), Math.exp(-Math.pow((h - 18.5) / 2.8, 2)))
  }
};

// Generate 450 tiny deterministic snapshot particles per vector
const VECTOR_PARTICLES = {};
Object.entries(VECTOR_CONFIGS).forEach(([key, cfg], vIdx) => {
  VECTOR_PARTICLES[key] = Array.from({ length: 450 }, (_, i) => {
    const s1 = Math.sin((i + vIdx * 500) * 12.9898) * 43758.5453;
    const s2 = Math.sin((i + vIdx * 500) * 78.233) * 43758.5453;
    const rx = s1 - Math.floor(s1);
    const ry = s2 - Math.floor(s2);
    const spot = cfg.hotspots[i % cfg.hotspots.length];
    // Dispersed home position across Mira Road + tight cluster position near hotspot
    const homeLon = 72.844 + rx * 0.039;
    const homeLat = 19.268 + ry * 0.032;
    const angle = rx * Math.PI * 2;
    const spread = 0.001 + ry * 0.0055;
    const peakLon = spot[0] + Math.cos(angle) * spread;
    const peakLat = spot[1] + Math.sin(angle) * spread;
    return { homeLon, homeLat, peakLon, peakLat, weight: 0.6 + rx * 0.6 };
  });
});

// =========================================================
// 5. PLACES (Volumetric Focus Areas) & EXPLODED SPLIT AXO BUILDING
// =========================================================
const PLACES = [
  {
    id: 'place-station',
    name: 'Mira Road Station Spine',
    viewType: 'split',
    viewLabel: 'Exploded Split Axonometric',
    desc: 'Station interchange building — click to explode floors.',
    color: [244, 63, 94],
    baseHeight: 85,
    camera: { center: [72.8568, 19.2813], zoom: 17.2, pitch: 58, bearing: -40 },
    polygon: [[72.8554, 19.2804], [72.8582, 19.2804], [72.8582, 19.2822], [72.8554, 19.2822]]
  },
  {
    id: 'place-weh',
    name: 'Kashimira Highway Node',
    viewType: 'ortho',
    viewLabel: 'Ortho Top View',
    desc: 'Arterial congestion, UHI & noise hotspot.',
    color: [245, 158, 11],
    baseHeight: 75,
    camera: { center: [72.8765, 19.2805], zoom: 15.8, pitch: 0, bearing: 0 },
    polygon: [[72.8746, 19.2792], [72.8784, 19.2792], [72.8784, 19.2818], [72.8746, 19.2818]]
  },
  {
    id: 'place-splat',
    name: 'Shanti Park 3D Scan Zone',
    viewType: 'splat',
    viewLabel: 'Gaussian Splat Viewer',
    desc: 'Photogrammetry & 3DGS capture zone.',
    color: [139, 92, 246],
    baseHeight: 95,
    camera: { center: [72.8645, 19.2782], zoom: 17.2, pitch: 66, bearing: 25 },
    polygon: [[72.8632, 19.2772], [72.8658, 19.2772], [72.8658, 19.2792], [72.8632, 19.2792]]
  },
  {
    id: 'place-creek',
    name: 'Creek & Mangrove Edge',
    viewType: 'axo',
    viewLabel: 'Axonometric View',
    desc: 'Ecological cooling corridor & BlueAtlas pilot.',
    color: [20, 184, 166],
    baseHeight: 65,
    camera: { center: [72.8485, 19.2865], zoom: 15.6, pitch: 58, bearing: -35 },
    polygon: [[72.8462, 19.2848], [72.8508, 19.2848], [72.8508, 19.2882], [72.8462, 19.2882]]
  }
];

// Architectural Split Axonometric: 6-floor exploded building model at Station Spine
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
// 6. STATE & DECK.GL STATIC-SNAPSHOT RENDERER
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
  showPlaces: true,
  activeStudios: new Set(),
  hoveredPlaceId: null
};

// Re-renders deck.gl ONLY when state changes (no idle jittering!)
function updateDeck(smoothMs = 450) {
  const layers = [];

  // A. Smoky/Misty Vector Snapshot Particles
  if (state.showVectors) {
    state.activeVectors.forEach(vecKey => {
      const cfg = VECTOR_CONFIGS[vecKey];
      const intensity = cfg.curve(state.hour); // 0..1 at selected time
      layers.push(new IconLayer({
        id: `vec-mist-${vecKey}`,
        data: VECTOR_PARTICLES[vecKey],
        iconAtlas: MIST_ATLAS,
        iconMapping: MIST_MAPPING,
        getIcon: () => 'mist',
        sizeUnits: 'pixels',
        getPosition: d => [
          d.homeLon + (d.peakLon - d.homeLon) * intensity,
          d.homeLat + (d.peakLat - d.homeLat) * intensity
        ],
        getSize: d => (8 + 14 * intensity) * d.weight,
        getColor: d => [...cfg.color, Math.round((16 + 72 * intensity) * d.weight)],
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

  // B. Volumetric Places (hover animates height & opacity)
  if (state.showPlaces && state.viewMode !== 'split') {
    layers.push(new PolygonLayer({
      id: 'places-layer',
      data: PLACES,
      extruded: true,
      wireframe: true,
      pickable: true,
      getPolygon: d => d.polygon,
      getElevation: d => d.id === state.hoveredPlaceId ? d.baseHeight * 1.9 : d.baseHeight,
      getFillColor: d => [...d.color, d.id === state.hoveredPlaceId ? 210 : 120],
      getLineColor: d => [...d.color, 255],
      lineWidthMinPixels: 2,
      transitions: { getElevation: 280, getFillColor: 220 },
      onHover: info => {
        const tip = document.getElementById('hover-tip');
        const nextId = info.object ? info.object.id : null;
        if (nextId !== state.hoveredPlaceId) {
          state.hoveredPlaceId = nextId;
          updateDeck(0);
        }
        if (info.object) {
          map.getCanvas().style.cursor = 'pointer';
          tip.style.display = 'block';
          tip.style.left = `${info.x + 14}px`;
          tip.style.top = `${info.y + 14}px`;
          tip.innerHTML = `<strong>${info.object.name}</strong><br/>${info.object.desc}<br/><span style="color:#93c5fd;">Click → ${info.object.viewLabel}</span>`;
        } else {
          map.getCanvas().style.cursor = '';
          tip.style.display = 'none';
        }
      },
      onClick: info => {
        if (info.object) setViewMode(info.object.viewType, info.object.camera);
      },
      updateTriggers: {
        getElevation: [state.hoveredPlaceId],
        getFillColor: [state.hoveredPlaceId]
      }
    }));
  }

  // C. Architectural Exploded-Floor Split Axonometric Building
  if (state.viewMode === 'split') {
    const floorData = SPLIT_FLOORS.map((f, idx) => ({
      ...f,
      z: idx * 24, // vertical separation between floating floor plates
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
      getElevation: 3.2, // crisp architectural floor slab thickness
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

// Initial render
updateDeck(0);

// =========================================================
// 7. TIME SLIDER, "NOW" & TIMELAPSE (Selected Time -> NOW)
// =========================================================
const slider = document.getElementById('time-slider');
const clockEl = document.getElementById('clock-readout');
const nowBtn = document.getElementById('btn-now');
const playBtn = document.getElementById('btn-play');

function syncClockUI() {
  slider.value = state.hour;
  clockEl.textContent = formatHour(state.hour);
  const isNearNow = Math.abs(state.hour - getNowHour()) < 0.2;
  nowBtn.classList.toggle('is-now', isNearNow);
}

slider.addEventListener('input', e => {
  state.playing = false;
  playBtn.classList.remove('playing');
  playBtn.textContent = '▶';
  state.hour = Number(e.target.value);
  syncClockUI();
  updateDeck(380); // smooth morph to snapshot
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
  state.hour += dt * 1.8; // smooth timelapse speed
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
    // If already at or past NOW, start timelapse from 00:00 up to NOW
    if (state.hour >= getNowHour() - 0.15) state.hour = 0;
    lastFrame = 0;
    requestAnimationFrame(timelapseStep);
  }
});

document.getElementById('time-toggle-btn').addEventListener('click', () => {
  const rail = document.getElementById('time-rail');
  rail.classList.toggle('hidden');
  rail.classList.toggle('open');
});

// =========================================================
// 8. BOTTOM CIRCULAR CONTROLS (Vector, Place, Studio, View)
// =========================================================
// Vector sub-circles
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

// Place orb
document.getElementById('orb-place').addEventListener('click', e => {
  state.showPlaces = !state.showPlaces;
  e.currentTarget.classList.toggle('active', state.showPlaces);
  updateDeck(250);
});

// Studio sub-circles (BlueAtlas, Renaturalisation, HydroPulse)
const studioClassMap = { blueatlas: 'on-blue', renaturalisation: 'on-renat', hydropulse: 'on-hydro' };
function updateStudioBanner() {
  const banner = document.getElementById('spec-banner');
  if (state.activeStudios.size === 0) {
    banner.style.display = 'none';
    document.getElementById('orb-studio').classList.remove('active');
  } else {
    const names = [...state.activeStudios].map(k => STUDIO_DATA[k].label.split(' ')[0]).join(' · ');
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
    if (map.getLayer(`studio-${s}-fill`)) {
      map.setLayoutProperty(`studio-${s}-fill`, 'visibility', on ? 'visible' : 'none');
      map.setLayoutProperty(`studio-${s}-line`, 'visibility', on ? 'visible' : 'none');
    }
    updateStudioBanner();
  });
});

// Minimalist View Circles (No sliders)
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
  btn.addEventListener('click', () => setViewMode(btn.dataset.view));
});

// Popovers (Annotate & Add Data)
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
// 9. ADD DATA (Local GeoJSON Preview + Provenance JSON)
// =========================================================
document.getElementById('file-geojson').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  const geojson = JSON.parse(await file.text());
  const id = `local-${Date.now()}`;
  map.addSource(id, { type: 'geojson', data: geojson });
  map.addLayer({ id: `${id}-fill`, type: 'fill', source: id, paint: { 'fill-color': '#2563eb', 'fill-opacity': 0.3 } });
  map.addLayer({ id: `${id}-line`, type: 'line', source: id, paint: { 'line-color': '#1d4ed8', 'line-width': 2.5 } });
  map.addLayer({ id: `${id}-pt`, type: 'circle', source: id, paint: { 'circle-radius': 5, 'circle-color': '#e11d48', 'circle-stroke-width': 1.5, 'circle-stroke-color': '#fff' } });
});

document.getElementById('btn-gen-meta').addEventListener('click', () => {
  const [namespace, liveness_tier] = document.getElementById('d-tier').value.split('|');
  const entry = {
    id: (document.getElementById('d-title').value || 'new-layer').toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    title: document.getElementById('d-title').value || 'Untitled Layer',
    namespace,
    format: document.getElementById('d-format').value,
    url: document.getElementById('d-url').value || './data/baseline/layer.geojson',
    source: document.getElementById('d-source').value || 'School Survey',
    as_of: new Date().toISOString().slice(0, 10),
    licence: 'CC-BY-4.0',
    liveness_tier
  };
  const out = document.getElementById('meta-out');
  out.style.display = 'block';
  out.textContent = JSON.stringify(entry, null, 2);
  navigator.clipboard.writeText(out.textContent);
});

// =========================================================
// 10. SCENE ANNOTATIONS (Add + Delete from Map OR Panel)
// =========================================================
let droppingPin = false;
const annotations = []; // { id, title, note, coords, as_of, marker }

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
  const id = `anno-${Date.now()}`;
  const title = document.getElementById('a-title').value.trim() || 'Scene Note';
  const note = document.getElementById('a-note').value.trim() || 'No description';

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
    .setLngLat(e.lngLat)
    .setPopup(new maplibregl.Popup({ offset: 18 }).setDOMContent(popupContent))
    .addTo(map);

  annotations.push({
    id, title, note, marker,
    coords: [Number(e.lngLat.lng.toFixed(5)), Number(e.lngLat.lat.toFixed(5))],
    as_of: new Date().toISOString().slice(0, 10)
  });
  renderAnnotationList();

  droppingPin = false;
  document.getElementById('btn-drop-pin').textContent = '📍 Activate Drop Pin Mode';
  map.getCanvas().style.cursor = '';
});

document.getElementById('btn-export-anno').addEventListener('click', () => {
  const clean = annotations.map(({ marker, ...rest }) => rest);
  navigator.clipboard.writeText(JSON.stringify(clean, null, 2));
  alert(`Copied ${clean.length} annotation(s) as JSON!`);
});