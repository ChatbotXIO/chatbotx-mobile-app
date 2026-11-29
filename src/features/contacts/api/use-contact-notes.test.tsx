import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react-native';
import { act } from 'react';
import type { PropsWithChildren } from 'react';

import { apiClient } from '@/api/client';
import { queryKeys } from '@/api/query-keys';
import type { ContactDetail } from '@/features/contacts/api/use-contact-detail';

import { useContactNoteMutations, type ContactNote } from './use-contact-notes';

jest.mock('@/api/client', () => ({
  apiClient: { POST: jest.fn(), PUT: jest.fn(), DELETE: jest.fn() },
}));

const mocks = apiClient as unknown as Record<'POST' | 'PUT' | 'DELETE', jest.Mock>;

afterEach(() => Object.values(mocks).forEach((mock) => mock.mockReset()));

const detailKey = queryKeys.ws.contacts.detail('ws-1', 'c-1');

function fakeNote(id: string, text: string): ContactNote {
  return {
    id,
    text,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    contactId: 'c-1',
    createdById: 'u-1',
  } as unknown as ContactNote;
}

function setup(notes: ContactNote[] = []) {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { gcTime: Infinity } } });
  queryClient.setQueryData(detailKey, {
    id: 'c-1',
    contactNotes: notes,
  } as unknown as ContactDetail);
  const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
  function Wrapper({ children }: PropsWithChildren) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  }
  const cachedNotes = () => queryClient.getQueryData<ContactDetail>(detailKey)?.contactNotes;
  return { queryClient, invalidate, cachedNotes, Wrapper };
}

describe('useContactNoteMutations', () => {
  it('creates a note when the cached detail has no contactNotes array', async () => {
    const created = fakeNote('n-1', 'hello');
    mocks.POST.mockResolvedValue({ data: created, error: undefined });
    const { queryClient, cachedNotes, Wrapper } = setup();
    queryClient.setQueryData(detailKey, { id: 'c-1' } as unknown as ContactDetail);
    const { result } = await renderHook(() => useContactNoteMutations('ws-1', 'c-1'), {
      wrapper: Wrapper,
    });

    act(() => result.current.create.mutate('hello'));

    await waitFor(() => expect(result.current.create.isSuccess).toBe(true));
    expect(cachedNotes()).toEqual([created]);
  });

  it('creates a note and prepends it to the cache without refetching', async () => {
    const created = fakeNote('n-2', 'hello');
    mocks.POST.mockResolvedValue({ data: created, error: undefined });
    const { queryClient, invalidate, cachedNotes, Wrapper } = setup([fakeNote('n-1', 'old')]);
    const { result } = await renderHook(() => useContactNoteMutations('ws-1', 'c-1'), {
      wrapper: Wrapper,
    });

    act(() => result.current.create.mutate('hello'));

    await waitFor(() => expect(result.current.create.isSuccess).toBe(true));
    expect(mocks.POST).toHaveBeenCalledWith('/v1/contacts/{identifier}/notes', {
      params: { path: { identifier: 'id:c-1' } },
      body: { text: 'hello' },
    });
    expect(cachedNotes()?.map((n) => n.id)).toEqual(['n-2', 'n-1']);
    expect(invalidate).not.toHaveBeenCalled();
    queryClient.clear();
  });

  it('updates a note and replaces it in the cache', async () => {
    mocks.PUT.mockResolvedValue({ data: fakeNote('n-1', 'edited'), error: undefined });
    const { queryClient, invalidate, cachedNotes, Wrapper } = setup([fakeNote('n-1', 'old')]);
    const { result } = await renderHook(() => useContactNoteMutations('ws-1', 'c-1'), {
      wrapper: Wrapper,
    });

    act(() => result.current.update.mutate({ noteId: 'n-1', text: 'edited' }));

    await waitFor(() => expect(result.current.update.isSuccess).toBe(true));
    expect(mocks.PUT).toHaveBeenCalledWith('/v1/contacts/{identifier}/notes/{noteId}', {
      params: { path: { identifier: 'id:c-1', noteId: 'n-1' } },
      body: { text: 'edited' },
    });
    expect(cachedNotes()?.map((n) => n.text)).toEqual(['edited']);
    expect(invalidate).not.toHaveBeenCalled();
    queryClient.clear();
  });

  it('deletes a note and removes it from the cache', async () => {
    mocks.DELETE.mockResolvedValue({ data: undefined, error: undefined });
    const { queryClient, cachedNotes, Wrapper } = setup([
      fakeNote('n-1', 'a'),
      fakeNote('n-2', 'b'),
    ]);
    const { result } = await renderHook(() => useContactNoteMutations('ws-1', 'c-1'), {
      wrapper: Wrapper,
    });

    act(() => result.current.remove.mutate('n-1'));

    await waitFor(() => expect(result.current.remove.isSuccess).toBe(true));
    expect(mocks.DELETE).toHaveBeenCalledWith('/v1/contacts/{identifier}/notes/{noteId}', {
      params: { path: { identifier: 'id:c-1', noteId: 'n-1' } },
    });
    expect(cachedNotes()?.map((n) => n.id)).toEqual(['n-2']);
    queryClient.clear();
  });

  it('restores the note when delete fails', async () => {
    mocks.DELETE.mockResolvedValue({ data: undefined, error: { status: 500, message: 'x' } });
    const { queryClient, cachedNotes, Wrapper } = setup([fakeNote('n-1', 'a')]);
    const { result } = await renderHook(() => useContactNoteMutations('ws-1', 'c-1'), {
      wrapper: Wrapper,
    });

    act(() => result.current.remove.mutate('n-1'));

    await waitFor(() => expect(result.current.remove.isError).toBe(true));
    expect(cachedNotes()?.map((n) => n.id)).toEqual(['n-1']);
    queryClient.clear();
  });
});
