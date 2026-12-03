import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';

import { apiClient } from '@/api/client';
import { queryKeys } from '@/api/query-keys';
import { useConversationsInfinite } from '@/features/conversations/api/use-conversations-infinite';
import { useConversationFilters } from '@/features/conversations/stores/use-conversation-filters';
import { usePermissions } from '@/features/permissions/use-permissions';
import { useAuthStore } from '@/stores/use-auth-store';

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
  useAuthStore.getState().setSignedOut();
  useConversationFilters.setState({ contactFilterByWorkspace: {} });
  useConversationFilters.getState().reset();
});

describe('conversation assignee requests', () => {
  const queryClients: QueryClient[] = [];

  beforeEach(() => {
    useAuthStore.getState().setSignedIn({
      id: '101',
      email: 'kim@example.com',
      name: 'Kim',
      mustChangePassword: false,
    });
    mockedUsePermissions.mockReturnValue({
      onlyAssignedContacts: false,
      isLoading: false,
      error: null,
    });
    mockedGet.mockResolvedValue({ data: { data: [], nextCursor: null }, error: undefined });
  });

  afterEach(() => {
    for (const client of queryClients.splice(0)) client.clear();
  });

  function createQueryClient() {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity } },
    });
    queryClients.push(client);
    return client;
  }

  it.each([
    ['All', undefined, undefined],
    ['legacy All', null, undefined],
    ['Mine', '101', 'u_101'],
    ['another user', '202', 'u_202'],
    ['a bigint user ID', '9007199254740993', 'u_9007199254740993'],
    ['Unassigned', 'unassigned', 'unassigned'],
    ['an already encoded user', 'u_202', 'u_202'],
  ])('encodes %s for the API', async (_label, selected, expected) => {
    useConversationFilters.getState().setAssignedId(selected);
    const { result } = await renderHook(() => useConversationsInfinite('1'), {
      wrapper: wrapper(createQueryClient()),
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mockedGet.mock.calls[0][1].params.query.assignedId).toBe(expected);
  });

  it.each([undefined, null, 'unassigned', '202'])(
    'forces restricted members to their own encoded user ID even with filter %s',
    async (selected) => {
      mockedUsePermissions.mockReturnValue({
        onlyAssignedContacts: true,
        isLoading: false,
        error: null,
      });
      useConversationFilters.getState().setAssignedId(selected);
      const { result } = await renderHook(() => useConversationsInfinite('1'), {
        wrapper: wrapper(createQueryClient()),
      });
      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockedGet.mock.calls[0][1].params.query.assignedId).toBe('u_101');
    },
  );

  it('does not fetch or manually refetch when the restricted user ID is missing', async () => {
    mockedUsePermissions.mockReturnValue({
      onlyAssignedContacts: true,
      isLoading: false,
      error: null,
    });
    useAuthStore.getState().setSignedOut();
    useConversationFilters.getState().setAssignedId('202');
    const client = createQueryClient();
    client.setQueryData(queryKeys.ws.conversations.list('1', { keyword: '' }), {
      pages: [{ data: [{ id: '301' }], nextCursor: null }],
      pageParams: [undefined],
    });
    const { result } = await renderHook(() => useConversationsInfinite('1'), {
      wrapper: wrapper(client),
    });
    expect(result.current.data).toBeUndefined();
    expect(mockedGet).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.refetch();
    });
    expect(mockedGet).not.toHaveBeenCalled();
  });

  it('waits for permissions before fetching a selected assignee', async () => {
    mockedUsePermissions.mockReturnValue({
      onlyAssignedContacts: true,
      isLoading: true,
      error: null,
    });
    useConversationFilters.getState().setAssignedId('202');
    const { result, rerender } = await renderHook(() => useConversationsInfinite('1'), {
      wrapper: wrapper(createQueryClient()),
    });
    expect(mockedGet).not.toHaveBeenCalled();

    mockedUsePermissions.mockReturnValue({
      onlyAssignedContacts: false,
      isLoading: false,
      error: null,
    });
    await rerender(undefined);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mockedGet.mock.calls[0][1].params.query.assignedId).toBe('u_202');
  });

  it('starts a separate first page when the assignee changes and retains the other assignee cache', async () => {
    const client = createQueryClient();
    useConversationFilters.getState().setAssignedId('202');
    mockedGet.mockResolvedValueOnce({
      data: { data: [{ id: '301' }], nextCursor: '501' },
      error: undefined,
    });
    const { result } = await renderHook(() => useConversationsInfinite('1'), {
      wrapper: wrapper(client),
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    mockedGet.mockResolvedValueOnce({
      data: { data: [{ id: '302' }], nextCursor: null },
      error: undefined,
    });
    await act(async () => {
      await result.current.fetchNextPage();
    });
    expect(mockedGet.mock.calls[1][1].params.query).toMatchObject({
      assignedId: 'u_202',
      cursor: '501',
    });

    mockedGet.mockResolvedValueOnce({
      data: { data: [{ id: '303' }], nextCursor: null },
      error: undefined,
    });
    await act(() => useConversationFilters.getState().setAssignedId('unassigned'));
    await waitFor(() => expect(result.current.data?.pages[0].data[0]?.id).toBe('303'));
    expect(result.current.data?.pages).toHaveLength(1);
    expect(mockedGet.mock.calls[2][1].params.query).toMatchObject({
      assignedId: 'unassigned',
      cursor: undefined,
    });

    await act(() => useConversationFilters.getState().setAssignedId('202'));
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));
    expect(result.current.data?.pages[0].data[0]?.id).toBe('301');
    expect(mockedGet).toHaveBeenCalledTimes(3);
  });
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
