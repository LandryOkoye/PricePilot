const express = require('express');
const { negotiate } = require('../engine/negotiationEngine');

const router = express.Router();

router.post('/', (req, res) => {
  const { task_category, floor_price } = req.body;

  const missing = [];
  if (typeof task_category !== 'string' || task_category.trim() === '') missing.push('task_category');
  if (typeof floor_price !== 'number') missing.push('floor_price');

  if (missing.length > 0) {
    return res.status(400).json({
      error: `Missing or invalid required field(s): ${missing.join(', ')}`,
    });
  }

  const engineInput = { ...req.body, round: req.body.round ?? 0 };

  let result;
  try {
    result = negotiate(engineInput);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  res.json({
    ...result,
    payment: req.payment,
    served_at: new Date().toISOString(),
  });
});

module.exports = router;
