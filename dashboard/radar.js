(function () {
  'use strict';

  function check(ok, message) {
    if (ok) return;
    var error = new Error(message);
    error.name = 'SnapshotError';
    throw error;
  }

  function record(x) {
    return x !== null && typeof x === 'object' && !Array.isArray(x);
  }

  function text(x) {
    return typeof x === 'string' && x.trim().length > 0;
  }

  function slug(x) {
    return text(x) && x.length <= 128 && !/\s/.test(x);
  }

  function integer(x) {
    return typeof x === 'number' && Math.abs(x) <= 9007199254740991 && x % 1 === 0;
  }

  function day(x) {
    if (typeof x !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(x)) return false;
    var ms = Date.parse(x + 'T00:00:00Z');
    return isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === x;
  }

  function bySlug(a, b) {
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  }

  function noToken(p) {
    return p.gecko_id === null && p.symbol === null && p.mcap_usd === null;
  }

  function validate(s) {
    check(record(s), 'Expected a snapshot object');
    check(day(s.as_of), 'Invalid as_of');
    check(text(s.source), 'Invalid source');
    check(integer(s.floor_usd) && s.floor_usd > 0, 'Invalid floor_usd');
    check(Array.isArray(s.protocols), 'Expected protocols array');
    check(Array.isArray(s.watchlist), 'Expected watchlist array');
    var seen = Object.create(null);
    var protocols = s.protocols.map(function (p, i) {
      var where = 'protocols[' + i + ']';
      check(record(p) && slug(p.slug), where + ': invalid record or slug');
      where += ' ' + p.slug + ': ';
      check(!seen[p.slug], where + 'duplicate slug');
      seen[p.slug] = p;
      check(text(p.name), where + 'invalid name');
      ['category', 'gecko_id', 'symbol'].forEach(function (key) {
        check(p[key] === null || text(p[key]), where + 'invalid or missing ' + key);
      });
      check(Array.isArray(p.chains) && p.chains.every(text), where + 'invalid chains');
      check(integer(p.tvl_usd) && p.tvl_usd > 0, where + 'invalid tvl_usd');
      check(p.mcap_usd === null || integer(p.mcap_usd), where + 'invalid mcap_usd');
      check(p.change_7d === null || (typeof p.change_7d === 'number' && isFinite(p.change_7d)),
        where + 'invalid change_7d');
      check(p.listed_at === null || (day(p.listed_at) && p.listed_at <= s.as_of),
        where + 'invalid or future listed_at');
      check(Object.keys(p).length === 10, where + 'unexpected fields');
      return {
        slug: p.slug, name: p.name, category: p.category, chains: p.chains,
        tvl_usd: p.tvl_usd, change_7d: p.change_7d, mcap_usd: p.mcap_usd,
        listed_at: p.listed_at, gecko_id: p.gecko_id, symbol: p.symbol
      };
    });
    s.watchlist.forEach(function (id, i) {
      check(slug(id), 'Invalid slug at watchlist[' + i + ']');
      check(seen[id], 'Unknown watchlist slug ' + id);
      check(noToken(seen[id]), 'Token evidence on watchlist for ' + id);
    });
    var watchlist = s.watchlist.slice().sort();
    watchlist.forEach(function (id, i) {
      check(id !== watchlist[i - 1], 'Duplicate watchlist slug ' + id);
    });
    return {
      as_of: s.as_of, source: s.source, floor_usd: s.floor_usd,
      watchlist: watchlist, protocols: protocols.sort(bySlug)
    };
  }

  function parseSnapshot(json) {
    var snapshot;
    try {
      snapshot = JSON.parse(json);
    } catch (e) {
      check(false, 'Invalid snapshot JSON: ' + e.message);
    }
    return validate(snapshot);
  }

  var excluded = ['CEX', 'Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking',
    'Liquid Restaking', 'Restaked BTC', 'Anchor BTC', 'Decentralized BTC'];

  function exclusionReason(p) {
    if (excluded.indexOf(p.category) >= 0) return p.category + ' excluded from discovery';
    if (/\s(v\d+(\.\d+)?|\d+\.\d+)$/i.test(p.name)) return 'Versioned product name';
    if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return 'Wrapped or staking product name';
    if (/^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)/i.test(p.name)) {
      return 'Exchange name prefix';
    }
    return null;
  }

  function ageDays(asOf, listed) {
    return listed === null ? null :
      (Date.parse(asOf + 'T00:00:00Z') - Date.parse(listed + 'T00:00:00Z')) / 86400000;
  }

  function classifyProtocol(p, s) {
    var days = ageDays(s.as_of, p.listed_at);
    var item = { protocol: p, days: days, months: days === null ? null : days / 30.4375 };
    if (p.gecko_id !== null || p.symbol !== null) {
      item.view = p.mcap_usd > 0 ? 'trading' : 'recorded';
      if (item.view === 'trading') item.ratio = p.mcap_usd / p.tvl_usd;
    } else {
      var watch = s.watchlist.indexOf(p.slug) >= 0;
      item.reason = !noToken(p) ? 'Cap without token identifiers' : watch ? null : exclusionReason(p);
      item.view = item.reason ? 'aside' : 'pre';
      if (!item.reason) item.tag = watch ? 'watch' : p.tvl_usd < s.floor_usd ? 'early' : 'review';
    }
    return item;
  }

  var vaults = ['Risk Curators', 'Onchain Capital Allocator', 'Liquidity Manager',
    'Yield', 'Yield Aggregator', 'Farm'];
  var credit = ['Lending', 'Uncollateralized Lending', 'CDP', 'CDP Manager',
    'Collateral Markets', 'Collateral Management'];

  function family(category) {
    if (vaults.indexOf(category) >= 0 || category === 'Leveraged Farming') return 'vault';
    if (credit.indexOf(category) >= 0) return 'credit';
    return null;
  }

  function buildPeerIndex(items) {
    var pools = { global: [], vault: [], credit: [], category: Object.create(null) };
    items.forEach(function (item) {
      var p = item.protocol;
      if (p.category !== null) pools.category[p.category] = [];
      if (item.view === 'trading') {
        item.extreme = item.ratio < 0.001 || item.ratio > 10;
        pools.global.push(item);
      }
    });
    check(pools.global.length >= 5, 'Fewer than five trading peers globally');
    pools.global.sort(function (a, b) {
      return a.ratio - b.ratio || bySlug(a.protocol, b.protocol);
    });
    pools.global.forEach(function (peer) {
      var category = peer.protocol.category;
      if (category !== null) pools.category[category].push(peer);
      var group = family(category);
      if (group) pools[group].push(peer);
    });
    return pools;
  }

  function quartile(peers, p) {
    var h = (peers.length - 1) * p;
    var i = Math.floor(h);
    var low = peers[i].ratio;
    return low + (peers[Math.ceil(h)].ratio - low) * (h - i);
  }

  function peerMultiple(category, pools) {
    var exact = category === null ? [] : pools.category[category];
    var group = family(category);
    var tier = exact.length >= 5 ? 'category' : group && pools[group].length >= 5 ? group : 'global';
    var peers = tier === 'category' ? exact : pools[tier];
    var n = peers.length;
    var mid = Math.floor(n / 2);
    return {
      tier: tier, n: exact.length, N: n, peers: peers,
      M: n % 2 ? peers[mid].ratio : (peers[mid - 1].ratio + peers[mid].ratio) / 2,
      Q1: quartile(peers, 0.25), Q3: quartile(peers, 0.75)
    };
  }

  function clamp(x, low, high) {
    return Math.min(high, Math.max(low, x));
  }

  function growthFactor(change) {
    return 1 + clamp(change === null ? 0 : change, -40, 40) / 200;
  }

  function maturityFactor(months) {
    return months === null ? 1 : 0.85 + 0.25 * Math.min(months, 24) / 24;
  }

  function impliedValue(tvl, multiple, growth, maturity) {
    var base = tvl * multiple;
    var afterGrowth = base * growth;
    var rounded = Math.round(afterGrowth * maturity);
    var value = clamp(rounded, 1, 100000000000000);
    return { base: base, afterGrowth: afterGrowth, value: value, capped: rounded !== value };
  }

  function confidence(item) {
    var pool = item.pool;
    var spread = pool.Q3 / pool.Q1;
    var change = item.protocol.change_7d;
    var points = {
      source: pool.tier === 'category' ? 35 : pool.tier === 'global' ? 0 : 20,
      depth: Math.min(20, 2 * pool.n),
      dispersion: spread <= 4 ? 15 : spread <= 10 ? 8 : 0,
      growth: change === null ? 0 : Math.abs(change) > 40 ? 5 : 15,
      history: item.days === null ? 0 : item.days < 90 ? 5 : 15,
      review: item.tag === 'review' ? -10 : 0
    };
    var raw = Object.keys(points).reduce(function (sum, key) { return sum + points[key]; }, 0);
    return { points: points, raw: raw, score: clamp(raw, 0, 100) };
  }

  function actionFor(category, amount) {
    var usd = 'USD ' + amount;
    if (vaults.indexOf(category) >= 0) return {
      verify: 'vault',
      quote: 'Preview ' + usd + ' in a supported vault asset. Check the share quote, minimum and withdrawal queue.',
      enter: 'deposit ' + usd + ' once without leverage.',
      quantity: 'share count',
      exit: 'Redeem the test shares. Compare underlying returned with the deposit',
      paper: 'Record the quoted shares on paper only. Do not sign.',
      reconcile: 'Compare the redemption quote after fees with ' + usd + '. Log the dated difference or missing withdrawal term.',
      hazard: 'A withdrawal queue can delay redemption.'
    };
    if (category === 'Lending') return {
      quote: 'Quote supplying ' + usd + ' of one supported asset and withdrawing it. Check caps, minimums and available liquidity for both.',
      enter: 'supply ' + usd + ' once with borrowing off.',
      quantity: 'supplied units',
      exit: 'Withdraw the test supply. Compare the balance with the starting balance',
      paper: 'Record the supply quote with borrowing off. Do not sign.',
      reconcile: 'Compare the withdrawal quote after fees with ' + usd + '. Log the dated gap or missing liquidity figure.',
      hazard: 'Available withdrawal liquidity can change.'
    };
    if (category === 'Dexs') return {
      quote: 'Pick a supported spot pair. Quote ' + usd + ' forward and the expected fill back. Record minimum output and both fees.',
      enter: 'swap ' + usd + ' once at spot with a minimum output.',
      quantity: 'fill',
      exit: 'Reverse only the fill. Compare returned units with the starting amount',
      paper: 'Record the quoted spot fill on paper only. Do not sign.',
      reconcile: 'Compare the reverse quote after fees with ' + usd + '. Log the date and round-trip loss or the missing exit quote.',
      hazard: 'Price movement and fees can reduce the reverse fill.'
    };
    if (category === 'RWA') return {
      verify: 'issuer',
      quote: 'Check permitted regions, identity requirements, custody and the minimum subscription. Stop if ' + usd + ' is below it.',
      paper: 'Preview a ' + usd + ' subscription and write down units and charges without sending funds.',
      reconcile: 'Check when those units could be redeemed. Record the payout after charges, settlement delay or missing redemption term.',
      hazard: 'Redemption may depend on issuer approval.'
    };
    if (['CeDeFi', 'Crypto Card Issuer', 'Payments'].indexOf(category) >= 0) return {
      quote: 'Check access, region, custody and minimums for a ' + usd + ' payment and refund. Quote fees both ways.',
      paper: 'Preview the payment and record charges without signing.',
      reconcile: 'Compare the refund after charges with ' + usd + '. Log the dated difference, settlement delay or missing refund term.',
      hazard: 'A refund may be delayed or unavailable.'
    };
    if (['CDP', 'CDP Manager', 'Collateral Markets', 'Uncollateralized Lending',
      'Dual-Token Stablecoin', 'Stablecoin Wrapper'].indexOf(category) >= 0) return {
      quote: 'Check collateral, reserve or counterparty terms for ' + usd + '. Quote issuance or credit and its reversal, including fees and minimums.',
      paper: 'Model the quoted liability without signing.',
      reconcile: 'Compare repayment or redemption requirements with ' + usd + '. Log the dated shortfall or missing term.',
      hazard: 'Repayment may exceed the quoted proceeds.'
    };
    if (['Basis Trading', 'Derivatives', 'Interest Rate Derivatives', 'Leveraged Farming',
      'Prediction Market', 'OTC Marketplace'].indexOf(category) >= 0) return {
      quote: 'Check margin, settlement, minimums and close rules. Quote a ' + usd + ' entry and exit with fees.',
      paper: 'Record a paper entry quote and maximum stated loss if available. Do not sign.',
      reconcile: 'Compare the paper close after funding and spread with ' + usd + '. Log the dated difference or missing close term.',
      hazard: 'Close costs and settlement terms may change.'
    };
    if (['Staking Pool', 'Restaking', 'Indexes'].indexOf(category) >= 0) return {
      quote: 'Check basket or validator exposure and penalties. Quote ' + usd + ' in and out, including minimums and fees.',
      paper: 'Preview shares or units without signing.',
      reconcile: 'Compare exit units after penalties with ' + usd + '. Log the dated difference, delay or missing exit term.',
      hazard: 'Exit delays or penalties may apply.'
    };
    return {
      unknown: ['Insurance', 'Governance Incentives', 'Chain'].indexOf(category) < 0,
      quote: 'Find a documented user action and its prerequisites. Check minimums, fees and exit terms for a ' + usd + ' example.',
      paper: 'Record the applicable premium, voting requirement or network fee without signing.',
      reconcile: 'Check cancellation, expiry or finality. Log the dated difference from ' + usd + ', any nonrecoverable cost or the missing term.',
      hazard: 'The action may be irreversible.'
    };
  }

  function previewReasons(p, tag, days, route) {
    var reasons = [];
    if (route.unknown) reasons.push('Preview only due to unverified product type.');
    else if (!route.enter) reasons.push('Keep this ' + p.category + ' test on paper.');
    if (tag === 'review') reasons.push('Outside watchlist with unresolved parent.');
    if (!p.chains.length) reasons.push('Chain unreported.');
    if (days === null) reasons.push('Tracking age unreported.');
    else if (days < 90) reasons.push('Only ' + days + ' days tracked, below 90.');
    var change = p.change_7d;
    if (change === null) reasons.push('Seven-day TVL change unreported.');
    else if (Math.abs(change) > 40) {
      reasons.push('Seven-day TVL ' + (change > 0 ? 'rose ' : 'fell ') + Math.abs(change) +
        '%, beyond the 40% bound.');
    }
    return reasons;
  }

  function farmPlan(p, tag, days, floor) {
    var amount = p.tvl_usd < floor ? 10 : p.tvl_usd < 1000000000 ? 20 : 25;
    var route = actionFor(p.category, amount);
    var reasons = previewReasons(p, tag, days, route);
    var preview = reasons.length > 0;
    var chain = p.chains[0];
    var identity;
    if (!chain) {
      identity = 'Chain unreported. Identify a supported network and verify the official ' + p.name +
        ' product, parent and token status.';
    } else if (route.verify === 'vault') {
      identity = 'Confirm ' + p.name + ' manages the vault on ' + chain + '. Check its parent and token status.';
    } else if (route.verify === 'issuer') {
      identity = 'Match ' + p.name + ' on ' + chain + ' to the issuer and check its parent and token status.';
    } else {
      identity = 'Verify the ' + p.name + ' app, parent and token status on ' + chain + '.';
    }
    identity += ' DefiLlama records no token.';
    if (tag === 'review') identity += ' Resolve the parent before any future funded activity.';

    var quote = route.quote;
    var entry, exit;
    if (preview) {
      entry = reasons.join(' ') + ' ' + route.paper;
      exit = route.reconcile;
    } else {
      quote += ' Skip if locked or either leg costs over USD 2.';
      entry = 'If verified, ' + route.enter + ' Limit approval to that amount and save the ' +
        route.quantity + ' and receipt.';
      exit = route.exit + ' and log both transaction IDs, fees and loss.';
    }
    var fee = preview ? 0 : 2;
    return [
      { action: identity, cost_usd: 0, minutes: 5, capital_usd: 0 },
      { action: quote, cost_usd: 0, minutes: 8, capital_usd: 0 },
      { action: entry, cost_usd: fee, minutes: 8, capital_usd: preview ? 0 : amount, reasons: reasons },
      { action: exit, cost_usd: fee, minutes: 7, capital_usd: 0, hazard: route.hazard }
    ];
  }

  function stepText(step, slug, index) {
    var line = (step.action + ' Cost USD ' + step.cost_usd + ' · ' + step.minutes + ' min.').trim();
    check(line.length >= 20 && line.length <= 600, slug + ' step ' + (index + 1) + ' outside 20–600 characters');
    return line;
  }

  function selectCandidates(items, pools, floor) {
    return items.filter(function (item) {
      return item.view === 'pre';
    }).map(function (item) {
      var p = item.protocol;
      var pool = peerMultiple(p.category, pools);
      item.pool = pool;
      item.G = growthFactor(p.change_7d);
      item.T = maturityFactor(item.months);
      item.estimate = impliedValue(p.tvl_usd, pool.M, item.G, item.T);
      item.q1Value = impliedValue(p.tvl_usd, pool.Q1, item.G, item.T).value;
      item.q3Value = impliedValue(p.tvl_usd, pool.Q3, item.G, item.T).value;
      item.evidence = confidence(item);
      item.plan = farmPlan(p, item.tag, item.days, floor);
      item.row = {
        slug: p.slug, name: p.name, rank: 0, implied_value_usd: item.estimate.value,
        tag: item.tag, evidence: item.evidence.score,
        farm_steps: item.plan.map(function (step, i) { return stepText(step, p.slug, i); })
      };
      return item.row;
    });
  }

  function rankBoard(rows) {
    rows.sort(function (a, b) {
      return b.implied_value_usd - a.implied_value_usd || bySlug(a, b);
    });
    rows.forEach(function (row, i) { row.rank = i + 1; });
    return rows;
  }

  function buildRadar(snapshot) {
    var s = validate(snapshot);
    var index = Object.create(null);
    var items = s.protocols.map(function (p) {
      var item = classifyProtocol(p, s);
      index[p.slug] = item;
      return item;
    });
    var pools = buildPeerIndex(items);
    var rows = rankBoard(selectCandidates(items, pools, s.floor_usd));
    var sparse = Object.keys(pools.category).sort().filter(function (category) {
      return pools.category[category].length < 5;
    }).map(function (category) {
      return { category: category, n: pools.category[category].length };
    });
    return {
      rows: rows, index: index, sparse: sparse,
      guidance: {
        warning: 'Check live terms and both fee quotes before entry. Losses can exceed fees. No reward is assumed.',
        checks: 'Verify the official product, network, asset, availability, restrictions, eligibility and exit. Stop if anything is unclear. Never raise the amount to meet a minimum. Save a dated result even if you stop.',
        preview: 'Compare both quotes for the same amount without signing. Log the dated difference or the missing term even if you stop.',
        funded: 'Use existing funds on that chain only. Include approvals and network fees in each budget. If any check fails, skip signing. Preview only if both quotes are available.',
        exit: 'Save the dated result. If exit fails, record the failure and outstanding exposure, add no funds and reassess exit cost.'
      }
    };
  }

  var Fieldwork = { parseSnapshot: parseSnapshot, buildRadar: buildRadar };
  globalThis.Fieldwork = Fieldwork;
  if (typeof module !== 'undefined' && module.exports) module.exports = Fieldwork;
}());
