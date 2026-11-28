// Bedah radar-8 — SWEEP fitur odds tambahan untuk model logistik.
// Re-implements the logistic odds fit from lib/model.ts (IRLS, ridge 1e-4, 25 iters)
// so candidates can be scored on the SAME two tests the model uses (LOO + walk-forward
// Brier). A candidate is adopted only if it lowers BOTH Brier scores vs the radar-7
// base (6 features: LOO 0.2059 / WF 0.2428). The base numbers must reproduce first —
// if they don't, this harness is not faithful and nothing here is trusted.
// Usage: node test-odds-sweep.mjs
import fs from 'fs';
import { isPreToken, ageDays, MODEL } from './lib/model.ts';

const snap = JSON.parse(
  fs.readFileSync(
    '/home/hatch/workspace/research_notes/makefun-bounties-2026-11-27/kit60/token-radar-01-kit/input/snapshot.json',
    'utf8',
  ),
);
const asOf = snap.as_of;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const finite = (v, fb) => (typeof v === 'number' && Number.isFinite(v) ? v : fb);
const shrunkRate = (launched, n, global, k) => (launched + k * global) / (n + k);
const brierOf = (preds, actuals) => {
  let s = 0;
  for (let i = 0; i < preds.length; i++) s += (preds[i] - actuals[i]) ** 2;
  return s / preds.length;
};
const TVL_BANDS = [[0, 50_000_000], [50_000_000, 200_000_000], [200_000_000, 1_000_000_000], [1_000_000_000, Infinity]];
const bandOf = (v) => {
  for (let i = 0; i < TVL_BANDS.length; i++) if (v >= TVL_BANDS[i][0] && v < TVL_BANDS[i][1]) return i;
  return TVL_BANDS.length - 1;
};
function solveLinear(aIn, bIn) {
  const n = bIn.length;
  const a = aIn.map((r, i) => [...r, bIn[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r][col]) > Math.abs(a[piv][col])) piv = r;
    if (Math.abs(a[piv][col]) < 1e-12) return null;
    const tmp = a[col]; a[col] = a[piv]; a[piv] = tmp;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = a[r][col] / a[col][col];
      for (let c = col; c <= n; c++) a[r][c] -= f * a[col][c];
    }
  }
  return a.map((r, i) => r[n] / r[i]);
}
// Feature builder: base 6 (identical to lib/model.ts) + one candidate 7th feature.
// `extra` names the candidate; the fit set supplies every centering mean, so a
// leave-one-out refit never sees the held-out protocol.
function buildFeatures(set, model) {
  const launched = set.filter((p) => !isPreToken(p)).length;
  const global = set.length === 0 ? 0.5 : launched / set.length;
  const byCategory = new Map();
  for (const p of set) {
    const y = isPreToken(p) ? 0 : 1;
    const ck = p.category ?? 'Other';
    const c = byCategory.get(ck) ?? { launched: 0, n: 0 };
    c.launched += y;
    c.n += 1;
    byCategory.set(ck, c);
  }
  const mean = (v) => (v.length === 0 ? 0 : v.reduce((a, x) => a + x, 0) / v.length);
  const ages = set.map((p) => Math.log(((ageDays(asOf, p.listed_at) ?? model.unknown_age_days) / 365) + 0.5));
  const tvls = set.map((p) => Math.log(Math.max(p.tvl_usd, 1)));
  const chains = set.map((p) => Math.log((p.chains?.length ?? 0) + 1));
  const ctx = {
    global, byCategory,
    meanLogAge: mean(ages), meanLogTvl: mean(tvls), meanLogChains: mean(chains),
    meanBand: mean(set.map((p) => bandOf(p.tvl_usd))),
    meanRawChains: mean(set.map((p) => p.chains?.length ?? 0)),
    meanGrowthSq: mean(set.map((p) => { const g = clamp(finite(p.change_7d, 0), -50, 100) / 50; return g * g; })),
    meanAbsGrowth: mean(set.map((p) => Math.abs(clamp(finite(p.change_7d, 0), -50, 100) / 50))),
    meanAgeMissing: mean(set.map((p) => (p.listed_at === null ? 1 : 0))),
  };
  return ctx;
}
function features(p, ctx, model, extra) {
  const age = ageDays(asOf, p.listed_at);
  const logAge = Math.log(((age ?? model.unknown_age_days) / 365) + 0.5) - ctx.meanLogAge;
  const logTvl = Math.log(Math.max(p.tvl_usd, 1)) - ctx.meanLogTvl;
  const c = ctx.byCategory.get(p.category ?? 'Other');
  const catRate = c === undefined ? ctx.global : shrunkRate(c.launched, c.n, ctx.global, model.odds_shrink_k);
  const catC = catRate - ctx.global;
  const growth = clamp(finite(p.change_7d, 0), -50, 100) / 50;
  const logChains = Math.log((p.chains?.length ?? 0) + 1) - ctx.meanLogChains;
  const base = [1, logAge, logTvl, catC, growth, logChains];
  if (!extra) return base;
  switch (extra) {
    case 'band': return [...base, bandOf(p.tvl_usd) - ctx.meanBand];
    case 'rawChains': return [...base, (p.chains?.length ?? 0) - ctx.meanRawChains];
    case 'growthSq': return [...base, growth * growth - ctx.meanGrowthSq];
    case 'absGrowth': return [...base, Math.abs(growth) - ctx.meanAbsGrowth];
    case 'ageXcat': return [...base, logAge * catC];
    case 'ageXtvl': return [...base, logAge * logTvl];
    case 'ageMissing': return [...base, (p.listed_at === null ? 1 : 0) - ctx.meanAgeMissing];
    default: return base;
  }
}
function fitLogistic(set, model, extra, lambda = 1e-4) {
  const ctx = buildFeatures(set, model);
  const k = extra ? 7 : 6;
  const rows = set.map((p) => ({ x: features(p, ctx, model, extra), y: isPreToken(p) ? 0 : 1 }));
  const beta = new Array(k).fill(0);
  beta[0] = Math.log(Math.max(ctx.global, 0.01) / Math.max(1 - ctx.global, 0.01));
  for (let iter = 0; iter < 25; iter++) {
    const grad = new Array(k).fill(0);
    const hess = Array.from({ length: k }, () => new Array(k).fill(0));
    let maxStep = 0;
    for (const r of rows) {
      const z = r.x.reduce((a, v, j) => a + v * beta[j], 0);
      const pr = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
      const w = Math.max(pr * (1 - pr), 1e-6);
      for (let i = 0; i < k; i++) {
        grad[i] += (r.y - pr) * r.x[i];
        for (let j = 0; j < k; j++) hess[i][j] += w * r.x[i] * r.x[j];
      }
    }
    for (let i = 1; i < k; i++) hess[i][i] += lambda;
    const step = solveLinear(hess, grad);
    if (step === null) break;
    for (let i = 0; i < k; i++) { beta[i] += step[i]; maxStep = Math.max(maxStep, Math.abs(step[i])); }
    if (maxStep < 1e-8) break;
  }
  return { ctx, beta };
}
function predict(p, fit, model, extra) {
  const x = features(p, fit.ctx, model, extra);
  const z = x.reduce((a, v, j) => a + v * fit.beta[j], 0);
  return clamp(1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z)))), 0.02, 0.98);
}
function score(extra, lambda = 1e-4) {
  const all = snap.protocols;
  const dated = all.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at < b.listed_at ? -1 : 1));
  const half = Math.floor(dated.length / 2);
  const older = dated.slice(0, half);
  const newer = dated.slice(half);
  const looPreds = [];
  const looActual = [];
  for (const p of all) {
    const fit = fitLogistic(all.filter((q) => q.slug !== p.slug), MODEL, extra, lambda);
    looPreds.push(predict(p, fit, MODEL, extra));
    looActual.push(isPreToken(p) ? 0 : 1);
  }
  const wfFit = fitLogistic(older, MODEL, extra, lambda);
  const wfPreds = newer.map((p) => predict(p, wfFit, MODEL, extra));
  const wfActual = newer.map((p) => (isPreToken(p) ? 0 : 1));
  return { loo: brierOf(looPreds, looActual), wf: brierOf(wfPreds, wfActual) };
}
const base = score(null);
console.log(`baseline radar-7 (6 features, ridge 1e-4): LOO ${base.loo.toFixed(4)} WF ${base.wf.toFixed(4)}  (model.ts reports 0.2059 / 0.2428)`);
const variants = [
  ['+ TVL band (ordinal)', 'band', 1e-4],
  ['+ chain count, raw', 'rawChains', 1e-4],
  ['+ growth squared', 'growthSq', 1e-4],
  ['+ |growth|', 'absGrowth', 1e-4],
  ['+ logAge x catRate', 'ageXcat', 1e-4],
  ['+ logAge x logTvl', 'ageXtvl', 1e-4],
  ['+ age missing (dummy)', 'ageMissing', 1e-4],
  ['ridge 1e-2', null, 1e-2],
  ['ridge 1e-3', null, 1e-3],
  ['ridge 1e-5', null, 1e-5],
];
for (const [label, extra, lambda] of variants) {
  const s = score(extra, lambda);
  const beats = s.loo < base.loo && s.wf < base.wf;
  console.log(`  ${label.padEnd(24)} LOO ${s.loo.toFixed(4).padEnd(7)} WF ${s.wf.toFixed(4).padEnd(7)} ${beats ? 'BEATS BASELINE BOTH' : ''}`);
}
