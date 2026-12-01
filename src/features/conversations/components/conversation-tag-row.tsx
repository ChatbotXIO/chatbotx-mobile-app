import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';

import { Chip } from '@/components/ui/chip';
import { Text } from '@/components/ui/text';

export const MAX_VISIBLE_TAGS = 2;
const TAG_CHIP_MAX_WIDTH = 120;

interface ConversationTagRowProps {
  tags: readonly { id: string; name: string }[];
  max?: number;
}

/** Third line of a conversation row: the contact's first tags as small read-only chips plus a
 * `+N` overflow count. Non-interactive so it never competes with the row's own press target; the
 * row's accessibility label already names the tags. */
export function ConversationTagRow({ tags, max = MAX_VISIBLE_TAGS }: ConversationTagRowProps) {
  const { t } = useTranslation();
  if (tags.length === 0) return null;

  const visible = tags.slice(0, max);
  const overflow = tags.length - visible.length;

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
          tone="neutral"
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
