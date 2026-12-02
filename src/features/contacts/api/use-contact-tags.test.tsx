import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react-native';
import { act } from 'react';
import type { PropsWithChildren } from 'react';

import { apiClient } from '@/api/client';
import { queryKeys } from '@/api/query-keys';
import type { ContactDetail } from '@/features/contacts/api/use-contact-detail';
import { useAddContactTag, useRemoveContactTag } from '@/features/contacts/api/use-contact-tags';

jest.mock('@/api/client', () => ({
  apiClient: {
    POST: jest.fn(),
    DELETE: jest.fn(),
  },
}));

const mockedPost = apiClient.POST as jest.Mock;
const mockedDelete = apiClient.DELETE as jest.Mock;

const activeQueryClients: QueryClient[] = [];

function createTestQueryClient(): QueryClient {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { gcTime: Infinity } } });
  activeQueryClients.push(queryClient);
  return queryClient;
}

afterEach(() => {
  mockedPost.mockReset();
  mockedDelete.mockReset();
  while (activeQueryClients.length > 0) {
    const queryClient = activeQueryClients.pop()!;
    queryClient.clear();
    queryClient.unmount();
  }
});

function fakeContact(overrides: Partial<ContactDetail> = {}): ContactDetail {
  return {
    id: '1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    avatar: null,
    phoneNumber: null,
    email: null,
    fullName: 'Jane Doe',
    workspaceId: '1000',
    tags: [],
    customFields: [],
    contactNotes: [],
    contactsOnSequences: [],
    ...overrides,
  } as unknown as ContactDetail;
}

function fakeTag(id: string, name: string) {
  return {
    id,
    name,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
    folderId: null,
    color: '#FF0000',
    workspaceId: '1000',
  } as unknown as ContactDetail['tags'][number];
}

function wrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: PropsWithChildren) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

describe('useAddContactTag', () => {
  it('optimistically pushes the full tag object into the cached contact-detail tags array', async () => {
    mockedPost.mockResolvedValue({ error: undefined });
    const queryClient = createTestQueryClient();
    const detailKey = queryKeys.ws.contacts.detail('1000', '1');
    queryClient.setQueryData(detailKey, fakeContact());

    const { result } = await renderHook(() => useAddContactTag('1000', '1'), {
      wrapper: wrapper(queryClient),
    });

    const tag = fakeTag('21', 'VIP');
    act(() => {
      result.current.mutate(tag);
    });

    await waitFor(() => {
      const detail = queryClient.getQueryData<ContactDetail>(detailKey);
      expect(detail?.tags).toEqual([tag]);
    });
  });

  it('rolls back the optimistic tag on error', async () => {
    mockedPost.mockResolvedValue({ error: { message: 'boom' } });
    const queryClient = createTestQueryClient();
    const detailKey = queryKeys.ws.contacts.detail('1000', '1');
    queryClient.setQueryData(detailKey, fakeContact());

    const { result } = await renderHook(() => useAddContactTag('1000', '1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => {
      result.current.mutate(fakeTag('21', 'VIP'));
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(queryClient.getQueryData<ContactDetail>(detailKey)?.tags).toEqual([]);
  });

  it('keeps a tag that was already present when the add fails', async () => {
    mockedPost.mockResolvedValue({ error: { message: 'boom' } });
    const queryClient = createTestQueryClient();
    const detailKey = queryKeys.ws.contacts.detail('ws-1', 'contact-1');
    const existing = fakeTag('tag-1', 'VIP');
    queryClient.setQueryData(detailKey, fakeContact({ tags: [existing] }));

    const { result } = await renderHook(() => useAddContactTag('ws-1', 'contact-1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => {
      result.current.mutate(existing);
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(queryClient.getQueryData<ContactDetail>(detailKey)?.tags).toEqual([existing]);
  });

  it('does not refetch the detail after a successful optimistic add', async () => {
    mockedPost.mockResolvedValue({ error: undefined });
    const queryClient = createTestQueryClient();
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    const detailKey = queryKeys.ws.contacts.detail('1000', '1');
    queryClient.setQueryData(detailKey, fakeContact());

    const { result } = await renderHook(() => useAddContactTag('1000', '1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => {
      result.current.mutate(fakeTag('21', 'VIP'));
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidateSpy).not.toHaveBeenCalledWith({ queryKey: detailKey });
  });

  it('invalidates the detail query on failure to reconcile with server truth', async () => {
    mockedPost.mockResolvedValue({ error: { status: 500, message: 'boom' } });
    const queryClient = createTestQueryClient();
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    const detailKey = queryKeys.ws.contacts.detail('ws-1', 'contact-1');
    queryClient.setQueryData(detailKey, fakeContact());

    const { result } = await renderHook(() => useAddContactTag('ws-1', 'contact-1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => {
      result.current.mutate(fakeTag('tag-1', 'VIP'));
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: detailKey });
  });

  it('invalidates contacts lists that show the contact, and only those', async () => {
    mockedPost.mockResolvedValue({ error: undefined });
    const queryClient = createTestQueryClient();
    const shownKey = queryKeys.ws.contacts.list('1000', { q: 'a' });
    const otherKey = queryKeys.ws.contacts.list('1000', { q: 'b' });
    const page = (id: string) => ({ pages: [{ data: [{ id }] }], pageParams: [undefined] });
    queryClient.setQueryData(shownKey, page('1'));
    queryClient.setQueryData(otherKey, page('2'));
    queryClient.setQueryData(queryKeys.ws.contacts.detail('1000', '1'), fakeContact());
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useAddContactTag('1000', '1'), {
      wrapper: wrapper(queryClient),
    });
    act(() => {
      result.current.mutate(fakeTag('21', 'VIP'));
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: shownKey, exact: true });
    expect(invalidateSpy).not.toHaveBeenCalledWith({ queryKey: otherKey, exact: true });
  });
});

describe('useRemoveContactTag', () => {
  it('optimistically removes the tag from the cached contact-detail tags array', async () => {
    mockedDelete.mockResolvedValue({ error: undefined });
    const queryClient = createTestQueryClient();
    const detailKey = queryKeys.ws.contacts.detail('1000', '1');
    const tag = fakeTag('21', 'VIP');
    queryClient.setQueryData(detailKey, fakeContact({ tags: [tag] }));

    const { result } = await renderHook(() => useRemoveContactTag('1000', '1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => {
      result.current.mutate('21');
    });

    await waitFor(() => {
      const detail = queryClient.getQueryData<ContactDetail>(detailKey);
      expect(detail?.tags).toEqual([]);
    });
  });

  it('rolls back the optimistic removal on error', async () => {
    mockedDelete.mockResolvedValue({ error: { message: 'boom' } });
    const queryClient = createTestQueryClient();
    const detailKey = queryKeys.ws.contacts.detail('1000', '1');
    const tag = fakeTag('21', 'VIP');
    queryClient.setQueryData(detailKey, fakeContact({ tags: [tag] }));

    const { result } = await renderHook(() => useRemoveContactTag('1000', '1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => {
      result.current.mutate('21');
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(queryClient.getQueryData<ContactDetail>(detailKey)?.tags).toEqual([tag]);
  });
});

describe('concurrent tag mutations', () => {
  it('rolling back a failed add keeps a tag that a concurrent add already landed', async () => {
    const queryClient = createTestQueryClient();
    const detailKey = queryKeys.ws.contacts.detail('ws-1', 'contact-1');
    queryClient.setQueryData(detailKey, fakeContact());
    let failFirst!: () => void;
    mockedPost
      .mockImplementationOnce(
        () => new Promise((resolve) => (failFirst = () => resolve({ error: { message: 'boom' } }))),
      )
      .mockResolvedValueOnce({ error: undefined });

    const { result } = await renderHook(() => useAddContactTag('ws-1', 'contact-1'), {
      wrapper: wrapper(queryClient),
    });
    const first = fakeTag('tag-1', 'VIP');
    const second = fakeTag('tag-2', 'Lead');

    act(() => {
      result.current.mutate(first);
    });
    await waitFor(() =>
      expect(queryClient.getQueryData<ContactDetail>(detailKey)?.tags).toEqual([first]),
    );
    act(() => {
      result.current.mutate(second);
    });
    await waitFor(() => expect(mockedPost).toHaveBeenCalledTimes(2));
    await act(async () => {
      failFirst();
    });

    await waitFor(() =>
      expect(queryClient.getQueryData<ContactDetail>(detailKey)?.tags).toEqual([second]),
    );
  });

  it('rolling back a failed remove restores only that tag', async () => {
    mockedDelete.mockResolvedValue({ error: { message: 'boom' } });
    const queryClient = createTestQueryClient();
    const detailKey = queryKeys.ws.contacts.detail('ws-1', 'contact-1');
    const keep = fakeTag('tag-1', 'VIP');
    const removed = fakeTag('tag-2', 'Lead');
    queryClient.setQueryData(detailKey, fakeContact({ tags: [keep, removed] }));

    const { result } = await renderHook(() => useRemoveContactTag('ws-1', 'contact-1'), {
      wrapper: wrapper(queryClient),
    });
    act(() => {
      result.current.mutate('tag-2');
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(queryClient.getQueryData<ContactDetail>(detailKey)?.tags).toEqual([keep, removed]);
  });
});

describe('conversations-list cache sync', () => {
  const listKey = queryKeys.ws.conversations.list('1000', {} as never);

  function seedList(queryClient: QueryClient) {
    queryClient.setQueryData(listKey, {
      pages: [
        {
          data: [
            {
              id: '11',
              contactId: '1',
              contact: {
                id: '1',
                tagPreview: [{ id: '20', name: 'Old', color: null }],
                tagCount: 1,
              },
            },
            {
              id: '12',
              contactId: '2',
              contact: { id: '2', tagPreview: [], tagCount: 0 },
            },
          ],
        },
      ],
      pageParams: [undefined],
    });
  }

  function contactOf(queryClient: QueryClient, index: number) {
    const cached = queryClient.getQueryData<{
      pages: { data: { contact: { tagPreview: unknown[]; tagCount: number } }[] }[];
    }>(listKey);
    return cached?.pages[0].data[index].contact;
  }
  const tagsOf = (queryClient: QueryClient, index: number) =>
    contactOf(queryClient, index)?.tagPreview;

  it('adds the tag to rows of that contact only', async () => {
    mockedPost.mockReturnValue(new Promise(() => {}));
    const queryClient = createTestQueryClient();
    seedList(queryClient);
    queryClient.setQueryData(queryKeys.ws.contacts.detail('1000', '1'), fakeContact());
    const { result } = await renderHook(() => useAddContactTag('1000', '1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => {
      result.current.mutate(fakeTag('21', 'VIP'));
    });

    await waitFor(() => expect(tagsOf(queryClient, 0)).toHaveLength(2));
    expect(tagsOf(queryClient, 0)).toEqual([
      { id: '20', name: 'Old', color: null },
      { id: '21', name: 'VIP', color: '#FF0000' },
    ]);
    expect(contactOf(queryClient, 0)?.tagCount).toBe(2);
    expect(tagsOf(queryClient, 1)).toEqual([]);
    expect(contactOf(queryClient, 1)?.tagCount).toBe(0);
  });

  it('leaves conversation lists untouched when the contact detail is not cached', async () => {
    mockedPost.mockReturnValue(new Promise(() => {}));
    const queryClient = createTestQueryClient();
    seedList(queryClient);
    const { result } = await renderHook(() => useAddContactTag('1000', '1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => {
      result.current.mutate(fakeTag('21', 'VIP'));
    });

    await waitFor(() => expect(result.current.isPending).toBe(true));
    expect(tagsOf(queryClient, 0)).toEqual([{ id: '20', name: 'Old', color: null }]);
    expect(contactOf(queryClient, 0)?.tagCount).toBe(1);
  });

  it('rolls the list back when add fails', async () => {
    mockedPost.mockResolvedValue({ error: { message: 'boom' } });
    const queryClient = createTestQueryClient();
    seedList(queryClient);
    queryClient.setQueryData(queryKeys.ws.contacts.detail('1000', '1'), fakeContact());
    const { result } = await renderHook(() => useAddContactTag('1000', '1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => {
      result.current.mutate(fakeTag('21', 'VIP'));
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(tagsOf(queryClient, 0)).toEqual([{ id: '20', name: 'Old', color: null }]);
    expect(contactOf(queryClient, 0)?.tagCount).toBe(1);
  });

  it('removes the tag from that contact’s rows', async () => {
    mockedDelete.mockReturnValue(new Promise(() => {}));
    const queryClient = createTestQueryClient();
    seedList(queryClient);
    const { result } = await renderHook(() => useRemoveContactTag('1000', '1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => {
      result.current.mutate('20');
    });

    await waitFor(() => expect(tagsOf(queryClient, 0)).toEqual([]));
    expect(contactOf(queryClient, 0)?.tagCount).toBe(0);
  });

  it('rolls the list back when remove fails', async () => {
    mockedDelete.mockResolvedValue({ error: { message: 'boom' } });
    const queryClient = createTestQueryClient();
    seedList(queryClient);
    const { result } = await renderHook(() => useRemoveContactTag('1000', '1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => {
      result.current.mutate('20');
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(tagsOf(queryClient, 0)).toEqual([{ id: '20', name: 'Old', color: null }]);
    expect(contactOf(queryClient, 0)?.tagCount).toBe(1);
  });

  it('add settle invalidates every conversation list in the workspace, even without the contact', async () => {
    mockedPost.mockResolvedValue({ error: undefined });
    const queryClient = createTestQueryClient();
    seedList(queryClient);
    const unrelatedKey = queryKeys.ws.conversations.list('1000', { q: 'x' } as never);
    queryClient.setQueryData(unrelatedKey, {
      pages: [
        { data: [{ id: '13', contactId: '3', contact: { id: '3', tagPreview: [], tagCount: 0 } }] },
      ],
      pageParams: [undefined],
    });
    const { result } = await renderHook(() => useAddContactTag('1000', '1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => {
      result.current.mutate(fakeTag('21', 'VIP'));
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(queryClient.getQueryState(listKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(unrelatedKey)?.isInvalidated).toBe(true);
  });

  it('remove settle invalidates every conversation list in the workspace, even without the contact', async () => {
    mockedDelete.mockResolvedValue({ error: undefined });
    const queryClient = createTestQueryClient();
    seedList(queryClient);
    const unrelatedKey = queryKeys.ws.conversations.list('1000', { q: 'x' } as never);
    queryClient.setQueryData(unrelatedKey, {
      pages: [
        { data: [{ id: '13', contactId: '3', contact: { id: '3', tagPreview: [], tagCount: 0 } }] },
      ],
      pageParams: [undefined],
    });
    const { result } = await renderHook(() => useRemoveContactTag('1000', '1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => {
      result.current.mutate('20');
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(queryClient.getQueryState(listKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(unrelatedKey)?.isInvalidated).toBe(true);
  });

  it('leaves tagCount unchanged when removing a tag the cached detail does not contain', async () => {
    mockedDelete.mockReturnValue(new Promise(() => {}));
    const queryClient = createTestQueryClient();
    seedList(queryClient);
    queryClient.setQueryData(queryKeys.ws.contacts.detail('1000', '1'), fakeContact());
    const { result } = await renderHook(() => useRemoveContactTag('1000', '1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => {
      result.current.mutate('20');
    });

    await waitFor(() => expect(result.current.isPending).toBe(true));
    expect(contactOf(queryClient, 0)?.tagCount).toBe(1);
    expect(tagsOf(queryClient, 0)).toEqual([{ id: '20', name: 'Old', color: null }]);
  });

  it('leaves tagCount unchanged when adding an already-assigned tag', async () => {
    mockedPost.mockReturnValue(new Promise(() => {}));
    const queryClient = createTestQueryClient();
    seedList(queryClient);
    queryClient.setQueryData(
      queryKeys.ws.contacts.detail('1000', '1'),
      fakeContact({ tags: [fakeTag('20', 'Old')] }),
    );
    const { result } = await renderHook(() => useAddContactTag('1000', '1'), {
      wrapper: wrapper(queryClient),
    });

    act(() => {
      result.current.mutate(fakeTag('20', 'Old'));
    });

    await waitFor(() => expect(result.current.isPending).toBe(true));
    expect(contactOf(queryClient, 0)?.tagCount).toBe(1);
  });
});
