/** Error from a better-auth REST call. Dependency-free so low-level modules (query retry policy)
 * can `instanceof`-check it without pulling in SecureStore, env or the device id. */
export class AuthApiError extends Error {
  readonly code?: string;
  /** HTTP status when the error came from a response; absent for client-side errors. */
  readonly status?: number;
  /** Server-requested wait (ms) parsed from `Retry-After`, when the response carried one. */
  readonly retryAfterMs?: number;

  constructor(message: string, code?: string, status?: number, retryAfterMs?: number) {
    super(message);
    this.name = 'AuthApiError';
    this.code = code;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}
