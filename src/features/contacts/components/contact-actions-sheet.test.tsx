import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { router } from 'expo-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PropsWithChildren } from 'react';

import { apiClient } from '@/api/client';
import { ToastProvider } from '@/components/ui/toast';
import { initI18n } from '@/i18n';
import type { ContactDetail } from '@/features/contacts/api/use-contact-detail';

import { ContactActionsSheet } from './contact-actions-sheet';

let mockCanEditContact = true;
const mockPresentEditor = jest.fn();
let mockDismissEditor: (() => void) | undefined;
jest.mock('@/features/contacts/api/use-contact-edit-permissions', () => ({
  useContactEditPermissions: () => ({
    canEditContact: mockCanEditContact,
    canEditEmailAndPhone: true,
  }),
}));
jest.mock('@/features/contacts/components/contact-editor-sheet', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { useImperativeHandle } = require('react');
  return {
    ContactEditorSheet: ({ sheetRef, onDismiss }: { sheetRef: unknown; onDismiss: () => void }) => {
      useImperativeHandle(sheetRef, () => ({ present: mockPresentEditor }));
      mockDismissEditor = onDismiss;
      return null;
    },
  };
});

jest.mock('react-native-safe-area-context', () => {
  const actual = jest.requireActual('react-native-safe-area-context');
  return {
    ...actual,
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});

jest.mock('@/features/contacts/components/custom-field-editor-sheet', () => ({
  CustomFieldEditorSheet: () => null,
}));
jest.mock('@/features/contacts/components/tag-picker-sheet', () => ({
  TagPickerSheet: () => null,
}));
jest.mock('@/features/sequences/components/sequence-picker-sheet', () => ({
  SequencePickerSheet: () => null,
}));
jest.mock('@/features/conversations/components/assignment-sheet', () => ({
  AssignmentSheet: () => null,
}));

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

const mockFetch = jest.fn();
global.fetch = mockFetch as unknown as typeof fetch;

// `BottomSheetFlatList` needs the reanimated worklets babel plugin (see the matching comment in
// conversation-actions-sheet.test.tsx) — stub to a plain FlatList. `BottomSheetModal` (used by
// the nested `CustomFieldEditorSheet`'s editor sheet, via our own `SheetModal` wrapper) renders
// through `@gorhom/portal`'s `PortalProvider`, which this RNTL setup can't resolve — nothing in
// this file exercises that editor modal, so stub it to a no-op that renders nothing.
jest.mock('@gorhom/bottom-sheet', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { FlatList, ScrollView, TextInput, View } = require('react-native');
  return {
    __esModule: true,
    default: View,
    BottomSheetBackdrop: View,
    BottomSheetFlatList: FlatList,
    BottomSheetScrollView: ScrollView,
    BottomSheetModal: () => null,
    BottomSheetTextInput: TextInput,
    BottomSheetView: View,
  };
});

const mockedPost = apiClient.POST as jest.Mock;
const mockedGet = apiClient.GET as jest.Mock;
const mockedDelete = apiClient.DELETE as jest.Mock;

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
  mockCanEditContact = true;
  mockPresentEditor.mockReset();
  mockDismissEditor = undefined;
  mockedPost.mockResolvedValue({ error: undefined });
  mockedGet.mockResolvedValue({ data: { data: [] }, error: undefined });
  mockFetch.mockResolvedValue({ ok: true, json: async () => ({}) });
});

afterEach(() => {
  mockedPost.mockReset();
  mockedGet.mockReset();
  mockFetch.mockReset();
  while (activeQueryClients.length > 0) {
    const queryClient = activeQueryClients.pop()!;
    queryClient.clear();
    queryClient.unmount();
  }
});

function fakeContact(overrides: Partial<ContactDetail> = {}): ContactDetail {
  return {
    id: 'contact-1',
    fullName: 'Jane Doe',
    email: null,
    phoneNumber: null,
    avatar: null,
    blockedAt: null,
    tags: [],
    customFields: [],
    contactNotes: [],
    contactsOnSequences: [],
    ...overrides,
  } as unknown as ContactDetail;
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

describe('ContactActionsSheet', () => {
  it('opens the editor on the first tap and opens it again after dismissal', async () => {
    const queryClient = createTestQueryClient();
    const onClose = jest.fn();
    await render(
      <ContactActionsSheet
        workspaceId="10"
        contact={fakeContact({ id: '101' })}
        onClose={onClose}
      />,
      { wrapper: wrapper(queryClient) },
    );
    await fireEvent.press(screen.getByText('Edit contact'));
    expect(mockPresentEditor).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    // A real modal calls onDismiss after the closing animation.
    await act(() => mockDismissEditor?.());
    await fireEvent.press(screen.getByText('Edit contact'));
    expect(mockPresentEditor).toHaveBeenCalledTimes(2);
  });

  it('hides Edit contact while the member cannot edit', async () => {
    mockCanEditContact = false;
    const queryClient = createTestQueryClient();
    await render(
      <ContactActionsSheet
        workspaceId="10"
        contact={fakeContact({ id: '101' })}
        onClose={() => {}}
      />,
      { wrapper: wrapper(queryClient) },
    );
    expect(screen.queryByText('Edit contact')).toBeNull();
  });

  it('omits the Message row when no conversationId is passed', async () => {
    const queryClient = createTestQueryClient();
    await render(
      <ContactActionsSheet workspaceId="ws-1" contact={fakeContact()} onClose={() => {}} />,
      { wrapper: wrapper(queryClient) },
    );

    expect(screen.queryByText('Message')).toBeNull();
  });

  it('renders the Message row when a conversationId is passed', async () => {
    const queryClient = createTestQueryClient();
    await render(
      <ContactActionsSheet
        workspaceId="ws-1"
        contact={fakeContact()}
        conversationId="conv-1"
        onClose={() => {}}
      />,
      { wrapper: wrapper(queryClient) },
    );

    expect(screen.getByText('Message')).toBeTruthy();
  });

  it('offers block and delete without a Coming soon badge', async () => {
    const queryClient = createTestQueryClient();
    await render(
      <ContactActionsSheet workspaceId="ws-1" contact={fakeContact()} onClose={() => {}} />,
      { wrapper: wrapper(queryClient) },
    );

    expect(screen.queryByText('Coming soon')).toBeNull();
    expect(screen.getByText('Block contact')).toBeTruthy();
    expect(screen.getByText('Delete contact')).toBeTruthy();
  });
  it('calls onDeleted (not router.back) after the user confirms deletion', async () => {
    const queryClient = createTestQueryClient();
    mockedDelete.mockResolvedValue({ data: {}, error: undefined });
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const onDeleted = jest.fn();
    const onClose = jest.fn();
    await render(
      <ContactActionsSheet
        workspaceId="ws-1"
        contact={fakeContact()}
        onClose={onClose}
        onDeleted={onDeleted}
      />,
      { wrapper: wrapper(queryClient) },
    );

    fireEvent.press(screen.getByText('Delete contact'));
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(onDeleted).not.toHaveBeenCalled();

    const buttons = alertSpy.mock.calls[0][2] ?? [];
    buttons.find((button) => button.style === 'destructive')?.onPress?.();

    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(router.back).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });
});
