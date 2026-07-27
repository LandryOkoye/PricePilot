// Shared 402 challenge builder/sender, used by both mockX402.js and
// okxX402.js so the challenge shape and delivery mechanism can't drift
// between modes. Per OKX's listing review feedback, a valid x402 challenge
// needs BOTH the JSON body (for direct callers reading the response) and a
// "PAYMENT-REQUIRED" response header carrying the base64-encoded challenge
// (what their reviewer's client actually reads).

const config = require('../config');

function buildChallenge(accepts) {
  return {
    x402Version: 2,
    resource: { url: `${config.publicBaseUrl}/negotiate` },
    accepts,
  };
}

// `extra` fields (e.g. an `error` reason) are merged into the JSON body only
// — the PAYMENT-REQUIRED header always encodes just the canonical
// {x402Version, resource, accepts} challenge.
function sendChallenge(res, accepts, extra = {}) {
  const challenge = buildChallenge(accepts);
  const headerValue = Buffer.from(JSON.stringify(challenge)).toString('base64');
  res.set('PAYMENT-REQUIRED', headerValue);
  return res.status(402).json({ ...challenge, ...extra });
}

module.exports = { buildChallenge, sendChallenge };
