# Dynamic Pricing Negotiator (PricePilot)

An OKX.AI A2MCP service that negotiates a per-task price with a requester agent, gated behind an x402 payment. Every call to `POST /negotiate` requires payment first (HTTP 402 challenge → pay → retry), then returns a negotiation decision (`counter` / `accept` / `walk_away`) with a human-readable justification.

**Live deployment:** https://pricepilot-0kps.onrender.com

## Architecture

```
src/
  server.js                       Express entrypoint, global error handler, startup checks
  routes/negotiate.js             POST /negotiate — validation + calls the engine
  engine/negotiationEngine.js     Pure negotiation logic, no HTTP/payment code
  config.js                       Env var loading, checksums EVM addresses
  payment/
    index.js                     Picks mockX402 or okxX402 based on PAYMENT_MODE
    mockX402.js                  Local dev payment gate — no real verification
    okxX402.js                   Real payment verification/settlement via OKX's x402 facilitator
    resolveAmountMinimal.js       Computes the per-call charge (manual or decimals-based)
public/test-ui.html               Manual browser test UI (form, 402 flow, history, payment log)
scripts/test-buyer.js             Standalone buyer-side script for real end-to-end testing
test/negotiationEngine.test.js    Jest unit tests for the engine
```

## Payment modes

Set via `PAYMENT_MODE` in the environment:

- **`mock-x402`** — local development only. Any non-empty `X-PAYMENT` header is accepted; no real signature verification, no real money. Payments are logged in-memory and viewable at `GET /payments/log`.
- **`okx-x402`** — real payments. Verifies the buyer's signed payload against OKX's x402 facilitator (`POST /verify`), then settles on-chain (`POST /settle`), before letting the request through.

The server refuses to boot in `okx-x402` mode if required credentials are missing, or if the facilitator doesn't confirm support for our configured scheme/network (`exact` / `eip155:196`) — see `src/server.js`'s startup checks.

## API

### `GET /health`
```json
{ "status": "ok", "paymentMode": "mock-x402" }
```

### `GET /config/mode`
```json
{ "paymentMode": "mock-x402" }
```

### `POST /negotiate`

Request body:
```json
{
  "task_category": "data-labeling",
  "floor_price": 50,
  "target_price": 100,
  "requester_context": { "requester_id": "req-42", "deadline_hours": 24 },
  "market_reference_price": 90,
  "round": 0,
  "requester_last_offer": 90
}
```

`task_category`, `floor_price`, and `target_price` are required. `requester_last_offer` is required once `round > 0`. Validation rejects with a clean `400` for:
- missing/invalid `task_category`, `floor_price`, or `target_price`
- `floor_price <= 0`
- `target_price <= 0`
- `target_price < floor_price`

**Without payment**, the response is a `402` x402 challenge (real example, from the live deployment):
```json
{
  "x402Version": 2,
  "accepts": [{
    "scheme": "exact",
    "network": "eip155:196",
    "amount": "20000",
    "asset": "0x779Ded0c9e1022225f8E0630b35a9b54bE713736",
    "payTo": "0x594b8E94F26E6213C635b265De5DD7bEa94F3004",
    "maxTimeoutSeconds": "60",
    "extra": { "name": "USDT0", "version": "1" }
  }]
}
```

**With a valid payment**, the response is the engine's decision plus payment confirmation (real example from a round-0 call):
```json
{
  "status": "counter",
  "recommended_price": 103.5,
  "reasoning": "Recent comparable deals cleared around 90.00, so we're opening at 103.50 — a bit above market to leave room to negotiate.",
  "round": 0,
  "payment": { "verified": true, "mockTxHash": "mock_tx_a6f4d931-8d9c-4239-960a-76104a8ae623" },
  "served_at": "2026-07-25T18:09:48.705Z"
}
```
In `okx-x402` mode, `payment` carries `{ verified, txHash, amount, asset }` from the real settlement instead of a `mockTxHash`.

### `GET /payments/log` (mock-x402 mode only, 404 otherwise)
Returns the in-memory mock payment log. The `X-PAYMENT` header value is truncated to its first 12 characters in the response — the full value is never exposed over this endpoint.

## Negotiation engine behavior

- **Round 0**: opens at `max(target_price, market_reference_price × 1.15, floor_price × 1.3)`.
- **Concession**: on later rounds, moves toward the requester's offer, scaled by urgency (`deadline_hours` — more urgent requesters get smaller concessions).
- **Accept**: triggers when the requester's offer is within 5% of the previous offer.
- **Walk away**: triggers once the requester's offer stays below `floor_price` through round 4+.
- `floor_price` is a hard floor — verified never crossed, including adversarial inputs like a `$0` offer.

Real reasoning strings produced by the engine (verified this session, not placeholder text):
- *Anchor:* "Recent comparable deals cleared around 90.00, so we're opening at 103.50 — a bit above market to leave room to negotiate."
- *Concession:* "Their 24h deadline puts them in the middle ground, so we're conceding moderately: 103.50 down to 102.25."
- *Accept:* "98.50 is close enough to our 103.50 ask (within our 5% acceptance band) — taking it rather than push for more."
- *Walk away:* "After 4 rounds they're still less than half our floor price (20 vs 50) — nowhere close enough to keep negotiating. Walking away."

## Running locally

```bash
npm install
cp .env.example .env   # fill in real values for the fields you need
npm start
```

Open `http://localhost:3000/test-ui.html` for the manual browser test UI.

## Testing

```bash
npm test                        # Jest — negotiation engine unit tests
node scripts/test-buyer.js       # simulates a real buyer: fetches the 402, signs
                                  # an EIP-3009 authorization, retries with X-PAYMENT
```

`scripts/test-buyer.js` requires a wallet funded with a small amount of the configured stablecoin on X Layer to produce a signature the real facilitator will accept — see the comment at the top of that file.

## Environment variables

See `.env.example` for the full list with comments. Summary:

| Variable | Purpose |
|---|---|
| `PAYMENT_MODE` | `mock-x402` or `okx-x402` |
| `X402_NETWORK` | CAIP-2 network id, e.g. `eip155:196` |
| `X402_ASSET` | Stablecoin contract address (checksummed automatically) |
| `X402_PAY_TO` | Receiving wallet address (checksummed automatically) |
| `X402_AMOUNT_MINIMAL` | Minimal-unit charge per call — takes precedence if set |
| `X402_PRICE_USD` | Alternative to the above: a USD price, converted via the asset's on-chain `decimals()` |
| `X402_MAX_TIMEOUT_SECONDS`, `X402_ASSET_NAME`, `X402_ASSET_VERSION` | Remaining `PaymentRequirements`/EIP-712 domain fields |
| `OKX_API_KEY`, `OKX_SECRET_KEY`, `OKX_PASSPHRASE` | Facilitator auth (real credentials, `okx-x402` mode only) |
| `X_LAYER_RPC_URL` | Used for decimals lookups and (in the test-buyer script) domain cross-checks |
| `TEST_BUYER_PRIVATE_KEY`, `TEST_BUYER_SERVER_URL` | `scripts/test-buyer.js` only |

## Current status / known limitations

- The exact `paymentPayload` JSON shape the buyer signs (`x402Version`/`scheme`/`network`/`payload.signature`/`payload.authorization`) follows the public x402 spec's "exact" scheme convention — it has not yet been confirmed against OKX-specific documentation for the buyer-payload format.
- `GET /supported` is queried once at startup to confirm the facilitator supports our scheme/network; it is not re-checked per request.
