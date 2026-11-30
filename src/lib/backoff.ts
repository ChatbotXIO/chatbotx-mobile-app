export interface BackoffOptions {
  baseMs: number;
  maxMs: number;
  /** Injectable for tests; defaults to `Math.random`. */
  random?: () => number;
}

/**
 * Exponential backoff with "equal jitter": half the ceiling is guaranteed, the other half is
 * random. Full jitter can pick ~0ms, which burns rate-limit budget on an immediate retry.
 * `attempt` is zero-based (0 = delay before the first retry).
 */
export function backoffDelay(
  attempt: number,
  { baseMs, maxMs, random = Math.random }: BackoffOptions,
): number {
  const ceiling = Math.min(maxMs, baseMs * 2 ** attempt);
  return Math.floor(ceiling / 2 + (random() * ceiling) / 2);
}
