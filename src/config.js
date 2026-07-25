require('dotenv').config();

const config = {
  paymentMode: process.env.PAYMENT_MODE || 'mock-x402',
  x402: {
    payTo: process.env.X402_PAY_TO || '',
    network: process.env.X402_NETWORK || '',
    asset: process.env.X402_ASSET || '',
    price: process.env.X402_PRICE || '',
    amountMinimal: process.env.X402_AMOUNT_MINIMAL || '',
  },
};

module.exports = config;
