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

// Some callers (e.g. generic CLI --param passthroughs) send numeric business
// fields as strings, since that's the only type a CLI arg naturally has.
// Coerce well-formed numeric strings to real numbers at this HTTP boundary,
// rather than reject them — leaves anything else (including undefined)
// untouched so the validation below still catches genuinely missing/invalid input.
function coerceNumeric(value) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value))) {
    return Number(value);
  }
  return value;
}

router.post('/', (req, res) => {
  const body = {
    ...req.body,
    floor_price: coerceNumeric(req.body.floor_price),
    target_price: coerceNumeric(req.body.target_price),
    market_reference_price: coerceNumeric(req.body.market_reference_price),
    requester_last_offer: coerceNumeric(req.body.requester_last_offer),
    round: coerceNumeric(req.body.round),
  };

  const { task_category, floor_price, target_price } = body;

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

  const engineInput = { ...body, round: body.round ?? 0 };

  let result;
  try {
    result = negotiate(engineInput);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  res.json({
    ...formatForResponse(result),
    served_at: new Date().toISOString(),
  });
});

module.exports = router;
