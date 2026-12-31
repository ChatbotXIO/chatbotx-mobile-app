import { act, renderHook, waitFor } from '@testing-library/react-native';

import { AuthApiError, getCurrentUser } from '@/api/auth-endpoints';
import { clearAuthToken, getAuthTokens } from '@/api/auth-token';
import { brand } from '@/config/brand';
import { backoffDelay } from '@/lib/backoff';
import { useAuthStore } from '@/stores/use-auth-store';
import { parseTenant, useTenantStore, waitForTenantHydration } from '@/stores/use-tenant-store';

import { BOOTSTRAP_MAX_ATTEMPTS, useAuthBootstrap } from './use-auth-bootstrap';

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    expoConfig: {
      extra: {
        apiBaseUrl: 'https://api.example.test',
        brandColor: '#000000',
        brandId: 'test-brand',
        brandScheme: 'test-brand',
        legal: {
          privacyUrl: 'https://example.test/privacy',
          termsUrl: 'https://example.test/terms',
        },
      },
    },
  },
}));
jest.mock('expo-secure-store', () => ({
  deleteItemAsync: jest.fn(),
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
}));
jest.mock('expo-crypto', () => ({}));
jest.mock('@/api/auth-device', () => ({ getMobileDeviceId: jest.fn() }));
// Real AuthApiError / isTransientRefreshError; only the network call is replaced.
jest.mock('@/api/auth-endpoints', () => ({
  ...jest.requireActual('@/api/auth-endpoints'),
  getCurrentUser: jest.fn(),
}));
jest.mock('@/api/auth-token', () => ({
  clearAuthToken: jest.fn().mockResolvedValue(undefined),
  getAuthTokens: jest.fn(),
}));
jest.mock('@/stores/use-tenant-store', () => ({
  ...jest.requireActual('@/stores/use-tenant-store'),
  waitForTenantHydration: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/stores/use-workspace-store', () => ({
  waitForWorkspaceHydration: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/lib/backoff', () => ({ backoffDelay: jest.fn(() => 1) }));

const user = { id: 'u1', email: 'a@b.c', name: null, mustChangePassword: false };
const tokens = { accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 60_000 };

describe('useAuthBootstrap', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAuthStore.setState({ status: 'pending', user: null });
    jest.mocked(getAuthTokens).mockResolvedValue(tokens);
  });

  it('signs out without calling the API when there are no stored tokens', async () => {
    jest.mocked(getAuthTokens).mockResolvedValue(null);

    const { result } = await renderHook(() => useAuthBootstrap());
    await waitFor(() => expect(result.current.ready).toBe(true));

    expect(useAuthStore.getState().status).toBe('signed-out');
    expect(getCurrentUser).not.toHaveBeenCalled();
  });

  it('shared brand: a token without its whitelabel counts as signed out and is wiped', async () => {
    const mode = jest.replaceProperty(brand, 'tenantMode', 'shared');

    const { result } = await renderHook(() => useAuthBootstrap());
    await waitFor(() => expect(result.current.ready).toBe(true));
    mode.restore();

    expect(useAuthStore.getState().status).toBe('signed-out');
    expect(clearAuthToken).toHaveBeenCalledTimes(1);
    expect(getCurrentUser).not.toHaveBeenCalled();
  });

  it('shared brand: judges the token only after the stored whitelabel was read', async () => {
    const mode = jest.replaceProperty(brand, 'tenantMode', 'shared');
    let finishRead: () => void = () => {};
    jest
      .mocked(waitForTenantHydration)
      .mockReturnValueOnce(new Promise((resolve) => (finishRead = resolve)));
    jest.mocked(getCurrentUser).mockResolvedValue(user);

    const { result } = await renderHook(() => useAuthBootstrap());
    await act(() => new Promise((resolve) => setImmediate(resolve)));
    expect(useAuthStore.getState().status).toBe('pending');
    expect(clearAuthToken).not.toHaveBeenCalled();

    await useTenantStore.getState().setTenant(parseTenant({ origin: 'https://app.acme.test' }));
    finishRead();
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(useAuthStore.getState().status).toBe('signed-in');
    expect(clearAuthToken).not.toHaveBeenCalled();
    expect(useTenantStore.getState().tenant?.origin).toBe('https://app.acme.test');

    await useTenantStore.getState().setTenant(null);
    mode.restore();
  });

  it('signs in when /v1/me succeeds', async () => {
    jest.mocked(getCurrentUser).mockResolvedValue(user);

    const { result } = await renderHook(() => useAuthBootstrap());
    await waitFor(() => expect(result.current.ready).toBe(true));

    expect(useAuthStore.getState().status).toBe('signed-in');
    expect(result.current.unreachable).toBe(false);
  });

  it('retries a transient failure and signs in when a later attempt succeeds', async () => {
    jest
      .mocked(getCurrentUser)
      .mockRejectedValueOnce(new AuthApiError('busy', undefined, 503))
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValueOnce(user);

    const { result } = await renderHook(() => useAuthBootstrap());
    await waitFor(() => expect(result.current.ready).toBe(true));

    expect(getCurrentUser).toHaveBeenCalledTimes(3);
    expect(useAuthStore.getState().status).toBe('signed-in');
    expect(clearAuthToken).not.toHaveBeenCalled();
  });

  it('keeps the tokens and reports unreachable after the attempts run out', async () => {
    jest.mocked(getCurrentUser).mockRejectedValue(new AuthApiError('busy', undefined, 503));

    const { result } = await renderHook(() => useAuthBootstrap());
    await waitFor(() => expect(result.current.ready).toBe(true));

    expect(getCurrentUser).toHaveBeenCalledTimes(BOOTSTRAP_MAX_ATTEMPTS);
    expect(result.current.unreachable).toBe(true);
    expect(useAuthStore.getState().status).toBe('pending');
    expect(clearAuthToken).not.toHaveBeenCalled();
  });

  it('retry() runs the bootstrap again and recovers', async () => {
    jest.mocked(getCurrentUser).mockRejectedValue(new AuthApiError('busy', undefined, 503));
    const { result } = await renderHook(() => useAuthBootstrap());
    await waitFor(() => expect(result.current.unreachable).toBe(true));

    jest.mocked(getCurrentUser).mockReset().mockResolvedValue(user);
    await act(async () => {
      result.current.retry();
    });
    await waitFor(() => expect(result.current.ready).toBe(true));

    expect(result.current.unreachable).toBe(false);
    expect(useAuthStore.getState().status).toBe('signed-in');
  });

  it.each([
    ['a 401 after refresh', new AuthApiError('no', 'UNAUTHORIZED', 401)],
    ['a revoked refresh (403)', new AuthApiError('no', undefined, 403)],
    ['"Not signed in"', new AuthApiError('Not signed in.', 'UNAUTHORIZED')],
  ])('clears the tokens and signs out on %s without retrying', async (_name, error) => {
    jest.mocked(getCurrentUser).mockRejectedValue(error);

    const { result } = await renderHook(() => useAuthBootstrap());
    await waitFor(() => expect(result.current.ready).toBe(true));

    expect(getCurrentUser).toHaveBeenCalledTimes(1);
    expect(clearAuthToken).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().status).toBe('signed-out');
  });

  describe('when the user signed out and in elsewhere meanwhile', () => {
    const other = { ...user, id: '2' };
    const signInElsewhere = () => {
      useAuthStore.getState().setSignedOut();
      useAuthStore.getState().setSignedIn(other);
    };
    const expectOtherSession = () =>
      expect(useAuthStore.getState()).toMatchObject({ status: 'signed-in', user: other });

    it.each([
      ['a user', () => Promise.resolve(user)],
      ['a rejection', () => Promise.reject(new AuthApiError('Not signed in.', 'UNAUTHORIZED'))],
      ['a transient failure', () => Promise.reject(new AuthApiError('busy', undefined, 503))],
    ])('a late answer with %s leaves the new session alone', async (_name, answer) => {
      jest.mocked(getCurrentUser).mockImplementationOnce(async () => {
        signInElsewhere();
        return answer();
      });

      const { result } = await renderHook(() => useAuthBootstrap());
      await waitFor(() => expect(result.current.ready).toBe(true));

      expectOtherSession();
      expect(clearAuthToken).not.toHaveBeenCalled();
      expect(getCurrentUser).toHaveBeenCalledTimes(1);
      expect(result.current.unreachable).toBe(false);
    });

    it('does not wipe the token when it changed while the token was read', async () => {
      const mode = jest.replaceProperty(brand, 'tenantMode', 'shared');
      jest.mocked(getAuthTokens).mockImplementationOnce(async () => {
        signInElsewhere();
        return tokens;
      });

      const { result } = await renderHook(() => useAuthBootstrap());
      await waitFor(() => expect(result.current.ready).toBe(true));
      mode.restore();

      expectOtherSession();
      expect(clearAuthToken).not.toHaveBeenCalled();
    });

    it('does not sign out when it changed while the old token was wiped', async () => {
      jest.mocked(getCurrentUser).mockRejectedValue(new AuthApiError('no', 'UNAUTHORIZED', 401));
      jest.mocked(clearAuthToken).mockImplementationOnce(async () => signInElsewhere());

      const { result } = await renderHook(() => useAuthBootstrap());
      await waitFor(() => expect(result.current.ready).toBe(true));

      expectOtherSession();
    });

    it('does not try again when it changed during the backoff', async () => {
      jest.mocked(getCurrentUser).mockImplementationOnce(async () => {
        setTimeout(signInElsewhere, 0);
        throw new AuthApiError('busy', undefined, 503);
      });
      jest.mocked(backoffDelay).mockReturnValueOnce(20);

      const { result } = await renderHook(() => useAuthBootstrap());
      await waitFor(() => expect(result.current.ready).toBe(true));

      expectOtherSession();
      expect(getCurrentUser).toHaveBeenCalledTimes(1);
    });
  });

  it('still signs out when clearing the stored tokens fails', async () => {
    jest.mocked(getCurrentUser).mockRejectedValue(new AuthApiError('no', 'UNAUTHORIZED', 401));
    jest.mocked(clearAuthToken).mockRejectedValueOnce(new Error('keychain locked'));

    const { result } = await renderHook(() => useAuthBootstrap());
    await waitFor(() => expect(result.current.ready).toBe(true));

    expect(useAuthStore.getState().status).toBe('signed-out');
    expect(result.current.unreachable).toBe(false);
  });
});
