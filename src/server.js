const express = require('express');
const config = require('./config');
const negotiateRouter = require('./routes/negotiate');
const devPayRouter = require('./routes/devPay');
const { paymentsLogHandler } = require('./payment/mockX402');
const { paymentMiddleware } = require('./payment');
const { validateSupportedSchemeAtStartup } = require('./payment/okxX402');

function validateOkxX402Config() {
  if (config.paymentMode !== 'okx-x402') return;

  const required = {
    X402_NETWORK: config.x402.network,
    X402_ASSET: config.x402.asset,
    X402_PAY_TO: config.x402.payTo,
    X402_MAX_TIMEOUT_SECONDS: config.x402.maxTimeoutSeconds,
    X402_ASSET_NAME: config.x402.extra.name,
    X402_ASSET_VERSION: config.x402.extra.version,
    OKX_API_KEY: config.okx.apiKey,
    OKX_SECRET_KEY: config.okx.secretKey,
    OKX_PASSPHRASE: config.okx.passphrase,
  };

  const missing = Object.entries(required)
    .filter(([, value]) => !value)
    .map(([key]) => key);

  // Amount can come from either a direct minimal-unit value, or a USD price
  // resolved via the asset contract's decimals() at request time.
  const hasAmountSource = Boolean(config.x402.amountMinimal)
    || Boolean(config.x402.priceUsd && config.x402.rpcUrl);
  if (!hasAmountSource) {
    missing.push('X402_AMOUNT_MINIMAL (or X402_PRICE_USD + X_LAYER_RPC_URL)');
  }

  if (missing.length > 0) {
    console.error(
      `Cannot start with PAYMENT_MODE=okx-x402: missing required env var(s): ${missing.join(', ')}`,
    );
    process.exit(1);
  }
}

validateOkxX402Config();

const app = express();

app.use(express.json());
app.use(express.static('public'));

// Public, unauthenticated read/negotiate endpoints — safe to allow any
// origin. Needed so the standalone demo page (public/pricepilot-demo.html)
// can call this API when opened from a different origin than this server
// (e.g. a local file or a different dev port) instead of only working when
// served same-origin.
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type, X-PAYMENT');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

function requestLogger(req, res, next) {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
    console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${durationMs.toFixed(1)}ms`);
  });
  next();
}

app.use(requestLogger);

app.get('/health', (req, res) => {
  res.json({ status: 'ok', paymentMode: config.paymentMode });
});

app.get('/payments/log', paymentsLogHandler);

app.get('/config/mode', (req, res) => {
  res.json({ paymentMode: config.paymentMode });
});

app.use('/negotiate', paymentMiddleware, negotiateRouter);
app.use('/dev', devPayRouter);

// Global error handler (4-arg signature) — catches anything thrown or passed
// to next(err) anywhere upstream (e.g. malformed JSON from body-parser).
// Full detail goes to the server log only; the client never sees a stack
// trace, file path, or other internal detail.
app.use((err, req, res, next) => {
  console.error(`Unhandled error on ${req.method} ${req.originalUrl}:`, err);
  const status = err.status || err.statusCode || 500;
  res.status(status).json({ error: 'Invalid request' });
});

const PORT = process.env.PORT || 3000;

async function start() {
  if (config.paymentMode === 'okx-x402') {
    await validateSupportedSchemeAtStartup();
  }
  app.listen(PORT, () => {
    console.log(`dynamic-pricing-negotiator listening on port ${PORT}`);
  });
}

if (require.main === module) {
  start();
}

module.exports = app;
