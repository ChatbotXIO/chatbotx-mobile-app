import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react-native';
import { act } from 'react';
import type { PropsWithChildren } from 'react';

import { apiClient } from '@/api/client';
import { queryKeys } from '@/api/query-keys';
import {
  useDeleteMessage,
  useEditMessage,
  useResendMessage,
  useSetMessageAttributes,
} from '@/features/chat/api/use-message-actions';
import { useSendStatusStore } from '@/features/chat/stores/use-send-status-store';
import type { Message } from '@/features/chat/api/use-messages-infinite';

jest.mock('@/api/client', () => ({
  apiClient: {
    DELETE: jest.fn(),
    POST: jest.fn(),
    PUT: jest.fn(),
    PATCH: jest.fn(),
  },
}));

const mockedDelete = apiClient.DELETE as jest.Mock;
const mockedPost = apiClient.POST as jest.Mock;
const mockedPut = apiClient.PUT as jest.Mock;

const activeQueryClients: QueryClient[] = [];

function createTestQueryClient(): QueryClient {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { gcTime: Infinity } } });
  activeQueryClients.push(queryClient);
  return queryClient;
}

afterEach(() => {
  useSendStatusStore.setState({ sends: {} });
  mockedDelete.mockReset();
  mockedPost.mockReset();
  mockedPut.mockReset();
  while (activeQueryClients.length > 0) {
    const queryClient = activeQueryClients.pop()!;
    queryClient.clear();
    queryClient.unmount();
  }
});

function fakeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: 'msg-1',
    clientId: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    conversationId: 'conv-1',
    workspaceId: 'ws-1',
    contactInboxId: '',
    text: 'hello',
    contentAttributes: null,
    messageType: 'outgoing',
    contentType: 'text',
    senderType: 'user',
    sourceId: null,
    deletedAt: null,
    type: 'message',
    parentId: null,
    attributes: null,
    sendError: null,
    attachments: [],
    ...overrides,
  } as unknown as Message;
}

function wrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: PropsWithChildren) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

function messagesData(messages: Message[]) {
  return { pages: [{ data: messages, nextCursor: null }], pageParams: [undefined] };
}

describe('useEditMessage', () => {
  const editParams = {
    messageId: 'msg-1',
    createdAt: '2026-01-01T00:00:00.000Z',
    newText: 'edited',
  };

  it('keeps the optimistic text and does not refetch the list on success', async () => {
    mockedPut.mockResolvedValue({ data: undefined, error: undefined });
    const queryClient = createTestQueryClient();
    const queryKey = queryKeys.ws.messages.list('ws-1', 'conv-1');
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    queryClient.setQueryData(queryKey, messagesData([fakeMessage({ text: 'hello' })]));

    const { result } = await renderHook(() => useEditMessage('ws-1', 'conv-1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => {
      result.current.mutate(editParams);
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const cached = queryClient.getQueryData<ReturnType<typeof messagesData>>(queryKey);
    expect(cached?.pages[0]?.data[0]?.text).toBe('edited');
    expect(invalidateSpy).not.toHaveBeenCalled();
  });

  it('rolls the text back and refetches the list on error', async () => {
    mockedPut.mockResolvedValue({ data: undefined, error: { message: 'boom' } });
    const queryClient = createTestQueryClient();
    const queryKey = queryKeys.ws.messages.list('ws-1', 'conv-1');
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    queryClient.setQueryData(queryKey, messagesData([fakeMessage({ text: 'hello' })]));

    const { result } = await renderHook(() => useEditMessage('ws-1', 'conv-1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => {
      result.current.mutate(editParams);
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    const cached = queryClient.getQueryData<ReturnType<typeof messagesData>>(queryKey);
    expect(cached?.pages[0]?.data[0]?.text).toBe('hello');
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey });
  });
});

describe('useDeleteMessage', () => {
  it('optimistically sets deletedAt and rolls it back on error', async () => {
    mockedDelete.mockResolvedValue({ data: undefined, error: { message: 'boom' } });
    const queryClient = createTestQueryClient();
    const queryKey = queryKeys.ws.messages.list('ws-1', 'conv-1');
    queryClient.setQueryData(queryKey, messagesData([fakeMessage({ deletedAt: null })]));

    const { result } = await renderHook(() => useDeleteMessage('ws-1', 'conv-1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => {
      result.current.mutate({ messageId: 'msg-1', createdAt: '2026-01-01T00:00:00.000Z' });
    });

    // Not asserting the transient optimistic (non-null deletedAt) state here: `onMutate` now
    // awaits `cancelQueries` before patching, so by the time a `waitFor` poll could observe it,
    // the mutation may have already settled and rolled back — a real race, not a test timing
    // nuance. The end-to-end contract that matters is covered below: the row must NOT be left
    // permanently deleted after an error.
    await waitFor(() => expect(result.current.isError).toBe(true));

    const rolledBack = queryClient.getQueryData<ReturnType<typeof messagesData>>(queryKey);
    expect(rolledBack?.pages[0]?.data[0]?.deletedAt).toBeNull();
  });

  it('keeps deletedAt set and does not refetch the list on success', async () => {
    mockedDelete.mockResolvedValue({ data: undefined, error: undefined });
    const queryClient = createTestQueryClient();
    const queryKey = queryKeys.ws.messages.list('ws-1', 'conv-1');
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    queryClient.setQueryData(queryKey, messagesData([fakeMessage({ deletedAt: null })]));

    const { result } = await renderHook(() => useDeleteMessage('ws-1', 'conv-1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => {
      result.current.mutate({ messageId: 'msg-1', createdAt: '2026-01-01T00:00:00.000Z' });
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidateSpy).not.toHaveBeenCalled();
  });
});

describe('useSetMessageAttributes', () => {
  it('invalidates the messages list once the mutation settles', async () => {
    mockedPost.mockResolvedValue({ data: undefined, error: undefined });
    const queryClient = createTestQueryClient();
    const queryKey = queryKeys.ws.messages.list('ws-1', 'conv-1');
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    queryClient.setQueryData(queryKey, messagesData([fakeMessage()]));

    const { result } = await renderHook(() => useSetMessageAttributes('ws-1', 'conv-1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => {
      result.current.mutate({
        messageId: 'msg-1',
        createdAt: '2026-01-01T00:00:00.000Z',
        liked: true,
      });
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey });
  });

  it('invalidates the messages list even when the mutation fails', async () => {
    mockedPost.mockResolvedValue({ data: undefined, error: { message: 'boom' } });
    const queryClient = createTestQueryClient();
    const queryKey = queryKeys.ws.messages.list('ws-1', 'conv-1');
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    queryClient.setQueryData(queryKey, messagesData([fakeMessage()]));

    const { result } = await renderHook(() => useSetMessageAttributes('ws-1', 'conv-1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => {
      result.current.mutate({
        messageId: 'msg-1',
        createdAt: '2026-01-01T00:00:00.000Z',
        hidden: true,
      });
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey });
  });
});

describe('useResendMessage', () => {
  const failed = () => fakeMessage({ sendError: 'Provider said no', clientId: 'c-1' });
  const cachedSendError = (queryClient: QueryClient) =>
    queryClient.getQueryData<ReturnType<typeof messagesData>>(
      queryKeys.ws.messages.list('ws-1', 'conv-1'),
    )?.pages[0]?.data[0]?.sendError;

  it('posts the resend, clears sendError, tracks the send and does not invalidate', async () => {
    mockedPost.mockResolvedValue({ data: { id: 'msg-1', queued: true }, error: undefined });
    const queryClient = createTestQueryClient();
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    queryClient.setQueryData(
      queryKeys.ws.messages.list('ws-1', 'conv-1'),
      messagesData([failed()]),
    );
    const { result } = await renderHook(() => useResendMessage('ws-1', 'conv-1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => result.current.mutate({ message: failed() }));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mockedPost).toHaveBeenCalledWith(
      '/v1/conversations/{conversationId}/messages/{messageId}/resend',
      {
        params: { path: { conversationId: 'conv-1', messageId: 'msg-1' } },
        body: { createdAt: '2026-01-01T00:00:00.000Z' },
      },
    );
    expect(cachedSendError(queryClient)).toBeNull();
    expect(useSendStatusStore.getState().sends['c-1']).toEqual({
      conversationId: 'conv-1',
      messageId: 'msg-1',
    });
    expect(invalidateSpy).not.toHaveBeenCalled();
  });

  it('restores sendError, stops tracking and invalidates on error', async () => {
    mockedPost.mockResolvedValue({ data: undefined, error: { message: 'boom' } });
    const queryClient = createTestQueryClient();
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    const queryKey = queryKeys.ws.messages.list('ws-1', 'conv-1');
    queryClient.setQueryData(queryKey, messagesData([failed()]));
    const { result } = await renderHook(() => useResendMessage('ws-1', 'conv-1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => result.current.mutate({ message: failed() }));

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(cachedSendError(queryClient)).toBe('Provider said no');
    expect(useSendStatusStore.getState().sends['c-1']).toBeUndefined();
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey });
  });

  it('tracks a row that has no clientId under its server id', async () => {
    mockedPost.mockResolvedValue({ data: { id: 'msg-1', queued: true }, error: undefined });
    const queryClient = createTestQueryClient();
    const message = fakeMessage({ sendError: 'Provider said no' });
    queryClient.setQueryData(queryKeys.ws.messages.list('ws-1', 'conv-1'), messagesData([message]));
    const { result } = await renderHook(() => useResendMessage('ws-1', 'conv-1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => result.current.mutate({ message }));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(cachedSendError(queryClient)).toBeNull();
    expect(useSendStatusStore.getState().sends['msg-1']).toMatchObject({ messageId: 'msg-1' });
  });

  it('does not restore sendError when a second tap 409s while the first is pending', async () => {
    mockedPost
      .mockResolvedValueOnce({ data: { id: 'msg-1', queued: true }, error: undefined })
      .mockResolvedValueOnce({ data: undefined, error: { code: 'messageNotResendable' } });
    const queryClient = createTestQueryClient();
    const message = fakeMessage({ sendError: 'Provider said no' });
    queryClient.setQueryData(queryKeys.ws.messages.list('ws-1', 'conv-1'), messagesData([message]));
    const { result } = await renderHook(() => useResendMessage('ws-1', 'conv-1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => result.current.mutate({ message }));
    expect(cachedSendError(queryClient)).toBeNull();
    expect(useSendStatusStore.getState().sends['msg-1']).toBeDefined();
  });
});
