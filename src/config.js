require('dotenv').config();
const { ethers } = require('ethers');

// Normalizes to EIP-55 checksummed form so downstream code always works with
// one consistent casing regardless of how the address was pasted into .env
// or a hosting provider's env settings. Falls back to the raw value (with a
// warning) rather than crashing config load if it's not a valid address —
// startup validation elsewhere is responsible for rejecting bad values.
function toChecksumAddress(value) {
  if (!value) return value;
  try {
    return ethers.getAddress(value);
  } catch (err) {
    console.warn(`Warning: "${value}" is not a valid EVM address — leaving as-is (checksum skipped): ${err.message}`);
    return value;
  }
}

const config = {
  // This server's own public URL (no trailing slash), used to build the
  // 402 challenge's resource field. Must be set to the real deployed origin
  // in any environment other than local dev.
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || '').replace(/\/$/, ''),
  x402: {
    payTo: toChecksumAddress(process.env.X402_PAY_TO || ''),
    network: process.env.X402_NETWORK || '',
    maxTimeoutSeconds: process.env.X402_MAX_TIMEOUT_SECONDS || '',
    // The rest of this block (asset/rpcUrl/extra) is no longer used by the
    // resource-server side — the OKX x402 SDK resolves the asset and EIP-712
    // domain itself from `network` (see @okxweb3/x402-evm's DEFAULT_STABLECOINS).
    // Still read here because scripts/test-buyer.js and src/routes/devPay.js
    // (buyer-side test tooling, unrelated to this migration) construct their
    // own signature independently and need these to build a matching domain.
    asset: toChecksumAddress(process.env.X402_ASSET || ''),
    rpcUrl: process.env.X_LAYER_RPC_URL || '',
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
  devBuyer: {
    // Dev/demo-only wallet used by the /dev/sign-payment endpoint (and by
    // scripts/test-buyer.js) to produce a real signed EIP-3009 authorization
    // against our own server. Must hold only a small amount of the
    // configured stablecoin — never a key with meaningful funds.
    privateKey: process.env.TEST_BUYER_PRIVATE_KEY || '',
  },
};

module.exports = config;
