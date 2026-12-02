import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiClient } from '@/api/client';
import { ApiError } from '@/api/errors';
import { queryKeys } from '@/api/query-keys';
import { fetchAllPages, MAX_PER_PAGE } from '@/api/pagination';
import type { ContactDetail, ContactTag } from '@/features/contacts/api/use-contact-detail';
import {
  conversationListPredicate,
  patchConversationListCache,
  rollbackConversationListCache,
  type ConversationListSnapshot,
} from '@/features/conversations/lib/patch-conversation-list-cache';
import {
  addTagToPreview,
  mapContactTags,
  removeTagFromPreview,
} from '@/features/conversations/lib/conversation-tags';
import { invalidateContactListsForContacts } from '@/features/contacts/lib/invalidate-contact-lists';
import { toContactIdentifier } from '@/features/contacts/lib/contact-identifier';

export type WorkspaceTag = ContactTag;

/**
 * Available-tags picker source: `tags.list` (`GET /v1/tags`), drained across pages — the
 * workspace's full tag catalog, separate from a contact's assigned tags (which come embedded in
 * useContactDetail's `tags` field).
 */
export function useWorkspaceTags(workspaceId: string | null) {
  return useQuery({
    queryKey: queryKeys.ws.tags.catalog(workspaceId ?? ''),
    enabled: workspaceId !== null,
    queryFn: () =>
      fetchAllPages(async (page) => {
        const { data, error } = await apiClient.GET('/v1/tags', {
          params: { query: { page, perPage: MAX_PER_PAGE } },
        });
        if (error) throw new ApiError(error);
        return data;
      }),
  });
}

/**
 * `contacts.addTags` — `POST /v1/contacts/{identifier}/tags`, body `{ tagIds: string[] }`.
 *
 * Optimistic: takes the full tag object (not just an id) so `onMutate` can push it straight into
 * the cached contact-detail's `tags` array and the UI shows the new chip immediately.
 * Also patches the conversations-list tag preview. On error only this tag is reverted (concurrent
 * tag mutations stay intact), the list patch is rolled back via its snapshot, and the detail is
 * invalidated; `onSettled` invalidates contact and conversation lists to reconcile with server
 * truth (the response body is untyped in the generated
 * schema, so there's nothing authoritative to merge in on success).
 */
export function useAddContactTag(workspaceId: string, contactId: string) {
  const queryClient = useQueryClient();
  const detailKey = queryKeys.ws.contacts.detail(workspaceId, contactId);

  return useMutation({
    mutationFn: async (tag: WorkspaceTag) => {
      const { error } = await apiClient.POST('/v1/contacts/{identifier}/tags', {
        params: { path: { identifier: toContactIdentifier(contactId) } },
        body: { tagIds: [tag.id] },
      });
      if (error) throw new ApiError(error);
    },
    onMutate: async (tag: WorkspaceTag) => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: detailKey }),
        queryClient.cancelQueries({ predicate: conversationListPredicate(workspaceId) }),
      ]);
      const previous = queryClient.getQueryData<ContactDetail>(detailKey);
      const alreadyAssigned = previous?.tags.some((existing) => existing.id === tag.id) ?? false;
      const added = !!previous && !alreadyAssigned;
      // Without the cached detail we can't tell whether the tag is already assigned (it may sit
      // outside a full preview), so patching could count it twice — leave the lists to the refetch.
      const conversationsSnapshot: ConversationListSnapshot =
        added
          ? patchConversationListCache(
              queryClient,
              workspaceId,
              mapContactTags(contactId, (contact) =>
                addTagToPreview(contact, { id: tag.id, name: tag.name, color: tag.color }),
              ),
            )
          : new Map();
      if (previous && added) {
        queryClient.setQueryData<ContactDetail>(detailKey, {
          ...previous,
          tags: [...previous.tags, tag],
        });
      }
      return { added, conversationsSnapshot };
    },
    onError: (_err, tag, context) => {
      // Revert only a tag this mutation added (a tag that was already present stays), and only
      // this tag so concurrent tag mutations are not undone with it.
      if (context?.added) {
        queryClient.setQueryData<ContactDetail>(detailKey, (current) =>
          current ? { ...current, tags: current.tags.filter((t) => t.id !== tag.id) } : current,
        );
      }
      if (context) rollbackConversationListCache(queryClient, context.conversationsSnapshot);
      void queryClient.invalidateQueries({ queryKey: detailKey });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ predicate: conversationListPredicate(workspaceId) });
      invalidateContactListsForContacts(queryClient, workspaceId, [contactId]);
    },
  });
}

/** `contacts.removeTags` —
 * `DELETE /v1/contacts/{identifier}/tags`, body `{ tagIds: string[] }`.
 * Optimistic: removes the tag from the cached contact-detail's `tags` array and the
 * conversations-list tag preview immediately, rolls both back on error (refetching the detail),
 * and refetches contact and conversation lists on settle. */
export function useRemoveContactTag(workspaceId: string, contactId: string) {
  const queryClient = useQueryClient();
  const detailKey = queryKeys.ws.contacts.detail(workspaceId, contactId);

  return useMutation({
    mutationFn: async (tagId: string) => {
      const { error } = await apiClient.DELETE('/v1/contacts/{identifier}/tags', {
        params: { path: { identifier: toContactIdentifier(contactId) } },
        body: { tagIds: [tagId] },
      });
      if (error) throw new ApiError(error);
    },
    onMutate: async (tagId: string) => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: detailKey }),
        queryClient.cancelQueries({ predicate: conversationListPredicate(workspaceId) }),
      ]);
      const previous = queryClient.getQueryData<ContactDetail>(detailKey);
      const notAssigned = previous ? !previous.tags.some((tag) => tag.id === tagId) : false;
      // Mirrors the add path's guard: a tag the cached detail doesn't hold would be un-counted.
      const conversationsSnapshot: ConversationListSnapshot = notAssigned
        ? new Map()
        : patchConversationListCache(
            queryClient,
            workspaceId,
            mapContactTags(contactId, (contact) => removeTagFromPreview(contact, tagId)),
          );
      if (previous) {
        queryClient.setQueryData<ContactDetail>(detailKey, {
          ...previous,
          tags: previous.tags.filter((tag) => tag.id !== tagId),
        });
      }
      return { removedTag: previous?.tags.find((tag) => tag.id === tagId), conversationsSnapshot };
    },
    onError: (_err, _tagId, context) => {
      // Restore only this tag so concurrent tag mutations are not undone with it.
      const removedTag = context?.removedTag;
      if (removedTag) {
        queryClient.setQueryData<ContactDetail>(detailKey, (current) =>
          current && !current.tags.some((t) => t.id === removedTag.id)
            ? { ...current, tags: [...current.tags, removedTag] }
            : current,
        );
      }
      if (context) rollbackConversationListCache(queryClient, context.conversationsSnapshot);
      void queryClient.invalidateQueries({ queryKey: detailKey });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ predicate: conversationListPredicate(workspaceId) });
      invalidateContactListsForContacts(queryClient, workspaceId, [contactId]);
    },
  });
}
