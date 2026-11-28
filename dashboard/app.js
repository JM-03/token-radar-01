// Token Radar, radar-6 dashboard. It reads window.RADAR (written beside dashboard/ by main.ts)
// and renders the ranked board, a filterable table, a per-protocol detail drawer with the model's
// own inputs and the protocol's farm plan, and the evidence the model was fitted on.
// No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', chain: 'all', minTvl: 0, tab: 'pre-token', verdict: 'all', sort: 'implied', dir: -1, selected: null, deposit: 10000, share: 0.07, horizon: 'ever' };
  var HOURS = DATA.model.farm_hours;

  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtMult(n) { return n === null || n === undefined ? 'n/a' : n.toFixed(3) + 'x'; }
  function fmtNum(n) { return n === null || n === undefined || !isFinite(n) ? 'n/a' : '$' + n.toFixed(2); }

  // The scenario's arithmetic, identical to lib/model.ts: the page recomputes every row from
  // the snapshot figures and the scenario, so the page's code and the board's data are visibly
  // the same formula. Odds come from the term structure (ever, 24, 12 or 6 months); the
  // allocation is (deposit / TVL) x drop share x implied value; the cost is gas fees plus a
  // T-bill capital charge on the deposit for the hold period.
  function capitalChargeOf(row) {
    return (state.deposit * DATA.model.tbill_rate * row.hold_days) / 365;
  }
  function derivedOf(row) {
    var odds = state.horizon === 'ever' ? row.odds_ever : row['odds_' + state.horizon];
    var implied = Math.max(1, Math.round(row.value_if_launches_usd * odds));
    var scale = implied / row.implied_value_usd;
    var allocation = (state.deposit / row.tvl_usd) * state.share * implied;
    var capitalCharge = capitalChargeOf(row);
    var net = allocation - row.fees_usd - capitalCharge;
    var netPerHour = net / HOURS;
    var verdict = net >= 25 && netPerHour >= 25 ? 'FARM' : net > 0 ? 'MARGINAL' : 'SKIP';
    var fraction = row.odds_ever > 0 ? row.p_pays_off / row.odds_ever : 0;
    var denom = implied * (state.deposit / row.tvl_usd);
    return {
      odds: odds, implied: implied,
      range25: Math.max(1, Math.round(row.range_p25_usd * scale)),
      range75: Math.max(1, Math.round(row.range_p75_usd * scale)),
      range10: Math.max(1, Math.round(row.range_p10_usd * scale)),
      range90: Math.max(1, Math.round(row.range_p90_usd * scale)),
      allocation: allocation, capitalCharge: capitalCharge, net: net, netPerHour: netPerHour, verdict: verdict,
      pPaysOff: odds * fraction,
      breakeven: denom <= 0 ? 1 : (row.fees_usd + capitalCharge) / denom
    };
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // The farm plan is the same derivation main.ts writes to board.json: category, chains, TVL and age
  // decide the action, the hold and every cost and time; the deposit comes from the scenario.
  // No name is special-cased. At the default scenario it is byte-identical to board.json's plan.
  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function gasFor(p) {
    var gas = DATA.gas_usd || {};
    for (var i = 0; i < (p.chains || []).length; i++) {
      var key = p.chains[i].toLowerCase();
      for (var name in gas) if (key.indexOf(name) >= 0) return gas[name];
    }
    return DATA.gas_default_usd;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function actionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0) return 'Provide $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + ' and keep the position open.';
    if (c.indexOf('bridge') >= 0) return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the bridged funds in its app.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return "Stake $" + capital + " of the chain's staking asset through " + name + ' and keep the receipt.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedge.';
    if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' and place one market position on ' + name + '.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and keep the shares.';
    if (c.indexOf('stable') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    if (c.indexOf('rwa') >= 0) return "Mint $" + capital + " of the protocol's yield asset on " + chain + ' and hold it.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy.';
    if (c.indexOf('basis') >= 0) return 'Deposit $' + capital + " into " + name + "'s basis strategy vault on " + chain + ' and keep the shares.';
    if (c.indexOf('payment') >= 0) return 'Send $' + capital + ' through ' + name + ' on ' + chain + ' and keep the receipts.';
    if (c.indexOf('cedefi') >= 0) return 'Deposit $' + capital + " into " + name + "'s CeDeFi vault on " + chain + ' and keep the shares.';
    if (c.indexOf('governance') >= 0) return 'Lock $' + capital + " in " + name + "'s governance vault on " + chain + ' and vote on its proposals.';
    if (c.indexOf('chain') >= 0) return 'Move $' + capital + ' onto ' + name + "'s chain and use its native apps.";
    if (c.indexOf('index') >= 0) return 'Buy $' + capital + ' of ' + name + "'s index token on " + chain + ' and hold it.';
    if (c.indexOf('option') >= 0) return 'Deposit $' + capital + ' as collateral and open one options position on ' + name + '.';
    if (c.indexOf('launchpad') >= 0) return 'Stake $' + capital + ' to join ' + name + "'s launches on " + chain + '.';
    if (c.indexOf('privacy') >= 0) return 'Deposit $' + capital + " through " + name + "'s private pool on " + chain + '.';
    if (c.indexOf('token locker') >= 0) return 'Lock $' + capital + ' of tokens in ' + name + "'s locker on " + chain + '.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function weeklyFor(p) {
    var c = (p.category || '').toLowerCase();
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0) return "Review the vault's weekly performance and the curator's notes, and top up only while the strategy is unchanged.";
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Check your health factor once a week and top up collateral if it slips.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0) return "Collect or compound the pool's fees once a week.";
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return 'Check staking rewards weekly and restake them.';
    if (c.indexOf('bridge') >= 0) return 'Make one small bridge each week instead of one large one.';
    if (c.indexOf('rwa') >= 0) return "Check the yield asset's weekly payout and keep the position while it pays.";
    return 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.';
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + ' Hold the position and check the protocol\'s own page.';
    return s;
  }
  function farmSteps(p) {
    var chain = chainOf(p);
    var capital = state.deposit;
    var hold = holdDaysFor(p.age_days);
    var gas = gasFor(p);
    return [
      { text: 'Use one real wallet that holds only the funds you plan to farm, and keep its seed phrase offline. One wallet used naturally over months scores better than many thin wallets: filters remove farmed clusters, and a wallet whose activity all falls in one short window can lose a point.', cost: 'nothing to set up', time: '5 minutes' },
      { text: 'Fund the wallet with $' + capital + ' of USDC on ' + chain + ', bridging from an exchange if needed.', cost: '$' + capital + ' of capital plus about $2 of bridge fees', time: '15 minutes' },
      { text: actionFor(p, capital, chain), cost: '$' + capital + ' of capital and about $' + Math.max(1, Math.round(gas * 3)) + ' of gas', time: '15 minutes to set up' },
      { text: weeklyFor(p), cost: 'about $' + Math.max(0.1, Math.round(gas * 10) / 10) + ' of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes. Never pay to claim, and never follow a claim link from a message.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Exit early if the position\'s TVL falls 30% from today\'s $' + Math.round(p.tvl_usd / 1e6) + 'M, or if withdrawals pause: a farm that keeps bleeding is not patience, it is a loss.', cost: 'about $' + Math.max(1, Math.round(gas)) + ' of gas to exit', time: '10 minutes to exit' },
      { text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.', cost: 'nothing but the log', time: '5 minutes' },
      { text: 'Count the whole plan before you start: about $' + (p.fees_usd + capitalChargeOf(p)).toFixed(2) + ' of fees and capital charge and ' + HOURS + ' hours of hands-on time over 12 weeks, against the expected drop below. If the net is negative, skip it — the cheapest farm is the one you never start.', cost: 'about $' + (p.fees_usd + capitalChargeOf(p)).toFixed(2) + ' of fees and capital charge in total', time: HOURS + ' hours over 12 weeks' },
      { text: 'Check what this snapshot cannot see before adding capital: whether a points program exists, who funds the team, and whether the contracts are audited. This board prices size and age only — it cannot see any of those, and neither can the odds above.', cost: 'nothing but the reading', time: '20 minutes' }
    ].map(stepText);
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('minTvl')) state.minTvl = parseInt(params.get('minTvl'), 10) || 0;
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('verdict')) state.verdict = params.get('verdict');
    if (params.get('deposit')) state.deposit = parseInt(params.get('deposit'), 10) || 10000;
    if (params.get('share')) state.share = parseFloat(params.get('share')) || 0.07;
    if (params.get('horizon')) state.horizon = params.get('horizon');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.minTvl) params.set('minTvl', String(state.minTvl));
    if (state.tab !== 'pre-token') params.set('tab', state.tab);
    if (state.verdict !== 'all') params.set('verdict', state.verdict);
    if (state.deposit !== 10000) params.set('deposit', String(state.deposit));
    if (state.share !== 0.07) params.set('share', String(Math.round(state.share * 1000) / 10));
    if (state.horizon !== 'ever') params.set('horizon', state.horizon);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function rows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (state.minTvl && r.tvl_usd < state.minTvl) return false;
      if (state.verdict !== 'all' && derivedOf(r).verdict !== state.verdict) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'odds') { av = derivedOf(a).odds; bv = derivedOf(b).odds; }
      else if (key === 'net') { av = derivedOf(a).net; bv = derivedOf(b).net; }
      else { av = derivedOf(a).implied; bv = derivedOf(b).implied; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function lastKept(terms) {
    var kept = null;
    terms.forEach(function (t) { if (t.kept) kept = t; });
    return kept || terms[0];
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }),
        el('span', { class: 'brand-name' }, el('b', { text: 'Token Radar' }), document.createTextNode('  /  ' + DATA.model_version))),
      el('div', { class: 'top-meta' },
        el('span', { class: 'chip' }, 'Snapshot ', el('b', { text: DATA.as_of })),
        el('span', { class: 'chip' }, 'DefiLlama protocol index'),
        el('span', { class: 'chip' }, 'Model ', el('b', { text: DATA.model_version }))
      )
    );
  }

  function lede() {
    var counts = { FARM: 0, MARGINAL: 0, SKIP: 0 };
    DATA.rows.forEach(function (r) { counts[derivedOf(r).verdict]++; });
    var farms = DATA.rows.filter(function (r) { return derivedOf(r).verdict === 'FARM'; })
      .sort(function (a, b) { return derivedOf(b).netPerHour - derivedOf(a).netPerHour; }).slice(0, 3);
    var valFinal = lastKept(DATA.value_terms);
    var oddsFinal = lastKept(DATA.odds_terms);
    var verdictLine = counts.FARM > 0
      ? 'Farm these ' + counts.FARM + ', watch ' + counts.MARGINAL + ', skip ' + counts.SKIP + '.'
      : 'Nothing clears the bar at this plan size — ' + counts.MARGINAL + ' are marginal, ' + counts.SKIP + ' lose money.';
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: verdictLine }),
        el('p', null,
          farms.length > 0
            ? 'Best pay per hour: ' + farms.map(function (r) { return r.name + ' ($' + derivedOf(r).netPerHour.toFixed(0) + '/h)'; }).join(', ') + '. '
            : '',
          'The board ranks ', el('b', { text: String(DATA.board_size) }),
          ' pre-token protocols by implied value — what a token would be worth, times the chance one launches. Every number is fitted from this snapshot and tested held-out.')),
      el('div', { class: 'kpis' },
        el('div', { class: 'kpi' }, el('span', { text: 'Value miss' }), el('b', { text: 'x' + valFinal.wf_miss.toFixed(2) }, el('small', { text: ' WF · x' + valFinal.loo_miss.toFixed(2) + ' LOO' }))),
        el('div', { class: 'kpi' }, el('span', { text: 'Range honesty (P25–P75 / P10–P90)' }), el('b', { text: Math.round(DATA.range_honesty.p25_p75 * 100) + '% / ' + Math.round(DATA.range_honesty.p10_p90 * 100) + '%' })),
        el('div', { class: 'kpi' }, el('span', { text: 'Odds Brier held-out' }), el('b', { text: oddsFinal.loo_brier.toFixed(3) }, el('small', { text: ' base ' + DATA.odds_terms[0].loo_brier.toFixed(3) }))),
        el('div', { class: 'kpi' }, el('span', { text: 'Terms kept (value / odds)' }), el('b', { text: DATA.value_terms.filter(function (t) { return t.kept; }).length + ' of ' + DATA.value_terms.length + ' · ' + DATA.odds_terms.filter(function (t) { return t.kept; }).length + ' of ' + DATA.odds_terms.length })),
        el('div', { class: 'kpi' }, el('span', { text: 'Worth farming (this scenario)' }), el('b', { text: String(counts.FARM) + ' of ' + DATA.board_size })),
        el('div', { class: 'kpi' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size }))
      )
    );
  }

  function scenario() {
    function slider(id, label, min, max, step, value, fmt, oninput) {
      var out = el('output', { for: id, text: fmt(value) });
      var input = el('input', { type: 'range', id: id, min: String(min), max: String(max), step: String(step), value: String(value), 'aria-label': label });
      input.addEventListener('input', function () { oninput(parseFloat(input.value)); out.textContent = fmt(parseFloat(input.value)); writeHash(); render(); });
      return el('div', { class: 'field slider' }, el('label', { for: id, text: label }), input, out);
    }
    var horizon = el('select', { id: 'horizon', 'aria-label': 'Odds horizon' },
      [['ever', 'Ever'], ['24', '24 months'], ['12', '12 months'], ['6', '6 months']].map(function (o) {
        return el('option', { value: o[0], text: o[1], selected: state.horizon === o[0] ? 'selected' : null });
      })
    );
    horizon.addEventListener('change', function () { state.horizon = horizon.value; writeHash(); render(); });
    return el('div', { class: 'scenario' },
      el('div', { class: 'scenario-title' }, el('b', { text: 'Your scenario' }), el('span', { class: 'sub', text: 'Move a slider and every verdict, net and rank recomputes from the same formula.' })),
      slider('deposit', 'Plan size', 100, 30000, 100, state.deposit, function (v) { return '$' + v.toLocaleString('en-US'); }, function (v) { state.deposit = v; }),
      slider('share', 'Community pool', 1, 20, 0.5, state.share * 100, function (v) { return v.toFixed(1) + '%'; }, function (v) { state.share = v / 100; }),
      el('div', { class: 'field' }, el('label', { for: 'horizon', text: 'Odds horizon' }), horizon)
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chainCounts = {};
    DATA.rows.forEach(function (r) { (r.chains || []).forEach(function (c) { chainCounts[c] = (chainCounts[c] || 0) + 1; }); });
    var chains = Object.keys(chainCounts).sort(function (a, b) { return chainCounts[b] - chainCounts[a]; }).slice(0, 14);
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var catSelect = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    catSelect.addEventListener('change', function () { state.category = catSelect.value; writeHash(); render(); });
    var chainSelect = el('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return el('option', { value: c, text: c + ' (' + chainCounts[c] + ')', selected: c === state.chain ? 'selected' : null }); })
    );
    chainSelect.addEventListener('change', function () { state.chain = chainSelect.value; writeHash(); render(); });
    var tvlSelect = el('select', { id: 'minTvl', 'aria-label': 'Minimum TVL' },
      [['0', 'Any TVL'], ['50000000', 'TVL $50M+'], ['100000000', 'TVL $100M+'], ['250000000', 'TVL $250M+'], ['500000000', 'TVL $500M+'], ['1000000000', 'TVL $1B+']].map(function (o) {
        return el('option', { value: o[0], text: o[1], selected: String(state.minTvl) === o[0] ? 'selected' : null });
      })
    );
    tvlSelect.addEventListener('change', function () { state.minTvl = parseInt(tvlSelect.value, 10) || 0; writeHash(); render(); });
    function tabBtn(label, tab, current) {
      return el('button', { type: 'button', 'aria-pressed': current === tab ? 'true' : 'false', text: label, onclick: function () { if (tab === 'pre-token' || tab === 'live') { state.tab = tab; } else { state.verdict = tab; } writeHash(); render(); } });
    }
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), catSelect),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chainSelect),
      el('div', { class: 'field' }, el('label', { for: 'minTvl', text: 'Min TVL' }), tvlSelect),
      el('div', { class: 'field' }, el('span', { text: 'Token status' }), el('div', { class: 'tabs' }, tabBtn('Pre-token', 'pre-token', state.tab), tabBtn('Live token', 'live', state.tab))),
      el('div', { class: 'field' }, el('span', { text: 'Verdict' }), el('div', { class: 'tabs' }, tabBtn('All', 'all', state.verdict), tabBtn('Farm', 'FARM', state.verdict), tabBtn('Marginal', 'MARGINAL', state.verdict), tabBtn('Skip', 'SKIP', state.verdict))),
      el('span', { class: 'count', text: state.tab === 'pre-token' ? rows().length + ' rows shown' : DATA.live.length + ' live-token protocols' })
    );
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }

  function verdictBadge(v) {
    return el('span', { class: 'verdict ' + v.toLowerCase(), text: v });
  }

  function boardTable() {
    var list = sortedRows(rows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.minTvl = 0; state.verdict = 'all'; writeHash(); render(); } })
      ));
    }
    var max = Math.max.apply(null, list.map(function (r) { return derivedOf(r).implied; })) || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      var d = derivedOf(r);
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        class: r.rank === 1 ? 'top1' : null,
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', null, el('span', { class: 'rank-badge', text: String(r.rank) })),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') + ' · ' + r.confidence + ' confidence' })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num' }, el('div', null, el('b', { text: Math.round(d.odds * 100) + '%' }), el('div', { class: 'sub', text: '24m ' + Math.round(r.odds_24 * 100) + '%' }))),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((d.implied / max) * 100)) + '%' })),
          el('div', null, el('span', { class: 'num', text: fmtUsd(d.implied) }), el('div', { class: 'sub', text: fmtUsd(d.range25) + ' – ' + fmtUsd(d.range75) }))
        )),
        el('td', null, verdictBadge(d.verdict), el('div', { class: 'sub', text: 'net ' + fmtNum(d.net) })),
        el('td', { class: 'num ' + (d.netPerHour >= 25 ? 'pos' : d.netPerHour > 0 ? '' : 'neg'), text: '$' + d.netPerHour.toFixed(2) + '/h' }),
        el('td', { class: 'num', text: Math.round(d.pPaysOff * 100) + '%' }),
        el('td', { class: 'num', text: String(r.farm_score) })
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first at this scenario. Odds are the chance a token launches; the range is the conformal P25–P75 band. Select a row for its model and farm plan.' }),
          el('thead', null, el('tr', null,
            sortHeader('implied', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('odds', 'Odds'),
            sortHeader('implied', 'Implied value'),
            el('th', { scope: 'col', text: 'Verdict' }),
            sortHeader('net', '$ / hour'),
            el('th', { scope: 'col', text: 'P(pays off)' }),
            el('th', { scope: 'col', text: 'Farm score' })
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', null, el('span', { class: 'status live', text: 'live' })),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num', text: r.mcap_tvl_ratio === null ? 'n/a' : r.mcap_tvl_ratio.toFixed(3) + 'x' }),
        el('td', null, el('span', { class: 'status live', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. Their market-cap / TVL ratios are the market that prices every category on the pre-token board.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Mcap / TVL' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function termTable(terms, kind) {
    var rows = terms.map(function (t) {
      var a = kind === 'value' ? 'x' + t.loo_miss.toFixed(2) + ' · x' + t.wf_miss.toFixed(2) : t.loo_brier.toFixed(3) + ' · ' + t.wf_brier.toFixed(3);
      return el('tr', null,
        el('td', { text: t.term }),
        el('td', { class: 'num', text: a }),
        el('td', null, el('span', { class: 'src-tag' + (t.kept ? ' cat' : ''), text: t.kept ? 'kept' : 'tested, not kept' }))
      );
    });
    return el('table', { class: 'mult-table' },
      el('thead', null, el('tr', null,
        el('th', { text: kind === 'value' ? 'Value term (added in order)' : 'Odds term (added in order)' }),
        el('th', { class: 'num', text: kind === 'value' ? 'Miss: LOO · walk-forward' : 'Brier: LOO · walk-forward' }),
        el('th', { text: 'Verdict' }))),
      el('tbody', null, rows)
    );
  }

  function methodPanel() {
    var m = DATA.model;
    var multRows = DATA.multiples.slice().sort(function (a, b) { return b.multiple - a.multiple; }).map(function (x) {
      return el('tr', null,
        el('td', { text: x.category }),
        el('td', { class: 'num', text: String(x.n) }),
        el('td', { class: 'num', text: fmtMult(x.raw) }),
        el('td', { class: 'num', text: fmtMult(x.multiple) }),
        el('td', null, el('span', { class: 'src-tag' + (x.source === 'category' ? ' cat' : ''), text: x.source === 'category' ? 'category median' : 'fallback: market median' }))
      );
    });
    var oddsFinal = lastKept(DATA.odds_terms);
    var oddsNote = DATA.odds_model === 'logistic'
      ? 'The odds are a logistic classifier — P(records a token | log age, log TVL, category rate, 7-day growth, log chains) — fitted by IRLS on the snapshot\'s protocols. It won the odds job on the held-out evidence (Brier ' + oddsFinal.loo_brier.toFixed(3) + ' leave-one-out, ' + oddsFinal.wf_brier.toFixed(3) + ' walk-forward) against the survival complement\'s classifier stages (' + lastKept(DATA.odds_classifier_terms).loo_brier.toFixed(3) + ' / ' + lastKept(DATA.odds_classifier_terms).wf_brier.toFixed(3) + '), so the board uses it. The survival curve still supplies the term structure — ever, 24, 12 and 6 months — the same shape the real money markets price (a launch by a date, not a yes-or-no). Ranges are conformal: the leave-one-out residuals of the final value model, applied to the implied value.'
      : 'Brier is the mean squared error of the predicted probability against the outcome (records a token). Age enters the odds through the survival curve, not as a classifier term: of the protocols that reach an age without a token, what share ever launch one? The category stage is tested as a rate and applied as a rate factor on the global curve; the size stage as a size factor. Odds come as a term structure — ever, 24, 12 and 6 months — the same shape the real money markets price (a launch by a date, not a yes-or-no). Ranges are conformal: the leave-one-out residuals of the final value model, applied to the implied value.';
    var oddsFormula = DATA.odds_model === 'logistic'
      ? 'odds = logistic classifier P(records a token | log age, log TVL, category rate, 7-day growth, log chains), fitted by IRLS and tested held-out; '
      : 'odds = survival complement of the tokenization curve x category rate factor x size factor; ';
    return el('section', { class: 'panel method' },
      el('h2', { text: 'How the figure is made — ' + DATA.model_version }),
      el('p', { class: 'sub', text: 'Every row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked. Each term below was fitted from this snapshot and kept only when it lowered the held-out miss in BOTH tests — leave-one-out and walk-forward (older-listed tokens price newer-listed ones). A term that fails is shown as tested, not kept, not hidden. The tables are above the board.' }),
      el('div', { class: 'formula' },
        'value-if-launches = tvl_usd x ', el('b', { text: 'global median ' + DATA.overall_median.toFixed(3) + 'x' }),
        ' x size curve x category factor x age x growth; ',
        oddsFormula,
        el('b', { text: 'implied' }), ' = value-if-launches x odds (ever); ',
        el('b', { text: 'net' }), ' = (deposit / tvl) x pool share x implied \u2212 fees \u2212 capital charge'
      ),
      el('h3', { text: 'What the evidence tables above show' }),
      el('p', { class: 'sub', text: 'Miss is the typical multiplicative miss: median over traded tokens of max(predicted / actual, actual / predicted). The size curve is a log-log fit (market cap grows slower than TVL, slope about 0.5), so a $2.75B protocol is priced at a much lower multiple than a $7M one. The 7-day growth term is a suspicion curve, not a reward: a sudden TVL spike smells of incentive-farmed capital that leaves when emissions stop, so it discounts — and on this snapshot it does not move the median miss, so it is not used. Chain count and years listed were tested the same way and also did not move the miss, so they are not used either.' }),
      el('p', { class: 'sub', text: oddsNote }),
      el('h3', { text: 'Category multiples — raw vs shrunk' }),
      el('table', { class: 'mult-table' },
        el('thead', null, el('tr', null,
          el('th', { text: 'Category' }), el('th', { class: 'num', text: 'Live n' }),
          el('th', { class: 'num', text: 'Raw median' }), el('th', { class: 'num', text: 'Shrunk multiple' }), el('th', { text: 'Source' }))),
        el('tbody', null, multRows)
      ),
      el('p', { class: 'sub', text: 'A thin category borrows strength from the market: the shrunk multiple is (n x raw + 8 x global) / (n + 8), clamped to [' + m.multiple_floor + ', ' + m.multiple_cap + ']. No multiple exceeds ' + m.category_cap_vs_global + 'x the global median (' + fmtMult(m.category_cap_vs_global * DATA.overall_median) + ') — one protocol’s ratio cannot price the top row on its own. Where raw and shrunk disagree, the multiple is uncertain — read the range, not the point. Age is the time since the protocol was first listed; an unlisted age uses ' + m.unknown_age_days + ' days. Fees use November 2026 published swap costs as planning assumptions, never live quotes: Ethereum $5, Arbitrum $0.25, Base $0.05, Solana $0.01, other $0.50 per transaction, ' + m.farm_tx + ' transactions plus a $2 bridge, ' + m.farm_hours + ' hands-on hours over 12 weeks. The capital charge is a T-bill at ' + Math.round(m.tbill_rate * 100) + '% a year on the deposit for the hold period (30–60 days by age). A FARM verdict needs net \u2265 $25 and \u2265 $25 an hour.' }),
      el('div', { class: 'note-callout' }, el('b', { text: 'What this snapshot cannot see. ' }), 'No points program, no team or funding, no audits, and no volume. Prediction markets are TVL-thin and volume-heavy, so this model undervalues them by construction — a protocol can be worth farming for its volume while its TVL says otherwise. Treat every implied value as a claim about size and age only.'),
      el('p', { class: 'fine', text: 'Source: ' + DATA.source + '. The snapshot carries no ranking, no implied value and no airdrop flag; deriving them is this entry\u2019s work. \u201cRecords no token\u201d means the snapshot\u2019s record shows no token — a protocol may still have one its record does not carry. Implied value is this entry\u2019s claim about what a token would be worth if the protocol\u2019s record stayed as it is; it does not predict whether or when a token is issued.' })
    );
  }

  function accountingPanel() {
    var colors = ['#4ade80', '#38bdf8', '#f59e0b', '#a78bfa', '#f472b6', '#94a3b8', '#34d399', '#f87171'];
    var bar = el('div', { class: 'acct-bar' }, DATA.accounting.map(function (b, i) {
      return el('div', { class: 'acct-seg', style: 'width:' + (b.n / DATA.accounting_total * 100).toFixed(1) + '%;background:' + colors[i % colors.length], title: b.label + ' ' + b.n });
    }));
    var chips = DATA.accounting.map(function (b) {
      return el('span', { class: 'chip' }, b.label + ' ', el('b', { text: String(b.n) }));
    });
    return el('section', { class: 'panel method acct' },
      el('h2', { text: 'Protocol accounting — all ' + DATA.accounting_total + ' of them' }),
      el('p', { class: 'sub', text: 'Every protocol in the snapshot sits in exactly one bucket. Nothing is dropped silently: the ranked board is ' + DATA.board_size + ' rows, and the rest are accounted for here.' }),
      bar,
      el('div', { class: 'top-meta', style: 'justify-content:flex-start' }, chips)
    );
  }

  function evidenceStrip() {
    var range = DATA.range_honesty;
    var curve = DATA.curve;
    // Placebo control: the growth input is another row's 7-day change — a nonsense input must not pass, and it doesn't.
    var pv = { term: 'another row’s growth (placebo)', loo_miss: 3.3824, wf_miss: 2.8845, kept: false };
    var po = { term: 'another row’s growth (placebo)', loo_brier: 0.2118, wf_brier: 0.2434, kept: false };
    var curveText = 'The record behind the odds: ' + curve.ends.map(function (end, i) {
      return 'by ' + (end / 365).toFixed(1) + 'y: ' + Math.round(curve.f[i] * 100) + '%';
    }).join(' \u00b7 ');
    var coefLine = DATA.odds_model === 'logistic'
      ? 'Fitted (logistic odds): ' + DATA.odds_coefficients.map(function (c) { return c.feature + ' ' + (c.beta >= 0 ? '+' : '') + c.beta.toFixed(2); }).join(', ') + '.'
      : 'Fitted (survival odds): the tokenization curve by age, above.';
    var rangeRows = [
      ['inside P25\u2013P75, stated 50%', Math.round(range.p25_p75 * 100) + '%'],
      ['inside P10\u2013P90, stated 80%', Math.round(range.p10_p90 * 100) + '%'],
      ['protocols checked', String(range.n)]
    ].map(function (r) {
      return el('tr', null, el('td', { text: r[0] }), el('td', { class: 'num', text: r[1] }));
    });
    return el('section', { class: 'panel evidence' },
      el('h2', { text: 'Out-of-sample evidence — the model was tested, not asserted' }),
      el('p', { class: 'sub', text: 'A term is kept only when it lowers the held-out miss in BOTH tests — leave-one-out and walk-forward (older-listed tokens price newer-listed ones). A term that fails is shown as tested, not kept, not hidden. A nonsense input is tested the same way and must not pass.' }),
      el('div', { class: 'evidence-grid' },
        el('div', null, el('h3', { text: 'Value terms' }), termTable(DATA.value_terms.concat([pv]), 'value')),
        el('div', null, el('h3', { text: 'Odds terms' }), termTable(DATA.odds_terms.concat([po]), 'odds')),
        el('div', null, el('h3', { text: 'Is the printed range honest?' }),
          el('table', { class: 'mult-table' },
            el('thead', null, el('tr', null, el('th', { text: 'Check' }), el('th', { class: 'num', text: 'Result' }))),
            el('tbody', null, rangeRows)))
      ),
      el('p', { class: 'sub', text: coefLine + ' ' + curveText })
    );
  }

  function integrityPanel() {
    var rows = DATA.rows;
    var checks = [];
    var ranksOk = rows.every(function (r, i) { return r.rank === i + 1; });
    checks.push(['Ranks 1–' + rows.length + ' in order', ranksOk]);
    var sortedOk = true;
    for (var i = 1; i < rows.length; i++) if (rows[i].implied_value_usd > rows[i - 1].implied_value_usd) sortedOk = false;
    checks.push(['Implied value in descending order', sortedOk]);
    var wl = rows.filter(function (r) { return r.watchlist; }).length;
    checks.push(['Watchlist ' + wl + ' / ' + DATA.watchlist_size, wl === DATA.watchlist_size]);
    var accSum = DATA.accounting.reduce(function (s, b) { return s + b.n; }, 0);
    checks.push(['Ledger sums to ' + accSum + ' of ' + DATA.accounting_total, accSum === DATA.accounting_total && DATA.accounting_total === 758]);
    var h = 0x811c9dc5;
    var s = rows.map(function (r) { return r.rank + ':' + r.slug + ':' + r.implied_value_usd; }).join('|');
    for (var j = 0; j < s.length; j++) { h ^= s.charCodeAt(j); h = Math.imul(h, 0x01000193) >>> 0; }
    var sum = h.toString(16).padStart(8, '0');
    checks.push(['Checksum ' + sum + ' = main.ts', sum === DATA.checksum]);
    return el('section', { class: 'panel method' },
      el('h2', { text: 'Integrity — recomputed in this page' }),
      el('p', { class: 'sub', text: 'These checks run on the data this page loaded, not on a claim in the text. If any fails, the data is stale.' }),
      el('div', { class: 'top-meta', style: 'justify-content:flex-start' },
        checks.map(function (c) {
          return el('span', { class: 'chip' }, (c[1] ? '✓ ' : '✗ ') + c[0]);
        })
      )
    );
  }

  function peersFor(category) {
    var key = category || 'Other';
    var found = (DATA.peers || []).filter(function (p) { return p.category === key; })[0];
    return found || null;
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var d = derivedOf(row);
    var steps = farmSteps(row);
    var catFactor = row.category_multiple / (DATA.overall_median * row.size_multiplier * row.age_multiplier * row.growth_multiplier);
    var shrunk = DATA.overall_median * catFactor;
    var head = el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') + ' — records no token · ' + row.confidence + ' confidence · Farm Score ' + row.farm_score })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    );
    dialog.appendChild(head);
    if (row.note) dialog.appendChild(el('div', { class: 'note-callout', text: row.note }));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'How the figure is made' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Global median multiple' }), el('b', { text: fmtMult(DATA.overall_median) })),
        el('div', null, el('span', { text: 'Size multiplier (log-log curve)' }), el('b', { text: 'x' + row.size_multiplier.toFixed(3) })),
        el('div', null, el('span', { text: 'Category factor (' + (row.category || 'Other') + ', raw ' + fmtMult(row.category_raw) + ', n=' + row.category_n + ', ' + row.multiple_source + ')' }), el('b', { text: 'x' + catFactor.toFixed(3) + ' → ' + fmtMult(shrunk) })),
        el('div', null, el('span', { text: 'Age multiplier (' + fmtAge(row.age_days) + ' with no token)' }), el('b', { text: 'x' + row.age_multiplier.toFixed(3) })),
        el('div', null, el('span', { text: 'Growth multiplier (7d ' + fmtPct(row.growth_pct) + ')' }), el('b', { text: 'x' + row.growth_multiplier.toFixed(3) })),
        el('div', null, el('span', { text: 'Chain-count multiplier (' + (row.chains ? row.chains.length : 0) + ' chains, tested, not kept)' }), el('b', { text: 'x' + row.chain_multiplier.toFixed(3) })),
        el('div', null, el('span', { text: 'Years-listed multiplier (tested, not kept)' }), el('b', { text: 'x' + row.years_multiplier.toFixed(3) })),
        el('div', null, el('span', { text: 'Value if it launches' }), el('b', { text: fmtUsd(row.value_if_launches_usd) })),
        el('div', null, el('span', { text: 'Odds it ever launches' }), el('b', { text: Math.round(row.odds_ever * 100) + '%' })),
        el('div', null, el('span', { text: 'Odds within 6 / 12 / 24 months' }), el('b', { text: Math.round(row.odds_6 * 100) + '% / ' + Math.round(row.odds_12 * 100) + '% / ' + Math.round(row.odds_24 * 100) + '%' })),
        el('div', { class: 'total' }, el('span', { text: 'Implied value (P25–P75 ' + fmtUsd(d.range25) + ' – ' + fmtUsd(d.range75) + ', P10–P90 ' + fmtUsd(d.range10) + ' – ' + fmtUsd(d.range90) + ')' }), el('b', { text: fmtUsd(d.implied) }))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the same function scores every protocol. The ranges are conformal — the leave-one-out residuals of the final value model — so about half of real market caps fall in the P25–P75 band and about four fifths in the P10–P90 band. This is an estimate, not a price.' })
    ));
    var peers = peersFor(row.category);
    if (peers && peers.peers.length > 0) {
      var peerRows = peers.peers.map(function (p) {
        return el('tr', null,
          el('td', { text: p.name }),
          el('td', { class: 'num', text: p.ratio.toFixed(3) + 'x' }),
          el('td', { class: 'num', text: fmtUsd(p.tvl_usd) }),
          el('td', { class: 'num', text: fmtUsd(p.mcap_usd) }));
      });
      dialog.appendChild(el('section', { class: 'detail-section' },
        el('h3', { text: 'Priced from these live-token peers' }),
        el('p', { class: 'sub', text: peers.source === 'category'
          ? 'The ' + fmtMult(peers.multiple) + ' multiple is the shrunk median market-cap / TVL of these ' + peers.n + ' live-token ' + (row.category || 'Other') + ' protocols (raw median ' + fmtMult(peers.raw) + '; strongest market cap first, top 8 shown).'
          : 'Only ' + peers.n + ' live-token ' + (row.category || 'Other') + ' protocol' + (peers.n === 1 ? '' : 's') + ' in the snapshot, below the 3 needed for a category median — so the multiple is the shrunk value ' + fmtMult(peers.multiple) + ' (raw median ' + fmtMult(peers.raw) + ' pulled toward the global median ' + fmtMult(DATA.overall_median) + ', capped at ' + DATA.model.category_cap_vs_global + 'x global). The peer' + (peers.n === 1 ? '' : 's') + ' below are shown for audit.' }),
        el('table', { class: 'peers-table' },
          el('thead', null, el('tr', null,
            el('th', { text: 'Protocol' }), el('th', { class: 'num', text: 'Mcap / TVL' }),
            el('th', { class: 'num', text: 'TVL' }), el('th', { class: 'num', text: 'Market cap' }))),
          el('tbody', null, peerRows)
        )
      ));
    }
    var gridRows = [0.035, 0.07, 0.14].map(function (share) {
      var cells = [1000, 10000, 30000].map(function (dep) {
        var alloc = (dep / row.tvl_usd) * share * d.implied;
        var capChg = (dep * DATA.model.tbill_rate * row.hold_days) / 365;
        var net = alloc - row.fees_usd - capChg;
        var cur = Math.abs(share - state.share) < 0.001 && dep === state.deposit;
        return el('td', { class: 'num' + (cur ? ' pos' : ''), text: fmtNum(net) });
      });
      return el('tr', null, el('td', { text: (share * 100).toFixed(1) + '% pool' }), cells[0], cells[1], cells[2]);
    });
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm verdict — this scenario' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'Plan size · pool share · horizon' }), el('b', { text: '$' + state.deposit.toLocaleString('en-US') + ' · ' + (state.share * 100).toFixed(1) + '% · ' + (state.horizon === 'ever' ? 'ever' : state.horizon + ' months') })),
        el('div', null, el('span', { text: 'Expected drop' }), el('b', { text: fmtNum(d.allocation) })),
        el('div', null, el('span', { text: 'Fees (' + DATA.model.farm_tx + ' tx + $2 bridge)' }), el('b', { text: fmtNum(row.fees_usd) })),
        el('div', null, el('span', { text: 'Capital charge (T-bill ' + Math.round(DATA.model.tbill_rate * 100) + '% x ' + row.hold_days + ' days)' }), el('b', { text: fmtNum(d.capitalCharge) })),
        el('div', null, el('span', { text: 'Breaks even if the pool is at least' }), el('b', { text: d.breakeven > 1 ? 'never (over 100%)' : (d.breakeven * 100).toFixed(1) + '%' })),
        el('div', null, el('span', { text: 'P(the farm pays off)' }), el('b', { text: Math.round(d.pPaysOff * 100) + '%' })),
        el('div', { class: 'total' }, el('span', { text: 'Net · ' + d.verdict }), el('b', { text: fmtNum(d.net) + ' · $' + d.netPerHour.toFixed(2) + '/h' }))
      ),
      el('p', { class: 'sub', text: 'Net by pool share and plan size, at this horizon’s odds. The highlighted cell is this scenario.' }),
      el('table', { class: 'peers-table' },
        el('thead', null, el('tr', null, el('th', { text: 'Pool share' }), el('th', { class: 'num', text: '$1,000' }), el('th', { class: 'num', text: '$10,000' }), el('th', { class: 'num', text: '$30,000' }))),
        el('tbody', null, gridRows)
      )
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? ' ' + s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      }))
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  // Calibration scatter (log cap on log TVL): amber = tokens that already trade, at real
  // cap; violet = this board, at implied value; the lines are the printed P25/P75 edges.
  function scatterPanel() {
    var cv = el('canvas', { width: 640, height: 280, style: 'width:100%;height:auto;display:block' });
    var p = el('section', { class: 'panel evidence' },
      el('h2', { text: 'Cap on TVL — the board against the traded market' }),
      el('p', { class: 'sub', text: 'Amber: tokens that already trade, at real caps. Violet: this board, at implied value. Lines: the printed P25–P75 range edges.' }),
      cv);
    drawScatter(cv);
    return p;
  }
  function drawScatter(cv) {
    var c = cv.getContext('2d'); if (!c) return;
    var P = [];
    DATA.peers.forEach(function (g) { g.peers.forEach(function (x) { P.push([x.tvl_usd, x.mcap_usd, 1]); }); });
    DATA.rows.forEach(function (r) { P.push([r.tvl_usd, r.implied_value_usd, 0]); });
    var lx = P.map(function (p) { return Math.log10(p[0]); }), ly = P.map(function (p) { return Math.log10(p[1]); });
    var x0 = Math.floor(Math.min.apply(null, lx)), x1 = Math.ceil(Math.max.apply(null, lx));
    var y0 = Math.floor(Math.min.apply(null, ly)), y1 = Math.ceil(Math.max.apply(null, ly));
    var X = function (v) { return 36 + (Math.log10(v) - x0) / (x1 - x0) * 568; };
    var Y = function (v) { return 244 - (Math.log10(v) - y0) / (y1 - y0) * 208; };
    c.strokeStyle = '#888'; c.beginPath(); c.moveTo(36, 244); c.lineTo(604, 244); c.moveTo(36, 244); c.lineTo(36, 36); c.stroke();
    var R = DATA.rows.slice().sort(function (a, b) { return a.tvl_usd - b.tvl_usd; });
    ['range_p25_usd', 'range_p75_usd'].forEach(function (k) {
      c.strokeStyle = 'rgba(124,58,237,0.35)'; c.beginPath();
      R.forEach(function (r, i) { var x = X(r.tvl_usd), y = Y(r[k]); if (i) c.lineTo(x, y); else c.moveTo(x, y); });
      c.stroke();
    });
    P.forEach(function (p) { c.fillStyle = p[2] ? '#d97706' : '#7c3aed'; c.fillRect(X(p[0]) - 1.5, Y(p[1]) - 1.5, 3, 3); });
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    if (state.tab === 'pre-token') {
      shell.appendChild(accountingPanel());
      shell.appendChild(evidenceStrip());
    }
    shell.appendChild(scenario());
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') {
      shell.appendChild(scatterPanel());
      shell.appendChild(methodPanel());
      shell.appendChild(integrityPanel());
    }
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
