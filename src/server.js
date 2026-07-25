const express = require('express');
const config = require('./config');
const negotiateRouter = require('./routes/negotiate');

const app = express();

app.use(express.json());

app.get('/health', (req, res) => {
  res.json({ status: 'ok', paymentMode: config.paymentMode });
});

app.use('/negotiate', negotiateRouter);

const PORT = process.env.PORT || 3000;

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`dynamic-pricing-negotiator listening on port ${PORT}`);
  });
}

module.exports = app;
