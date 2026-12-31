import AsyncStorage from '@react-native-async-storage/async-storage';
import { renderHook } from '@testing-library/react-native';

import { getAuthTokens, setAuthTokens } from '@/api/auth-token';
import { brand } from '@/config/brand';
import { useSignOutLocally } from '@/features/auth/use-sign-out';
import { queryClient } from '@/lib/query-client';
import { useAuthStore } from '@/stores/use-auth-store';
import { useWorkspaceStore } from '@/stores/use-workspace-store';

import {
  getServer,
  hasServer,
  isCurrentServer,
  parseTenant,
  useTenantStore,
  type Tenant,
} from './use-tenant-store';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const TENANT: Tenant = {
  origin: 'https://app.acme.test',
  domain: 'app.acme.test',
  name: 'Acme',
  logoLightUrl: null,
  logoDarkUrl: 'https://cdn.acme.test/dark.png',
  policyUrl: null,
  termsOfServiceUrl: 'https://acme.test/terms',
};
const USER = { id: '1', email: 'a@b.test', name: null, mustChangePassword: false };
const tokens = () => ({
  accessToken: 'access',
  refreshToken: 'refresh',
  expiresAt: Date.now() + 600_000,
});

afterEach(() => {
  jest.restoreAllMocks();
  queryClient.clear();
  useTenantStore.getState().setTenant(null);
  useAuthStore.setState({ status: 'pending', user: null });
});

describe('getServer', () => {
  it('fixed brand keeps the build-time origin, whatever the store holds', () => {
    useTenantStore.getState().setTenant(TENANT);
    expect(getServer().origin).toBe('https://test.invalid');
    expect(isCurrentServer(getServer())).toBe(true);
  });

  it('shared brand uses the whitelabel, and has no server without one', () => {
    jest.replaceProperty(brand, 'tenantMode', 'shared');
    expect(hasServer()).toBe(false);
    expect(() => getServer()).toThrow('Not signed in.');

    useTenantStore.getState().setTenant(TENANT);
    const first = getServer();
    expect(first.origin).toBe('https://app.acme.test');

    // Signing in to the same whitelabel again is still a different session.
    useTenantStore.getState().setTenant({ ...TENANT });
    expect(isCurrentServer(first)).toBe(false);
  });
});

describe('parseTenant', () => {
  it('keeps the known fields, both legal links included, and drops the rest', () => {
    expect(parseTenant({ ...TENANT, code: 'one-time-code' })).toEqual(TENANT);
  });

  it('falls back to the domain and to null links', () => {
    expect(parseTenant({ origin: TENANT.origin, policyUrl: '' })).toEqual({
      ...TENANT,
      name: 'app.acme.test',
      logoDarkUrl: null,
      termsOfServiceUrl: null,
    });
  });

  it.each([
    'https://app.acme.test/path',
    'https://user@app.acme.test',
    'https://app.acme.test?x=1',
    'https://app.acme.test#x',
    'https://app.acme.test evil.test',
    'http://x.test?https://a.test',
    'https://',
    'ftp://app.acme.test',
    'javascript:alert(1)',
    undefined,
  ])('rejects the origin %s', (origin) => {
    expect(parseTenant({ ...TENANT, origin })).toBeNull();
  });

  it('accepts http in development only', () => {
    const local = { ...TENANT, origin: 'http://localhost:3123' };
    expect(parseTenant(local)?.origin).toBe('http://localhost:3123');
    jest.replaceProperty(globalThis as unknown as { __DEV__: boolean }, '__DEV__', false);
    expect(parseTenant(local)).toBeNull();
    expect(parseTenant(TENANT)).toEqual(TENANT);
  });
});

describe('end of a session in the shared brand', () => {
  beforeEach(async () => {
    jest.replaceProperty(brand, 'tenantMode', 'shared');
    await setAuthTokens(tokens());
    useTenantStore.getState().setTenant(TENANT);
    useWorkspaceStore.getState().setCurrentWorkspaceId('7');
    useAuthStore.getState().setSignedIn(USER);
    queryClient.setQueryData(['workspaces'], [{ id: '7' }]);
  });

  it('sign-out revokes on the old origin, then clears the whitelabel and the old token', async () => {
    // Recorded, not asserted, inside the mock: sign-out swallows what the revoke throws.
    const calls: unknown[] = [];
    const fetchMock = jest.fn(async (url: string) => {
      const token = (await getAuthTokens())?.accessToken;
      calls.push({ url, token, tenant: useTenantStore.getState().tenant });
      return new Response('{}', { status: 200 });
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const { result } = await renderHook(() => useSignOutLocally());
    await result.current();

    expect(calls).toEqual([
      { url: 'https://app.acme.test/api/auth/mobile/revoke', token: 'access', tenant: TENANT },
    ]);
    expect(await getAuthTokens()).toBeNull();
    expect(useTenantStore.getState().tenant).toBeNull();
    expect(useWorkspaceStore.getState().currentWorkspaceId).toBeNull();
    expect(queryClient.getQueryData(['workspaces'])).toBeUndefined();
  });

  it('account deletion clears it without calling any server', async () => {
    global.fetch = jest.fn();
    const { result } = await renderHook(() => useSignOutLocally());
    await result.current({ revokeToken: false });

    expect(global.fetch).not.toHaveBeenCalled();
    expect(useTenantStore.getState().tenant).toBeNull();
  });

  it('a forced sign-out clears it', () => {
    useAuthStore.getState().setSignedOut();
    expect(useTenantStore.getState().tenant).toBeNull();
  });
});

describe('persistence', () => {
  it('never stores the one-time code of a discover account', async () => {
    const account = { ...TENANT, code: 'one-time-code' };
    await useTenantStore.getState().setTenant(account);
    const stored = await AsyncStorage.getItem('tenant-store');
    expect(stored).toContain(TENANT.origin);
    expect(stored).not.toContain('one-time-code');
  });

  async function loadWith(stored: string | Error) {
    jest.resetModules();
    /* eslint-disable @typescript-eslint/no-require-imports -- fresh module load per case */
    const storage = require('@react-native-async-storage/async-storage') as {
      getItem: jest.Mock;
    };
    storage.getItem.mockImplementation(async () => {
      if (stored instanceof Error) throw stored;
      return stored;
    });
    const { brand: freshBrand } = require('@/config/brand') as typeof import('@/config/brand');
    freshBrand.tenantMode = 'shared';
    const store = require('./use-tenant-store') as typeof import('./use-tenant-store');
    /* eslint-enable @typescript-eslint/no-require-imports */
    await store.waitForTenantHydration();
    return store.useTenantStore.getState().tenant;
  }
  const snapshot = (tenant: unknown) => JSON.stringify({ state: { tenant }, version: 0 });

  it('restores the whitelabel after a restart', async () => {
    expect(await loadWith(snapshot(TENANT))).toEqual(TENANT);
  });

  it('ignores a stored whitelabel with a bad origin', async () => {
    expect(await loadWith(snapshot({ ...TENANT, origin: 'app.acme.test' }))).toBeNull();
  });

  it('does not hang when storage cannot be read', async () => {
    expect(await loadWith(new Error('disk'))).toBeNull();
  });
});
