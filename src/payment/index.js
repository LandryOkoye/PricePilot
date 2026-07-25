const config = require('../config');
const { mockX402 } = require('./mockX402');
const { okxX402 } = require('./okxX402');

const paymentMiddleware = config.paymentMode === 'okx-x402' ? okxX402 : mockX402;

module.exports = { paymentMiddleware };
