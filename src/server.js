const express = require('express');
const config = require('./config');
const negotiateRouter = require('./routes/negotiate');
const { mockX402, paymentsLogHandler } = require('./payment/mockX402');

const app = express();

app.use(express.json());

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

app.use('/negotiate', mockX402, negotiateRouter);

const PORT = process.env.PORT || 3000;

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`dynamic-pricing-negotiator listening on port ${PORT}`);
  });
}

module.exports = app;
