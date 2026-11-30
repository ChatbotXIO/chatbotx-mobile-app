import { ApiError } from '@/api/errors';
import { parseRetryAfterMs } from '@/api/retry-after';
import { backoffDelay } from '@/lib/backoff';

/** Total tries per query (the first request plus two retries). Every retry site in the app has a
 * fixed cap; queries must never retry forever. */
export const MAX_QUERY_ATTEMPTS = 3;
export const BASE_RETRY_DELAY_MS = 1_000;
export const MAX_RETRY_DELAY_MS = 10_000;

/**
 * HTTP status carried by a failed query, if any. `AuthApiError` (thrown by the refresh flow from
 * inside the API client) is matched structurally to keep this module free of the auth-endpoints
 * import graph (SecureStore, env, device id).
 */
function statusOf(error: unknown): number | undefined | null {
  if (error instanceof ApiError) return error.body.status;
  if (error instanceof Error && error.name === 'AuthApiError') {
    return (error as Error & { status?: number }).status ?? null;
  }
  return undefined;
}

/** Skip retrying 4xx responses — they're the server telling us the request itself is wrong
 * (bad input, unauthorized, not found, blocked), and retrying identically can't change that
 * outcome. 408 (timeout) and 429 are the exceptions: the request is fine, so a later retry can
 * succeed (429 waits the server's `Retry-After`). A status-less `AuthApiError` ("Not signed in")
 * is a definitive local answer and is never retried. Everything else (network blips, 5xx) is
 * retried up to `MAX_QUERY_ATTEMPTS` total tries.
 *
 * Mutations deliberately keep TanStack's default `retry: 0`: writes aren't idempotent, and
 * message sends have their own user-driven resend. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  const status = statusOf(error);
  if (status === null) return false;
  if (status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429) {
    return false;
  }
  return failureCount < MAX_QUERY_ATTEMPTS - 1;
}

/** Waits the server-requested `Retry-After` on a 429; otherwise exponential backoff with jitter,
 * capped at `MAX_RETRY_DELAY_MS`. `failureCount` is 1 for the first retry. */
export function retryDelay(failureCount: number, error: unknown): number {
  if (error instanceof ApiError && error.body.status === 429) {
    const serverDelay = parseRetryAfterMs(null, error.message);
    if (serverDelay !== null) return serverDelay;
  }
  return backoffDelay(Math.max(0, failureCount - 1), {
    baseMs: BASE_RETRY_DELAY_MS,
    maxMs: MAX_RETRY_DELAY_MS,
  });
}
