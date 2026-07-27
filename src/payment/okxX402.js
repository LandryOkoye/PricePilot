/*
 * Real OKX x402 payment verification/settlement middleware.
 *
 * Built against OKX's confirmed x402 facilitator API (base URL, endpoints,
 * envelope shape, and HMAC auth scheme below are from OKX's own API
 * reference, not a guess). Replaces the earlier version, which was written
 * against a generic assumed contract before these docs were available.
 */

const crypto = require('crypto');
const config = require('../config');
const { resolveAmountMinimal } = require('./resolveAmountMinimal');

const BASE_URL = 'https://web3.okx.com';
const API_PREFIX = '/api/v6/pay/x402';
const SETTLE_STATUS_POLL_ATTEMPTS = 5;
const SETTLE_STATUS_POLL_DELAY_MS = 2000;

// Standalone and independently testable: base64(HMAC-SHA256(timestamp +
// method + requestPath + body, OKX_SECRET_KEY)).
function signRequest(method, requestPath, body, timestamp) {
  const prehash = `${timestamp}${method.toUpperCase()}${requestPath}${body}`;
  return crypto.createHmac('sha256', config.okx.secretKey).update(prehash).digest('base64');
}

function authHeaders(method, requestPath, body) {
  const timestamp = new Date().toISOString();
  return {
    'Content-Type': 'application/json',
    'OK-ACCESS-KEY': config.okx.apiKey,
    'OK-ACCESS-SIGN': signRequest(method, requestPath, body, timestamp),
    'OK-ACCESS-TIMESTAMP': timestamp,
    'OK-ACCESS-PASSPHRASE': config.okx.passphrase,
  };
}

// Every facilitator call shares the same envelope ({ code, msg, data }) and
// auth headers, whether it's a GET with a query string or a POST with a body.
async function callFacilitator(method, requestPath, payload) {
  const body = payload ? JSON.stringify(payload) : '';
  const response = await fetch(`${BASE_URL}${requestPath}`, {
    method,
    headers: authHeaders(method, requestPath, body),
    body: method === 'GET' ? undefined : body,
  });
  const envelope = await response.json().catch(() => ({}));
  return { httpStatus: response.status, envelope };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// The facilitator returns `code` as a JSON number (0), not the string "0" —
// normalize so success checks work regardless of which type shows up.
function isEnvelopeSuccess(envelope) {
  return Number(envelope.code) === 0;
}

async function buildPaymentRequirements() {
  const amount = await resolveAmountMinimal();
  return {
    scheme: 'exact',
    network: config.x402.network,
    amount,
    asset: config.x402.asset,
    payTo: config.x402.payTo,
    maxTimeoutSeconds: config.x402.maxTimeoutSeconds,
    extra: {
      name: config.x402.extra.name,
      version: config.x402.extra.version,
    },
  };
}

function reject402(res, paymentRequirements, reason) {
  return res.status(402).json({
    x402Version: 2,
    accepts: [paymentRequirements],
    error: reason,
  });
}

async function verifyPayment(paymentPayload, paymentRequirements) {
  const { httpStatus, envelope } = await callFacilitator('POST', `${API_PREFIX}/verify`, {
    x402Version: 2,
    paymentPayload,
    paymentRequirements,
  });

  if (!isEnvelopeSuccess(envelope)) {
    return { ok: false, reason: envelope.msg || `verify failed (HTTP ${httpStatus})` };
  }

  const data = envelope.data || {};
  if (data.isValid !== true) {
    return { ok: false, reason: data.invalidReason || data.invalidMessage || 'payment payload invalid' };
  }

  return { ok: true };
}

async function settlePayment(paymentPayload, paymentRequirements) {
  const { httpStatus, envelope } = await callFacilitator('POST', `${API_PREFIX}/settle`, {
    x402Version: 2,
    paymentPayload,
    paymentRequirements,
    syncSettle: true,
  });

  if (!isEnvelopeSuccess(envelope)) {
    return { ok: false, reason: envelope.msg || `settle failed (HTTP ${httpStatus})` };
  }

  return { ok: true, data: envelope.data || {} };
}

// Fallback when settle reports "timeout": poll for the async confirmation a
// bounded number of times rather than waiting indefinitely.
async function pollSettleStatus(txHash) {
  const query = new URLSearchParams({ txHash }).toString();
  const requestPath = `${API_PREFIX}/settle/status?${query}`;

  for (let attempt = 0; attempt < SETTLE_STATUS_POLL_ATTEMPTS; attempt += 1) {
    await sleep(SETTLE_STATUS_POLL_DELAY_MS);
    const { envelope } = await callFacilitator('GET', requestPath, null);
    if (!isEnvelopeSuccess(envelope)) continue;

    const data = envelope.data || {};
    if (data.status === 'success' || data.status === 'failed') {
      return data;
    }
  }

  return null;
}

// Cached across the process lifetime — fetched once at startup, not per request.
let supportedKindsCache = null;

async function fetchSupportedKinds() {
  if (supportedKindsCache) return supportedKindsCache;

  const { httpStatus, envelope } = await callFacilitator('GET', `${API_PREFIX}/supported`, null);
  if (!isEnvelopeSuccess(envelope)) {
    throw new Error(envelope.msg || `/supported call failed (HTTP ${httpStatus})`);
  }

  supportedKindsCache = (envelope.data && envelope.data.kinds) || [];
  return supportedKindsCache;
}

// One-time startup check: confirm the facilitator actually supports the
// scheme/network we're configured for, and fail fast if not. Reuses
// callFacilitator/signRequest — no separate signing logic.
async function validateSupportedSchemeAtStartup() {
  const configured = {
    x402Version: 2,
    scheme: 'exact',
    network: config.x402.network,
  };

  let kinds;
  try {
    kinds = await fetchSupportedKinds();
  } catch (err) {
    console.error(
      `Cannot start with PAYMENT_MODE=okx-x402: failed to query the facilitator's ` +
      `/supported endpoint: ${err.message}`,
    );
    process.exit(1);
    return;
  }

  const isSupported = kinds.some((kind) => (
    kind.x402Version === configured.x402Version
    && kind.scheme === configured.scheme
    && kind.network === configured.network
  ));

  if (!isSupported) {
    console.error(
      'Cannot start with PAYMENT_MODE=okx-x402: the facilitator does not support our ' +
      `configuration.\nConfigured for: ${JSON.stringify(configured)}\n` +
      `Facilitator supports: ${JSON.stringify(kinds, null, 2)}`,
    );
    process.exit(1);
    return;
  }

  console.log(`OKX x402 facilitator confirms ${configured.scheme}/${configured.network} is supported`);
}

async function okxX402(req, res, next) {
  let paymentRequirements;
  try {
    paymentRequirements = await buildPaymentRequirements();
  } catch (err) {
    console.error('Failed to build payment requirements:', err);
    return res.status(500).json({ error: 'Payment configuration error' });
  }

  const paymentHeader = req.header('X-PAYMENT');

  if (!paymentHeader) {
    return res.status(402).json({ x402Version: 2, accepts: [paymentRequirements] });
  }

  let paymentPayload;
  try {
    paymentPayload = JSON.parse(Buffer.from(paymentHeader, 'base64').toString('utf8'));
  } catch (err) {
    return reject402(res, paymentRequirements, `Malformed X-PAYMENT header: ${err.message}`);
  }

  let verifyResult;
  try {
    verifyResult = await verifyPayment(paymentPayload, paymentRequirements);
  } catch (err) {
    return reject402(res, paymentRequirements, `Verify call failed: ${err.message}`);
  }
  if (!verifyResult.ok) {
    return reject402(res, paymentRequirements, verifyResult.reason);
  }

  let settleResult;
  try {
    settleResult = await settlePayment(paymentPayload, paymentRequirements);
  } catch (err) {
    return reject402(res, paymentRequirements, `Settle call failed: ${err.message}`);
  }
  if (!settleResult.ok) {
    return reject402(res, paymentRequirements, settleResult.reason);
  }

  let data = settleResult.data;

  if (data.status === 'timeout') {
    const polled = await pollSettleStatus(data.transaction);
    if (polled) {
      data = polled;
    }
  }

  if (data.status === 'success') {
    req.payment = {
      verified: true,
      txHash: data.transaction,
      amount: paymentRequirements.amount,
      asset: paymentRequirements.asset,
    };
    return next();
  }

  if (data.success === false || data.status === 'timeout') {
    return reject402(
      res,
      paymentRequirements,
      data.errorReason || data.errorMessage || 'Settlement did not confirm',
    );
  }

  // Unrecognized response shape — fail closed rather than treat it as success.
  return reject402(res, paymentRequirements, `Unexpected settlement response: ${JSON.stringify(data)}`);
}

module.exports = { okxX402, signRequest, validateSupportedSchemeAtStartup };
