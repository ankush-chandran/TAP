import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { ScatterplotLayer } from '@deck.gl/layers';
import { TripsLayer } from '@deck.gl/geo-layers';
import { GaussianSplatControl } from 'maplibre-gl-splat';

// 1. Create the 3D Map centered on Mira Road Station (free, keyless OSM Liberty style)
const map = new maplibregl.Map({
  container: 'map',
  style: 'https://tiles.openfreemap.org/styles/liberty',
  center: [72.8562, 19.2813],
  zoom: 14.5,
  pitch: 55,
  bearing: -15,
  antialias: true
});

map.addControl(new maplibregl.NavigationControl(), 'bottom-right');

// 2. Add the 3D Gaussian Splat Control (top-right, collapsed by default to protect mobile devices)
const splatControl = new GaussianSplatControl({
  collapsed: true,
  title: 'Gaussian Splats (3DGS)'
});
map.addControl(splatControl, 'top-right');

// 3. Fetch REAL Live Weather + Air Quality from Open-Meteo (free, no API key)
async function loadLiveConditions() {
  const box = document.getElementById('live-box');
  try {
    const [wRes, aRes] = await Promise.all([
      fetch('https://api.open-meteo.com/v1/forecast?latitude=19.2813&longitude=72.8562&current=temperature_2m,relative_humidity_2m'),
      fetch('https://air-quality-api.open-meteo.com/v1/air-quality?latitude=19.2813&longitude=72.8562&current=pm2_5,european_aqi')
    ]);
    const w = await wRes.json();
    const a = await aRes.json();
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    box.innerHTML = `
      Temp: <strong>${w.current.temperature_2m}°C</strong> · Humidity: <strong>${w.current.relative_humidity_2m}%</strong><br/>
      PM2.5: <strong>${a.current.pm2_5} µg/m³</strong> · AQI: <strong>${a.current.european_aqi}</strong><br/>
      <span style="font-size:10px;color:#94a3b8;">Source: Open-Meteo (CC-BY-4.0) · As of ${time}</span>
    `;
  } catch {
    box.textContent = 'Could not reach Open-Meteo right now.';
  }
}
loadLiveConditions();

// 4. Dummy Dynamic Vectors (Mira Road corridors & junctions — clearly tagged SIMULATED)
const DUMMY_TRIPS = [
  { // Mira-Bhayandar Rd
    path: [[72.8562, 19.2813], [72.8610, 19.2835], [72.8685, 19.2870], [72.8750, 19.2910]],
    timestamps: [0, 35, 70, 100]
  },
  { // Western Express Highway segment
    path: [[72.8745, 19.2680], [72.8762, 19.2790], [72.8780, 19.2920], [72.8805, 19.3020]],
    timestamps: [0, 30, 65, 100]
  },
  { // Station Road -> Shanti Park
    path: [[72.8562, 19.2813], [72.8602, 19.2795], [72.8655, 19.2775], [72.8705, 19.2760]],
    timestamps: [10, 40, 75, 100]
  }
];

const NOISE_NODES = [
  { name: 'Mira Road Station West', pos: [72.8562, 19.2813], baseDb: 78 },
  { name: 'Silver Park Junction',   pos: [72.8680, 19.2865], baseDb: 72 },
  { name: 'Shanti Park Market',     pos: [72.8635, 19.2782], baseDb: 68 },
  { name: 'Kashimira WEH Junction', pos: [72.8765, 19.2795], baseDb: 82 }
];

const AQI_POCKETS = [
  { name: 'WEH Highway Corridor (Hot/Dusty)', pos: [72.8765, 19.2820], offset: +35 },
  { name: 'Station Approach',                 pos: [72.8580, 19.2815], offset: +20 },
  { name: 'Creek / Mangrove Edge (Cooler)',   pos: [72.8460, 19.2850], offset: -25 }
];

// 5. Speculative Scenario Geometry (Mira Road Pedestrian-First Corridor)
const PED_SCENARIO_GEOJSON = {
  type: 'FeatureCollection',
  features: [{
    type: 'Feature',
    properties: {
      title: 'Pedestrian-First Station Spine',
      tier: 'speculative',
      source: 'School Manifesto Sandbox (mira-road-ped-first)',
      as_of: '2026-12-10',
      licence: 'CC-BY-4.0'
    },
    geometry: {
      type: 'LineString',
      coordinates: [[72.8562, 19.2813], [72.8602, 19.2795], [72.8655, 19.2775], [72.8680, 19.2865]]
    }
  }]
};

map.on('load', () => {
  map.addSource('ped-scenario', { type: 'geojson', data: PED_SCENARIO_GEOJSON });
  map.addLayer({
    id: 'ped-scenario-line',
    type: 'line',
    source: 'ped-scenario',
    layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#a855f7', 'line-width': 10, 'line-opacity': 0.85 }
  });
});

// 6. Attach deck.gl overlay for animated vectors
const deckOverlay = new MapboxOverlay({ interleaved: false, layers: [] });
map.addControl(deckOverlay);

let animTick = 0;
let hour = 9;

// Rush hour multiplier (peaks at 9 AM and 7 PM)
function rushFactor(h) {
  const morning = Math.exp(-Math.pow((h - 9) / 2.5, 2));
  const evening = Math.exp(-Math.pow((h - 19) / 2.5, 2));
  return 0.35 + 0.65 * Math.max(morning, evening);
}

function renderDeckLayers() {
  animTick = (animTick + 0.45) % 100;
  const rush = rushFactor(hour);
  const pulse = 0.85 + 0.25 * Math.sin(animTick * 0.25);
  const layers = [];

  if (document.getElementById('chk-traffic').checked) {
    layers.push(new TripsLayer({
      id: 'sim-traffic',
      data: DUMMY_TRIPS,
      getPath: d => d.path,
      getTimestamps: d => d.timestamps,
      getColor: rush > 0.75 ? [239, 68, 68] : [250, 204, 21],
      widthMinPixels: 5,
      trailLength: 35,
      currentTime: animTick
    }));
  }

  if (document.getElementById('chk-noise').checked) {
    layers.push(new ScatterplotLayer({
      id: 'sim-noise',
      data: NOISE_NODES,
      getPosition: d => d.pos,
      getRadius: d => d.baseDb * 1.8 * rush * pulse,
      getFillColor: [249, 115, 22, 90],
      getLineColor: [249, 115, 22, 220],
      stroked: true,
      lineWidthMinPixels: 2,
      pickable: true
    }));
  }

  if (document.getElementById('chk-aqi').checked) {
    layers.push(new ScatterplotLayer({
      id: 'sim-aqi',
      data: AQI_POCKETS,
      getPosition: d => d.pos,
      getRadius: 320,
      getFillColor: d => d.offset > 0 ? [220, 38, 38, Math.round(70 * rush)] : [34, 197, 94, 80],
      pickable: true
    }));
  }

  deckOverlay.setProps({ layers });
  requestAnimationFrame(renderDeckLayers);
}
requestAnimationFrame(renderDeckLayers);

// 7. Wire up UI controls
const slider = document.getElementById('time-slider');
const clock = document.getElementById('clock');
slider.addEventListener('input', (e) => {
  hour = Number(e.target.value);
  clock.textContent = `${String(hour).padStart(2, '0')}:00`;
});

document.getElementById('chk-scenario').addEventListener('change', (e) => {
  const on = e.target.checked;
  if (map.getLayer('ped-scenario-line')) {
    map.setLayoutProperty('ped-scenario-line', 'visibility', on ? 'visible' : 'none');
  }
  document.getElementById('spec-banner').style.display = on ? 'block' : 'none';
});

document.getElementById('btn-fly-station').addEventListener('click', () => {
  map.flyTo({ center: [72.8562, 19.2813], zoom: 17, pitch: 65, bearing: 20 });
});