import { onlineManager } from '@tanstack/react-query';
import * as Notifications from 'expo-notifications';

import { apiClient } from '@/api/client';
import { queryKeys } from '@/api/query-keys';
import { brand } from '@/config/brand';
import { useConversationFilters } from '@/features/conversations/stores/use-conversation-filters';
import { applyWorkspaceSwitch } from '@/features/workspaces/api/switch-workspace';
import { workspacesQueryOptions } from '@/features/workspaces/api/use-workspaces';
import { initNotificationTapHandling } from '@/lib/notification-tap';
import { queryClient } from '@/lib/query-client';
import { useAuthStore } from '@/stores/use-auth-store';
import { parseTenant, useTenantStore } from '@/stores/use-tenant-store';
import { useWorkspaceStore } from '@/stores/use-workspace-store';

const mockPush = jest.fn();
let mockListener: ((response: unknown) => void) | undefined;

jest.mock('expo-router', () => ({
  router: { push: (...args: unknown[]) => mockPush(...args) },
}));

jest.mock('expo-notifications', () => ({
  getLastNotificationResponseAsync: jest.fn(() => Promise.resolve(null)),
  addNotificationResponseReceivedListener: jest.fn((listener: (response: unknown) => void) => {
    mockListener = listener;
    return { remove: jest.fn() };
  }),
}));

jest.mock('@/api/client', () => ({ apiClient: { GET: jest.fn() } }));

const CURRENT = '1';
const OTHER = '2';
const THIRD = '3';
const CONVERSATION = '101';
const USER = { id: '1001', email: 'a@b.test', name: null, mustChangePassword: false };
const CONVERSATION_LIST_KEY = queryKeys.ws.conversations.list(CURRENT, {});

const getMock = apiClient.GET as jest.Mock;
const workspace = (id: string) => ({ id, name: `Workspace ${id}`, logo: null, brandColor: '#123' });
const listOf = (...ids: string[]) => ({ data: { workspaces: ids.map(workspace) } });

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

const responseOf = (data: Record<string, string> | null) => ({
  notification: { request: { content: { data } } },
});
function sendTap(data: Record<string, string> | null) {
  mockListener?.(responseOf(data));
}
async function tap(data: Record<string, string> | null) {
  sendTap(data);
  await settle();
}

/** The next list request is answered when the test says so. */
function holdList() {
  let resolveList: (answer: unknown) => void = () => {};
  getMock.mockReturnValueOnce(new Promise((resolve) => (resolveList = resolve)));
  return async (answer: unknown) => {
    resolveList(answer);
    await settle();
  };
}

function expectOpened(conversationId: string, workspaceId: string) {
  expect(useWorkspaceStore.getState().currentWorkspaceId).toBe(workspaceId);
  expect(mockPush.mock.calls).toEqual([
    [{ pathname: '/(app)/conversations/[conversationId]', params: { conversationId } }],
  ]);
}
function expectIgnored() {
  expect(useWorkspaceStore.getState().currentWorkspaceId).toBe(CURRENT);
  expect(mockPush).not.toHaveBeenCalled();
}

describe('notification tap handling', () => {
  let dispose: () => void;

  beforeEach(() => {
    mockPush.mockClear();
    getMock.mockReset().mockResolvedValue(listOf(CURRENT, OTHER));
    queryClient.clear();
    useAuthStore.setState({ status: 'signed-in', user: USER });
    useWorkspaceStore.setState({ currentWorkspaceId: CURRENT });
    useConversationFilters.getState().reset();
    queryClient.setQueryData(CONVERSATION_LIST_KEY, { pages: [] });
    dispose = initNotificationTapHandling();
  });

  afterEach(async () => {
    dispose();
    queryClient.clear();
    onlineManager.setOnline(true);
    jest.restoreAllMocks();
    await useTenantStore.getState().setTenant(null);
  });

  it('switches workspace with full cleanup when tapped from another listed workspace', async () => {
    useConversationFilters.getState().setAssignedId('1002');

    await tap({ workspaceId: OTHER, conversationId: CONVERSATION });

    expect(getMock).toHaveBeenCalledWith('/v1/me/workspaces');
    expect(queryClient.getQueryData(CONVERSATION_LIST_KEY)).toBeUndefined();
    expect(useConversationFilters.getState().assignedId).toBeUndefined();
    expectOpened(CONVERSATION, OTHER);
  });

  it('opens the same workspace at once, keeping the cache and without a request', () => {
    sendTap({ workspaceId: CURRENT, conversationId: CONVERSATION });

    expectOpened(CONVERSATION, CURRENT);
    expect(queryClient.getQueryData(CONVERSATION_LIST_KEY)).toBeDefined();
    expect(getMock).not.toHaveBeenCalled();
  });

  it('opens at once without a workspaceId', () => {
    sendTap({ conversationId: CONVERSATION });

    expectOpened(CONVERSATION, CURRENT);
    expect(getMock).not.toHaveBeenCalled();
  });

  it.each([{ workspaceId: OTHER }, null])('does nothing without a conversationId', async (data) => {
    await tap(data);
    expectIgnored();
  });

  it('does nothing when not signed in', async () => {
    useAuthStore.setState({ status: 'signed-out', user: null });
    await tap({ workspaceId: OTHER, conversationId: CONVERSATION });
    expectIgnored();
    expect(getMock).not.toHaveBeenCalled();
  });

  it('ignores a workspace the server no longer lists, even if the cache still has it', async () => {
    queryClient.setQueryData(queryKeys.workspaces(), [workspace(CURRENT), workspace(OTHER)]);
    getMock.mockResolvedValue(listOf(CURRENT));

    await tap({ workspaceId: OTHER, conversationId: CONVERSATION });

    expectIgnored();
    expect(queryClient.getQueryData(CONVERSATION_LIST_KEY)).toBeDefined();
  });

  it('ignores the tap when the list cannot be loaded, even if the cache has it', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    queryClient.setQueryData(queryKeys.workspaces(), [workspace(CURRENT), workspace(OTHER)]);
    getMock.mockResolvedValue({ error: { code: 'NOT_FOUND', status: 404 } });

    await tap({ workspaceId: OTHER, conversationId: CONVERSATION });

    expectIgnored();
    expect(warn).toHaveBeenCalled();
  });

  it('asks the server even when the cache is dated in the future', async () => {
    queryClient.setQueryData(queryKeys.workspaces(), [workspace(CURRENT), workspace(OTHER)], {
      updatedAt: Date.now() + 3_600_000,
    });
    getMock.mockResolvedValue(listOf(CURRENT));

    await tap({ workspaceId: OTHER, conversationId: CONVERSATION });

    expect(getMock).toHaveBeenCalledTimes(1);
    expectIgnored();
  });

  it('asks the server even when a list request is paused as offline', async () => {
    onlineManager.setOnline(false);
    const paused = queryClient.fetchQuery(workspacesQueryOptions).catch(() => 'cancelled');
    expect(getMock).not.toHaveBeenCalled();

    await tap({ workspaceId: OTHER, conversationId: CONVERSATION });

    expectOpened(CONVERSATION, OTHER);
    expect(await paused).toBe('cancelled');
  });

  describe('while the list loads', () => {
    it.each([
      ['the user signs out', () => useAuthStore.getState().setSignedOut()],
      ['another user signs in', () => useAuthStore.getState().setSignedIn({ ...USER, id: '1003' })],
      ['the handler is disposed', () => dispose()],
    ])('drops the tap when %s', async (_name, change) => {
      const answer = holdList();
      await tap({ workspaceId: OTHER, conversationId: CONVERSATION });
      expect(getMock).toHaveBeenCalledTimes(1);

      change();
      await answer(listOf(CURRENT, OTHER));

      expectIgnored();
    });

    it('drops the tap when the whitelabel changed', async () => {
      jest.replaceProperty(brand, 'tenantMode', 'shared');
      await useTenantStore.getState().setTenant(parseTenant({ origin: 'https://acme.test' }));
      const answer = holdList();
      await tap({ workspaceId: OTHER, conversationId: CONVERSATION });

      await useTenantStore.getState().setTenant(parseTenant({ origin: 'https://beta.test' }));
      await answer(listOf(CURRENT, OTHER));

      expectIgnored();
    });

    it('drops the tap when the user picked another workspace', async () => {
      const answer = holdList();
      await tap({ workspaceId: OTHER, conversationId: CONVERSATION });

      applyWorkspaceSwitch(queryClient, THIRD);
      await answer(listOf(CURRENT, OTHER, THIRD));

      expect(useWorkspaceStore.getState().currentWorkspaceId).toBe(THIRD);
      expect(mockPush).not.toHaveBeenCalled();
    });

    it('opens the conversation when the user picked the workspace of the tap', async () => {
      const answer = holdList();
      await tap({ workspaceId: OTHER, conversationId: CONVERSATION });

      applyWorkspaceSwitch(queryClient, OTHER);
      await answer(listOf(CURRENT, OTHER));

      expectOpened(CONVERSATION, OTHER);
    });

    it('a newer tap on the current workspace wins', async () => {
      const answer = holdList();
      await tap({ workspaceId: OTHER, conversationId: CONVERSATION });

      await tap({ workspaceId: CURRENT, conversationId: '102' });
      await answer(listOf(CURRENT, OTHER));

      expectOpened('102', CURRENT);
    });

    it('a newer tap on a third workspace wins', async () => {
      jest.spyOn(console, 'warn').mockImplementation(() => {});
      const answer = holdList();
      await tap({ workspaceId: OTHER, conversationId: CONVERSATION });

      getMock.mockResolvedValue(listOf(CURRENT, OTHER, THIRD));
      await tap({ workspaceId: THIRD, conversationId: '103' });
      await answer(listOf(CURRENT, OTHER));

      expectOpened('103', THIRD);
    });
  });

  describe('when the app was launched by a tap', () => {
    async function launch() {
      dispose();
      (Notifications.getLastNotificationResponseAsync as jest.Mock).mockResolvedValueOnce(
        responseOf({ workspaceId: OTHER, conversationId: CONVERSATION }),
      );
      dispose = initNotificationTapHandling();
      await settle();
    }

    it('opens a listed workspace', async () => {
      await launch();
      expectOpened(CONVERSATION, OTHER);
    });

    it('is dropped after a newer tap', async () => {
      const answer = holdList();
      await launch();
      expect(getMock).toHaveBeenCalledTimes(1);

      await tap({ workspaceId: CURRENT, conversationId: '102' });
      await answer(listOf(CURRENT, OTHER));

      expectOpened('102', CURRENT);
    });

    it('is dropped once disposed', async () => {
      const answer = holdList();
      await launch();
      expect(getMock).toHaveBeenCalledTimes(1);

      dispose();
      await answer(listOf(CURRENT, OTHER));

      expectIgnored();
    });
  });
});
