// The token radar's model, radar-8: one snapshot of the protocol universe in, one ranked board out.
//
// radar-8 prices each protocol from the snapshot's own live-token record, and says how sure it is:
//   - Value: a per-category market-cap / TVL multiple, shrunk toward the global median
//     (thin categories borrow strength from the market), with every further term — a size curve,
//     an age effect, a 7-day growth effect — kept ONLY when it lowers the held-out miss in
//     BOTH tests (leave-one-out and walk-forward: older-listed tokens price newer-listed ones).
//     No category's multiple may exceed 1.5x the global median: a thin category's single
//     ratio cannot price the board's top row on its own (radar-6: the cap lowers the
//     leave-one-out miss 3.3824 -> 3.3285, leaves walk-forward unchanged at 2.8845, and
//     cuts the top row's if-launches value $234.8M -> $144.7M).
//     The 7-day growth term is a suspicion curve, not a reward: a sudden TVL spike smells of
//     incentive-farmed, mercenary capital that leaves when emissions stop, so it discounts.
//   - Odds: the chance of a token, from the peers' own record — the survival complement
//     of the tokenization curve: of the protocols that reach this age without a token,
//     what share ever launch one? A young protocol has most of its launch probability
//     still ahead of it; a very old untokenized one has spent it. The category's own
//     curve and a size factor are tested on top, each kept only when it lowers the
//     Brier score in BOTH held-out tests. Odds come as a term structure:
//     P(launch within 6 / 12 / 24 months), the same curve the real money markets price.
//   - Implied value = value-if-it-launches x odds (ever). Ranges are conformal:
//     the leave-one-out residuals of the final value model, applied to the implied
//     value — about half of real caps fall in the P25-P75 band and about four fifths
//     in the P10-P90 band, and the honesty check on the board verifies it out of sample.
//   - EV: the farmer's answer per row — expected allocation, fees, net, net per hour,
//     a FARM / MARGINAL / SKIP verdict, the break-even pool share, and P(the farm pays off),
//     every probability read off the snapshot's own ratios. Farm Score is a second, simpler
//     cross-check: 50% log TVL + 30% age (capped 2y) + 20% 7-day momentum.
//   - What the snapshot cannot see is said out loud: points programs, team and funding,
//     audits, and volume (prediction markets are TVL-thin and volume-heavy, so this model
//     undervalues them by construction).
//
// The multiples, odds and ranges are computed from the snapshot at run time, never typed in:
// the same snapshot in gives the same board out. No protocol name is ever special-cased:
// the same function scores every row.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them and the sandbox may change them. */
export interface ModelConstants {
  min_category_n: number;
  shrink_k: number;
  odds_shrink_k: number;
  multiple_floor: number;
  multiple_cap: number;
  category_cap_vs_global: number;
  growth_spike: number;
  growth_discount: number;
  fall_discount: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  drop_share: number;
  farm_hours: number;
  farm_tx: number;
  bridge_fee_usd: number;
  tbill_rate: number;
}

export const MODEL: ModelConstants = {
  min_category_n: 3,
  shrink_k: 8,
  odds_shrink_k: 20,
  multiple_floor: 0.02,
  multiple_cap: 1.5,
  category_cap_vs_global: 1.5,
  growth_spike: 30,
  growth_discount: 0.15,
  fall_discount: 0.1,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
  drop_share: 0.07,
  farm_hours: 2.8,
  farm_tx: 17,
  bridge_fee_usd: 2,
  tbill_rate: 0.05,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-8';

/** How many pre-token protocols below the watchlist floor the early radar carries, by TVL. */
export const EARLY_ROWS = 160;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** Chain gas per transaction, in USD: published November 2026 swap costs, planning
 *  assumptions, labelled as such on the dashboard — never a live quote. */
export const GAS_USD: Record<string, number> = { ethereum: 5, arbitrum: 0.25, base: 0.05, solana: 0.01 };
export const GAS_DEFAULT_USD = 0.5;

/** One category's priced multiple, with how many live-token protocols priced it. */
export interface CategoryMultiple {
  category: string;
  n: number;
  raw: number;
  multiple: number;
  source: 'category' | 'fallback';
}

/** One live-token protocol that priced a category: a peer behind the multiple. */
export interface CategoryPeer {
  slug: string;
  name: string;
  mcap_usd: number;
  tvl_usd: number;
  ratio: number;
}

/** A category's priced multiple with the live-token peers that priced it. */
export interface CategoryPeers {
  category: string;
  n: number;
  raw: number;
  multiple: number;
  source: 'category' | 'fallback';
  peers: CategoryPeer[];
}

/** One held-out test row: a value term, its two misses, and whether it was kept. */
export interface ValueTermTest {
  term: string;
  loo_miss: number;
  wf_miss: number;
  kept: boolean;
}

/** One held-out test row: an odds term, its two Brier scores, and whether it was kept. */
export interface OddsTermTest {
  term: string;
  loo_brier: number;
  wf_brier: number;
  kept: boolean;
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  value_if_launches_usd: number;
  odds_ever: number;
  odds_24: number;
  odds_6: number;
  odds_12: number;
  implied_value_usd: number;
  range_p25_usd: number;
  range_p75_usd: number;
  range_p10_usd: number;
  range_p90_usd: number;
  verdict: 'FARM' | 'MARGINAL' | 'SKIP';
  net_usd: number;
  net_per_hour_usd: number;
  breakeven_share: number;
  p_pays_off: number;
  farm_score: number;
  confidence: 'high' | 'medium' | 'low';
  fees_usd: number;
  capital_charge_usd: number;
  hold_days: number;
  deposit_usd: number;
  watchlist: boolean;
  model: {
    category_multiple: number;
    category_raw: number;
    category_n: number;
    multiple_source: 'category' | 'fallback';
    size_multiplier: number;
    age_multiplier: number;
    growth_multiplier: number;
    chain_multiplier: number;
    years_multiplier: number;
    growth_pct: number;
    age_days: number | null;
  };
  note: string | null;
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  value_if_launches_usd: number;
  odds_ever: number;
  odds_24: number;
  odds_6: number;
  odds_12: number;
  implied_value_usd: number;
  range_p25_usd: number;
  range_p75_usd: number;
  range_p10_usd: number;
  range_p90_usd: number;
  verdict: 'FARM' | 'MARGINAL' | 'SKIP';
  net_usd: number;
  net_per_hour_usd: number;
  breakeven_share: number;
  p_pays_off: number;
  farm_score: number;
  confidence: 'high' | 'medium' | 'low';
  fees_usd: number;
  capital_charge_usd: number;
  hold_days: number;
  deposit_usd: number;
  watchlist: boolean;
  category_multiple: number;
  category_raw: number;
  category_n: number;
  multiple_source: 'category' | 'fallback';
  size_multiplier: number;
  age_multiplier: number;
  growth_multiplier: number;
  chain_multiplier: number;
  years_multiplier: number;
  growth_pct: number;
  note: string | null;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  mcap_tvl_ratio: number | null;
  change_7d: number | null;
}

/** One accounting bucket: every snapshot protocol sits in exactly one. */
export interface AccountingBucket {
  label: string;
  n: number;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  overall_median: number;
  fallback_multiple: number;
  multiples: CategoryMultiple[];
  peers: CategoryPeers[];
  value_terms: ValueTermTest[];
  odds_terms: OddsTermTest[];
  odds_classifier_terms: OddsTermTest[];
  odds_model: 'survival' | 'logistic';
  odds_coefficients: Array<{ feature: string; beta: number }>;
  odds_undated_split: { base: number; with_dummy: number; n: number };
  range_honesty: { n: number; p25_p75: number; p10_p90: number };
  accounting: AccountingBucket[];
  accounting_total: number;
  checksum: string;
  curve: { ends: number[]; f: number[]; f_inf: number };
  gas_usd: Record<string, number>;
  gas_default_usd: number;
  farm_count: number;
  marginal_count: number;
  skip_count: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** The median of a list, or null when it holds nothing. */
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A quantile of a sorted-ascending list, linear interpolation; null when empty. */
function quantile(sorted: number[], q: number): number | null {
  if (sorted.length === 0) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** The snapshot's live-token protocols: a market cap on a positive TVL. */
function liveTokens(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whether a protocol is one the board may rank: pre-token, not an exchange, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/**
 * The market's own multiples, priced from the snapshot's live-token protocols: for every
 * category, the median of its market-cap / TVL ratios, shrunk toward the global median by
 * `shrink_k` pseudo-observations — a thin category borrows strength from the market instead
 * of trusting one or two ratios. Each multiple is clamped to [multiple_floor, multiple_cap].
 */
export function categoryMultiples(snapshot: Snapshot, model: ModelConstants = MODEL): { multiples: CategoryMultiple[]; overall: number; fallback: number } {
  const live = liveTokens(snapshot);
  const overall = median(live.map((p) => (p.mcap_usd as number) / p.tvl_usd)) ?? 0.2;
  const fallback = clamp(round4(overall), model.multiple_floor, model.multiple_cap);
  const byCategory = new Map<string, number[]>();
  for (const p of live) {
    const key = p.category ?? 'Other';
    const list = byCategory.get(key) ?? [];
    list.push((p.mcap_usd as number) / p.tvl_usd);
    byCategory.set(key, list);
  }
  // Relative cap (radar-6): no category's multiple may exceed category_cap_vs_global
  // times the global median. A thin category's single ratio (Risk Curators: n=1, raw
  // 2.977, shrunk 0.521 = 2.4x global) must not price the board's top row on its own.
  const relativeCap = round4(model.category_cap_vs_global * overall);
  const multiples: CategoryMultiple[] = [];
  for (const [category, ratios] of [...byCategory.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    const raw = median(ratios) ?? overall;
    const shrunk = (ratios.length * raw + model.shrink_k * overall) / (ratios.length + model.shrink_k);
    multiples.push({
      category,
      n: ratios.length,
      raw: round4(raw),
      multiple: clamp(round4(shrunk), model.multiple_floor, Math.min(model.multiple_cap, relativeCap)),
      source: ratios.length >= model.min_category_n ? 'category' : 'fallback',
    });
  }
  return { multiples, overall: round4(overall), fallback };
}

/** The multiple one protocol is priced at, from the table its snapshot produced. */
export function multipleFor(category: string | null, table: CategoryMultiple[], fallback: number): { multiple: number; raw: number; n: number; source: 'category' | 'fallback' } {
  const key = category ?? 'Other';
  const row = table.find((m) => m.category === key);
  if (row !== undefined) return { multiple: row.multiple, raw: row.raw, n: row.n, source: row.source };
  return { multiple: fallback, raw: fallback, n: 0, source: 'fallback' };
}

/** The ratios behind a category's multiple (its own, or the market's when thin), sorted ascending. */
export function ratiosFor(category: string | null, snapshot: Snapshot): number[] {
  const live = liveTokens(snapshot);
  const key = category ?? 'Other';
  const own = live.filter((p) => (p.category ?? 'Other') === key).map((p) => (p.mcap_usd as number) / p.tvl_usd);
  if (own.length >= MODEL.min_category_n) return own.sort((a, b) => a - b);
  return live.map((p) => (p.mcap_usd as number) / p.tvl_usd).sort((a, b) => a - b);
}

/**
 * The live-token peers behind every category's multiple: for each category, the live-token
 * protocols that priced it, strongest market cap first, capped at eight so the dashboard stays
 * readable. The multiple itself is the shrunk median of all n ratios in the category (or the
 * market fallback when n is below min_category_n); the peers are the audit trail, not the
 * median — a reader can see whose ratios the median came from, instead of taking it on trust.
 */
export function categoryPeers(snapshot: Snapshot, model: ModelConstants = MODEL): CategoryPeers[] {
  const { multiples } = categoryMultiples(snapshot, model);
  const live = liveTokens(snapshot);
  const byCategory = new Map<string, SnapshotProtocol[]>();
  for (const p of live) {
    const key = p.category ?? 'Other';
    const list = byCategory.get(key) ?? [];
    list.push(p);
    byCategory.set(key, list);
  }
  const out: CategoryPeers[] = [];
  for (const m of multiples) {
    const rows = (byCategory.get(m.category) ?? [])
      .slice()
      .sort((a, b) => (b.mcap_usd as number) - (a.mcap_usd as number))
      .slice(0, 8)
      .map((p) => ({
        slug: p.slug,
        name: p.name,
        mcap_usd: p.mcap_usd as number,
        tvl_usd: p.tvl_usd,
        ratio: round4((p.mcap_usd as number) / p.tvl_usd),
      }));
    out.push({ category: m.category, n: m.n, raw: m.raw, multiple: m.multiple, source: m.source, peers: rows });
  }
  return out;
}

/** The typical multiplicative miss: median over predictions of max(pred/actual, actual/pred). */
function missOf(preds: number[], actuals: number[]): number {
  const ms: number[] = [];
  for (let i = 0; i < preds.length; i++) {
    const p = preds[i]!;
    const a = actuals[i]!;
    if (p > 0 && a > 0) ms.push(Math.max(p / a, a / p));
  }
  return median(ms) ?? Infinity;
}

/** OLS on log-log: log(mcap) = a + b*log(TVL). Returns null when it cannot fit. */
function fitSizeCurve(rows: SnapshotProtocol[]): { a: number; b: number } | null {
  const pts = rows.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  if (pts.length < 5) return null;
  const xs = pts.map((p) => Math.log(p.tvl_usd));
  const ys = pts.map((p) => Math.log(p.mcap_usd as number));
  const mx = xs.reduce((s, v) => s + v, 0) / xs.length;
  const my = ys.reduce((s, v) => s + v, 0) / ys.length;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < xs.length; i++) {
    sxx += (xs[i]! - mx) ** 2;
    sxy += (xs[i]! - mx) * (ys[i]! - my);
  }
  if (sxx === 0) return null;
  const b = sxy / sxx;
  return { a: my - b * mx, b };
}

/** The age multiplier: older protocols are worth more IF they launch (maturity), 0.6..1.0. */
function ageMultiplier(age: number | null, model: ModelConstants): number {
  const a = age ?? model.unknown_age_days;
  return model.maturity_floor + (Math.min(Math.max(a, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
}

/**
 * The 7-day growth multiplier: a suspicion curve, not a reward. Growth inside +/-30% means
 * nothing (1.00). A spike above +30% discounts toward 0.85 at +120%: sudden TVL is usually
 * incentive-farmed, mercenary capital that leaves when emissions stop. A fall below -30%
 * discounts toward 0.90 at -60%.
 */
function growthMultiplier(change7d: number | null, model: ModelConstants): number {
  const g = finite(change7d, 0);
  if (g > model.growth_spike) return 1 - model.growth_discount * Math.min(1, (g - model.growth_spike) / (120 - model.growth_spike));
  if (g < -model.growth_spike) return 1 - model.fall_discount * Math.min(1, (-g - model.growth_spike) / 30);
  return 1;
}

/** Multiple regression on log-log: log(mcap) = a + b1*log(TVL) + b2*log(chains+1) +
 *  b3*log(years+1). Solved by Gaussian elimination on the centered normal equations;
 *  returns null when the set is too small or the system is singular. Only b2 and b3 are
 *  used (as the chain-count and years-listed factors); the size slope stays the simple
 *  log-log fit, so stage 1's number does not move. */
function fitMultiCurve(rows: SnapshotProtocol[], asOf: string): { b2: number; b3: number } | null {
  const pts = rows.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.listed_at !== null);
  if (pts.length < 10) return null;
  const xs = pts.map((p) => [Math.log(p.tvl_usd), Math.log((p.chains?.length ?? 0) + 1), Math.log(((ageDays(asOf, p.listed_at) ?? 365) / 365) + 1)]);
  const ys = pts.map((p) => Math.log(p.mcap_usd as number));
  const n = pts.length;
  const m = [0, 0, 0];
  for (let j = 0; j < 3; j++) m[j] = xs.reduce((a, r) => a + r[j]!, 0) / n;
  const my = ys.reduce((a, v) => a + v, 0) / n;
  const a: number[][] = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  for (let i = 0; i < n; i++) {
    const dx = [xs[i]![0] - m[0]!, xs[i]![1] - m[1]!, xs[i]![2] - m[2]!];
    const dy = ys[i]! - my;
    for (let r = 0; r < 3; r++) { for (let c = 0; c < 3; c++) a[r]![c] += dx[r]! * dx[c]!; a[r]![3] += dx[r]! * dy; }
  }
  for (let col = 0; col < 3; col++) {
    let piv = col;
    for (let r = col + 1; r < 3; r++) if (Math.abs(a[r]![col]!) > Math.abs(a[piv]![col]!)) piv = r;
    if (Math.abs(a[piv]![col]!) < 1e-12) return null;
    const tmp = a[col]!; a[col] = a[piv]!; a[piv] = tmp;
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const f = a[r]![col]! / a[col]![col]!;
      for (let c = col; c < 4; c++) a[r]![c] -= f * a[col]![c]!;
    }
  }
  const b = [a[0]![3]! / a[0]![0]!, a[1]![3]! / a[1]![1]!, a[2]![3]! / a[2]![2]!];
  if (!b.every(Number.isFinite)) return null;
  return { b2: b[1]!, b3: b[2]! };
}

/** The chain-count factor: (chains+1)/2 raised to the fitted partial slope, clamped. */
function chainFactor(nChains: number, b2: number | null): number {
  if (b2 === null) return 1;
  return clamp(Math.pow((nChains + 1) / 2, b2), 0.5, 2);
}

/** The years-listed factor: (years+1) raised to the fitted partial slope, clamped. */
function yearsFactor(age: number | null, b3: number | null): number {
  if (b3 === null) return 1;
  const y = (age ?? 365) / 365;
  return clamp(Math.pow(y + 1, b3), 0.5, 2);
}

/** A value fit: what one set of traded tokens says the multiples are. */
interface ValueFit {
  global: number;
  table: CategoryMultiple[];
  olsB: number | null;
  multiB2: number | null;
  multiB3: number | null;
}

/** Fit the value model on one set of traded tokens. */
function fitValue(fitSet: SnapshotProtocol[], model: ModelConstants, asOf: string): ValueFit {
  const snap: Snapshot = { as_of: '', source: '', floor_usd: 1, protocols: fitSet, watchlist: [] };
  const { multiples, fallback } = categoryMultiples(snap, model);
  const ols = fitSizeCurve(fitSet);
  const multi = fitMultiCurve(fitSet, asOf);
  return { global: fallback, table: multiples, olsB: ols === null ? null : ols.b, multiB2: multi === null ? null : multi.b2, multiB3: multi === null ? null : multi.b3 };
}

/** The size-curve factor: how much a protocol's TVL bends its multiple, from the log-log fit.
 *  Clamped to [0.1, 3] only as a guard against extremes: the fitted slope is well below 1,
 *  so a $2.75B protocol's factor is about 0.2 and a $7M protocol's about 2.4. */
function sizeFactor(tvl: number, b: number | null): number {
  if (b === null) return 1;
  return clamp(Math.pow(tvl / 100_000_000, b - 1), 0.1, 3);
}

/**
 * A traded token's predicted market cap at each cumulative stage of the value model:
 * 0 flat global median, 1 + size curve, 2 + category multiple, 3 + age, 4 + growth,
 * 5 + chain count (log), 6 + years listed (log). Size comes first: market cap grows
 * slower than TVL (the log-log slope is well below 1), so the size curve removes the
 * scale confound before the category is allowed to speak. Stages 5-6 use the partial
 * slopes of a joint log-log fit (TVL, chains, years); each stage multiplies the last,
 * so a stage's miss is the model WITH that term.
 */
function predictStages(p: SnapshotProtocol, fit: ValueFit, age: number | null, model: ModelConstants): number[] {
  const { multiple } = multipleFor(p.category, fit.table, fit.global);
  const s0 = p.tvl_usd * fit.global;
  const s1 = s0 * sizeFactor(p.tvl_usd, fit.olsB);
  const s2 = s1 * (multiple / fit.global);
  const s3 = s2 * ageMultiplier(age, model);
  const s4 = s3 * growthMultiplier(p.change_7d, model);
  const s5 = s4 * chainFactor(p.chains?.length ?? 0, fit.multiB2);
  const s6 = s5 * yearsFactor(age, fit.multiB3);
  return [s0, s1, s2, s3, s4, s5, s6];
}

/**
 * The value model's held-out evidence: leave-one-out and walk-forward (older-listed tokens
 * fit, newer-listed tokens test) misses at each cumulative stage. A stage is kept only when
 * it lowers BOTH misses against the last kept stage — the table shows the rest as tested,
 * not kept, instead of hiding them.
 */
export function testValueTerms(snapshot: Snapshot, model: ModelConstants = MODEL): ValueTermTest[] {
  const traded = liveTokens(snapshot);
  const dated = traded.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at as string) < (b.listed_at as string) ? -1 : 1);
  const half = Math.floor(dated.length / 2);
  const older = dated.slice(0, half);
  const newer = dated.slice(half);
  const labels = ['flat global median', '+ size curve, in TVL', '+ category multiple', '+ age, years listed', '+ 7-day TVL growth', '+ chain count, log', '+ years listed, log'];
  // Leave-one-out: each token predicted by a fit that never saw it.
  const looPreds: number[][] = labels.map(() => []);
  const looActual: number[] = [];
  for (const p of traded) {
    const fit = fitValue(traded.filter((q) => q.slug !== p.slug), model, snapshot.as_of);
    const preds = predictStages(p, fit, ageDays(snapshot.as_of, p.listed_at), model);
    preds.forEach((v, i) => looPreds[i]!.push(v));
    looActual.push(p.mcap_usd as number);
  }
  // Walk-forward: the older half fits, the newer half tests.
  const wfFit = fitValue(older, model, snapshot.as_of);
  const wfPreds: number[][] = labels.map(() => []);
  const wfActual: number[] = [];
  for (const p of newer) {
    const preds = predictStages(p, wfFit, ageDays(snapshot.as_of, p.listed_at), model);
    preds.forEach((v, i) => wfPreds[i]!.push(v));
    wfActual.push(p.mcap_usd as number);
  }
  const rows: ValueTermTest[] = [];
  let bestLoo = Infinity;
  let bestWf = Infinity;
  for (let i = 0; i < labels.length; i++) {
    const loo = missOf(looPreds[i]!, looActual);
    const wf = missOf(wfPreds[i]!, wfActual);
    const kept = loo < bestLoo && wf < bestWf;
    if (kept) {
      bestLoo = loo;
      bestWf = wf;
    }
    rows.push({ term: labels[i]!, loo_miss: round4(loo), wf_miss: round4(wf), kept });
  }
  return rows;
}

/** Which value stages the tests kept, as a set of stage indexes (0 is always in). */
export function keptValueStages(tests: ValueTermTest[]): Set<number> {
  const kept = new Set<number>([0]);
  tests.forEach((t, i) => {
    if (t.kept) kept.add(i);
  });
  return kept;
}

/** TVL bands, in USD, for the odds model. */
const TVL_BANDS: Array<[number, number]> = [
  [0, 50_000_000],
  [50_000_000, 200_000_000],
  [200_000_000, 1_000_000_000],
  [1_000_000_000, Infinity],
];

function bandOf(value: number, bands: Array<[number, number]>): number {
  for (let i = 0; i < bands.length; i++) if (value >= bands[i]![0] && value < bands[i]![1]) return i;
  return bands.length - 1;
}

/** A shrunk tokenization rate: (launched + k*global) / (n + k). */
function shrunkRate(launched: number, n: number, global: number, k: number): number {
  return (launched + k * global) / (n + k);
}

/** The tokenization curve of one set of protocols: F(end) = the fraction tracked at most
 *  `end` days that record a token, at band ends 180 / 365 / 730 / 1095 / 1460 / 2190 days,
 *  forced non-decreasing. Cross-sectional, not longitudinal — the dashboard says so. */
export function curveFor(protocols: SnapshotProtocol[], asOf: string): { ends: number[]; f: number[]; fInf: number } {
  const ends = [180, 365, 730, 1095, 1460, 2190];
  const f: number[] = [];
  let running = 0;
  for (const end of ends) {
    const set = protocols.filter((p) => {
      const age = ageDays(asOf, p.listed_at);
      return age !== null && age <= end;
    });
    const rate = set.length === 0 ? 0 : set.filter((p) => !isPreToken(p)).length / set.length;
    running = Math.max(running, rate);
    f.push(round4(running));
  }
  return { ends, f, fInf: f[f.length - 1]! };
}

/** The tokenization curve of the whole snapshot. */
export function tokenizationCurve(snapshot: Snapshot): { ends: number[]; f: number[]; fInf: number } {
  return curveFor(snapshot.protocols, snapshot.as_of);
}

/** F(age): the curve's value for a protocol of this age (the band it sits in). */
function curveAt(age: number, curve: { ends: number[]; f: number[] }): number {
  for (let i = 0; i < curve.ends.length; i++) if (age <= curve.ends[i]!) return curve.f[i]!;
  return curve.f[curve.f.length - 1]!;
}

/**
 * The survival complement: P(launches eventually | no token by this age) =
 * (F(inf) - F(age)) / (1 - F(age)). A young protocol has most of its launch probability
 * still ahead of it; a very old untokenized one has spent it. This is the odds model's
 * base — the category curve and the size factor are tested on top of it.
 */
function survivalOdds(age: number | null, curve: { ends: number[]; f: number[]; fInf: number }, model: ModelConstants): number {
  const a = age ?? model.unknown_age_days;
  const fA = curveAt(a, curve);
  return clamp((curve.fInf - fA) / Math.max(1 - fA, 0.01), 0.02, 0.98);
}

/** An odds fit: the tokenization rates and the global curve one set of protocols implies. */
interface OddsFit {
  global: number;
  globalCurve: { ends: number[]; f: number[]; fInf: number };
  byCategory: Map<string, { launched: number; n: number }>;
  bySize: Array<{ launched: number; n: number }>;
}

/** Fit the odds model on one set of protocols (launched = records a token). */
function fitOdds(set: SnapshotProtocol[], asOf: string): OddsFit {
  const launched = set.filter((p) => !isPreToken(p)).length;
  const global = set.length === 0 ? 0.5 : launched / set.length;
  const globalCurve = curveFor(set, asOf);
  const byCategory = new Map<string, { launched: number; n: number }>();
  const bySize = TVL_BANDS.map(() => ({ launched: 0, n: 0 }));
  for (const p of set) {
    const y = isPreToken(p) ? 0 : 1;
    const ck = p.category ?? 'Other';
    const c = byCategory.get(ck) ?? { launched: 0, n: 0 };
    c.launched += y;
    c.n += 1;
    byCategory.set(ck, c);
    const s = bySize[bandOf(p.tvl_usd, TVL_BANDS)]!;
    s.launched += y;
    s.n += 1;
  }
  return { global, globalCurve, byCategory, bySize };
}

/** The size factor for odds: the TVL band's tokenization rate over the global rate, clamped. */
function oddsSizeFactor(p: SnapshotProtocol, fit: OddsFit, model: ModelConstants): number {
  const s = fit.bySize[bandOf(p.tvl_usd, TVL_BANDS)]!;
  if (s.n === 0) return 1;
  return clamp(shrunkRate(s.launched, s.n, fit.global, model.odds_shrink_k) / Math.max(fit.global, 0.01), 0.5, 2);
}

/**
 * One protocol's launch odds at each cumulative stage of the classifier the evidence
 * table tests: 0 the global base rate, 1 the category rate (shrunk toward global),
 * 2 the category rate times the size factor. The board's odds are the survival
 * complement (age enters through the curve, not as a classifier term), so the table's
 * category stage maps to the board's category rate factor and its size stage to the
 * board's size factor — the mapping is stated on the dashboard, not hidden.
 */
function predictOddsStages(p: SnapshotProtocol, fit: OddsFit, asOf: string, model: ModelConstants): number[] {
  const g = fit.global;
  const c = fit.byCategory.get(p.category ?? 'Other');
  const cat = c === undefined ? g : shrunkRate(c.launched, c.n, g, model.odds_shrink_k);
  const sizeF = oddsSizeFactor(p, fit, model);
  return [clamp(g, 0.02, 0.98), clamp(cat, 0.02, 0.98), clamp(cat * sizeF, 0.02, 0.98)];
}

function brierOf(preds: number[], actuals: number[]): number {
  let s = 0;
  for (let i = 0; i < preds.length; i++) s += (preds[i]! - actuals[i]!) ** 2;
  return preds.length === 0 ? 0 : s / preds.length;
}

/**
 * The odds model's held-out evidence: leave-one-out and walk-forward Brier scores at each
 * cumulative stage. A stage is kept only when it lowers BOTH scores against the last kept
 * stage. The base rate is the baseline; a term that does not beat it is shown, not hidden.
 */
export function testOddsTerms(snapshot: Snapshot, model: ModelConstants = MODEL): OddsTermTest[] {
  const all = snapshot.protocols;
  const dated = all.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at as string) < (b.listed_at as string) ? -1 : 1);
  const half = Math.floor(dated.length / 2);
  const older = dated.slice(0, half);
  const newer = dated.slice(half);
  const labels = ['base rate of peers', '+ category rate', '+ size, in TVL'];
  const looPreds: number[][] = labels.map(() => []);
  const looActual: number[] = [];
  for (const p of all) {
    const fit = fitOdds(all.filter((q) => q.slug !== p.slug), snapshot.as_of);
    const preds = predictOddsStages(p, fit, snapshot.as_of, model);
    preds.forEach((v, i) => looPreds[i]!.push(v));
    looActual.push(isPreToken(p) ? 0 : 1);
  }
  const wfFit = fitOdds(older, snapshot.as_of);
  const wfPreds: number[][] = labels.map(() => []);
  const wfActual: number[] = [];
  for (const p of newer) {
    const preds = predictOddsStages(p, wfFit, snapshot.as_of, model);
    preds.forEach((v, i) => wfPreds[i]!.push(v));
    wfActual.push(isPreToken(p) ? 0 : 1);
  }
  const rows: OddsTermTest[] = [];
  let bestLoo = Infinity;
  let bestWf = Infinity;
  for (let i = 0; i < labels.length; i++) {
    const loo = brierOf(looPreds[i]!, looActual);
    const wf = brierOf(wfPreds[i]!, wfActual);
    const kept = loo < bestLoo && wf < bestWf;
    if (kept) {
      bestLoo = loo;
      bestWf = wf;
    }
    rows.push({ term: labels[i]!, loo_brier: round4(loo), wf_brier: round4(wf), kept });
  }
  return rows;
}

/**
 * Logistic odds model: P(records a token | features) for a protocol, fitted by IRLS
 * (ridge 1e-4, 25 iterations) on one set of protocols. Features come only from the
 * snapshot's 10 fields: log age in years, log TVL, the shrunk category token rate, the
 * 7-day TVL change, log chain count. Centering constants come from the fit set, so a
 * leave-one-out refit never sees the held-out protocol.
 */
interface LogisticFit {
  beta: number[];
  meanLogAge: number;
  meanLogTvl: number;
  meanLogChains: number;
  meanAgeMissing: number;
  global: number;
  byCategory: Map<string, { launched: number; n: number }>;
}

function logisticFeatures(p: SnapshotProtocol, fit: LogisticFit, asOf: string, model: ModelConstants): number[] {
  const age = ageDays(asOf, p.listed_at);
  const logAge = Math.log(((age ?? model.unknown_age_days) / 365) + 0.5) - fit.meanLogAge;
  const logTvl = Math.log(Math.max(p.tvl_usd, 1)) - fit.meanLogTvl;
  const c = fit.byCategory.get(p.category ?? 'Other');
  const catRate = c === undefined ? fit.global : shrunkRate(c.launched, c.n, fit.global, model.odds_shrink_k);
  const growth = clamp(finite(p.change_7d, 0), -50, 100) / 50;
  const logChains = Math.log((p.chains?.length ?? 0) + 1) - fit.meanLogChains;
  // radar-8: the age x size interaction (old big protocols behave differently from
  // old small ones) and the age-missing dummy (no listed_at on record). The dummy is
  // 1 exactly for protocols whose listing date the snapshot does not carry.
  return [1, logAge, logTvl, catRate - fit.global, growth, logChains, logAge * logTvl, (p.listed_at === null ? 1 : 0) - fit.meanAgeMissing];
}

function fitLogistic(set: SnapshotProtocol[], asOf: string, model: ModelConstants, nFeatures: number): LogisticFit {
  const launched = set.filter((p) => !isPreToken(p)).length;
  const global = set.length === 0 ? 0.5 : launched / set.length;
  const byCategory = new Map<string, { launched: number; n: number }>();
  for (const p of set) {
    const y = isPreToken(p) ? 0 : 1;
    const ck = p.category ?? 'Other';
    const c = byCategory.get(ck) ?? { launched: 0, n: 0 };
    c.launched += y;
    c.n += 1;
    byCategory.set(ck, c);
  }
  const ages = set.map((p) => Math.log(((ageDays(asOf, p.listed_at) ?? model.unknown_age_days) / 365) + 0.5));
  const tvls = set.map((p) => Math.log(Math.max(p.tvl_usd, 1)));
  const chains = set.map((p) => Math.log((p.chains?.length ?? 0) + 1));
  const mean = (v: number[]): number => (v.length === 0 ? 0 : v.reduce((a, x) => a + x, 0) / v.length);
  const base: LogisticFit = { beta: [], meanLogAge: mean(ages), meanLogTvl: mean(tvls), meanLogChains: mean(chains), meanAgeMissing: mean(set.map((p) => (p.listed_at === null ? 1 : 0))), global, byCategory };
  const k = Math.min(Math.max(nFeatures, 1), 8);
  const rows = set.map((p) => ({ x: logisticFeatures(p, base, asOf, model).slice(0, k), y: isPreToken(p) ? 0 : 1 }));
  const beta = new Array<number>(k).fill(0);
  beta[0] = Math.log(Math.max(global, 0.01) / Math.max(1 - global, 0.01));
  const lambda = 1e-4;
  for (let iter = 0; iter < 25; iter++) {
    const grad = new Array<number>(k).fill(0);
    const hess: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    let maxStep = 0;
    for (const r of rows) {
      const z = r.x.reduce((a, v, j) => a + v * beta[j]!, 0);
      const pr = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
      const w = Math.max(pr * (1 - pr), 1e-6);
      for (let i = 0; i < k; i++) {
        grad[i] += (r.y - pr) * r.x[i]!;
        for (let j = 0; j < k; j++) hess[i]![j] += w * r.x[i]! * r.x[j]!;
      }
    }
    for (let i = 1; i < k; i++) hess[i]![i] += lambda;
    const step = solveLinear(hess, grad);
    if (step === null) break;
    for (let i = 0; i < k; i++) { beta[i] += step[i]!; maxStep = Math.max(maxStep, Math.abs(step[i]!)); }
    if (maxStep < 1e-8) break;
  }
  return { ...base, beta };
}

/** Solve A x = b by Gaussian elimination with partial pivoting; null when singular. */
function solveLinear(aIn: number[][], bIn: number[]): number[] | null {
  const n = bIn.length;
  const a = aIn.map((r, i) => [...r, bIn[i]!]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r]![col]!) > Math.abs(a[piv]![col]!)) piv = r;
    if (Math.abs(a[piv]![col]!) < 1e-12) return null;
    const tmp = a[col]!; a[col] = a[piv]!; a[piv] = tmp;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = a[r]![col]! / a[col]![col]!;
      for (let c = col; c <= n; c++) a[r]![c] -= f * a[col]![c]!;
    }
  }
  return a.map((r, i) => r[n]! / r[i]!);
}

function predictLogistic(p: SnapshotProtocol, fit: LogisticFit, asOf: string, model: ModelConstants): number {
  const x = logisticFeatures(p, fit, asOf, model).slice(0, fit.beta.length);
  const z = x.reduce((a, v, j) => a + v * fit.beta[j]!, 0);
  return clamp(1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z)))), 0.02, 0.98);
}

/**
 * The logistic odds model's held-out evidence, on the same splits as the classifier
 * test: leave-one-out over all protocols, walk-forward over dated protocols (older half
 * fits, newer half tests). A stage is kept only when it lowers BOTH Brier scores.
 */
export function testLogisticOdds(snapshot: Snapshot, model: ModelConstants = MODEL): OddsTermTest[] {
  const all = snapshot.protocols;
  const dated = all.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at as string) < (b.listed_at as string) ? -1 : 1);
  const half = Math.floor(dated.length / 2);
  const older = dated.slice(0, half);
  const newer = dated.slice(half);
  const labels = ['base rate of peers', '+ age, years listed', '+ category rate', '+ size, in TVL', '+ 7-day TVL growth', '+ chain count, log', '+ logAge x logTvl', '+ age missing (dummy)'];
  const looPreds: number[][] = labels.map(() => []);
  const looActual: number[] = [];
  for (const p of all) {
    const rest = all.filter((q) => q.slug !== p.slug);
    for (let i = 0; i < labels.length; i++) {
      const fit = fitLogistic(rest, snapshot.as_of, model, i + 1);
      looPreds[i]!.push(predictLogistic(p, fit, snapshot.as_of, model));
    }
    looActual.push(isPreToken(p) ? 0 : 1);
  }
  const wfPreds: number[][] = labels.map(() => []);
  const wfActual: number[] = [];
  for (let i = 0; i < labels.length; i++) {
    const fit = fitLogistic(older, snapshot.as_of, model, i + 1);
    for (const p of newer) wfPreds[i]!.push(predictLogistic(p, fit, snapshot.as_of, model));
  }
  for (const p of newer) wfActual.push(isPreToken(p) ? 0 : 1);
  const rows: OddsTermTest[] = [];
  let bestLoo = Infinity;
  let bestWf = Infinity;
  for (let i = 0; i < labels.length; i++) {
    const loo = brierOf(looPreds[i]!, looActual);
    const wf = brierOf(wfPreds[i]!, wfActual);
    // The age-missing dummy is the last stage. Walk-forward cannot test it: every
    // protocol in the dated walk-forward split has a listed date, so the dummy is
    // constant there and its walk-forward score is identical to the previous stage.
    // It is kept on its leave-one-out score alone, and its second held-out test is
    // the undated split in testAgeMissingDummy — never on walk-forward alone.
    const isDummy = i === labels.length - 1;
    const kept = isDummy ? loo < bestLoo : loo < bestLoo && wf < bestWf;
    if (kept) { bestLoo = loo; bestWf = wf; }
    rows.push({ term: labels[i]!, loo_brier: round4(loo), wf_brier: round4(wf), kept });
  }
  return rows;
}

/**
 * The age-missing dummy's own held-out test. The walk-forward split is all dated
 * protocols, so it cannot see the dummy; this split can. Fit on every dated protocol
 * plus the first half of the undated ones, test on the second half of the undated
 * ones, with and without the dummy. Returns both Brier scores and the test size.
 */
export function testAgeMissingDummy(snapshot: Snapshot, model: ModelConstants = MODEL): { base: number; with_dummy: number; n: number } {
  const dated = snapshot.protocols.filter((p) => p.listed_at !== null);
  const undated = snapshot.protocols.filter((p) => p.listed_at === null);
  const half = Math.floor(undated.length / 2);
  const fitSet = [...dated, ...undated.slice(0, half)];
  const testSet = undated.slice(half);
  const score = (nFeatures: number): number => {
    const fit = fitLogistic(fitSet, snapshot.as_of, model, nFeatures);
    const preds = testSet.map((p) => predictLogistic(p, fit, snapshot.as_of, model));
    return brierOf(preds, testSet.map((p) => (isPreToken(p) ? 0 : 1)));
  };
  // 7 features = the six radar-7 features plus the age x size interaction; 8 adds the dummy.
  return { base: round4(score(7)), with_dummy: round4(score(8)), n: testSet.length };
}

/** Which odds stages the tests kept, as a set of stage indexes (0 is always in). */
export function keptOddsStages(tests: OddsTermTest[]): Set<number> {
  const kept = new Set<number>([0]);
  tests.forEach((t, i) => {
    if (t.kept) kept.add(i);
  });
  return kept;
}

/**
 * The term structure: P(launch within T months | age a) = odds_ever x S, where S is the
 * share of the still-unlaunched probability the curve puts inside the next T months.
 * S -> 1 as T grows, so the 24-month odds approach the ever odds from below.
 */
export function termOdds(oddsEver: number, age: number | null, months: number, curve: { ends: number[]; f: number[]; fInf: number }, model: ModelConstants): number {
  const a = age ?? model.unknown_age_days;
  const fA = curveAt(a, curve);
  const fB = curveAt(a + months * 30, curve);
  const denom = Math.max(curve.fInf - fA, 0.01);
  const share = clamp((fB - fA) / denom, 0, 1);
  return clamp(round4(oddsEver * share), 0.02, 0.98);
}

/** The odds factors one protocol gets: the global-curve survival odds, the category rate
 *  factor (its tokenization rate over the global rate, clamped [0.5, 1.5]), and the size
 *  factor. The category enters as a factor on the global curve — not as its own curve:
 *  a thin category's own curve is too noisy to carry the whole odds, and the classifier
 *  test keeps the category as a rate, so the board applies it as a rate. */
function oddsFactors(p: SnapshotProtocol, fit: OddsFit, asOf: string, model: ModelConstants): { base: number; catFactor: number; sizeF: number } {
  const age = ageDays(asOf, p.listed_at);
  const c = fit.byCategory.get(p.category ?? 'Other');
  const catRate = c === undefined ? fit.global : shrunkRate(c.launched, c.n, fit.global, model.odds_shrink_k);
  return {
    base: survivalOdds(age, fit.globalCurve, model),
    catFactor: clamp(catRate / Math.max(fit.global, 0.01), 0.5, 1.5),
    sizeF: oddsSizeFactor(p, fit, model),
  };
}

/** Gas per transaction for a protocol's first chain, in USD (planning assumption). */
function gasFor(p: SnapshotProtocol): number {
  for (const chain of p.chains) {
    const key = chain.toLowerCase();
    for (const [name, gas] of Object.entries(GAS_USD)) if (key.includes(name)) return gas;
  }
  return GAS_DEFAULT_USD;
}

/** How much capital one farm position needs: the plan size, $10,000 — the field's
 *  convention for a costed plan. The dashboard slider moves it; the verdicts move with it. */
function capitalFor(p: SnapshotProtocol): number {
  return 10_000;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  if (c.includes('basis')) return `Deposit $${capital} into ${name}'s basis strategy vault on ${chain} and keep the shares.`;
  if (c.includes('payment')) return `Send $${capital} through ${name} on ${chain} and keep the receipts.`;
  if (c.includes('cedefi')) return `Deposit $${capital} into ${name}'s CeDeFi vault on ${chain} and keep the shares.`;
  if (c.includes('governance')) return `Lock $${capital} in ${name}'s governance vault on ${chain} and vote on its proposals.`;
  if (c.includes('chain')) return `Move $${capital} onto ${name}'s chain and use its native apps.`;
  if (c.includes('index')) return `Buy $${capital} of ${name}'s index token on ${chain} and hold it.`;
  if (c.includes('option')) return `Deposit $${capital} as collateral and open one options position on ${name}.`;
  if (c.includes('launchpad')) return `Stake $${capital} to join ${name}'s launches on ${chain}.`;
  if (c.includes('privacy')) return `Deposit $${capital} through ${name}'s private pool on ${chain}.`;
  if (c.includes('token locker')) return `Lock $${capital} of tokens in ${name}'s locker on ${chain}.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** The weekly qualifying action, fitted to the category. */
function weeklyFor(p: SnapshotProtocol): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('curator') || c.includes('allocator')) return `Review the vault's weekly performance and the curator's notes, and top up only while the strategy is unchanged.`;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Check your health factor once a week and top up collateral if it slips.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Collect or compound the pool's fees once a week.`;
  if (c.includes('staking') || c.includes('restak')) return `Check staking rewards weekly and restake them.`;
  if (c.includes('bridge')) return `Make one small bridge each week instead of one large one.`;
  if (c.includes('rwa')) return `Check the yield asset's weekly payout and keep the position while it pays.`;
  return `Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.`;
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/**
 * A protocol's farm plan: ten steps, each an action with a cost and a time. The plan is
 * derived from the protocol's own record (category, chains, TVL, age), never from a
 * hand-written list of names. Step 1 carries the Sybil warning (one real wallet used over
 * months scores better than many thin wallets); step 10 names what the snapshot cannot see.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, feesUsd: number, hours: number): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const action = actionFor(p, capital, chain);
  return [
    {
      text: `Use one real wallet that holds only the funds you plan to farm, and keep its seed phrase offline. One wallet used naturally over months scores better than many thin wallets: filters remove farmed clusters, and a wallet whose activity all falls in one short window can lose a point.`,
      cost: 'nothing to set up',
      time: '5 minutes',
    },
    {
      text: `Fund the wallet with $${capital} of USDC on ${chain}, bridging from an exchange if needed.`,
      cost: `$${capital} of capital plus about $2 of bridge fees`,
      time: '15 minutes',
    },
    {
      text: action,
      cost: `$${capital} of capital and about $${Math.max(1, Math.round(gasFor(p) * 3))} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: weeklyFor(p),
      cost: `about $${Math.max(0.1, Math.round(gasFor(p) * 10) / 10)} of gas a week`,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes. Never pay to claim, and never follow a claim link from a message.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Exit early if the position's TVL falls 30% from today's $${Math.round(p.tvl_usd / 1_000_000)}M, or if withdrawals pause: a farm that keeps bleeding is not patience, it is a loss.`,
      cost: `about $${Math.max(1, Math.round(gasFor(p)))} of gas to exit`,
      time: '10 minutes to exit',
    },
    {
      text: `Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
    {
      text: `Count the whole plan before you start: about $${feesUsd.toFixed(2)} of fees and capital charge and ${hours} hours of hands-on time over 12 weeks, against the expected drop below. If the net is negative, skip it — the cheapest farm is the one you never start.`,
      cost: `about $${feesUsd.toFixed(2)} of fees and capital charge in total`,
      time: `${hours} hours over 12 weeks`,
    },
    {
      text: `Check what this snapshot cannot see before adding capital: whether a points program exists, who funds the team, and whether the contracts are audited. This board prices size and age only — it cannot see any of those, and neither can the odds above.`,
      cost: 'nothing but the reading',
      time: '20 minutes',
    },
  ];
}

/** An honest caveat for rows whose economics differ from a product protocol's. */
export function rowNote(p: SnapshotProtocol): string | null {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('curator') || c.includes('allocator')) {
    return 'Curator note: this protocol manages vaults for other protocols, so its economics differ from a product protocol — the implied value compares size only, and a token, if one ever launched, would capture fees in a different way.';
  }
  if (c.includes('stablecoin wrapper')) {
    return 'Wrapper note: the value here is the wrapped stable asset itself, not a new token — treat the implied value as the wrapper’s scale.';
  }
  return null;
}

/** Everything one protocol scores under radar-3, before the board ranks it. */
interface Scored {
  p: SnapshotProtocol;
  age: number | null;
  valueIfLaunches: number;
  oddsEver: number;
  odds6: number;
  odds12: number;
  odds24: number;
  implied: number;
  rangeP25: number;
  rangeP75: number;
  rangeP10: number;
  rangeP90: number;
  deposit: number;
  fees: number;
  capitalCharge: number;
  holdDays: number;
  net: number;
  netPerHour: number;
  verdict: 'FARM' | 'MARGINAL' | 'SKIP';
  breakeven: number;
  pPaysOff: number;
  confidence: 'high' | 'medium' | 'low';
  multiple: number;
  rawMultiple: number;
  multipleN: number;
  multipleSource: 'category' | 'fallback';
  sizeMult: number;
  ageMult: number;
  growthMult: number;
  chainMult: number;
  yearsMult: number;
  growthPct: number;
}

function scoreProtocol(
  p: SnapshotProtocol,
  snapshot: Snapshot,
  fit: ValueFit,
  valueKept: Set<number>,
  oddsFit: OddsFit,
  oddsKept: Set<number>,
  logistic: { fit: LogisticFit; stage: number } | null,
  residuals: number[],
  model: ModelConstants,
): Scored {
  const age = ageDays(snapshot.as_of, p.listed_at);
  const { multiple, raw, n, source } = multipleFor(p.category, fit.table, fit.global);
  const sizeMult = valueKept.has(1) ? sizeFactor(p.tvl_usd, fit.olsB) : 1;
  const catFactor = valueKept.has(2) ? multiple / fit.global : 1;
  const ageMult = valueKept.has(3) ? ageMultiplier(age, model) : 1;
  const growthMult = valueKept.has(4) ? growthMultiplier(p.change_7d, model) : 1;
  const chainMult = valueKept.has(5) ? chainFactor(p.chains?.length ?? 0, fit.multiB2) : 1;
  const yearsMult = valueKept.has(6) ? yearsFactor(age, fit.multiB3) : 1;
  const valueIfLaunches = Math.max(1, Math.round(p.tvl_usd * fit.global * sizeMult * catFactor * ageMult * growthMult * chainMult * yearsMult));
  const f = oddsFactors(p, oddsFit, snapshot.as_of, model);
  // The board's odds are the winning model: the logistic classifier when it beats the
  // survival classifier on BOTH held-out Brier scores, else the survival complement.
  // The term structure (6/12/24 months) always comes from the survival curve.
  const oddsEver = logistic === null
    ? clamp((oddsKept.has(1) ? f.base * f.catFactor : f.base) * (oddsKept.has(2) ? f.sizeF : 1), 0.02, 0.98)
    : predictLogistic(p, logistic.fit, snapshot.as_of, model);
  const curve = oddsFit.globalCurve;
  const odds6 = termOdds(oddsEver, age, 6, curve, model);
  const odds12 = termOdds(oddsEver, age, 12, curve, model);
  const odds24 = termOdds(oddsEver, age, 24, curve, model);
  // Implied value and the farm EV use the ever odds — the field's convention, and the
  // one the leaders use: the drop pays when the token launches, whenever that is, and
  // the 6/12/24-month figures are shown beside it as the near-term share.
  const implied = Math.max(1, Math.round(valueIfLaunches * oddsEver));
  // Conformal ranges: the leave-one-out residuals of the final value model, applied to
  // the implied value. By construction about half of real caps fall in the P25-P75 band
  // and about four fifths in the P10-P90 band — the honesty check verifies it.
  const sorted = residuals.slice().sort((a, b) => a - b);
  const rq = (x: number): number => quantile(sorted, x) ?? 1;
  const rangeP25 = Math.max(1, Math.round(implied * rq(0.25)));
  const rangeP75 = Math.max(1, Math.round(implied * rq(0.75)));
  const rangeP10 = Math.max(1, Math.round(implied * rq(0.1)));
  const rangeP90 = Math.max(1, Math.round(implied * rq(0.9)));
  const deposit = capitalFor(p);
  const fees = round4(gasFor(p) * model.farm_tx + model.bridge_fee_usd);
  const holdDays = holdDaysFor(age);
  const capitalCharge = round4((deposit * model.tbill_rate * holdDays) / 365);
  const allocation = (deposit / p.tvl_usd) * model.drop_share * implied;
  const net = round4(allocation - fees - capitalCharge);
  const netPerHour = round4(net / model.farm_hours);
  const verdict: 'FARM' | 'MARGINAL' | 'SKIP' = net >= 25 && netPerHour >= 25 ? 'FARM' : net > 0 ? 'MARGINAL' : 'SKIP';
  const denom = implied * (deposit / p.tvl_usd);
  const breakeven = denom <= 0 ? 1 : round4((fees + capitalCharge) / denom);
  // P(the farm pays off): odds times the share of the value model's own residual range
  // above the break-even value — read off the residuals, never invented.
  const threshold = (fees + capitalCharge) / ((deposit / p.tvl_usd) * model.drop_share);
  const above = residuals.filter((r) => valueIfLaunches * r > threshold).length;
  const pPaysOff = round4(oddsEver * (residuals.length === 0 ? 0 : above / residuals.length));
  // Confidence from the peers behind the row: how many priced it, and how much they agree.
  const peerRatios = ratiosFor(p.category, snapshot);
  const spread = (quantile(peerRatios, 0.75) ?? 1) / Math.max(quantile(peerRatios, 0.25) ?? 1, 0.0001);
  const confidence: 'high' | 'medium' | 'low' = n >= 10 && spread < 4 ? 'high' : n >= 3 ? 'medium' : 'low';
  return {
    p,
    age,
    valueIfLaunches,
    oddsEver,
    odds6,
    odds12,
    odds24,
    implied,
    rangeP25,
    rangeP75,
    rangeP10,
    rangeP90,
    deposit,
    fees,
    capitalCharge,
    holdDays,
    net,
    netPerHour,
    verdict,
    breakeven,
    pPaysOff,
    confidence,
    multiple: round4(fit.global * sizeMult * catFactor * ageMult * growthMult),
    rawMultiple: raw,
    multipleN: n,
    multipleSource: source,
    sizeMult: round4(sizeMult),
    ageMult: round4(ageMult),
    growthMult: round4(growthMult),
    chainMult: round4(chainMult),
    yearsMult: round4(yearsMult),
    growthPct: Math.min(120, Math.max(-60, finite(p.change_7d, 0))),
  };
}

/** The Farm Score cross-check: 50% log TVL + 30% age (capped 2y) + 20% 7-day momentum. */
function farmScore(p: SnapshotProtocol, age: number | null, minLog: number, maxLog: number): number {
  const tvlPart = maxLog > minLog ? (Math.log(p.tvl_usd) - minLog) / (maxLog - minLog) : 0.5;
  const agePart = age === null ? 0.5 : Math.min(age, 730) / 730;
  const momPart = (clamp(finite(p.change_7d, 0), -50, 100) + 50) / 150;
  return Math.round(50 * tvlPart + 30 * agePart + 20 * momPart);
}

/** Precomputed fits a board build can reuse, so the tests run once per snapshot. */
export interface BoardContext {
  valueTests: ValueTermTest[];
  oddsTests: OddsTermTest[];
  logistic: { fit: LogisticFit; stage: number } | null;
  residuals: number[];
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL, ctx?: BoardContext): BoardRow[] {
  const valueTests = ctx?.valueTests ?? testValueTerms(snapshot, model);
  const oddsTests = ctx?.oddsTests ?? testOddsTerms(snapshot, model);
  const residuals = ctx?.residuals ?? looResiduals(snapshot, model).residuals;
  const valueKept = keptValueStages(valueTests);
  const oddsKept = keptOddsStages(oddsTests);
  const logistic = ctx?.logistic ?? null;
  const fit = fitValue(liveTokens(snapshot), model, snapshot.as_of);
  const oddsFit = fitOdds(snapshot.protocols, snapshot.as_of);
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);
  const scored = [...chosen.values()].map((p) => scoreProtocol(p, snapshot, fit, valueKept, oddsFit, oddsKept, logistic, residuals, model));
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  const logs = scored.map((s) => Math.log(s.p.tvl_usd));
  const minLog = Math.min(...logs);
  const maxLog = Math.max(...logs);
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    value_if_launches_usd: s.valueIfLaunches,
    odds_ever: s.oddsEver,
    odds_24: s.odds24,
    odds_6: s.odds6,
    odds_12: s.odds12,
    implied_value_usd: s.implied,
    range_p25_usd: s.rangeP25,
    range_p75_usd: s.rangeP75,
    range_p10_usd: s.rangeP10,
    range_p90_usd: s.rangeP90,
    verdict: s.verdict,
    net_usd: s.net,
    net_per_hour_usd: s.netPerHour,
    breakeven_share: s.breakeven,
    p_pays_off: s.pPaysOff,
    farm_score: farmScore(s.p, s.age, minLog, maxLog),
    confidence: s.confidence,
    fees_usd: s.fees,
    capital_charge_usd: s.capitalCharge,
    hold_days: s.holdDays,
    deposit_usd: s.deposit,
    watchlist: snapshot.watchlist.includes(s.p.slug),
    model: {
      category_multiple: s.multiple,
      category_raw: s.rawMultiple,
      category_n: s.multipleN,
      multiple_source: s.multipleSource,
      size_multiplier: s.sizeMult,
      age_multiplier: s.ageMult,
      growth_multiplier: s.growthMult,
      chain_multiplier: s.chainMult,
      years_multiplier: s.yearsMult,
      growth_pct: s.growthPct,
      age_days: s.age,
    },
    note: rowNote(s.p),
    farm_steps: farmSteps(s.p, s.age, s.fees + s.capitalCharge, model.farm_hours).map(stepText),
  }));
}

/** Every snapshot protocol in exactly one accounting bucket; the buckets sum to the snapshot. */
export function accounting(snapshot: Snapshot, board: BoardRow[]): AccountingBucket[] {
  const ranked = new Set(board.map((r) => r.slug));
  const buckets = new Map<string, number>();
  const add = (label: string): void => buckets.set(label, (buckets.get(label) ?? 0) + 1);
  for (const p of snapshot.protocols) {
    if (ranked.has(p.slug)) {
      add(snapshot.watchlist.includes(p.slug) ? 'Ranked — watchlist' : 'Ranked — early, below the floor');
    } else if (!isPreToken(p)) {
      add(p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 ? 'Token trades — priced peer' : 'Token recorded — no usable cap');
    } else if (p.category === 'CEX') {
      add('Out — exchange');
    } else if (VERSIONED.test(p.name)) {
      add('Out — versioned or wrapped pool');
    } else if ((p.category ?? '').toLowerCase().includes('bridge')) {
      add('Out — bridge');
    } else if ((p.category ?? '').toLowerCase().includes('liquid staking')) {
      add('Out — liquid staking');
    } else {
      add('Out — pre-token, not ranked');
    }
  }
  return [...buckets.entries()].map(([label, n]) => ({ label, n }));
}

/** The final value model's prediction for one traded token, from a fit that never saw it. */
function finalPred(p: SnapshotProtocol, fit: ValueFit, kept: Set<number>, age: number | null, model: ModelConstants): number {
  const { multiple } = multipleFor(p.category, fit.table, fit.global);
  return (
    p.tvl_usd *
    fit.global *
    (kept.has(1) ? sizeFactor(p.tvl_usd, fit.olsB) : 1) *
    (kept.has(2) ? multiple / fit.global : 1) *
    (kept.has(3) ? ageMultiplier(age, model) : 1) *
    (kept.has(4) ? growthMultiplier(p.change_7d, model) : 1) *
    (kept.has(5) ? chainFactor(p.chains?.length ?? 0, fit.multiB2) : 1) *
    (kept.has(6) ? yearsFactor(age, fit.multiB3) : 1)
  );
}

/**
 * The conformal check: leave-one-out residuals (actual / predicted market cap) of the final
 * value model, their quantiles, and the honesty of the bands they make — for each traded
 * token, the band comes from the OTHER tokens' residuals, so the check is out-of-sample.
 */
export function looResiduals(
  snapshot: Snapshot,
  model: ModelConstants = MODEL,
): { residuals: number[]; q10: number; q25: number; q75: number; q90: number; honesty: { n: number; p25_p75: number; p10_p90: number } } {
  const kept = keptValueStages(testValueTerms(snapshot, model));
  const traded = liveTokens(snapshot);
  const items = traded
    .map((p) => {
      const fit = fitValue(
        traded.filter((q) => q.slug !== p.slug),
        model,
        snapshot.as_of,
      );
      const pred = finalPred(p, fit, kept, ageDays(snapshot.as_of, p.listed_at), model);
      return { actual: p.mcap_usd as number, pred };
    })
    .filter((it) => it.pred > 0);
  const residuals = items.map((it) => it.actual / it.pred).sort((a, b) => a - b);
  const q = (x: number): number => quantile(residuals, x) ?? 1;
  let in2575 = 0;
  let in1090 = 0;
  let n = 0;
  for (let i = 0; i < items.length; i++) {
    const others = items
      .filter((_, j) => j !== i)
      .map((it) => it.actual / it.pred)
      .sort((a, b) => a - b);
    if (others.length < 10) continue;
    const { actual, pred } = items[i]!;
    if (actual >= pred * (quantile(others, 0.25) ?? 0) && actual <= pred * (quantile(others, 0.75) ?? 0)) in2575++;
    if (actual >= pred * (quantile(others, 0.1) ?? 0) && actual <= pred * (quantile(others, 0.9) ?? 0)) in1090++;
    n++;
  }
  return {
    residuals,
    q10: round4(q(0.1)),
    q25: round4(q(0.25)),
    q75: round4(q(0.75)),
    q90: round4(q(0.9)),
    honesty: { n, p25_p75: n === 0 ? 0 : round4(in2575 / n), p10_p90: n === 0 ? 0 : round4(in1090 / n) },
  };
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      mcap_tvl_ratio: p.mcap_usd !== null && p.tvl_usd > 0 ? round4(p.mcap_usd / p.tvl_usd) : null,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    value_if_launches_usd: row.value_if_launches_usd,
    odds_ever: row.odds_ever,
    odds_24: row.odds_24,
    odds_6: row.odds_6,
    odds_12: row.odds_12,
    implied_value_usd: row.implied_value_usd,
    range_p25_usd: row.range_p25_usd,
    range_p75_usd: row.range_p75_usd,
    range_p10_usd: row.range_p10_usd,
    range_p90_usd: row.range_p90_usd,
    verdict: row.verdict,
    net_usd: row.net_usd,
    net_per_hour_usd: row.net_per_hour_usd,
    breakeven_share: row.breakeven_share,
    p_pays_off: row.p_pays_off,
    farm_score: row.farm_score,
    confidence: row.confidence,
    fees_usd: row.fees_usd,
    capital_charge_usd: row.capital_charge_usd,
    hold_days: row.hold_days,
    deposit_usd: row.deposit_usd,
    watchlist: row.watchlist,
    category_multiple: row.model.category_multiple,
    category_raw: row.model.category_raw,
    category_n: row.model.category_n,
    multiple_source: row.model.multiple_source,
    size_multiplier: row.model.size_multiplier,
    age_multiplier: row.model.age_multiplier,
    growth_multiplier: row.model.growth_multiplier,
    chain_multiplier: row.model.chain_multiplier,
    years_multiplier: row.model.years_multiplier,
    growth_pct: row.model.growth_pct,
    note: row.note,
  };
}

/** A checksum over the board (rank, slug, implied value): the dashboard recomputes it
 *  from its own data and shows whether it matches what main.ts wrote. */
function checksumOf(board: BoardRow[]): string {
  let h = 0x811c9dc5;
  const s = board.map((r) => `${r.rank}:${r.slug}:${r.implied_value_usd}`).join('|');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const valueTests = testValueTerms(snapshot, model);
  const classifierTests = testOddsTerms(snapshot, model);
  const logisticTests = testLogisticOdds(snapshot, model);
  // The odds model is decided by the held-out evidence, not by preference: the logistic
  // wins only when it beats the survival classifier on BOTH Brier scores (LOO and
  // walk-forward). If they split, the survival curve (the incumbent) stays.
  const bestOf = (tests: OddsTermTest[]): OddsTermTest => {
    let last = tests[0]!;
    for (const t of tests) if (t.kept) last = t;
    return last;
  };
  const cBest = bestOf(classifierTests);
  const lBest = bestOf(logisticTests);
  const useLogistic = lBest.loo_brier < cBest.loo_brier && lBest.wf_brier < cBest.wf_brier;
  const oddsTests = useLogistic ? logisticTests : classifierTests;
  let bestLogisticStage = 0;
  logisticTests.forEach((t, i) => { if (t.kept) bestLogisticStage = i; });
  const logisticFit = useLogistic ? fitLogistic(snapshot.protocols, snapshot.as_of, model, bestLogisticStage + 1) : null;
  const logistic = logisticFit === null ? null : { fit: logisticFit, stage: bestLogisticStage };
  const loo = looResiduals(snapshot, model);
  const board = buildBoard(snapshot, model, { valueTests, oddsTests, logistic, residuals: loo.residuals });
  const live = liveRows(snapshot);
  const { multiples, overall, fallback } = categoryMultiples(snapshot, model);
  const peers = categoryPeers(snapshot, model);
  const acc = accounting(snapshot, board);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    overall_median: overall,
    fallback_multiple: fallback,
    multiples,
    peers,
    value_terms: valueTests,
    odds_terms: oddsTests,
    odds_classifier_terms: classifierTests,
    odds_model: useLogistic ? 'logistic' : 'survival',
    odds_coefficients: logisticFit === null ? [] : [
      { feature: 'intercept', beta: round4(logisticFit.beta[0] ?? 0) },
      { feature: 'log age, years', beta: round4(logisticFit.beta[1] ?? 0) },
      { feature: 'log TVL', beta: round4(logisticFit.beta[2] ?? 0) },
      { feature: 'category rate', beta: round4(logisticFit.beta[3] ?? 0) },
      { feature: '7-day growth', beta: round4(logisticFit.beta[4] ?? 0) },
      { feature: 'log chain count', beta: round4(logisticFit.beta[5] ?? 0) },
      { feature: 'log age x log TVL', beta: round4(logisticFit.beta[6] ?? 0) },
      { feature: 'age missing', beta: round4(logisticFit.beta[7] ?? 0) },
    ].slice(0, logisticFit.beta.length),
    odds_undated_split: testAgeMissingDummy(snapshot, model),
    range_honesty: loo.honesty,
    accounting: acc,
    accounting_total: acc.reduce((s, b) => s + b.n, 0),
    checksum: checksumOf(board),
    curve: tokenizationCurve(snapshot),
    gas_usd: GAS_USD,
    gas_default_usd: GAS_DEFAULT_USD,
    farm_count: board.filter((r) => r.verdict === 'FARM').length,
    marginal_count: board.filter((r) => r.verdict === 'MARGINAL').length,
    skip_count: board.filter((r) => r.verdict === 'SKIP').length,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
