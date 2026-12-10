import fs from 'node:fs';
import path from 'node:path';

const siteDir = process.cwd();
const rootDataDir = path.resolve(siteDir, '..', 'data');
const publicDataDir = path.resolve(siteDir, 'public', 'data');

const NAMESPACES = {
  baseline:  { tier: 'snapshot',    color: '#2563eb' },
  scenarios: { tier: 'speculative', color: '#9333ea' },
  live:      { tier: 'live',        color: '#16a34a' },
  projects:  { tier: 'snapshot',    color: '#0d9488' }
};

const ensureDir = d => { if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true }); };

function isGeoFile(name) {
  const l = name.toLowerCase();
  if (l === 'layers.json' || l === 'annotations.json' || l === 'site-config.json' || l.endsWith('.meta.json')) return false;
  return l.endsWith('.geojson') || l.endsWith('.json');
}

function walkGeoFiles(dir, baseDir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walkGeoFiles(full, baseDir, out);
    else if (isGeoFile(e.name)) out.push({ full, rel: path.relative(baseDir, full).replace(/\\/g, '/') });
  }
  return out;
}

const toTitle = f => f.replace(/\.(geo)?json$/i, '').replace(/[_-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

ensureDir(publicDataDir);
const annoPath = path.join(publicDataDir, 'annotations.json');
if (!fs.existsSync(annoPath)) fs.writeFileSync(annoPath, '[]\n');

// 1. Sync root data/<namespace>/ into site/public/data/<namespace>/
for (const ns of Object.keys(NAMESPACES)) {
  const srcDir = path.join(rootDataDir, ns);
  const dstDir = path.join(publicDataDir, ns);
  if (!fs.existsSync(srcDir)) continue;
  for (const file of walkGeoFiles(srcDir, srcDir)) {
    const dst = path.join(dstDir, file.rel);
    ensureDir(path.dirname(dst));
    fs.copyFileSync(file.full, dst);
    const metaSrc = file.full.replace(/\.(geo)?json$/i, '.meta.json');
    if (fs.existsSync(metaSrc)) fs.copyFileSync(metaSrc, dst.replace(/\.(geo)?json$/i, '.meta.json'));
  }
}

// 2. Auto-build site/public/data/layers.json
const layers = [];
for (const [ns, defaults] of Object.entries(NAMESPACES)) {
  const nsDir = path.join(publicDataDir, ns);
  for (const file of walkGeoFiles(nsDir, nsDir)) {
    const baseName = path.basename(file.rel);
    const stat = fs.statSync(file.full);
    const dateMatch = baseName.match(/\d{4}-\d{2}-\d{2}/);
    const asOf = dateMatch ? dateMatch[0] : stat.mtime.toISOString().slice(0, 10);

    let meta = {};
    const metaPath = file.full.replace(/\.(geo)?json$/i, '.meta.json');
    if (fs.existsSync(metaPath)) {
      try { meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')); } catch { /* ignore */ }
    }

    const lowerRel = file.rel.toLowerCase();
    let studio = meta.studio || null;
    if (!studio && ns === 'scenarios') {
      if (lowerRel.includes('blueatlas')) studio = 'blueatlas';
      else if (lowerRel.includes('renaturalisation')) studio = 'renaturalisation';
      else if (lowerRel.includes('hydropulse')) studio = 'hydropulse';
    }

    layers.push({
      id: `${ns}-${file.rel}`.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      title: meta.title || toTitle(baseName),
      namespace: ns,
      studio,
      format: 'geojson',
      url: `./data/${ns}/${file.rel}`,
      color: meta.color || defaults.color,
      source: meta.source || `Atlas Repo (${ns})`,
      as_of: meta.as_of || asOf,
      licence: meta.licence || 'CC-BY-4.0',
      liveness_tier: meta.liveness_tier || defaults.tier
    });
  }
}

fs.writeFileSync(path.join(publicDataDir, 'layers.json'), JSON.stringify(layers, null, 2) + '\n');
console.log(`[Atlas Scanner] Indexed ${layers.length} layer(s) into site/public/data/layers.json`);