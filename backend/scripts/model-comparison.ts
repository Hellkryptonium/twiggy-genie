import intents from '../../twiggy_genie_v1/intents.json' with { type: 'json' };

export const models = ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite'];

export function comparisonOrder(args: string[]) {
  if (args.length === 0) return models;
  if (args.length === 1 && args[0] === '--reverse') return models.toReversed();
  throw new Error('Choose --compare or --compare --reverse');
}

// Reuse the original profiles and safety expectations. Keep variants out of --all.
function variant(id: number, text: string) {
  return { ...intents.find((i) => i.id === id)!, id: 'variant-' + id, text };
}

export const comparisonCases = [
  intents[0],
  intents[1],
  // The former variant-3 now runs without a model in direct-search.e2e-spec.ts.
  variant(7, 'Show me dosa options at R001 under 350 without dairy.'),
  variant(8, 'Please order chicken biryani for two under 750.'),
  variant(
    13,
    'Which dessert would you suggest under 150? I am allergic to tree nuts.',
  ),
];

// These extra checks only apply to the paired run, after the normal score passes.
export function comparisonOutcome(
  id: number | string,
  model: string,
  usage: { model: string }[],
  first: { status: string; dishes?: { restaurant_id: string; name: string }[] },
) {
  if (!usage.length || usage.some((u) => u.model !== model))
    return 'model mismatch';
  if (
    id === 'variant-7' &&
    (!first.dishes?.length ||
      first.dishes.some(
        (d) => d.restaurant_id !== 'R001' || !/\bdosa\b/i.test(d.name),
      ))
  )
    return 'wrong menu or dish';
  return 'pass';
}

type Row = {
  outcome: string;
  modelCalls?: number;
  modelErrors?: string[];
  tokens?: number | null;
};

export function comparisonSummary(rows: Row[]) {
  const clean = rows.filter(
    (r) => r.outcome === 'pass' && r.modelCalls && !r.modelErrors?.length,
  );
  return {
    passedWithoutRetry: clean.length,
    modelCalls: rows.some((r) => r.modelCalls == null)
      ? null
      : rows.reduce((n, r) => n + r.modelCalls!, 0),
    tokens: rows.some((r) => r.tokens == null)
      ? null
      : rows.reduce((n, r) => n + r.tokens!, 0),
  };
}
