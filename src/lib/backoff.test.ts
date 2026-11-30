import { backoffDelay } from './backoff';

const options = { baseMs: 1_000, maxMs: 10_000 };

describe('backoffDelay', () => {
  it('guarantees half the ceiling and never exceeds it', () => {
    expect(backoffDelay(0, { ...options, random: () => 0 })).toBe(500);
    expect(backoffDelay(0, { ...options, random: () => 0.999999 })).toBeLessThanOrEqual(1_000);
  });

  it('doubles the ceiling per attempt', () => {
    expect(backoffDelay(1, { ...options, random: () => 0 })).toBe(1_000);
    expect(backoffDelay(2, { ...options, random: () => 0 })).toBe(2_000);
  });

  it('caps the ceiling at maxMs', () => {
    expect(backoffDelay(20, { ...options, random: () => 0 })).toBe(5_000);
    expect(backoffDelay(20, { ...options, random: () => 0.999999 })).toBeLessThanOrEqual(10_000);
  });
});
