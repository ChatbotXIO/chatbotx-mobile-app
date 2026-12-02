import type { BottomSheetModal } from '@gorhom/bottom-sheet';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { StyleProp, TextInputContentSizeChangeEvent, ViewStyle } from 'react-native';
import { Keyboard, Pressable, StyleSheet, TextInput, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { ErrorBanner } from '@/components/ui/error-banner';
import { Icon } from '@/components/ui/icon';
import { IconButton } from '@/components/ui/icon-button';
import { Text } from '@/components/ui/text';
import { useToast } from '@/components/ui/toast';
import { normalizeApiError } from '@/api/errors';
import { useConversationDetail } from '@/features/conversations/api/use-conversation-detail';
import { useMessagingWindow } from '@/features/chat/api/use-messaging-window';
import type { FlowListItem } from '@/features/flows/api/use-flows';
import { useEditMessage } from '@/features/chat/api/use-message-actions';
import {
  MAX_FILE_SIZE_BYTES,
  MAX_MESSAGE_TEXT_LENGTH,
  useSendMessage,
} from '@/features/chat/api/use-send-message';
import {
  partitionBySize,
  pickDocuments,
  pickFromLibrary,
} from '@/features/chat/lib/pick-attachments';
import { useChatStore } from '@/features/chat/stores/use-chat-store';
import { SequencePickerSheet } from '@/features/sequences/components/sequence-picker-sheet';
import { WhatsappTemplateSheet } from '@/features/whatsapp-templates/components/whatsapp-template-sheet';
import { describeApiError } from '@/lib/describe-api-error';
import { triggerHaptic } from '@/lib/haptics';
import { useTheme } from '@/theme/use-theme';

import { ComposerActionsSheet } from './composer-actions-sheet';
import { useLazySheet } from '@/hooks/use-lazy-sheet';

import { FlowPickerSheet } from './flow-picker-sheet';
import { QuotaBanner } from './quota-banner';
import { SavedReplySuggestions } from './saved-reply-suggestions';
import { WindowClosedBar } from './window-closed-bar';
import { SavedRepliesSheet } from './saved-replies-sheet';

interface ComposerProps {
  workspaceId: string;
  conversationId: string;
  /** Extra style applied to the outermost container — the chat screen uses this to add
   * `paddingBottom: insets.bottom` only while the keyboard is closed (open keyboard already
   * pushes the composer up against it, so double-padding would leave a visible gap). */
  style?: StyleProp<ViewStyle>;
}

const MIN_INPUT_HEIGHT = 44;
const MAX_INPUT_HEIGHT = 132;

/** Text composer: attachment/flow/saved-reply picking via the `[+]` actions sheet, edit/reply
 * mode bar, auto-grow input, morphing send button, and the quota-banner gate on 402
 * workspaceBlocked. Failed-send retry lives on the message bubble itself (tap a failed bubble) —
 * the composer only starts NEW sends and edits. */
export function Composer({ workspaceId, conversationId, style }: ComposerProps) {
  const { t } = useTranslation();
  const { colors, spacing, radius, scheme } = useTheme();
  const toast = useToast();

  const draft = useChatStore((state) => state.draftsByConversation[conversationId] ?? '');
  const setDraft = useChatStore((state) => state.setDraft);
  const composerMode = useChatStore((state) => state.composerModeByConversation[conversationId]);
  const setComposerMode = useChatStore((state) => state.setComposerMode);

  const sendMessage = useSendMessage(workspaceId, conversationId);
  const editMessage = useEditMessage(workspaceId, conversationId);

  const actionsSheetRef = useRef<BottomSheetModal>(null);
  const [savedRepliesRef, savedReplies] = useLazySheet();
  const [flowPickerRef, flowPicker] = useLazySheet();
  const [sequencePickerRef, sequencePicker] = useLazySheet();
  const [whatsappTemplateRef, whatsappTemplate] = useLazySheet();

  // Same query key as the chat header's, so this is a cache hit rather than a second request.
  // Also supplies `contactId` for the send-sequence entry and the messaging window.
  const { data: conversation } = useConversationDetail(workspaceId, conversationId);
  const messagingWindow = useMessagingWindow(conversation);

  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [inputHeight, setInputHeight] = useState(MIN_INPUT_HEIGHT);
  const [quotaBlocked, setQuotaBlocked] = useState<Extract<
    ReturnType<typeof normalizeApiError>,
    { kind: 'workspaceBlocked' }
  > | null>(null);

  const sendButtonScale = useSharedValue(1);
  const sendButtonStyle = useAnimatedStyle(() => ({
    transform: [{ scale: sendButtonScale.value }],
  }));

  const hasContent = draft.trim().length > 0;
  const isEditing = composerMode?.type === 'edit';
  const isReplying = composerMode?.type === 'reply';

  function handleChangeText(text: string) {
    setDraft(conversationId, text);
  }

  function handleContentSizeChange(event: TextInputContentSizeChangeEvent) {
    const nextHeight = Math.min(
      MAX_INPUT_HEIGHT,
      Math.max(MIN_INPUT_HEIGHT, event.nativeEvent.contentSize.height),
    );
    setInputHeight(nextHeight);
  }

  function dismissComposerMode() {
    setComposerMode(conversationId, undefined);
  }

  async function handleSend() {
    const text = draft.trim();
    if (!text || quotaBlocked) return;

    // reanimated `SharedValue.value` is a mutable UI-thread ref by design (not React state); the
    // react-compiler lint rule can't tell it apart from a plain object — see the matching comment
    // in pressable-scale.tsx.
    // eslint-disable-next-line react-hooks/immutability
    sendButtonScale.value = withTiming(0.85, { duration: 80 }, () => {
      sendButtonScale.value = withTiming(1, { duration: 120 });
    });
    triggerHaptic('light');

    if (isEditing && composerMode) {
      setDraft(conversationId, '');
      dismissComposerMode();
      const editingMode = composerMode;
      editMessage.mutate(
        {
          messageId: editingMode.message.id,
          createdAt: editingMode.message.createdAt,
          newText: text,
        },
        {
          onError: (error) => {
            // Put the typed text back so a failed edit is not lost.
            setDraft(conversationId, text);
            setComposerMode(conversationId, editingMode);
            toast({ message: describeApiError(error, t), tone: 'danger' });
          },
        },
      );
      return;
    }

    const replyTo =
      isReplying && composerMode
        ? {
            messageId: composerMode.message.id,
            createdAt: composerMode.message.createdAt,
          }
        : undefined;

    setDraft(conversationId, '');
    dismissComposerMode();
    try {
      await sendMessage.mutateAsync({ workspaceId, conversationId, text, replyTo });
    } catch (error) {
      const normalized = normalizeApiError(error);
      if (normalized.kind === 'workspaceBlocked') {
        setQuotaBlocked(normalized);
      }
      // Other failures already surface on the pending bubble itself (see use-send-message.ts
      // onError) — no need to re-show them here.
    }
  }

  async function sendAssets(
    assets: { uri: string; mimeType: string; fileName: string; size?: number }[],
  ) {
    setAttachmentError(null);
    const { ok, tooLarge } = partitionBySize(assets, MAX_FILE_SIZE_BYTES);

    if (tooLarge.length > 0) {
      setAttachmentError(
        t('chat.attachmentsTooLarge', {
          count: tooLarge.length,
          names: tooLarge.map((asset) => asset.fileName).join(', '),
        }),
      );
    }
    if (ok.length === 0) return;

    try {
      await sendMessage.mutateAsync({
        workspaceId,
        conversationId,
        attachments: ok.map((asset) => ({
          uri: asset.uri,
          mimeType: asset.mimeType,
          fileName: asset.fileName,
        })),
      });
    } catch (error) {
      const normalized = normalizeApiError(error);
      if (normalized.kind === 'workspaceBlocked') {
        setQuotaBlocked(normalized);
      }
    }
  }

  function handleCamera() {
    actionsSheetRef.current?.dismiss();
    router.push({ pathname: '/camera', params: { conversationId } });
  }

  function handleInlineCamera() {
    router.push({ pathname: '/camera', params: { conversationId } });
  }

  async function handlePhotoLibrary() {
    actionsSheetRef.current?.dismiss();
    const assets = await pickFromLibrary();
    if (assets.length === 0) return;
    await sendAssets(assets);
  }

  async function handleDocument() {
    actionsSheetRef.current?.dismiss();
    const assets = await pickDocuments();
    if (assets.length === 0) return;
    await sendAssets(assets);
  }

  function handleOpenActionsSheet() {
    Keyboard.dismiss();
    actionsSheetRef.current?.present();
  }

  function handleOpenFlowPicker() {
    Keyboard.dismiss();
    actionsSheetRef.current?.dismiss();
    flowPicker.present();
  }

  // Same inbox the messaging window is derived from; the server's `closedSendOptions` decide which
  // closed-window actions are offered.
  const primaryInbox = conversation?.contactInboxes?.[0];
  const whatsappInbox = primaryInbox?.channel === 'whatsapp' ? primaryInbox : undefined;
  const closedSendOptions = messagingWindow.kind === 'closed' ? messagingWindow.sendOptions : [];
  const canSendTemplate = closedSendOptions.includes('whatsappTemplate');
  const canSendTemplateFlow =
    closedSendOptions.includes('whatsappTemplateFlow') ||
    closedSendOptions.includes('messengerTemplateFlow');

  function handleOpenWhatsappTemplates() {
    Keyboard.dismiss();
    whatsappTemplate.present();
  }

  function handleOpenSendSequence() {
    Keyboard.dismiss();
    actionsSheetRef.current?.dismiss();
    sequencePicker.present();
  }

  async function handleSelectFlow(flow: FlowListItem) {
    flowPicker.dismiss();
    toast({ message: t('chat.sendingFlow', { name: flow.name }), tone: 'info' });
    try {
      await sendMessage.mutateAsync({ workspaceId, conversationId, flowId: flow.id });
    } catch (error) {
      const normalized = normalizeApiError(error);
      if (normalized.kind === 'workspaceBlocked') {
        setQuotaBlocked(normalized);
      } else if (normalized.kind === 'messagingWindowClosed') {
        toast({ message: t('chat.windowClosedError'), tone: 'danger' });
      } else {
        toast({ message: t('chat.flowSendFailed'), tone: 'danger' });
      }
    }
  }

  function handleOpenSavedReplies() {
    Keyboard.dismiss();
    actionsSheetRef.current?.dismiss();
    savedReplies.present();
  }

  const modeBarLabel = isEditing
    ? t('chat.editingMessage')
    : isReplying && composerMode
      ? t('chat.replyingTo', {
          name:
            composerMode.message.senderType === 'contact'
              ? t('chat.senderContact')
              : t('chat.senderAgent'),
        })
      : null;
  const modeBarPreview =
    composerMode?.message.text ?? (composerMode ? t('chat.repliedAttachment') : null);

  return (
    <View style={style}>
      {quotaBlocked ? (
        <QuotaBanner error={quotaBlocked} onDismiss={() => setQuotaBlocked(null)} />
      ) : null}
      {attachmentError ? (
        <View style={{ paddingHorizontal: spacing.sm, paddingTop: spacing.xs }}>
          <ErrorBanner message={attachmentError} tone="danger" />
        </View>
      ) : null}

      {isEditing || isReplying || messagingWindow.kind === 'closed' ? null : (
        <SavedReplySuggestions
          workspaceId={workspaceId}
          draft={draft}
          onSelect={(text) => setDraft(conversationId, text)}
        />
      )}

      {modeBarLabel ? (
        <View
          style={[
            styles.modeBar,
            {
              backgroundColor: colors.surface0,
              paddingHorizontal: spacing.ms,
              paddingVertical: spacing.xs,
              gap: spacing.xxs,
            },
          ]}
        >
          <Icon
            name={isEditing ? 'square-pen' : 'reply'}
            size={16}
            color={colors.brand}
            flipRTL={!isEditing}
          />
          <View style={styles.modeBarBody}>
            <Text variant="caption" style={{ color: colors.brand, fontWeight: '700' }}>
              {modeBarLabel}
            </Text>
            {modeBarPreview ? (
              <Text variant="caption" color="secondary" numberOfLines={1}>
                {modeBarPreview}
              </Text>
            ) : null}
          </View>
          <IconButton
            accessibilityLabel={t('common.close', { defaultValue: 'Close' })}
            icon="x"
            size="sm"
            variant="ghost"
            onPress={dismissComposerMode}
          />
        </View>
      ) : null}

      {messagingWindow.kind === 'closed' ? (
        <WindowClosedBar
          channel={messagingWindow.channel}
          // Only what the server still accepts once closed is offered; none means a banner alone.
          onSendFlow={canSendTemplateFlow ? handleOpenFlowPicker : undefined}
          onSendTemplate={canSendTemplate ? handleOpenWhatsappTemplates : undefined}
        />
      ) : (
        <View
          style={[
            styles.row,
            { padding: spacing.sm, gap: spacing.xs, borderTopColor: colors.borderSubtle },
          ]}
        >
          <IconButton
            accessibilityLabel={t('chat.attach')}
            icon="circle-plus"
            size="lg"
            variant="ghost"
            onPress={handleOpenActionsSheet}
            disabled={Boolean(quotaBlocked)}
          />

          <IconButton
            accessibilityLabel={t('chat.camera')}
            icon="camera"
            size="lg"
            variant="ghost"
            onPress={handleInlineCamera}
            disabled={Boolean(quotaBlocked)}
          />

          <TextInput
            value={draft}
            onChangeText={handleChangeText}
            onContentSizeChange={handleContentSizeChange}
            placeholder={t('chat.typeAMessage')}
            placeholderTextColor={colors.textSecondary}
            keyboardAppearance={scheme}
            multiline
            maxLength={MAX_MESSAGE_TEXT_LENGTH}
            editable={!quotaBlocked}
            style={[
              styles.input,
              {
                height: inputHeight,
                backgroundColor: colors.surface0,
                borderRadius: radius.md,
                color: colors.textPrimary,
                paddingHorizontal: spacing.sm,
              },
            ]}
          />

          {hasContent ? null : (
            <IconButton
              accessibilityLabel={t('chat.savedReplies')}
              icon="message-square-more"
              size="lg"
              variant="ghost"
              onPress={handleOpenSavedReplies}
              disabled={Boolean(quotaBlocked)}
            />
          )}

          <Animated.View style={sendButtonStyle}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('chat.send')}
              onPress={handleSend}
              disabled={!hasContent || Boolean(quotaBlocked)}
              hitSlop={4}
              style={[
                styles.sendButton,
                {
                  backgroundColor: hasContent ? colors.brand : colors.surface0,
                  borderRadius: radius.full,
                },
                (!hasContent || quotaBlocked) && styles.sendButtonDisabled,
              ]}
            >
              <Icon
                name={isEditing ? 'check' : 'send-horizontal'}
                size={20}
                color={hasContent ? colors.onBrand : colors.textTertiary}
                flipRTL={!isEditing}
              />
            </Pressable>
          </Animated.View>
        </View>
      )}

      <ComposerActionsSheet
        ref={actionsSheetRef}
        onClose={() => actionsSheetRef.current?.dismiss()}
        onCamera={handleCamera}
        onPhotoLibrary={handlePhotoLibrary}
        onDocument={handleDocument}
        onSendFlow={handleOpenFlowPicker}
        onSavedReplies={handleOpenSavedReplies}
        // The sequences feature (src/features/sequences/**) now exists — landed in a parallel
        // workstream. `onSendSequence` is still omitted entirely (not shown disabled) unless the
        // contactId for this conversation has resolved, matching the "omit rather than disable"
        // convention this sheet already follows elsewhere. The picker sheet itself handles the
        // FEATURES.sendSequence-off "Coming soon" state, so this stays wired even while the flag
        // is off — flipping the flag in src/config/features.ts is the only thing left to do once
        // the backend route ships.
        onSendSequence={conversation?.contactId ? handleOpenSendSequence : undefined}
      />

      {flowPicker.mounted ? (
        <FlowPickerSheet
          ref={flowPickerRef}
          workspaceId={workspaceId}
          closedWindow={
            messagingWindow.kind === 'closed'
              ? {
                  sendOptions: messagingWindow.sendOptions,
                  integrationWhatsappId: primaryInbox?.integrationWhatsappId,
                  inboxId: primaryInbox?.inboxId,
                }
              : undefined
          }
          onSelect={handleSelectFlow}
          onClose={() => flowPicker.dismiss()}
        />
      ) : null}

      {savedReplies.mounted ? (
        <SavedRepliesSheet
          ref={savedRepliesRef}
          workspaceId={workspaceId}
          onSelect={(text) => {
            setDraft(conversationId, text);
            savedReplies.dismiss();
          }}
        />
      ) : null}

      {whatsappInbox && whatsappTemplate.mounted ? (
        <WhatsappTemplateSheet
          sheetRef={whatsappTemplateRef}
          workspaceId={workspaceId}
          conversationId={conversationId}
          inboxId={whatsappInbox.inboxId}
        />
      ) : null}

      {conversation?.contactId && sequencePicker.mounted ? (
        <SequencePickerSheet
          sheetRef={sequencePickerRef}
          workspaceId={workspaceId}
          contactId={conversation.contactId}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  modeBar: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  modeBarBody: {
    flex: 1,
  },
  input: {
    flex: 1,
    paddingVertical: 10,
  },
  sendButton: {
    width: 40,
    height: 40,
    marginBottom: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendButtonDisabled: {
    opacity: 0.5,
  },
});
