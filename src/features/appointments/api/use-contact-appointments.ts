import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';

import { apiClient } from '@/api/client';
import { ApiError } from '@/api/errors';
import { fetchAllPages, MAX_PER_PAGE } from '@/api/pagination';
import { queryKeys } from '@/api/query-keys';
import type { operations } from '@/api/generated/schema';

type ListAppointmentsResponse =
  operations['appointments.list']['responses'][200]['content']['application/json'];
export type AppointmentItem = ListAppointmentsResponse['data'][number];

const LIST_STALE_MS = 30_000;

export type AppointmentTab = 'next' | 'past';

/** `GET /v1/appointments` has no `contactId` filter yet, so the workspace list is drained once per
 * tab (shared by every contact via the cache) and narrowed to this contact with `select`. Replace
 * with a server-side filter once the backend adds one. */
export function useContactAppointments(
  workspaceId: string | null,
  contactId: string,
  tab: AppointmentTab,
) {
  const selectContact = useCallback(
    (all: AppointmentItem[]) => all.filter((appointment) => appointment.contactId === contactId),
    [contactId],
  );

  return useQuery({
    queryKey: queryKeys.ws.appointments.list(workspaceId ?? '', { tab }),
    enabled: workspaceId !== null,
    select: selectContact,
    // Shared drain: switching contacts within this window is a cache hit. Booking/cancelling
    // invalidates it explicitly.
    staleTime: LIST_STALE_MS,
    queryFn: (): Promise<AppointmentItem[]> =>
      fetchAllPages(async (page) => {
        const { data, error } = await apiClient.GET('/v1/appointments', {
          params: { query: { page, perPage: MAX_PER_PAGE, tab } },
        });
        if (error) throw new ApiError(error);
        return data;
      }),
  });
}
