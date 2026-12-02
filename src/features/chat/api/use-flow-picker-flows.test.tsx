import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';

import { apiClient } from '@/api/client';

import { useFlowPickerFlows } from './use-flow-picker-flows';

jest.mock('@/api/client', () => ({
  apiClient: { GET: jest.fn() },
}));

const get = apiClient.GET as jest.Mock;

function flow(id: string, overrides: Record<string, unknown> = {}) {
  return { id, name: id, active: true, enableInInbox: true, ...overrides };
}

function mockApi({
  flows = [] as unknown[],
  templates = [{ integrationWhatsapp: { id: 'integ-1' } }] as unknown[],
  templatesError = undefined as unknown,
} = {}) {
  get.mockImplementation(async (path: string) => {
    if (path === '/v1/whatsapp/templates') {
      return templatesError
        ? { data: undefined, error: templatesError }
        : { data: templates, error: undefined };
    }
    return { data: { data: flows, pageCount: 1 }, error: undefined };
  });
}

function setup() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, retry: false } },
  });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { queryClient, wrapper };
}

const callsTo = (path: string) => get.mock.calls.filter(([p]) => p === path);

describe('useFlowPickerFlows', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('lists unscoped flows without touching templates when the window is open', async () => {
    mockApi({ flows: [flow('a')] });
    const { wrapper } = setup();

    const { result } = await renderHook(() => useFlowPickerFlows('ws'), { wrapper });
    await waitFor(() => expect(result.current.flows).toHaveLength(1));

    expect(callsTo('/v1/whatsapp/templates')).toHaveLength(0);
    expect(callsTo('/v1/flows')).toHaveLength(1);
    expect(callsTo('/v1/flows')[0][1].params.query).not.toHaveProperty('startType');
  });

  const WA_OPTIONS = ['whatsappTemplate', 'whatsappTemplateFlow'] as const;

  it('scopes WhatsApp flows by the served integration id without loading templates', async () => {
    mockApi({ flows: [flow('a')] });
    const { wrapper } = setup();

    const { result } = await renderHook(
      () =>
        useFlowPickerFlows('ws', {
          sendOptions: WA_OPTIONS,
          integrationWhatsappId: 'integ-7',
          inboxId: 'inbox-1',
        }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.flows).toHaveLength(1));

    expect(callsTo('/v1/whatsapp/templates')).toHaveLength(0);
    expect(callsTo('/v1/flows')[0][1].params.query).toMatchObject({
      startType: 'sendWaTemplateMessage',
      integrationWhatsappId: 'integ-7',
    });
  });

  it('falls back to the inbox templates for the integration id on an older backend', async () => {
    mockApi({ flows: [flow('a')] });
    const { wrapper } = setup();

    const { result } = await renderHook(
      () => useFlowPickerFlows('ws', { sendOptions: WA_OPTIONS, inboxId: 'inbox-1' }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.flows).toHaveLength(1));

    expect(callsTo('/v1/whatsapp/templates')[0][1]).toEqual({
      params: { query: { inboxId: 'inbox-1', status: 'APPROVED' } },
    });
    expect(callsTo('/v1/flows')[0][1].params.query).toMatchObject({
      startType: 'sendWaTemplateMessage',
      integrationWhatsappId: 'integ-1',
    });
  });

  it('scopes Messenger to Messenger-template flows with no integration id', async () => {
    mockApi({ flows: [flow('a')] });
    const { wrapper } = setup();

    const { result } = await renderHook(
      () => useFlowPickerFlows('ws', { sendOptions: ['messengerTemplateFlow'] }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.flows).toHaveLength(1));

    const query = callsTo('/v1/flows')[0][1].params.query;
    expect(query).toMatchObject({ startType: 'sendMessengerTemplateMessage' });
    expect(query).not.toHaveProperty('integrationWhatsappId');
    expect(callsTo('/v1/whatsapp/templates')).toHaveLength(0);
  });

  it('lists nothing and skips the flows call when the channel allows no flow', async () => {
    mockApi();
    const { wrapper } = setup();

    const { result } = await renderHook(
      () => useFlowPickerFlows('ws', { sendOptions: ['whatsappTemplate'] }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.flows).toEqual([]);
    expect(callsTo('/v1/flows')).toHaveLength(0);
  });

  it('returns no flows when the fallback finds no approved templates', async () => {
    mockApi({ templates: [] });
    const { wrapper } = setup();

    const { result } = await renderHook(
      () => useFlowPickerFlows('ws', { sendOptions: WA_OPTIONS, inboxId: 'inbox-1' }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.flows).toEqual([]);
    expect(callsTo('/v1/flows')).toHaveLength(0);
  });

  it('surfaces a templates error from the fallback and does not fetch flows', async () => {
    mockApi({ templatesError: { message: 'boom' } });
    const { wrapper } = setup();

    const { result } = await renderHook(
      () => useFlowPickerFlows('ws', { sendOptions: WA_OPTIONS, inboxId: 'inbox-1' }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.error).toBeTruthy());

    expect(result.current.flows).toEqual([]);
    expect(callsTo('/v1/flows')).toHaveLength(0);
  });

  it('drops inactive and inbox-disabled flows', async () => {
    mockApi({
      flows: [flow('ok'), flow('off', { active: false }), flow('hidden', { enableInInbox: false })],
    });
    const { wrapper } = setup();

    const { result } = await renderHook(() => useFlowPickerFlows('ws'), { wrapper });
    await waitFor(() => expect(result.current.flows).toHaveLength(1));

    expect(result.current.flows[0].id).toBe('ok');
  });
});
