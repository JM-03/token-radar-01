// Bedah opsi 2 — value terms SEQUENTIAL (one at a time, kevin-style) + carry.
// Stages: flat -> size -> category -> age -> chain_seq -> years_seq -> carry.
// chain_seq / years_seq use 2-regressor OLS slopes (log TVL + one extra term), NOT the
// joint 3-regressor partial slopes that failed in radar-4.
// carry = 1 + clamp(change_7d - market_change_7d, -0.25, +0.25), market = median change_7d.
// Also prints the carry-alone variant (age -> carry) to isolate it.
// Usage: node test-value-seq.mjs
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
// 1-regressor log-log OLS slope of log(mcap) on log(TVL).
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
// 2-regressor OLS: log(mcap) ~ log(TVL) + x2. Returns the x2 slope.
function fitSecond(rows, x2of) {
  const pts = rows.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.listed_at !== null);
  if (pts.length < 10) return null;
  const xs = pts.map((p) => [Math.log(p.tvl_usd), x2of(p)]);
  const ys = pts.map((p) => Math.log(p.mcap_usd));
  const n = pts.length;
  const m = [xs.reduce((s, r) => s + r[0], 0) / n, xs.reduce((s, r) => s + r[1], 0) / n];
  const my = ys.reduce((s, v) => s + v, 0) / n;
  const a = [[0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < n; i++) {
    const dx = [xs[i][0] - m[0], xs[i][1] - m[1]];
    const dy = ys[i] - my;
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 2; c++) a[r][c] += dx[r] * dx[c];
      a[r][2] += dx[r] * dy;
    }
  }
  const det = a[0][0] * a[1][1] - a[0][1] * a[1][0];
  if (Math.abs(det) < 1e-12) return null;
  const b2 = (a[0][0] * a[1][2] - a[1][0] * a[0][2]) / det;
  return Number.isFinite(b2) ? b2 : null;
}
const sizeFactor = (tvl, b) => (b === null ? 1 : clamp(Math.pow(tvl / 100_000_000, b - 1), 0.1, 3));
const ageMult = (age) => {
  const a = age ?? MODEL.unknown_age_days;
  return MODEL.maturity_floor + (Math.min(Math.max(a, 0), MODEL.maturity_days) / MODEL.maturity_days) * MODEL.maturity_range;
};
const chainFactor = (n, b) => (b === null ? 1 : clamp(Math.pow((n + 1) / 2, b), 0.5, 2));
const yearsFactor = (age, b) => {
  if (b === null) return 1;
  const y = ((age ?? 365) / 365);
  return clamp(Math.pow(y + 1, b), 0.5, 2);
};
// change_7d is in PERCENT units in the snapshot (median -8.22 = -8.22%, kevin's market
// figure). The carry is a fraction, so the difference is divided by 100.
const marketChange = median(snap.protocols.map((p) => p.change_7d ?? 0));
const carryFactor = (p) => 1 + clamp(((p.change_7d ?? 0) - marketChange) / 100, -0.25, 0.25);
console.log('market 7d change (median, all protocols):', marketChange.toFixed(2) + '%');

function fitAll(set) {
  const s = { as_of: '', source: '', floor_usd: 1, protocols: set, watchlist: [] };
  const { multiples, fallback } = categoryMultiples(s, MODEL);
  return {
    global: fallback,
    table: multiples,
    b: fitSize(set),
    bChain: fitSecond(set, (p) => Math.log((p.chains?.length ?? 0) + 1)),
    bYears: fitSecond(set, (p) => Math.log(((ageDays(asOf, p.listed_at) ?? 365) / 365) + 1)),
  };
}
function predict(p, fit) {
  const { multiple } = multipleFor(p.category, fit.table, fit.global);
  const age = ageDays(asOf, p.listed_at);
  const s0 = p.tvl_usd * fit.global;
  const s1 = s0 * sizeFactor(p.tvl_usd, fit.b);
  const s2 = s1 * (multiple / fit.global);
  const s3 = s2 * ageMult(age);
  const s4 = s3 * chainFactor(p.chains?.length ?? 0, fit.bChain);
  const s5 = s4 * yearsFactor(age, fit.bYears);
  const s6 = s5 * carryFactor(p);
  const sCarryAlone = s3 * carryFactor(p);
  return [s0, s1, s2, s3, s4, s5, s6, sCarryAlone];
}
const labels = ['flat', '+ size', '+ category', '+ age', '+ chain (seq)', '+ years (seq)', '+ carry', '+ carry alone'];
const traded = live(snap.protocols);
const dated = traded.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at < b.listed_at ? -1 : 1));
const half = Math.floor(dated.length / 2);
const older = dated.slice(0, half);
const newer = dated.slice(half);
// LOO
const looPreds = labels.map(() => []);
const looActual = [];
for (const p of traded) {
  const fit = fitAll(traded.filter((q) => q.slug !== p.slug));
  const pr = predict(p, fit);
  pr.forEach((v, i) => looPreds[i].push(v));
  looActual.push(p.mcap_usd);
}
// WF
const wfFit = fitAll(older);
const wfPreds = labels.map(() => []);
const wfActual = [];
for (const p of newer) {
  const pr = predict(p, wfFit);
  pr.forEach((v, i) => wfPreds[i].push(v));
  wfActual.push(p.mcap_usd);
}
let bestLoo = Infinity;
let bestWf = Infinity;
for (let i = 0; i < labels.length; i++) {
  const loo = missOf(looPreds[i], looActual);
  const wf = missOf(wfPreds[i], wfActual);
  const kept = loo < bestLoo && wf < bestWf;
  if (kept) {
    bestLoo = loo;
    bestWf = wf;
  }
  console.log(`  ${labels[i].padEnd(18)} LOO x${loo.toFixed(4).padEnd(7)} WF x${wf.toFixed(4).padEnd(7)} ${kept ? 'KEPT' : 'not kept'}`);
}
console.log('sequential slopes (full fit): chain b2 =', fitAll(traded).bChain?.toFixed(4), '| years b3 =', fitAll(traded).bYears?.toFixed(4));
