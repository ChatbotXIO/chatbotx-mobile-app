import { useCallback, useEffect, useState } from 'react';

import { getCurrentUser, isTransientRefreshError } from '@/api/auth-endpoints';
import { clearAuthToken, getAuthTokens } from '@/api/auth-token';
import { backoffDelay } from '@/lib/backoff';
import { useAuthStore } from '@/stores/use-auth-store';
import { hasServer, waitForTenantHydration } from '@/stores/use-tenant-store';
import { waitForWorkspaceHydration } from '@/stores/use-workspace-store';

export const BOOTSTRAP_MAX_ATTEMPTS = 3;
const BOOTSTRAP_BACKOFF = { baseMs: 500, maxMs: 4_000 } as const;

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
 * an explicit rejection clears the credentials. It also waits for the persisted workspace
 * and whitelabel, so a cold start never reads either as null before the real value loads.
 */
export function useAuthBootstrap(): AuthBootstrap {
  const [ready, setReady] = useState(false);
  const [unreachable, setUnreachable] = useState(false);
  const [attemptId, setAttemptId] = useState(0);
  const setSignedIn = useAuthStore((state) => state.setSignedIn);
  const setSignedOut = useAuthStore((state) => state.setSignedOut);

  useEffect(() => {
    let cancelled = false;
    // The user can sign out of an unreachable server, and then sign in elsewhere, while this still
    // waits for it. Once the status is settled, the token and the status belong to that session.
    const isStale = () => cancelled || useAuthStore.getState().status !== 'pending';

    async function bootstrap() {
      await Promise.all([waitForWorkspaceHydration(), waitForTenantHydration()]);

      const tokens = await getAuthTokens();
      if (isStale()) return;
      // A token without its whitelabel (shared app) has no server to go to: signed out.
      if (!tokens || !hasServer()) {
        if (tokens) await clearAuthToken().catch(() => {});
        if (!isStale()) setSignedOut();
        return;
      }

      for (let attempt = 0; attempt < BOOTSTRAP_MAX_ATTEMPTS; attempt += 1) {
        try {
          const user = await getCurrentUser();
          if (!isStale()) setSignedIn(user);
          return;
        } catch (error) {
          if (isStale()) return;
          if (!isTransientRefreshError(error)) {
            // A failing token wipe must neither leave the status `pending` nor surface as
            // `unreachable`; sign out regardless.
            await clearAuthToken().catch(() => {});
            if (!isStale()) setSignedOut();
            return;
          }
          if (attempt < BOOTSTRAP_MAX_ATTEMPTS - 1) {
            await sleep(backoffDelay(attempt, BOOTSTRAP_BACKOFF));
            if (isStale()) return;
          }
        }
      }
      if (!isStale()) setUnreachable(true);
    }

    bootstrap()
      .catch(() => {
        if (!isStale()) setUnreachable(true);
      })
      .finally(() => {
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
