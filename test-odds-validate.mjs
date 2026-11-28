// Bedah radar-8 (lanjutan) — kombinasi pemenang sweep odds + validasi khusus dummy.
// 1. Kombinasi: base + logAge x logTvl + age missing — apakah keduanya bersama
//    masih menang di kedua tes?
// 2. Validasi dummy age-missing di split khusus: dummy ini KONSTAN di split
//    walk-forward (semua protokol dated), jadi WF tidak bisa mengujinya. Uji yang
//    jujur: fit di dated + separuh undated, test di separuh undated lainnya —
//    dengan vs tanpa dummy. Kalau dummy menang di sana, ia generalisasi ke
//    protokol undated yang belum dilihat.
// Usage: node test-odds-validate.mjs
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
// `extras` is a list drawn from: 'ageXtvl', 'ageMissing'.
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
  return {
    global, byCategory,
    meanLogAge: mean(set.map((p) => Math.log(((ageDays(asOf, p.listed_at) ?? model.unknown_age_days) / 365) + 0.5))),
    meanLogTvl: mean(set.map((p) => Math.log(Math.max(p.tvl_usd, 1)))),
    meanLogChains: mean(set.map((p) => Math.log((p.chains?.length ?? 0) + 1))),
    meanAgeMissing: mean(set.map((p) => (p.listed_at === null ? 1 : 0))),
  };
}
function features(p, ctx, model, extras) {
  const age = ageDays(asOf, p.listed_at);
  const logAge = Math.log(((age ?? model.unknown_age_days) / 365) + 0.5) - ctx.meanLogAge;
  const logTvl = Math.log(Math.max(p.tvl_usd, 1)) - ctx.meanLogTvl;
  const c = ctx.byCategory.get(p.category ?? 'Other');
  const catRate = c === undefined ? ctx.global : shrunkRate(c.launched, c.n, ctx.global, model.odds_shrink_k);
  const growth = clamp(finite(p.change_7d, 0), -50, 100) / 50;
  const logChains = Math.log((p.chains?.length ?? 0) + 1) - ctx.meanLogChains;
  const base = [1, logAge, logTvl, catRate - ctx.global, growth, logChains];
  if (extras.includes('ageXtvl')) base.push(logAge * logTvl);
  if (extras.includes('ageMissing')) base.push((p.listed_at === null ? 1 : 0) - ctx.meanAgeMissing);
  return base;
}
function fitLogistic(set, model, extras, lambda = 1e-4) {
  const ctx = buildFeatures(set, model);
  const k = 6 + extras.length;
  const rows = set.map((p) => ({ x: features(p, ctx, model, extras), y: isPreToken(p) ? 0 : 1 }));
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
function predict(p, fit, model, extras) {
  const x = features(p, fit.ctx, model, extras);
  const z = x.reduce((a, v, j) => a + v * fit.beta[j], 0);
  return clamp(1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z)))), 0.02, 0.98);
}
function scoreLOOWF(extras) {
  const all = snap.protocols;
  const dated = all.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at < b.listed_at ? -1 : 1));
  const half = Math.floor(dated.length / 2);
  const older = dated.slice(0, half);
  const newer = dated.slice(half);
  const looPreds = [];
  const looActual = [];
  for (const p of all) {
    const fit = fitLogistic(all.filter((q) => q.slug !== p.slug), MODEL, extras);
    looPreds.push(predict(p, fit, MODEL, extras));
    looActual.push(isPreToken(p) ? 0 : 1);
  }
  const wfFit = fitLogistic(older, MODEL, extras);
  const wfPreds = newer.map((p) => predict(p, wfFit, MODEL, extras));
  const wfActual = newer.map((p) => (isPreToken(p) ? 0 : 1));
  return { loo: brierOf(looPreds, looActual), wf: brierOf(wfPreds, wfActual) };
}
const base = scoreLOOWF([]);
console.log(`base (6 fitur): LOO ${base.loo.toFixed(4)} WF ${base.wf.toFixed(4)}`);
for (const extras of [['ageXtvl'], ['ageMissing'], ['ageXtvl', 'ageMissing']]) {
  const s = scoreLOOWF(extras);
  console.log(`  + ${extras.join(' + ').padEnd(24)} LOO ${s.loo.toFixed(4).padEnd(7)} WF ${s.wf.toFixed(4).padEnd(7)} ${s.loo < base.loo && s.wf < base.wf ? 'BEATS BASELINE BOTH' : s.loo < base.loo ? 'LOO only (WF unchanged/lower)' : ''}`);
}
// Validasi khusus dummy: split undated jadi dua — fit di dated + separuh undated,
// test di separuh undated lainnya. Bandingkan dengan vs tanpa dummy.
const dated = snap.protocols.filter((p) => p.listed_at !== null);
const undated = snap.protocols.filter((p) => p.listed_at === null);
console.log(`\nprotokol undated: ${undated.length} dari ${snap.protocols.length} (pre-token undated: ${undated.filter((p) => isPreToken(p)).length})`);
const uHalf = Math.floor(undated.length / 2);
const uTrain = undated.slice(0, uHalf);
const uTest = undated.slice(uHalf);
const fitSet = [...dated, ...uTrain];
for (const extras of [[], ['ageMissing']]) {
  const fit = fitLogistic(fitSet, MODEL, extras);
  const preds = uTest.map((p) => predict(p, fit, MODEL, extras));
  const actual = uTest.map((p) => (isPreToken(p) ? 0 : 1));
  console.log(`  undated-split ${extras.length ? '+ ageMissing dummy' : 'base (tanpa dummy) '.padEnd(20)} Brier ${brierOf(preds, actual).toFixed(4)} (n=${uTest.length})`);
}
// Berapa baris board yang berubah odds-nya kalau dummy diadopsi? (fit penuh, bandingkan odds)
const fitBase = fitLogistic(snap.protocols, MODEL, []);
const fitDummy = fitLogistic(snap.protocols, MODEL, ['ageMissing']);
let changed = 0;
let maxDelta = 0;
for (const p of snap.protocols) {
  if (!isPreToken(p)) continue;
  const a = predict(p, fitBase, MODEL, []);
  const b = predict(p, fitDummy, MODEL, ['ageMissing']);
  if (Math.abs(a - b) > 0.005) changed++;
  maxDelta = Math.max(maxDelta, Math.abs(a - b));
}
console.log(`\nbaris pre-token yang odds-nya bergerak >0.5 poin kalau dummy diadopsi: ${changed}; pergeseran maks ${maxDelta.toFixed(3)}`);
