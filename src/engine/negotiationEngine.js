// Pure business logic — no HTTP or payment code here.
//
// negotiate() is stateless: it does not receive a history of past rounds,
// only the current round's requester_last_offer. To determine "our previous
// offer" for round N, it recomputes round N-1 by recursing on the same
// inputs (holding requester_last_offer constant across the hypothetical
// earlier rounds). This keeps the function pure and fully deterministic —
// callers that track real per-round offer history can extend the input
// shape later to replace this assumption.

const LOW_URGENCY_FACTOR = 0.15;
const HIGH_URGENCY_FACTOR = 0.05;
const LOW_URGENCY_THRESHOLD_HOURS = 48;
const HIGH_URGENCY_THRESHOLD_HOURS = 6;
const ACCEPT_THRESHOLD_RATIO = 0.95;
const MAX_ROUNDS_BEFORE_WALK_AWAY = 4;
const MARKET_REFERENCE_MULTIPLIER = 1.15;
const FLOOR_ANCHOR_MULTIPLIER = 1.3;

function concessionFactor(deadlineHours) {
  if (deadlineHours === undefined || deadlineHours === null) {
    // No urgency signal — split the difference between the two extremes.
    return (LOW_URGENCY_FACTOR + HIGH_URGENCY_FACTOR) / 2;
  }
  if (deadlineHours > LOW_URGENCY_THRESHOLD_HOURS) return LOW_URGENCY_FACTOR;
  if (deadlineHours < HIGH_URGENCY_THRESHOLD_HOURS) return HIGH_URGENCY_FACTOR;

  const span = LOW_URGENCY_THRESHOLD_HOURS - HIGH_URGENCY_THRESHOLD_HOURS;
  const t = (deadlineHours - HIGH_URGENCY_THRESHOLD_HOURS) / span;
  return HIGH_URGENCY_FACTOR + t * (LOW_URGENCY_FACTOR - HIGH_URGENCY_FACTOR);
}

function computeAnchor({ target_price, floor_price, market_reference_price }) {
  const candidates = [target_price, floor_price * FLOOR_ANCHOR_MULTIPLIER];
  if (typeof market_reference_price === 'number') {
    candidates.push(market_reference_price * MARKET_REFERENCE_MULTIPLIER);
  }
  return Math.max(...candidates);
}

// Explains *which* candidate won the anchor calculation, so the phrasing
// tracks the actual reason instead of reciting the same formula every time.
function anchorReasoning({ target_price, floor_price, market_reference_price }, anchor) {
  const marketAnchor = typeof market_reference_price === 'number'
    ? market_reference_price * MARKET_REFERENCE_MULTIPLIER
    : null;
  const floorAnchor = floor_price * FLOOR_ANCHOR_MULTIPLIER;

  if (marketAnchor !== null && anchor === marketAnchor) {
    return `Recent comparable deals cleared around ${market_reference_price.toFixed(2)}, so ` +
      `we're opening at ${anchor.toFixed(2)} — a bit above market to leave room to negotiate.`;
  }
  if (anchor === floorAnchor) {
    return `No strong market signal to lean on here, so we're anchoring off our floor: ` +
      `opening at ${anchor.toFixed(2)}.`;
  }
  return `Opening at our target price of ${anchor.toFixed(2)} — it's the strongest ask we ` +
    'can justify right now.';
}

function concessionReasoning({ previousOffer, requesterOffer, factor, deadlineHours, recommended, clampedAtFloor }) {
  let core;
  if (deadlineHours === undefined) {
    core = 'With no deadline signal to go on, we\'re splitting the difference cautiously: ' +
      `${previousOffer.toFixed(2)} down to ${recommended.toFixed(2)}.`;
  } else if (factor <= 0.06) {
    core = `Their ${deadlineHours}h deadline says they're under real time pressure, so we're ` +
      `barely moving — ${previousOffer.toFixed(2)} down to ${recommended.toFixed(2)}.`;
  } else if (factor >= 0.14) {
    core = `They've got ${deadlineHours}h of runway and no urgency on their end, so we can ` +
      `afford a bigger step: ${previousOffer.toFixed(2)} down to ${recommended.toFixed(2)}.`;
  } else {
    core = `Their ${deadlineHours}h deadline puts them in the middle ground, so we're ` +
      `conceding moderately: ${previousOffer.toFixed(2)} down to ${recommended.toFixed(2)}.`;
  }
  return clampedAtFloor ? `${core} That's as low as we go — any further crosses our floor.` : core;
}

function acceptReasoning({ requesterOffer, previousOffer }) {
  const ratio = requesterOffer / previousOffer;
  if (ratio >= 0.99) {
    return `They came in at ${requesterOffer}, essentially matching our ` +
      `${previousOffer.toFixed(2)} ask — taking the deal.`;
  }
  return `${requesterOffer} is close enough to our ${previousOffer.toFixed(2)} ask (within ` +
    'our 5% acceptance band) — taking it rather than push for more.';
}

function belowFloorReasoning({ requesterOffer, floor_price, previousOffer }) {
  return `${requesterOffer} doesn't clear our floor of ${floor_price}, so we're holding at ` +
    `${previousOffer.toFixed(2)} rather than concede toward an offer we can't accept.`;
}

function walkAwayReasoning({ requesterOffer, floor_price, round }) {
  const gapRatio = (floor_price - requesterOffer) / floor_price;
  if (gapRatio > 0.5) {
    return `After ${round} rounds they're still less than half our floor price ` +
      `(${requesterOffer} vs ${floor_price}) — nowhere close enough to keep negotiating. Walking away.`;
  }
  return `After ${round} rounds their offer of ${requesterOffer} still hasn't cleared our ` +
    `floor of ${floor_price}. We're walking away rather than concede further.`;
}

function negotiate(input) {
  const { floor_price, round, requester_last_offer, requester_context = {} } = input;

  if (round === 0) {
    const anchor = computeAnchor(input);
    return {
      status: 'counter',
      recommended_price: anchor,
      reasoning: anchorReasoning(input, anchor),
      round,
    };
  }

  if (typeof requester_last_offer !== 'number') {
    throw new Error('requester_last_offer is required when round > 0');
  }

  const previousOffer = negotiate({ ...input, round: round - 1 }).recommended_price;

  if (requester_last_offer < floor_price) {
    if (round >= MAX_ROUNDS_BEFORE_WALK_AWAY) {
      return {
        status: 'walk_away',
        recommended_price: floor_price,
        reasoning: walkAwayReasoning({ requesterOffer: requester_last_offer, floor_price, round }),
        round,
      };
    }
    return {
      status: 'counter',
      recommended_price: previousOffer,
      reasoning: belowFloorReasoning({ requesterOffer: requester_last_offer, floor_price, previousOffer }),
      round,
    };
  }

  if (requester_last_offer >= previousOffer * ACCEPT_THRESHOLD_RATIO) {
    return {
      status: 'accept',
      recommended_price: requester_last_offer,
      reasoning: acceptReasoning({ requesterOffer: requester_last_offer, previousOffer }),
      round,
    };
  }

  const factor = concessionFactor(requester_context.deadline_hours);
  const conceded = previousOffer - factor * (previousOffer - requester_last_offer);
  const recommended_price = Math.max(conceded, floor_price);
  const clampedAtFloor = recommended_price === floor_price && conceded < floor_price;

  return {
    status: 'counter',
    recommended_price,
    reasoning: concessionReasoning({
      previousOffer,
      requesterOffer: requester_last_offer,
      factor,
      deadlineHours: requester_context.deadline_hours,
      recommended: recommended_price,
      clampedAtFloor,
    }),
    round,
  };
}

module.exports = {
  negotiate,
  computeAnchor,
  concessionFactor,
};
