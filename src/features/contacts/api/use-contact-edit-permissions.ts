import { useWorkspaceMembersList } from '@/features/permissions/use-permissions';
import { useAuthStore } from '@/stores/use-auth-store';

/** Reuses the members cache, but editing stays closed until the current membership is known. */
export function useContactEditPermissions(workspaceId: string) {
  const userId = useAuthStore((state) => state.user?.id);
  const { data: members, error } = useWorkspaceMembersList(workspaceId);
  const member = workspaceId && userId && !error ? members?.find((m) => m.userId === userId) : null;
  const permissions = member ? member.permissions : null;
  const canEditContact = Boolean(permissions && (permissions.superAdmin || permissions.contacts));

  return {
    canEditContact,
    canEditEmailAndPhone: Boolean(
      canEditContact && permissions && (permissions.superAdmin || permissions.emailAndPhone),
    ),
  };
}
