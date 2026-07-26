// Resolves the minimal (atomic) unit amount to charge per call.
//
// Precedence: an explicit X402_AMOUNT_MINIMAL always wins (simplest path,
// no network dependency). If that's not set, falls back to computing it
// from X402_PRICE_USD and the asset contract's own decimals() — this is
// the "automatic decimals-based" path, requiring X_LAYER_RPC_URL to look
// up decimals() on-chain. Cached after the first successful resolution so
// we don't hit the RPC on every request.

const { ethers } = require('ethers');
const config = require('../config');

const ERC20_DECIMALS_ABI = ['function decimals() view returns (uint8)'];
const RPC_TIMEOUT_MS = 8000;

let cachedAmountMinimal = null;

function withTimeout(promise, ms, message) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(message)), ms)),
  ]);
}

async function resolveAmountMinimal() {
  if (cachedAmountMinimal) return cachedAmountMinimal;

  if (config.x402.amountMinimal) {
    cachedAmountMinimal = config.x402.amountMinimal;
    return cachedAmountMinimal;
  }

  if (!config.x402.priceUsd) {
    throw new Error('Neither X402_AMOUNT_MINIMAL nor X402_PRICE_USD is set — cannot determine payment amount');
  }

  if (!config.x402.rpcUrl) {
    throw new Error('X402_PRICE_USD is set but X_LAYER_RPC_URL is missing — cannot look up asset decimals()');
  }

  // A static network skips ethers' own chainId auto-detection handshake,
  // which otherwise retries indefinitely against an unreachable/misconfigured
  // RPC URL. The timeout wrapper is a second layer of defense against any
  // remaining slow/hung call (e.g. decimals() itself).
  const chainId = Number((config.x402.network.split(':')[1]));
  const provider = new ethers.JsonRpcProvider(config.x402.rpcUrl, chainId ? ethers.Network.from(chainId) : undefined, { staticNetwork: true });
  const contract = new ethers.Contract(config.x402.asset, ERC20_DECIMALS_ABI, provider);
  const decimals = await withTimeout(
    contract.decimals(),
    RPC_TIMEOUT_MS,
    `Timed out after ${RPC_TIMEOUT_MS}ms calling decimals() via X_LAYER_RPC_URL`,
  );

  cachedAmountMinimal = ethers.parseUnits(String(config.x402.priceUsd), decimals).toString();
  return cachedAmountMinimal;
}

module.exports = { resolveAmountMinimal };
