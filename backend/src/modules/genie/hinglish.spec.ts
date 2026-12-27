import { hinglish } from './hinglish.js';
import { requestLimits } from './request.js';

describe('Roman-script Hinglish requests', () => {
  it.each([
    ['Pehla wala add karo', 'add first one'],
    ['Doosra waala', 'second one'],
    ['Haan, lekin do kar do', 'make it 2'],
    ['Isko teen kardo please', 'make it 3'],
    ['Quantity 4 kar do', 'make it 4'],
  ])('only maps a complete action in “%s”', (text, command) => {
    expect(hinglish(text)).toEqual({ kind: 'follow', command });
  });

  it('keeps declines separate from exclusions, uncertain instructions and English', () => {
    for (const text of ['Nahi', 'Nahin', 'nhi', 'Nahi, rehne do.', 'Rehne do'])
      expect(hinglish(text)?.kind, text).toBe('decline');
    for (const text of [
      'Haan',
      'do',
      'kar do',
      'Bina sesame ke',
      'Dosa mat add karo',
    ])
      expect(hinglish(text)?.kind, text).toBe('clarify');
    for (const text of [
      'yes',
      'no',
      'What do I usually order?',
      'Do you have idli?',
      'make it two',
    ])
      expect(hinglish(text), text).toBeUndefined();
    expect(hinglish('Peanuts nahi chahiye')?.kind).toBe('exclude');
    expect(hinglish('Moongfali nahi, zyada mehenga nahi.')).toMatchObject({
      kind: 'clarify',
      reply: expect.stringMatching(/budget/),
      filters: { excluded: ['peanut'] },
    });
  });

  it('keeps known restrictions while asking about an unsupported exclusion', () => {
    expect(
      hinglish('₹600 tak dosa dikhao, peanuts nahi, bina sesame ke'),
    ).toMatchObject({
      kind: 'clarify',
      filters: { max: 600, excluded: ['peanut'] },
    });
  });

  it('keeps the tighter cap when the same request uses both languages', () => {
    const message = 'Budget 1000, ₹300 se kam mein dosa dikhao';
    const result = hinglish(message);
    if (result?.kind !== 'search') throw new Error('Expected a search');
    expect(requestLimits(message, {}, result.filters).constraints.max).toBe(
      299,
    );
  });

  it.each([
    ['₹300 tak dosa dikhao, bina moongfali ke', 300, ['peanut']],
    ['300 se kam mein dosa dikhao, anda nahi', 299, ['egg']],
    ['₹1,000 ke andar dosa dikhao, doodh mat daalna', 1000, ['dairy']],
    ['Dosa dikhao, peanuts aur soy nahi chahiye', undefined, ['peanut', 'soy']],
    [
      'Dosa dikhao, moongfali, dairy aur soy nahi',
      undefined,
      ['peanut', 'dairy', 'soy'],
    ],
    ['Mujhe moongfali se allergy hai, dosa dikhao', undefined, ['peanut']],
    ['Bina tree nuts ke dosa dikhao', undefined, ['tree_nut']],
  ] as const)('extracts the limits for “%s”', (text, max, excluded) => {
    const result = hinglish(text);
    if (result?.kind !== 'search') throw new Error('Expected a search');
    expect(result.subject).toBe('dosa');
    expect(requestLimits(text, {}, result.filters).constraints).toMatchObject({
      max,
      excluded,
    });
  });
});
