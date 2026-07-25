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

function negotiate(input) {
  const { floor_price, round, requester_last_offer, requester_context = {} } = input;

  if (round === 0) {
    const anchor = computeAnchor(input);
    return {
      status: 'counter',
      recommended_price: anchor,
      reasoning: `Opening ask set to ${anchor.toFixed(2)}, the highest of target price, ` +
        'market reference (+15%), and floor price (+30%).',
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
        reasoning: `Requester's offer of ${requester_last_offer} is still below the floor ` +
          `price of ${floor_price} after ${round} rounds; walking away.`,
        round,
      };
    }
    return {
      status: 'counter',
      recommended_price: previousOffer,
      reasoning: `Requester's offer of ${requester_last_offer} is below the floor price of ` +
        `${floor_price}; holding at previous offer of ${previousOffer.toFixed(2)} without conceding.`,
      round,
    };
  }

  if (requester_last_offer >= previousOffer * ACCEPT_THRESHOLD_RATIO) {
    return {
      status: 'accept',
      recommended_price: requester_last_offer,
      reasoning: `Requester's offer of ${requester_last_offer} is within ` +
        `${((1 - ACCEPT_THRESHOLD_RATIO) * 100).toFixed(0)}% of our previous offer of ` +
        `${previousOffer.toFixed(2)}; accepting.`,
      round,
    };
  }

  const factor = concessionFactor(requester_context.deadline_hours);
  const conceded = previousOffer - factor * (previousOffer - requester_last_offer);
  const recommended_price = Math.max(conceded, floor_price);
  const clampedAtFloor = recommended_price === floor_price && conceded < floor_price;

  const urgencyNote = requester_context.deadline_hours === undefined
    ? 'no deadline signal provided, using a neutral concession pace'
    : `deadline of ${requester_context.deadline_hours}h yields a concession factor of ` +
      `${(factor * 100).toFixed(0)}%`;

  return {
    status: 'counter',
    recommended_price,
    reasoning: `Conceding from ${previousOffer.toFixed(2)} toward requester's offer of ` +
      `${requester_last_offer} (${urgencyNote})` +
      `${clampedAtFloor ? '; clamped at floor price' : ''}.`,
    round,
  };
}

module.exports = {
  negotiate,
  computeAnchor,
  concessionFactor,
};
