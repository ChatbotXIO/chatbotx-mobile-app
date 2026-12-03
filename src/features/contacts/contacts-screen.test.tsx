import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { RefreshControlProps } from 'react-native';

import { apiClient } from '@/api/client';
import ContactsScreen from '@/app/(app)/(tabs)/contacts';
import { setTagIds, type ContactFilter } from '@/features/contacts/lib/contact-filter';
import { useWorkspaceStore } from '@/stores/use-workspace-store';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@shopify/flash-list', () => ({
  FlashList: jest.requireActual('react-native').FlatList,
}));
jest.mock('react-native/Libraries/Components/RefreshControl/RefreshControl', () => ({
  __esModule: true,
  default: (props: RefreshControlProps) => {
    const { View } = jest.requireActual('react-native');
    return <View {...props} testID="refresh-control" />;
  },
}));
jest.mock('@/api/client', () => ({ apiClient: { GET: jest.fn() } }));
jest.mock('@/features/permissions/use-permissions', () => ({
  usePermissions: () => ({ canSeeEmailAndPhone: true }),
}));
jest.mock('@/features/contacts/components/contact-actions-sheet', () => ({
  ContactActionsSheet: () => null,
}));
jest.mock('@/features/contacts/components/contact-filter-sheet', () => {
  const { Pressable, Text } = jest.requireActual('react-native');
  return {
    ContactFilterSheet: ({
      onChange,
    }: {
      onChange: (filter: ContactFilter | undefined) => void;
    }) => (
      <Pressable accessibilityRole="button" onPress={() => onChange(mockTagFilter)}>
        <Text>Apply tag filter</Text>
      </Pressable>
    ),
  };
});

const mockTagFilter = setTagIds(undefined, ['20']);
const mockedGet = apiClient.GET as jest.Mock;
const emptyResponse = { data: { data: [], pageCount: 0, totalCount: 0 } };
const searchPlaceholder = 'Search name, email, phone';
const contact = {
  id: '10',
  fullName: 'Jane Doe',
  email: null,
  phoneNumber: null,
  avatar: null,
  contactInboxes: [],
  tags: [],
};

let queryClient: QueryClient;

beforeEach(() => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, retry: false } },
  });
  useWorkspaceStore.getState().setCurrentWorkspaceId('1');
});

afterEach(() => {
  queryClient.clear();
  mockedGet.mockReset();
  useWorkspaceStore.getState().setCurrentWorkspaceId(null);
});

function renderContacts() {
  return render(
    <QueryClientProvider client={queryClient}>
      <ContactsScreen />
    </QueryClientProvider>,
  );
}

function refreshControl() {
  return screen.getByTestId('refresh-control');
}

it('refreshes an empty list and renders a contact returned by the refresh', async () => {
  mockedGet.mockResolvedValueOnce(emptyResponse).mockResolvedValueOnce({
    data: { data: [contact], pageCount: 1, totalCount: 1 },
  });

  await renderContacts();
  expect(await screen.findByText('No contacts')).toBeOnTheScreen();

  await fireEvent(refreshControl(), 'refresh');

  expect(await screen.findByText('Jane Doe')).toBeOnTheScreen();
  expect(mockedGet).toHaveBeenCalledTimes(2);
  expect(screen.queryByText('No contacts')).toBeNull();
});

it('stops refreshing when the search still returns an empty list', async () => {
  mockedGet.mockResolvedValue(emptyResponse);
  await renderContacts();
  await fireEvent.changeText(screen.getByPlaceholderText(searchPlaceholder), 'Jane');
  expect(await screen.findByText('No contacts match your search')).toBeOnTheScreen();

  let resolveRefresh!: () => void;
  mockedGet.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveRefresh = () => resolve(emptyResponse);
      }),
  );
  await fireEvent(refreshControl(), 'refresh');
  await waitFor(() => expect(refreshControl().props.refreshing).toBe(true));

  await act(async () => resolveRefresh());

  await waitFor(() => expect(refreshControl().props.refreshing).toBe(false));
  expect(screen.getByText('No contacts match your search')).toBeOnTheScreen();
});

it('refreshes with the active search and tag filter and keeps the filtered empty message', async () => {
  mockedGet.mockResolvedValue(emptyResponse);
  await renderContacts();
  await fireEvent.changeText(screen.getByPlaceholderText(searchPlaceholder), 'Jane');
  await screen.findByText('No contacts match your search');
  await fireEvent.press(screen.getByRole('button', { name: 'Apply tag filter' }));
  expect(await screen.findByText('No contacts match your filters')).toBeOnTheScreen();
  mockedGet.mockClear();

  await fireEvent(refreshControl(), 'refresh');

  expect(mockedGet).toHaveBeenCalledTimes(1);
  expect(mockedGet).toHaveBeenCalledWith('/v1/contacts', {
    params: { query: expect.objectContaining({ keyword: 'Jane', contactFilter: mockTagFilter }) },
  });
  await waitFor(() => expect(refreshControl().props.refreshing).toBe(false));
  expect(screen.getByPlaceholderText(searchPlaceholder)).toHaveDisplayValue('Jane');
  expect(screen.getByText('No contacts match your filters')).toBeOnTheScreen();
});
