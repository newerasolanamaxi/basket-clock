/* Basket Clock engine: pure functions, no DOM, no network.
   Every function takes plain data so the tests can pin fixed vectors. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.BasketEngine = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  function pct(then, now) {
    if (!then) return null;
    return (now - then) / then;
  }

  /* The last point at or before ts. Series are [ [ms, value], ... ] sorted ascending. */
  function valueAtOrBefore(series, ts) {
    if (!series || !series.length) return null;
    var best = null;
    for (var i = 0; i < series.length; i++) {
      if (series[i][0] <= ts) best = series[i];
      else break;
    }
    return best || series[0];
  }

  /* USD value of one basket item at time ts.
     kind "usd": a fixed dollar price (a laptop costs what it costs).
     kind "token": priced from the token's own history (100 JUP moves). */
  function itemUsdAt(item, priceIndex, ts) {
    if (!item) return null;
    if (item.kind === "token") {
      var point = valueAtOrBefore(priceIndex[item.symbol], ts);
      if (!point) return null;
      return point[1] * item.qty;
    }
    return item.usd;
  }

  function basketUsdAt(items, priceIndex, ts) {
    var total = 0;
    for (var i = 0; i < items.length; i++) {
      var v = itemUsdAt(items[i], priceIndex, ts);
      if (v === null || !isFinite(v)) return null;
      total += v;
    }
    return total;
  }

  function costInToken(usd, tokenUsd) {
    if (!tokenUsd || !isFinite(tokenUsd)) return null;
    return usd / tokenUsd;
  }

  /* How much of a change in token terms came from the thing and how much from the token.
     cost = itemUsd / tokenUsd, so the ratio splits multiplicatively with no residual:
     (1 + total) = (1 + item) * (1 + token). */
  function splitChange(itemUsdThen, itemUsdNow, tokenUsdThen, tokenUsdNow) {
    if (!itemUsdThen || !tokenUsdThen || !tokenUsdNow) return null;
    var itemFactor = itemUsdNow / itemUsdThen;
    var tokenFactor = tokenUsdThen / tokenUsdNow;
    return {
      total: itemFactor * tokenFactor - 1,
      item: itemFactor - 1,
      token: tokenFactor - 1
    };
  }

  /* Cost of the basket in token terms at every daily point in [fromTs, toTs]. */
  function costSeries(items, priceIndex, tokenPrices, fromTs, toTs) {
    var out = [];
    for (var i = 0; i < tokenPrices.length; i++) {
      var ts = tokenPrices[i][0];
      if (ts < fromTs || ts > toTs) continue;
      var usd = basketUsdAt(items, priceIndex, ts);
      if (usd === null) continue;
      out.push({ ts: ts, usd: usd, tokenUsd: tokenPrices[i][1], amount: usd / tokenPrices[i][1] });
    }
    return out;
  }

  /* The cheapest day to have bought the basket inside the window, and what waiting cost. */
  function cheapestDay(items, priceIndex, tokenPrices, fromTs, toTs) {
    var series = costSeries(items, priceIndex, tokenPrices, fromTs, toTs);
    if (!series.length) return null;
    var best = series[0];
    for (var i = 1; i < series.length; i++) if (series[i].amount < best.amount) best = series[i];
    var today = series[series.length - 1];
    return {
      ts: best.ts,
      amount: best.amount,
      usd: best.usd,
      tokenUsd: best.tokenUsd,
      todayAmount: today.amount,
      extraIfBoughtToday: today.amount - best.amount,
      extraPct: pct(best.amount, today.amount),
      days: series.length
    };
  }

  /* Share of the window's days the basket cost less than it does today. */
  function percentile(values, v) {
    if (!values || !values.length) return null;
    var below = 0;
    for (var i = 0; i < values.length; i++) if (values[i] <= v) below++;
    return below / values.length;
  }

  function round(n, digits) {
    if (n === null || !isFinite(n)) return null;
    var f = Math.pow(10, digits === undefined ? 2 : digits);
    return Math.round(n * f) / f;
  }

  return {
    pct: pct,
    valueAtOrBefore: valueAtOrBefore,
    itemUsdAt: itemUsdAt,
    basketUsdAt: basketUsdAt,
    costInToken: costInToken,
    splitChange: splitChange,
    costSeries: costSeries,
    cheapestDay: cheapestDay,
    percentile: percentile,
    round: round
  };
});
