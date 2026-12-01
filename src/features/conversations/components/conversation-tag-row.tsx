import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';

import { Chip } from '@/components/ui/chip';
import { Text } from '@/components/ui/text';

const MAX_VISIBLE_TAGS = 2;
const TAG_CHIP_MAX_WIDTH = 120;

interface ConversationTagRowProps {
  /** The server's tag preview (at most 3, ordered by name). */
  preview: readonly { id: string; name: string; color: string | null }[];
  /** Total tags the contact has — can exceed the preview. */
  count: number;
}

/** Third line of a conversation row: the contact's first tags as small read-only chips plus a
 * `+N` overflow count. Non-interactive so it never competes with the row's own press target; the
 * row's accessibility label already names the tags. */
export function ConversationTagRow({ preview, count }: ConversationTagRowProps) {
  const { t } = useTranslation();
  if (preview.length === 0) return null;

  const visible = preview.slice(0, MAX_VISIBLE_TAGS);
  const overflow = count - visible.length;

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
