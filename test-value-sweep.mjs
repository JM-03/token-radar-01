// Bedah radar-7 — SWEEP hyperparameter model value.
// Varies shrink_k (category shrinkage), maturity_days / maturity_floor / maturity_range
// (age curve) and multiple_cap, and scores each configuration on the SAME two tests
// the model uses (LOO + walk-forward median miss). A configuration is adopted only
// if it beats the radar-6 baseline (LOO x3.3285 / WF x2.8845) on BOTH tests.
// The cap (1.5x global) stays on in every configuration.
// Usage: node test-value-sweep.mjs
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
const ageMult = (age, model) => {
  const a = age ?? model.unknown_age_days;
  return model.maturity_floor + (Math.min(Math.max(a, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
};
function fitStaged(set, model) {
  const s = { as_of: '', source: '', floor_usd: 1, protocols: set, watchlist: [] };
  const { multiples, fallback } = categoryMultiples(s, model);
  return { global: fallback, table: multiples, b: fitSize(set) };
}
function predStaged(p, fit, model) {
  const { multiple } = multipleFor(p.category, fit.table, fit.global);
  const age = ageDays(asOf, p.listed_at);
  return p.tvl_usd * fit.global * sizeFactor(p.tvl_usd, fit.b) * (multiple / fit.global) * ageMult(age, model);
}
function score(model) {
  const traded = live(snap.protocols);
  const dated = traded.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at < b.listed_at ? -1 : 1));
  const half = Math.floor(dated.length / 2);
  const older = dated.slice(0, half);
  const newer = dated.slice(half);
  const looPreds = [];
  const looActual = [];
  for (const p of traded) {
    const fit = fitStaged(traded.filter((q) => q.slug !== p.slug), model);
    looPreds.push(predStaged(p, fit, model));
    looActual.push(p.mcap_usd);
  }
  const wfFit = fitStaged(older, model);
  const wfPreds = newer.map((p) => predStaged(p, wfFit, model));
  const wfActual = newer.map((p) => p.mcap_usd);
  return { loo: missOf(looPreds, looActual), wf: missOf(wfPreds, wfActual) };
}
const base = score(MODEL);
console.log(`baseline radar-6 (k=8, mat 1095d, floor 0.6, range 0.4): LOO x${base.loo.toFixed(4)} WF x${base.wf.toFixed(4)}`);
const variants = [];
for (const k of [4, 12, 16, 24]) variants.push([`shrink_k=${k}`, { ...MODEL, shrink_k: k }]);
for (const d of [730, 1460, 1825]) variants.push([`maturity_days=${d}`, { ...MODEL, maturity_days: d }]);
for (const f of [0.4, 0.8]) variants.push([`maturity_floor=${f}`, { ...MODEL, maturity_floor: f, maturity_range: 1 - f }]);
for (const r of [0.2, 0.6]) variants.push([`maturity_range=${r}`, { ...MODEL, maturity_range: r }]);
variants.push(['shrink_k=16 + mat 730d', { ...MODEL, shrink_k: 16, maturity_days: 730 }]);
variants.push(['shrink_k=4 + mat 1460d', { ...MODEL, shrink_k: 4, maturity_days: 1460 }]);
for (const [label, model] of variants) {
  const s = score(model);
  const beats = s.loo < base.loo && s.wf < base.wf;
  console.log(`  ${label.padEnd(28)} LOO x${s.loo.toFixed(4).padEnd(7)} WF x${s.wf.toFixed(4).padEnd(7)} ${beats ? 'BEATS BASELINE BOTH' : ''}`);
}
