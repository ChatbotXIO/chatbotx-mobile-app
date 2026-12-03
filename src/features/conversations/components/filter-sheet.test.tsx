import type { BottomSheetModal } from '@gorhom/bottom-sheet';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';

import { setTagIds } from '@/features/contacts/lib/contact-filter';
import { useConversationFilters } from '@/features/conversations/stores/use-conversation-filters';
import { usePermissions, useWorkspaceMembersList } from '@/features/permissions/use-permissions';
import { initI18n } from '@/i18n';
import { useAuthStore } from '@/stores/use-auth-store';
import { useWorkspaceStore } from '@/stores/use-workspace-store';

import { FilterSheet } from './filter-sheet';

jest.mock('@/features/permissions/use-permissions', () => ({
  usePermissions: jest.fn(),
  useWorkspaceMembersList: jest.fn(),
}));

jest.mock('@/features/contacts/components/tag-filter-section', () => ({
  TagFilterSection: () => null,
}));

// Keep the real filter controls and store; replace only native sheet/portal plumbing.
jest.mock('@/components/ui/sheet', () => ({
  SheetModal: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@gorhom/bottom-sheet', () => ({
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  BottomSheetScrollView: require('react-native').ScrollView,
}));
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const mockedPermissions = usePermissions as jest.Mock;
const mockedMembers = useWorkspaceMembersList as jest.Mock;
const refetch = jest.fn();
const dismiss = jest.fn();
const sheetRef = { current: { dismiss } as unknown as BottomSheetModal };

const members = [
  { id: '11', userId: '101', user: { name: 'Kim', image: null } },
  { id: '12', userId: '202', user: { name: 'Alex', image: null } },
  { id: '13', userId: '9007199254740993', user: { name: 'Sam', image: null } },
];

beforeAll(() => {
  initI18n();
});

beforeEach(() => {
  useConversationFilters.setState({ contactFilterByWorkspace: {} });
  useConversationFilters.getState().reset();
  useWorkspaceStore.setState({ currentWorkspaceId: '1' });
  useAuthStore.getState().setSignedIn({
    id: '101',
    email: 'kim@example.com',
    name: 'Kim',
    mustChangePassword: false,
  });
  mockedMembers.mockReturnValue({ data: members });
  mockedPermissions.mockReturnValue({
    onlyAssignedContacts: false,
    isLoading: false,
    error: null,
    refetch,
  });
  dismiss.mockClear();
  refetch.mockClear();
});

afterEach(() => {
  useConversationFilters.setState({ contactFilterByWorkspace: {} });
  useConversationFilters.getState().reset();
  useWorkspaceStore.setState({ currentWorkspaceId: null });
  useAuthStore.getState().setSignedOut();
  jest.clearAllMocks();
});

function assignees() {
  return within(screen.getByTestId('assignee-filter-section'));
}

describe('FilterSheet assignee filter', () => {
  it('offers All, Mine, Unassigned and other workspace users without repeating the current user', async () => {
    await render(<FilterSheet sheetRef={sheetRef} />);

    for (const label of ['All', 'Mine', 'Unassigned', 'Alex', 'Sam']) {
      expect(assignees().getByRole('button', { name: label })).toBeTruthy();
    }
    expect(assignees().queryByText('Kim')).toBeNull();
    expect(assignees().getByRole('button', { name: 'All' })).toBeSelected();
    expect(mockedMembers).toHaveBeenCalledWith('1');
  });

  it('changes only the assignee and stores user IDs, including bigint IDs, rather than member IDs', async () => {
    const state = useConversationFilters.getState();
    state.setStatus(['unread']);
    state.setChannel('telegram');
    state.setKeyword('customer');
    state.setContactFilter('1', setTagIds(undefined, ['30']));
    await render(<FilterSheet sheetRef={sheetRef} />);

    for (const [label, value] of [
      ['Mine', '101'],
      ['Unassigned', 'unassigned'],
      ['Alex', '202'],
      ['Sam', '9007199254740993'],
      ['All', undefined],
    ]) {
      await fireEvent.press(assignees().getByRole('button', { name: label }));
      expect(useConversationFilters.getState().assignedId).toBe(value);
      expect(assignees().getByRole('button', { name: label })).toBeSelected();
    }
    expect(useConversationFilters.getState()).toMatchObject({
      status: ['unread'],
      channel: 'telegram',
      keyword: 'customer',
      contactFilterByWorkspace: { '1': setTagIds(undefined, ['30']) },
    });
  });

  it('Clear filters clears the assignee, keeps the sheet open, and preserves another workspace tag filter', async () => {
    const state = useConversationFilters.getState();
    state.setAssignedId('202');
    state.setContactFilter('1', setTagIds(undefined, ['30']));
    state.setContactFilter('2', setTagIds(undefined, ['40']));
    await render(<FilterSheet sheetRef={sheetRef} />);

    await fireEvent.press(screen.getByRole('button', { name: 'Clear filters' }));

    expect(useConversationFilters.getState().assignedId).toBeUndefined();
    expect(useConversationFilters.getState().contactFilterByWorkspace).toEqual({
      '2': setTagIds(undefined, ['40']),
    });
    expect(assignees().getByRole('button', { name: 'All' })).toBeSelected();
    expect(dismiss).not.toHaveBeenCalled();
  });

  it('reflects an assignee selected by the Mine shortcut in the shared store', async () => {
    await render(<FilterSheet sheetRef={sheetRef} />);
    await act(() => useConversationFilters.getState().setAssignedId('101'));
    expect(assignees().getByRole('button', { name: 'Mine' })).toBeSelected();
  });

  it('offers only a locked Mine selection to members restricted to assigned conversations', async () => {
    mockedPermissions.mockReturnValue({
      onlyAssignedContacts: true,
      isLoading: false,
      error: null,
      refetch,
    });
    useConversationFilters.getState().setAssignedId('202');
    await render(<FilterSheet sheetRef={sheetRef} />);

    expect(assignees().getByRole('button', { name: 'Mine' })).toBeDisabled();
    expect(assignees().getByRole('button', { name: 'Mine' })).toBeSelected();
    for (const label of ['All', 'Unassigned', 'Alex', 'Sam']) {
      expect(assignees().queryByText(label)).toBeNull();
    }
  });

  it('does not show assignee choices while permissions are loading', async () => {
    mockedPermissions.mockReturnValue({
      onlyAssignedContacts: true,
      isLoading: true,
      error: null,
      refetch,
    });
    await render(<FilterSheet sheetRef={sheetRef} />);
    expect(assignees().queryAllByRole('button')).toHaveLength(0);
  });

  it('offers a retry when permissions cannot be loaded, without showing assignee choices', async () => {
    mockedPermissions.mockReturnValue({
      onlyAssignedContacts: true,
      isLoading: false,
      error: new Error('offline'),
      refetch,
    });
    await render(<FilterSheet sheetRef={sheetRef} />);
    expect(assignees().queryByText('Unassigned')).toBeNull();
    expect(assignees().queryByText('Alex')).toBeNull();
    await fireEvent.press(assignees().getByRole('button', { name: 'Retry' }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
