import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';

import { apiClient } from '@/api/client';
import { useFlows } from './use-flows';

jest.mock('@/api/client', () => ({
  apiClient: { GET: jest.fn() },
}));

function createWrapper(queryClient: QueryClient) {
  return function QueryWrapper({ children }: PropsWithChildren) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

describe('useFlows', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('asks the server for active inbox-enabled flows on every page', async () => {
    (apiClient.GET as jest.Mock).mockResolvedValue({
      data: { data: [], pageCount: 1 },
      error: undefined,
    } as never);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { gcTime: Infinity, retry: false } },
    });

    const { result, unmount } = await renderHook(() => useFlows('workspace-1'), {
      wrapper: createWrapper(queryClient),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(apiClient.GET).toHaveBeenCalledWith('/v1/flows', {
      params: { query: { active: true, enableInInbox: true, page: 1, perPage: 50 } },
    });
    await unmount();
    queryClient.clear();
    queryClient.unmount();
  });

  it('scopes the query to template-first flows of one WhatsApp number', async () => {
    (apiClient.GET as jest.Mock).mockResolvedValue({
      data: { data: [], pageCount: 1 },
      error: undefined,
    } as never);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { gcTime: Infinity, retry: false } },
    });

    const { result, unmount } = await renderHook(
      () =>
        useFlows('workspace-1', {
          startType: 'sendWaTemplateMessage',
          integrationWhatsappId: 'integ-1',
        }),
      { wrapper: createWrapper(queryClient) },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(apiClient.GET).toHaveBeenCalledWith('/v1/flows', {
      params: {
        query: {
          active: true,
          enableInInbox: true,
          startType: 'sendWaTemplateMessage',
          integrationWhatsappId: 'integ-1',
          page: 1,
          perPage: 50,
        },
      },
    });
    await unmount();
    queryClient.clear();
    queryClient.unmount();
  });

  it('does not fetch while the scope is unresolved', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { gcTime: Infinity, retry: false } },
    });

    const { unmount } = await renderHook(() => useFlows('workspace-1', null), {
      wrapper: createWrapper(queryClient),
    });

    expect(apiClient.GET).not.toHaveBeenCalled();
    await unmount();
    queryClient.clear();
    queryClient.unmount();
  });
});
