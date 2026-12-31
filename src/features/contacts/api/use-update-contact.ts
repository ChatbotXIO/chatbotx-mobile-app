import { useMutation, useQueryClient } from '@tanstack/react-query';

import { apiClient } from '@/api/client';
import { ApiError } from '@/api/errors';
import { queryKeys } from '@/api/query-keys';
import { contactListPredicate } from '@/features/contacts/lib/invalidate-contact-lists';
import { toContactIdentifier } from '@/features/contacts/lib/contact-identifier';

export type ContactEditFields = 'firstName' | 'lastName' | 'email' | 'phoneNumber';
export type ContactEditValues = Record<ContactEditFields, string>;
export type ContactEditChanges = Partial<ContactEditValues>;

/** PATCH merges only submitted fields. Empty strings clear values; a 204 has no contact to merge. */
export function useUpdateContact(workspaceId: string, contactId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (changes: ContactEditChanges) => {
      const { error } = await apiClient.PATCH('/v1/contacts/{identifier}', {
        params: { path: { identifier: toContactIdentifier(contactId) } },
        body: changes,
      });
      if (error) throw new ApiError(error);
    },
    onSuccess: async () => {
      // A renamed contact can enter a filtered list that did not contain it before. Invalidate
      // every list in this workspace, including empty searches, rather than matching cached rows.
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.ws.contacts.detail(workspaceId, contactId),
        }),
        queryClient.invalidateQueries({ predicate: contactListPredicate(workspaceId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.ws.conversations.lists(workspaceId) }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.ws.conversations.details(workspaceId),
        }),
      ]);
    },
  });
}
