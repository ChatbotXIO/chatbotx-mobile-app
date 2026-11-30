import { useCallback, useEffect, useState } from 'react';

import { AuthApiError, getCurrentUser, isTransientRefreshError } from '@/api/auth-endpoints';
import { clearAuthToken, getAuthTokens } from '@/api/auth-token';
import { backoffDelay } from '@/lib/backoff';
import { useAuthStore } from '@/stores/use-auth-store';
import { waitForWorkspaceHydration } from '@/stores/use-workspace-store';

export const BOOTSTRAP_MAX_ATTEMPTS = 3;
const BOOTSTRAP_BACKOFF = { baseMs: 500, maxMs: 4_000 } as const;

/** True when a failed `/v1/me` says nothing about the credentials (offline, 5xx, rate limit). */
function isTransientBootstrapError(error: unknown): boolean {
  if (error instanceof AuthApiError && error.status === undefined) return false;
  if (error instanceof AuthApiError && error.status === 401) return false;
  return isTransientRefreshError(error);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface AuthBootstrap {
  ready: boolean;
  /** Credentials are kept but the server could not be reached after bounded retries. */
  unreachable: boolean;
  retry: () => void;
}

/**
 * Bootstrap gate: resolves the auth store's `pending` status to `signed-in` or
 * `signed-out` by checking stored mobile credentials and validating them with
 * `GET /v1/me`, then hides the splash screen. Transient failures are retried with bounded
 * backoff and then surface as `unreachable` (tokens kept) rather than signing the user out; only
 * an explicit rejection clears the credentials. It also waits for the persisted workspace-store
 * snapshot so a cold start never reads `currentWorkspaceId === null` before the real value loads.
 */
export function useAuthBootstrap(): AuthBootstrap {
  const [ready, setReady] = useState(false);
  const [unreachable, setUnreachable] = useState(false);
  const [attemptId, setAttemptId] = useState(0);
  const setSignedIn = useAuthStore((state) => state.setSignedIn);
  const setSignedOut = useAuthStore((state) => state.setSignedOut);

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      await waitForWorkspaceHydration();

      const tokens = await getAuthTokens();
      if (!tokens) {
        if (!cancelled) setSignedOut();
        return;
      }

      for (let attempt = 0; attempt < BOOTSTRAP_MAX_ATTEMPTS; attempt += 1) {
        try {
          const user = await getCurrentUser();
          if (!cancelled) setSignedIn(user);
          return;
        } catch (error) {
          if (cancelled) return;
          if (!isTransientBootstrapError(error)) {
            await clearAuthToken();
            if (!cancelled) setSignedOut();
            return;
          }
          if (attempt < BOOTSTRAP_MAX_ATTEMPTS - 1) {
            await sleep(backoffDelay(attempt, BOOTSTRAP_BACKOFF));
            if (cancelled) return;
          }
        }
      }
      if (!cancelled) setUnreachable(true);
    }

    bootstrap().finally(() => {
      if (!cancelled) setReady(true);
    });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- store setters are stable; reruns only on retry.
  }, [attemptId]);

  const retry = useCallback(() => {
    setUnreachable(false);
    setReady(false);
    setAttemptId((id) => id + 1);
  }, []);

  return { ready, unreachable, retry };
}
