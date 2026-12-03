import { useInfiniteQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';

import { apiClient } from '@/api/client';
import { ApiError } from '@/api/errors';
import { getNextPageParam } from '@/api/pagination';
import { queryKeys } from '@/api/query-keys';
import type { operations } from '@/api/generated/schema';
import {
  conversationFiltersSnapshot,
  useConversationFilters,
} from '@/features/conversations/stores/use-conversation-filters';
import { usePermissions } from '@/features/permissions/use-permissions';
import { useAuthStore } from '@/stores/use-auth-store';

/**
 * Request/response types derived directly from the generated schema's `operations` map, so they
 * always match the `conversations.list` operation exactly (do not hand-declare these, the operation
 * gets regenerated whenever `pnpm generate:api` reruns). The response shape matches
 * api/pagination.ts's `CursorPage<T>` (`{ data, nextCursor, prevCursor }`), so this hook uses the
 * shared helpers.
 */
type ListConversationsOperation = operations['conversations.list'];
type AllListConversationsResponses =
  ListConversationsOperation['responses'][200]['content']['application/json'];
/** `view: "full"` retains contact, message, and inbox details the mobile conversation UI needs. */
export type ListConversationsResponse = Extract<
  AllListConversationsResponses,
  { data: { contactInboxes: { adReferral: unknown }[] }[] }
>;
export type ConversationListItem = ListConversationsResponse['data'][number];

const PER_PAGE = 30;

/**
 * `onlyAssignedContacts` (from `usePermissions`) forces `assignedId` to the current user's own
 * id, overriding any manual "assigned to" filter — a restricted member must not be able to browse
 * other agents' conversations by picking a different filter value. Unrestricted members keep
 * whatever the filter store holds (including "unassigned"/other-user values).
 */
export function useConversationsInfinite(workspaceId: string | null) {
  // `conversationFiltersSnapshot` builds a fresh object per call, and zustand v5's
  // useSyncExternalStore compares selector results with Object.is (no shallow fallback,
  // unlike v4) — without useShallow this re-renders on every render and infinite-loops.
  const filters = useConversationFilters(useShallow(conversationFiltersSnapshot));
  const currentUserId = useAuthStore((state) => state.user?.id);
  const {
    onlyAssignedContacts,
    isLoading: isPermissionsLoading,
    error: permissionsError,
  } = usePermissions(workspaceId);
  const assignedId = onlyAssignedContacts ? currentUserId : filters.assignedId;
  // The store (including persisted Mine selections) carries bare user IDs. The API requires
  // u_<id> for users and the literal "unassigned"; null/undefined mean no assignee filter.
  const effectiveAssignedId =
    assignedId && /^\d+$/.test(assignedId) ? `u_${assignedId}` : (assignedId ?? undefined);
  const contactFilter = useConversationFilters((state) =>
    workspaceId ? state.contactFilterByWorkspace[workspaceId] : undefined,
  );
  const effectiveFilters = useMemo(
    () => ({ ...filters, assignedId: effectiveAssignedId, contactFilter }),
    [filters, effectiveAssignedId, contactFilter],
  );
  const canFetch =
    workspaceId !== null &&
    !isPermissionsLoading &&
    !permissionsError &&
    (!onlyAssignedContacts || Boolean(currentUserId));

  return useInfiniteQuery({
    // A disabled query still reads its cache. Keep it separate until the scope is known.
    queryKey: queryKeys.ws.conversations.list(
      workspaceId ?? '',
      canFetch ? effectiveFilters : { unavailable: true },
    ),
    enabled: canFetch,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }): Promise<ListConversationsResponse> => {
      // Manual refetch bypasses `enabled`.
      if (!canFetch) throw new Error('Conversation query scope is unavailable');

      const { data, error } = await apiClient.GET('/v1/conversations', {
        params: {
          query: {
            view: 'full',
            botCategory: effectiveFilters.botCategory,
            assignedId: effectiveFilters.assignedId,
            channel: effectiveFilters.channel,
            // `status` and `tags` accept the same enum; the filter store's value is sent as `tags`.
            tags: effectiveFilters.status,
            keyword: effectiveFilters.keyword || undefined,
            botEnabled: effectiveFilters.botEnabled,
            contactFilter: effectiveFilters.contactFilter,
            cursor: pageParam,
            perPage: PER_PAGE,
          },
        },
      });
      if (error) {
        throw new ApiError(error);
      }
      return data as ListConversationsResponse;
    },
    getNextPageParam,
  });
}
