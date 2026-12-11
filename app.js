(function () {
  "use strict";
  var E = window.BasketEngine;
  var DAY = 86400000;

  var PRESETS = [
    { id: "coffee", label: "A flat white, $4.50", items: [{ kind: "usd", usd: 4.5 }],
      note: "A fixed dollar price. The coffee costs the same dollars every day, so all of the change below is the token." },
    { id: "phone", label: "A new phone, $999", items: [{ kind: "usd", usd: 999 }],
      note: "A fixed dollar price. All of the change below is the token." },
    { id: "rent", label: "A month of rent, $900", items: [{ kind: "usd", usd: 900 }],
      note: "A fixed dollar price. All of the change below is the token." },
    { id: "bag", label: "100 JUP", items: [{ kind: "token", symbol: "JUP", qty: 100 }],
      note: "A token-priced thing. Both legs move here: JUP's own dollar price and the token you are pricing it in." },
    { id: "car", label: "A used car, $9,000", items: [{ kind: "usd", usd: 9000 }],
      note: "A fixed dollar price. All of the change below is the token." },
    { id: "custom", label: "A custom dollar amount", items: [], note: "Type any dollar amount. All of the change below is the token." }
  ];

  var TOKENS = [
    { symbol: "SOL", label: "SOL", cg: "solana", mint: "So11111111111111111111111111111111111111112" },
    { symbol: "JUP", label: "JUP", cg: "jupiter-exchange-solana", mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN" },
    { symbol: "USDC", label: "USDC (pegged at $1)", stable: true }
  ];

  var CG = "https://api.coingecko.com/api/v3";
  var GT = "https://api.geckoterminal.com/api/v2";
  var RPC = "https://solana-rpc.publicnode.com";

  var state = {
    snapshot: null,
    priceIndex: {},
    onchain: {},
    pools: {},
    source: {},
    presetId: "phone",
    token: "SOL",
    customUsd: 250,
    inflight: {},
    booted: false
  };

  function el(id) { return document.getElementById(id); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function begin(kind, symbol) {
    var key = kind + ":" + symbol;
    state.inflight[key] = (state.inflight[key] || 0) + 1;
  }
  function finish(kind, symbol) {
    var key = kind + ":" + symbol;
    state.inflight[key] = Math.max(0, (state.inflight[key] || 1) - 1);
  }
  // True while a request for this panel is still out, including the stretch of
  // boot before it has started, so no panel ever reads "unavailable" mid-flight.
  function busy(kind, symbol) {
    if (state.booted === false) return true;
    return (state.inflight[kind + ":" + symbol] || 0) > 0;
  }

  function fmtUsd(n) {
    if (n === null || !isFinite(n)) return "-";
    return "$" + n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtToken(n, symbol) {
    if (n === null || !isFinite(n)) return "-";
    var digits = n >= 100 ? 1 : n >= 1 ? 3 : 5;
    return n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: digits }) + " " + symbol;
  }
  function fmtPct(p) {
    if (p === null || !isFinite(p)) return "-";
    var s = (p * 100).toFixed(1) + "%";
    return (p > 0 ? "+" : "") + s;
  }
  function fmtDate(ts) {
    return new Date(ts).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  }
  function fmtBig(n) {
    if (n === null || !isFinite(n)) return "-";
    if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
    if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
    if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
    return String(Math.round(n));
  }

  async function getJson(url, init) {
    var res = await fetch(url, init);
    if (!res.ok) throw new Error(url + " -> " + res.status);
    return res.json();
  }

  async function loadSnapshot() {
    try {
      state.snapshot = await getJson("snapshot.json", { cache: "no-store" });
    } catch (err) {
      state.snapshot = null;
    }
  }

  function snapshotPrices(symbol) {
    var s = state.snapshot && state.snapshot.tokens && state.snapshot.tokens[symbol];
    return s ? s.prices : null;
  }

  async function loadHistory(token) {
    if (token.stable) {
      var sol = state.priceIndex.SOL || snapshotPrices("SOL") || [];
      state.priceIndex.USDC = sol.map(function (p) { return [p[0], 1]; });
      state.source.USDC = "pegged";
      return;
    }
    var url = CG + "/coins/" + token.cg + "/market_chart?vs_currency=usd&days=365&interval=daily";
    begin("prices", token.symbol);
    try {
      var data = await getJson(url);
      if (!data.prices || !data.prices.length) throw new Error("empty");
      state.priceIndex[token.symbol] = data.prices;
      state.source[token.symbol] = "live";
    } catch (err) {
      var snap = snapshotPrices(token.symbol);
      if (snap) {
        state.priceIndex[token.symbol] = snap;
        state.source[token.symbol] = "snapshot";
      } else {
        state.source[token.symbol] = "missing";
      }
    } finally {
      finish("prices", token.symbol);
    }
  }

  async function loadOnchain(token) {
    if (!token.mint) return;
    var tokenUrl = GT + "/networks/solana/tokens/" + token.mint;
    var poolsUrl = GT + "/networks/solana/tokens/" + token.mint + "/pools?page=1";
    begin("onchain", token.symbol);
    try {
      var t = (await getJson(tokenUrl)).data.attributes;
      state.onchain[token.symbol] = {
        name: t.name, decimals: t.decimals, supply: Number(t.total_supply),
        reserve: t.total_reserve_in_usd === undefined ? null : Number(t.total_reserve_in_usd),
        state: "live"
      };
    } catch (err) {
      var s = state.snapshot && state.snapshot.token_onchain && state.snapshot.token_onchain[token.symbol];
      if (s) {
        state.onchain[token.symbol] = { name: s.name, decimals: s.decimals, supply: Number(s.total_supply),
          reserve: s.total_reserve_in_usd === null ? null : Number(s.total_reserve_in_usd), state: "snapshot" };
      }
    }
    await sleep(1100);
    try {
      var d = await getJson(poolsUrl);
      var pools = (d.data || []).filter(function (p) {
        return p.attributes.name.indexOf(token.symbol + " /") === 0;
      }).slice(0, 2).map(function (p) {
        var a = p.attributes;
        return { name: a.name, address: a.address, reserve: Number(a.reserve_in_usd),
          vol24: a.volume_usd && a.volume_usd.h24 ? Number(a.volume_usd.h24) : null };
      });
      if (pools.length) state.pools[token.symbol] = { pools: pools, state: "live" };
    } catch (err) {
      var sp = state.snapshot && state.snapshot.pools && state.snapshot.pools[token.symbol];
      if (sp && sp.length) {
        state.pools[token.symbol] = {
          pools: sp.map(function (p) {
            return { name: p.name, address: p.address, reserve: Number(p.reserve_usd),
              vol24: p.volume_usd_h24 ? Number(p.volume_usd_h24) : null };
          }),
          state: "snapshot"
        };
      }
    } finally {
      finish("onchain", token.symbol);
    }
  }

  async function loadMint(token) {
    if (!token.mint) return;
    var body = { jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [token.mint, { encoding: "jsonParsed" }] };
    begin("onchain", token.symbol);
    try {
      var r = await getJson(RPC, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      var value = r.result && r.result.value;
      var info = value && value.data && value.data.parsed && value.data.parsed.info;
      if (!info) throw new Error("no mint info");
      state.onchain[token.symbol] = Object.assign({}, state.onchain[token.symbol] || {}, {
        mintDecimals: info.decimals, mintSupply: Number(info.supply),
        mintAuthority: info.mintAuthority, freezeAuthority: info.freezeAuthority, mintState: "live"
      });
    } catch (err) {
      var s = state.snapshot && state.snapshot.mints && state.snapshot.mints[token.symbol];
      if (s) {
        state.onchain[token.symbol] = Object.assign({}, state.onchain[token.symbol] || {}, {
          mintDecimals: s.decimals, mintSupply: Number(s.supply),
          mintAuthority: s.mint_authority, freezeAuthority: s.freeze_authority, mintState: "snapshot"
        });
      }
    } finally {
      finish("onchain", token.symbol);
    }
  }

  function currentItems() {
    if (state.presetId === "custom") return [{ kind: "usd", usd: state.customUsd }];
    var p = PRESETS.filter(function (x) { return x.id === state.presetId; })[0];
    return p ? p.items : [];
  }

  function renderSpark(series, bestTs) {
    var svg = el("spark");
    if (!series.length) { svg.innerHTML = ""; return; }
    var values = series.map(function (p) { return p.amount; });
    var min = Math.min.apply(null, values);
    var max = Math.max.apply(null, values);
    var span = max - min || 1;
    var w = 600, h = 140, pad = 6;
    var pts = series.map(function (p, i) {
      var x = pad + (i / Math.max(1, series.length - 1)) * (w - pad * 2);
      var y = h - pad - ((p.amount - min) / span) * (h - pad * 2);
      return [x, y];
    });
    var path = pts.map(function (p, i) { return (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1); }).join(" ");
    var area = path + " L" + (w - pad) + " " + (h - pad) + " L" + pad + " " + (h - pad) + " Z";
    var idx = series.findIndex(function (p) { return p.ts === bestTs; });
    var dot = idx >= 0 ? pts[idx] : null;
    svg.innerHTML =
      '<path d="' + area + '" fill="rgba(94,234,212,0.10)"></path>' +
      '<path d="' + path + '" fill="none" stroke="#5eead4" stroke-width="2"></path>' +
      (dot ? '<circle cx="' + dot[0].toFixed(1) + '" cy="' + dot[1].toFixed(1) + '" r="4" fill="#5eead4"></circle>' : "");
  }

  function renderSplitRow(container, title, thenTs, nowTs, items, tokenSymbol) {
    var itemUsdThen = E.basketUsdAt(items, state.priceIndex, thenTs);
    var itemUsdNow = E.basketUsdAt(items, state.priceIndex, nowTs);
    var tokThen = E.valueAtOrBefore(state.priceIndex[tokenSymbol], thenTs);
    var tokNow = E.valueAtOrBefore(state.priceIndex[tokenSymbol], nowTs);
    if (itemUsdThen === null || !tokThen || !tokNow) return;
    var s = E.splitChange(itemUsdThen, itemUsdNow, tokThen[1], tokNow[1]);
    if (!s) return;
    var totalAbs = Math.abs(s.item) + Math.abs(s.token);
    var itemPct = totalAbs ? (Math.abs(s.item) / totalAbs) * 100 : 50;
    var tokenPct = 100 - itemPct;
    var row = document.createElement("div");
    row.className = "splitRow";
    row.innerHTML =
      '<div class="splitHead"><span>' + title + '</span><span>costs ' + fmtPct(s.total) + '</span></div>' +
      '<div class="bar">' +
        (itemPct > 0.5 ? '<span class="legItem" style="width:' + itemPct.toFixed(1) + '%">thing ' + fmtPct(s.item) + '</span>' : '') +
        (tokenPct > 0.5 ? '<span class="legToken" style="width:' + tokenPct.toFixed(1) + '%">' + tokenSymbol + ' ' + fmtPct(s.token) + '</span>' : '') +
        (totalAbs === 0 ? '<span class="legEmpty" style="width:100%">nothing moved</span>' : '') +
      '</div>' +
      '<div class="splitLegs">the thing ' + fmtPct(s.item) + ' \u00b7 ' + tokenSymbol + ' ' + fmtPct(s.token) +
      ' \u00b7 together ' + fmtPct(s.total) + '</div>';
    container.appendChild(row);
  }

  function render() {
    var items = currentItems();
    var token = TOKENS.filter(function (t) { return t.symbol === state.token; })[0];
    var prices = state.priceIndex[state.token];
    var preset = PRESETS.filter(function (p) { return p.id === state.presetId; })[0];
    el("presetNote").textContent = preset ? preset.note : "";

    if (!prices || !prices.length) {
      var pricesLoading = busy("prices", state.token);
      el("headlineAmount").textContent = pricesLoading ? "loading price series..." : "no price data";
      el("headlineSub").textContent = pricesLoading
        ? "CoinGecko market_chart is still answering. This panel fills in when it does."
        : "The live call and the bundled snapshot both came back empty for " + token.symbol + ".";
      renderOnchain();
      return;
    }

    var now = prices[prices.length - 1][0];
    var usdNow = E.basketUsdAt(items, state.priceIndex, now);
    var tokNow = prices[prices.length - 1][1];
    var amountNow = E.costInToken(usdNow, tokNow);

    el("headlineAmount").textContent = fmtToken(amountNow, token.symbol);
    el("headlineSub").textContent = fmtUsd(usdNow) + " at " + fmtUsd(tokNow) + " per " + token.symbol +
      " (" + fmtDate(now) + ")";

    [30, 365].forEach(function (days) {
      var thenTs = now - days * DAY;
      var point = E.valueAtOrBefore(prices, thenTs);
      var usdThen = E.basketUsdAt(items, state.priceIndex, thenTs);
      if (!point || usdThen === null) return;
      var amountThen = E.costInToken(usdThen, point[1]);
      var delta = E.pct(amountThen, amountNow);
      var suffix = days === 30 ? "30" : "365";
      el("cmp" + suffix).textContent = fmtToken(amountThen, token.symbol);
      var d = el("cmp" + suffix + "d");
      d.textContent = fmtPct(delta) + " since";
      d.className = "compareDelta " + (delta > 0 ? "up" : delta < 0 ? "down" : "");
    });

    var splitBox = el("splitRows");
    splitBox.innerHTML = "";
    renderSplitRow(splitBox, "vs 30 days ago", now - 30 * DAY, now, items, token.symbol);
    renderSplitRow(splitBox, "vs 1 year ago", now - 365 * DAY, now, items, token.symbol);

    var from = now - 90 * DAY;
    var series = E.costSeries(items, state.priceIndex, prices, from, now);
    var best = E.cheapestDay(items, state.priceIndex, prices, from, now);
    if (best) {
      el("cheapestAmount").textContent = fmtToken(best.amount, token.symbol) + " on " + fmtDate(best.ts);
      var cheaperDays = E.percentile(series.map(function (p) { return p.amount; }), best.amount);
      el("cheapestSub").textContent = "Waiting until today cost " + fmtToken(Math.abs(best.extraIfBoughtToday), token.symbol) +
        (best.extraIfBoughtToday >= 0 ? " more" : " less") + " (" + fmtPct(best.extraPct) + "), and only " +
        Math.round(cheaperDays * 100) + "% of the last " + best.days + " days were cheaper.";
      renderSpark(series, best.ts);
      el("sparkNote").textContent = "Cost of this basket in " + token.symbol + ", one point per day, cheapest day marked.";
    }

    renderOnchain();
    renderReceipts(now, tokNow, usdNow, amountNow, items, token);
  }

  function renderOnchain() {
    var token = TOKENS.filter(function (t) { return t.symbol === state.token; })[0];
    var oc = state.onchain[state.token] || {};
    var pool = state.pools[state.token] && state.pools[state.token].pools[0];
    var rows = [];
    if (oc.name) rows.push(["Token", oc.name + " (" + token.symbol + ")"]);
    if (oc.mintDecimals !== undefined) rows.push(["Mint decimals (Solana RPC)", String(oc.mintDecimals)]);
    if (oc.mintSupply !== undefined) {
      var supply = oc.mintSupply / Math.pow(10, oc.mintDecimals || 0);
      rows.push(["Mint supply (Solana RPC)", supply === 0
        ? "0 on the mint: wrapped SOL balances live in token accounts"
        : fmtBig(supply) + " " + token.symbol]);
    }
    if (oc.mintAuthority !== undefined) rows.push(["Mint authority", oc.mintAuthority === null ? "none (fixed supply)" : oc.mintAuthority.slice(0, 8) + "..."]);
    if (oc.freezeAuthority !== undefined) rows.push(["Freeze authority", oc.freezeAuthority === null ? "none" : oc.freezeAuthority.slice(0, 8) + "..."]);
    if (pool) {
      rows.push(["Deepest pool", pool.name]);
      rows.push(["Pool depth", fmtUsd(pool.reserve)]);
      if (pool.vol24) rows.push(["Pool volume 24h", fmtUsd(pool.vol24)]);
    }
    if (!rows.length) {
      rows.push(["Onchain facts", busy("onchain", state.token)
        ? "loading from Solana RPC and GeckoTerminal..."
        : token.mint ? "unavailable: the live calls and the bundled snapshot both came back empty"
        : "not read for " + token.symbol + " (pegged at $1, no mint lookup)"]);
    }
    el("onchainRows").innerHTML = rows.map(function (r) {
      return '<span class="k">' + r[0] + '</span><span class="v">' + r[1] + "</span>";
    }).join("");
  }

  function renderReceipts(now, tokNow, usdNow, amountNow, items, token) {
    var rows = [];
    function push(label, value, source, url, status) {
      rows.push({ label: label, value: value, source: source, url: url, status: status });
    }
    var priceState = state.source[state.token] === "live" ? "live"
      : busy("prices", state.token) ? "loading" : "snapshot";
    var cgUrl = CG + "/coins/" + (token.cg || "solana") + "/market_chart?vs_currency=usd&days=365&interval=daily";

    push("Basket in US dollars", fmtUsd(usdNow), "preset prices" + (state.presetId === "bag" ? " + CoinGecko JUP history" : ""), "", "input");
    push(token.symbol + " price", fmtUsd(tokNow), token.stable ? "pegged" : "CoinGecko market_chart", token.stable ? "" : cgUrl, token.stable ? "input" : priceState);
    push("Basket in " + token.symbol, fmtToken(amountNow, token.symbol), "basket USD / token price", "", "derived");
    push("30-day and 1-year comparisons", "see above", "same CoinGecko series", cgUrl, priceState);
    push("Cheapest day in 90", "see above", "same CoinGecko series, one point per day", cgUrl, priceState);

    var oc = state.onchain[state.token] || {};
    var pool = state.pools[state.token] && state.pools[state.token].pools[0];
    if (token.mint) {
      push("Mint decimals and supply", oc.mintDecimals !== undefined ? oc.mintDecimals + " decimals" : "-",
        "Solana RPC getAccountInfo (jsonParsed)", RPC,
        oc.mintState || (busy("onchain", state.token) ? "loading" : "snapshot"));
      push("Pool depth", pool ? fmtUsd(pool.reserve) : "-", "GeckoTerminal onchain pools",
        GT + "/networks/solana/tokens/" + token.mint + "/pools?page=1",
        (state.pools[state.token] || {}).state || (busy("onchain", state.token) ? "loading" : "snapshot"));
    }

    var tbody = el("receipts").querySelector("tbody");
    tbody.innerHTML = rows.map(function (r) {
      var pill = r.status === "live" ? '<span class="pill live">live</span>' :
        r.status === "snapshot" ? '<span class="pill snap">snapshot</span>' :
        '<span class="pill">' + r.status + "</span>";
      if (r.status === "loading") pill = '<span class="pill">loading</span>';
      var src = r.url ? '<a href="' + r.url + '" target="_blank" rel="noopener">' + r.source + "</a>" : r.source;
      return "<tr><td>" + r.label + '</td><td class="num">' + r.value + "</td><td>" + src + "</td><td>" + pill + "</td></tr>";
    }).join("");

    var snap = state.snapshot ? state.snapshot.captured_at : null;
    el("dataState").textContent = snap
      ? "Bundled snapshot captured " + snap + ". Anything marked snapshot is that capture, not a live price; the page says so rather than passing it off as current."
      : "No bundled snapshot loaded; every number above came from a live call.";
    el("built").textContent = "Prices: CoinGecko. Onchain: GeckoTerminal and Solana RPC. Snapshot " + (snap || "none") + ".";
  }

  async function refresh() {
    var token = TOKENS.filter(function (t) { return t.symbol === state.token; })[0];
    if (!state.priceIndex[state.token] || state.priceIndex[state.token].length === 0) {
      await loadHistory(token);
    }
    render();
  }

  async function boot() {
    var presetSel = el("preset");
    PRESETS.forEach(function (p) {
      var o = document.createElement("option");
      o.value = p.id;
      o.textContent = p.label;
      presetSel.appendChild(o);
    });
    presetSel.value = state.presetId;
    presetSel.addEventListener("change", function () {
      state.presetId = presetSel.value;
      el("customField").hidden = state.presetId !== "custom";
      render();
    });

    var tokenSel = el("token");
    TOKENS.forEach(function (t) {
      var o = document.createElement("option");
      o.value = t.symbol;
      o.textContent = t.label;
      tokenSel.appendChild(o);
    });
    tokenSel.value = state.token;
    tokenSel.addEventListener("change", async function () {
      state.token = tokenSel.value;
      await refresh();
    });

    el("customUsd").addEventListener("input", function (ev) {
      var v = Number(ev.target.value);
      state.customUsd = isFinite(v) && v > 0 ? v : 0;
      render();
    });

    el("customField").hidden = true;
    el("headlineAmount").textContent = "loading";
    render();
    await loadSnapshot();
    await loadHistory(TOKENS[0]);
    render();
    await loadHistory(TOKENS[1]);
    render();
    await sleep(1200);
    await loadOnchain(TOKENS[0]);
    render();
    await sleep(1200);
    await loadOnchain(TOKENS[1]);
    render();
    await loadMint(TOKENS[0]);
    render();
    await loadMint(TOKENS[1]);
    state.booted = true;
    render();
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
