import { AuthApiError } from '@/api/auth-error';
import { ApiError } from '@/api/errors';

import {
  BASE_RETRY_DELAY_MS,
  MAX_QUERY_ATTEMPTS,
  MAX_RETRY_DELAY_MS,
  retryDelay,
  shouldRetry,
} from './query-retry';

const apiError = (status: number, message = 'boom') => new ApiError({ status, message });

function authError(status?: number, retryAfterMs?: number) {
  return new AuthApiError('auth', undefined, status, retryAfterMs);
}

describe('shouldRetry', () => {
  it('caps total attempts', () => {
    const error = apiError(500);
    expect(MAX_QUERY_ATTEMPTS).toBe(3);
    expect(shouldRetry(0, error)).toBe(true);
    expect(shouldRetry(1, error)).toBe(true);
    expect(shouldRetry(2, error)).toBe(false);
  });

  it.each([408, 429])('retries a %i', (status) => {
    expect(shouldRetry(0, apiError(status))).toBe(true);
  });

  it.each([400, 401, 403, 404, 422])('does not retry a %i', (status) => {
    expect(shouldRetry(0, apiError(status))).toBe(false);
  });

  it('retries non-API errors such as a network failure', () => {
    expect(shouldRetry(0, new TypeError('Network request failed'))).toBe(true);
    expect(shouldRetry(2, new TypeError('Network request failed'))).toBe(false);
  });

  it('classifies AuthApiError by status', () => {
    expect(shouldRetry(0, authError(503))).toBe(true);
    expect(shouldRetry(0, authError(429))).toBe(true);
    expect(shouldRetry(0, authError(401))).toBe(false);
  });

  it('never retries a status-less AuthApiError ("Not signed in")', () => {
    expect(shouldRetry(0, authError())).toBe(false);
  });
});

describe('retryDelay', () => {
  afterEach(() => jest.restoreAllMocks());

  it('uses retryAfterMs from an AuthApiError 429', () => {
    expect(retryDelay(1, authError(429, 12_000))).toBe(12_000);
  });

  it('waits the server-requested delay on a 429', () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    expect(retryDelay(1, apiError(429, 'Too many requests. Retry after 8s.'))).toBe(8000);
  });

  it('falls back to backoff when a 429 carries no delay', () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    expect(retryDelay(1, apiError(429, 'Too many requests'))).toBe(BASE_RETRY_DELAY_MS / 2);
  });

  it('grows exponentially and stays within the cap', () => {
    jest.spyOn(Math, 'random').mockReturnValue(0.999999);
    const first = retryDelay(1, apiError(500));
    const second = retryDelay(2, apiError(500));
    expect(first).toBeLessThanOrEqual(BASE_RETRY_DELAY_MS);
    expect(second).toBeGreaterThan(first);
    expect(retryDelay(20, apiError(500))).toBeLessThanOrEqual(MAX_RETRY_DELAY_MS);
  });
});
