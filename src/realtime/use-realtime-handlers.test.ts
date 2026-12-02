import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react-native';

import { queryKeys } from '@/api/query-keys';
import { useChatStore } from '@/features/chat/stores/use-chat-store';
import { useSendStatusStore } from '@/features/chat/stores/use-send-status-store';
import type { Message } from '@/features/chat/api/use-messages-infinite';
import type { ConversationListItem } from '@/features/conversations/api/use-conversations-infinite';
import { RealtimeEventType } from './events';
import { useRealtimeHandlers } from './use-realtime-handlers';

const WORKSPACE_ID = '1000';

function messagesCache(messages: Partial<Message>[]) {
  return {
    pages: [{ data: messages as Message[], nextCursor: null, prevCursor: null }],
    pageParams: [undefined],
  };
}

function fakeConversation(overrides: Partial<ConversationListItem> = {}): ConversationListItem {
  return {
    id: '11',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    botEnabled: true,
    botResumeAt: null,
    archivedAt: null,
    additionalAttributes: null,
    contactLastReadAt: null,
    agentLastReadAt: null,
    lastActivityAt: '2026-01-01T00:00:00.000Z',
    followed: false,
    workspaceId: WORKSPACE_ID,
    contactId: '1',
    sourceId: null,
    lastStep: null,
    currentStep: null,
    adminRepliedAt: null,
    contactRepliedAt: null,
    contactInboxes: [],
    messages: [],
    contact: null,
    assignedUser: null,
    assignedInboxTeam: null,
    ...overrides,
  } as unknown as ConversationListItem;
}

function conversationsCache(conversations: ConversationListItem[]) {
  return {
    pages: [{ data: conversations, nextCursor: null, prevCursor: null }],
    pageParams: [undefined],
  };
}

/** Mounts an observer so the cache counts as "watched" (unwatched list caches are only marked
 * stale, never patched). Returns the unsubscribe function. */
function watch(queryClient: QueryClient, queryKey: readonly unknown[]): () => void {
  const observer = new QueryObserver(queryClient, {
    queryKey,
    queryFn: () => Promise.resolve(undefined),
    enabled: false,
  });
  return observer.subscribe(() => {});
}

function createdEvent(id: string, conversationId: string, createdAt: string) {
  return {
    eventType: RealtimeEventType.messageCreated,
    data: { id, conversationId, createdAt, attachments: [] },
  } as const;
}

describe('useRealtimeHandlers', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    useChatStore.setState({ typingByConversation: {} });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('routes messageCreated to only the matching conversation messages cache, leaving others untouched', async () => {
    const queryClient = new QueryClient();
    const keyA = queryKeys.ws.messages.list(WORKSPACE_ID, '11');
    const keyB = queryKeys.ws.messages.list(WORKSPACE_ID, '12');
    queryClient.setQueryData(keyA, messagesCache([{ id: '41' }]));
    queryClient.setQueryData(keyB, messagesCache([{ id: '42' }]));

    const { result } = await renderHook(() => useRealtimeHandlers(queryClient, WORKSPACE_ID));

    result.current([
      {
        eventType: RealtimeEventType.messageCreated,
        data: { id: '51', conversationId: '11', attachments: [] },
      },
    ]);

    const dataA = queryClient.getQueryData<ReturnType<typeof messagesCache>>(keyA);
    const dataB = queryClient.getQueryData<ReturnType<typeof messagesCache>>(keyB);

    expect(dataA!.pages[0]!.data.map((m) => m.id)).toEqual(['51', '41']);
    expect(dataB!.pages[0]!.data.map((m) => m.id)).toEqual(['42']);
  });

  it('patches the conversations-list row for the matching conversation on messageCreated', async () => {
    const queryClient = new QueryClient();
    const listKey = queryKeys.ws.conversations.list(WORKSPACE_ID, {});
    queryClient.setQueryData(
      listKey,
      conversationsCache([fakeConversation({ id: '11', messages: [] })]),
    );
    watch(queryClient, listKey);

    const { result } = await renderHook(() => useRealtimeHandlers(queryClient, WORKSPACE_ID));

    result.current([
      {
        eventType: RealtimeEventType.messageCreated,
        data: {
          id: '51',
          conversationId: '11',
          createdAt: '2026-01-05T00:00:00.000Z',
          attachments: [],
        },
      },
    ]);

    const data = queryClient.getQueryData<ReturnType<typeof conversationsCache>>(listKey);
    const row = data!.pages[0]!.data[0]!;
    expect(row.lastActivityAt).toBe('2026-01-05T00:00:00.000Z');
    expect(row.messages.map((m) => m.id)).toEqual(['51']);
  });

  it('debounces an invalidation of the conversations list when the conversation is not cached', async () => {
    const queryClient = new QueryClient();
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    const listKey = queryKeys.ws.conversations.list(WORKSPACE_ID, {});
    queryClient.setQueryData(
      listKey,
      conversationsCache([fakeConversation({ id: 'some-other-conv' })]),
    );
    watch(queryClient, listKey);

    const { result } = await renderHook(() => useRealtimeHandlers(queryClient, WORKSPACE_ID));

    result.current([
      {
        eventType: RealtimeEventType.messageCreated,
        data: { id: '51', conversationId: '99', attachments: [] },
      },
    ]);

    expect(invalidateSpy).not.toHaveBeenCalled();
    jest.advanceTimersByTime(500);
    expect(invalidateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ['ws', WORKSPACE_ID, 'conversations', 'list'] }),
    );
  });

  it('clears the typing flag automatically after the event TTL elapses', async () => {
    const queryClient = new QueryClient();
    const { result } = await renderHook(() => useRealtimeHandlers(queryClient, WORKSPACE_ID));

    result.current([
      {
        eventType: RealtimeEventType.typing,
        data: { conversationId: '11', typing: true, seconds: 1 },
      },
    ]);

    expect(useChatStore.getState().typingByConversation['11']).toBe(true);

    jest.advanceTimersByTime(1000);

    expect(useChatStore.getState().typingByConversation['11']).toBe(false);
  });

  it('does not clear typing early when an explicit typing:false event has not arrived', async () => {
    const queryClient = new QueryClient();
    const { result } = await renderHook(() => useRealtimeHandlers(queryClient, WORKSPACE_ID));

    result.current([
      {
        eventType: RealtimeEventType.typing,
        data: { conversationId: '11', typing: true, seconds: 5 },
      },
    ]);

    jest.advanceTimersByTime(4000);
    expect(useChatStore.getState().typingByConversation['11']).toBe(true);
  });

  it('clears the timer when an explicit typing:false event arrives before the TTL', async () => {
    const queryClient = new QueryClient();
    const { result } = await renderHook(() => useRealtimeHandlers(queryClient, WORKSPACE_ID));

    result.current([
      {
        eventType: RealtimeEventType.typing,
        data: { conversationId: '11', typing: true, seconds: 5 },
      },
    ]);
    result.current([
      {
        eventType: RealtimeEventType.typing,
        data: { conversationId: '11', typing: false, seconds: 0 },
      },
    ]);

    expect(useChatStore.getState().typingByConversation['11']).toBe(false);

    // The set-to-false spy check: advancing well past the original TTL should not throw or
    // re-trigger anything odd (timer was cleared, nothing scheduled for false events).
    jest.advanceTimersByTime(10_000);
    expect(useChatStore.getState().typingByConversation['11']).toBe(false);
  });

  it('defaults to a 5s TTL when seconds is 0', async () => {
    const queryClient = new QueryClient();
    const { result } = await renderHook(() => useRealtimeHandlers(queryClient, WORKSPACE_ID));

    result.current([
      {
        eventType: RealtimeEventType.typing,
        data: { conversationId: '11', typing: true, seconds: 0 },
      },
    ]);

    jest.advanceTimersByTime(4999);
    expect(useChatStore.getState().typingByConversation['11']).toBe(true);
    jest.advanceTimersByTime(1);
    expect(useChatStore.getState().typingByConversation['11']).toBe(false);
  });

  it('conversationUpdated patches only the matching conversations-list row', async () => {
    const queryClient = new QueryClient();
    const listKey = queryKeys.ws.conversations.list(WORKSPACE_ID, {});
    queryClient.setQueryData(
      listKey,
      conversationsCache([
        fakeConversation({ id: '11', botEnabled: true }),
        fakeConversation({ id: '12', botEnabled: true }),
      ]),
    );
    watch(queryClient, listKey);

    const { result } = await renderHook(() => useRealtimeHandlers(queryClient, WORKSPACE_ID));

    result.current([
      {
        eventType: RealtimeEventType.conversationUpdated,
        data: { conversationIds: ['11'], changes: { botEnabled: false } },
      },
    ]);

    const data = queryClient.getQueryData<ReturnType<typeof conversationsCache>>(listKey);
    const rows = data!.pages[0]!.data;
    expect(rows.find((r) => r.id === '11')?.botEnabled).toBe(false);
    expect(rows.find((r) => r.id === '12')?.botEnabled).toBe(true);
  });

  it('applies a 100-event frame with one write per cache instead of one per event', async () => {
    const queryClient = new QueryClient();
    const rows = Array.from({ length: 20 }, (_, i) => fakeConversation({ id: `conv-${i}` }));
    const listKeys = Array.from({ length: 5 }, (_, i) =>
      queryKeys.ws.conversations.list(WORKSPACE_ID, { keyword: `k${i}` }),
    );
    for (const key of listKeys) {
      queryClient.setQueryData(key, conversationsCache(rows));
      watch(queryClient, key);
    }
    const setSpy = jest.spyOn(queryClient, 'setQueryData');
    const { result } = await renderHook(() => useRealtimeHandlers(queryClient, WORKSPACE_ID));

    const events = Array.from({ length: 100 }, (_, i) =>
      createdEvent(
        `${1000 + i}`,
        `${(i % 20) + 1}`,
        `2026-02-01T00:00:${String(i % 60).padStart(2, '0')}.000Z`,
      ),
    );
    result.current(events);

    // 20 conversations' messages caches + 5 list caches — not 100 × 6.
    expect(setSpy).toHaveBeenCalledTimes(20 + 5);
  });

  it('invalidates the conversation detail (debounced) on an incoming contact message only', async () => {
    jest.useFakeTimers();
    const queryClient = new QueryClient();
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useRealtimeHandlers(queryClient, WORKSPACE_ID));
    const detailKey = queryKeys.ws.conversations.detail(WORKSPACE_ID, '11');

    result.current([
      {
        eventType: RealtimeEventType.messageCreated,
        data: { id: '71', conversationId: '11', senderType: 'user', attachments: [] },
      },
    ]);
    expect(invalidateSpy).not.toHaveBeenCalledWith({ queryKey: detailKey });

    result.current([
      {
        eventType: RealtimeEventType.messageCreated,
        data: { id: '72', conversationId: '11', senderType: 'contact', attachments: [] },
      },
    ]);
    expect(invalidateSpy).not.toHaveBeenCalledWith({ queryKey: detailKey });
    jest.advanceTimersByTime(500);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: detailKey });
  });

  it('invalidates the conversation detail once for several contact messages in one batch', async () => {
    jest.useFakeTimers();
    const queryClient = new QueryClient();
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useRealtimeHandlers(queryClient, WORKSPACE_ID));
    const detailKey = queryKeys.ws.conversations.detail(WORKSPACE_ID, '11');

    result.current(
      ['31', '32'].map((id) => ({
        eventType: RealtimeEventType.messageCreated,
        data: { id, conversationId: '11', senderType: 'contact', attachments: [] },
      })),
    );

    jest.advanceTimersByTime(500);
    const detailCalls = invalidateSpy.mock.calls.filter(
      ([filters]) => JSON.stringify(filters?.queryKey) === JSON.stringify(detailKey),
    );
    expect(detailCalls).toHaveLength(1);
  });

  it('coalesces a stream of contact messages into refreshes bounded by the max wait', async () => {
    jest.useFakeTimers();
    const queryClient = new QueryClient();
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useRealtimeHandlers(queryClient, WORKSPACE_ID));
    const detailKey = queryKeys.ws.conversations.detail(WORKSPACE_ID, '11');
    const detailCalls = () =>
      invalidateSpy.mock.calls.filter(
        ([filters]) => JSON.stringify(filters?.queryKey) === JSON.stringify(detailKey),
      ).length;

    // One event every 400ms keeps resetting a plain 500ms debounce; the max wait must still fire.
    for (let i = 0; i < 10; i += 1) {
      result.current([
        {
          eventType: RealtimeEventType.messageCreated,
          data: {
            id: String(100 + i),
            conversationId: '11',
            senderType: 'contact',
            attachments: [],
          },
        },
      ]);
      jest.advanceTimersByTime(400);
    }

    expect(detailCalls()).toBeGreaterThanOrEqual(1);
    expect(detailCalls()).toBeLessThan(10);
  });

  it('refreshes page 1 instead of patching when a frame exceeds the burst threshold', async () => {
    const queryClient = new QueryClient();
    const listKey = queryKeys.ws.conversations.list(WORKSPACE_ID, {});
    const messagesKey = queryKeys.ws.messages.list(WORKSPACE_ID, '11');
    queryClient.setQueryData(listKey, conversationsCache([fakeConversation({ id: '11' })]));
    queryClient.setQueryData(messagesKey, messagesCache([{ id: 'local-failed' }]));
    watch(queryClient, listKey);
    const resetSpy = jest.spyOn(queryClient, 'resetQueries');
    const { result } = await renderHook(() => useRealtimeHandlers(queryClient, WORKSPACE_ID));

    result.current(
      Array.from({ length: 101 }, (_, i) =>
        createdEvent(`m${i}`, '11', '2026-02-01T00:00:00.000Z'),
      ),
    );

    // A reset would empty the cache and drop failed/optimistic rows; the burst must keep them.
    expect(resetSpy).not.toHaveBeenCalled();
    const kept = queryClient.getQueryData<ReturnType<typeof messagesCache>>(messagesKey);
    expect(kept?.pages[0]).toEqual(messagesCache([{ id: 'local-failed' }]).pages[0]);
    expect(queryClient.getQueryState(messagesKey)?.isInvalidated).toBe(true);
  });

  it('keeps event order when messageCreated is interleaved with other events', async () => {
    const queryClient = new QueryClient();
    const listKey = queryKeys.ws.conversations.list(WORKSPACE_ID, {});
    queryClient.setQueryData(
      listKey,
      conversationsCache([fakeConversation({ id: '11' }), fakeConversation({ id: '12' })]),
    );
    watch(queryClient, listKey);
    const { result } = await renderHook(() => useRealtimeHandlers(queryClient, WORKSPACE_ID));

    result.current([
      createdEvent('31', '12', '2026-02-01T00:00:00.000Z'),
      {
        eventType: RealtimeEventType.conversationUpdated,
        data: { conversationIds: ['12'], changes: { botEnabled: false } },
      },
      createdEvent('32', '11', '2026-02-01T00:00:01.000Z'),
    ]);

    const rows =
      queryClient.getQueryData<ReturnType<typeof conversationsCache>>(listKey)!.pages[0]!.data;
    expect(rows.map((r) => r.id)).toEqual(['11', '12']);
    // The update landed on conv-b after its message was applied (not lost to the batching).
    expect(rows[1]!.botEnabled).toBe(false);
    expect(rows[1]!.messages.map((m) => m.id)).toEqual(['31']);
  });

  it('only marks an unwatched conversations-list cache stale instead of patching it', async () => {
    const queryClient = new QueryClient();
    const listKey = queryKeys.ws.conversations.list(WORKSPACE_ID, {});
    queryClient.setQueryData(listKey, conversationsCache([fakeConversation({ id: '11' })]));
    const { result } = await renderHook(() => useRealtimeHandlers(queryClient, WORKSPACE_ID));

    result.current([createdEvent('31', '11', '2026-02-01T00:00:00.000Z')]);

    const state = queryClient.getQueryState(listKey)!;
    expect(state.isInvalidated).toBe(true);
    const rows =
      queryClient.getQueryData<ReturnType<typeof conversationsCache>>(listKey)!.pages[0]!.data;
    expect(rows[0]!.messages).toEqual([]);
  });

  describe('send confirmation', () => {
    const key = queryKeys.ws.messages.list(WORKSPACE_ID, '11');

    beforeEach(() => {
      useSendStatusStore.setState({
        sends: { '81': { conversationId: '11', messageId: '61' } },
      });
    });

    it('marks an accepted send as delivered instead of failed (messageFailed with error: null)', async () => {
      const queryClient = new QueryClient();
      queryClient.setQueryData(key, messagesCache([{ id: '61', clientId: '81', sendError: null }]));
      const { result } = await renderHook(() => useRealtimeHandlers(queryClient, WORKSPACE_ID));

      result.current([
        {
          eventType: RealtimeEventType.messageFailed,
          data: { messageId: '61', clientId: '81', error: null },
        },
      ]);

      const data = queryClient.getQueryData<ReturnType<typeof messagesCache>>(key);
      expect(useSendStatusStore.getState().sends).toEqual({});
      expect(data!.pages[0]!.data[0]).toEqual({ id: '61', clientId: '81', sendError: null });
    });

    it('keeps an own send the server removed as a failed row', async () => {
      const queryClient = new QueryClient();
      queryClient.setQueryData(key, messagesCache([{ id: '61', clientId: '81' }, { id: '62' }]));
      const { result } = await renderHook(() => useRealtimeHandlers(queryClient, WORKSPACE_ID));

      result.current([
        { eventType: RealtimeEventType.messageRemoved, data: { messageIds: ['61', '62'] } },
      ]);

      const rows = queryClient.getQueryData<ReturnType<typeof messagesCache>>(key)!.pages[0]!.data;
      expect(useSendStatusStore.getState().sends).toEqual({});
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ clientId: '81', __optimisticStatus: 'failed' });
    });
  });
});

describe('contactTagsChanged', () => {
  it('invalidates only the lists that contain an affected contact, plus the contact detail', async () => {
    const queryClient = new QueryClient();
    const matchingKey = queryKeys.ws.conversations.list(WORKSPACE_ID, { a: 1 } as never);
    const otherKey = queryKeys.ws.conversations.list(WORKSPACE_ID, { a: 2 } as never);
    queryClient.setQueryData(
      matchingKey,
      conversationsCache([fakeConversation({ contactId: '1' })]),
    );
    queryClient.setQueryData(
      otherKey,
      conversationsCache([fakeConversation({ id: '12', contactId: '9' })]),
    );
    const spy = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useRealtimeHandlers(queryClient, WORKSPACE_ID));

    result.current([
      { eventType: RealtimeEventType.contactTagsChanged, data: { contactIds: ['1'] } },
    ]);

    const keys = spy.mock.calls.map(([filters]) => filters?.queryKey);
    expect(keys).toContainEqual(matchingKey);
    expect(keys).not.toContainEqual(otherKey);
    expect(keys).toContainEqual(queryKeys.ws.contacts.detail(WORKSPACE_ID, '1'));
  });

  it('invalidates only the contacts lists that show an affected contact', async () => {
    const queryClient = new QueryClient();
    const shownKey = queryKeys.ws.contacts.list(WORKSPACE_ID, { q: 'a' });
    const otherKey = queryKeys.ws.contacts.list(WORKSPACE_ID, { q: 'b' });
    const page = (id: string) => ({ pages: [{ data: [{ id }] }], pageParams: [undefined] });
    queryClient.setQueryData(shownKey, page('1'));
    queryClient.setQueryData(otherKey, page('9'));
    const spy = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useRealtimeHandlers(queryClient, WORKSPACE_ID));

    result.current([
      { eventType: RealtimeEventType.contactTagsChanged, data: { contactIds: ['1'] } },
    ]);

    const keys = spy.mock.calls.map(([filters]) => filters?.queryKey);
    expect(keys).toContainEqual(shownKey);
    expect(keys).not.toContainEqual(otherKey);
  });

  it('does nothing for an empty contactIds list', async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(
      queryKeys.ws.conversations.list(WORKSPACE_ID, { a: 1 } as never),
      conversationsCache([fakeConversation({ contactId: '1' })]),
    );
    const spy = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useRealtimeHandlers(queryClient, WORKSPACE_ID));

    result.current([{ eventType: RealtimeEventType.contactTagsChanged, data: { contactIds: [] } }]);

    expect(spy).not.toHaveBeenCalled();
  });
});
