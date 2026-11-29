import { useQuery } from '@tanstack/react-query';

import { apiClient } from '@/api/client';
import { ApiError } from '@/api/errors';
import { queryKeys } from '@/api/query-keys';

import { availabilityRange } from '../lib/group-slots';

/** Bookable slots for the next 90 days. `timezone` is the calendar's own zone (from the calendar
 * list), which fixes the day boundaries of the requested range. */
export function useCalendarAvailability(
  workspaceId: string,
  calendarId: string | null,
  timezone: string | null,
  contactId: string,
) {
  return useQuery({
    queryKey: queryKeys.ws.appointmentCalendars.availability(workspaceId, calendarId ?? '', {
      contactId,
    }),
    enabled: calendarId !== null && timezone !== null,
    // Slots go stale quickly (other bookings, calendar edits); always refetch on mount.
    staleTime: 0,
    queryFn: async () => {
      const { startDate, endDate } = availabilityRange(timezone ?? 'UTC');
      const { data, error } = await apiClient.GET('/v1/appointment-calendars/{id}/availability', {
        params: { path: { id: calendarId ?? '' }, query: { startDate, endDate, contactId } },
      });
      if (error) throw new ApiError(error);
      return data.slots;
    },
  });
}
