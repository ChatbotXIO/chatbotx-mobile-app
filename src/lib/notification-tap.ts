import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';

import { applyWorkspaceSwitch } from '@/features/workspaces/api/switch-workspace';
import { workspacesQueryOptions } from '@/features/workspaces/api/use-workspaces';
import { queryClient } from '@/lib/query-client';
import { useAuthStore } from '@/stores/use-auth-store';
import { getServer, isCurrentServer } from '@/stores/use-tenant-store';
import { useWorkspaceStore } from '@/stores/use-workspace-store';

/**
 * Data payload the backend attaches to a push notification (the worker sends
 * `{ workspaceId, conversationId, messageId }` alongside title/body). All optional because
 * this same handler also has to tolerate a malformed/older payload without throwing.
 */
interface NotificationTapData {
  workspaceId?: string;
  conversationId?: string;
  messageId?: string;
}

/**
 * Whether the server lists the workspace for this session. The payload is outside data and the
 * server does not block another whitelabel's workspaces elsewhere, so only a fresh list counts.
 * False also when the list cannot be loaded or the session changed meanwhile.
 */
async function isListedWorkspace(workspaceId: string): Promise<boolean> {
  const userId = useAuthStore.getState().user?.id;
  try {
    const server = getServer();
    // `fetchQuery` would join a request that is already running: one paused offline would hold the
    // tap back, and one left by an earlier session would answer for the wrong user.
    await queryClient.cancelQueries({ queryKey: workspacesQueryOptions.queryKey, exact: true });
    // `staleTime: 0` alone trusts a cache dated in the future (the device clock was moved back).
    void queryClient.invalidateQueries({
      queryKey: workspacesQueryOptions.queryKey,
      exact: true,
      refetchType: 'none',
    });
    const workspaces = await queryClient.fetchQuery({
      ...workspacesQueryOptions,
      staleTime: 0,
      networkMode: 'always',
    });

    const { status, user } = useAuthStore.getState();
    if (status !== 'signed-in' || user?.id !== userId || !isCurrentServer(server)) return false;
    return workspaces.some((workspace) => workspace.id === workspaceId);
  } catch (error) {
    if (__DEV__) console.warn('[notification-tap] could not check the workspace', error);
    return false;
  }
}

/** Handles a notification tap once the user is authenticated. If auth is still pending (tapped
 * from a cold start before sign-in resolves), stashes nothing here — `pending-deep-link.ts`
 * already covers the cold-start-URL case; this covers the warm/background-tap case where
 * `useAuthStore` is already resolved by the time the tap arrives.
 * `isLatest` turns false once a newer tap arrived or the handling was disposed. */
async function handleResponse(
  response: Notifications.NotificationResponse,
  isLatest: () => boolean,
): Promise<void> {
  if (useAuthStore.getState().status !== 'signed-in') return;
  const data = response.notification.request.content.data as NotificationTapData | null;
  if (!data?.conversationId) return;

  const { workspaceId } = data;
  const { currentWorkspaceId } = useWorkspaceStore.getState();
  if (workspaceId && workspaceId !== currentWorkspaceId) {
    const isListed = await isListedWorkspace(workspaceId);
    if (!isListed || !isLatest()) return;
    // A workspace picked while the list loaded is a newer choice than the tap, unless both agree.
    const latestWorkspaceId = useWorkspaceStore.getState().currentWorkspaceId;
    if (latestWorkspaceId !== currentWorkspaceId && latestWorkspaceId !== workspaceId) return;
    applyWorkspaceSwitch(queryClient, workspaceId);
  }

  router.push({
    pathname: '/(app)/conversations/[conversationId]',
    params: { conversationId: data.conversationId },
  });
}

/**
 * Wires notification-tap → in-app navigation for both cold start (app launched by tapping a
 * notification) and warm/background taps. Call once at root layout mount, after auth bootstrap
 * has had a chance to resolve for the cold-start case — `getLastNotificationResponseAsync`
 * result stays available until consumed, so a short delay here doesn't lose it.
 */
export function initNotificationTapHandling(): () => void {
  let cancelled = false;
  let tapCount = 0;

  function handleTap(response: Notifications.NotificationResponse): void {
    tapCount += 1;
    const tap = tapCount;
    void handleResponse(response, () => !cancelled && tap === tapCount);
  }

  Notifications.getLastNotificationResponseAsync()
    .then((response) => {
      if (!cancelled && response) handleTap(response);
    })
    .catch(() => {
      // Best-effort cold-start check — a failure here just means the cold-start tap (if any) is
      // missed; the warm/background listener below still covers every subsequent tap.
    });

  const subscription = Notifications.addNotificationResponseReceivedListener(handleTap);
  return () => {
    cancelled = true;
    subscription.remove();
  };
}
