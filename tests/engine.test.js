const test = require("node:test");
const assert = require("node:assert");
const E = require("../engine.js");

const DAY = 86400000;

test("pct is a plain relative change", () => {
  assert.equal(E.pct(100, 110), 0.1);
  assert.equal(E.pct(200, 100), -0.5);
  assert.equal(E.pct(0, 100), null);
});

test("costInToken divides dollars by the token price", () => {
  assert.equal(E.costInToken(100, 50), 2);
  assert.equal(E.costInToken(999, 150), 6.66);
  assert.equal(E.costInToken(100, 0), null);
});

test("valueAtOrBefore picks the last point at or before the timestamp", () => {
  const series = [[0, 1], [DAY, 2], [2 * DAY, 3]];
  assert.deepEqual(E.valueAtOrBefore(series, 1.5 * DAY), [DAY, 2]);
  assert.deepEqual(E.valueAtOrBefore(series, -5), [0, 1]);
  assert.deepEqual(E.valueAtOrBefore(series, 99 * DAY), [2 * DAY, 3]);
  assert.equal(E.valueAtOrBefore([], 5), null);
});

test("a token-priced item is valued from that token's own history", () => {
  const priceIndex = { JUP: [[0, 1], [DAY, 2]] };
  const item = { kind: "token", symbol: "JUP", qty: 100 };
  assert.equal(E.itemUsdAt(item, priceIndex, 1.5 * DAY), 200);
  assert.equal(E.itemUsdAt(item, priceIndex, 0), 100);
});

test("a dollar-priced item does not move with time", () => {
  const priceIndex = { JUP: [[0, 1], [DAY, 2]] };
  const item = { kind: "usd", usd: 999 };
  assert.equal(E.itemUsdAt(item, priceIndex, 0), 999);
  assert.equal(E.itemUsdAt(item, priceIndex, 9 * DAY), 999);
});

test("basketUsdAt adds dollar items and token items together", () => {
  const priceIndex = { JUP: [[0, 0.5]] };
  const items = [{ kind: "usd", usd: 999 }, { kind: "token", symbol: "JUP", qty: 10 }];
  assert.equal(E.basketUsdAt(items, priceIndex, 0), 1004);
});

test("basketUsdAt returns null when a token has no price", () => {
  const items = [{ kind: "token", symbol: "BONK", qty: 10 }];
  assert.equal(E.basketUsdAt(items, { JUP: [[0, 1]] }, 0), null);
});

test("the split has no residual: total = (1+item)(1+token)-1", () => {
  const s = E.splitChange(100, 110, 200, 150);
  assert.ok(Math.abs(s.total - 0.4666666666666667) < 1e-9);
  assert.ok(Math.abs(s.item - 0.1) < 1e-9);
  assert.ok(Math.abs(s.token - 0.3333333333333333) < 1e-9);
  assert.ok(Math.abs((1 + s.item) * (1 + s.token) - 1 - s.total) < 1e-12);
});

test("the split is zero on both legs when nothing moved", () => {
  const s = E.splitChange(500, 500, 150, 150);
  assert.equal(s.total, 0);
  assert.equal(s.item, 0);
  assert.equal(s.token, 0);
});

test("a token that doubled makes the same basket cost half as much", () => {
  const s = E.splitChange(1000, 1000, 100, 200);
  assert.ok(Math.abs(s.total + 0.5) < 1e-12);
  assert.equal(s.item, 0);
  assert.ok(Math.abs(s.token + 0.5) < 1e-12);
});

test("splitChange refuses a zero token price", () => {
  assert.equal(E.splitChange(100, 100, 0, 10), null);
});

test("costSeries keeps only points inside the window", () => {
  const tokenPrices = [[0, 10], [DAY, 20], [2 * DAY, 5], [3 * DAY, 8]];
  const items = [{ kind: "usd", usd: 100 }];
  const series = E.costSeries(items, {}, tokenPrices, DAY, 2 * DAY);
  assert.equal(series.length, 2);
  assert.deepEqual(series.map((p) => p.amount), [5, 20]);
});

test("cheapestDay finds the low point and what waiting cost", () => {
  const tokenPrices = [[0, 10], [DAY, 20], [2 * DAY, 5]];
  const items = [{ kind: "usd", usd: 100 }];
  const c = E.cheapestDay(items, {}, tokenPrices, 0, 2 * DAY);
  assert.equal(c.ts, DAY);
  assert.equal(c.amount, 5);
  assert.equal(c.todayAmount, 20);
  assert.equal(c.extraIfBoughtToday, 15);
  assert.equal(c.days, 3);
});

test("cheapestDay reports the gap between the best day and today", () => {
  const tokenPrices = [[0, 10], [DAY, 20], [2 * DAY, 4]];
  const items = [{ kind: "usd", usd: 100 }];
  const c = E.cheapestDay(items, {}, tokenPrices, 0, 2 * DAY);
  assert.equal(c.ts, DAY);
  assert.equal(c.amount, 5);
  assert.equal(c.todayAmount, 25);
  assert.equal(c.extraIfBoughtToday, 20);
  assert.equal(c.extraPct, 4);
});

test("cheapestDay returns null on an empty window", () => {
  assert.equal(E.cheapestDay([{ kind: "usd", usd: 10 }], {}, [[0, 1]], 5, 10), null);
});

test("percentile says how much of the window was cheaper than today", () => {
  assert.equal(E.percentile([1, 2, 3, 4], 2.5), 0.5);
  assert.equal(E.percentile([1, 2, 3, 4], 0.5), 0);
  assert.equal(E.percentile([1, 2, 3, 4], 9), 1);
  assert.equal(E.percentile([], 1), null);
});

test("round keeps the requested digits", () => {
  assert.equal(E.round(1.2345, 2), 1.23);
  assert.equal(E.round(1.2355, 3), 1.236);
  assert.equal(E.round(null, 2), null);
});
