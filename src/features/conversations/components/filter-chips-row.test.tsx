import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { initI18n } from '@/i18n';
import { useConversationFilters } from '@/features/conversations/stores/use-conversation-filters';
import { useAuthStore } from '@/stores/use-auth-store';

import { FilterChipsRow } from './filter-chips-row';

beforeAll(() => {
  initI18n();
});

afterEach(() => {
  useConversationFilters.getState().reset();
  useAuthStore.getState().setSignedOut();
});

describe('FilterChipsRow', () => {
  it.each(['202', 'unassigned'])(
    'does not mark All selected for assignee %s',
    async (assignedId) => {
      useConversationFilters.getState().setAssignedId(assignedId);
      await render(<FilterChipsRow />);
      expect(screen.getByRole('button', { name: 'All' }).props.accessibilityState).toMatchObject({
        selected: false,
      });
    },
  );

  it('Mine replaces a specific assignee and All clears it', async () => {
    useAuthStore.getState().setSignedIn({
      id: '101',
      email: 'kim@example.com',
      name: 'Kim',
      mustChangePassword: false,
    });
    useConversationFilters.getState().setAssignedId('202');
    await render(<FilterChipsRow />);

    await fireEvent.press(screen.getByRole('button', { name: 'Mine' }));
    expect(useConversationFilters.getState().assignedId).toBe('101');
    expect(screen.getByRole('button', { name: 'Mine' }).props.accessibilityState).toMatchObject({
      selected: true,
    });
    await fireEvent.press(screen.getByRole('button', { name: 'All' }));
    expect(useConversationFilters.getState().assignedId).toBeUndefined();
  });

  it('renders every quick-filter chip with "All" selected by default', async () => {
    await render(<FilterChipsRow />);

    for (const label of ['All', 'Unread', 'Mine', 'Bot handling', 'Following']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.getByRole('button', { name: 'All' }).props.accessibilityState).toMatchObject({
      selected: true,
    });
  });

  it('does not flex-grow, so it hugs its content instead of splitting the screen with the list', async () => {
    // RN's ScrollView base style is `flexGrow: 1`; inside the Inbox flex column that made the chips
    // row take half the screen (regression seen on device).
    await render(<FilterChipsRow />);

    const style = StyleSheet.flatten(screen.getByTestId('filter-chips-row').props.style);
    expect(style.flexGrow).toBe(0);
  });
});
