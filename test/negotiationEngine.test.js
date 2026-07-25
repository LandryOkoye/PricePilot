const { negotiate, computeAnchor, concessionFactor } = require('../src/engine/negotiationEngine');

describe('concessionFactor', () => {
  test('returns low-urgency factor (0.15) above the 48h threshold', () => {
    expect(concessionFactor(60)).toBeCloseTo(0.15);
  });

  test('returns high-urgency factor (0.05) below the 6h threshold', () => {
    expect(concessionFactor(3)).toBeCloseTo(0.05);
  });

  test('interpolates between the two extremes for mid-range deadlines', () => {
    expect(concessionFactor(27)).toBeCloseTo(0.10);
  });

  test('defaults to a neutral factor when no deadline signal is given', () => {
    expect(concessionFactor(undefined)).toBeCloseTo(0.10);
  });
});

describe('computeAnchor', () => {
  test('uses target_price when it is the highest candidate', () => {
    const anchor = computeAnchor({ target_price: 100, floor_price: 50, market_reference_price: 60 });
    expect(anchor).toBeCloseTo(100);
  });

  test('uses market_reference_price * 1.15 when it is the highest candidate', () => {
    const anchor = computeAnchor({ target_price: 80, floor_price: 50, market_reference_price: 100 });
    expect(anchor).toBeCloseTo(115);
  });

  test('uses floor_price * 1.3 when no market reference is given and it exceeds target', () => {
    const anchor = computeAnchor({ target_price: 50, floor_price: 60 });
    expect(anchor).toBeCloseTo(78);
  });
});

describe('negotiate', () => {
  const baseInput = {
    task_category: 'data-labeling',
    floor_price: 50,
    target_price: 100,
    requester_context: { requester_id: 'req-1' },
    round: 0,
  };

  test('round 0 returns the anchor price as an opening counter', () => {
    const result = negotiate(baseInput);
    expect(result.status).toBe('counter');
    expect(result.recommended_price).toBeCloseTo(100);
    expect(result.round).toBe(0);
    expect(result.reasoning).toMatch(/anchor|opening/i);
  });

  test('low-urgency requester gets a bigger concession than high-urgency requester', () => {
    const lowUrgency = negotiate({
      ...baseInput,
      round: 1,
      requester_last_offer: 70,
      requester_context: { requester_id: 'req-1', deadline_hours: 100 },
    });
    const highUrgency = negotiate({
      ...baseInput,
      round: 1,
      requester_last_offer: 70,
      requester_context: { requester_id: 'req-1', deadline_hours: 3 },
    });

    // previous offer (anchor) = 100, requester offer = 70
    expect(lowUrgency.recommended_price).toBeCloseTo(95.5); // 100 - 0.15*30
    expect(highUrgency.recommended_price).toBeCloseTo(98.5); // 100 - 0.05*30
    expect(lowUrgency.recommended_price).toBeLessThan(highUrgency.recommended_price);
    expect(lowUrgency.status).toBe('counter');
    expect(highUrgency.status).toBe('counter');
  });

  test('never concedes below floor_price even against an aggressive lowball offer', () => {
    const result = negotiate({
      ...baseInput,
      round: 1,
      requester_last_offer: 10, // far below floor_price of 50
      requester_context: { requester_id: 'req-1', deadline_hours: 100 },
    });

    expect(result.recommended_price).toBeGreaterThanOrEqual(baseInput.floor_price);
    expect(result.recommended_price).toBeCloseTo(100); // holds at previous offer (anchor)
    expect(result.status).toBe('counter');
    expect(result.reasoning).toMatch(/floor/i);
  });

  test('accepts when requester offer is within 5% of our previous offer', () => {
    const result = negotiate({
      ...baseInput,
      round: 1,
      requester_last_offer: 96, // >= 100 * 0.95
      requester_context: { requester_id: 'req-1' },
    });

    expect(result.status).toBe('accept');
    expect(result.recommended_price).toBe(96);
  });

  test('walks away when requester stays below floor_price through round 4', () => {
    const result = negotiate({
      ...baseInput,
      round: 4,
      requester_last_offer: 10, // far below floor_price of 50, every round
      requester_context: { requester_id: 'req-1' },
    });

    expect(result.status).toBe('walk_away');
    expect(result.recommended_price).toBe(baseInput.floor_price);
    expect(result.reasoning).toMatch(/floor|walk/i);
  });

  test('throws if requester_last_offer is missing on a round beyond 0', () => {
    expect(() => negotiate({ ...baseInput, round: 1 })).toThrow(/requester_last_offer/);
  });
});
