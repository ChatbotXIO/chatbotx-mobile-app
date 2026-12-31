import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, renderHook } from '@testing-library/react-native';
import { router } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import type { TFunction } from 'i18next';

import { AuthApiError } from '@/api/auth-error';
import { brand } from '@/config/brand';
import { consumePendingDeepLink } from '@/lib/pending-deep-link';
import { useAuthStore } from '@/stores/use-auth-store';
import { useTenantStore } from '@/stores/use-tenant-store';

import {
  describeSharedAuthError,
  leaveSharedSignIn,
  useSharedSignIn,
  useSharedSignInStore,
} from './use-shared-sign-in';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('expo-router', () => ({ router: { push: jest.fn(), replace: jest.fn() } }));
jest.mock('@/lib/pending-deep-link', () => ({ consumePendingDeepLink: jest.fn(() => null) }));
jest.mock('@/api/auth-device', () => ({ getMobileDeviceId: async () => 'device-1' }));

const account = (name: string) => ({
  origin: `https://${name}.test`,
  domain: `${name}.test`,
  name,
  logoLightUrl: null,
  logoDarkUrl: null,
  policyUrl: null,
  termsOfServiceUrl: null,
  code: `code-${name}`,
});
const ACME = account('acme');
const BETA = account('beta');
const USER = { id: '1', email: 'a@b.test', name: null, mustChangePassword: false };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const tokens = () => json({ accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 600_000 });
const expired = () => json({ code: 'INVALID_EXCHANGE_CODE', message: 'x' }, 401);

const PASSWORD = 'correct-horse-battery';

const fetchMock = jest.fn<Promise<Response>, [string, RequestInit]>();
const urls = () => fetchMock.mock.calls.map(([url]) => url);

beforeEach(async () => {
  jest.clearAllMocks();
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  jest.replaceProperty(brand, 'tenantMode', 'shared');
  useAuthStore.setState({ status: 'signed-out', user: null });
  useSharedSignInStore.setState({ matches: null, isSubmitting: false, errorMessage: null });
  await AsyncStorage.clear();
});
afterEach(async () => {
  await useTenantStore.getState().setTenant(null);
  jest.restoreAllMocks();
});

async function setup() {
  const { result } = await renderHook(() => useSharedSignIn());
  return result;
}
const signIn = (hook: Awaited<ReturnType<typeof setup>>) =>
  act(() => hook.current.signIn('a@b.test', PASSWORD));

describe('useSharedSignIn', () => {
  it('signs straight in when one whitelabel matches', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ accounts: [ACME] }))
      .mockResolvedValueOnce(tokens())
      .mockResolvedValueOnce(json(USER));
    const hook = await setup();
    await signIn(hook);

    expect(urls()).toEqual([
      'https://test.invalid/api/auth/mobile/discover',
      'https://acme.test/api/auth/mobile/token',
      'https://acme.test/api/v1/me',
    ]);
    expect(useAuthStore.getState()).toMatchObject({ status: 'signed-in', user: USER });
    expect(useTenantStore.getState().tenant?.name).toBe('acme');
    expect(router.replace).toHaveBeenCalledWith('/');
    expect(router.push).not.toHaveBeenCalled();
    expect(hook.current).toMatchObject({ isSubmitting: false, errorMessage: null });
  });

  it('asks when several match, keeping codes out of the route and the storage', async () => {
    const writes = [jest.spyOn(AsyncStorage, 'setItem'), jest.spyOn(SecureStore, 'setItemAsync')];
    fetchMock.mockResolvedValueOnce(json({ accounts: [ACME, BETA] }));
    const hook = await setup();
    await signIn(hook);

    expect(jest.mocked(router.push).mock.calls).toEqual([['/(auth)/choose-account']]);
    expect(hook.current.matches?.accounts).toEqual([ACME, BETA]);
    const codeVerifier = hook.current.matches!.codeVerifier;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().status).toBe('signed-out');

    fetchMock.mockResolvedValueOnce(tokens()).mockResolvedValueOnce(json(USER));
    await act(() => hook.current.choose(BETA));

    expect(urls()[1]).toBe('https://beta.test/api/auth/mobile/token');
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body as string)).toMatchObject({
      code: 'code-beta',
      codeVerifier,
    });
    expect(useAuthStore.getState().status).toBe('signed-in');
    const stored = writes.flatMap((write) => write.mock.calls.map(([, value]) => value)).join();
    // Proves that both storages were watched.
    expect(stored).toContain(BETA.origin);
    expect(stored).toContain('refreshToken');
    for (const secret of [PASSWORD, ACME.code, BETA.code, codeVerifier]) {
      expect(secret).toBeTruthy();
      expect(stored).not.toContain(secret);
    }
  });

  it('drops every code and asks to sign in again when the code expired', async () => {
    fetchMock.mockResolvedValueOnce(json({ accounts: [ACME, BETA] }));
    const hook = await setup();
    await signIn(hook);
    fetchMock.mockResolvedValueOnce(expired());
    await act(() => hook.current.choose(ACME));

    expect(hook.current).toMatchObject({
      matches: null,
      isSubmitting: false,
      errorMessage: 'errors.auth.signInAgain',
    });
    expect(useAuthStore.getState().status).toBe('signed-out');
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('keeps the choice after a rate limit, which leaves the code unspent', async () => {
    fetchMock.mockResolvedValueOnce(json({ accounts: [ACME, BETA] }));
    const hook = await setup();
    await signIn(hook);
    fetchMock.mockResolvedValueOnce(json({ message: 'Too many requests.' }, 429));
    await act(() => hook.current.choose(ACME));

    expect(hook.current.matches?.accounts).toHaveLength(2);
    expect(hook.current.errorMessage).toBe('errors.tooManyRequests');
  });

  it('says that the connection failed, not to sign in again, when the exchange got no answer', async () => {
    fetchMock.mockResolvedValueOnce(json({ accounts: [ACME, BETA] }));
    const hook = await setup();
    await signIn(hook);
    fetchMock.mockRejectedValueOnce(new TypeError('Network request failed'));
    await act(() => hook.current.choose(ACME));

    // The code may be spent all the same, so the codes go.
    expect(hook.current).toMatchObject({ matches: null, errorMessage: 'errors.network' });
  });

  it('follows a pending deep link after sign-in', async () => {
    jest.mocked(consumePendingDeepLink).mockReturnValueOnce('/(app)/conversations/42');
    fetchMock
      .mockResolvedValueOnce(json({ accounts: [ACME] }))
      .mockResolvedValueOnce(tokens())
      .mockResolvedValueOnce(json(USER));
    await signIn(await setup());
    expect(router.replace).toHaveBeenCalledWith('/(app)/conversations/42');
  });

  it('keeps the pending deep link for later when the password must be changed first', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ accounts: [ACME] }))
      .mockResolvedValueOnce(tokens())
      .mockResolvedValueOnce(json({ ...USER, mustChangePassword: true }));
    await signIn(await setup());
    expect(router.replace).toHaveBeenCalledWith('/');
    expect(consumePendingDeepLink).not.toHaveBeenCalled();
  });

  it('runs one sign-in at a time while the user stays, and a new one after leaving', async () => {
    fetchMock.mockResolvedValueOnce(json({ accounts: [ACME, BETA] }));
    const hook = await setup();
    await signIn(hook);
    let answer: (response: Response) => void = () => {};
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const discovers = () => urls().filter((url) => url.endsWith('/discover')).length;

    let choosing: Promise<void> = Promise.resolve();
    await act(async () => {
      choosing = hook.current.choose(ACME);
    });
    await signIn(hook);
    expect(discovers()).toBe(1);

    await act(async () => leaveSharedSignIn());
    expect(hook.current).toMatchObject({ matches: null, isSubmitting: false });
    fetchMock.mockResolvedValueOnce(json({ accounts: [ACME, BETA] }));
    await signIn(hook);
    expect(discovers()).toBe(2);

    await act(async () => {
      answer(expired());
      await choosing;
    });
    expect(hook.current).toMatchObject({ isSubmitting: false, errorMessage: null });
    expect(hook.current.matches?.accounts).toHaveLength(2);
  });
});

describe('describeSharedAuthError', () => {
  const t = ((key: string) => key) as TFunction;

  it.each([
    [
      new AuthApiError('x', 'INVALID_EMAIL_OR_PASSWORD', 401),
      'errors.auth.sharedInvalidCredentials',
    ],
    [new AuthApiError('x', 'EMAIL_NOT_VERIFIED', 403), 'errors.auth.sharedEmailNotVerified'],
    [new AuthApiError('x', 'INVALID_EMAIL', 400), 'errors.auth.invalidEmail'],
    [new AuthApiError('x', undefined, 429), 'errors.tooManyRequests'],
    [new AuthApiError('x', 'NOT_FOUND', 404), 'errors.unknown'],
    [new TypeError('Network request failed'), 'errors.network'],
  ])('maps %p to %s', (error, key) => {
    expect(describeSharedAuthError(error, t)).toBe(key);
  });
});
