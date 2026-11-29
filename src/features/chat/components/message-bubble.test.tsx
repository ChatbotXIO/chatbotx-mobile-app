import { fireEvent, render, screen } from '@testing-library/react-native';

import { initI18n } from '@/i18n';
import type { Message } from '@/features/chat/api/use-messages-infinite';

import { MessageBubble, messagesEqual } from './message-bubble';

// expo-router's full module (pulled in transitively via attachment-view.tsx's `router.push` for
// the image viewer) drags in its native-stack navigator, which in turn imports expo-glass-effect's
// native view manager — unavailable under Jest ("requireNativeViewManager is not available").
// This component only needs the imperative `router.push` call, so a minimal stand-in is enough;
// no navigation actually needs to occur in these tests. jest.mock calls are hoisted above imports
// by babel-jest regardless of source position, so this placement (after the imports, for readable
// import ordering) is functionally identical to placing it first.
jest.mock('expo-router', () => ({
  __esModule: true,
  router: { push: jest.fn(), back: jest.fn() },
}));

beforeAll(() => {
  initI18n();
});

function fakeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: 'm-1',
    createdAt: '2026-01-01T12:00:00.000Z',
    updatedAt: '2026-01-01T12:00:00.000Z',
    conversationId: 'conv-1',
    workspaceId: 'ws-1',
    contactInboxId: '',
    text: 'Hello there',
    contentAttributes: null,
    messageType: 'outgoing',
    contentType: 'text',
    senderType: 'user',
    sourceId: null,
    deletedAt: null,
    type: 'message',
    parentId: null,
    attributes: null,
    sendError: null,
    attachments: [],
    ...overrides,
  } as unknown as Message;
}

const NO_OP = () => {};

describe('MessageBubble', () => {
  it('renders message text', async () => {
    await render(
      <MessageBubble
        message={fakeMessage({ text: 'Hello there' })}
        position="single"
        showMeta
        messagesById={new Map()}
        onLongPress={NO_OP}
        onRetry={NO_OP}
      />,
    );

    expect(screen.getByText('Hello there')).toBeTruthy();
  });

  it('shows friendly copy for a worker window-closed sendError', async () => {
    await render(
      <MessageBubble
        message={fakeMessage({ sendError: 'whatsapp_messaging_window_closed' })}
        position="single"
        showMeta
        messagesById={new Map()}
        onLongPress={NO_OP}
        onRetry={NO_OP}
      />,
    );

    expect(screen.queryByText(/whatsapp_messaging_window_closed/)).toBeNull();
    expect(screen.getByText(/messaging window is closed/i)).toBeTruthy();
  });

  it('resends a server-failed row when the failed bubble is tapped', async () => {
    const onResend = jest.fn();
    await render(
      <MessageBubble
        message={fakeMessage({ sendError: 'Provider said no' })}
        position="single"
        showMeta
        messagesById={new Map()}
        onResend={onResend}
      />,
    );

    expect(screen.getByText('Failed to send: Provider said no. Tap to resend.')).toBeTruthy();
    fireEvent.press(screen.getByText('Hello there'));
    expect(onResend).toHaveBeenCalledTimes(1);
  });

  it('does not offer resend while the messaging window is closed', async () => {
    const onResend = jest.fn();
    await render(
      <MessageBubble
        message={fakeMessage({ sendError: 'Provider said no' })}
        position="single"
        showMeta
        messagesById={new Map()}
        isWindowClosed
        onResend={onResend}
      />,
    );

    expect(screen.getByText('Failed to send: Provider said no')).toBeTruthy();
    fireEvent.press(screen.getByText('Hello there'));
    expect(onResend).not.toHaveBeenCalled();
  });

  it('renders a deleted-message placeholder instead of the original text', async () => {
    await render(
      <MessageBubble
        message={fakeMessage({ text: 'secret stuff', deletedAt: '2026-01-01T12:05:00.000Z' })}
        position="single"
        showMeta
        messagesById={new Map()}
        onLongPress={NO_OP}
        onRetry={NO_OP}
      />,
    );

    expect(screen.getByText('Message deleted')).toBeTruthy();
    expect(screen.queryByText('secret stuff')).toBeNull();
  });

  it('shows the failed-to-send label for a failed optimistic bubble', async () => {
    const failedMessage = {
      ...fakeMessage({ text: 'oops' }),
      __optimisticStatus: 'failed',
      __optimisticError: 'network',
    } as unknown as Message;

    await render(
      <MessageBubble
        message={failedMessage}
        position="single"
        showMeta
        messagesById={new Map()}
        onLongPress={NO_OP}
        onRetry={NO_OP}
      />,
    );

    expect(screen.getByText(/Can't connect/)).toBeTruthy();
  });

  it('renders a quoted reply preview when parentId resolves in messagesById', async () => {
    const parent = fakeMessage({ id: 'parent-1', text: 'original message' });
    const messagesById = new Map([['parent-1', parent]]);

    await render(
      <MessageBubble
        message={fakeMessage({ text: 'a reply', parentId: 'parent-1' })}
        position="single"
        showMeta
        messagesById={messagesById}
        onLongPress={NO_OP}
        onRetry={NO_OP}
      />,
    );

    expect(screen.getByText('original message')).toBeTruthy();
    expect(screen.getByText('a reply')).toBeTruthy();
  });

  it('renders the "unavailable" fallback when parentId does not resolve', async () => {
    await render(
      <MessageBubble
        message={fakeMessage({ text: 'a reply', parentId: 'missing-parent' })}
        position="single"
        showMeta
        messagesById={new Map()}
        onLongPress={NO_OP}
        onRetry={NO_OP}
      />,
    );

    expect(screen.getByText('Original message unavailable')).toBeTruthy();
  });

  it('renders a centered activity chip for messageType "activity" instead of a bubble', async () => {
    await render(
      <MessageBubble
        message={fakeMessage({ messageType: 'activity', text: 'Conversation archived' })}
        position="single"
        showMeta
        messagesById={new Map()}
        onLongPress={NO_OP}
        onRetry={NO_OP}
      />,
    );

    expect(screen.getByText('Conversation archived')).toBeTruthy();
  });

  it('renders the message text together with button template labels', async () => {
    await render(
      <MessageBubble
        message={fakeMessage({
          senderType: 'bot',
          text: 'Pick an option',
          contentAttributes: {
            type: 'template',
            payload: {
              templateType: 'button',
              buttons: [
                { id: 'b1', label: 'Visit site', buttonType: 'url', url: 'https://x.test' },
                { id: 'b2', label: 'Talk to sales', buttonType: 'postback', postback: 'p' },
              ],
            },
          },
        } as Partial<Message>)}
        position="single"
        showMeta
        messagesById={new Map()}
        onLongPress={NO_OP}
        onRetry={NO_OP}
      />,
    );

    expect(screen.getByText('Pick an option')).toBeTruthy();
    expect(screen.getByText('Visit site')).toBeTruthy();
    expect(screen.getByText('Talk to sales')).toBeTruthy();
  });

  it('renders carousel card titles', async () => {
    await render(
      <MessageBubble
        message={fakeMessage({
          senderType: 'bot',
          text: 'Our products',
          contentAttributes: {
            type: 'template',
            payload: {
              templateType: 'carousel',
              cards: [
                { id: 'c1', title: 'Card one' },
                { id: 'c2', title: 'Card two' },
              ],
            },
          },
        } as Partial<Message>)}
        position="single"
        showMeta
        messagesById={new Map()}
        onLongPress={NO_OP}
        onRetry={NO_OP}
      />,
    );

    expect(screen.getByText('Our products')).toBeTruthy();
    expect(screen.getByText('Card one')).toBeTruthy();
    expect(screen.getByText('Card two')).toBeTruthy();
  });
});

describe('messagesEqual', () => {
  const props = (message: Message) => ({ message, position: 'single', showMeta: true }) as never;

  it('re-renders when text or contentAttributes change without an updatedAt bump', () => {
    const base = fakeMessage();
    expect(messagesEqual(props(base), props({ ...base, text: 'edited' }))).toBe(false);
    expect(messagesEqual(props(base), props({ ...base, contentAttributes: {} as never }))).toBe(
      false,
    );
    expect(messagesEqual(props(base), props({ ...base }))).toBe(true);
  });
});
