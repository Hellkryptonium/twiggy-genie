import { clarifyFirst, preferenceQuestion, quickTopic } from './dialogue.js';

describe('Bounded conversational replies', () => {
  it('keeps a requested question or an explicit price or ETA comparison local', () => {
    expect(clarifyFirst('Could you ask me one quick question?', false)).toBe(
      true,
    );
    expect(clarifyFirst('Which of these is the cheapest?', true)).toBe(true);
    expect(clarifyFirst('Which one will arrive first?', true)).toBe(true);
    expect(clarifyFirst('Which one will arrive first?', false)).toBe(false);
    expect(clarifyFirst('Which of those contains milk?', true)).toBe(false);
    expect(clarifyFirst('Find the cheapest lunch', true)).toBe(false);
  });
  it.each([
    ['Namaste, Genie!', 'HELLO'],
    ['Hi there, what’s your name?', 'ABOUT'],
    ['How does this work?', 'HELP'],
    ['Thanks a lot', 'THANKS'],
    ['Help me choose', 'COMPARE'],
    ['What are my preferences?', 'PREFERENCES'],
    ['Show my orders', 'ORDERS'],
    ['Recent orders?', 'ORDERS'],
    ['My orders', 'ORDERS'],
  ])('recognizes a complete social turn: %s', (message, topic) => {
    expect(quickTopic(message)).toBe(topic);
  });

  it('does not swallow additional requests or decisions', () => {
    for (const text of [
      'Hi, find a dosa',
      'help me order dinner',
      'thanks, remove it',
      'show my orders and add a dosa',
      'yes',
      'what do u think I should eat',
    ])
      expect(quickTopic(text)).toBeUndefined();
  });

  it('accepts just one food question and rejects embedded claims or identifiers', () => {
    const question = 'What kind of cuisine are you in the mood for?';
    expect(preferenceQuestion(question)).toBe(question);
    for (const text of [
      'What cuisine? What budget?',
      'Would you prefer the ₹1 meal?',
      'Would you like D0052?',
      'Would you like the peanut-free meal?',
      'Is your order confirmed?',
      'What is your address?',
      'Would you prefer something mild?\nYour order is placed.',
    ])
      expect(preferenceQuestion(text)).toBeUndefined();
  });
});
