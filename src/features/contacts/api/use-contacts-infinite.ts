import { useInfiniteQuery } from '@tanstack/react-query';

import { apiClient } from '@/api/client';
import { ApiError } from '@/api/errors';
import { queryKeys } from '@/api/query-keys';
import type { operations } from '@/api/generated/schema';
import type { ContactFilter } from '@/features/contacts/lib/contact-filter';

/**
 * `contacts.list` (`GET /v1/contacts`) uses
 * OFFSET pagination (`page`/`perPage`/`pageCount`/`totalCount`), NOT the cursor shape
 * (`{ data, nextCursor }`) every other list endpoint in this app uses — verified directly against
 * the generated schema. `api/pagination.ts`'s CursorPage helpers don't apply here; this hook
 * drives `useInfiniteQuery` with a page-number `pageParam` instead.
 *
 * KNOWN LIMITATION: unlike conversations-list, this endpoint has no first-class
 * `assignedId` field — the only way to filter contacts by assignment is the generic `contactFilter`
 * condition-builder DSL, which this app only uses for the Tags shortcut. That means `onlyAssignedContacts` (from `usePermissions`)
 * can be enforced on the conversations tab but NOT on this contacts directory — a restricted
 * member can browse the full contact list here even though their conversation view is scoped to
 * their own assignments. Closing this gap would require building the `contactFilter` DSL query,
 * which is out of scope for this pass; flagging it explicitly rather than silently leaving it.
 */
type ListContactsOperation = operations['contacts.list'];
export type ListContactsResponse =
  ListContactsOperation['responses'][200]['content']['application/json'];
export type ContactListItem = ListContactsResponse['data'][number];

const PER_PAGE = 30;

/** Most recently active first. `id` is a free-form column name on the backend; `updatedAt` is the
 * closest recency column on a contact. */
const SORT = [{ id: 'updatedAt', desc: true }];

interface ContactsInfiniteOptions {
  keyword: string;
  contactFilter?: ContactFilter;
}

export function useContactsInfinite(
  workspaceId: string | null,
  { keyword, contactFilter }: ContactsInfiniteOptions,
) {
  return useInfiniteQuery({
    queryKey: queryKeys.ws.contacts.list(workspaceId ?? '', { keyword, contactFilter, sort: SORT }),
    enabled: workspaceId !== null,
    initialPageParam: 1,
    queryFn: async ({ pageParam }): Promise<ListContactsResponse> => {
      const { data, error } = await apiClient.GET('/v1/contacts', {
        params: {
          query: {
            page: pageParam,
            perPage: PER_PAGE,
            sort: SORT,
            keyword: keyword || undefined,
            contactFilter,
            include: ['tags', 'inboxes', 'conversation'],
          },
        },
      });
      if (error) throw new ApiError(error);
      return data;
    },
    getNextPageParam: (lastPage, allPages) =>
      lastPage.data.length > 0 && allPages.length < lastPage.pageCount
        ? allPages.length + 1
        : undefined,
  });
}

/** Offset pages shift under `updatedAt desc` while the list is open, so a row can appear on two
 * pages; keep the first occurrence. */
export function flattenContactPages(pages: ListContactsResponse[] | undefined): ContactListItem[] {
  const seen = new Set<string>();
  const items: ContactListItem[] = [];
  for (const page of pages ?? []) {
    for (const contact of page.data) {
      if (seen.has(contact.id)) continue;
      seen.add(contact.id);
      items.push(contact);
    }
  }
  return items;
}
