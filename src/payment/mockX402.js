/*
 * Manual test (run `npm start` first, with PAYMENT_MODE=mock-x402 in .env):
 *
 * 1. No X-PAYMENT header — expect HTTP 402 with an x402 challenge body:
 *      curl -i -X POST http://localhost:3000/negotiate
 *
 * 2. With a fake X-PAYMENT header — expect the request to pass the payment
 *    gate (falls through to whatever /negotiate currently returns, no 402):
 *      curl -i -X POST http://localhost:3000/negotiate -H "X-PAYMENT: fake-payment-payload"
 *
 * 3. Confirm the mock payment was recorded:
 *      curl -s http://localhost:3000/payments/log
 */

// TODO(okx-x402 mode): This entire file is mock-only. When config.PAYMENT_MODE
// is "okx-x402", this middleware must be swapped for real payment verification
// via the OKX x402 facilitator: verifying the X-PAYMENT header's signature,
// checking the settlement/facilitator API instead of trusting the header at
// face value, and removing the in-memory mock payment log below (or replacing
// it with real transaction lookups). None of that is implemented here — this
// file only ever simulates the flow and must never be used as-is in production.

const crypto = require('crypto');
const config = require('./../config');

// In-memory mock payment log. Cleared on process restart.
const paymentLog = [];

function mockX402(req, res, next) {
  if (config.paymentMode !== 'mock-x402') {
    return next();
  }

  const paymentHeader = req.header('X-PAYMENT');

  if (!paymentHeader) {
    // Same PaymentRequirements shape okxX402.js uses in real mode, so any
    // buyer-side client (e.g. scripts/test-buyer.js) sees one consistent
    // challenge shape regardless of which payment mode the seller runs.
    return res.status(402).json({
      x402Version: 2,
      accepts: [
        {
          scheme: 'exact',
          network: config.x402.network,
          amount: config.x402.amountMinimal || '20000',
          asset: config.x402.asset,
          payTo: config.x402.payTo,
          maxTimeoutSeconds: config.x402.maxTimeoutSeconds || '60',
          extra: {
            name: config.x402.extra.name,
            version: config.x402.extra.version,
          },
        },
      ],
    });
  }

  // Mock mode: no signature verification, any non-empty header is accepted.
  const mockTxHash = `mock_tx_${crypto.randomUUID()}`;
  paymentLog.push({
    timestamp: new Date().toISOString(),
    xPaymentHeader: paymentHeader,
    mockTxHash,
  });

  req.payment = { verified: true, mockTxHash };
  next();
}

function redactPaymentHeader(value) {
  if (!value) return value;
  return `${value.slice(0, 12)}...`;
}

function paymentsLogHandler(req, res) {
  if (config.paymentMode !== 'mock-x402') {
    return res.status(404).json({ error: 'not found' });
  }
  const redacted = paymentLog.map((entry) => ({
    ...entry,
    xPaymentHeader: redactPaymentHeader(entry.xPaymentHeader),
  }));
  res.json({ payments: redacted });
}

module.exports = { mockX402, paymentsLogHandler };
