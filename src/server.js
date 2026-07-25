const express = require('express');
const config = require('./config');
const negotiateRouter = require('./routes/negotiate');
const { mockX402, paymentsLogHandler } = require('./payment/mockX402');

const app = express();

app.use(express.json());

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
