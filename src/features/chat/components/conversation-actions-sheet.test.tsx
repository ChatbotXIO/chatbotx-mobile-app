import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PropsWithChildren, Ref } from 'react';

import { apiClient } from '@/api/client';
import { queryKeys } from '@/api/query-keys';
import { ToastProvider } from '@/components/ui/toast';
import { initI18n } from '@/i18n';
import type { ConversationListItem } from '@/features/conversations/api/use-conversations-infinite';

import { ConversationActionsSheet } from './conversation-actions-sheet';

jest.mock('react-native-safe-area-context', () => {
  const actual = jest.requireActual('react-native-safe-area-context');
  return {
    ...actual,
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});

jest.mock('@/api/client', () => ({
  apiClient: {
    GET: jest.fn(),
    POST: jest.fn(),
    DELETE: jest.fn(),
  },
}));

jest.mock('@/api/auth-token', () => ({}));

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn() },
}));

const mockAssignmentPresent = jest.fn();
const mockAssignmentDismiss = jest.fn();

// Replace the native portal and worklet-backed list. The actions sheet starts open, while
// the nested list modal only shows content between present and dismiss calls.
jest.mock('@gorhom/bottom-sheet', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { FlatList, Pressable, TextInput, View } = require('react-native');
  const { forwardRef, isValidElement, useImperativeHandle, useState } =
    jest.requireActual<typeof import('react')>('react');
  const BottomSheetModal = forwardRef(function BottomSheetModal(
    { children }: PropsWithChildren,
    ref: Ref<{ present: () => void; dismiss: () => void }>,
  ) {
    const isAssignment = isValidElement(children) && children.type === FlatList;
    const [visible, setVisible] = useState(false);
    const dismiss = () => {
      if (isAssignment) mockAssignmentDismiss();
      setVisible(false);
    };
    useImperativeHandle(ref, () => ({
      present: () => {
        if (isAssignment) mockAssignmentPresent();
        setVisible(true);
      },
      dismiss,
    }));
    if (!isAssignment) return children;
    return visible ? (
      <View testID="assignment-modal">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Assignment backdrop"
          onPress={dismiss}
        />
        {children}
      </View>
    ) : null;
  });
  return {
    __esModule: true,
    default: View,
    BottomSheetBackdrop: View,
    BottomSheetFlatList: FlatList,
    BottomSheetModal,
    BottomSheetTextInput: TextInput,
    BottomSheetView: View,
  };
});

const mockedPost = apiClient.POST as jest.Mock;
const mockedGet = apiClient.GET as jest.Mock;

const activeQueryClients: QueryClient[] = [];

function createTestQueryClient(): QueryClient {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { gcTime: Infinity }, queries: { retry: false } },
  });
  activeQueryClients.push(queryClient);
  return queryClient;
}

beforeAll(() => {
  initI18n();
});

beforeEach(() => {
  mockAssignmentPresent.mockClear();
  mockAssignmentDismiss.mockClear();
  mockedPost.mockResolvedValue({ error: undefined });
  mockedGet.mockResolvedValue({ data: { data: [] }, error: undefined });
});

afterEach(() => {
  mockedPost.mockReset();
  mockedGet.mockReset();
  while (activeQueryClients.length > 0) {
    const queryClient = activeQueryClients.pop()!;
    queryClient.clear();
    queryClient.unmount();
  }
});

function fakeConversation(overrides: Partial<ConversationListItem> = {}): ConversationListItem {
  return {
    id: 'conv-1',
    contactId: 'contact-1',
    botEnabled: false,
    botResumeAt: null,
    archivedAt: null,
    followed: false,
    assignedUser: null,
    assignedInboxTeam: null,
    contact: { fullName: 'Jane Doe', avatar: null, blockedAt: null },
    ...overrides,
  } as unknown as ConversationListItem;
}

function wrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: PropsWithChildren) {
    return (
      <QueryClientProvider client={queryClient}>
        <ToastProvider>{children}</ToastProvider>
      </QueryClientProvider>
    );
  };
}

describe('ConversationActionsSheet', () => {
  it('calls enable-bot when the bot is off and the toggle is pressed', async () => {
    const queryClient = createTestQueryClient();
    await render(
      <ConversationActionsSheet
        workspaceId="ws-1"
        conversationId="conv-1"
        conversation={fakeConversation({ botEnabled: false })}
        onClose={() => {}}
      />,
      { wrapper: wrapper(queryClient) },
    );

    fireEvent.press(screen.getByText('Enable bot'));

    await waitFor(() =>
      expect(mockedPost).toHaveBeenCalledWith(
        '/v1/conversations/{id}/enable-bot',
        expect.objectContaining({ params: { path: { id: 'conv-1' } } }),
      ),
    );
  });

  it('calls disable-bot when the bot is on and the toggle is pressed', async () => {
    const queryClient = createTestQueryClient();
    await render(
      <ConversationActionsSheet
        workspaceId="ws-1"
        conversationId="conv-1"
        conversation={fakeConversation({ botEnabled: true })}
        onClose={() => {}}
      />,
      { wrapper: wrapper(queryClient) },
    );

    fireEvent.press(screen.getByText('Disable bot'));

    await waitFor(() =>
      expect(mockedPost).toHaveBeenCalledWith(
        '/v1/conversations/{id}/disable-bot',
        expect.objectContaining({ params: { path: { id: 'conv-1' } } }),
      ),
    );
  });

  it('omits the top-level Unassign row when the conversation has no assignee', async () => {
    const queryClient = createTestQueryClient();
    await render(
      <ConversationActionsSheet
        workspaceId="ws-1"
        conversationId="conv-1"
        conversation={fakeConversation()}
        onClose={() => {}}
      />,
      { wrapper: wrapper(queryClient) },
    );

    // `AssignmentSheet` (nested inside `ConversationActionsSheet`) lazy-mounts only after "Assign"
    // is pressed at least once (it fires its own ungated members-list query on mount) — press it
    // first so its own unconditional "Unassign" row in the member picker list is present, then
    // assert only the top-level sheet's conditional row appears/disappears here.
    fireEvent.press(screen.getByText('Assign'));
    await waitFor(() => expect(screen.getAllByText('Unassign')).toHaveLength(1));
  });

  it('shows the top-level Unassign row when the conversation has an assignee', async () => {
    const queryClient = createTestQueryClient();
    await render(
      <ConversationActionsSheet
        workspaceId="ws-1"
        conversationId="conv-1"
        conversation={fakeConversation({
          assignedUser: { name: 'Bob' } as ConversationListItem['assignedUser'],
        })}
        onClose={() => {}}
      />,
      { wrapper: wrapper(queryClient) },
    );

    fireEvent.press(screen.getByText('Assign'));
    await waitFor(() => expect(screen.getAllByText('Unassign')).toHaveLength(2));
  });

  it('does not fetch members or teams until Assign is pressed', async () => {
    const queryClient = createTestQueryClient();
    await render(
      <ConversationActionsSheet
        workspaceId="ws-1"
        conversationId="conv-1"
        conversation={fakeConversation()}
        onClose={() => {}}
      />,
      { wrapper: wrapper(queryClient) },
    );

    expect(mockedGet).not.toHaveBeenCalled();
    expect(mockAssignmentPresent).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByText('Assign'));
    await waitFor(() =>
      expect(mockedGet.mock.calls.map(([path]) => path)).toEqual(['/v1/members', '/v1/teams']),
    );
  });

  it('reopens after selecting a team or closing the backdrop, and reconciles assignment caches', async () => {
    const user = { id: '9007199254740993', name: 'Alex', image: null };
    const team = { id: user.id, name: 'Support', inboxTeamMembers: [] };
    mockedGet.mockImplementation(async (path: string) => ({
      data: {
        data: path === '/v1/teams' ? [team] : [{ id: '20', userId: user.id, user }],
        pageCount: 1,
      },
    }));
    const conversation = fakeConversation({
      id: '10',
      contactId: '11',
      assignedUserId: user.id,
      assignedUser: user,
    });
    const client = createTestQueryClient();
    const detailKey = queryKeys.ws.conversations.detail('1', '10');
    const allKey = queryKeys.ws.conversations.list('1', {});
    const userKey = queryKeys.ws.conversations.list('1', { assignedId: `u_${user.id}` });
    const teamKey = queryKeys.ws.conversations.list('1', { assignedId: `t_${team.id}` });
    const emptyKey = queryKeys.ws.conversations.list('1', { assignedId: 'unassigned' });
    const listData = (...items: ConversationListItem[]) => ({
      pages: [{ data: items }],
      pageParams: [undefined],
    });
    const rows = (key: readonly unknown[]) =>
      client.getQueryData<ReturnType<typeof listData>>(key)?.pages[0].data;
    client.setQueryData(detailKey, conversation);
    client.setQueryData(allKey, listData(conversation));
    client.setQueryData(userKey, listData(conversation));
    client.setQueryData(teamKey, listData());
    client.setQueryData(emptyKey, listData());

    await render(
      <ConversationActionsSheet
        workspaceId="1"
        conversationId="10"
        conversation={conversation}
        onClose={() => {}}
      />,
      { wrapper: wrapper(client) },
    );
    await fireEvent.press(screen.getByText('Assign'));
    expect(mockAssignmentPresent).toHaveBeenCalledTimes(1);
    await fireEvent.press(await screen.findByText('Support'));
    expect(mockAssignmentDismiss).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('assignment-modal')).toBeNull();
    const teamPatch = {
      assignedUserId: null,
      assignedUser: null,
      assignedInboxTeamId: team.id,
      assignedInboxTeam: team,
    };
    await waitFor(() => expect(client.getQueryData(detailKey)).toMatchObject(teamPatch));
    expect(rows(allKey)?.[0]).toMatchObject(teamPatch);
    expect(rows(userKey)).toEqual([]);
    expect(client.getQueryState(teamKey)?.isInvalidated).toBe(true);
    expect(client.getQueryState(emptyKey)?.isInvalidated).toBe(true);
    const confirmed = client.getQueryData<ConversationListItem>(detailKey)!;
    client.setQueryData(teamKey, listData(confirmed));

    await fireEvent.press(screen.getByText('Assign'));
    expect(mockAssignmentPresent).toHaveBeenCalledTimes(2);
    await fireEvent.press(within(screen.getByTestId('assignment-modal')).getByText('Alex'));
    expect(mockAssignmentDismiss).toHaveBeenCalledTimes(2);
    const userPatch = {
      assignedUserId: user.id,
      assignedUser: user,
      assignedInboxTeamId: null,
      assignedInboxTeam: null,
    };
    await waitFor(() => expect(client.getQueryData(detailKey)).toMatchObject(userPatch));
    expect(rows(allKey)?.[0]).toMatchObject(userPatch);
    expect(rows(teamKey)).toEqual([]);

    await fireEvent.press(screen.getByText('Assign'));
    expect(mockAssignmentPresent).toHaveBeenCalledTimes(3);
    await fireEvent.press(screen.getByRole('button', { name: 'Assignment backdrop' }));
    expect(mockAssignmentDismiss).toHaveBeenCalledTimes(3);
    expect(screen.queryByTestId('assignment-modal')).toBeNull();

    await fireEvent.press(screen.getByText('Assign'));
    expect(mockAssignmentPresent).toHaveBeenCalledTimes(4);
    await fireEvent.press(within(screen.getByTestId('assignment-modal')).getByText('Unassign'));
    const unassigned = {
      assignedUserId: null,
      assignedUser: null,
      assignedInboxTeamId: null,
      assignedInboxTeam: null,
    };
    await waitFor(() => expect(client.getQueryData(detailKey)).toMatchObject(unassigned));
    expect(rows(allKey)?.[0]).toMatchObject(unassigned);
    expect(
      mockedPost.mock.calls.map(([path, request]) => [
        path,
        request.params.path.id,
        request.body.assignedId,
      ]),
    ).toEqual([
      ['/v1/conversations/{id}/assign', '10', `t_${team.id}`],
      ['/v1/conversations/{id}/assign', '10', `u_${user.id}`],
      ['/v1/conversations/{id}/assign', '10', null],
    ]);
  });

  it('keeps the previous assignment and shows an error when team assignment fails', async () => {
    mockedGet.mockImplementation(async (path: string) => ({
      data: { data: path === '/v1/teams' ? [{ id: '20', name: 'Support' }] : [], pageCount: 1 },
    }));
    mockedPost.mockResolvedValue({ error: { status: 500 } });
    const client = createTestQueryClient();
    const conversation = fakeConversation({
      id: '10',
      contactId: '11',
      assignedUserId: '30',
      assignedUser: { id: '30', name: 'Alex', image: null },
    });
    const key = queryKeys.ws.conversations.detail('1', '10');
    const listKey = queryKeys.ws.conversations.list('1', { assignedId: 'u_30' });
    const before = { pages: [{ data: [conversation] }], pageParams: [undefined] };
    client.setQueryData(key, conversation);
    client.setQueryData(listKey, before);

    await render(
      <ConversationActionsSheet
        workspaceId="1"
        conversationId="10"
        conversation={conversation}
        onClose={() => {}}
      />,
      { wrapper: wrapper(client) },
    );
    await fireEvent.press(screen.getByText('Assign'));
    await fireEvent.press(await screen.findByText('Support'));

    expect(await screen.findByText('Something went wrong. Please try again.')).toBeOnTheScreen();
    expect(client.getQueryData(key)).toEqual(conversation);
    expect(client.getQueryData(listKey)).toEqual(before);
  });

  it('shows team loading and retries a transient error to the empty state', async () => {
    let rejectTeams!: (error: { status: number }) => void;
    const teamResponse = new Promise((resolve) => {
      rejectTeams = (error) => resolve({ error });
    });
    mockedGet.mockImplementation(async (path: string) =>
      path === '/v1/teams' ? teamResponse : { data: { data: [] } },
    );
    await render(
      <ConversationActionsSheet
        workspaceId="1"
        conversationId="10"
        conversation={fakeConversation({ id: '10', contactId: '11' })}
        onClose={() => {}}
      />,
      { wrapper: wrapper(createTestQueryClient()) },
    );
    await fireEvent.press(screen.getByText('Assign'));
    expect(screen.getByLabelText('Loading…')).toBeOnTheScreen();
    await act(async () => rejectTeams({ status: 500 }));
    const retry = await screen.findByRole('button', { name: 'Retry' });
    mockedGet.mockResolvedValue({ data: { data: [], pageCount: 0 } });
    await fireEvent.press(retry);
    expect(await screen.findByText('No teams')).toBeOnTheScreen();
  });

  it.each([403, 404])(
    'hides teams on HTTP %s and keeps user assignment available',
    async (status) => {
      const user = { id: '30', name: 'Alex', image: null };
      mockedGet.mockImplementation(async (path: string) =>
        path === '/v1/teams'
          ? { error: { status } }
          : { data: { data: [{ id: '20', userId: user.id, user }] } },
      );
      const client = createTestQueryClient();
      await render(
        <ConversationActionsSheet
          workspaceId="1"
          conversationId="10"
          conversation={fakeConversation({ id: '10', contactId: '11' })}
          onClose={() => {}}
        />,
        { wrapper: wrapper(client) },
      );
      await fireEvent.press(screen.getByText('Assign'));
      expect(await screen.findByText('Alex')).toBeOnTheScreen();
      await waitFor(() => expect(screen.queryByText('TEAMS')).toBeNull());
      expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    },
  );

  it('offers block and delete without a Coming soon badge', async () => {
    const queryClient = createTestQueryClient();
    await render(
      <ConversationActionsSheet
        workspaceId="ws-1"
        conversationId="conv-1"
        conversation={fakeConversation()}
        onClose={() => {}}
      />,
      { wrapper: wrapper(queryClient) },
    );

    expect(screen.queryByText('Coming soon')).toBeNull();
    expect(screen.getByText('Block contact')).toBeTruthy();
    expect(screen.getByText('Delete contact')).toBeTruthy();
  });

  it('omits send flow and saved replies list items when their callbacks are not passed', async () => {
    const queryClient = createTestQueryClient();
    await render(
      <ConversationActionsSheet
        workspaceId="ws-1"
        conversationId="conv-1"
        conversation={fakeConversation()}
        onClose={() => {}}
      />,
      { wrapper: wrapper(queryClient) },
    );

    expect(screen.queryByText('Send flow')).toBeNull();
    expect(screen.queryByText('Saved replies')).toBeNull();
  });

  it('renders send flow and saved replies when their callbacks are passed', async () => {
    const queryClient = createTestQueryClient();
    await render(
      <ConversationActionsSheet
        workspaceId="ws-1"
        conversationId="conv-1"
        conversation={fakeConversation()}
        onClose={() => {}}
        onSendFlow={() => {}}
        onSavedReplies={() => {}}
      />,
      { wrapper: wrapper(queryClient) },
    );

    expect(screen.getByText('Send flow')).toBeTruthy();
    expect(screen.getByText('Saved replies')).toBeTruthy();
  });
});
