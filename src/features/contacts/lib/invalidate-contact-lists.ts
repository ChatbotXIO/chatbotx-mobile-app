import type { QueryClient } from '@tanstack/react-query';

import { isWorkspaceQuery } from '@/api/query-keys';
import type { ListContactsResponse } from '@/features/contacts/api/use-contacts-infinite';

type InfiniteData = { pages: ListContactsResponse[]; pageParams: unknown[] };

/**
 * Invalidates only the contacts-list queries whose cached rows include one of `contactIds` (a tag
 * change can't affect a list that never showed that contact). Uncached lists load fresh when
 * mounted anyway.
 */
export function invalidateContactListsForContacts(
  queryClient: QueryClient,
  workspaceId: string,
  contactIds: Iterable<string>,
): void {
  const ids = new Set(contactIds);
  if (ids.size === 0) return;

  for (const query of queryClient.getQueryCache().findAll({
    predicate: (q) =>
      isWorkspaceQuery(q.queryKey, workspaceId) &&
      q.queryKey[2] === 'contacts' &&
      q.queryKey[3] === 'list',
  })) {
    const data = query.state.data as InfiniteData | undefined;
    const affected = data?.pages.some((page) => page.data.some((row) => ids.has(row.id)));
    if (affected) void queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true });
  }
}
