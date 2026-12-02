import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';

import { apiClient } from '@/api/client';
import { useConversationsInfinite } from '@/features/conversations/api/use-conversations-infinite';
import { useConversationFilters } from '@/features/conversations/stores/use-conversation-filters';
import { usePermissions } from '@/features/permissions/use-permissions';

jest.mock('@/api/client', () => ({
  apiClient: {
    GET: jest.fn(),
  },
}));

jest.mock('@/features/permissions/use-permissions', () => ({
  usePermissions: jest.fn(),
}));

const mockedGet = apiClient.GET as jest.Mock;
const mockedUsePermissions = usePermissions as jest.Mock;

afterEach(() => {
  mockedGet.mockReset();
  mockedUsePermissions.mockReset();
  useConversationFilters.setState({ contactFilterByWorkspace: {} });
  useConversationFilters.getState().reset();
});

function wrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: PropsWithChildren) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

describe('useConversationsInfinite', () => {
  it('sends the active status filter under `tags`, not `status`, in the list request body', async () => {
    mockedUsePermissions.mockReturnValue({ onlyAssignedContacts: false, isLoading: false });
    mockedGet.mockResolvedValue({ data: { data: [], nextCursor: null }, error: undefined });
    useConversationFilters.getState().setStatus(['archived']);

    const queryClient = new QueryClient();
    const { result, unmount } = await renderHook(() => useConversationsInfinite('ws-1'), {
      wrapper: wrapper(queryClient),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(mockedGet).toHaveBeenCalledWith(
      '/v1/conversations',
      expect.objectContaining({
        params: {
          query: expect.objectContaining({ tags: ['archived'], view: 'full' }),
        },
      }),
    );
    const [, options] = mockedGet.mock.calls[0];
    expect(options.params.query).not.toHaveProperty('status');

    await unmount();
    queryClient.clear();
    queryClient.unmount();
  });

  it('sends contactFilter only for the current workspace and only when tags are selected', async () => {
    mockedUsePermissions.mockReturnValue({ onlyAssignedContacts: false, isLoading: false });
    mockedGet.mockResolvedValue({ data: { data: [], nextCursor: null }, error: undefined });
    const filter = {
      operator: 'and' as const,
      conditions: [{ field: 'tags' as const, operator: 'in' as const, value: ['7'] }],
    };
    useConversationFilters.getState().setContactFilter('1', filter);

    const queryClient = new QueryClient();
    const { result, unmount } = await renderHook(() => useConversationsInfinite('1'), {
      wrapper: wrapper(queryClient),
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mockedGet.mock.calls[0][1].params.query.contactFilter).toEqual(filter);
    await unmount();

    mockedGet.mockClear();
    const { result: other, unmount: unmountOther } = await renderHook(
      () => useConversationsInfinite('2'),
      { wrapper: wrapper(queryClient) },
    );
    await waitFor(() => expect(other.current.isSuccess).toBe(true));
    expect(mockedGet.mock.calls[0][1].params.query.contactFilter).toBeUndefined();

    await unmountOther();
    queryClient.clear();
    queryClient.unmount();
  });

  it('does not fetch while the permissions query has errored', async () => {
    mockedUsePermissions.mockReturnValue({
      onlyAssignedContacts: true,
      isLoading: false,
      error: new Error('permissions failed'),
    });

    const queryClient = new QueryClient();
    const { unmount } = await renderHook(() => useConversationsInfinite('ws-1'), {
      wrapper: wrapper(queryClient),
    });

    await act(async () => {});
    expect(mockedGet).not.toHaveBeenCalled();

    await unmount();
    queryClient.clear();
    queryClient.unmount();
  });
});
