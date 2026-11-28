// Bedah radar-6 — JOINT OLS value model (kevin-style) vs staged radar-5 model.
// Fits log(mcap) ~ 1 + log TVL + log(chains+1) + log(years+1) JOINTLY by OLS,
// instead of the staged median-ratio x size x category x age-multiplier chain.
// Compares LOO + walk-forward miss against the radar-5 staged baseline
// (+age stage: LOO x3.3824 / WF x2.8845, recomputed here on the same sets).
// Also prints the fitted coefficients and the Steakhouse if-launches value
// under the best OLS variant (staged model: $234.8M; leaders: $44.7-80.9M).
// Usage: node test-value-ols.mjs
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
// OLS via normal equations + Gaussian elimination with partial pivoting.
function ols(X, y) {
  const k = X[0].length;
  const A = Array.from({ length: k }, () => Array(k + 1).fill(0));
  for (let i = 0; i < X.length; i++) {
    for (let r = 0; r < k; r++) {
      for (let c = 0; c < k; c++) A[r][c] += X[i][r] * X[i][c];
      A[r][k] += X[i][r] * y[i];
    }
  }
  for (let c = 0; c < k; c++) {
    let piv = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    [A[c], A[piv]] = [A[piv], A[c]];
    if (Math.abs(A[c][c]) < 1e-12) return null;
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let j = c; j <= k; j++) A[r][j] -= f * A[c][j];
    }
  }
  return A.map((row, i) => row[k] / A[i][i]);
}
const yearsOf = (p) => ((ageDays(asOf, p.listed_at) ?? 365) / 365);
const feats = (p, which) => {
  const v = [1, Math.log(p.tvl_usd)];
  if (which >= 2) v.push(Math.log((p.chains?.length ?? 0) + 1));
  if (which >= 3) v.push(Math.log(yearsOf(p) + 1));
  return v;
};
const fitOLS = (rows, which) => {
  const X = rows.map((p) => feats(p, which));
  const y = rows.map((p) => Math.log(p.mcap_usd));
  return ols(X, y);
};
const predOLS = (p, beta, which) => {
  if (!beta) return NaN;
  const v = feats(p, which);
  return Math.exp(v.reduce((s, x, i) => s + x * beta[i], 0));
};
// --- staged radar-5 baseline helpers (copied from test-value-seq.mjs) ---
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
function predStaged(p, fit) {
  const { multiple } = multipleFor(p.category, fit.table, fit.global);
  const age = ageDays(asOf, p.listed_at);
  return p.tvl_usd * fit.global * sizeFactor(p.tvl_usd, fit.b) * (multiple / fit.global) * ageMult(age);
}

const traded = live(snap.protocols);
const dated = traded.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at < b.listed_at ? -1 : 1));
const half = Math.floor(dated.length / 2);
const older = dated.slice(0, half);
const newer = dated.slice(half);
console.log(`traded peers: ${traded.length}, dated: ${dated.length} (older ${older.length} / newer ${newer.length})`);

// Variants: staged baseline, J1 size-only OLS, J2 +chains, J3 +years, J4 J3 x category.
const labels = ['staged radar-5 (+age)', 'J1 OLS size', 'J2 OLS size+chains', 'J3 OLS size+chains+years', 'J4 J3 x category'];
const looPreds = labels.map(() => []);
const looActual = [];
for (const p of traded) {
  const train = traded.filter((q) => q.slug !== p.slug);
  const sf = fitStaged(train);
  const b1 = fitOLS(train, 1);
  const b2 = fitOLS(train, 2);
  const b3 = fitOLS(train, 3);
  const { multiple } = multipleFor(p.category, sf.table, sf.global);
  const preds = [
    predStaged(p, sf),
    predOLS(p, b1, 1),
    predOLS(p, b2, 2),
    predOLS(p, b3, 3),
    predOLS(p, b3, 3) * (multiple / sf.global),
  ];
  preds.forEach((v, i) => looPreds[i].push(v));
  looActual.push(p.mcap_usd);
}
const wfFit = fitStaged(older);
const w1 = fitOLS(older, 1);
const w2 = fitOLS(older, 2);
const w3 = fitOLS(older, 3);
const wfPreds = labels.map(() => []);
const wfActual = [];
for (const p of newer) {
  const { multiple } = multipleFor(p.category, wfFit.table, wfFit.global);
  const preds = [
    predStaged(p, wfFit),
    predOLS(p, w1, 1),
    predOLS(p, w2, 2),
    predOLS(p, w3, 3),
    predOLS(p, w3, 3) * (multiple / wfFit.global),
  ];
  preds.forEach((v, i) => wfPreds[i].push(v));
  wfActual.push(p.mcap_usd);
}
const baseLoo = missOf(looPreds[0], looActual);
const baseWf = missOf(wfPreds[0], wfActual);
for (let i = 0; i < labels.length; i++) {
  const loo = missOf(looPreds[i], looActual);
  const wf = missOf(wfPreds[i], wfActual);
  const beats = i > 0 && loo < baseLoo && wf < baseWf;
  console.log(`  ${labels[i].padEnd(28)} LOO x${loo.toFixed(4).padEnd(7)} WF x${wf.toFixed(4).padEnd(7)} ${beats ? 'BEATS BASELINE BOTH' : ''}`);
}
console.log('baseline (staged) LOO x' + baseLoo.toFixed(4) + ' WF x' + baseWf.toFixed(4));
const full3 = fitOLS(traded, 3);
console.log('J3 full-fit coefficients: intercept', full3[0].toFixed(4), '| log TVL', full3[1].toFixed(4), '| log chains', full3[2].toFixed(4), '| log years', full3[3].toFixed(4));
const steak = snap.protocols.find((p) => p.slug === 'steakhouse-financial');
if (steak) {
  const sf = fitStaged(traded);
  console.log('Steakhouse if-launches: staged $' + (predStaged(steak, sf) / 1e6).toFixed(1) + 'M | J3 $' + (predOLS(steak, full3, 3) / 1e6).toFixed(1) + 'M');
}
