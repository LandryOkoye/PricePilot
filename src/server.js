const express = require('express');
const config = require('./config');
const negotiateRouter = require('./routes/negotiate');
const { paymentsLogHandler } = require('./payment/mockX402');
const { paymentMiddleware } = require('./payment');
const { validateSupportedSchemeAtStartup } = require('./payment/okxX402');

function validateOkxX402Config() {
  if (config.paymentMode !== 'okx-x402') return;

  const required = {
    X402_NETWORK: config.x402.network,
    X402_ASSET: config.x402.asset,
    X402_PAY_TO: config.x402.payTo,
    X402_AMOUNT_MINIMAL: config.x402.amountMinimal,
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
