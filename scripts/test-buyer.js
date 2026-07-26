/*
 * Standalone test-buyer script — simulates the OTHER party in the
 * negotiation: a buyer with their own wallet, paying our own ASP server
 * via x402. This is NOT part of the deployed ASP; it exists purely for our
 * own end-to-end testing, so we can play both sides of a real payment in
 * a demo without a second machine/person.
 *
 * Requires a real wallet funded with a small amount of the configured
 * stablecoin on X Layer (chain 196) to produce a signature the OKX x402
 * facilitator will actually accept in okx-x402 mode. In mock-x402 mode
 * the server accepts any non-empty X-PAYMENT header, so this script's
 * signature is never actually checked — running it against mock mode only
 * proves the script's own plumbing (fetch challenge → build payload →
 * sign → retry) works end to end, not that the signature itself is valid.
 *
 * The exact paymentPayload JSON shape below (x402Version/scheme/network/
 * payload.signature/payload.authorization) follows the public x402 spec's
 * "exact" scheme convention (https://x402.org) — OKX's facilitator has not
 * been confirmed to expect this exact field layout. Treat it as the best
 * available reference, not confirmed documentation, until validated
 * against a real facilitator response.
 *
 * Usage: node scripts/test-buyer.js
 */

require('dotenv').config();
const { ethers } = require('ethers');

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

const ERC20_EIP712_ABI = [
  'function name() view returns (string)',
  'function version() view returns (string)',
];

const EIP3009_TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
};

function requireEnv() {
  if (!PRIVATE_KEY) {
    throw new Error('TEST_BUYER_PRIVATE_KEY is not set — see .env.example');
  }
}

async function postNegotiate(xPaymentHeader) {
  const headers = { 'Content-Type': 'application/json' };
  if (xPaymentHeader) headers['X-PAYMENT'] = xPaymentHeader;

  const response = await fetch(`${SERVER_URL}/negotiate`, {
    method: 'POST',
    headers,
    body: JSON.stringify(NEGOTIATE_BODY),
  });
  const body = await response.json().catch(() => ({}));
  return { status: response.status, body };
}

// Cross-checks the challenge's declared extra.name/extra.version against
// the asset contract's own name()/version() — warns on mismatch, and warns
// (rather than silently trusting) when the check can't run at all.
async function crossCheckDomain(asset, extra) {
  if (!RPC_URL) {
    console.warn(
      '⚠️  X_LAYER_RPC_URL not set — skipping on-chain domain cross-check, ' +
      `trusting challenge-declared extra.name="${extra.name}" / extra.version="${extra.version}"`,
    );
    return;
  }

  const provider = new ethers.JsonRpcProvider(RPC_URL);
  const contract = new ethers.Contract(asset, ERC20_EIP712_ABI, provider);

  const onChainName = await contract.name();
  if (onChainName !== extra.name) {
    console.warn(
      `⚠️  Domain name mismatch: challenge declared "${extra.name}", contract reports "${onChainName}"`,
    );
  }

  let onChainVersion = null;
  try {
    onChainVersion = await contract.version();
  } catch (err) {
    console.warn(
      `Contract at ${asset} does not expose version() (${err.message}) — ` +
      `falling back to challenge-declared extra.version="${extra.version}"`,
    );
  }

  if (onChainVersion !== null && onChainVersion !== extra.version) {
    console.warn(
      `⚠️  Domain version mismatch: challenge declared "${extra.version}", contract reports "${onChainVersion}"`,
    );
  }
}

async function buildSignedPaymentPayload(wallet, accepted) {
  const { network, amount, asset, payTo, extra } = accepted;

  await crossCheckDomain(asset, extra);

  const chainId = Number(network.split(':')[1]);
  const domain = {
    name: extra.name,
    version: extra.version,
    chainId,
    verifyingContract: asset,
  };

  const now = Math.floor(Date.now() / 1000);
  const authorization = {
    from: wallet.address,
    to: payTo,
    value: amount,
    validAfter: '0',
    validBefore: String(now + 300),
    nonce: ethers.hexlify(ethers.randomBytes(32)),
  };

  const signFn = typeof wallet.signTypedData === 'function'
    ? wallet.signTypedData.bind(wallet)
    : wallet._signTypedData.bind(wallet);

  const signature = await signFn(domain, EIP3009_TYPES, authorization);

  const paymentPayload = {
    x402Version: 2,
    scheme: 'exact',
    network,
    payload: { signature, authorization },
  };

  return Buffer.from(JSON.stringify(paymentPayload)).toString('base64');
}

async function main() {
  requireEnv();
  const wallet = new ethers.Wallet(PRIVATE_KEY);
  console.log(`Test buyer wallet: ${wallet.address}`);

  console.log(`\n--- Step 1: POST /negotiate with no payment (expect 402) ---`);
  const challengeResponse = await postNegotiate(null);
  console.log(`HTTP ${challengeResponse.status}`);
  console.log(JSON.stringify(challengeResponse.body, null, 2));

  if (challengeResponse.status !== 402) {
    throw new Error(`Expected 402, got ${challengeResponse.status} — is the server running in a payment mode?`);
  }

  const accepted = challengeResponse.body.accepts && challengeResponse.body.accepts[0];
  if (!accepted) {
    throw new Error('402 response had no accepts[0] — cannot build a payment');
  }

  console.log(`\n--- Step 2: build + sign the EIP-3009 authorization ---`);
  const xPaymentHeader = await buildSignedPaymentPayload(wallet, accepted);
  console.log(`X-PAYMENT header (base64, ${xPaymentHeader.length} chars): ${xPaymentHeader.slice(0, 60)}...`);

  console.log(`\n--- Step 3: retry POST /negotiate with X-PAYMENT ---`);
  const paidResponse = await postNegotiate(xPaymentHeader);
  console.log(`HTTP ${paidResponse.status}`);
  console.log(JSON.stringify(paidResponse.body, null, 2));

  console.log(`\n--- Result ---`);
  if (paidResponse.status === 200) {
    console.log('✅ Payment accepted, negotiate response returned.');
  } else {
    console.log(`❌ Payment rejected (HTTP ${paidResponse.status}).`);
    console.log(`   error: ${paidResponse.body.error || '(no error field in response)'}`);
  }
}

main().catch((err) => {
  console.error(`\nFATAL: ${err.message}`);
  process.exit(1);
});
