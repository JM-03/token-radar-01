// Bedah opsi 1 — category: current vs no-category (shrink_k huge => multiple = global).
// Prints the value term table (LOO + walk-forward miss per stage) for each variant.
// Usage: node test-category.mjs
import fs from 'fs';
import { testValueTerms, MODEL } from './lib/model.ts';

const snap = JSON.parse(
  fs.readFileSync(
    '/home/hatch/workspace/research_notes/makefun-bounties-2026-11-27/kit60/token-radar-01-kit/input/snapshot.json',
    'utf8',
  ),
);

function show(label, rows) {
  console.log('=== ' + label + ' ===');
  for (const r of rows) {
    console.log(
      `  ${r.term.padEnd(24)} LOO x${String(r.loo_miss).padEnd(7)} WF x${String(r.wf_miss).padEnd(7)} ${r.kept ? 'KEPT' : 'not kept'}`,
    );
  }
}

show('A current (shrink_k=8)', testValueTerms(snap, MODEL));
show('B no category (shrink_k=1e9)', testValueTerms(snap, { ...MODEL, shrink_k: 1e9 }));
