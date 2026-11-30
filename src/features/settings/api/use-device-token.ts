import { useMutation } from '@tanstack/react-query';
import * as Notifications from 'expo-notifications';
import { useEffect } from 'react';

import {
  getCachedDeviceToken,
  registerDeviceToken,
  unregisterCachedDeviceToken,
  unregisterDeviceToken,
} from '@/api/device-tokens';
import { getPushTokenAsync, PushConfigError, toExpoPushTokenAsync } from '@/lib/notifications';

/** The OS withheld push permission (user choice or unsupported device) — not a retryable failure. */
export class PushPermissionError extends Error {
  readonly status: 'denied' | 'unsupported';

  constructor(status: 'denied' | 'unsupported') {
    super(`Push permission ${status}`);
    this.name = 'PushPermissionError';
    this.status = status;
  }
}

/** Best-effort sync failures stay quiet in production, but in dev a config mistake is rethrown
 * and anything else is logged so it isn't invisible. */
function reportSyncFailure(context: string, error: unknown): void {
  if (!__DEV__) return;
  if (error instanceof PushConfigError) throw error;
  console.warn(`[push-token] ${context} failed`, error);
}

export function useRegisterDeviceToken() {
  return useMutation({
    mutationFn: async () => {
      const result = await getPushTokenAsync();
      if (result.status !== 'granted') {
        throw new PushPermissionError(result.status);
      }
      await registerDeviceToken(result.token);
      return result.token;
    },
  });
}

export function useUnregisterDeviceToken() {
  return useMutation({
    mutationFn: () => unregisterCachedDeviceToken({ bestEffort: false }),
  });
}

/**
 * Keeps the backend row in sync with this install's Expo push token while push is enabled:
 * on entry (the backend row is per-account, so after signing in as someone else nothing else
 * registers this install) and whenever the OS rotates the token. The stale token is unregistered
 * first so the backend never holds two tokens for one install.
 *
 * The rotation listener must NOT call `getPushTokenAsync`/`getDevicePushTokenAsync`: on iOS that
 * re-registers with APNs, which re-emits the token event even when unchanged — an infinite loop
 * of PUTs. It converts the event payload instead and only PUTs when the token really changed.
 *
 * `workspaceId` stays in the effect dependencies on purpose so a workspace switch re-syncs.
 */
export function usePushTokenRotation(workspaceId: string, enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return undefined;

    let cancelled = false;
    let lastSyncedToken: string | null = null;

    async function registerIfChanged(token: string, { force }: { force: boolean }) {
      const cached = await getCachedDeviceToken();
      if (cancelled) return;
      if (!force && (token === lastSyncedToken || token === cached)) return;

      lastSyncedToken = token;
      if (cached && cached !== token) {
        await unregisterDeviceToken(cached).catch(() => {});
        if (cancelled) return;
      }
      try {
        await registerDeviceToken(token);
      } catch (error) {
        // The claim above is the concurrency guard; release it so a later identical rotation
        // event can retry the failed PUT.
        if (lastSyncedToken === token) lastSyncedToken = null;
        throw error;
      }
    }

    async function entrySync() {
      try {
        // Never prompt from a background sync.
        const result = await getPushTokenAsync({ requestPermission: false });
        if (cancelled || result.status !== 'granted') return;
        await registerIfChanged(result.token, { force: true });
      } catch (error) {
        // Best-effort; the Settings toggle remains the manual path.
        reportSyncFailure('entry sync', error);
      }
    }

    const entry = entrySync();

    const subscription = Notifications.addPushTokenListener((devicePushToken) => {
      void (async () => {
        try {
          // Events emitted while the entry sync runs are its own echo; let it settle first.
          await entry;
          if (cancelled) return;
          const permissions = await Notifications.getPermissionsAsync();
          if (cancelled || permissions.status !== 'granted') return;
          const token = await toExpoPushTokenAsync(devicePushToken);
          if (cancelled) return;
          await registerIfChanged(token, { force: false });
        } catch (error) {
          // Best-effort; the Settings toggle remains the manual path.
          reportSyncFailure('rotation sync', error);
        }
      })();
    });

    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [enabled, workspaceId]);
}
