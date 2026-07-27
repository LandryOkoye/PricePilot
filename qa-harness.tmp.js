// Throwaway QA harness — NOT part of the app. Replicates the mock-x402 402/pay
// flow standalone (bypassing config.js, which is pinned to okx-x402 mode in
// this checkout's .env) so the real negotiationEngine.js math can be exercised
// end-to-end to visually verify the demo page's happy path before deploy.
const express = require('express');
const { negotiate } = require('./src/engine/negotiationEngine');

const app = express();
app.use(express.json());

app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type, X-PAYMENT');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.get('/health', (req, res) => res.json({ status: 'ok', paymentMode: 'mock-x402' }));

app.post('/negotiate', (req, res) => {
  if (!req.header('X-PAYMENT')) {
    return res.status(402).json({
      x402Version: 2,
      accepts: [{
        scheme: 'exact', network: 'eip155:196', amount: '20000',
        asset: '0x779ded0c9e1022225f8e0630b35a9b54be713736',
        payTo: '0x594b8e94f26e6213c635b265de5dd7bea94f3004',
        maxTimeoutSeconds: '60',
        extra: { name: 'USDT0', version: '1' },
      }],
    });
  }
  const engineInput = { ...req.body, round: req.body.round ?? 0 };
  const result = negotiate(engineInput);
  res.json({
    ...result,
    recommended_price: Number(result.recommended_price.toFixed(2)),
    payment: { verified: true, mockTxHash: `mock_tx_${Date.now()}` },
    served_at: new Date().toISOString(),
  });
});

app.listen(3098, () => console.log('qa-harness listening on 3098'));
