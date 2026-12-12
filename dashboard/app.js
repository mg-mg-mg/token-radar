(() => {
'use strict';
const $ = s => document.querySelector(s);
const main = $('main'), board = $('#board'), detail = $('#detail'), form = $('form');
function el(tag, cls, ...content) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  node.append(...content);
  return node;
}
const small = text => el('small', '', text);
const bold = text => el('b', '', text);
const unknown = 'Unreported';
const neutral = unknown + ' · neutral 1×';
const noToken = 'DefiLlama records no token';
const sets = { watch: 'Watchlist', early: 'Early', review: 'Review' };
const tiers = { vault: 'Vault', credit: 'Credit', global: 'Global', category: 'Category' };
const views = { pre: 'Pre-token', trading: 'Trading', recorded: 'Token recorded', aside: 'Set aside' };
const cols = {
  rank: 'Rank', name: 'Protocol', set: 'Set', tvl: 'TVL', growth: '7d TVL', age: 'Tracked',
  peers: 'Peers', value: 'Implied cap', evidence: 'Evidence', token: 'Symbol / Gecko ID',
  cap: 'Reported cap', ratio: 'Cap/TVL', status: 'Cap status', reason: 'Exclusion reason'
};
const layouts = {
  pre: 'rank name set tvl growth age peers value evidence',
  trading: 'name token tvl growth age cap ratio',
  recorded: 'name token tvl growth age status',
  aside: 'name tvl growth age reason'
};
const defaults = { pre: 'value', trading: 'cap', recorded: 'tvl', aside: 'tvl' };
const sortLabel = { name: 'protocol name', age: 'tracking age', value: 'implied market cap',
  cap: 'reported market cap', ratio: 'observed cap/TVL', evidence: 'evidence',
  growth: '7d TVL change', tvl: 'TVL', rank: 'official rank' };
const descriptions = {
  pre: 'TVL × median peer cap/TVL × 7d factor × tracking factor. Pre-token means DefiLlama records no token.',
  trading: 'A token identifier and positive reported cap serve as a snapshot proxy for trading.',
  recorded: 'A token identifier is present, but the snapshot reports no usable market cap.',
  aside: 'Records excluded from discovery, with the first matching rule.'
};
const usd = n => '$' + Math.round(n).toLocaleString('en-US');
function compact(n) {
  for (const [size, suffix] of [[1e9,'B'], [1e6,'M'], [1e3,'K']]) {
    if (n >= size) return '$' + (n / size).toFixed(2) + suffix;
  }
  return usd(n);
}
const percent = (n, digits) => (n > 0 ? '+' : '') + n.toFixed(digits) + '%';
const factor = n => n.toFixed(9) + '×';
const capped = item => Math.abs(item.protocol.change_7d) > 40;
const capStatus = n => n === null ? 'Unreported (null)' : n === 0 ? 'Zero ($0)' : 'Negative (' + usd(n) + ')';
const category = p => p.category ?? '~';
const chains = p => p.chains.length ? p.chains : ['~'];
const display = v => v === '~' ? unknown : v;
function chainText(p) {
  return p.chains.length ? (filter.chain || p.chains[0]) +
    (p.chains.length > 1 ? ' +' + (p.chains.length - 1) : '') : 'Chain unreported';
}
function badge(tag) {
  return el('span', 'badge ' + tag, sets[tag]);
}
function bar(percent) {
  const fill = el('i');
  fill.style.width = percent + '%';
  return el('div', 'bar', fill);
}

let radar, items, view, population, filter, sort, dir, columns, matches;
const inputs = { q: form.elements.q };
const keys = ['set', 'category', 'chain', 'min', 'q'];
const firstDir = key => ['rank', 'name'].includes(key) ? 'asc' : 'desc';
function fragment(slug) {
  const params = new URLSearchParams({ view });
  for (const key of keys) if (filter[key]) params.set(key, filter[key]);
  if (sort !== defaults[view] || dir !== 'desc') {
    params.set('sort', sort);
    params.set('dir', dir);
  }
  if (slug) params.set('p', slug);
  return '#' + params;
}

function select(key, label, options) {
  const input = el('select');
  input.name = key;
  for (const [value, text] of options) input.add(new Option(text, value));
  inputs[key] = input;
  form.lastElementChild.before(el('label', '', label, input));
}

function setupControls(params) {
  form.querySelectorAll('select').forEach(s => s.parentElement.remove());
  for (const [key, label, get] of [['category', 'Category', category], ['chain', 'Chain', chains]]) {
    const values = [...new Set(population.flatMap(i => get(i.protocol)))].sort();
    select(key, label, [['', key === 'chain' ? 'All chains' : 'All categories'],
      ...values.map(v => [v, display(v)])]);
  }
  select('min', 'Minimum TVL', [['', 'Any TVL'], ...[5,10,25,50,100,1000].map(n =>
    [n * 1e6, n === 1000 ? '$1B' : '$' + n + 'M'])]);
  select('set', 'Ranked set', [['', 'All sets'], ...Object.entries(sets)]);
  inputs.set.parentElement.hidden = view !== 'pre';
  for (const key of keys) {
    const input = inputs[key];
    input.value = params.get(key) || '';
    if (!input.value || (key === 'set' && view !== 'pre')) input.value = '';
  }
}

function applies({ protocol:p, tag }) {
  const { q, set, chain, min } = filter;
  return (!set || set === tag) && (!filter.category || filter.category === category(p)) &&
    (!chain || chains(p).includes(chain)) && p.tvl_usd >= Number(min) &&
    (!q || [p.name, p.slug, p.category, ...p.chains, p.symbol, p.gecko_id]
      .some(v => v?.toLowerCase().includes(q.toLowerCase())));
}

function sortValue({ protocol:p, days, row, ratio }) {
  switch (sort) {
    case 'name': return p.name.toLowerCase();
    case 'tvl': return p.tvl_usd;
    case 'growth': return p.change_7d;
    case 'age': return days;
    case 'cap': return p.mcap_usd;
    case 'ratio': return ratio;
    case 'value': return row.implied_value_usd;
    default: return row[sort];
  }
}
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
function byColumn(a, b) {
  const x = sortValue(a), y = sortValue(b);
  return compare(x === null, y === null) || compare(x, y) * (dir === 'asc' ? 1 : -1)
    || compare(a.protocol.slug, b.protocol.slug);
}

function heading(key) {
  const th = el('th', key);
  th.scope = 'col';
  if (!sortLabel[key]) th.append(cols[key]);
  else {
    const button = el('button', '', cols[key]);
    if (sort === key) th.setAttribute('aria-sort', dir === 'asc' ? 'ascending' : 'descending');
    button.onclick = () => {
      dir = sort === key ? (dir === 'asc' ? 'desc' : 'asc') : firstDir(key);
      sort = key;
      update();
      $('th[aria-sort] button').focus({ preventScroll: true });
    };
    th.append(button);
  }
  return th;
}

function rowFor(item, max) {
  const { protocol:p, row, months, pool } = item;
  const link = el('a', '', p.name);
  link.href = fragment(p.slug);
  link.onclick = event => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    history.replaceState({ slug:p.slug, y:scrollY, x:$('.scroll').scrollLeft }, '');
    history.pushState({ fromList:true }, '', link.hash);
    route();
  };
  const cell = (key, ...nodes) => el('td', key, ...nodes);
  const n = p.change_7d;
  const tr = el('tr', '',
    cell('name', link, small((p.category ?? unknown) + ' · ' + chainText(p))),
    cell('tvl', compact(p.tvl_usd)),
    cell('growth', n === null ? small(unknown) : el('span', n < 0 ? 'loss' : n > 0 ? 'gain' : '', percent(n, 2))),
    cell('age', months === null ? small(unknown) : months.toFixed(2) + ' mo'));
  if (row) {
    tr.prepend(cell('rank', '#' + row.rank));
    tr.children[1].after(cell('set', badge(row.tag)));
    if (row.tag === 'review') tr.children[2].append(small('outside watchlist'));
    if (capped(item)) tr.children[4].append(small('capped'));
    tr.append(cell('peers', tiers[pool.tier] + ' · ' + pool.N, small(pool.M.toFixed(3) + '×')),
      cell('value', bold(compact(row.implied_value_usd)), bar(row.implied_value_usd / max * 100)),
      cell('evidence', bold(row.evidence), el('span', '', ' / 100'), bar(row.evidence)));
  } else if (view === 'aside') tr.append(cell('reason', item.reason));
  else {
    tr.firstChild.after(cell('token', p.symbol ?? unknown, small(p.gecko_id ?? unknown)));
    if (view === 'trading') tr.append(cell('cap', usd(p.mcap_usd)), cell('ratio', item.ratio.toFixed(3) + '×'));
    else tr.append(cell('status', 'Cap unavailable', small(capStatus(p.mcap_usd))));
  }
  return tr;
}

function reset() {
  history.replaceState(null, '', '#view=' + view);
  route();
  inputs.q.focus();
}
function results(invalid) {
  const pre = view === 'pre';
  const title = (pre ? 'Ranked' : views[view]) + ' by ' + sortLabel[sort];
  $('h1').textContent = title;
  $('#description').textContent = descriptions[view];
  const count = matches.length + ' of ' + population.length;
  const active = keys.filter(k => filter[k]).map(k => k === 'q' ? '“' + filter.q + '”' :
    (k === 'min' ? 'TVL ≥ ' : '') + inputs[k].selectedOptions[0].text);
  const max = pre ? matches.reduce((m, i) => Math.max(m, i.row.implied_value_usd), 0) : 0;
  if (pre && active.length && max) active.push('Highest ' + usd(max), matches.filter(capped).length + ' capped');
  const summary = $('#summary');
  summary.replaceChildren(bold(count), el('span', '', active.join(' · ') || 'All protocols'),
    el('span', '', cols[sort] + (dir === 'asc' ? ' ↑ Ascending' : ' ↓ Descending')));
  const output = $('#results');
  output.replaceChildren();
  if (invalid) output.append(el('p', 'notice', 'Selected protocol is outside these results. Check the link or reset filters.'));
  if (!matches.length) {
    const clear = el('button', '', 'Clear filters');
    clear.onclick = reset;
    output.append(el('article', '', el('h2', '', 'No matching protocols'), clear));
    return;
  }
  const table = el('table', view, el('caption', 'sr', title + ' · ' + count),
    el('thead', '', el('tr', '', ...columns.map(heading))),
    el('tbody', '', ...matches.map(i => rowFor(i, max))));
  const wrap = el('div', 'scroll', table);
  wrap.tabIndex = 0;
  wrap.setAttribute('role', 'region');
  wrap.setAttribute('aria-label', views[view] + ' protocols');
  output.append(wrap);
}

function update(slug) {
  filter = Object.fromEntries(keys.map(k => [k, inputs[k].value.trim()]));
  matches = population.filter(applies).sort(byColumn);
  const item = slug && matches.find(i => i.protocol.slug === slug);
  history.replaceState(slug ? history.state : null, '', fragment(item && slug));
  board.hidden = !!item;
  detail.hidden = !item;
  if (item) showDetail(item);
  else results(Boolean(slug));
}
function route() {
  const params = new URLSearchParams(location.hash.slice(1));
  view = params.get('view');
  if (!Object.hasOwn(views, view)) view = 'pre';
  population = items.filter(i => i.view === view);
  columns = layouts[view].split(' ');
  const key = params.get('sort');
  sort = columns.includes(key) && sortLabel[key] ? key : defaults[view];
  dir = key === sort && ['asc','desc'].includes(params.get('dir')) ? params.get('dir') : firstDir(sort);
  for (const button of $('nav').children) button.setAttribute('aria-pressed', button.value === view);
  setupControls(params);
  $('#method').open = false;
  const restore = history.state;
  update(params.get('p'));
  scrollTo(0, restore?.y || 0);
  if (restore?.slug && !board.hidden) {
    const index = matches.findIndex(i => i.protocol.slug === restore.slug);
    const link = document.querySelectorAll('tbody a')[index];
    if (link) {
      $('.scroll').scrollLeft = restore.x || 0;
      link.focus({ preventScroll: restore.y !== undefined });
    }
  }
}

const disclosure = (title, ...body) => el('details', '', el('summary', '', title), ...body);
function snapshot(p) {
  const list = el('dl');
  for (let [key, value] of Object.entries({ ...p, as_of: RADAR.as_of, source: RADAR.source })) {
    if (key === 'chains') value = value.join(', ') || unknown;
    list.append(el('dt', '', key), el('dd', '', value ?? unknown));
  }
  return disclosure('Snapshot record', list);
}
function peerTable(peers) {
  const table = el('table', 'pool', el('thead', '', el('tr', '',
    ...['Peer', 'Market cap', 'TVL', 'Cap/TVL'].map(t => el('th', '', t)))));
  const body = el('tbody');
  for (const { protocol:p, ratio, extreme } of peers) {
    const name = el('td', 'name', p.name, small(p.category ?? unknown));
    const value = el('td', '', factor(ratio));
    if (extreme) value.append(small('Extreme'));
    body.append(el('tr', '', name, el('td', '', usd(p.mcap_usd)), el('td', '', usd(p.tvl_usd)), value));
  }
  table.append(body);
  return table;
}
const metric = (label, value) => el('div', '', small(label), bold(value));
const strip = (...metrics) => el('div', 'flex strip', ...metrics);
const line = (...values) => el('div', 'flex line', ...values);
function valuation(item) {
  const { protocol:p, row, estimate, pool, G, T, days, months, evidence } = item;
  const { n, N, M, tier, peers } = pool;
  const points = evidence.points;
  const median = peers.slice(Math.floor((N - 1) / 2), Math.floor(N / 2) + 1);
  const age = days === null ? neutral : days + ' days · ' + months.toFixed(2) + ' mo';
  const change = p.change_7d === null ? neutral : percent(p.change_7d, 4) + (capped(item) ? ' capped at ±40%' : '');
  const value = usd(row.implied_value_usd);
  return el('article', 'valuation',
    line(el('div', '', small('Implied circulating market cap'), el('strong', '', value)),
      el('div', 'evidence', bold('Evidence ' + row.evidence), ' / 100', bar(row.evidence))),
    line(el('h2', '', 'Valuation'), small('Intermediate USD rounded for display')),
    line('TVL', bold(usd(p.tvl_usd)), '× Median', bold(factor(M))),
    line('Base', bold(usd(estimate.base))),
    line('7d TVL', bold(change), '× Growth', bold(factor(G))),
    line('After growth', bold(usd(estimate.afterGrowth))),
    line('Tracked', bold(age), '× Tracking', bold(factor(T))),
    line('Final USD · rounded' + (estimate.capped ? ' and limited' : ''), bold(value)),
    el('h2', '', 'Median contributors'),
    el('p', '', (p.category ?? unknown) + ' · ' + n + ' exact ' + (n === 1 ? 'peer' : 'peers') +
      (n < 5 ? ' falls short of 5. Using ' : ' meets the minimum of 5. Using ') +
      tiers[tier] + ' (' + N + ').'),
    peerTable(median),
    disclosure('All ' + N + ' peers', peerTable(peers)),
    strip(metric('Q1 scenario', usd(item.q1Value)), metric('Median', value), metric('Q3 scenario', usd(item.q3Value))),
    el('h2', '', 'Evidence points' + (evidence.raw === row.evidence ? '' : ' · limited to ' + row.evidence)),
    strip(...Object.entries(points).map(([k,v]) => metric(k === 'source' ? 'Peer source' : k, v))));
}

function farm({ protocol:p, row, plan, pool, estimate, months }) {
  const preview = plan[2].reasons.length > 0;
  const total = key => plan.reduce((sum, step) => sum + step[key], 0);
  const steps = el('ol');
  row.farm_steps.forEach((text, i) => {
    const split = plan[i].action.length;
    steps.append(el('li', '', text.slice(0, split), small(text.slice(split))));
  });
  const guidance = radar.guidance;
  const risks = [plan[3].hazard, 'Parent unverified.'];
  if (p.change_7d === null) risks.push('Growth unreported.');
  if (capped({protocol:p})) risks.push('Growth limited to ±40%.');
  if (months === null) risks.push('Listing date unreported.');
  if (months > 24) risks.push('Tracking factor stops at 24 months.');
  if (estimate.capped) risks.push('Final value limited.');
  if (pool.tier !== 'category') risks.push(tiers[pool.tier] + ' peers span categories.');
  risks.push('No launch or reward is confirmed.');
  return el('article', 'farm',
    line(el('h2', '', 'Farm plan'), el('b', preview ? 'review' : 'gain', preview ? 'Preview only' : 'Conditional test')),
    strip(metric('Capital at risk', 'USD ' + total('capital_usd')), metric('Fee budget', 'USD ' + total('cost_usd')),
      metric('Active minutes', total('minutes') + ' min')),
    steps, el('aside', '', bold(guidance.warning), el('p', '', risks.join(' '))),
    disclosure('Checks and exit rules', el('p', '', guidance.checks),
      el('p', '', preview ? guidance.preview : guidance.funded + ' ' + guidance.exit),
      el('p', '', 'Fees and active time are editorial limits. Quotes and settlement times can vary.')),
    snapshot(p));
}

function observed(item) {
  const { protocol:p, ratio, extreme, reason } = item;
  const article = el('article', '', el('h2', '', views[view]));
  if (view === 'trading') {
    article.append(el('p', '', 'Reported market cap / TVL'),
      bold(usd(p.mcap_usd) + ' / ' + usd(p.tvl_usd) + ' = ' + factor(ratio)),
      el('p', '', 'A token identifier and positive cap qualify this record as a Trading peer.' +
        (extreme ? ' Extreme ratio retained.' : '')));
  } else if (view === 'recorded') {
    article.append(bold('Cap unavailable · ' + capStatus(p.mcap_usd)),
      el('p', '', 'A token identifier is recorded without a positive market cap. This record cannot supply a peer ratio.'));
  } else article.append(bold(reason), el('p', '', 'This record is excluded by the discovery rules.'));
  article.append(el('p', '', 'Only eligible pre-token records receive a rank and farm plan.'), snapshot(p));
  return article;
}

function backToList() {
  if (history.state?.fromList) return history.back();
  history.replaceState({ slug:new URLSearchParams(location.hash.slice(1)).get('p') }, '', fragment());
  route();
}
function showDetail(item) {
  const { protocol:p, row } = item;
  const back = el('a', '', '← Back to results');
  back.href = fragment();
  back.onclick = event => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    backToList();
  };
  const title = el('h1', '', p.name);
  title.tabIndex = -1;
  const token = p.symbol || p.gecko_id ? [p.symbol, p.gecko_id].filter(Boolean).join(' · ') :
    p.mcap_usd === null ? noToken : item.reason;
  const status = row ? ['#' + row.rank, badge(row.tag)] : [views[view]];
  const intro = el('div', 'flex intro', back, ...status, title, el('div', '',
    (p.category ?? unknown) + ' · ' + chainText(p), small('Listed ' + (p.listed_at ?? unknown) + ' · ' + token)));
  detail.replaceChildren(intro, row ? el('div', 'split', valuation(item), farm(item)) : observed(item));
  title.focus({ preventScroll:true });
}

function start() {
  if (!window.RADAR) throw Error('Missing snapshot in data.js');
  if (!window.Fieldwork) throw Error('Missing radar.js model');
  const { rows, as_of, source, floor_usd, watchlist, protocols } = RADAR;
  radar = Fieldwork.buildRadar({ as_of, source, floor_usd, watchlist, protocols });
  if (JSON.stringify(rows) !== JSON.stringify(radar.rows)) throw Error('Supplied rows do not match the rebuilt ranks, values or steps.');
  for (const row of rows) radar.index[row.slug].row = row;
  items = Object.values(radar.index);
  $('#source').textContent = 'DefiLlama · ' + protocols.length + ' protocols';
  $('time').textContent = new Date(as_of).toLocaleDateString('en-GB', {
    day:'numeric', month:'short', year:'numeric', timeZone:'UTC'
  }) + ' UTC';
  $('#provenance').textContent = source;
  $('#floor').textContent = 'Early discoveries fall below ' + usd(floor_usd) +
    ' TVL. Review covers other discoveries at or above it. Implied caps are hypothetical at frozen activity levels. All weights and spending limits are editorial.';
  const covered = watchlist.filter(slug => radar.index[slug].row).length;
  const count = tag => rows.filter(r => r.tag === tag).length;
  $('#counts').append(metric('Watchlist', covered + '/' + watchlist.length),
    metric('Early < ' + compact(floor_usd).replace('.00',''), count('early')), metric('Review', count('review')));
  $('#sparse').textContent = radar.sparse.length + ' categories below five trading peers';
  for (let n = 0; n < 5; n++) {
    const names = radar.sparse.filter(c => c.n === n).map(c => c.category);
    if (names.length) $('#method article').append(el('p', '', bold(n + ' · '), names.join(', ')));
  }
  for (const [key, label] of Object.entries(views)) {
    const button = el('button', '', label, el('span', '', items.filter(i => i.view === key).length));
    button.value = key;
    button.onclick = () => {
      history.pushState(null, '', '#view=' + key);
      route();
    };
    $('nav').append(button);
  }
  form.onsubmit = e => e.preventDefault();
  form.oninput = () => update();
  form.onreset = e => { e.preventDefault(); reset(); };
  history.scrollRestoration = 'manual';
  window.onpopstate = route;
  window.onkeydown = e => {
    if (e.key === 'Escape' && !detail.hidden) backToList();
  };
  route();
  main.dataset.ready = 'true';
}

try {
  start();
} catch (err) {
  const message = el('article', '', el('h1', '', 'Unable to load Fieldwork'), el('p', '', err.message));
  message.setAttribute('role', 'alert');
  main.replaceChildren(message);
} finally {
  main.setAttribute('aria-busy', 'false');
}
})();
