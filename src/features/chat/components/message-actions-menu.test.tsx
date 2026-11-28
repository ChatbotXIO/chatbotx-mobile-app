import { fireEvent, render, screen } from '@testing-library/react-native';
import type { PropsWithChildren, Ref } from 'react';

import { initI18n } from '@/i18n';
import type { Message } from '@/features/chat/api/use-messages-infinite';

import { MessageActionsMenu } from './message-actions-menu';

// `Sheet` wraps a gorhom BottomSheet, which needs native/portal setup unavailable under Jest —
// stub it to a pass-through that renders its children.
jest.mock('@gorhom/bottom-sheet', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { forwardRef } = require('react');
  const BottomSheet = forwardRef(function BottomSheet(
    { children }: PropsWithChildren,
    _ref: Ref<unknown>,
  ) {
    return children;
  });
  return {
    __esModule: true,
    default: BottomSheet,
    BottomSheetView: ({ children }: PropsWithChildren) => children,
  };
});

jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

beforeAll(() => {
  initI18n();
});

function fakeMessage(overrides: Record<string, unknown> = {}): Message {
  return {
    id: 'm-1',
    clientId: 'c-1',
    createdAt: '2026-01-01T12:00:00.000Z',
    text: 'Hello',
    contentType: 'text',
    senderType: 'user',
    deletedAt: null,
    sendError: null,
    attachments: [],
    ...overrides,
  } as unknown as Message;
}

function renderMenu(message: Message, isWindowClosed = false, onResend = jest.fn()) {
  return render(
    <MessageActionsMenu
      message={message}
      isWindowClosed={isWindowClosed}
      onEdit={jest.fn()}
      onReply={jest.fn()}
      onDelete={jest.fn()}
      onLike={jest.fn()}
      onHide={jest.fn()}
      onEditAndResend={jest.fn()}
      onResend={onResend}
    />,
  );
}

describe('MessageActionsMenu resend', () => {
  it('shows Resend for a server row with sendError and calls onResend when pressed', async () => {
    const onResend = jest.fn();
    const message = fakeMessage({ sendError: 'Provider said no' });
    await renderMenu(message, false, onResend);

    fireEvent.press(screen.getByText('Resend'));
    expect(onResend).toHaveBeenCalledWith(message);
  });

  it.each([
    ['no sendError', {}, false],
    ['a deleted row', { sendError: 'x', deletedAt: '2026-01-02T00:00:00.000Z' }, false],
    [
      'an optimistic failed row',
      { sendError: 'x', __optimisticStatus: 'failed', __optimisticError: 'network' },
      false,
    ],
    ['a closed messaging window', { sendError: 'x' }, true],
  ])('hides Resend for %s', async (_label, overrides, isWindowClosed) => {
    await renderMenu(fakeMessage(overrides), isWindowClosed);
    expect(screen.queryByText('Resend')).toBeNull();
  });
});
