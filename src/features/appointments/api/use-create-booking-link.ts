import { useMutation, useQueryClient } from '@tanstack/react-query';

import { apiClient } from '@/api/client';
import { ApiError } from '@/api/errors';
import type { operations } from '@/api/generated/schema';
import { queryKeys } from '@/api/query-keys';

type CreateBookingLinkOperation = operations['appointments.createBookingLink'];
type CreateBookingLinkInput =
  CreateBookingLinkOperation['requestBody']['content']['application/json'];
export type BookingLinkResult =
  CreateBookingLinkOperation['responses'][201]['content']['application/json'];

/** `send: true` posts the link into the conversation as a button template (and pauses the bot for
 * 24h server-side, so the conversation detail is refetched); `send: false` only returns the URL so
 * the agent can open it on the customer's behalf. */
export function useCreateBookingLink(workspaceId: string, conversationId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: CreateBookingLinkInput): Promise<BookingLinkResult> => {
      const { data, error } = await apiClient.POST(
        '/v1/conversations/{conversationId}/appointment-booking-link',
        { params: { path: { conversationId } }, body: input },
      );
      if (error) throw new ApiError(error);
      return data;
    },
    onSuccess: (_result, input) => {
      if (!input.send) return;
      void queryClient.invalidateQueries({
        queryKey: queryKeys.ws.conversations.detail(workspaceId, conversationId),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.ws.messages.list(workspaceId, conversationId),
      });
    },
  });
}
