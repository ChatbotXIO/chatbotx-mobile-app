import type { BottomSheetModal } from '@gorhom/bottom-sheet';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { createRef, type PropsWithChildren } from 'react';

import { apiClient } from '@/api/client';
import { ToastProvider } from '@/components/ui/toast';
import type { ContactDetail } from '@/features/contacts/api/use-contact-detail';
import { initI18n } from '@/i18n';

import { ContactEditorSheet } from './contact-editor-sheet';

let mockPermissions = { canEditContact: true, canEditEmailAndPhone: true };
const mockDismiss = jest.fn();
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/api/client', () => ({ apiClient: { PATCH: jest.fn() } }));
jest.mock('@/features/contacts/api/use-contact-edit-permissions', () => ({
  useContactEditPermissions: () => mockPermissions,
}));
jest.mock('@gorhom/bottom-sheet', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ScrollView, TextInput } = require('react-native');
  return { BottomSheetScrollView: ScrollView, BottomSheetTextInput: TextInput };
});
jest.mock('@/components/ui/sheet', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { forwardRef, useImperativeHandle } = require('react');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { View, Text } = require('react-native');
  return {
    SheetModal: forwardRef(function MockSheet({ children }: PropsWithChildren, ref: unknown) {
      useImperativeHandle(ref, () => ({ dismiss: mockDismiss }));
      return <View>{children}</View>;
    }),
    SheetHeader: ({ title }: { title: string }) => <Text>{title}</Text>,
  };
});

const patch = apiClient.PATCH as jest.Mock;
const clients: QueryClient[] = [];
beforeAll(() => {
  initI18n();
});
beforeEach(() => {
  mockPermissions = { canEditContact: true, canEditEmailAndPhone: true };
  patch.mockResolvedValue({ data: undefined, error: undefined });
  mockDismiss.mockReset();
});
afterEach(() => {
  patch.mockReset();
  clients.splice(0).forEach((client) => client.clear());
});

const contact = {
  id: '101',
  firstName: 'Jane',
  lastName: 'Doe',
  email: 'jane@example.com',
  phoneNumber: '+358401234567',
} as ContactDetail;

async function setup() {
  const client = new QueryClient({ defaultOptions: { mutations: { gcTime: Infinity } } });
  clients.push(client);
  function Wrapper({ children }: PropsWithChildren) {
    return (
      <QueryClientProvider client={client}>
        <ToastProvider>{children}</ToastProvider>
      </QueryClientProvider>
    );
  }
  const props = {
    sheetRef: createRef<BottomSheetModal>(),
    workspaceId: '10',
    contact,
    onDismiss: jest.fn(),
  };
  return { ...(await render(<ContactEditorSheet {...props} />, { wrapper: Wrapper })), props };
}

it('prefills fields and disables saving when unchanged or changed only by whitespace', async () => {
  await setup();
  expect(screen.getByLabelText('First name').props.value).toBe('Jane');
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  await fireEvent.changeText(screen.getByLabelText('First name'), ' Jane ');
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  expect(patch).not.toHaveBeenCalled();
});

it('saves only changed fields, trims them, and prevents duplicate submissions', async () => {
  await setup();
  await fireEvent.changeText(screen.getByLabelText('First name'), ' Kim ');
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(mockDismiss).toHaveBeenCalledTimes(1));
  expect(patch).toHaveBeenCalledTimes(1);
  expect(patch.mock.calls[0][1].body).toEqual({ firstName: 'Kim' });
});

it('sends an empty string to clear an email', async () => {
  await setup();
  await fireEvent.changeText(screen.getByLabelText('Email'), '');
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(mockDismiss).toHaveBeenCalled());
  expect(patch.mock.calls[0][1].body).toEqual({ email: '' });
});

it.each(['', '   '])('sends an empty string to clear a phone number from %j', async (value) => {
  await setup();
  await fireEvent.changeText(screen.getByLabelText('Phone'), value);
  const save = screen.getByRole('button', { name: 'Save' });
  expect(save).not.toBeDisabled();
  await fireEvent.press(save);
  await waitFor(() => expect(mockDismiss).toHaveBeenCalledTimes(1));
  expect(patch).toHaveBeenCalledWith(
    '/v1/contacts/{identifier}',
    expect.objectContaining({
      body: { phoneNumber: '' },
    }),
  );
});

it('keeps Save disabled while a request is pending', async () => {
  let finish: (response: object) => void = () => {};
  patch.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await setup();
  await fireEvent.changeText(screen.getByLabelText('First name'), 'Kim');
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled());
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  expect(patch).toHaveBeenCalledTimes(1);
  await act(() => finish({ error: undefined }));
  await waitFor(() => expect(mockDismiss).toHaveBeenCalledTimes(1));
});

it('starts a new editing session with the saved values', async () => {
  const first = await setup();
  await fireEvent.changeText(screen.getByLabelText('First name'), 'Unsaved');
  await first.unmount();
  await setup();
  expect(screen.getByLabelText('First name').props.value).toBe('Jane');
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
});

it.each([
  ['Email', 'invalid'],
  ['Phone', 'letters'],
  ['Phone', '------'],
])('rejects invalid %s input %s', async (label, text) => {
  await setup();
  await fireEvent.changeText(screen.getByLabelText(label), text);
  const save = screen.getByRole('button', { name: 'Save' });
  expect(save).toBeDisabled();
  await fireEvent.press(save);
  expect(patch).not.toHaveBeenCalled();
});

it('hides masked PII and never includes it in a name update', async () => {
  mockPermissions.canEditEmailAndPhone = false;
  await setup();
  expect(screen.queryByLabelText('Email')).toBeNull();
  expect(screen.queryByLabelText('Phone')).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('Last name'), 'Ho');
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(mockDismiss).toHaveBeenCalled());
  expect(patch.mock.calls[0][1].body).toEqual({ lastName: 'Ho' });
});

it('preserves input after failure and allows retry', async () => {
  patch.mockRejectedValueOnce(new Error('Offline'));
  await setup();
  await fireEvent.changeText(screen.getByLabelText('First name'), 'Kim');
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(screen.getByText('Something went wrong. Please try again.')).toBeTruthy(),
  );
  expect(mockDismiss).not.toHaveBeenCalled();
  expect(screen.getByLabelText('First name').props.value).toBe('Kim');
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(mockDismiss).toHaveBeenCalledTimes(1));
  expect(patch).toHaveBeenCalledTimes(2);
});

it('prevents saving if contact access is revoked while the editor is open', async () => {
  const { rerender, props } = await setup();
  await fireEvent.changeText(screen.getByLabelText('First name'), 'Kim');
  mockPermissions = { canEditContact: false, canEditEmailAndPhone: false };
  await rerender(<ContactEditorSheet {...props} />);
  expect(screen.queryByLabelText('First name')).toBeNull();
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  expect(patch).not.toHaveBeenCalled();
});

it('drops pending PII changes when email and phone permission is revoked', async () => {
  const { rerender, props } = await setup();
  await fireEvent.changeText(screen.getByLabelText('Email'), 'new@example.com');
  mockPermissions = { canEditContact: true, canEditEmailAndPhone: false };
  await rerender(<ContactEditorSheet {...props} />);
  expect(screen.queryByLabelText('Email')).toBeNull();
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  await fireEvent.changeText(screen.getByLabelText('First name'), 'Kim');
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(mockDismiss).toHaveBeenCalled());
  expect(patch.mock.calls[0][1].body).toEqual({ firstName: 'Kim' });
});
