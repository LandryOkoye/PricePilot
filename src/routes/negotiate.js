const express = require('express');
const { negotiate } = require('../engine/negotiationEngine');

const router = express.Router();

// Display-only rounding for the HTTP layer. negotiationEngine.js keeps its
// full-precision math untouched — this only shapes what goes out over the wire.
function roundPrice(value) {
  return Number(value.toFixed(2));
}

// Reasoning is free text, so any embedded price is rounded by matching
// decimal numbers directly rather than reaching into the engine's internals.
function roundPricesInReasoning(text) {
  return text.replace(/-?\d+\.\d+/g, (match) => Number(match).toFixed(2));
}

function formatForResponse(result) {
  return {
    ...result,
    recommended_price: roundPrice(result.recommended_price),
    reasoning: roundPricesInReasoning(result.reasoning),
  };
}

router.post('/', (req, res) => {
  const { task_category, floor_price, target_price } = req.body;

  const missing = [];
  if (typeof task_category !== 'string' || task_category.trim() === '') missing.push('task_category');
  if (typeof floor_price !== 'number') missing.push('floor_price');
  if (typeof target_price !== 'number') missing.push('target_price');

  if (missing.length > 0) {
    return res.status(400).json({
      error: `Missing or invalid required field(s): ${missing.join(', ')}`,
    });
  }

  if (floor_price <= 0) {
    return res.status(400).json({ error: 'floor_price must be greater than 0' });
  }
  if (target_price <= 0) {
    return res.status(400).json({ error: 'target_price must be greater than 0' });
  }
  if (target_price < floor_price) {
    return res.status(400).json({ error: 'target_price must not be less than floor_price' });
  }

  const engineInput = { ...req.body, round: req.body.round ?? 0 };

  let result;
  try {
    result = negotiate(engineInput);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  res.json({
    ...formatForResponse(result),
    payment: req.payment,
    served_at: new Date().toISOString(),
  });
});

module.exports = router;
