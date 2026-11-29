import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';

import { apiClient } from '@/api/client';

import { useContactAppointments } from './use-contact-appointments';

jest.mock('@/api/client', () => ({
  apiClient: { GET: jest.fn() },
}));

const mockGet = apiClient.GET as jest.Mock;
afterEach(() => mockGet.mockReset());

describe('useContactAppointments', () => {
  it('shares one drained request across contacts and narrows per contact', async () => {
    mockGet.mockResolvedValue({
      data: {
        data: [
          { id: 'a1', contactId: 'c-1' },
          { id: 'a2', contactId: 'c-2' },
        ],
        pageCount: 1,
      },
      error: undefined,
    });
    const queryClient = new QueryClient();
    function Wrapper({ children }: PropsWithChildren) {
      return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
    }

    const first = await renderHook(() => useContactAppointments('ws-1', 'c-1', 'next'), {
      wrapper: Wrapper,
    });
    await waitFor(() => expect(first.result.current.isSuccess).toBe(true));
    const second = await renderHook(() => useContactAppointments('ws-1', 'c-2', 'next'), {
      wrapper: Wrapper,
    });
    await waitFor(() => expect(second.result.current.isSuccess).toBe(true));

    expect(first.result.current.data?.map((a) => a.id)).toEqual(['a1']);
    expect(second.result.current.data?.map((a) => a.id)).toEqual(['a2']);
    expect(mockGet).toHaveBeenCalledTimes(1);
    queryClient.clear();
  });
});
