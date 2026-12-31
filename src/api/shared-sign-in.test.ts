import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

import { getAuthTokens, setAuthTokens } from '@/api/auth-token';
import { queryClient } from '@/lib/query-client';
import { useTenantStore } from '@/stores/use-tenant-store';
import { useWorkspaceStore } from '@/stores/use-workspace-store';

import {
  findSharedAccounts,
  isExpiredCodeError,
  requestSharedPasswordReset,
  signInToSharedAccount,
  type SharedAccount,
} from './shared-sign-in';

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    expoConfig: {
      extra: {
        apiBaseUrl: 'https://platform.test',
        brandId: 'shared-app',
        brandScheme: 'sharedapp',
        brandColor: '#0f766e',
        legal: { privacyUrl: 'https://a.test/privacy', termsUrl: 'https://a.test/terms' },
        tenantMode: 'shared',
      },
    },
  },
}));
jest.mock('@/api/auth-device', () => ({ getMobileDeviceId: async () => 'device-1' }));

const ACCOUNT: SharedAccount = {
  origin: 'https://app.acme.test',
  domain: 'app.acme.test',
  name: 'Acme',
  logoLightUrl: null,
  logoDarkUrl: null,
  policyUrl: null,
  termsOfServiceUrl: null,
  code: 'code-acme',
};
const OTHER: SharedAccount = {
  ...ACCOUNT,
  origin: 'https://chat.beta.test',
  domain: 'chat.beta.test',
  code: 'code-beta',
};
const USER = { id: '1', email: 'a@b.test', name: null, mustChangePassword: false };
const tokenPair = (accessToken = 'access') => ({
  accessToken,
  refreshToken: `refresh-of-${accessToken}`,
  expiresAt: Date.now() + 600_000,
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const fetchMock = jest.fn<Promise<Response>, [string, RequestInit]>();
const urls = () => fetchMock.mock.calls.map(([url]) => url);
const bodyOf = (call: number) =>
  JSON.parse(fetchMock.mock.calls[call]![1].body as string) as Record<string, string>;

beforeEach(async () => {
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  await AsyncStorage.clear();
});
afterEach(async () => {
  jest.restoreAllMocks();
  await useTenantStore.getState().setTenant(null);
});

/** A response the test releases later. */
function deferred() {
  let answer: (response: Response) => void = () => {};
  const promise = new Promise<Response>((resolve) => (answer = resolve));
  return { promise, answer };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));
const accessToken = async () => (await getAuthTokens())?.accessToken;
/** Lets the next complete sign-in succeed with the token `beta`. */
const mockBetaSignIn = () =>
  fetchMock.mockResolvedValueOnce(json(tokenPair('beta'))).mockResolvedValueOnce(json(USER));
const expectBetaSession = async () => {
  expect(await accessToken()).toBe('beta');
  expect(useTenantStore.getState().tenant?.origin).toBe(OTHER.origin);
};

describe('findSharedAccounts', () => {
  it('sends the credentials to the platform only, with the challenge of the returned verifier', async () => {
    fetchMock.mockResolvedValueOnce(json({ accounts: [ACCOUNT, OTHER] }));

    const { accounts, codeVerifier } = await findSharedAccounts('a@b.test', 'pw');

    expect(accounts).toEqual([ACCOUNT, OTHER]);
    expect(urls()).toEqual(['https://platform.test/api/auth/mobile/discover']);
    expect(fetchMock.mock.calls[0]![1].headers).toMatchObject({ Origin: 'https://platform.test' });
    const digest = await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      codeVerifier,
      { encoding: Crypto.CryptoEncoding.BASE64 },
    );
    expect(bodyOf(0)).toEqual({
      email: 'a@b.test',
      password: 'pw',
      deviceId: 'device-1',
      codeChallenge: digest.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
    });
    expect(useTenantStore.getState().tenant).toBeNull();
  });

  it('drops a whitelabel without a usable origin or code', async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        accounts: [{ ...ACCOUNT, origin: 'app.acme.test' }, { ...ACCOUNT, code: '' }, OTHER],
      }),
    );
    expect((await findSharedAccounts('a@b.test', 'pw')).accounts).toEqual([OTHER]);

    fetchMock.mockResolvedValueOnce(json({ accounts: [{ ...ACCOUNT, origin: 'ftp://x' }] }));
    await expect(findSharedAccounts('a@b.test', 'pw')).rejects.toThrow('no usable whitelabel');
  });

  it.each([null, {}, { accounts: null }, { accounts: {} }, { accounts: [null] }])(
    'reports a malformed answer %j as such, not as a network TypeError',
    async (body) => {
      fetchMock.mockResolvedValueOnce(json(body));
      const error = await findSharedAccounts('a@b.test', 'pw').catch((e: unknown) => e);
      expect(error).not.toBeInstanceOf(TypeError);
      expect(error).toMatchObject({ message: 'The platform returned no usable whitelabel.' });
    },
  );

  it('surfaces the generic credential error', async () => {
    fetchMock.mockResolvedValueOnce(json({ code: 'INVALID_EMAIL_OR_PASSWORD' }, 401));
    await expect(findSharedAccounts('a@b.test', 'no')).rejects.toMatchObject({
      code: 'INVALID_EMAIL_OR_PASSWORD',
      status: 401,
    });
  });
});

describe('signInToSharedAccount', () => {
  it('saves the whitelabel before redeeming the code on its origin, and never the code', async () => {
    fetchMock.mockImplementationOnce(async () => {
      expect(useTenantStore.getState().tenant?.origin).toBe(ACCOUNT.origin);
      return json(tokenPair());
    });
    fetchMock.mockResolvedValueOnce(json(USER));

    await expect(signInToSharedAccount(ACCOUNT, 'verifier')).resolves.toEqual(USER);

    expect(urls()).toEqual([
      'https://app.acme.test/api/auth/mobile/token',
      'https://app.acme.test/api/v1/me',
    ]);
    expect(fetchMock.mock.calls[0]![1].headers).toMatchObject({ Origin: 'https://app.acme.test' });
    expect(bodyOf(0)).toEqual({
      code: 'code-acme',
      codeVerifier: 'verifier',
      deviceId: 'device-1',
      grantType: 'exchange_code',
    });
    expect((await getAuthTokens())?.accessToken).toBe('access');
    const stored = await AsyncStorage.getItem('tenant-store');
    expect(stored).toContain('https://app.acme.test');
    expect(stored).not.toContain('code-acme');
  });

  it('starts clean: drops the token, cache and workspace an earlier session left', async () => {
    await setAuthTokens(tokenPair('old'));
    queryClient.setQueryData(['workspaces'], [{ id: '7' }]);
    useWorkspaceStore.getState().setCurrentWorkspaceId('7');
    fetchMock.mockImplementationOnce(async () => {
      expect(await getAuthTokens()).toBeNull();
      expect(queryClient.getQueryData(['workspaces'])).toBeUndefined();
      expect(useWorkspaceStore.getState().currentWorkspaceId).toBeNull();
      return json(tokenPair());
    });
    fetchMock.mockResolvedValueOnce(json(USER));

    await signInToSharedAccount(ACCOUNT, 'verifier');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('expired code: forgets the whitelabel and reports that a new sign-in is needed', async () => {
    fetchMock.mockResolvedValueOnce(json({ code: 'INVALID_EXCHANGE_CODE' }, 401));

    const error = await signInToSharedAccount(ACCOUNT, 'verifier').catch((e: unknown) => e);

    expect(isExpiredCodeError(error)).toBe(true);
    expect(isExpiredCodeError(new TypeError('Network request failed'))).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(useTenantStore.getState().tenant).toBeNull();
    expect(await getAuthTokens()).toBeNull();
  });

  it.each([
    ['a lost answer', () => Promise.reject(new TypeError('Network request failed')), true],
    ['a server error', async () => json({}, 503), true],
    ['another rejection', async () => json({ code: 'ACCOUNT_DELETION_PENDING' }, 403), true],
    ['a rate limit', async () => json({ code: 'TOO_MANY_REQUESTS' }, 429), false],
  ])(
    'after %s of the exchange, isExpiredCodeError is as expected',
    async (_name, answer, isExpired) => {
      fetchMock.mockImplementationOnce(answer);
      const error = await signInToSharedAccount(ACCOUNT, 'verifier').catch((e: unknown) => e);
      expect(isExpiredCodeError(error)).toBe(isExpired);
    },
  );

  it('the code is spent when only the profile was rate limited', async () => {
    fetchMock.mockResolvedValueOnce(json(tokenPair())).mockResolvedValueOnce(json({}, 429));
    fetchMock.mockResolvedValueOnce(json({}));
    const error = await signInToSharedAccount(ACCOUNT, 'verifier').catch((e: unknown) => e);
    expect(isExpiredCodeError(error)).toBe(true);
  });

  it('still cleans up when the revoke fails offline', async () => {
    fetchMock
      .mockResolvedValueOnce(json(tokenPair()))
      .mockResolvedValueOnce(json({}, 503))
      .mockRejectedValueOnce(new TypeError('Network request failed'));

    await expect(signInToSharedAccount(ACCOUNT, 'verifier')).rejects.toMatchObject({ status: 503 });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(await getAuthTokens()).toBeNull();
    expect(useTenantStore.getState().tenant).toBeNull();
  });

  it.each([
    ['the old whitelabel cannot be removed', 1],
    ['the new whitelabel cannot be stored', 2],
  ])('redeems nothing when %s', async (_name, failingWrite) => {
    const write = jest.mocked(AsyncStorage.setItem);
    const original = write.getMockImplementation()!;
    let tenantWrites = 0;
    write.mockImplementation(async (key, value) => {
      if (key === 'tenant-store') tenantWrites += 1;
      if (key === 'tenant-store' && tenantWrites === failingWrite) throw new Error('disk full');
      await original(key, value);
    });
    try {
      const error = await signInToSharedAccount(ACCOUNT, 'verifier').catch((e: unknown) => e);
      expect(error).toMatchObject({ message: 'disk full' });
      expect(isExpiredCodeError(error)).toBe(false);
    } finally {
      write.mockImplementation(original);
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await getAuthTokens()).toBeNull();
    expect(useTenantStore.getState().tenant).toBeNull();
  });

  it('revokes the new tokens when the profile cannot be loaded', async () => {
    fetchMock
      .mockResolvedValueOnce(json(tokenPair()))
      .mockResolvedValueOnce(json({}, 503))
      .mockResolvedValueOnce(json({}));

    await expect(signInToSharedAccount(ACCOUNT, 'verifier')).rejects.toMatchObject({ status: 503 });

    expect(urls()[2]).toBe('https://app.acme.test/api/auth/mobile/revoke');
    expect(await getAuthTokens()).toBeNull();
    expect(useTenantStore.getState().tenant).toBeNull();
  });

  describe('replaced by a newer attempt', () => {
    it('while the code is redeemed: the late answer changes nothing', async () => {
      const exchange = deferred();
      fetchMock.mockReturnValueOnce(exchange.promise);
      const first = signInToSharedAccount(ACCOUNT, 'verifier').catch((e: unknown) => e);
      await settle();

      mockBetaSignIn();
      await signInToSharedAccount(OTHER, 'verifier');
      exchange.answer(json(tokenPair('acme')));

      expect(await first).toBeInstanceOf(Error);
      await expectBetaSession();
    });

    it('while its profile loads: does not resolve as the old user', async () => {
      const profile = deferred();
      fetchMock.mockResolvedValueOnce(json(tokenPair('acme'))).mockReturnValueOnce(profile.promise);
      const first = signInToSharedAccount(ACCOUNT, 'verifier').catch((e: unknown) => e);
      await settle();

      mockBetaSignIn();
      await signInToSharedAccount(OTHER, 'verifier');
      profile.answer(json({ ...USER, id: '2' }));

      expect(await first).toBeInstanceOf(Error);
      await expectBetaSession();
    });

    it('while its tokens are saved: the old token never goes to the new origin', async () => {
      let finishSave: () => void = () => {};
      const save = SecureStore.setItemAsync;
      jest.spyOn(SecureStore, 'setItemAsync').mockImplementationOnce(async (key, value) => {
        await new Promise<void>((resolve) => (finishSave = resolve));
        await save(key, value);
      });
      fetchMock.mockResolvedValueOnce(json(tokenPair('acme')));
      const first = signInToSharedAccount(ACCOUNT, 'verifier').catch((e: unknown) => e);
      await settle();

      const exchange = deferred();
      fetchMock.mockReturnValueOnce(exchange.promise);
      const second = signInToSharedAccount(OTHER, 'verifier');
      await settle();
      finishSave();
      expect(await first).toBeInstanceOf(Error);

      fetchMock.mockResolvedValueOnce(json(USER));
      exchange.answer(json(tokenPair('beta')));
      await second;
      await expectBetaSession();
      const sentToBeta = fetchMock.mock.calls.filter(([url]) => url.startsWith(OTHER.origin));
      expect(sentToBeta).toHaveLength(2);
      expect(JSON.stringify(sentToBeta)).not.toContain('acme');
    });

    it('while its failure is cleaned up: the new session stays', async () => {
      const revoke = deferred();
      fetchMock
        .mockResolvedValueOnce(json(tokenPair('acme')))
        .mockResolvedValueOnce(json({}, 503))
        .mockReturnValueOnce(revoke.promise);
      const first = signInToSharedAccount(ACCOUNT, 'verifier').catch((e: unknown) => e);
      await settle();
      expect(urls()[2]).toBe('https://app.acme.test/api/auth/mobile/revoke');

      mockBetaSignIn();
      await signInToSharedAccount(OTHER, 'verifier');
      revoke.answer(json({}));

      expect(await first).toMatchObject({ status: 503 });
      await expectBetaSession();
    });

    it('at the same moment: only the newer one redeems its code', async () => {
      mockBetaSignIn();
      const first = signInToSharedAccount(ACCOUNT, 'verifier').catch((e: unknown) => e);
      await signInToSharedAccount(OTHER, 'verifier');

      expect(await first).toMatchObject({ message: 'Replaced by a newer sign-in.' });
      expect(isExpiredCodeError(await first)).toBe(false);
      expect(urls().every((url) => url.startsWith(OTHER.origin))).toBe(true);
      await expectBetaSession();
    });
  });
});

describe('requestSharedPasswordReset', () => {
  it('posts the email to the platform', async () => {
    fetchMock.mockResolvedValueOnce(json({ success: true }));
    await requestSharedPasswordReset('a@b.test');
    expect(urls()).toEqual(['https://platform.test/api/mobile/password-reset']);
    expect(bodyOf(0)).toEqual({ email: 'a@b.test' });
  });

  it('surfaces the rate limit', async () => {
    fetchMock.mockResolvedValueOnce(json({ code: 'TOO_MANY_REQUESTS' }, 429));
    await expect(requestSharedPasswordReset('a@b.test')).rejects.toMatchObject({ status: 429 });
  });
});
