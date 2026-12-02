import type { QueryClient } from '@tanstack/react-query';

/**
 * Invalidates only the paginated (`{ pages: [{ data: Row[] }] }`) queries matching `predicate`
 * whose cached rows satisfy `rowMatches`, so lists that never showed the changed entity don't
 * refetch. Uncached lists load fresh when mounted anyway.
 */
export function invalidateInfiniteQueriesWhere<Row>(
  queryClient: QueryClient,
  predicate: (query: { queryKey: readonly unknown[] }) => boolean,
  rowMatches: (row: Row) => boolean,
): void {
  for (const query of queryClient.getQueryCache().findAll({ predicate })) {
    const data = query.state.data as { pages: { data: Row[] }[] } | undefined;
    const affected = data?.pages.some((page) => page.data.some(rowMatches));
    if (affected) void queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true });
  }
}
