import { ApiError } from '@/api/errors';
import { queryClient } from '@/lib/query-client';
import { useAuthStore } from '@/stores/use-auth-store';
import { useWorkspaceStore } from '@/stores/use-workspace-store';

jest.mock('expo-network', () => ({
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));
jest.mock('@/api/auth-token', () => ({ clearAuthToken: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/realtime/use-network-reachability', () => ({ isNetworkStateReachable: jest.fn() }));

async function failWithUnauthorized() {
  await queryClient
    .fetchQuery({
      queryKey: ['unauthorized'],
      queryFn: () => Promise.reject(new ApiError({ status: 401, code: 'UNAUTHORIZED' })),
      retry: false,
    })
    .catch(() => {});
  await Promise.resolve();
}

describe('global 401 handling', () => {
  afterEach(() => {
    queryClient.clear();
    useAuthStore.setState({ status: 'pending', user: null });
    useWorkspaceStore.getState().setCurrentWorkspaceId(null);
  });

  it('signs out on a 401 while signed in, even though the token is already cleared', async () => {
    useAuthStore.setState({ status: 'signed-in' });
    await failWithUnauthorized();
    expect(useAuthStore.getState().status).toBe('signed-out');
  });

  it('does not sign out on a 401 while auth is still bootstrapping', async () => {
    useAuthStore.setState({ status: 'pending' });
    await failWithUnauthorized();
    expect(useAuthStore.getState().status).toBe('pending');
  });
});
