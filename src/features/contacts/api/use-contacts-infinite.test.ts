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

    const { result } = await renderHook(() => useContactsInfinite('1', { keyword: '' }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.hasNextPage).toBe(false);
    queryClient.clear();
  });

  it('sends contactFilter as a tags condition only when tags are selected', async () => {
    const mockedGet = apiClient.GET as jest.Mock;
    mockedGet.mockReset();
    mockedGet.mockResolvedValue({ data: { data: [], pageCount: 1 }, error: undefined });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: PropsWithChildren) =>
      createElement(QueryClientProvider, { client: queryClient }, children);
    const contactFilter = {
      operator: 'and' as const,
      conditions: [{ field: 'tags' as const, operator: 'in' as const, value: ['7', '9'] }],
    };

    const { result } = await renderHook(
      () => useContactsInfinite('1', { keyword: 'Nguyen Van', contactFilter }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const [, options] = mockedGet.mock.calls[0];
    expect(options.params.query.contactFilter).toEqual(contactFilter);
    expect(options.params.query.keyword).toBe('Nguyen Van');

    mockedGet.mockClear();
    const { result: plain } = await renderHook(() => useContactsInfinite('2', { keyword: '' }), {
      wrapper,
    });
    await waitFor(() => expect(plain.current.isSuccess).toBe(true));
    expect(mockedGet.mock.calls[0][1].params.query.contactFilter).toBeUndefined();
    queryClient.clear();
  });
});
