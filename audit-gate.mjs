// Token-radar gate audit: the 7 rows the sealed scorer checks (kit60 RULES.txt).
// Usage: node audit-gate.mjs <out-dir> <snapshot-path>
import fs from 'fs';
import path from 'path';
import { buildDossier } from './vendor/makefun-board.ts';

const outDir = process.argv[2];
const snapPath = process.argv[3];
const snap = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
const rows = [];
const fail = (row, msg) => { rows.push([row, false, msg]); };
const pass = (row, msg) => { rows.push([row, true, msg]); };

// 1. dashboard_files
{
  const dir = path.join(outDir, 'dashboard');
  const files = fs.readdirSync(dir);
  const html = files.filter(f => f.endsWith('.html'));
  const css = files.filter(f => f.endsWith('.css'));
  const js = files.filter(f => f.endsWith('.js'));
  const size = files.reduce((s, f) => s + fs.statSync(path.join(dir, f)).size, 0);
  let bad = null;
  for (const f of files) {
    const t = fs.readFileSync(path.join(dir, f), 'utf8');
    if (/https?:\/\//.test(t)) { bad = f + ' contains an http(s):// URL'; break; }
  }
  if (html.length < 1 || css.length < 1 || js.length < 1) fail('dashboard_files', 'missing html/css/js');
  else if (files.length > 400) fail('dashboard_files', files.length + ' files');
  else if (size > 4 * 1024 * 1024) fail('dashboard_files', 'over 4 MiB');
  else if (bad) fail('dashboard_files', bad);
  else pass('dashboard_files', files.length + ' files, ' + size + ' B, no http(s)://');
}

// 2. board_file
const board = JSON.parse(fs.readFileSync(path.join(outDir, 'board.json'), 'utf8'));
const snapSlugs = new Set(snap.protocols.map(p => p.slug));
{
  const rs = board.rows;
  let msg = null;
  if (!Array.isArray(rs) || rs.length < 100 || rs.length > 4000) msg = 'rows ' + (rs ? rs.length : 'n/a');
  else for (const r of rs) {
    if (!snapSlugs.has(r.slug)) { msg = 'slug not in snapshot: ' + r.slug; break; }
    if (!r.name) { msg = 'empty name: ' + r.slug; break; }
    if (!Number.isSafeInteger(r.rank) || r.rank <= 0) { msg = 'bad rank: ' + r.slug; break; }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 1e14) { msg = 'bad implied: ' + r.slug; break; }
    if (!Array.isArray(r.farm_steps)) { msg = 'no farm_steps: ' + r.slug; break; }
  }
  const size = fs.statSync(path.join(outDir, 'board.json')).size;
  if (size > 8 * 1024 * 1024) msg = 'board.json over 8 MiB';
  if (msg) fail('board_file', msg); else pass('board_file', rs.length + ' rows, ' + size + ' B');
}

// 3. sorted_by_value
{
  const rs = board.rows;
  const ranks = rs.map(r => r.rank).sort((a, b) => a - b);
  let ok = ranks.every((v, i) => v === i + 1);
  for (let i = 1; i < rs.length && ok; i++) if (rs[i].implied_value_usd > rs[i - 1].implied_value_usd) ok = false;
  if (rs.length >= 2 && rs[0].implied_value_usd === rs[rs.length - 1].implied_value_usd) ok = false;
  ok ? pass('sorted_by_value', 'ranks 1..' + rs.length + ', implied non-increasing') : fail('sorted_by_value', 'order/rank problem');
}

// 4. coverage
{
  const have = new Set(board.rows.map(r => r.slug));
  const missing = snap.watchlist.filter(s => !have.has(s));
  missing.length === 0 ? pass('coverage', snap.watchlist.length + '/' + snap.watchlist.length + ' watchlist slugs') : fail('coverage', 'missing: ' + missing.join(','));
}

// 5. farm_steps
{
  let msg = null;
  for (const r of board.rows) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) { msg = r.slug + ' has ' + r.farm_steps.length + ' steps'; break; }
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) { msg = r.slug + ' step ' + t.length + ' chars'; break; }
    }
    if (msg) break;
  }
  msg ? fail('farm_steps', msg) : pass('farm_steps', board.rows.length + ' rows, all 3-12 steps of 20-600 chars');
}

// 6. screenshots
{
  const dir = path.join(outDir, 'screenshots');
  const files = fs.readdirSync(dir).filter(f => /\.(png|jpe?g)$/i.test(f));
  let msg = null;
  if (files.length < 3 || files.length > 4) msg = files.length + ' images';
  else for (const f of files) {
    const buf = fs.readFileSync(path.join(dir, f));
    if (buf.length > 512 * 1024) { msg = f + ' over 512 KiB'; break; }
    // PNG dimensions from IHDR; JPEG via SOF0 scan (only PNGs are used here)
    if (buf.readUInt32BE(0) !== 0x89504e47) { msg = f + ' not PNG'; break; }
    const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
    const long = Math.max(w, h), short = Math.min(w, h);
    if (long > 1440 || short < 800) { msg = f + ' is ' + w + 'x' + h; break; }
  }
  msg ? fail('screenshots', msg) : pass('screenshots', files.length + ' images, all within 800..1440px and <=512 KiB');
}

// 7. dossier_matches (byte-for-byte vs buildDossier)
{
  const want = buildDossier(outDir, { text_max_bytes: 65536 });
  const got = fs.readFileSync(path.join(outDir, 'dossier.json'));
  Buffer.compare(Buffer.from(want), got) === 0
    ? pass('dossier_matches', got.length + ' B, byte-identical')
    : fail('dossier_matches', 'dossier.json differs from buildDossier output');
}

let allOk = true;
for (const [row, ok, msg] of rows) { console.log((ok ? 'PASS' : 'FAIL') + ' ' + row + ' — ' + msg); if (!ok) allOk = false; }
console.log(allOk ? 'GATE: ALL 7 PASS' : 'GATE: FAILED');
process.exit(allOk ? 0 : 1);
