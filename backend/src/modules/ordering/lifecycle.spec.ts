import { statusAt } from './lifecycle.js';

describe('Order simulator', () => {
  it.each([
    [0, 'PLACED'],
    [14999, 'PLACED'],
    [15000, 'ACCEPTED'],
    [44999, 'ACCEPTED'],
    [45000, 'PREPARING'],
    [90000, 'OUT_FOR_DELIVERY'],
    [120000, 'DELIVERED'],
    [86400000, 'DELIVERED'],
  ] as const)('reports %s ms as %s', (age, status) => {
    expect(statusAt(age, false)).toBe(status);
  });
  it('never resumes a cancelled order', () => {
    expect(statusAt(86400000, true)).toBe('CANCELLED');
  });
});
