import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react-native';
import { createElement, type PropsWithChildren } from 'react';

import { apiClient } from '@/api/client';

import { flattenContactPages, useContactsInfinite } from './use-contacts-infinite';

jest.mock('@/api/client', () => ({ apiClient: { GET: jest.fn() } }));

type Pages = Parameters<typeof flattenContactPages>[0];

const page = (...ids: string[]) => ({ data: ids.map((id) => ({ id })), pageCount: 2 });

describe('flattenContactPages', () => {
  it('returns an empty list for undefined pages', () => {
    expect(flattenContactPages(undefined)).toEqual([]);
  });

  it('drops a contact that shifted onto a second page', () => {
    const pages = [page('a', 'b'), page('b', 'c')] as unknown as Pages;

    expect(flattenContactPages(pages).map((contact) => contact.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('useContactsInfinite', () => {
  it('reports no next page when the last page is empty even if pageCount says more', async () => {
    jest
      .mocked(apiClient.GET as jest.Mock)
      .mockResolvedValue({ data: { data: [], pageCount: 5 }, error: undefined });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: PropsWithChildren) =>
      createElement(QueryClientProvider, { client: queryClient }, children);

    const { result } = await renderHook(() => useContactsInfinite('ws-1', ''), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.hasNextPage).toBe(false);
    queryClient.clear();
  });
});
