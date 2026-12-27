import { allergenName, normalizeAllergen } from '../identity/profile.js';
import type { ParsedFilters } from './request.js';

export type Hinglish =
  | { kind: 'decline' }
  | { kind: 'clarify'; reply: string; filters?: ParsedFilters }
  | { kind: 'follow'; command: string }
  | { kind: 'exclude' | 'search'; subject: string; filters: ParsedFilters };

const portions: Record<string, number> = {
  ek: 1,
  do: 2,
  teen: 3,
  chaar: 4,
  char: 4,
  paanch: 5,
  panch: 5,
};
const aliases: Record<string, string> = {
  moongfali: 'peanut',
  mungfali: 'peanut',
  moongphali: 'peanut',
  mungphali: 'peanut',
  doodh: 'dairy',
  dudh: 'dairy',
  anda: 'egg',
  ande: 'egg',
};
const ingredient = '(?:tree nuts?|[a-z_]+)';
const list = `(${ingredient}(?: (?:aur|and|or) ${ingredient})*)`;
const without = new RegExp(
  `\\b(?:without|no|avoid|allergic to) ${list}\\b`,
  'g',
);
const bina = new RegExp(`\\bbina ${list} ke\\b`, 'g');
const negative = new RegExp(
  `\\b${list} (?:nahin?|nhi|mat (?:daalna|dalna|daalo|dalo)|(?:se )?allergy(?: hai)?)\\b(?: chahiye)?`,
  'g',
);

function tagFor(word: string) {
  return allergenName.safeParse(
    normalizeAllergen(Object.hasOwn(aliases, word) ? aliases[word] : word),
  );
}

// Match whole actions. “Do” can mean two, part of a verb, or an English word.
// Nothing produced here is passed to checkout as an approval.
export function hinglish(message: string): Hinglish | undefined {
  const text = message
    .toLowerCase()
    .replace(/(?<=\d),(?=\d)/g, '')
    .replace(
      /\b(tree nuts?|[a-z_]+),\s*(?=(tree nuts?|[a-z_]+)\b)/g,
      (phrase, left: string, right: string) =>
        tagFor(left).success && tagFor(right).success ? left + ' aur ' : phrase,
    )
    .replace(/[,.!?]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^please | please$/g, '');
  if (
    /^(?:(?:nahin?|nhi|na) )?(?:rehne do|rahne do|rehne de|mat karo)$|^(?:nahin?|nhi|na)(?: chahiye)?$/.test(
      text,
    )
  )
    return { kind: 'decline' };
  if (/^(?:haan?|han|ji haan|haan ji)(?: kar do)?$/.test(text))
    return {
      kind: 'clarify',
      reply:
        'Order place nahi hua. Pehle Review order chuniye, phir approve karne ke liye “yes” likhiye ya button dabaiye.',
    };
  const change =
    /^(?:(?:haan?|han|yes) (?:lekin |par |but )?)?(?:(?:phir|fir|toh|bas) )?(?:(?:isko|isse|quantity) )?(ek|do|teen|chaar|char|paanch|panch|\d{1,2}) (?:hi )?(?:kar do|kardo|karo)$/.exec(
      text,
    );
  if (change)
    return {
      kind: 'follow',
      command: 'make it ' + (portions[change[1]] ?? change[1]),
    };
  const choice =
    /^(pehla|pahla|pehli|dusra|doosra|dusri|doosri|teesra|tisra) (?:wala|waala|wali)(?: (?:add karo|add kar do|le lo))?$/.exec(
      text,
    );
  if (choice) {
    const position = choice[1].startsWith('p')
      ? 'first'
      : choice[1].startsWith('d')
        ? 'second'
        : 'third';
    return {
      kind: 'follow',
      command: (text.includes(' add ') ? 'add ' : '') + position + ' one',
    };
  }
  if (/^(?:do|kar do|kardo)$/.test(text))
    return {
      kind: 'clarify',
      reply: 'Kaunsi dish aur kitni quantity chahiye?',
    };
  if (
    !/\b(?:dikhao|dikhana|kuch|khana|khane|chahiye|nahin?|nhi|bina|mat|teekha|tikha|andar|tak|se kam|se allergy|karo|kar do|moongphali|moongfali|mungphali|mungfali|anda|ande|doodh|dudh|bhook|yaar|mujhe|mann|halka|chatpata)\b/.test(
      text,
    )
  )
    return;

  let max: number | undefined;
  const priceQuestion = /\b(?:m[ea]h[ae]ng[ai]|expensive) (?:nahin?|nhi)\b/;
  const excluded: string[] = [];
  let subject = text
    .replace(
      /₹?\s*(\d{1,7})\s*(?:rupees? |rupaye? )?(ke andar|tak|se kam)\b(?: (?:mein|me))?/g,
      (_, amount: string, bound: string) => {
        max = Math.min(
          max ?? Infinity,
          Number(amount) - Number(bound === 'se kam'),
        );
        return ' ';
      },
    )
    .replace(/\b(?:teekha|tikha)\b/g, 'spicy');
  // Only remove an exclusion once it maps to a supported catalogue tag.
  const exclude = (phrase: string, ingredients: string) => {
    for (const word of ingredients.split(/ (?:aur|and|or) /)) {
      const tag = tagFor(word);
      if (!tag.success) return phrase;
      excluded.push(tag.data);
    }
    return ' ';
  };
  subject = subject
    .replace(priceQuestion, ' ')
    .replace(bina, exclude)
    .replace(negative, exclude)
    .replace(without, exclude);
  if (
    /\b(?:bina|nahin?|nhi|mat|without|avoid|no|allergy|allergic)\b/.test(
      subject,
    )
  )
    return {
      kind: 'clarify',
      reply: 'Main ye request verify nahi kar paaya. Kya avoid karna hai?',
      filters: { max, excluded },
    };
  if (priceQuestion.test(text) && !/\d/.test(text))
    return {
      kind: 'clarify',
      reply:
        'Kitne rupaye tak ka khana dikhaun? Aap apna budget bata sakte hain?',
      filters: { max, excluded },
    };
  const spicy = /\bspicy\b/.test(subject);
  const filters = { max, excluded, spicy };
  subject = subject
    .replace(/\b(?:dikhao|dikhana|mujhe|chahiye|kuch|spicy)\b/g, ' ')
    .replace(/\bkhana\b/g, 'meal')
    .trim()
    .replace(/\s+/g, ' ');
  if (!subject && excluded.length && !spicy)
    return { kind: 'exclude', subject, filters };
  if (!subject && spicy) subject = 'meal';
  if (/^(?:veg|vegetarian|jain)$/.test(subject)) subject += ' meal';
  return { kind: 'search', subject, filters };
}
