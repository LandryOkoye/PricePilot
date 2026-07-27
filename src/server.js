const express = require('express');
const config = require('./config');
const negotiateRouter = require('./routes/negotiate');
const devPayRouter = require('./routes/devPay');
const { paymentMiddleware, x402ResourceServer } = require('@okxweb3/x402-express');
const { ExactEvmScheme } = require('@okxweb3/x402-evm/exact/server');
const { OKXFacilitatorClient } = require('@okxweb3/x402-core');

const PRICE_USD = '$0.03'; // must match the registered marketplace listing fee (ASP #9415)

function validateEnv() {
  const required = {
    OKX_API_KEY: config.okx.apiKey,
    OKX_SECRET_KEY: config.okx.secretKey,
    OKX_PASSPHRASE: config.okx.passphrase,
    X402_PAY_TO: config.x402.payTo,
    X402_NETWORK: config.x402.network,
    PUBLIC_BASE_URL: config.publicBaseUrl,
  };

  const missing = Object.entries(required)
    .filter(([, value]) => !value)
    .map(([key]) => key);

  if (missing.length > 0) {
    console.error(`Cannot start: missing required env var(s): ${missing.join(', ')}`);
    process.exit(1);
  }
}

validateEnv();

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
  res.header('Access-Control-Allow-Headers', 'Content-Type, X-PAYMENT, PAYMENT-SIGNATURE');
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
  res.json({ status: 'ok' });
});

// Public, non-secret info for test/demo tooling (public/test-ui.html's mode
// badge) — no credentials, just what's already visible in every 402 challenge.
app.get('/config', (req, res) => {
  res.json({
    network: config.x402.network,
    price: PRICE_USD,
    payTo: config.x402.payTo,
  });
});

const facilitatorClient = new OKXFacilitatorClient({
  apiKey: config.okx.apiKey,
  secretKey: config.okx.secretKey,
  passphrase: config.okx.passphrase,
  syncSettle: true, // wait for on-chain confirmation before responding, no client-side polling needed
});

const resourceServer = new x402ResourceServer(facilitatorClient)
  .register(config.x402.network, new ExactEvmScheme());

app.use(paymentMiddleware(
  {
    'POST /negotiate': {
      accepts: {
        scheme: 'exact',
        network: config.x402.network,
        payTo: config.x402.payTo,
        price: PRICE_USD,
        maxTimeoutSeconds: Number(config.x402.maxTimeoutSeconds) || 60,
      },
      resource: `${config.publicBaseUrl}/negotiate`,
      description: 'Dynamic Pricing Negotiator — per-call fee',
    },
  },
  resourceServer,
));

app.use('/negotiate', negotiateRouter);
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

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`dynamic-pricing-negotiator listening on port ${PORT}`);
  });
}

module.exports = app;
