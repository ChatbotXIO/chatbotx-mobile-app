import { QueryClient } from '@tanstack/react-query';

import { createThrottledCatchUp, refreshLiveWorkspaceQueries } from './app-state';

describe('createThrottledCatchUp', () => {
  it('throttles run() to once per interval', () => {
    const run = jest.fn();
    let now = 1_000;
    const catchUp = createThrottledCatchUp(run, 30_000, () => now);

    catchUp.run();
    now += 29_999;
    catchUp.run();
    expect(run).toHaveBeenCalledTimes(1);

    now += 1;
    catchUp.run();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('runs runNow() inside the window and restarts the window', () => {
    const run = jest.fn();
    let now = 1_000;
    const catchUp = createThrottledCatchUp(run, 30_000, () => now);

    catchUp.run();
    now += 10_000;
    catchUp.runNow();
    expect(run).toHaveBeenCalledTimes(2);

    now += 29_999;
    catchUp.run();
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe('refreshLiveWorkspaceQueries', () => {
  const infinite = (pages: string[][]) => ({
    pages,
    pageParams: pages.map((_, index) => index),
  });

  it('touches only live-updated queries of the given workspace', () => {
    const queryClient = new QueryClient();
    const keys = {
      detail: ['ws', 'w1', 'conversations', 'detail', 'c1'],
      tags: ['ws', 'w1', 'tags', 'list'],
      otherWorkspace: ['ws', 'w2', 'conversations', 'list', {}],
    };
    for (const key of Object.values(keys)) queryClient.setQueryData(key, 'cached');

    refreshLiveWorkspaceQueries(queryClient, 'w1');

    expect(queryClient.getQueryState(keys.detail)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(keys.tags)?.isInvalidated).toBe(false);
    expect(queryClient.getQueryState(keys.otherWorkspace)?.isInvalidated).toBe(false);
    expect(queryClient.getQueryData(keys.otherWorkspace)).toBe('cached');
    queryClient.clear();
  });

  it('trims infinite caches to page 1, keeping local rows there', () => {
    const queryClient = new QueryClient();
    const messagesKey = ['ws', 'w1', 'messages', 'list', 'c1'];
    const listKey = ['ws', 'w1', 'conversations', 'list', {}];
    queryClient.setQueryData(messagesKey, infinite([['failed-local', 'm1'], ['m2'], ['m3']]));
    queryClient.setQueryData(listKey, infinite([['a'], ['b']]));

    refreshLiveWorkspaceQueries(queryClient, 'w1');

    expect(queryClient.getQueryData(messagesKey)).toEqual(infinite([['failed-local', 'm1']]));
    expect(queryClient.getQueryData(listKey)).toEqual(infinite([['a']]));
    expect(queryClient.getQueryState(messagesKey)?.isInvalidated).toBe(true);
    queryClient.clear();
  });
});
