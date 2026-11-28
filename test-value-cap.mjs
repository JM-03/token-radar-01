// Bedah radar-6 (lanjutan) — CAP pada category multiple.
// Staged model radar-5 membiarkan kategori tipis (n=1, Risk Curators) mendorong
// multiple sampai 2.4x median global -> Steakhouse $234.8M, 3-5x pemimpin.
// Tes: cap multiple di C x global (C = 1.0 / 1.5 / 2.0 / tak hingga), ukur
// LOO + WF yang sama + nilai Steakhouse. Cap yang tidak merusak WF adalah
// perbaikan top-row yang "gratis" secara statistik.
// Usage: node test-value-cap.mjs
import fs from 'fs';
import { categoryMultiples, multipleFor, ageDays, MODEL } from './lib/model.ts';

const snap = JSON.parse(
  fs.readFileSync(
    '/home/hatch/workspace/research_notes/makefun-bounties-2026-11-27/kit60/token-radar-01-kit/input/snapshot.json',
    'utf8',
  ),
);
const asOf = snap.as_of;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const median = (vs) => {
  if (vs.length === 0) return null;
  const s = [...vs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const live = (ps) => ps.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
const missOf = (preds, actuals) => {
  const ms = [];
  for (let i = 0; i < preds.length; i++) {
    const p = preds[i];
    const a = actuals[i];
    if (p > 0 && a > 0) ms.push(Math.max(p / a, a / p));
  }
  return median(ms) ?? Infinity;
};
function fitSize(rows) {
  const pts = rows.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const xs = pts.map((p) => Math.log(p.tvl_usd));
  const ys = pts.map((p) => Math.log(p.mcap_usd));
  const mx = xs.reduce((s, v) => s + v, 0) / xs.length;
  const my = ys.reduce((s, v) => s + v, 0) / ys.length;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < xs.length; i++) {
    sxx += (xs[i] - mx) ** 2;
    sxy += (xs[i] - mx) * (ys[i] - my);
  }
  return sxx === 0 ? null : sxy / sxx;
}
const sizeFactor = (tvl, b) => (b === null ? 1 : clamp(Math.pow(tvl / 100_000_000, b - 1), 0.1, 3));
const ageMult = (age) => {
  const a = age ?? MODEL.unknown_age_days;
  return MODEL.maturity_floor + (Math.min(Math.max(a, 0), MODEL.maturity_days) / MODEL.maturity_days) * MODEL.maturity_range;
};
function fitStaged(set) {
  const s = { as_of: '', source: '', floor_usd: 1, protocols: set, watchlist: [] };
  const { multiples, fallback } = categoryMultiples(s, MODEL);
  return { global: fallback, table: multiples, b: fitSize(set) };
}
function predStaged(p, fit, cap) {
  const { multiple } = multipleFor(p.category, fit.table, fit.global);
  const m = cap === Infinity ? multiple : Math.min(multiple, cap * fit.global);
  const age = ageDays(asOf, p.listed_at);
  return p.tvl_usd * fit.global * sizeFactor(p.tvl_usd, fit.b) * (m / fit.global) * ageMult(age);
}

const traded = live(snap.protocols);
const dated = traded.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at < b.listed_at ? -1 : 1));
const half = Math.floor(dated.length / 2);
const older = dated.slice(0, half);
const newer = dated.slice(half);
const caps = [Infinity, 2.0, 1.5, 1.0];
const steak = snap.protocols.find((p) => p.slug === 'steakhouse-financial');
for (const cap of caps) {
  const looPreds = [];
  const looActual = [];
  for (const p of traded) {
    const fit = fitStaged(traded.filter((q) => q.slug !== p.slug));
    looPreds.push(predStaged(p, fit, cap));
    looActual.push(p.mcap_usd);
  }
  const wfFit = fitStaged(older);
  const wfPreds = newer.map((p) => predStaged(p, wfFit, cap));
  const wfActual = newer.map((p) => p.mcap_usd);
  const fullFit = fitStaged(traded);
  const label = cap === Infinity ? 'no cap (radar-5)' : `cap ${cap}x global`;
  console.log(
    `  ${label.padEnd(18)} LOO x${missOf(looPreds, looActual).toFixed(4).padEnd(7)} WF x${missOf(wfPreds, wfActual).toFixed(4).padEnd(7)} Steakhouse $${(predStaged(steak, fullFit, cap) / 1e6).toFixed(1)}M`,
  );
}
