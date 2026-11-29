import type { Message } from '@/features/chat/api/use-messages-infinite';

import {
  canResendMessage,
  DELIVERY_FAILED_ERROR_KIND,
  isWindowClosedSendError,
  resolveSendStatus,
} from './send-status';

function message(overrides: Record<string, unknown> = {}): Message {
  return {
    id: 'm-1',
    clientId: 'c-1',
    senderType: 'user',
    type: 'message',
    sendError: null,
    attachments: [],
    ...overrides,
  } as unknown as Message;
}

describe('resolveSendStatus', () => {
  it('is sending while the create request is in flight', () => {
    expect(resolveSendStatus(message({ __optimisticStatus: 'pending' }), false)).toEqual({
      status: 'sending',
    });
  });

  it('stays sending after the server accepted the request until the channel answers', () => {
    expect(resolveSendStatus(message(), true)).toEqual({ status: 'sending' });
  });

  it('is sent once the channel answered without an error', () => {
    expect(resolveSendStatus(message(), false)).toEqual({ status: 'sent' });
  });

  it('is a retryable failure for a local row the server removed', () => {
    const removed = message({
      __optimisticStatus: 'failed',
      __optimisticError: DELIVERY_FAILED_ERROR_KIND,
    });
    expect(resolveSendStatus(removed, false)).toEqual({
      status: 'failed',
      retryable: true,
      errorKind: DELIVERY_FAILED_ERROR_KIND,
    });
  });

  it('shows the channel error of a server row without offering a duplicate-creating retry', () => {
    const rejected = message({ sendError: 'Outside of allowed window' });
    expect(resolveSendStatus(rejected, true)).toEqual({
      status: 'failed',
      retryable: false,
      errorText: 'Outside of allowed window',
      resendable: true,
    });
  });
});

describe('isWindowClosedSendError', () => {
  it.each([
    'whatsapp_messaging_window_closed',
    'tiktok_messaging_window_closed',
    'messenger_human_agent_window_expired',
    'messagingWindowClosed',
  ])('matches %s', (code) => {
    expect(isWindowClosedSendError(code)).toBe(true);
  });

  it('ignores other errors', () => {
    expect(isWindowClosedSendError('rate_limited')).toBe(false);
    expect(isWindowClosedSendError(null)).toBe(false);
  });

  it('makes an optimistic window-closed failure non-retryable', () => {
    expect(
      resolveSendStatus(
        message({ __optimisticStatus: 'failed', __optimisticError: 'messagingWindowClosed' }),
        false,
      ),
    ).toEqual({
      status: 'failed',
      retryable: false,
      errorText: 'messagingWindowClosed',
      resendable: false,
    });
  });
});

describe('canResendMessage', () => {
  const rejected = message({ sendError: 'Provider said no' });

  it('is false for a server-failed row while the messaging window is closed', () => {
    expect(canResendMessage(rejected, true)).toBe(false);
    expect(resolveSendStatus(rejected, false, true)).toMatchObject({ resendable: false });
  });

  it('is true for a server-failed row when the window is not closed', () => {
    expect(canResendMessage(rejected, false)).toBe(true);
    expect(resolveSendStatus(rejected, false, false)).toMatchObject({ resendable: true });
  });

  it('is false for bot/flow senders and public comment replies', () => {
    expect(canResendMessage(message({ sendError: 'x', senderType: 'bot' }), false)).toBe(false);
    expect(canResendMessage(message({ sendError: 'x', type: 'comment' }), false)).toBe(false);
    expect(canResendMessage(message({ sendError: 'x', senderType: 'api' }), false)).toBe(true);
  });

  it('is false for optimistic, deleted or error-free rows', () => {
    const optimisticFailed = message({
      sendError: 'x',
      __optimisticStatus: 'failed',
      __optimisticError: DELIVERY_FAILED_ERROR_KIND,
    });
    expect(canResendMessage(optimisticFailed, false)).toBe(false);
    expect(canResendMessage(message({ sendError: 'x', deletedAt: '2026-01-01' }), false)).toBe(
      false,
    );
    expect(canResendMessage(message(), false)).toBe(false);
  });
});
