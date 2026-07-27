/*
 * Dev/demo-only endpoint: signs a real EIP-3009 "exact" scheme payment
 * authorization server-side, using a dedicated small-balance wallet
 * (TEST_BUYER_PRIVATE_KEY), and returns the resulting base64 X-PAYMENT
 * header. Exists so public/test-ui.html can drive a real end-to-end
 * okx-x402 payment from the browser without ever holding a private key in
 * client-side JS.
 *
 * Only meaningful in PAYMENT_MODE=okx-x402 (404s otherwise) and only active
 * when TEST_BUYER_PRIVATE_KEY is configured. There is no auth on this route
 * beyond that — anyone who can reach the deployed server can trigger a real
 * signed payment from this wallet, so keep its balance small and treat the
 * env var as demo-only, not a production credential.
 */

const express = require('express');
const { ethers } = require('ethers');
const config = require('../config');
const { buildSignedPaymentPayload } = require('../payment/signPayment');

const router = express.Router();

function isValidPaymentRequirements(pr) {
  return Boolean(
    pr
    && typeof pr.network === 'string' && pr.network
    && typeof pr.amount === 'string' && pr.amount
    && typeof pr.asset === 'string' && pr.asset
    && typeof pr.payTo === 'string' && pr.payTo
    && pr.extra && typeof pr.extra.name === 'string' && typeof pr.extra.version === 'string',
  );
}

router.post('/sign-payment', async (req, res) => {
  if (config.paymentMode !== 'okx-x402') {
    return res.status(404).json({ error: 'not found' });
  }

  if (!config.devBuyer.privateKey) {
    return res.status(400).json({
      error: 'TEST_BUYER_PRIVATE_KEY is not configured on this server — cannot sign a demo payment',
    });
  }

  const { paymentRequirements } = req.body || {};
  if (!isValidPaymentRequirements(paymentRequirements)) {
    return res.status(400).json({ error: 'Missing or malformed paymentRequirements in request body' });
  }

  let wallet;
  try {
    wallet = new ethers.Wallet(config.devBuyer.privateKey);
  } catch (err) {
    return res.status(500).json({ error: `Invalid TEST_BUYER_PRIVATE_KEY: ${err.message}` });
  }

  try {
    const xPaymentHeader = await buildSignedPaymentPayload(wallet, paymentRequirements, {
      rpcUrl: config.x402.rpcUrl,
      warn: (msg) => console.warn(`[dev/sign-payment] ${msg}`),
    });
    return res.json({ xPaymentHeader, signerAddress: wallet.address });
  } catch (err) {
    console.error('[dev/sign-payment] failed to build signed payload:', err);
    return res.status(500).json({ error: `Failed to sign payment: ${err.message}` });
  }
});

module.exports = router;
