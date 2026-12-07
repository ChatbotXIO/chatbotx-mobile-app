import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';

import { apiClient } from '@/api/client';
import { ApiError } from '@/api/errors';
import { queryKeys } from '@/api/query-keys';

import { useUpdateContact } from './use-update-contact';

jest.mock('@/api/client', () => ({ apiClient: { PATCH: jest.fn() } }));
const patch = apiClient.PATCH as jest.Mock;
const clients: QueryClient[] = [];

afterEach(() => {
  patch.mockReset();
  clients.splice(0).forEach((client) => client.clear());
});

function setup() {
  const client = new QueryClient({ defaultOptions: { mutations: { gcTime: Infinity } } });
  clients.push(client);
  const detail = queryKeys.ws.contacts.detail('10', '101');
  const contacts = queryKeys.ws.contacts.list('10', {});
  const emptySearch = queryKeys.ws.contacts.list('10', { keyword: 'Kim' });
  const conversations = queryKeys.ws.conversations.list('10', { keyword: 'Kim' });
  const conversationDetail = queryKeys.ws.conversations.detail('10', '201');
  const otherWorkspace = queryKeys.ws.contacts.list('11', {});
  client.setQueryData(detail, { id: '101', firstName: 'Old' });
  for (const key of [contacts, emptySearch, conversations, otherWorkspace]) {
    client.setQueryData(key, { pages: [{ data: [] }], pageParams: [1] });
  }
  client.setQueryData(conversationDetail, { id: '201', contact: { id: '101', fullName: 'Old' } });
  function Wrapper({ children }: PropsWithChildren) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return {
    client,
    detail,
    related: [detail, contacts, emptySearch, conversations, conversationDetail],
    otherWorkspace,
    Wrapper,
  };
}

it('sends a merge PATCH, accepts 204, and invalidates lists even when the contact was absent', async () => {
  patch.mockResolvedValue({ data: undefined, error: undefined });
  const { client, related, otherWorkspace, Wrapper } = setup();
  const { result } = await renderHook(() => useUpdateContact('10', '101'), { wrapper: Wrapper });
  await act(async () => result.current.mutateAsync({ firstName: 'Kim', email: '' }));

  expect(patch).toHaveBeenCalledWith('/v1/contacts/{identifier}', {
    params: { path: { identifier: 'id:101' } },
    body: { firstName: 'Kim', email: '' },
  });
  related.forEach((key) => expect(client.getQueryState(key)?.isInvalidated).toBe(true));
  expect(client.getQueryState(otherWorkspace)?.isInvalidated).toBe(false);
});

it('keeps cached contact data when the API rejects the update', async () => {
  patch.mockResolvedValue({ error: { status: 403, code: 'FORBIDDEN', message: 'Forbidden' } });
  const { client, detail, related, Wrapper } = setup();
  const { result } = await renderHook(() => useUpdateContact('10', '101'), { wrapper: Wrapper });
  await act(() => result.current.mutate({ firstName: 'Kim' }));
  await waitFor(() => expect(result.current.isError).toBe(true));

  expect(result.current.error).toBeInstanceOf(ApiError);
  expect(client.getQueryData(detail)).toEqual({ id: '101', firstName: 'Old' });
  related.forEach((key) => expect(client.getQueryState(key)?.isInvalidated).toBe(false));
});

it('surfaces a network failure without changing the contact cache', async () => {
  patch.mockRejectedValue(new Error('Offline'));
  const { client, detail, Wrapper } = setup();
  const { result } = await renderHook(() => useUpdateContact('10', '101'), { wrapper: Wrapper });
  await act(() => result.current.mutate({ phoneNumber: '' }));
  await waitFor(() => expect(result.current.isError).toBe(true));
  expect(result.current.error?.message).toBe('Offline');
  expect(client.getQueryData(detail)).toEqual({ id: '101', firstName: 'Old' });
});
