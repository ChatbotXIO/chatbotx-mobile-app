import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react-native';
import { act } from 'react';
import type { PropsWithChildren } from 'react';

import { apiClient } from '@/api/client';
import { queryKeys } from '@/api/query-keys';
import type { ContactDetail } from '@/features/contacts/api/use-contact-detail';

import { useBlockContact } from './use-contact-block';

jest.mock('@/api/client', () => ({ apiClient: { POST: jest.fn() } }));

const mockedPost = apiClient.POST as jest.Mock;

function fakeContact(id: string): ContactDetail {
  return { id, blockedAt: null, tags: [] } as unknown as ContactDetail;
}

function wrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: PropsWithChildren) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

describe('useBlockContact concurrency', () => {
  it("rolling back contact A's failed block keeps contact B's optimistic patch", async () => {
    const queryClient = new QueryClient({ defaultOptions: { mutations: { gcTime: Infinity } } });
    const keyA = queryKeys.ws.contacts.detail('ws-1', 'contact-a');
    const keyB = queryKeys.ws.contacts.detail('ws-1', 'contact-b');
    queryClient.setQueryData(keyA, fakeContact('contact-a'));
    queryClient.setQueryData(keyB, fakeContact('contact-b'));

    let rejectA: (value: { error: unknown }) => void = () => {};
    mockedPost.mockImplementation(
      (_path: string, options: { params: { path: { identifier: string } } }) =>
        options.params.path.identifier.includes('contact-a')
          ? new Promise((resolve) => {
              rejectA = resolve;
            })
          : new Promise(() => {}),
    );

    const { result } = await renderHook(() => useBlockContact('ws-1'), {
      wrapper: wrapper(queryClient),
    });

    await act(async () => {
      result.current.mutate('contact-a');
    });
    await act(async () => {
      result.current.mutate('contact-b');
    });
    await waitFor(() =>
      expect(queryClient.getQueryData<ContactDetail>(keyB)?.blockedAt).not.toBeNull(),
    );
    expect(queryClient.getQueryData<ContactDetail>(keyA)?.blockedAt).not.toBeNull();

    await act(async () => {
      rejectA({ error: { status: 500, message: 'boom' } });
    });

    await waitFor(() =>
      expect(queryClient.getQueryData<ContactDetail>(keyA)?.blockedAt).toBeNull(),
    );
    expect(queryClient.getQueryData<ContactDetail>(keyB)?.blockedAt).not.toBeNull();

    queryClient.clear();
    queryClient.unmount();
  });
});
