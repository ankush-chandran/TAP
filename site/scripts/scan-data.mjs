import fs from 'node:fs';
import path from 'node:path';

const siteDir = process.cwd();
const rootDataDir = path.resolve(siteDir, '..', 'data');
const publicDataDir = path.resolve(siteDir, 'public', 'data');

const NAMESPACES = {
  baseline:    { tier: 'snapshot',    color: '#2563eb' },
  places:      { tier: 'snapshot',    color: '#f43f5e' },
  networks:    { tier: 'snapshot',    color: '#6366f1' },
  scenarios:   { tier: 'speculative', color: '#0d9488' },
  school:      { tier: 'speculative', color: '#b72323ff' },
  thesis:      { tier: 'speculative', color: '#ec4899' },
  fnftp:       { tier: 'snapshot',    color: '#f87171' },
  pointclouds: { tier: 'snapshot',    color: '#7c3aed' },
  live:        { tier: 'live',        color: '#16a34a' },
  projects:    { tier: 'snapshot',    color: '#0284c7' }
};

const POINTCLOUD_EXTS = ['.ply', '.las', '.laz'];
const GEOJSON_EXTS = ['.geojson', '.json'];

const ensureDir = d => { if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true }); };

function isIgnoredSpecialFile(lowerName) {
  return (
    lowerName === 'layers.json' ||
    lowerName === 'annotations.json' ||
    lowerName === 'site-config.json' ||
    lowerName.endsWith('.meta.json') ||
    lowerName.endsWith('.rsinfo')
  );
}

function getAssetKind(filename) {
  const lower = filename.toLowerCase();
  if (isIgnoredSpecialFile(lower)) return null;
  if (GEOJSON_EXTS.some(ext => lower.endsWith(ext))) return 'geojson';
  if (POINTCLOUD_EXTS.some(ext => lower.endsWith(ext))) return 'pointcloud';
  return null;
}

function walkFiles(dir, baseDir, predicate, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(full, baseDir, predicate, out);
    else if (predicate(e.name, full)) {
      out.push({ full, rel: path.relative(baseDir, full).replace(/\\/g, '/') });
    }
  }
  return out;
}

const toTitle = f =>
  f
    .replace(/\.(geo)?json$/i, '')
    .replace(/\.(ply|las|laz)$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());

function stripScanExtensions(name) {
  return name
    .replace(/\.(geo)?json$/i, '')
    .replace(/\.(ply|las|laz)$/i, '')
    .replace(/\.rsinfo$/i, '');
}

// Parse RealityScan .rsinfo XML for CRS and <transformToModel> translation origin
function parseRsInfo(rsinfoPath) {
  if (!fs.existsSync(rsinfoPath)) return null;
  const xml = fs.readFileSync(rsinfoPath, 'utf8');

  const nameMatch = xml.match(/globalCoordinateSystemName="([^"]*)"/i);
  const projMatch = xml.match(/<globalCoordinateSystem>([\s\S]*?)<\/globalCoordinateSystem>/i);
  const xformMatch = xml.match(/<transformToModel>([\s\S]*?)<\/transformToModel>/i);

  const crsText = `${nameMatch?.[1] || ''} ${projMatch?.[1] || ''}`.trim();
  const zoneMatch = crsText.match(/\+zone=(\d+)/i) || crsText.match(/326(\d{2})/i);
  const zone = zoneMatch ? Number(zoneMatch[1]) : 43;
  const isSouth = /\+south/i.test(crsText) || /327\d{2}/i.test(crsText);

  let shift = null;
  let matrix = null;
  if (xformMatch) {
    const nums = xformMatch[1].trim().split(/\s+/).map(Number).filter(n => !Number.isNaN(n));
    if (nums.length === 16) {
      matrix = nums;
      shift = [nums[3], nums[7], nums[11]];
    }
  }

  return {
    crs: crsText || `EPSG:${isSouth ? 32700 + zone : 32600 + zone}`,
    zone,
    isSouth,
    shift,
    matrix
  };
}

// Convert UTM (EPSG:32643 by default) [easting, northing] -> WGS84 [longitude, latitude]
function utmToLonLat(easting, northing, zone = 43, isSouth = false) {
  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const k0 = 0.9996;
  const e2 = 2 * f - f * f;
  const ep2 = e2 / (1 - e2);
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));

  const x = easting - 500000.0;
  const y = isSouth ? northing - 10000000.0 : northing;

  const m = y / k0;
  const mu = m / (a * (1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 ** 3) / 256));

  const phi1 =
    mu +
    (3 * e1 / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) +
    ((21 * e1 * e1) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu) +
    ((151 * e1 ** 3) / 96) * Math.sin(6 * mu) +
    ((1097 * e1 ** 4) / 512) * Math.sin(8 * mu);

  const sinPhi1 = Math.sin(phi1);
  const cosPhi1 = Math.cos(phi1);
  const tanPhi1 = Math.tan(phi1);

  const n1 = a / Math.sqrt(1 - e2 * sinPhi1 * sinPhi1);
  const t1 = tanPhi1 * tanPhi1;
  const c1 = ep2 * cosPhi1 * cosPhi1;
  const r1 = (a * (1 - e2)) / Math.pow(1 - e2 * sinPhi1 * sinPhi1, 1.5);
  const d = x / (n1 * k0);

  const latRad =
    phi1 -
    ((n1 * tanPhi1) / r1) *
      (d * d / 2 -
        ((5 + 3 * t1 + 10 * c1 - 4 * c1 * c1 - 9 * ep2) * d ** 4) / 24 +
        ((61 + 90 * t1 + 298 * c1 + 45 * t1 * t1 - 252 * ep2 - 3 * c1 * c1) * d ** 6) / 720);

  const lonRad =
    ((zone - 1) * 6 - 180 + 3) * (Math.PI / 180) +
    (d -
      ((1 + 2 * t1 + c1) * d ** 3) / 6 +
      ((5 - 2 * c1 + 28 * t1 - 3 * c1 * c1 + 8 * ep2 + 24 * t1 * t1) * d ** 5) / 120) /
      cosPhi1;

  return [
    Number((lonRad * (180 / Math.PI)).toFixed(7)),
    Number((latRad * (180 / Math.PI)).toFixed(7))
  ];
}

// Find matching .rsinfo even if a point cloud was renamed/subsampled (e.g. foo_sub.ply -> foo.las.rsInfo)
function findMatchingRsInfo(srcFileFull, rsinfoFilesInNs) {
  const fileDir = path.dirname(srcFileFull);
  const stem = stripScanExtensions(path.basename(srcFileFull)).toLowerCase();

  // 1. Exact stem match in same folder
  for (const r of rsinfoFilesInNs) {
    if (path.dirname(r.full) === fileDir && stripScanExtensions(path.basename(r.full)).toLowerCase() === stem) {
      return r.full;
    }
  }

  // 2. Prefix/substring stem match in same folder (e.g. TiwariCampus_Model_4_sub vs TiwariCampus_Model_4.las)
  for (const r of rsinfoFilesInNs) {
    const rStem = stripScanExtensions(path.basename(r.full)).toLowerCase();
    if (path.dirname(r.full) === fileDir && (stem.startsWith(rStem) || rStem.startsWith(stem))) {
      return r.full;
    }
  }

  // 3. Fallback if there is only one .rsinfo in that same subfolder
  const inSameSubdir = rsinfoFilesInNs.filter(r => path.dirname(r.full) === fileDir);
  if (inSameSubdir.length === 1) return inSameSubdir[0].full;

  return null;
}

ensureDir(publicDataDir);
const annoPath = path.join(publicDataDir, 'annotations.json');
if (!fs.existsSync(annoPath)) fs.writeFileSync(annoPath, '[]\n');

const rsinfoByNs = {};

// 1. Sync root data/<namespace>/ into site/public/data/<namespace>/
for (const ns of Object.keys(NAMESPACES)) {
  const srcDir = path.join(rootDataDir, ns);
  const dstDir = path.join(publicDataDir, ns);
  if (!fs.existsSync(srcDir)) continue;

  if (fs.existsSync(dstDir)) fs.rmSync(dstDir, { recursive: true, force: true });
  ensureDir(dstDir);

  const rsFiles = walkFiles(srcDir, srcDir, name => name.toLowerCase().endsWith('.rsinfo'));
  rsinfoByNs[ns] = rsFiles;

  for (const r of rsFiles) {
    const dstRs = path.join(dstDir, r.rel);
    ensureDir(path.dirname(dstRs));
    fs.copyFileSync(r.full, dstRs);
  }

  const assets = walkFiles(srcDir, srcDir, name => getAssetKind(name) !== null);
  for (const file of assets) {
    const dst = path.join(dstDir, file.rel);
    ensureDir(path.dirname(dst));
    fs.copyFileSync(file.full, dst);

    const metaSrc = file.full.replace(/\.(geo)?json$|\.(ply|las|laz)$/i, '.meta.json');
    if (fs.existsSync(metaSrc)) {
      fs.copyFileSync(metaSrc, dst.replace(/\.(geo)?json$|\.(ply|las|laz)$/i, '.meta.json'));
    }
  }
}

// 2. Build site/public/data/layers.json with automatic CRS/georeferencing
const layers = [];
for (const [ns, defaults] of Object.entries(NAMESPACES)) {
  const nsDir = path.join(publicDataDir, ns);
  const srcNsDir = path.join(rootDataDir, ns);
  const assets = walkFiles(nsDir, nsDir, name => getAssetKind(name) !== null);

  for (const file of assets) {
    const kind = getAssetKind(file.rel);
    const baseName = path.basename(file.rel);
    const stat = fs.statSync(file.full);
    const dateMatch = baseName.match(/\d{4}-\d{2}-\d{2}/);
    const asOf = dateMatch ? dateMatch[0] : stat.mtime.toISOString().slice(0, 10);

    let meta = {};
    const metaPath = file.full.replace(/\.(geo)?json$|\.(ply|las|laz)$/i, '.meta.json');
    if (fs.existsSync(metaPath)) {
      try { meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')); } catch { /* ignore */ }
    }

    let anchor = meta.anchor || null;
    let parsedRsInfo = null;

    if (kind === 'pointcloud') {
      const srcFull = path.join(srcNsDir, file.rel);
      const matchedRs = findMatchingRsInfo(srcFull, rsinfoByNs[ns] || []);
      if (matchedRs) {
        parsedRsInfo = parseRsInfo(matchedRs);
      }

      const shift = Array.isArray(meta.shift) && meta.shift.length >= 2
        ? meta.shift.map(Number)
        : parsedRsInfo?.shift;

      if (shift && !Number.isNaN(shift[0]) && !Number.isNaN(shift[1])) {
        const zone = meta.utmZone || parsedRsInfo?.zone || 43;
        const isSouth = Boolean(meta.utmSouth ?? parsedRsInfo?.isSouth);
        const [lon, lat] = utmToLonLat(shift[0], shift[1], zone, isSouth);
        const alt = typeof shift[2] === 'number' && !Number.isNaN(shift[2]) ? Number(shift[2].toFixed(3)) : 0;
        anchor = { longitude: lon, latitude: lat, altitude: alt };
      }
    }

    layers.push({
      id: `${ns}-${file.rel}`.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      title: meta.title || toTitle(baseName),
      namespace: ns,
      format: kind,
      url: meta.externalUrl || `./data/${ns}/${file.rel}`,
      color: meta.color || defaults.color,
      source: meta.source || `Atlas Repo (${ns})`,
      as_of: meta.as_of || asOf,
      licence: meta.licence || 'CC-BY-4.0',
      liveness_tier: meta.liveness_tier || defaults.tier,
      ...(anchor ? { anchor } : {}),
      ...(parsedRsInfo ? {
        crs: parsedRsInfo.crs,
        utmShift: parsedRsInfo.shift
      } : {})
    });
  }
}

fs.writeFileSync(path.join(publicDataDir, 'layers.json'), JSON.stringify(layers, null, 2) + '\n');
console.log(`[Atlas Scanner] Indexed ${layers.length} layer(s) into site/public/data/layers.json`);