# Demo script — Dynamic Pricing Negotiator

All commands below target the live deployment. Replace with `http://localhost:3000` only if demoing a local instance instead.

```
BASE_URL=https://pricepilot-0kps.onrender.com
```

## 1. Intro — health check

> "This is PricePilot's dynamic pricing negotiator — an OKX.AI A2MCP service. It's live right now at pricepilot-0kps.onrender.com."

```bash
curl -s https://pricepilot-0kps.onrender.com/health
```
Expected: `{"status":"ok","paymentMode":"..."}` — call out whichever mode is shown (`mock-x402` for a safe walkthrough, `okx-x402` once real payments are live). This is also the mode badge shown on the test UI, so it's unmistakable which mode is active on camera.

## 2. The 402 challenge

> "Every negotiation call is paywalled. If you don't pay, you get a 402 with the exact terms."

```bash
curl -s -X POST https://pricepilot-0kps.onrender.com/negotiate \
  -H "Content-Type: application/json" \
  -d '{"task_category":"data-labeling","floor_price":50,"target_price":100,"round":0}'
```
Expected: HTTP 402 with an `accepts[0]` block showing `scheme`, `network`, `amount`, `asset`, `payTo`, `maxTimeoutSeconds`, `extra.name`/`extra.version` — the real production values, not placeholders.

## 3. Round 0 — the opening anchor

> "Once paid, the ASP opens with an anchor price — the highest of our target, 15% over the market rate, or 30% over our floor."

```bash
curl -s -X POST https://pricepilot-0kps.onrender.com/negotiate \
  -H "Content-Type: application/json" \
  -H "X-PAYMENT: <payment header>" \
  -d '{
    "task_category": "data-labeling",
    "floor_price": 50,
    "target_price": 100,
    "requester_context": { "requester_id": "req-42", "deadline_hours": 24 },
    "market_reference_price": 90,
    "round": 0
  }'
```
Expected response (real, verified this session):
```json
{
  "status": "counter",
  "recommended_price": 103.5,
  "reasoning": "Recent comparable deals cleared around 90.00, so we're opening at 103.50 — a bit above market to leave room to negotiate.",
  "round": 0,
  "payment": { "verified": true, "mockTxHash": "mock_tx_..." },
  "served_at": "..."
}
```
> "Notice the reasoning isn't a templated string — it explains *why* this price, citing the actual market data."

## 4. Round 1 — a concession

> "Now the requester counters lower. Watch the ASP concede, but only partway — and notice how the urgency of the requester's deadline controls how much ground we give."

```bash
curl -s -X POST https://pricepilot-0kps.onrender.com/negotiate \
  -H "Content-Type: application/json" \
  -H "X-PAYMENT: <payment header>" \
  -d '{
    "task_category": "data-labeling",
    "floor_price": 50,
    "target_price": 100,
    "requester_context": { "requester_id": "req-42", "deadline_hours": 24 },
    "market_reference_price": 90,
    "round": 1,
    "requester_last_offer": 90
  }'
```
Expected:
```json
{
  "status": "counter",
  "recommended_price": 102.25,
  "reasoning": "Their 24h deadline puts them in the middle ground, so we're conceding moderately: 103.50 down to 102.25.",
  "round": 1
}
```

## 5. Accept branch

> "If the requester's offer lands within 5% of our last ask, we just take the deal instead of squeezing for more."

```bash
curl -s -X POST https://pricepilot-0kps.onrender.com/negotiate \
  -H "Content-Type: application/json" \
  -H "X-PAYMENT: <payment header>" \
  -d '{
    "task_category": "data-labeling",
    "floor_price": 50,
    "target_price": 100,
    "requester_context": { "requester_id": "req-42", "deadline_hours": 24 },
    "market_reference_price": 90,
    "round": 1,
    "requester_last_offer": 98.5
  }'
```
Expected:
```json
{
  "status": "accept",
  "recommended_price": 98.5,
  "reasoning": "98.50 is close enough to our 103.50 ask (within our 5% acceptance band) — taking it rather than push for more.",
  "round": 1
}
```

## 6. Walk-away branch — and the hard floor

> "And if the requester won't come up to our floor after several rounds, we walk. This floor is never crossed — not even against an adversarial $0 offer."

```bash
curl -s -X POST https://pricepilot-0kps.onrender.com/negotiate \
  -H "Content-Type: application/json" \
  -H "X-PAYMENT: <payment header>" \
  -d '{
    "task_category": "data-labeling",
    "floor_price": 50,
    "target_price": 100,
    "requester_context": { "requester_id": "req-42", "deadline_hours": 24 },
    "market_reference_price": 90,
    "round": 4,
    "requester_last_offer": 20
  }'
```
Expected:
```json
{
  "status": "walk_away",
  "recommended_price": 50,
  "reasoning": "After 4 rounds they're still less than half our floor price (20 vs 50) — nowhere close enough to keep negotiating. Walking away.",
  "round": 4
}
```

## 7. Input validation (edge cases)

> "The service also rejects nonsensical input outright, rather than silently producing a broken price."

```bash
# Missing required field
curl -s -X POST https://pricepilot-0kps.onrender.com/negotiate \
  -H "Content-Type: application/json" -H "X-PAYMENT: <payment header>" \
  -d '{"task_category":"data-labeling","target_price":100,"round":0}'
# → 400 {"error":"Missing or invalid required field(s): floor_price"}

# Negative floor price
curl -s -X POST https://pricepilot-0kps.onrender.com/negotiate \
  -H "Content-Type: application/json" -H "X-PAYMENT: <payment header>" \
  -d '{"task_category":"data-labeling","floor_price":-50,"target_price":100,"round":0}'
# → 400 {"error":"floor_price must be greater than 0"}

# target_price below floor_price
curl -s -X POST https://pricepilot-0kps.onrender.com/negotiate \
  -H "Content-Type: application/json" -H "X-PAYMENT: <payment header>" \
  -d '{"task_category":"data-labeling","floor_price":100,"target_price":20,"round":0}'
# → 400 {"error":"target_price must not be less than floor_price"}
```

## 8. Payment log (mock mode only)

> "In mock mode, every accepted payment is logged — with the payment header itself redacted, since this endpoint has no auth."

```bash
curl -s https://pricepilot-0kps.onrender.com/payments/log
```
Expected: an array of `{ timestamp, xPaymentHeader, mockTxHash }`, where `xPaymentHeader` is truncated to its first 12 characters (e.g. `"this-is-a-lo..."`), never the full value.

## Notes for whoever records this

- `<payment header>` above is a placeholder — in `okx-x402` mode this is the real signed payload from `scripts/test-buyer.js`; in `mock-x402` mode literally any non-empty string works (e.g. `fake-payment`).
- The reasoning strings quoted above are real output from this session, not scripted copy — if the engine or its phrasing changes later, re-verify these against a live call before recording, rather than trusting this file blindly.
- The test UI at `/test-ui.html` shows the mode badge, 402 panel, and negotiation history table live if a visual walkthrough is preferred over raw curl.
