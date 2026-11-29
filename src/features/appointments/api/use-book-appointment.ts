import { useMutation, useQueryClient } from '@tanstack/react-query';

import { apiClient } from '@/api/client';
import { ApiError } from '@/api/errors';
import type { operations } from '@/api/generated/schema';
import { queryKeys } from '@/api/query-keys';

export type BookAppointmentInput =
  operations['appointments.book']['requestBody']['content']['application/json'];

/** `appointments.book` (`POST /v1/appointments`). The customer is only notified (confirmation flow
 * sent) when both `conversationId` and `inboxId` are set; otherwise the booking is silent. On any failure the availability is refetched, since the usual causes (slot taken,
 * availability changed, contact double-booked) all mean the slot list on screen is stale. */
export function useBookAppointment(workspaceId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: BookAppointmentInput) => {
      const { data, error } = await apiClient.POST('/v1/appointments', { body: input });
      if (error) throw new ApiError(error);
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.ws.appointments.all(workspaceId) });
    },
    onError: (_error, input) => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.ws.appointmentCalendars.availability(workspaceId, input.calendarId, {
          contactId: input.contactId,
        }),
      });
    },
  });
}
