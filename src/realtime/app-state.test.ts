import { QueryClient } from '@tanstack/react-query';

import { createThrottledCatchUp, resyncWorkspaceQueries } from './app-state';

describe('createThrottledCatchUp', () => {
  it('runs at most once per interval', () => {
    const run = jest.fn();
    let now = 1_000;
    const catchUp = createThrottledCatchUp(run, 30_000, () => now);

    catchUp();
    now += 29_999;
    catchUp();
    expect(run).toHaveBeenCalledTimes(1);

    now += 1;
    catchUp();
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe('resyncWorkspaceQueries', () => {
  it('touches only live-updated queries of the given workspace', async () => {
    const queryClient = new QueryClient();
    const keys = {
      list: ['ws', 'w1', 'conversations', 'list', {}],
      messages: ['ws', 'w1', 'messages', 'list', 'c1'],
      detail: ['ws', 'w1', 'conversations', 'detail', 'c1'],
      tags: ['ws', 'w1', 'tags', 'list'],
      otherWorkspace: ['ws', 'w2', 'conversations', 'list', {}],
    };
    for (const key of Object.values(keys)) queryClient.setQueryData(key, 'cached');

    resyncWorkspaceQueries(queryClient, 'w1');

    expect(queryClient.getQueryState(keys.detail)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(keys.tags)?.isInvalidated).toBe(false);
    expect(queryClient.getQueryState(keys.otherWorkspace)?.isInvalidated).toBe(false);
    expect(queryClient.getQueryData(keys.otherWorkspace)).toBe('cached');
    expect(queryClient.getQueryData(keys.tags)).toBe('cached');
    queryClient.clear();
  });
});
