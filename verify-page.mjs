// Verify the in-page farm plan + verdict numbers match board.json at the default scenario.
// Usage: node verify-page.mjs <detail-dom.html> <out-dir>
import fs from 'fs';
const html = fs.readFileSync(process.argv[2], 'utf8');
const b = JSON.parse(fs.readFileSync(process.argv[3] + '/board.json', 'utf8'));
const r1 = b.rows[0];
const unesc = (s) => s.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const liRe = /<li><b>([\s\S]*?)<\/b><span class="cost">([\s\S]*?)<\/span><\/li>/g;
const rendered = [];
let m;
while ((m = liRe.exec(html)) !== null) rendered.push(unesc(m[1]) + unesc(m[2]));
console.log('rendered steps:', rendered.length, '| board steps:', r1.farm_steps.length);
let ok = 0;
for (let i = 0; i < Math.min(rendered.length, r1.farm_steps.length); i++) {
  if (rendered[i] === r1.farm_steps[i]) ok++;
  else console.log('MISMATCH step', i + 1, '\n  page :', rendered[i].slice(0, 140), '\n  board:', r1.farm_steps[i].slice(0, 140));
}
console.log('steps identical:', ok + '/' + r1.farm_steps.length);
const has = (s) => (html.includes(s) ? 'yes' : 'NO');
console.log('detail shows net $-31.64:', has('$-31.64'));
console.log('detail shows capital charge $41.10:', has('$41.10'));
console.log('detail shows fees $2.85:', has('$2.85'));
console.log('detail shows odds 21%:', has('21%'));
console.log('detail shows implied $48.4M:', has('$48.4M'));
console.log('detail shows chain multiplier x1.000:', has('x1.000'));
