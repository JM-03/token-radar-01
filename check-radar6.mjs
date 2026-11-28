// Quick check of a built radar output: version, value-term table, top rows, verdicts.
import fs from 'fs';
const src = fs.readFileSync('out/data.js', 'utf8');
const json = src.replace(/^window\.RADAR=/, '').replace(/;\s*$/, '');
const R = JSON.parse(json);
console.log('model_version:', R.model_version, '| cap_vs_global:', R.model.category_cap_vs_global, '| overall:', R.overall_median);
R.value_terms.forEach((t) => console.log(' ', t.term, 'LOO', t.loo_miss, 'WF', t.wf_miss, t.kept ? 'KEPT' : ''));
console.log('top 5:');
R.rows.slice(0, 5).forEach((r) =>
  console.log(' ', r.rank, r.name, 'impl $' + (r.implied_value_usd / 1e6).toFixed(1) + 'M', 'if-launch $' + (r.value_if_launches_usd / 1e6).toFixed(1) + 'M', 'odds ' + Math.round(r.odds_ever * 100) + '%', r.verdict),
);
const st = R.rows.find((r) => r.slug === 'steakhouse-financial');
console.log('Steakhouse: rank', st.rank, 'if-launch $' + (st.value_if_launches_usd / 1e6).toFixed(1) + 'M', 'impl $' + (st.implied_value_usd / 1e6).toFixed(1) + 'M', 'cat_mult', st.category_multiple);
console.log(
  'verdicts:',
  R.rows.filter((r) => r.verdict === 'FARM').length,
  'FARM /',
  R.rows.filter((r) => r.verdict === 'MARGINAL').length,
  'MARGINAL /',
  R.rows.filter((r) => r.verdict === 'SKIP').length,
  'SKIP',
);
console.log('range_honesty:', JSON.stringify(R.range_honesty));
console.log('total implied $' + (R.rows.reduce((s, r) => s + r.implied_value_usd, 0) / 1e9).toFixed(2) + 'B');
