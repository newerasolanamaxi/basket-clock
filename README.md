# Basket Clock

What everyday things cost in SOL.

Pick something a normal person actually buys, a flat white, a phone, a month of rent, a used car, or a token-sized bag, and the page answers three questions:

1. **What does it cost in SOL right now**, and what did it cost 30 days and a year ago?
2. **Which day in the last 90 was cheapest**, and what did waiting until today cost you?
3. **What moved?** The price in tokens changes for two reasons, the thing's own dollar price and the token's dollar price. The page splits the change into those two legs, and the two legs multiply out to the total with nothing left over.

Static page. No wallet, no key, no account, no build step.

**Live app:** https://newerasolanamaxi.github.io/basket-clock/

## Run it

```
git clone https://github.com/newerasolanamaxi/basket-clock
cd basket-clock
python3 -m http.server 8000     # any static server; file:// also works
open http://localhost:8000
```

```
npm test                         # 17 unit tests over the pricing and split math
```

No build step, no dependencies, no API key. The repo root is the whole app.

## Where the numbers come from

| Number | Source | Endpoint |
| --- | --- | --- |
| SOL and JUP daily prices, 365 days | CoinGecko | `/api/v3/coins/{id}/market_chart?vs_currency=usd&days=365&interval=daily` |
| Token name, decimals, total supply, total pool depth | GeckoTerminal onchain API (CoinGecko's onchain/DEX data) | `/api/v2/networks/solana/tokens/{mint}` |
| Deepest pools, depth and 24h volume | GeckoTerminal onchain API | `/api/v2/networks/solana/tokens/{mint}/pools?page=1` |
| Mint decimals, mint supply, mint and freeze authority | Solana RPC, `getAccountInfo` with `jsonParsed` | `POST https://solana-rpc.publicnode.com` |
| USDC leg | Pegged at $1.00 by definition, not fetched | - |

Every row is repeated in the **receipts** table at the bottom of the page with the endpoint behind it and whether it was fetched live or read from the bundled snapshot.

The mint facts are read from Solana RPC directly in the browser, not inferred from a price feed, so the Solana use is visible in the app rather than implied by it. The pool depth is read from the onchain pools endpoint, so "how deep is the market for this token" is an onchain number, not a price.

### Rate limits, and what the page does about them

CoinGecko's unauthenticated API returns 429 after a handful of calls in a row, and GeckoTerminal rate limits too. The page therefore ships `snapshot.json`, a capture of both price series, both mints and both pool sets, taken 2026-12-11T06:55:16Z. If a live call fails, the page falls back to that capture and labels the row **snapshot** in the receipts table. It never passes a cached number off as live.

## The math

`engine.js` is pure functions with no DOM and no network, which is what the tests pin.

- `itemUsdAt(item, priceIndex, ts)`: a dollar-priced thing is worth the same dollars at any timestamp; a token-priced thing is worth `qty × price at ts`.
- `basketUsdAt(items, priceIndex, ts)`: the basket's dollar value at a moment.
- `costInToken(usd, tokenUsd)`: `usd / tokenUsd`.
- `splitChange(itemThen, itemNow, tokenThen, tokenNow)`: since `cost = itemUsd / tokenUsd`, the ratio splits multiplicatively,

  `(1 + total) = (1 + item) × (1 + token)`

  so there is no residual to hand-wave. The tests assert that identity to 1e-12.
- `cheapestDay(items, priceIndex, tokenPrices, from, to)`: walks the daily series, finds the minimum cost in token terms, and reports what buying today instead cost, in tokens and percent.
- `percentile(values, v)`: how much of the window was cheaper than today, so "cheapest day" is not mistaken for a rare event when the token has been trending one way.

## Files

```
index.html             the page
app.js                 fetching, state and rendering
engine.js              pure math: basket value, token cost, the split, cheapest day
styles.css             dark single-column layout, mobile down to 390px
sample data: snapshot.json    bundled fallback: prices, mints, pools, with a capture timestamp
tests/engine.test.js   17 node:test cases with fixed vectors
.github/workflows/     CI: run the tests on every push
```

## What is new

This repository is new work written on 11 December 2026 for this hackathon, after the 1 December start. It shares no code with the author's other Long Tail entries: SolWatch (AI Agents track) watches markets and reports to an agent, Sizer (Trading & Financial Markets track) sizes a leveraged position and computes its liquidation price. This one has no positions, no risk model and no wallet. Its engine is basket valuation, a multiplicative two-leg attribution of a price change, and a cheapest-day search over a daily series.

## Limits worth knowing

- Prices are daily closes from CoinGecko, not live ticks. This is a "should I buy today or wait" tool, not a trading screen.
- The basket's dollar prices are the preset list prices. A real shop changes its prices; the page treats them as fixed, and the split says so by showing the thing leg at 0.0% for those presets. The 100 JUP preset is there to show the case where both legs move.
- GeckoTerminal's token endpoint reports wrapped SOL's onchain supply as 0, which is correct: wrapped SOL balances live in token accounts, not on the mint. The page says that instead of printing a misleading zero.
- Nothing here is a quote or advice.

## Licence

MIT.
