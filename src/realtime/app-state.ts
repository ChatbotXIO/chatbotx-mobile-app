import type { QueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

interface UseRealtimeAppStateOptions {
  onBackground: () => void;
  onForeground: () => void;
}

/**
 * Wraps AppState so the realtime provider can close its socket on background (saves battery/data)
 * and resume it on foreground; the reconnect's own catch-up owns any refetch.
 */
export function useRealtimeAppState({ onBackground, onForeground }: UseRealtimeAppStateOptions) {
  const previousState = useRef(AppState.currentState);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      // `inactive` (Control Center, app switcher peek, incoming call banner) keeps the socket;
      // only a real `background` stops it, otherwise every pull-down would drop the connection.
      if (nextState === 'background' && previousState.current !== 'background') {
        onBackground();
      } else if (nextState === 'active' && previousState.current === 'background') {
        onForeground();
      }

      previousState.current = nextState;
    });

    return () => subscription.remove();
  }, [onBackground, onForeground]);
}

/** Minimum gap between realtime catch-up refetches. An open → resync-close → reconnect cycle (or a
 * foreground overlapping a cursor-less open) would otherwise refetch everything on every hop. */
export const CATCH_UP_MIN_INTERVAL_MS = 30_000;

/**
 * Catch-up after a reconnect: refreshes only what realtime events keep live — the conversations
 * list, message lists and conversation details — instead of every workspace query. The lists are
 * reset (only the first page refetches) rather than invalidated, which would refetch every loaded
 * page of an infinite query. Static catalogs (tags, flows, members, …) keep their normal staleTime.
 */
export function resyncWorkspaceQueries(queryClient: QueryClient, workspaceId: string): void {
  void queryClient.resetQueries({ queryKey: ['ws', workspaceId, 'conversations', 'list'] });
  void queryClient.resetQueries({ queryKey: ['ws', workspaceId, 'messages'] });
  void queryClient.invalidateQueries({ queryKey: ['ws', workspaceId, 'conversations', 'detail'] });
}

/** Wraps `run` so it executes at most once per `minIntervalMs`; calls inside the window are
 * dropped (the earlier run already covered the gap). */
export function createThrottledCatchUp(
  run: () => void,
  minIntervalMs: number = CATCH_UP_MIN_INTERVAL_MS,
  now: () => number = Date.now,
): () => void {
  let lastRunAt: number | null = null;
  return () => {
    const current = now();
    if (lastRunAt !== null && current - lastRunAt < minIntervalMs) return;
    lastRunAt = current;
    run();
  };
}
