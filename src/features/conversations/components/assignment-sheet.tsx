import type { BottomSheetModal } from '@gorhom/bottom-sheet';
import { BottomSheetFlatList } from '@gorhom/bottom-sheet';
import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator } from 'react-native';

import { ApiError, normalizeApiError } from '@/api/errors';
import { Avatar } from '@/components/ui/avatar';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorBanner } from '@/components/ui/error-banner';
import { Icon } from '@/components/ui/icon';
import { ListItem } from '@/components/ui/list-item';
import { SectionHeader } from '@/components/ui/section-header';
import { SheetModal } from '@/components/ui/sheet';
import type { ConversationAssignee } from '@/features/conversations/api/use-conversation-actions';
import { useWorkspaceMembersList } from '@/features/permissions/use-permissions';
import { useTeamsList } from '@/features/settings/api/use-teams';
import { describeApiError } from '@/lib/describe-api-error';
import { useAuthStore } from '@/stores/use-auth-store';
import { useTheme } from '@/theme/use-theme';

interface AssignmentSheetProps {
  sheetRef: RefObject<BottomSheetModal | null>;
  workspaceId: string;
  showTeams?: boolean;
  onAssign: (assignee: ConversationAssignee) => void;
}

export function AssignmentSheet({
  sheetRef,
  workspaceId,
  showTeams = false,
  onAssign,
}: AssignmentSheetProps) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const { data: members } = useWorkspaceMembersList(workspaceId);
  const currentUserId = useAuthStore((state) => state.user?.id);
  const teams = useTeamsList(showTeams ? workspaceId : '');
  const teamError = teams.error;
  const unavailable =
    teamError instanceof ApiError &&
    (teamError.body.status === 403 || teamError.body.status === 404) &&
    !['workspaceBlocked', 'mustChangePassword'].includes(normalizeApiError(teamError).kind);

  function select(assignee: ConversationAssignee) {
    onAssign(assignee);
    sheetRef.current?.dismiss();
  }

  return (
    <SheetModal ref={sheetRef} snapPoints={['50%', '80%']} scrollable>
      <BottomSheetFlatList
        data={members ?? []}
        keyExtractor={(member) => member.id}
        ListHeaderComponent={
          <>
            <ListItem title={t('conversations.unassign')} onPress={() => select(null)} />
            {showTeams ? <SectionHeader title={t('settings.members')} /> : null}
          </>
        }
        ListEmptyComponent={
          <EmptyState
            title={t('settings.noMembers')}
            description={t('conversations.noOtherMembers')}
          />
        }
        renderItem={({ item }) => (
          <ListItem
            title={item.user.name ?? t('conversations.unnamed')}
            subtitle={item.userId === currentUserId ? t('conversations.preview.you') : undefined}
            leading={
              <Avatar
                uri={item.user.image}
                name={item.user.name ?? t('conversations.unnamed')}
                size={36}
              />
            }
            onPress={() => select({ kind: 'user', user: { ...item.user, id: item.userId } })}
          />
        )}
        ListFooterComponent={
          showTeams && !unavailable ? (
            <>
              <SectionHeader title={t('settings.teams')} />
              {teams.isPending ? (
                <ActivityIndicator accessibilityLabel={t('common.loading')} />
              ) : null}
              {teamError ? (
                <ErrorBanner
                  message={describeApiError(teamError, t)}
                  actionLabel={t('common.retry')}
                  onAction={() => void teams.refetch()}
                />
              ) : null}
              {!teamError && teams.data?.length === 0 ? (
                <EmptyState icon="users-round" title={t('settings.noTeams')} compact />
              ) : null}
              {teams.data?.map((team) => (
                <ListItem
                  key={team.id}
                  title={team.name}
                  leading={<Icon name="users-round" color={colors.textSecondary} />}
                  onPress={() => select({ kind: 'team', team })}
                />
              ))}
            </>
          ) : undefined
        }
      />
    </SheetModal>
  );
}
