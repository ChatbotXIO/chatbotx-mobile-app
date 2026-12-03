import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Chip } from '@/components/ui/chip';
import { ErrorBanner } from '@/components/ui/error-banner';
import { FilterChip } from '@/components/ui/filter-chip';
import { Text } from '@/components/ui/text';
import { useConversationFilters } from '@/features/conversations/stores/use-conversation-filters';
import { usePermissions, useWorkspaceMembersList } from '@/features/permissions/use-permissions';
import { describeApiError } from '@/lib/describe-api-error';
import { useAuthStore } from '@/stores/use-auth-store';

interface AssigneeFilterSectionProps {
  workspaceId: string;
}

/** Uses the same member list as permissions and assignment; member choices carry user IDs. */
export function AssigneeFilterSection({ workspaceId }: AssigneeFilterSectionProps) {
  const { t } = useTranslation();
  const currentUserId = useAuthStore((state) => state.user?.id);
  const assignedId = useConversationFilters((state) => state.assignedId);
  const setAssignedId = useConversationFilters((state) => state.setAssignedId);
  const { data: members } = useWorkspaceMembersList(workspaceId);
  const { onlyAssignedContacts, isLoading, error, refetch } = usePermissions(workspaceId);

  return (
    <View testID="assignee-filter-section" style={styles.section}>
      <Text variant="caption" color="secondary">
        {t('conversations.assignee')}
      </Text>
      {isLoading ? (
        <ActivityIndicator />
      ) : error ? (
        <ErrorBanner
          message={describeApiError(error, t)}
          actionLabel={t('common.retry')}
          onAction={refetch}
        />
      ) : onlyAssignedContacts ? (
        <Chip
          label={t('conversations.quickFilterMine')}
          selected
          tone="brand"
          disabled
          onPress={() => setAssignedId(currentUserId)}
        />
      ) : (
        <View style={styles.chipRow}>
          <FilterChip
            label={t('conversations.filterAll')}
            active={assignedId == null}
            onPress={() => setAssignedId(undefined)}
          />
          {currentUserId ? (
            <FilterChip
              label={t('conversations.quickFilterMine')}
              active={assignedId === currentUserId}
              onPress={() => setAssignedId(currentUserId)}
            />
          ) : null}
          <FilterChip
            label={t('conversations.unassigned')}
            active={assignedId === 'unassigned'}
            onPress={() => setAssignedId('unassigned')}
          />
          {(members ?? [])
            .filter((member) => member.userId !== currentUserId)
            .map((member) => (
              <FilterChip
                key={member.id}
                label={member.user.name ?? t('conversations.unnamed')}
                active={assignedId === member.userId}
                onPress={() => setAssignedId(member.userId)}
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
