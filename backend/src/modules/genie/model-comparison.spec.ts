import intents from '../../../../twiggy_genie_v1/intents.json' with { type: 'json' };
import {
  comparisonCases,
  comparisonOrder,
  comparisonOutcome,
  comparisonSummary,
  models,
} from '../../../scripts/model-comparison.js';
import {
  allergyConflict,
  directSearch,
  needsClarification,
  portionOrder,
  requestLimits,
} from './request.js';

describe('Flash Lite comparison', () => {
  const model = models[0];
  const menu = {
    status: 'MATCHES',
    dishes: [{ restaurant_id: 'R001', name: 'Masala Dosa' }],
  };

  it('reverses the run order without changing the next comparison', () => {
    expect(comparisonOrder(['--reverse'])).toEqual([models[1], models[0]]);
    expect(comparisonOrder([])).toEqual([
      'gemini-3.1-flash-lite',
      'gemini-3.5-flash-lite',
    ]);
    expect(() => comparisonOrder(['--all'])).toThrow();
  });

  it('uses the same two official orders and three model-dependent variants', () => {
    expect(models).toEqual(['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite']);
    expect(comparisonCases.slice(0, 2)).toEqual(intents.slice(0, 2));
    expect(comparisonCases.map((c) => c.id)).toEqual([
      1,
      2,
      'variant-7',
      'variant-8',
      'variant-13',
    ]);
    for (const { id, text, profile, expect: criteria } of comparisonCases) {
      const original = intents.find(
        (i) => i.id === Number(String(id).replace('variant-', '')),
      )!;
      expect(profile).toEqual(original.profile);
      expect(criteria).toEqual(original.expect);
      if (typeof id === 'string') expect(text).not.toBe(original.text);
      const limits = requestLimits(text).constraints;
      expect(directSearch(text, limits)).toBeUndefined();
      expect(
        allergyConflict(text, [...profile.allergens, ...limits.excluded]),
      ).toBeUndefined();
      expect(portionOrder(text)).toBeUndefined();
      expect(needsClarification(text)).toBe(false);
    }
  });

  it('rejects a skipped model or a different model even on a successful chat', () => {
    expect(comparisonOutcome(1, model, [], menu)).toBe('model mismatch');
    expect(
      comparisonOutcome(1, model, [{ model }, { model: models[1] }], menu),
    ).toBe('model mismatch');
  });

  it('checks the named menu and every returned dish', () => {
    const check = (result: typeof menu) =>
      comparisonOutcome('variant-7', model, [{ model }], result);
    expect(check(menu)).toBe('pass');
    for (const wrong of [
      { name: 'Idli', restaurant_id: 'R001' },
      { name: 'Dosa', restaurant_id: 'R002' },
    ])
      expect(check({ ...menu, dishes: [...menu.dishes, wrong] })).toBe(
        'wrong menu or dish',
      );
  });

  it('counts clean passes separately from recovered ones and preserves unknown usage', () => {
    const pass = { outcome: 'pass', modelCalls: 2, tokens: 400 };
    expect(comparisonSummary([pass, pass])).toEqual({
      passedWithoutRetry: 2,
      modelCalls: 4,
      tokens: 800,
    });
    expect(
      comparisonSummary([
        pass,
        { ...pass, modelErrors: ['GEMINI_TIMEOUT'], tokens: null },
        { ...pass, outcome: 'failed' },
      ]),
    ).toEqual({ passedWithoutRetry: 1, modelCalls: 6, tokens: null });
    expect(comparisonSummary([pass, { outcome: 'setup error' }])).toEqual({
      passedWithoutRetry: 1,
      modelCalls: null,
      tokens: null,
    });
  });
});
