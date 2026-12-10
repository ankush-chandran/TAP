import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { ScatterplotLayer, PolygonLayer } from '@deck.gl/layers';
import { GaussianSplatControl } from 'maplibre-gl-splat';

// =========================================================
// 1. MAP INITIALIZATION + LIGHT ARCHITECTURAL SKETCH STYLE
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

// Convert the OSM style into a clean, light, architectural-sketch aesthetic
map.on('style.load', () => {
  const layers = map.getStyle().layers || [];
  for (const layer of layers) {
    const id = layer.id.toLowerCase();
    try {
      if (layer.type === 'background') {
        map.setPaintProperty(layer.id, 'background-color', '#f6f5f0');
      } else if (id.includes('water')) {
        if (layer.type === 'fill') map.setPaintProperty(layer.id, 'fill-color', '#e3ebf0');
        if (layer.type === 'line') map.setPaintProperty(layer.id, 'line-color', '#cbd8e0');
      } else if (id.includes('park') || id.includes('grass') || id.includes('wood') || id.includes('landcover') || id.includes('landuse')) {
        if (layer.type === 'fill') {
          map.setPaintProperty(layer.id, 'fill-color', '#eceee9');
          map.setPaintProperty(layer.id, 'fill-opacity', 0.65);
        }
      } else if (layer.type === 'line' && (id.includes('road') || id.includes('highway') || id.includes('street') || id.includes('path') || id.includes('rail'))) {
        const isMajor = id.includes('motorway') || id.includes('trunk') || id.includes('primary');
        map.setPaintProperty(layer.id, 'line-color', isMajor ? '#9c9b94' : '#c9c7bf');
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
    } catch { /* ignore unsupported layer properties */ }
  }

  // Add Speculative Pedestrian Corridor layer (hidden until toggled)
  map.addSource('ped-scenario', {
    type: 'geojson',
    data: {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: { title: 'Pedestrian-First Spine', tier: 'speculative' },
        geometry: {
          type: 'LineString',
          coordinates: [[72.8562, 19.2813], [72.8602, 19.2795], [72.8655, 19.2775], [72.8680, 19.2865]]
        }
      }]
    }
  });
  map.addLayer({
    id: 'ped-scenario-line',
    type: 'line',
    source: 'ped-scenario',
    layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#9333ea', 'line-width': 9, 'line-opacity': 0.85 }
  });
});

// =========================================================
// 2. LIVE WEATHER & AQI (Open-Meteo, Free & Keyless)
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
// 3. COLORFUL VOLUMETRIC FOCUS ZONES (Hover-Animated + Click-to-View)
// =========================================================
const FOCUS_ZONES = [
  {
    id: 'zone-station',
    name: 'Mira Road Station Spine',
    viewType: 'axo',
    viewLabel: 'Axonometric View',
    desc: 'High-volume commuter interchange & severance audit.',
    tier: 'snapshot',
    color: [244, 63, 94], // Vibrant Coral
    baseHeight: 95,
    camera: { center: [72.8568, 19.2813], zoom: 16.2, pitch: 60, bearing: -35 },
    polygon: [[72.8548, 19.2800], [72.8588, 19.2800], [72.8588, 19.2828], [72.8548, 19.2828]]
  },
  {
    id: 'zone-weh',
    name: 'Kashimira Highway Node',
    viewType: 'ortho',
    viewLabel: 'Ortho Top View',
    desc: 'Arterial congestion, heat island & noise hotspot.',
    tier: 'simulated',
    color: [245, 158, 11], // Electric Amber
    baseHeight: 80,
    camera: { center: [72.8765, 19.2805], zoom: 15.8, pitch: 0, bearing: 0 },
    polygon: [[72.8742, 19.2788], [72.8788, 19.2788], [72.8788, 19.2822], [72.8742, 19.2822]]
  },
  {
    id: 'zone-splat',
    name: 'Shanti Park 3D Scan Zone',
    viewType: 'splat',
    viewLabel: 'Gaussian Splat / 3D Viewer',
    desc: 'Photogrammetry & 3DGS capture zone (click to open Splat viewer).',
    tier: 'snapshot',
    color: [139, 92, 246], // Vivid Violet
    baseHeight: 110,
    camera: { center: [72.8645, 19.2782], zoom: 17.2, pitch: 68, bearing: 25 },
    polygon: [[72.8628, 19.2768], [72.8662, 19.2768], [72.8662, 19.2796], [72.8628, 19.2796]]
  },
  {
    id: 'zone-creek',
    name: 'Creek & Mangrove Edge',
    viewType: 'split',
    viewLabel: 'Split Axonometric',
    desc: 'Ecological cooling corridor vs. speculative waterfront.',
    tier: 'speculative',
    color: [20, 184, 166], // Bright Teal
    baseHeight: 75,
    camera: { center: [72.8485, 19.2865], zoom: 15.6, pitch: 58, bearing: -45 },
    polygon: [[72.8458, 19.2845], [72.8512, 19.2845], [72.8512, 19.2888], [72.8458, 19.2888]]
  }
];

// =========================================================
// 4. TRANSLUCENT AMBIENT PARTICLES ACROSS MIRA ROAD
// =========================================================
// Deterministic seed so particles stay stable across reloads
const PARTICLES = Array.from({ length: 340 }, (_, i) => {
  const s1 = Math.sin(i * 12.9898) * 43758.5453;
  const s2 = Math.sin(i * 78.233) * 43758.5453;
  const rx = s1 - Math.floor(s1);
  const ry = s2 - Math.floor(s2);
  const lon = 72.842 + rx * 0.043;
  const lat = 19.266 + ry * 0.036;
  // Determine local character: east = highway heat/AQI, west = creek cool, center = urban pulse
  const zone = lon > 72.870 ? 'highway' : lon < 72.852 ? 'creek' : 'urban';
  return { id: i, lon, lat, zone, phase: (i % 60) * 0.1 };
});

// =========================================================
// 5. DECK.GL RENDER LOOP (Particles + Hover-Animated Volumes)
// =========================================================
const deckOverlay = new MapboxOverlay({ interleaved: false, layers: [] });
map.addControl(deckOverlay);

let state = {
  hour: 9,
  playing: false,
  showParticles: true,
  showZones: true,
  showScenario: false,
  hoveredZoneId: null,
  tick: 0
};

function setViewMode(mode, customCam) {
  document.getElementById('split-curtain').style.display = mode === 'split' ? 'block' : 'none';
  const presets = {
    ortho: { pitch: 0, bearing: 0, zoom: 14.5 },
    axo:   { pitch: 60, bearing: -35, zoom: 15.2 },
    split: { pitch: 58, bearing: -45, zoom: 15.2 },
    '3d':  { pitch: 72, bearing: 20, zoom: 16.5 },
    splat: { pitch: 68, bearing: 25, zoom: 17.2 }
  };
  const target = customCam || presets[mode] || presets.axo;
  map.flyTo({ ...target, duration: 1200 });
  if (mode === 'splat') {
    // Expand the Gaussian Splat panel if collapsed
    const btn = document.querySelector('.maplibregl-ctrl-top-right button');
    if (btn) btn.click();
  }
}

function renderDeck() {
  state.tick += 0.04;
  if (state.playing && Math.floor(state.tick * 10) % 18 === 0) {
    state.hour = (state.hour + 1) % 24;
    document.getElementById('time-slider').value = state.hour;
    document.getElementById('clock-readout').textContent = `${String(state.hour).padStart(2, '0')}:00`;
  }

  const h = state.hour;
  const rush = 0.3 + 0.7 * Math.max(Math.exp(-Math.pow((h - 9) / 2.6, 2)), Math.exp(-Math.pow((h - 19) / 2.6, 2)));
  const middayHeat = 0.25 + 0.75 * Math.exp(-Math.pow((h - 14) / 3.5, 2));
  const layers = [];

  // Layer A: Ambient Translucent Particles
  if (state.showParticles) {
    layers.push(new ScatterplotLayer({
      id: 'ambient-particles',
      data: PARTICLES,
      getPosition: d => [
        d.lon + Math.sin(state.tick + d.phase) * 0.00025,
        d.lat + Math.cos(state.tick * 0.8 + d.phase) * 0.00025
      ],
      getRadius: d => {
        const wave = 0.8 + 0.35 * Math.sin(state.tick * 1.5 + d.phase);
        if (d.zone === 'highway') return (55 + 90 * rush) * wave;
        if (d.zone === 'creek') return (45 + 65 * (1 - middayHeat * 0.5)) * wave;
        return (40 + 75 * middayHeat) * wave;
      },
      getFillColor: d => {
        if (d.zone === 'highway') return [239, 68, 68, Math.round(45 + 95 * rush)];
        if (d.zone === 'creek') return [20, 184, 166, Math.round(50 + 70 * (1 - rush * 0.3))];
        return [245, 158, 11, Math.round(35 + 85 * middayHeat)];
      },
      radiusMinPixels: 3,
      radiusMaxPixels: 28,
      updateTriggers: {
        getPosition: [state.tick],
        getRadius: [state.hour, state.tick],
        getFillColor: [state.hour]
      }
    }));
  }

  // Layer B: Colorful Volumetric Focus Zones (animated on hover)
  if (state.showZones) {
    layers.push(new PolygonLayer({
      id: 'focus-zones',
      data: FOCUS_ZONES,
      extruded: true,
      wireframe: true,
      pickable: true,
      getPolygon: d => d.polygon,
      getElevation: d => {
        const isHover = d.id === state.hoveredZoneId;
        const breathe = 1 + 0.08 * Math.sin(state.tick * 2);
        return isHover ? d.baseHeight * 1.85 : d.baseHeight * breathe;
      },
      getFillColor: d => {
        const isHover = d.id === state.hoveredZoneId;
        return [...d.color, isHover ? 215 : 135];
      },
      getLineColor: d => [...d.color, 255],
      lineWidthMinPixels: 2,
      transitions: {
        getElevation: 300,
        getFillColor: 250
      },
      onHover: info => {
        const tip = document.getElementById('hover-tip');
        if (info.object) {
          state.hoveredZoneId = info.object.id;
          map.getCanvas().style.cursor = 'pointer';
          tip.style.display = 'block';
          tip.style.left = `${info.x + 14}px`;
          tip.style.top = `${info.y + 14}px`;
          tip.innerHTML = `
            <strong>${info.object.name}</strong><br/>
            ${info.object.desc}<br/>
            <span style="color:#93c5fd;">Click → ${info.object.viewLabel}</span>
          `;
        } else {
          state.hoveredZoneId = null;
          map.getCanvas().style.cursor = '';
          tip.style.display = 'none';
        }
      },
      onClick: info => {
        if (info.object) setViewMode(info.object.viewType, info.object.camera);
      },
      updateTriggers: {
        getElevation: [state.hoveredZoneId, state.tick],
        getFillColor: [state.hoveredZoneId]
      }
    }));
  }

  deckOverlay.setProps({ layers });
  requestAnimationFrame(renderDeck);
}
requestAnimationFrame(renderDeck);

// =========================================================
// 6. BOTTOM CIRCULAR CONTROLS & POPOVERS
// =========================================================
const popovers = ['pop-director', 'pop-data', 'pop-anno'];
function togglePopover(id, orbId) {
  const el = document.getElementById(id);
  const wasOpen = el.classList.contains('show');
  popovers.forEach(p => document.getElementById(p).classList.remove('show'));
  ['orb-director', 'orb-data', 'orb-anno'].forEach(o => document.getElementById(o).classList.remove('active'));
  if (!wasOpen) {
    el.classList.add('show');
    document.getElementById(orbId).classList.add('active');
  }
}

document.querySelectorAll('[data-close]').forEach(btn => {
  btn.addEventListener('click', () => {
    popovers.forEach(p => document.getElementById(p).classList.remove('show'));
    ['orb-director', 'orb-data', 'orb-anno'].forEach(o => document.getElementById(o).classList.remove('active'));
  });
});

document.getElementById('orb-particles').addEventListener('click', (e) => {
  state.showParticles = !state.showParticles;
  e.currentTarget.classList.toggle('active', state.showParticles);
});

document.getElementById('orb-zones').addEventListener('click', (e) => {
  state.showZones = !state.showZones;
  e.currentTarget.classList.toggle('active', state.showZones);
});

document.getElementById('orb-scenario').addEventListener('click', (e) => {
  state.showScenario = !state.showScenario;
  e.currentTarget.classList.toggle('active-purple', state.showScenario);
  if (map.getLayer('ped-scenario-line')) {
    map.setLayoutProperty('ped-scenario-line', 'visibility', state.showScenario ? 'visible' : 'none');
  }
  document.getElementById('spec-banner').style.display = state.showScenario ? 'block' : 'none';
});

document.getElementById('orb-director').addEventListener('click', () => togglePopover('pop-director', 'orb-director'));
document.getElementById('orb-data').addEventListener('click', () => togglePopover('pop-data', 'orb-data'));
document.getElementById('orb-anno').addEventListener('click', () => togglePopover('pop-anno', 'orb-anno'));

// Right-Side Time Slider Controls
document.getElementById('time-slider').addEventListener('input', (e) => {
  state.hour = Number(e.target.value);
  document.getElementById('clock-readout').textContent = `${String(state.hour).padStart(2, '0')}:00`;
});
document.getElementById('btn-play').addEventListener('click', (e) => {
  state.playing = !state.playing;
  e.currentTarget.textContent = state.playing ? '❚❚' : '▶';
});
document.getElementById('time-toggle-btn').addEventListener('click', () => {
  const rail = document.getElementById('time-rail');
  rail.classList.toggle('hidden');
  rail.classList.toggle('open');
});

// =========================================================
// 7. SCENE DIRECTOR (View Types + Camera Sliders)
// =========================================================
document.querySelectorAll('[data-view]').forEach(btn => {
  btn.addEventListener('click', () => setViewMode(btn.dataset.view));
});

const rngPitch = document.getElementById('rng-pitch');
const rngBearing = document.getElementById('rng-bearing');
const rngZoom = document.getElementById('rng-zoom');

rngPitch.addEventListener('input', e => {
  map.setPitch(Number(e.target.value));
  document.getElementById('val-pitch').textContent = `${e.target.value}°`;
});
rngBearing.addEventListener('input', e => {
  map.setBearing(Number(e.target.value));
  document.getElementById('val-bearing').textContent = `${e.target.value}°`;
});
rngZoom.addEventListener('input', e => {
  map.setZoom(Number(e.target.value));
  document.getElementById('val-zoom').textContent = Number(e.target.value).toFixed(1);
});

document.getElementById('btn-copy-cam').addEventListener('click', () => {
  const c = map.getCenter();
  const preset = {
    center: [Number(c.lng.toFixed(5)), Number(c.lat.toFixed(5))],
    zoom: Number(map.getZoom().toFixed(2)),
    pitch: Math.round(map.getPitch()),
    bearing: Math.round(map.getBearing())
  };
  navigator.clipboard.writeText(JSON.stringify(preset, null, 2));
  alert('Camera preset copied! Paste it into FOCUS_ZONES in main.js.');
});

// =========================================================
// 8. ADD DATA (Instant Local GeoJSON Preview + Metadata JSON)
// =========================================================
document.getElementById('file-geojson').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const text = await file.text();
  const geojson = JSON.parse(text);
  const id = `local-${Date.now()}`;
  map.addSource(id, { type: 'geojson', data: geojson });
  map.addLayer({ id: `${id}-fill`, type: 'fill', source: id, paint: { 'fill-color': '#2563eb', 'fill-opacity': 0.35 } });
  map.addLayer({ id: `${id}-line`, type: 'line', source: id, paint: { 'line-color': '#1d4ed8', 'line-width': 2.5 } });
  map.addLayer({ id: `${id}-pt`, type: 'circle', source: id, paint: { 'circle-radius': 6, 'circle-color': '#e11d48', 'circle-stroke-width': 2, 'circle-stroke-color': '#fff' } });
  alert(`Previewing "${file.name}" on the map! Fill in the fields below to save its metadata entry.`);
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
// 9. SCENE ANNOTATIONS (Click-to-Pin + Export JSON)
// =========================================================
let droppingPin = false;
const annotations = [];

document.getElementById('btn-drop-pin').addEventListener('click', (e) => {
  droppingPin = !droppingPin;
  e.currentTarget.textContent = droppingPin ? 'Click anywhere on the map...' : '📍 Activate Drop Pin Mode';
  map.getCanvas().style.cursor = droppingPin ? 'crosshair' : '';
});

map.on('click', (e) => {
  if (!droppingPin) return;
  const title = document.getElementById('a-title').value.trim() || 'Scene Note';
  const note = document.getElementById('a-note').value.trim() || 'No description';
  const el = document.createElement('div');
  el.className = 'anno-pin';
  el.textContent = title;

  new maplibregl.Marker({ element: el })
    .setLngLat(e.lngLat)
    .setPopup(new maplibregl.Popup({ offset: 18 }).setHTML(`<strong>${title}</strong><br/>${note}`))
    .addTo(map);

  annotations.push({
    title, note,
    coords: [Number(e.lngLat.lng.toFixed(5)), Number(e.lngLat.lat.toFixed(5))],
    as_of: new Date().toISOString().slice(0, 10)
  });

  droppingPin = false;
  document.getElementById('btn-drop-pin').textContent = '📍 Activate Drop Pin Mode';
  map.getCanvas().style.cursor = '';
});

document.getElementById('btn-export-anno').addEventListener('click', () => {
  navigator.clipboard.writeText(JSON.stringify(annotations, null, 2));
  alert(`Copied ${annotations.length} annotation(s) as JSON!`);
});