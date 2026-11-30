import { useMutation, useQueryClient } from '@tanstack/react-query';

import { apiClient } from '@/api/client';
import { ApiError } from '@/api/errors';
import { queryKeys } from '@/api/query-keys';
import { useSendStatusStore } from '@/features/chat/stores/use-send-status-store';
import type { ListMessagesResponse, Message } from './use-messages-infinite';

/**
 * Message edit/delete/like/hide/resend, matching the exact request shapes read from
 * `messages.{update,delete,changeAttributes}` in src/api/generated/schema.ts:
 * - edit: PUT /v1/conversations/{conversationId}/messages/{messageId} body `{ createdAt, newText, newAttachmentPath?,
 *   newAttachmentPublicUrl?, newAttachmentMimeType?, newAttachmentName?, newAttachmentSize?,
 *   removeAttachment? }` — text-only edit here, attachment-replace is out of scope for this phase.
 * - delete: DELETE .../messages/{messageId} body `{ createdAt }`.
 * - like/hide: POST .../messages/{messageId}/attributes body `{ createdAt, liked?, hidden? }` —
 *   this endpoint IS the like/hide mechanism (no separate dedicated endpoints exist).
 * - resend: POST .../messages/{messageId}/resend body `{ createdAt }`, answers `202 { id, queued }`.
 *   The outcome is not in the response: the worker answers over realtime `messageFailed`
 *   (`sendError` set again, or `null` on success), so resend never invalidates on success.
 *
 * All four require `createdAt` in the body alongside the path id — the messages table is
 * evidently keyed/partitioned by (id, createdAt), not id alone.
 */

function patchMessageInCache(
  queryClient: ReturnType<typeof useQueryClient>,
  queryKey: readonly unknown[],
  messageId: string,
  patch: Partial<Message>,
) {
  queryClient.setQueryData<{ pages: ListMessagesResponse[]; pageParams: unknown[] }>(
    queryKey,
    (old) => {
      if (!old) return old;
      return {
        ...old,
        pages: old.pages.map((page) => ({
          ...page,
          data: page.data.map((message) =>
            message.id === messageId ? { ...message, ...patch } : message,
          ),
        })),
      };
    },
  );
}

function findCachedMessage(
  queryClient: ReturnType<typeof useQueryClient>,
  queryKey: readonly unknown[],
  messageId: string,
): Message | undefined {
  const data = queryClient.getQueryData<{ pages: ListMessagesResponse[] }>(queryKey);
  for (const page of data?.pages ?? []) {
    const found = page.data.find((message) => message.id === messageId);
    if (found) return found;
  }
  return undefined;
}

export function useEditMessage(workspaceId: string, conversationId: string) {
  const queryClient = useQueryClient();
  const queryKey = queryKeys.ws.messages.list(workspaceId, conversationId);

  return useMutation({
    mutationFn: async (params: { messageId: string; createdAt: string; newText: string }) => {
      const { error } = await apiClient.PUT(
        '/v1/conversations/{conversationId}/messages/{messageId}',
        {
          params: { path: { conversationId, messageId: params.messageId } },
          body: { createdAt: params.createdAt, newText: params.newText },
        },
      );
      if (error) throw new ApiError(error);
    },
    onMutate: async (params) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = findCachedMessage(queryClient, queryKey, params.messageId);
      patchMessageInCache(queryClient, queryKey, params.messageId, { text: params.newText });
      return { previous };
    },
    onError: (_error, params, context) => {
      if (context?.previous) {
        patchMessageInCache(queryClient, queryKey, params.messageId, {
          text: context.previous.text,
        });
      }
      // The optimistic patch plus realtime keep the list current on success; only a failure needs
      // a refetch to reconcile.
      void queryClient.invalidateQueries({ queryKey });
    },
  });
}

export function useDeleteMessage(workspaceId: string, conversationId: string) {
  const queryClient = useQueryClient();
  const queryKey = queryKeys.ws.messages.list(workspaceId, conversationId);

  return useMutation({
    mutationFn: async (params: { messageId: string; createdAt: string }) => {
      const { error } = await apiClient.DELETE(
        '/v1/conversations/{conversationId}/messages/{messageId}',
        {
          params: { path: { conversationId, messageId: params.messageId } },
          body: { createdAt: params.createdAt },
        },
      );
      if (error) throw new ApiError(error);
    },
    onMutate: async (params) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = findCachedMessage(queryClient, queryKey, params.messageId);
      patchMessageInCache(queryClient, queryKey, params.messageId, {
        deletedAt: new Date().toISOString(),
      });
      return { previous };
    },
    onError: (_error, params, context) => {
      if (context?.previous) {
        patchMessageInCache(queryClient, queryKey, params.messageId, {
          deletedAt: context.previous.deletedAt,
        });
      }
      void queryClient.invalidateQueries({ queryKey });
    },
  });
}

/** No optimistic cache patch here (unlike edit/delete above) — `attributes` is a loose JSON-value
 * union in the generated schema with no reliable current-liked/hidden shape to read or merge into,
 * so this just fires the mutation and lets `onSettled` invalidation reflect the change. */
export function useSetMessageAttributes(workspaceId: string, conversationId: string) {
  const queryClient = useQueryClient();
  const queryKey = queryKeys.ws.messages.list(workspaceId, conversationId);

  return useMutation({
    mutationFn: async (params: {
      messageId: string;
      createdAt: string;
      liked?: boolean;
      hidden?: boolean;
    }) => {
      const { error } = await apiClient.POST(
        '/v1/conversations/{conversationId}/messages/{messageId}/attributes',
        {
          params: { path: { conversationId, messageId: params.messageId } },
          body: { createdAt: params.createdAt, liked: params.liked, hidden: params.hidden },
        },
      );
      if (error) throw new ApiError(error);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey });
    },
  });
}

/** Store key for a resend: the row's `clientId` when it has one, else its server id. */
export function resendTrackingKey(message: Pick<Message, 'id' | 'clientId'>): string {
  return message.clientId ?? message.id;
}

/** Re-queues a message the channel rejected (a server row carrying `sendError`). Optimistically
 * clears `sendError` — hiding Resend closes the double-tap window that would 409 — and tracks the
 * send so the bubble reads "sending" until realtime `messageFailed` settles it. No invalidate on
 * success: the worker hasn't run yet, so a refetch could bring back the stale `sendError`. */
export function useResendMessage(workspaceId: string, conversationId: string) {
  const queryClient = useQueryClient();
  const queryKey = queryKeys.ws.messages.list(workspaceId, conversationId);

  return useMutation({
    mutationFn: async (params: { message: Message }) => {
      const { error } = await apiClient.POST(
        '/v1/conversations/{conversationId}/messages/{messageId}/resend',
        {
          params: { path: { conversationId, messageId: params.message.id } },
          body: { createdAt: params.message.createdAt },
        },
      );
      if (error) throw new ApiError(error);
    },
    onMutate: async ({ message }) => {
      // Patch and track synchronously, before any await: a second tap in the same tick must see
      // `sendError` already cleared (Resend hidden) instead of firing a POST that would 409.
      const previous = findCachedMessage(queryClient, queryKey, message.id);
      patchMessageInCache(queryClient, queryKey, message.id, { sendError: null });
      const key = resendTrackingKey(message);
      const store = useSendStatusStore.getState();
      store.startTracking(key, conversationId);
      store.attachMessageId(key, message.id);
      await queryClient.cancelQueries({ queryKey });
      return { previous };
    },
    onError: (_error, { message }, context) => {
      if (context?.previous) {
        patchMessageInCache(queryClient, queryKey, message.id, {
          sendError: context.previous.sendError,
        });
      }
      useSendStatusStore.getState().stopTracking(resendTrackingKey(message));
      void queryClient.invalidateQueries({ queryKey });
    },
  });
}
