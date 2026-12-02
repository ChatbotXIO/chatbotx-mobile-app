import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { FilterChip } from '@/components/ui/filter-chip';
import { Text } from '@/components/ui/text';
import { useWorkspaceTags } from '@/features/contacts/api/use-contact-tags';

interface TagFilterSectionProps {
  workspaceId: string | null;
  label: string;
  selectedIds: string[];
  onChange: (tagIds: string[]) => void;
}

/** Multi-select tag chips for the filter sheets. A contact matches when it has ANY selected tag. */
export function TagFilterSection({
  workspaceId,
  label,
  selectedIds,
  onChange,
}: TagFilterSectionProps) {
  const { t } = useTranslation();
  const { data: tags, isLoading } = useWorkspaceTags(workspaceId);

  function toggle(tagId: string) {
    onChange(
      selectedIds.includes(tagId)
        ? selectedIds.filter((id) => id !== tagId)
        : [...selectedIds, tagId],
    );
  }

  return (
    <View style={styles.section}>
      <Text variant="caption" color="secondary">
        {label}
      </Text>
      {isLoading ? (
        <ActivityIndicator />
      ) : !tags || tags.length === 0 ? (
        <Text variant="caption" color="tertiary">
          {t('contacts.noTags')}
        </Text>
      ) : (
        <View style={styles.chipRow}>
          {tags.map((tag) => (
            <FilterChip
              key={tag.id}
              label={tag.name}
              active={selectedIds.includes(tag.id)}
              onPress={() => toggle(tag.id)}
            />
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
