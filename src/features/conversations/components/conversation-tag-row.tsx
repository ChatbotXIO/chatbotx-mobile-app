import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';

import { Chip } from '@/components/ui/chip';
import { Text } from '@/components/ui/text';
import type { ConversationTags } from '@/features/conversations/lib/conversation-tags';

const MAX_VISIBLE_TAGS = 2;
const TAG_CHIP_MAX_WIDTH = 120;

interface ConversationTagRowProps {
  tags: ConversationTags;
}

/** Screen-reader description of a row's tags: the previewed names plus the hidden-tag count, or
 * null when there are none. */
export function tagsAccessibilityLabel(
  { preview, count }: ConversationTags,
  t: TFunction,
): string | null {
  if (preview.length === 0) return null;
  const hidden = Math.max(0, count - preview.length);
  return [
    t('conversations.a11yTags', { tags: preview.map((tag) => tag.name).join(', ') }),
    hidden > 0 ? t('conversations.moreTags', { count: hidden }) : null,
  ]
    .filter(Boolean)
    .join(' ');
}

/** Third line of a conversation row: the contact's first tags as small read-only chips plus a
 * `+N` overflow count. Non-interactive so it never competes with the row's own press target; the
 * row's accessibility label already names the tags. */
export function ConversationTagRow({ tags }: ConversationTagRowProps) {
  const { t } = useTranslation();
  if (tags.preview.length === 0) return null;

  const visible = tags.preview.slice(0, MAX_VISIBLE_TAGS);
  const overflow = tags.count - visible.length;

  return (
    <View
      style={styles.row}
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    >
      {visible.map((tag) => (
        <Chip
          key={tag.id}
          label={tag.name}
          size="sm"
          leading="tag"
          tone={tag.color ? 'custom' : 'neutral'}
          color={tag.color ?? undefined}
          maxWidth={TAG_CHIP_MAX_WIDTH}
        />
      ))}
      {overflow > 0 ? (
        <Text variant="caption" color="tertiary">
          {t('conversations.moreTags', { count: overflow })}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
  },
});
