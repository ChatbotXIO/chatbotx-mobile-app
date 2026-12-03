import { act, fireEvent, render, screen } from '@testing-library/react-native';

import ConversationsScreen from '@/app/(app)/(tabs)/conversations';
import { setTagIds } from '@/features/contacts/lib/contact-filter';
import { useWorkspaceStore } from '@/stores/use-workspace-store';

import { useConversationFilters } from './stores/use-conversation-filters';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@shopify/flash-list', () => ({
  FlashList: ({ ListEmptyComponent }: { ListEmptyComponent: React.ReactElement }) =>
    ListEmptyComponent,
}));
jest.mock('react-native-reanimated', () => ({
  ...jest.requireActual('react-native-reanimated'),
  Extrapolation: { CLAMP: 'clamp' },
}));
jest.mock('@/components/ui/toast', () => ({ useToast: () => jest.fn() }));
jest.mock('@/features/conversations/components/assignment-sheet', () => ({
  AssignmentSheet: () => null,
}));
jest.mock('@/features/conversations/components/conversation-actions-sheet', () => ({
  ConversationActionsSheet: () => null,
}));
jest.mock('@/features/conversations/components/filter-sheet', () => ({ FilterSheet: () => null }));
jest.mock('@/features/workspaces/components/workspace-switcher-sheet', () => ({
  WorkspaceSwitcherSheet: () => null,
}));
jest.mock('@/features/permissions/use-permissions', () => ({ usePermissions: () => ({}) }));
jest.mock('@/features/workspaces/api/use-workspaces', () => ({ useWorkspaces: () => ({}) }));
jest.mock('@/features/conversations/api/use-conversations-infinite', () => ({
  useConversationsInfinite: () => ({ data: { pages: [{ data: [], nextCursor: null }] } }),
}));
jest.mock('@/features/conversations/api/use-conversation-actions', () => ({
  useArchiveConversations: jest.fn(),
  useAssignConversations: jest.fn(),
  useDisableBot: jest.fn(),
  useEnableBot: jest.fn(),
  useMarkConversationRead: jest.fn(),
  useMarkConversationUnread: jest.fn(),
  useUnarchiveConversations: jest.fn(),
}));

beforeEach(() => {
  jest.useFakeTimers();
  useWorkspaceStore.getState().setCurrentWorkspaceId('1');
});

afterEach(() => {
  jest.useRealTimers();
  useWorkspaceStore.getState().setCurrentWorkspaceId(null);
  useConversationFilters.setState({ contactFilterByWorkspace: {} });
  useConversationFilters.getState().reset();
});

function advanceSearchTime(ms: number) {
  return act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

it('clears the search input, keyword, and filters for the current workspace', async () => {
  const { setContactFilter } = useConversationFilters.getState();
  setContactFilter('1', setTagIds(undefined, ['10']));
  const otherWorkspaceFilter = setTagIds(undefined, ['20']);
  setContactFilter('2', otherWorkspaceFilter);

  await render(<ConversationsScreen />);
  await fireEvent.changeText(screen.getByPlaceholderText('Search'), 'old keyword');
  await advanceSearchTime(350);
  expect(useConversationFilters.getState().keyword).toBe('old keyword');

  await fireEvent.press(screen.getByRole('button', { name: 'Clear filters' }));

  expect(useConversationFilters.getState().keyword).toBe('');
  expect(useConversationFilters.getState().contactFilterByWorkspace).toEqual({
    '2': otherWorkspaceFilter,
  });
  expect(screen.getByPlaceholderText('Search')).toHaveDisplayValue('');
});

it('cancels a pending search and debounces new text after clearing filters', async () => {
  useConversationFilters.getState().setChannel('whatsapp');
  await render(<ConversationsScreen />);
  await fireEvent.changeText(screen.getByPlaceholderText('Search'), 'pending keyword');
  await advanceSearchTime(349);
  expect(useConversationFilters.getState().keyword).toBe('');

  await fireEvent.press(screen.getByRole('button', { name: 'Clear filters' }));
  await advanceSearchTime(1);
  expect(useConversationFilters.getState().keyword).toBe('');

  await fireEvent.changeText(screen.getByPlaceholderText('Search'), '  new keyword  ');
  await advanceSearchTime(349);
  expect(useConversationFilters.getState().keyword).toBe('');
  await advanceSearchTime(1);
  expect(useConversationFilters.getState().keyword).toBe('new keyword');
});
