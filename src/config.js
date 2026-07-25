require('dotenv').config();

const config = {
  paymentMode: process.env.PAYMENT_MODE || 'mock-x402',
  x402: {
    payTo: process.env.X402_PAY_TO || '',
    network: process.env.X402_NETWORK || '',
    asset: process.env.X402_ASSET || '',
    price: process.env.X402_PRICE || '',
    amountMinimal: process.env.X402_AMOUNT_MINIMAL || '',
    maxTimeoutSeconds: process.env.X402_MAX_TIMEOUT_SECONDS || '',
    extra: {
      name: process.env.X402_ASSET_NAME || '',
      version: process.env.X402_ASSET_VERSION || '',
    },
  },
  okx: {
    apiKey: process.env.OKX_API_KEY || '',
    secretKey: process.env.OKX_SECRET_KEY || '',
    passphrase: process.env.OKX_PASSPHRASE || '',
  },
};

module.exports = config;
