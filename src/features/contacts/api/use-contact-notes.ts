import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';

import { apiClient } from '@/api/client';
import { ApiError } from '@/api/errors';
import { queryKeys } from '@/api/query-keys';
import type { ContactDetail } from '@/features/contacts/api/use-contact-detail';
import { toContactIdentifier } from '@/features/contacts/lib/contact-identifier';

/** Max note length enforced by the API (1-1000 characters). */
export const MAX_NOTE_LENGTH = 1000;

export type ContactNote = ContactDetail['contactNotes'][number];

type DetailKey = ReturnType<typeof queryKeys.ws.contacts.detail>;

/** Immutably rewrites `contactNotes` on the cached contact detail; no-op when nothing is cached. */
function patchNotes(
  queryClient: QueryClient,
  detailKey: DetailKey,
  fn: (notes: ContactNote[]) => ContactNote[],
) {
  queryClient.setQueryData<ContactDetail>(detailKey, (previous) =>
    previous ? { ...previous, contactNotes: fn(previous.contactNotes ?? []) } : previous,
  );
}

/**
 * Create / edit / delete for a contact's internal notes. Notes are embedded on the contact
 * detail, whose query fans out to 3 endpoints, so mutations write straight into that cache
 * instead of invalidating it. Create and update return the full note, so the server response is
 * merged in (like `useResendMessage`); delete is optimistic with snapshot rollback (like
 * `useAddContactTag`).
 */
export function useContactNoteMutations(workspaceId: string, contactId: string) {
  const queryClient = useQueryClient();
  const identifier = toContactIdentifier(contactId);
  const detailKey = queryKeys.ws.contacts.detail(workspaceId, contactId);

  const create = useMutation({
    mutationFn: async (text: string) => {
      const { data, error } = await apiClient.POST('/v1/contacts/{identifier}/notes', {
        params: { path: { identifier } },
        body: { text },
      });
      if (error) throw new ApiError(error);
      return data as ContactNote;
    },
    onSuccess: (note) => patchNotes(queryClient, detailKey, (notes) => [note, ...notes]),
  });

  const update = useMutation({
    mutationFn: async ({ noteId, text }: { noteId: string; text: string }) => {
      const { data, error } = await apiClient.PUT('/v1/contacts/{identifier}/notes/{noteId}', {
        params: { path: { identifier, noteId } },
        body: { text },
      });
      if (error) throw new ApiError(error);
      return data as ContactNote;
    },
    onSuccess: (note) =>
      patchNotes(queryClient, detailKey, (notes) =>
        notes.map((n) => (n.id === note.id ? note : n)),
      ),
  });

  const remove = useMutation({
    mutationFn: async (noteId: string) => {
      const { error } = await apiClient.DELETE('/v1/contacts/{identifier}/notes/{noteId}', {
        params: { path: { identifier, noteId } },
      });
      if (error) throw new ApiError(error);
    },
    onMutate: async (noteId: string) => {
      await queryClient.cancelQueries({ queryKey: detailKey });
      const previous = queryClient.getQueryData<ContactDetail>(detailKey);
      patchNotes(queryClient, detailKey, (notes) => notes.filter((n) => n.id !== noteId));
      return { previous };
    },
    onError: (_err, _noteId, context) => {
      if (context?.previous) queryClient.setQueryData(detailKey, context.previous);
    },
  });

  return { create, update, remove };
}
