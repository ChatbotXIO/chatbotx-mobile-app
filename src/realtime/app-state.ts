import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { queryKeys } from '@/api/query-keys';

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

/** Minimum gap between cursor-less catch-up refetches. An open → close → reconnect cycle (or a
 * foreground overlapping a cursor-less open) would otherwise refetch everything on every hop. */
const CATCH_UP_MIN_INTERVAL_MS = 30_000;

function isInfinitePages(data: unknown): data is InfiniteData<unknown, unknown> {
  return (
    typeof data === 'object' &&
    data !== null &&
    Array.isArray((data as InfiniteData<unknown, unknown>).pages) &&
    Array.isArray((data as InfiniteData<unknown, unknown>).pageParams)
  );
}

/** Keeps only the first page of an infinite cache so the following refetch loads one page. */
function trimToFirstPage(data: unknown): unknown {
  if (!isInfinitePages(data) || data.pages.length <= 1) return data;
  return { ...data, pages: data.pages.slice(0, 1), pageParams: data.pageParams.slice(0, 1) };
}

/**
 * Refreshes what realtime events keep live — the conversations list, message lists and
 * conversation details — without touching static catalogs (tags, flows, members, …).
 *
 * The infinite caches are trimmed to page 1 and then invalidated, so only page 1 refetches and
 * the optimistic/failed rows already on it survive (`keepLocalRows` reads the previous cache,
 * which a reset would have emptied).
 */
export function refreshLiveWorkspaceQueries(queryClient: QueryClient, workspaceId: string): void {
  const listKey = queryKeys.ws.conversations.lists(workspaceId);
  const messagesKey = queryKeys.ws.messages.all(workspaceId);

  for (const queryKey of [listKey, messagesKey]) {
    queryClient.setQueriesData({ queryKey }, trimToFirstPage);
    void queryClient.invalidateQueries({ queryKey });
  }
  void queryClient.invalidateQueries({ queryKey: queryKeys.ws.conversations.details(workspaceId) });
}

/**
 * Wraps the cursor-less catch-up. `run` (a cursor-less open) executes at most once per
 * `minIntervalMs`; `runNow` (a resync close, where the server cannot replay a gap that opened
 * after the last catch-up) always executes and restarts the window.
 */
export function createThrottledCatchUp(
  run: () => void,
  minIntervalMs: number = CATCH_UP_MIN_INTERVAL_MS,
  now: () => number = Date.now,
): { run: () => void; runNow: () => void } {
  let lastRunAt: number | null = null;
  const runNow = () => {
    lastRunAt = now();
    run();
  };
  return {
    runNow,
    run: () => {
      if (lastRunAt !== null && now() - lastRunAt < minIntervalMs) return;
      runNow();
    },
  };
}
