import dayjs from 'dayjs';
import { memo, useMemo } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

import { Avatar } from '@/components/ui/avatar';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { resendTrackingKey } from '@/features/chat/api/use-message-actions';
import type { Message } from '@/features/chat/api/use-messages-infinite';
import type { GroupPosition } from '@/features/chat/lib/message-groups';
import { parseTemplate } from '@/features/chat/lib/template-message';
import {
  DELIVERY_FAILED_ERROR_KIND,
  isWindowClosedSendError,
  resolveSendStatus,
  type SendStatus,
} from '@/features/chat/lib/send-status';
import { useSendStatusStore } from '@/features/chat/stores/use-send-status-store';
import { describeApiErrorKind } from '@/lib/describe-api-error';
import { useTheme } from '@/theme/use-theme';

import { ActivityMessage } from './activity-message';
import { AttachmentView } from './attachment-view';
import { LocationView } from './location-view';
import { getOptimisticStatus } from './optimistic-message';
import { RichContentView } from './rich-content-view';
import { TemplateMessageView } from './template-message-view';

const AVATAR_SIZE = 28;

type SenderVariant = 'contact' | 'agent' | 'bot' | 'system';

interface MessageBubbleProps {
  message: Message;
  position: GroupPosition;
  showMeta: boolean;
  /** Lookup for resolving `parentId` into the quoted reply preview — built once by MessageList
   * from the full loaded message set, not refetched per bubble. */
  messagesById: Map<string, Message>;
  /** Contact identity for the inbound avatar shown on the last bubble of a group. */
  contact?: { name: string; avatarUri?: string | null };
  onLongPress?: () => void;
  /** Messaging window is closed; gates tap-to-resend on a server-failed row. */
  isWindowClosed?: boolean;
  onRetry?: () => void;
  onResend?: () => void;
}

/** senderType 'contact' is inbound (left); 'bot' gets its own violet-tinted variant; 'system' is a
 * centered activity chip, not a side bubble; everything else ('user'/'api') is a regular outbound
 * agent bubble. There's no dedicated `isOutbound` field on the schema, so this is derived from
 * senderType instead. */
function senderVariant(message: Message): SenderVariant {
  if (message.senderType === 'contact') return 'contact';
  if (message.senderType === 'bot') return 'bot';
  if (message.senderType === 'system') return 'system';
  return 'agent';
}

function formatTime(date: string): string {
  return dayjs(date).format('HH:mm');
}

function failedLabel(status: Extract<SendStatus, { status: 'failed' }>, t: TFunction): string {
  if (!status.retryable && isWindowClosedSendError(status.errorText)) {
    return t('chat.windowClosedError');
  }
  if (!status.retryable && status.resendable) {
    return t('chat.failedToSendReasonTapResend', { reason: status.errorText.replace(/\.$/, '') });
  }
  if (!status.retryable) return t('chat.failedToSendReason', { reason: status.errorText });
  if (status.errorKind === DELIVERY_FAILED_ERROR_KIND) return t('chat.deliveryFailedTapRetry');
  return describeApiErrorKind(status.errorKind, t) ?? t('chat.failedToSendTapRetry');
}

function MessageBubbleImpl({
  message,
  position,
  showMeta,
  messagesById,
  contact,
  onLongPress,
  isWindowClosed = false,
  onRetry,
  onResend,
}: MessageBubbleProps) {
  const { t } = useTranslation();
  const { colors, spacing, radius } = useTheme();
  // Subscribed here (not passed through props) so the bubble flips from "sending" to "sent" when
  // the channel answers, even though the memo comparator below never sees the store.
  const isAwaitingDelivery = useSendStatusStore(
    (state) => resendTrackingKey(message) in state.sends,
  );
  // Memoized above the early returns (hook order); parsing walks the whole payload.
  const isDeleted = Boolean(message.deletedAt);
  const template = useMemo(
    () => (isDeleted ? null : parseTemplate(message.contentAttributes)),
    [message.contentAttributes, isDeleted],
  );

  if (message.messageType === 'activity') {
    return <ActivityMessage message={message} />;
  }

  const variant = senderVariant(message);

  if (variant === 'system') {
    return <ActivityMessage message={message} />;
  }

  const outbound = variant !== 'contact';
  const sendStatus: SendStatus | null = outbound
    ? resolveSendStatus(message, isAwaitingDelivery, isWindowClosed)
    : null;
  const isSending = sendStatus?.status === 'sending';
  const isFailed = sendStatus?.status === 'failed';
  const canRetry = sendStatus?.status === 'failed' && sendStatus.retryable;
  const canResend =
    sendStatus?.status === 'failed' && !sendStatus.retryable && sendStatus.resendable;
  // Local rows (in flight / failed) have no server-side actions yet.
  const isLocalRow = getOptimisticStatus(message) !== null;
  // Defensive: this component renders whatever is in the query cache, which realtime events also
  // write into. A payload missing `attachments` should degrade, not white-screen the chat.
  const attachments = message.attachments ?? [];

  const bubbleColor =
    variant === 'bot' ? colors.bubbleBot : outbound ? colors.bubbleOut : colors.bubbleIn;
  const textColor =
    variant === 'bot'
      ? colors.bubbleBotText
      : outbound
        ? colors.bubbleOutText
        : colors.bubbleInText;

  // Tails (asymmetric corner radius) only render on the terminal bubble of a group — grouped
  // bubbles in the middle stay fully rounded on the "inner" side to visually chain together.
  const isGroupEnd = position === 'single' || position === 'last';
  const cornerStyle = outbound
    ? { borderBottomEndRadius: isGroupEnd ? radius.xs : radius.bubble }
    : { borderBottomStartRadius: isGroupEnd ? radius.xs : radius.bubble };

  const parent = message.parentId ? messagesById.get(message.parentId) : undefined;
  const hasReply = Boolean(message.parentId);

  const timeLabel = formatTime(message.createdAt);
  const statusLabel = isFailed
    ? t('chat.status.failed')
    : isSending
      ? t('chat.status.pending')
      : t('chat.status.sent');
  const senderLabel =
    variant === 'bot'
      ? t('chat.senderBot')
      : variant === 'agent'
        ? t('chat.senderAgent')
        : t('chat.senderContact');
  // A template's text is the step text in `message.text`; its buttons/cards render below it.
  const bubbleText = isDeleted ? t('chat.messageDeleted') : (message.text ?? '');

  const accessibilityLabel = t('chat.bubbleA11yLabel', {
    sender: senderLabel,
    text: bubbleText,
    time: timeLabel,
    status: statusLabel,
  });

  const column = (
    <View
      style={[
        styles.row,
        outbound ? styles.rowOutbound : styles.rowInbound,
        outbound ? null : styles.rowInboundInShell,
        { marginTop: showMeta ? spacing.base : spacing.xxs },
      ]}
    >
      {outbound && showMeta ? (
        <Text
          variant="micro"
          style={[
            styles.senderLabel,
            {
              color: variant === 'bot' ? colors.bubbleBotAccent : colors.textSecondary,
              marginHorizontal: spacing.xs,
            },
          ]}
        >
          {senderLabel}
        </Text>
      ) : null}

      <Pressable
        accessible
        accessibilityLabel={accessibilityLabel}
        onLongPress={isLocalRow || isDeleted ? undefined : onLongPress}
        onPress={canRetry ? onRetry : canResend ? onResend : undefined}
        style={[
          styles.bubble,
          cornerStyle,
          {
            backgroundColor: bubbleColor,
            borderRadius: radius.bubble,
            paddingVertical: spacing.sm,
            paddingHorizontal: spacing.base,
            opacity: isSending ? 0.6 : 1,
          },
        ]}
      >
        {hasReply ? (
          <View
            style={[
              styles.replyQuote,
              {
                borderStartColor: textColor,
                backgroundColor: colors.scrim,
                borderRadius: radius.xs,
                padding: spacing.xs,
                marginBottom: spacing.xs,
              },
            ]}
          >
            <Text variant="micro" style={{ color: textColor }} numberOfLines={2}>
              {parent
                ? (parent.text ?? t('chat.repliedAttachment'))
                : t('chat.repliedMessageUnavailable')}
            </Text>
          </View>
        ) : null}

        {!isDeleted && attachments.length > 0 ? (
          <AttachmentView
            attachments={attachments}
            outbound={outbound}
            clientId={message.clientId}
          />
        ) : null}

        {!isDeleted && message.contentType === 'location' ? (
          <LocationView contentAttributes={message.contentAttributes} outbound={outbound} />
        ) : !isDeleted && message.contentType === 'refLink' ? (
          <RichContentView contentType={message.contentType} outbound={outbound} />
        ) : null}

        <View style={styles.textRow}>
          {bubbleText ? (
            <Text
              style={[
                styles.textFlex,
                {
                  color: isDeleted ? colors.textTertiary : textColor,
                  fontStyle: isDeleted ? 'italic' : 'normal',
                },
              ]}
              variant="body"
            >
              {bubbleText}
            </Text>
          ) : null}

          <View style={[styles.metaRow, { gap: spacing.xxs, marginStart: spacing.sm }]}>
            <Text variant="micro" numeric style={{ color: textColor, opacity: 0.75 }}>
              {timeLabel}
            </Text>
            {isFailed ? (
              <Icon name="circle-alert" size={12} color={colors.danger} />
            ) : isSending ? (
              <Icon name="clock" size={12} color={textColor} />
            ) : outbound ? (
              <Icon name="check" size={12} color={textColor} />
            ) : null}
          </View>
        </View>

        {template ? (
          <View style={{ marginTop: spacing.xs }}>
            <TemplateMessageView template={template} />
          </View>
        ) : null}
      </Pressable>
      {sendStatus?.status === 'failed' ? (
        <Text variant="caption" color="danger" style={styles.failedLabel}>
          {failedLabel(sendStatus, t)}
        </Text>
      ) : null}
    </View>
  );

  if (outbound) return column;

  return (
    <View style={[styles.inboundShell, { gap: spacing.xs, paddingStart: spacing.base }]}>
      <View style={styles.avatarSlot}>
        {isGroupEnd && contact ? (
          <Avatar uri={contact.avatarUri} name={contact.name} size={AVATAR_SIZE} />
        ) : null}
      </View>
      {column}
    </View>
  );
}

export function messagesEqual(prev: MessageBubbleProps, next: MessageBubbleProps): boolean {
  const prevOptimistic = getOptimisticStatus(prev.message);
  const nextOptimistic = getOptimisticStatus(next.message);
  return (
    prev.message.id === next.message.id &&
    prev.message.updatedAt === next.message.updatedAt &&
    prev.message.text === next.message.text &&
    prev.message.contentAttributes === next.message.contentAttributes &&
    prev.message.deletedAt === next.message.deletedAt &&
    prev.position === next.position &&
    prev.showMeta === next.showMeta &&
    prev.isWindowClosed === next.isWindowClosed &&
    prevOptimistic?.status === nextOptimistic?.status &&
    prevOptimistic?.errorKind === nextOptimistic?.errorKind &&
    prev.message.sendError === next.message.sendError &&
    prev.messagesById === next.messagesById &&
    prev.contact?.name === next.contact?.name &&
    prev.contact?.avatarUri === next.contact?.avatarUri
  );
}

export const MessageBubble = memo(MessageBubbleImpl, messagesEqual);

const styles = StyleSheet.create({
  row: {
    paddingHorizontal: 12,
  },
  inboundShell: {
    flexDirection: 'row',
    alignItems: 'flex-end',
  },
  avatarSlot: {
    width: AVATAR_SIZE,
  },
  // Intentionally left as flex-start/flex-end (not left/right) so RTL auto-mirrors bubble side —
  // conventional RTL chat layout (e.g. WhatsApp Arabic still puts outbound bubbles on the left).
  rowOutbound: {
    alignItems: 'flex-end',
  },
  rowInbound: {
    alignItems: 'flex-start',
  },
  rowInboundInShell: {
    paddingStart: 0,
    // Fills the space beside the avatar so the bubble's percentage maxWidth has a real width to
    // resolve against; a content-sized column made it collapse and wrap text per character.
    flex: 1,
  },
  bubble: {
    maxWidth: '76%',
    minWidth: 44,
    gap: 4,
  },
  senderLabel: {
    fontWeight: '700',
    marginBottom: 2,
  },
  // Time sits inline after the text when it fits and wraps below it when it doesn't.
  textRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-end',
    justifyContent: 'flex-end',
  },
  textFlex: {
    flexShrink: 1,
  },
  replyQuote: {
    borderStartWidth: 2,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-end',
  },
  failedLabel: {
    marginTop: 2,
  },
});
