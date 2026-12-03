import type { BottomSheetModal } from '@gorhom/bottom-sheet';
import { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import type { RefObject } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { FilterChip } from '@/components/ui/filter-chip';
import { SegmentedTabs } from '@/components/ui/segmented-tabs';
import { SheetModal } from '@/components/ui/sheet';
import { Text } from '@/components/ui/text';
import { AssigneeFilterSection } from '@/features/conversations/components/assignee-filter-section';
import type {
  BotCategoryFilter,
  ConversationChannelFilter,
  ConversationStatusFilter,
} from '@/features/conversations/stores/use-conversation-filters';
import { useConversationFilters } from '@/features/conversations/stores/use-conversation-filters';
import { TagFilterSection } from '@/features/contacts/components/tag-filter-section';
import { getTagIds, setTagIds } from '@/features/contacts/lib/contact-filter';
import { useWorkspaceStore } from '@/stores/use-workspace-store';
import { useTheme } from '@/theme/use-theme';

/** All 9 channel enum values the backend accepts for this filter (see
 * `use-conversation-filters.ts`'s `ConversationChannelFilter`), plus a leading "all" — previously
 * truncated to the first 4 via `.slice(0, 4)`, silently hiding zalo/telegram/smtp/tiktok/
 * omnichannel from the filter sheet. Channel/platform brand names (Messenger, Instagram,
 * WhatsApp, Zalo, Telegram, TikTok) stay literal — they're proper nouns, not translatable UI
 * copy. "Webchat", "Email", and "Omnichannel" are ours. Rendered as a wrapping chip row rather
 * than `SegmentedTabs` — 10 options don't fit a single-row segmented control. */
const CHANNEL_OPTIONS: { value: ConversationChannelFilter | 'all'; labelKey: string }[] = [
  { value: 'all', labelKey: 'conversations.filterAll' },
  { value: 'omnichannel', labelKey: 'conversations.channelOmnichannel' },
  { value: 'messenger', labelKey: 'conversations.channelMessenger' },
  { value: 'instagram', labelKey: 'conversations.channelInstagram' },
  { value: 'whatsapp', labelKey: 'conversations.channelWhatsapp' },
  { value: 'webchat', labelKey: 'conversations.channelWebchat' },
  { value: 'zalo', labelKey: 'conversations.channelZalo' },
  { value: 'telegram', labelKey: 'conversations.channelTelegram' },
  { value: 'smtp', labelKey: 'conversations.channelEmail' },
  { value: 'tiktok', labelKey: 'conversations.channelTiktok' },
];

const STATUS_OPTIONS: { value: ConversationStatusFilter; labelKey: string }[] = [
  { value: 'unread', labelKey: 'conversations.statusUnread' },
  { value: 'noAdminReply', labelKey: 'conversations.statusNoAdminReply' },
  { value: 'followUp', labelKey: 'conversations.statusFollowUp' },
  { value: 'archived', labelKey: 'conversations.statusArchived' },
  { value: 'blocked', labelKey: 'conversations.statusBlocked' },
];

const BOT_CATEGORY_OPTIONS: { value: BotCategoryFilter; labelKey: string }[] = [
  { value: 'all', labelKey: 'conversations.filterAll' },
  { value: 'bot', labelKey: 'conversations.handledByBot' },
  { value: 'human', labelKey: 'conversations.handledByHuman' },
];

type BotEnabledOption = 'all' | 'on' | 'off';

const BOT_ENABLED_OPTIONS: { value: BotEnabledOption; labelKey: string }[] = [
  { value: 'all', labelKey: 'conversations.filterAll' },
  { value: 'on', labelKey: 'conversations.botOn' },
  { value: 'off', labelKey: 'conversations.botOff' },
];

interface FilterSheetProps {
  sheetRef: RefObject<BottomSheetModal | null>;
}

/** Filter sheet for the conversations list — form controls map 1:1 to the top-level fields
 * `listConversationsByPOSTAuthenticatedAPI` accepts (see use-conversation-filters.ts). The
 * `contactFilter` is only exposed through the Tags shortcut — the full condition builder is a
 * large audience-builder DSL that doesn't belong in this quick filter sheet. */
export function FilterSheet({ sheetRef }: FilterSheetProps) {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const insets = useSafeAreaInsets();
  const channel = useConversationFilters((state) => state.channel);
  const setChannel = useConversationFilters((state) => state.setChannel);
  const status = useConversationFilters((state) => state.status);
  const setStatus = useConversationFilters((state) => state.setStatus);
  const botCategory = useConversationFilters((state) => state.botCategory);
  const setBotCategory = useConversationFilters((state) => state.setBotCategory);
  const botEnabled = useConversationFilters((state) => state.botEnabled);
  const setBotEnabled = useConversationFilters((state) => state.setBotEnabled);
  const reset = useConversationFilters((state) => state.reset);
  const workspaceId = useWorkspaceStore((state) => state.currentWorkspaceId);
  const contactFilter = useConversationFilters((state) =>
    workspaceId ? state.contactFilterByWorkspace[workspaceId] : undefined,
  );
  const setContactFilter = useConversationFilters((state) => state.setContactFilter);

  function toggleStatus(value: ConversationStatusFilter) {
    const current = status ?? [];
    const next = current.includes(value) ? current.filter((s) => s !== value) : [...current, value];
    setStatus(next.length > 0 ? next : undefined);
  }

  const botEnabledValue: BotEnabledOption =
    botEnabled === true ? 'on' : botEnabled === false ? 'off' : 'all';

  function handleBotEnabledChange(value: BotEnabledOption) {
    setBotEnabled(value === 'all' ? undefined : value === 'on');
  }

  return (
    <SheetModal ref={sheetRef} snapPoints={['90%']} scrollable>
      <BottomSheetScrollView
        contentContainerStyle={{
          padding: spacing.md,
          paddingBottom: insets.bottom + spacing.md,
          gap: spacing.md,
        }}
      >
        <Text variant="title">{t('conversations.filters')}</Text>

        <View style={styles.section}>
          <Text variant="caption" color="secondary">
            {t('conversations.channel')}
          </Text>
          <View style={styles.chipRow}>
            {CHANNEL_OPTIONS.map((option) => {
              const active = (channel ?? 'all') === option.value;
              return (
                <FilterChip
                  key={option.value}
                  label={t(option.labelKey)}
                  active={active}
                  onPress={() => setChannel(option.value === 'all' ? undefined : option.value)}
                />
              );
            })}
          </View>
        </View>

        {workspaceId ? <AssigneeFilterSection workspaceId={workspaceId} /> : null}

        <View style={styles.section}>
          <Text variant="caption" color="secondary">
            {t('conversations.handledBy')}
          </Text>
          <SegmentedTabs
            options={BOT_CATEGORY_OPTIONS.map((option) => ({
              value: option.value,
              label: t(option.labelKey),
            }))}
            value={botCategory ?? 'all'}
            onChange={(value) => setBotCategory(value === 'all' ? undefined : value)}
          />
        </View>

        <View style={styles.section}>
          <Text variant="caption" color="secondary">
            {t('conversations.botOnOffLabel')}
          </Text>
          <SegmentedTabs
            options={BOT_ENABLED_OPTIONS.map((option) => ({
              value: option.value,
              label: t(option.labelKey),
            }))}
            value={botEnabledValue}
            onChange={handleBotEnabledChange}
          />
        </View>

        <View style={styles.section}>
          <Text variant="caption" color="secondary">
            {t('conversations.status')}
          </Text>
          <View style={styles.chipRow}>
            {STATUS_OPTIONS.map((option) => {
              const active = (status ?? []).includes(option.value);
              return (
                <FilterChip
                  key={option.value}
                  label={t(option.labelKey)}
                  active={active}
                  onPress={() => toggleStatus(option.value)}
                />
              );
            })}
          </View>
        </View>

        {workspaceId ? (
          <TagFilterSection
            workspaceId={workspaceId}
            label={t('conversations.tags')}
            selectedIds={getTagIds(contactFilter)}
            onChange={(ids) => setContactFilter(workspaceId, setTagIds(contactFilter, ids))}
          />
        ) : null}

        <View style={styles.actions}>
          <View style={styles.action}>
            <Button
              label={t('conversations.clearFilters')}
              variant="secondary"
              size="sm"
              fullWidth
              onPress={() => reset(workspaceId)}
            />
          </View>
          <View style={styles.action}>
            <Button
              label={t('common.done')}
              variant="primary"
              size="sm"
              fullWidth
              onPress={() => sheetRef.current?.dismiss()}
            />
          </View>
        </View>
      </BottomSheetScrollView>
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: 8,
  },
  actions: {
    flexDirection: 'row',
    gap: 12,
  },
  action: {
    flex: 1,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
});
