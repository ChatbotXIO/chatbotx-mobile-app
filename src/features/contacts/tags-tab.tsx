import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Chip } from '@/components/ui/chip';
import { EmptyState } from '@/components/ui/empty-state';
import { Icon } from '@/components/ui/icon';
import { ListItem } from '@/components/ui/list-item';
import { useToast } from '@/components/ui/toast';
import { SectionHeader } from '@/components/ui/section-header';
import type { ContactDetail } from '@/features/contacts/api/use-contact-detail';
import {
  useAddContactTag,
  useRemoveContactTag,
  useWorkspaceTags,
} from '@/features/contacts/api/use-contact-tags';
import { describeApiError } from '@/lib/describe-api-error';
import { useTheme } from '@/theme/use-theme';

interface TagsTabProps {
  contact: ContactDetail;
  workspaceId: string;
}

/**
 * `contact.tags` comes embedded from useContactDetail — these are real workspace tags, distinct
 * from any derived status indicators (e.g. unread/followUp) shown elsewhere in the app, which are
 * computed client-side rather than stored as tags. The conversations list shows a preview of
 * these (`contact.tagPreview`, at most 3, plus `contact.tagCount`), so add/remove in
 * use-contact-tags.ts patches that cache too.
 *
 * Renders inline (no own scroll/list container — `ContactPanel` owns the single scroll surface).
 * Assigned tags render as removable `Chip`s (optimistic add/remove — see use-contact-tags.ts).
 */
export function TagsTab({ contact, workspaceId }: TagsTabProps) {
  const { t } = useTranslation();
  const { colors, spacing } = useTheme();
  const showToast = useToast();
  const { data: catalog } = useWorkspaceTags(workspaceId);
  const addTag = useAddContactTag(workspaceId, contact.id);
  const removeTag = useRemoveContactTag(workspaceId, contact.id);

  const onError = (error: unknown) =>
    showToast({ message: describeApiError(error, t), tone: 'danger' });

  const assignedIds = new Set(contact.tags.map((tag) => tag.id));
  const available = (catalog ?? []).filter((tag) => !assignedIds.has(tag.id));

  return (
    <View style={styles.container}>
      <SectionHeader title={t('contacts.assignedTags')} />
      {contact.tags.length === 0 ? (
        <EmptyState icon="tag" title={t('contacts.noTags')} />
      ) : (
        <View style={[styles.chipRow, { paddingHorizontal: spacing.md, gap: spacing.xs }]}>
          {contact.tags.map((tag) => (
            <Chip
              key={tag.id}
              label={tag.name}
              tone="brand"
              leading="tag"
              onRemove={() => removeTag.mutate(tag.id, { onError })}
            />
          ))}
        </View>
      )}

      {available.length > 0 ? (
        <>
          <SectionHeader title={t('contacts.addTag')} />
          {available.map((item) => (
            <ListItem
              key={item.id}
              title={item.name}
              trailing={<Icon name="circle-plus" size={20} color={colors.brand} />}
              onPress={() => addTag.mutate(item, { onError })}
            />
          ))}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
});
