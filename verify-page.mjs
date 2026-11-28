// Verify the in-page farm plan + verdict numbers match board.json at the default scenario.
// Usage: node verify-page.mjs <detail-dom.html> <out-dir> [slug]
// Default slug: steakhouse-financial (the detail row the screenshots use).
// Expected strings are computed from the row itself, never hardcoded: a model change
// that moves the row's numbers must not fail this check for showing the new numbers.
import fs from 'fs';
const html = fs.readFileSync(process.argv[2], 'utf8');
const b = JSON.parse(fs.readFileSync(process.argv[3] + '/board.json', 'utf8'));
const slug = process.argv[4] || 'steakhouse-financial';
const row = b.rows.find((r) => r.slug === slug);
if (!row) {
  console.error('no board row for slug', slug);
  process.exit(1);
}
const unesc = (s) => s.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const liRe = /<li><b>([\s\S]*?)<\/b><span class="cost">([\s\S]*?)<\/span><\/li>/g;
const rendered = [];
let m;
while ((m = liRe.exec(html)) !== null) rendered.push(unesc(m[1]) + unesc(m[2]));
console.log('detail row:', row.name, '(rank ' + row.rank + ') | rendered steps:', rendered.length, '| board steps:', row.farm_steps.length);
let ok = 0;
for (let i = 0; i < Math.min(rendered.length, row.farm_steps.length); i++) {
  if (rendered[i] === row.farm_steps[i]) ok++;
  else console.log('MISMATCH step', i + 1, '\n  page :', rendered[i].slice(0, 140), '\n  board:', row.farm_steps[i].slice(0, 140));
}
console.log('steps identical:', ok + '/' + row.farm_steps.length);
const has = (s) => (html.includes(s) ? 'yes' : 'NO');
const netStr = '$' + row.net_usd.toFixed(2);
const implStr = '$' + (row.implied_value_usd / 1e6).toFixed(1) + 'M';
console.log('detail shows net ' + netStr + ':', has(netStr));
console.log('detail shows capital charge $' + row.capital_charge_usd.toFixed(2) + ':', has('$' + row.capital_charge_usd.toFixed(2)));
console.log('detail shows fees $' + row.fees_usd.toFixed(2) + ':', has('$' + row.fees_usd.toFixed(2)));
console.log('detail shows odds ' + Math.round(row.odds_ever * 100) + '%:', has(Math.round(row.odds_ever * 100) + '%'));
console.log('detail shows implied ' + implStr + ':', has(implStr));
console.log('detail shows chain multiplier x' + row.model.chain_multiplier.toFixed(3) + ':', has('x' + row.model.chain_multiplier.toFixed(3)));
