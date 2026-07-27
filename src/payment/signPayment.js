/*
 * Shared EIP-3009 "exact" scheme signing logic — builds the base64 X-PAYMENT
 * header from a wallet and a 402 challenge's paymentRequirements (the
 * `accepts[0]` object). Used by both scripts/test-buyer.js (CLI, buyer's own
 * key from local .env) and src/routes/devPay.js (server-side dev/demo
 * signing endpoint used by public/test-ui.html in okx-x402 mode).
 *
 * Field layout follows the public x402 spec's "exact" scheme convention
 * (https://x402.org) — OKX's facilitator has not been confirmed to expect
 * this exact shape. Treat it as the best available reference, not confirmed
 * documentation.
 */

const { ethers } = require('ethers');

const ERC20_EIP712_ABI = [
  'function name() view returns (string)',
  'function version() view returns (string)',
];

const EIP3009_TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
};

// Cross-checks the challenge's declared extra.name/extra.version against the
// asset contract's own name()/version() — warns on mismatch, and warns
// (rather than silently trusting) when the check can't run at all.
async function crossCheckDomain(asset, extra, rpcUrl, warn = console.warn) {
  if (!rpcUrl) {
    warn(
      'X_LAYER_RPC_URL not set — skipping on-chain domain cross-check, '
      + `trusting challenge-declared extra.name="${extra.name}" / extra.version="${extra.version}"`,
    );
    return;
  }

  const provider = new ethers.JsonRpcProvider(rpcUrl);
  const contract = new ethers.Contract(asset, ERC20_EIP712_ABI, provider);

  const onChainName = await contract.name();
  if (onChainName !== extra.name) {
    warn(`Domain name mismatch: challenge declared "${extra.name}", contract reports "${onChainName}"`);
  }

  let onChainVersion = null;
  try {
    onChainVersion = await contract.version();
  } catch (err) {
    warn(`Contract at ${asset} does not expose version() (${err.message}) — falling back to challenge-declared extra.version="${extra.version}"`);
  }

  if (onChainVersion !== null && onChainVersion !== extra.version) {
    warn(`Domain version mismatch: challenge declared "${extra.version}", contract reports "${onChainVersion}"`);
  }
}

async function buildSignedPaymentPayload(wallet, accepted, { rpcUrl, warn } = {}) {
  const { network, amount, asset, payTo, extra } = accepted;

  await crossCheckDomain(asset, extra, rpcUrl, warn);

  const chainId = Number(network.split(':')[1]);
  const domain = {
    name: extra.name,
    version: extra.version,
    chainId,
    verifyingContract: asset,
  };

  const now = Math.floor(Date.now() / 1000);
  const authorization = {
    from: wallet.address,
    to: payTo,
    value: amount,
    validAfter: '0',
    validBefore: String(now + 300),
    nonce: ethers.hexlify(ethers.randomBytes(32)),
  };

  const signFn = typeof wallet.signTypedData === 'function'
    ? wallet.signTypedData.bind(wallet)
    : wallet._signTypedData.bind(wallet);

  const signature = await signFn(domain, EIP3009_TYPES, authorization);

  const paymentPayload = {
    x402Version: 2,
    scheme: 'exact',
    network,
    payload: { signature, authorization },
  };

  return Buffer.from(JSON.stringify(paymentPayload)).toString('base64');
}

module.exports = { buildSignedPaymentPayload, crossCheckDomain };
