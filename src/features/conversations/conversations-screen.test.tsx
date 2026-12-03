import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import type { PropsWithChildren, Ref } from 'react';

import ConversationsScreen from '@/app/(app)/(tabs)/conversations';
import { setTagIds } from '@/features/contacts/lib/contact-filter';
import { useWorkspaceStore } from '@/stores/use-workspace-store';

import { useConversationFilters } from './stores/use-conversation-filters';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@shopify/flash-list', () => ({
  FlashList: ({ ListEmptyComponent }: { ListEmptyComponent: React.ReactElement }) =>
    ListEmptyComponent,
}));
jest.mock('@gorhom/bottom-sheet', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { useImperativeHandle, useState } = require('react');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ScrollView, View } = require('react-native');

  return {
    BottomSheetScrollView: ScrollView,
    BottomSheetModal: ({
      children,
      ref,
    }: PropsWithChildren<{ ref: Ref<{ present: () => void; dismiss: () => void }> }>) => {
      const [isOpen, setIsOpen] = useState(false);
      useImperativeHandle(ref, () => ({
        present: () => setIsOpen(true),
        dismiss: () => setIsOpen(false),
      }));
      return isOpen ? <View testID="bottom-sheet">{children}</View> : null;
    },
  };
});
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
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
jest.mock('@/features/contacts/api/use-contact-tags', () => ({ useWorkspaceTags: () => ({}) }));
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

describe.each(['empty state', 'filter sheet'])('Clear filters in the %s', (source) => {
  async function clearFilters() {
    if (source === 'empty state') {
      await fireEvent.press(screen.getByRole('button', { name: 'Clear filters' }));
      return;
    }

    await fireEvent.press(screen.getByRole('button', { name: 'Filters' }));
    const sheet = screen.getByTestId('bottom-sheet');
    await fireEvent.press(within(sheet).getByRole('button', { name: 'Clear filters' }));
    await fireEvent.press(within(sheet).getByRole('button', { name: 'Done' }));
    expect(screen.queryByTestId('bottom-sheet')).toBeNull();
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

    await clearFilters();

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

    await clearFilters();
    await advanceSearchTime(1);
    expect(useConversationFilters.getState().keyword).toBe('');

    await fireEvent.changeText(screen.getByPlaceholderText('Search'), '  new keyword  ');
    await advanceSearchTime(349);
    expect(useConversationFilters.getState().keyword).toBe('');
    await advanceSearchTime(1);
    expect(useConversationFilters.getState().keyword).toBe('new keyword');
  });
});
