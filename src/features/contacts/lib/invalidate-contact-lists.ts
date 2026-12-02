import type { QueryClient } from '@tanstack/react-query';

import { invalidateInfiniteQueriesWhere } from '@/api/invalidate-infinite';
import { isWorkspaceQuery } from '@/api/query-keys';
import type { ListContactsResponse } from '@/features/contacts/api/use-contacts-infinite';

type ContactRow = ListContactsResponse['data'][number];

/** Matches every paginated contacts-list query for this workspace (any filter combination). */
export function contactListPredicate(workspaceId: string) {
  return (query: { queryKey: readonly unknown[] }) =>
    isWorkspaceQuery(query.queryKey, workspaceId) &&
    query.queryKey[2] === 'contacts' &&
    query.queryKey[3] === 'list';
}

/** Invalidates only the contacts-list queries whose cached rows include one of `contactIds`. */
export function invalidateContactListsForContacts(
  queryClient: QueryClient,
  workspaceId: string,
  contactIds: Iterable<string>,
): void {
  const ids = new Set(contactIds);
  invalidateInfiniteQueriesWhere<ContactRow>(
    queryClient,
    contactListPredicate(workspaceId),
    (row) => ids.has(row.id),
  );
}
