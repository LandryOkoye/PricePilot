/*
 * Standalone test-buyer script — simulates the OTHER party in the
 * negotiation: a buyer with their own wallet, paying our own ASP server
 * via x402. This is NOT part of the deployed ASP; it exists purely for our
 * own end-to-end testing, so we can play both sides of a real payment in
 * a demo without a second machine/person.
 *
 * Requires a real wallet funded with a small amount of the configured
 * stablecoin on X Layer (chain 196) to produce a signature the OKX x402
 * facilitator will accept.
 *
 * Header names below are confirmed against the real, official
 * @okxweb3/x402-express SDK's compiled source, not assumed:
 *   - The 402 challenge arrives in the PAYMENT-REQUIRED response header
 *     (base64-encoded JSON), not the response body — the SDK's default
 *     body is just {}.
 *   - The signed payment must be sent back under PAYMENT-SIGNATURE (not
 *     X-PAYMENT, which earlier custom protocol code in this project used
 *     before the SDK migration).
 *   - On success, real settlement details (including the on-chain
 *     transaction hash) arrive in the PAYMENT-RESPONSE response header
 *     (base64-encoded JSON) — never in this app's own JSON body, since
 *     the SDK doesn't expose anything via `req` to our route handler.
 *
 * Usage: node scripts/test-buyer.js
 *        TEST_BUYER_SERVER_URL=https://your-deployed-url node scripts/test-buyer.js
 */

require('dotenv').config();
const { ethers } = require('ethers');
const { buildSignedPaymentPayload } = require('../src/payment/signPayment');

const SERVER_URL = process.env.TEST_BUYER_SERVER_URL || 'http://localhost:3000';
const PRIVATE_KEY = process.env.TEST_BUYER_PRIVATE_KEY;
const RPC_URL = process.env.X_LAYER_RPC_URL;

const NEGOTIATE_BODY = {
  task_category: 'data-labeling',
  floor_price: 50,
  target_price: 100,
  requester_context: { requester_id: 'test-buyer-script', deadline_hours: 24 },
  market_reference_price: 90,
  round: 0,
};

function requireEnv() {
  if (!PRIVATE_KEY) {
    throw new Error('TEST_BUYER_PRIVATE_KEY is not set — see .env.example');
  }
}

function decodeHeader(response, headerName) {
  const value = response.headers.get(headerName);
  if (!value) return null;
  return JSON.parse(Buffer.from(value, 'base64').toString('utf8'));
}

async function postNegotiate(paymentSignatureHeader) {
  const headers = { 'Content-Type': 'application/json' };
  if (paymentSignatureHeader) headers['PAYMENT-SIGNATURE'] = paymentSignatureHeader;

  const response = await fetch(`${SERVER_URL}/negotiate`, {
    method: 'POST',
    headers,
    body: JSON.stringify(NEGOTIATE_BODY),
  });
  const body = await response.json().catch(() => ({}));
  return { response, status: response.status, body };
}

async function main() {
  requireEnv();
  const wallet = new ethers.Wallet(PRIVATE_KEY);
  console.log(`Test buyer wallet: ${wallet.address}`);
  console.log(`Target server: ${SERVER_URL}`);

  console.log(`\n--- Step 1: POST /negotiate with no payment (expect 402) ---`);
  const challengeResult = await postNegotiate(null);
  console.log(`HTTP ${challengeResult.status}`);

  if (challengeResult.status !== 402) {
    throw new Error(`Expected 402, got ${challengeResult.status}`);
  }

  const challenge = decodeHeader(challengeResult.response, 'payment-required');
  if (!challenge) {
    throw new Error('402 response had no PAYMENT-REQUIRED header — cannot build a payment');
  }
  console.log('Decoded PAYMENT-REQUIRED header:');
  console.log(JSON.stringify(challenge, null, 2));

  const accepted = challenge.accepts && challenge.accepts[0];
  if (!accepted) {
    throw new Error('PAYMENT-REQUIRED header had no accepts[0] — cannot build a payment');
  }

  console.log(`\n--- Step 2: build + sign the EIP-3009 authorization ---`);
  const paymentSignatureHeader = await buildSignedPaymentPayload(wallet, accepted, { rpcUrl: RPC_URL });
  console.log(`PAYMENT-SIGNATURE header (base64, ${paymentSignatureHeader.length} chars):`);
  console.log(paymentSignatureHeader);

  console.log(`\n--- Step 3: retry POST /negotiate with PAYMENT-SIGNATURE ---`);
  const paidResult = await postNegotiate(paymentSignatureHeader);
  console.log(`HTTP ${paidResult.status}`);

  const settlement = decodeHeader(paidResult.response, 'payment-response');

  // The SDK settles AFTER our /negotiate handler has already generated its
  // JSON response, so payment confirmation can never appear inside that
  // response body — it only ever exists in the PAYMENT-RESPONSE header.
  // This block combines the two for display purposes only (e.g. a demo
  // recording); it is not what the server itself returns.
  if (paidResult.status === 200 && settlement) {
    console.log('--- Combined result (payment + negotiation, for display only) ---');
    console.log(JSON.stringify({ payment: settlement, negotiation: paidResult.body }, null, 2));
  } else {
    if (settlement) {
      console.log('Decoded PAYMENT-RESPONSE header (real settlement result):');
      console.log(JSON.stringify(settlement, null, 2));
    }
    console.log('Negotiation JSON body:');
    console.log(JSON.stringify(paidResult.body, null, 2));
  }

  console.log(`\n--- Result ---`);
  if (paidResult.status === 200) {
    console.log('✅ Payment settled, negotiate response returned.');
    if (settlement && settlement.transaction) {
      console.log(`   txHash: ${settlement.transaction}`);
    }
  } else {
    console.log(`❌ Payment rejected (HTTP ${paidResult.status}).`);
    const decodedFailure = decodeHeader(paidResult.response, 'payment-required');
    console.log(`   error: ${(decodedFailure && decodedFailure.error) || '(no error field found)'}`);
  }
}

main().catch((err) => {
  console.error(`\nFATAL: ${err.message}`);
  process.exit(1);
});
