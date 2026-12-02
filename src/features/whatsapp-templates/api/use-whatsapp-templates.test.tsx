import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';

import { apiClient } from '@/api/client';
import { ApiError } from '@/api/errors';
import { queryKeys } from '@/api/query-keys';
import {
  useApprovedWhatsappTemplates,
  useSendWhatsappTemplate,
  useWhatsappTemplateDetail,
} from './use-whatsapp-templates';

jest.mock('@/api/client', () => ({
  apiClient: { GET: jest.fn(), POST: jest.fn() },
}));

function setup() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, retry: false } },
  });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { queryClient, wrapper };
}

describe('whatsapp template hooks', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('lists approved templates for the inbox', async () => {
    (apiClient.GET as jest.Mock).mockResolvedValue({ data: [], error: undefined });
    const { wrapper } = setup();

    const { result } = await renderHook(() => useApprovedWhatsappTemplates('ws', 'inbox-1'), {
      wrapper,
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(apiClient.GET).toHaveBeenCalledWith('/v1/whatsapp/templates', {
      params: { query: { inboxId: 'inbox-1', status: 'APPROVED' } },
    });
  });

  it('skips the list request when there is no inbox', async () => {
    const { wrapper } = setup();

    await renderHook(() => useApprovedWhatsappTemplates('ws', null), { wrapper });

    expect(apiClient.GET).not.toHaveBeenCalled();
  });

  it('skips the detail request when no template is selected', async () => {
    const { wrapper } = setup();

    await renderHook(() => useWhatsappTemplateDetail('ws', null), { wrapper });

    expect(apiClient.GET).not.toHaveBeenCalled();
  });

  it('fetches the detail for a selected template', async () => {
    (apiClient.GET as jest.Mock).mockResolvedValue({
      data: { parameters: [] },
      error: undefined,
    });
    const { wrapper } = setup();

    const { result } = await renderHook(() => useWhatsappTemplateDetail('ws', 't1'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(apiClient.GET).toHaveBeenCalledWith('/v1/whatsapp/templates/{id}', {
      params: { path: { id: 't1' } },
    });
  });

  it('posts the template body and refreshes the message list', async () => {
    (apiClient.POST as jest.Mock).mockResolvedValue({ error: undefined });
    const { queryClient, wrapper } = setup();
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useSendWhatsappTemplate('ws', 'c1'), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({
        templateId: 't1',
        inboxId: 'inbox-1',
        templateParams: { '1': 'Ann' },
      });
    });

    expect(apiClient.POST).toHaveBeenCalledWith(
      '/v1/conversations/{conversationId}/whatsapp-template',
      {
        params: { path: { conversationId: 'c1' } },
        body: { templateId: 't1', inboxId: 'inbox-1', templateParams: { '1': 'Ann' } },
      },
    );
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: queryKeys.ws.messages.list('ws', 'c1'),
    });
  });

  it('omits templateParams when none are given', async () => {
    (apiClient.POST as jest.Mock).mockResolvedValue({ error: undefined });
    const { wrapper } = setup();

    const { result } = await renderHook(() => useSendWhatsappTemplate('ws', 'c1'), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ templateId: 't1', inboxId: 'inbox-1' });
    });

    expect((apiClient.POST as jest.Mock).mock.calls[0][1].body).toEqual({
      templateId: 't1',
      inboxId: 'inbox-1',
    });
  });

  it('throws an ApiError when the server rejects the send', async () => {
    (apiClient.POST as jest.Mock).mockResolvedValue({
      error: { code: 'unprocessable', message: 'bad' },
    });
    const { wrapper } = setup();

    const { result } = await renderHook(() => useSendWhatsappTemplate('ws', 'c1'), { wrapper });
    await expect(
      act(async () => {
        await result.current.mutateAsync({ templateId: 't1', inboxId: 'inbox-1' });
      }),
    ).rejects.toBeInstanceOf(ApiError);
  });

  it.each([
    ['workspace', '', 'inbox-1'],
    ['inbox', 'ws-1', ''],
  ])('makes no API call for an empty %s id', async (_name, workspaceId, inboxId) => {
    const { wrapper } = setup();

    const { result } = await renderHook(() => useApprovedWhatsappTemplates(workspaceId, inboxId), {
      wrapper,
    });

    expect(result.current.fetchStatus).toBe('idle');
    expect(apiClient.GET).not.toHaveBeenCalled();
  });
});
