import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

import {
  AuthApiError,
  changePassword,
  createAppleNonce,
  getCurrentUser,
  isTransientRefreshError,
  refreshAccessToken,
  resetRefreshCooldown,
  requestPasswordReset,
  revokeMobileToken,
  signInWithAppleIdToken,
  signInWithEmail,
  startSocialSignIn,
} from '@/api/auth-endpoints';
import { getMobileDeviceId } from '@/api/auth-device';
import { setAuthTokens } from '@/api/auth-token';
import { brand } from '@/config/brand';
import { parseTenant, useTenantStore } from '@/stores/use-tenant-store';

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
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  CryptoEncoding: { BASE64: 'base64' },
  digestStringAsync: jest.fn(),
  randomUUID: jest.fn(),
}));
jest.mock('@/api/auth-device', () => ({
  getMobileDeviceId: jest.fn(),
}));

beforeEach(() => {
  resetRefreshCooldown();
});

describe('refreshAccessToken', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shares one refresh request among concurrent callers', async () => {
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue(
      JSON.stringify({
        accessToken: 'expired-access-token',
        expiresAt: Date.now() - 1,
        refreshToken: 'refresh-token',
      }),
    );
    const setToken = jest.mocked(SecureStore.setItemAsync);
    setToken.mockResolvedValue();
    await setAuthTokens({
      accessToken: 'expired-access-token',
      expiresAt: Date.now() - 1,
      refreshToken: 'refresh-token',
    });
    setToken.mockClear();

    const fetchMock = jest.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          accessToken: 'new-access-token',
          expiresAt: Date.now() + 10 * 60_000,
          refreshToken: 'new-refresh-token',
        }),
        { status: 200 },
      ),
    );
    global.fetch = fetchMock;

    await expect(
      Promise.all([refreshAccessToken(), refreshAccessToken(), refreshAccessToken()]),
    ).resolves.toEqual(['new-access-token', 'new-access-token', 'new-access-token']);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(setToken).toHaveBeenCalledWith(
      'test-brand.authTokens',
      expect.stringContaining('new-access-token'),
    );
  });
});

describe('refreshAccessToken failure handling', () => {
  const storedTokens = JSON.stringify({
    accessToken: 'expired-access-token',
    expiresAt: Date.now() - 1,
    refreshToken: 'refresh-token',
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue(storedTokens);
    jest.mocked(SecureStore.deleteItemAsync).mockResolvedValue();
  });

  it.each([400, 401, 403])(
    'clears the tokens when the server rejects the refresh (%i)',
    async (status) => {
      global.fetch = jest.fn().mockResolvedValue(new Response('{}', { status }));

      await expect(refreshAccessToken()).rejects.toThrow();

      expect(SecureStore.deleteItemAsync).toHaveBeenCalled();
    },
  );

  it.each([429, 500, 502, 503])('keeps the tokens on a transient failure (%i)', async (status) => {
    global.fetch = jest.fn().mockResolvedValue(new Response('{}', { status }));

    await expect(refreshAccessToken()).rejects.toThrow();

    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
  });

  it('keeps the tokens when the network request itself fails', async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError('Network request failed'));

    await expect(refreshAccessToken()).rejects.toThrow('Network request failed');

    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
  });

  it('preserves the rejection when wiping the tokens fails', async () => {
    jest.mocked(SecureStore.deleteItemAsync).mockRejectedValue(new Error('keychain locked'));
    global.fetch = jest.fn().mockResolvedValue(new Response('{}', { status: 401 }));

    await expect(refreshAccessToken()).rejects.toMatchObject({ status: 401 });
  });

  describe('cooldown after a transient failure', () => {
    afterEach(() => jest.useRealTimers());

    it('rethrows without a request inside the window and refreshes again after it', async () => {
      jest.useFakeTimers({ now: Date.now() });
      const fetchMock = jest
        .fn()
        .mockResolvedValueOnce(new Response('{}', { status: 503 }))
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              accessToken: 'new',
              expiresAt: Date.now() + 600_000,
              refreshToken: 'r2',
            }),
            { status: 200 },
          ),
        );
      global.fetch = fetchMock;
      jest.mocked(SecureStore.setItemAsync).mockResolvedValue();
      jest.mocked(getMobileDeviceId).mockResolvedValue('device-1');

      await expect(refreshAccessToken()).rejects.toMatchObject({ status: 503 });
      await expect(refreshAccessToken()).rejects.toMatchObject({ status: 503 });
      expect(fetchMock).toHaveBeenCalledTimes(1);

      jest.advanceTimersByTime(5_001);
      await expect(refreshAccessToken()).resolves.toBe('new');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('honours Retry-After for the window length', async () => {
      jest.useFakeTimers({ now: Date.now() });
      jest.spyOn(Math, 'random').mockReturnValue(0);
      const fetchMock = jest
        .fn()
        .mockResolvedValue(new Response('{}', { status: 429, headers: { 'Retry-After': '30' } }));
      global.fetch = fetchMock;
      jest.mocked(getMobileDeviceId).mockResolvedValue('device-1');

      await expect(refreshAccessToken()).rejects.toMatchObject({ retryAfterMs: 30_000 });
      jest.advanceTimersByTime(20_000);
      await expect(refreshAccessToken()).rejects.toMatchObject({ status: 429 });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      jest.restoreAllMocks();
    });
  });
});

describe('getCurrentUser', () => {
  const user = { id: 'u1', email: 'a@b.c', name: null, mustChangePassword: false };
  const stored = () =>
    JSON.stringify({
      accessToken: 'access',
      expiresAt: Date.now() + 10 * 60_000,
      refreshToken: 'refresh',
    });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue(stored());
    jest.mocked(SecureStore.setItemAsync).mockResolvedValue();
    jest.mocked(SecureStore.deleteItemAsync).mockResolvedValue();
    jest.mocked(getMobileDeviceId).mockResolvedValue('device-1');
  });

  it('refreshes once and retries when /v1/me answers 401', async () => {
    const refreshed = {
      accessToken: 'new-access',
      expiresAt: Date.now() + 10 * 60_000,
      refreshToken: 'new-refresh',
    };
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(new Response('{}', { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(refreshed), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(user), { status: 200 }));
    global.fetch = fetchMock;

    await expect(getCurrentUser()).resolves.toEqual(user);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const retry = fetchMock.mock.calls[2]![1] as { headers: Record<string, string> };
    expect(retry.headers.Authorization).toBe('Bearer new-access');
  });

  it('does not loop when the retried request is still 401', async () => {
    const refreshed = {
      accessToken: 'new-access',
      expiresAt: Date.now() + 10 * 60_000,
      refreshToken: 'new-refresh',
    };
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(new Response('{}', { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(refreshed), { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 401 }));
    global.fetch = fetchMock;

    await expect(getCurrentUser()).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('does not refresh on a 5xx', async () => {
    const fetchMock = jest.fn().mockResolvedValue(new Response('{}', { status: 503 }));
    global.fetch = fetchMock;

    await expect(getCurrentUser()).rejects.toMatchObject({ status: 503 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('startSocialSignIn', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('sends a 43-character base64url challenge for its valid PKCE verifier', async () => {
    jest
      .mocked(Crypto.randomUUID)
      .mockReturnValueOnce('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
      .mockReturnValueOnce('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
      .mockReturnValueOnce('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
    jest
      .mocked(Crypto.digestStringAsync)
      .mockResolvedValue('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa=');
    jest.mocked(getMobileDeviceId).mockResolvedValue('device-1');
    global.fetch = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ redirect: true, url: 'https://provider.example.test/login' }), {
        status: 200,
      }),
    );

    const result = await startSocialSignIn('google');

    const verifier = result.codeVerifier;
    const body = JSON.parse(jest.mocked(global.fetch).mock.calls[0]![1]!.body as string) as {
      callbackURL: string;
    };
    const callback = new URL(body.callbackURL);

    expect(verifier).toHaveLength(64);
    expect(verifier).toMatch(/^[A-Za-z0-9._~-]+$/);
    expect(callback.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('sends the API origin so better-auth accepts the request when the native cookie jar attached cookies', async () => {
    jest.mocked(Crypto.randomUUID).mockReturnValue('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    jest
      .mocked(Crypto.digestStringAsync)
      .mockResolvedValue('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa=');
    jest.mocked(getMobileDeviceId).mockResolvedValue('device-1');
    global.fetch = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ redirect: true, url: 'https://provider.example.test/login' }), {
        status: 200,
      }),
    );

    await startSocialSignIn('google');

    const init = jest.mocked(global.fetch).mock.calls[0]![1]!;
    expect((init.headers as Record<string, string>).Origin).toBe('https://api.example.test');
  });
});

describe('requestPasswordReset', () => {
  it('posts to the request-password-reset route with the web reset page as redirect', async () => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: true });
    global.fetch = fetchMock as unknown as typeof fetch;

    await requestPasswordReset('a@b.test');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/request-password-reset$/);
    expect(JSON.parse(init.body as string)).toEqual({
      email: 'a@b.test',
      redirectTo: '/auth/reset-password',
    });
  });
});

describe('createAppleNonce', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns a dashless raw nonce and its SHA-256 hex digest', async () => {
    jest
      .mocked(Crypto.randomUUID)
      .mockReturnValueOnce('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
      .mockReturnValueOnce('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    jest.mocked(Crypto.digestStringAsync).mockResolvedValue('deadbeef');

    const nonce = await createAppleNonce();

    expect(nonce.raw).toBe('aaaaaaaaaaaa4aaa8aaaaaaaaaaaaaaabbbbbbbbbbbb4bbb8bbbbbbbbbbbbbbb');
    expect(nonce.hashed).toBe('deadbeef');
    expect(Crypto.digestStringAsync).toHaveBeenCalledWith('SHA-256', nonce.raw);
  });
});

describe('signInWithAppleIdToken', () => {
  const tokens = {
    accessToken: 'access',
    expiresAt: Date.now() + 10 * 60_000,
    refreshToken: 'refresh',
  };
  const me = { id: 'u1', email: 'a@b.test', name: 'Ada Lovelace', mustChangePassword: false };

  function mockSuccessfulFetch() {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(tokens), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(me), { status: 200 }));
    global.fetch = fetchMock;
    return fetchMock;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getMobileDeviceId).mockResolvedValue('device-1');
    jest.mocked(SecureStore.setItemAsync).mockResolvedValue();
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue(JSON.stringify(tokens));
  });

  it('posts the id_token grant with the raw nonce and device id', async () => {
    const fetchMock = mockSuccessfulFetch();

    await signInWithAppleIdToken({
      idToken: 'id-token',
      nonce: 'raw-nonce',
      firstName: 'Ada',
      lastName: 'Lovelace',
    });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.example.test/api/auth/mobile/token');
    expect(JSON.parse(init.body as string)).toEqual({
      deviceId: 'device-1',
      grantType: 'id_token',
      idToken: 'id-token',
      nonce: 'raw-nonce',
      provider: 'apple',
      user: { name: { firstName: 'Ada', lastName: 'Lovelace' } },
    });
  });

  it('omits user when Apple sent no name', async () => {
    const fetchMock = mockSuccessfulFetch();

    await signInWithAppleIdToken({
      idToken: 'id-token',
      nonce: 'raw-nonce',
      firstName: null,
      lastName: '',
    });

    const body = JSON.parse(fetchMock.mock.calls[0]![1].body as string) as Record<string, unknown>;
    expect(body).not.toHaveProperty('user');
  });

  it('stores the tokens and returns the current user', async () => {
    mockSuccessfulFetch();

    const user = await signInWithAppleIdToken({ idToken: 'id-token', nonce: 'raw-nonce' });

    expect(user).toEqual(me);
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
      'test-brand.authTokens',
      expect.stringContaining('access'),
    );
  });

  it('surfaces the backend error code', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ message: 'Bad token', code: 'INVALID_ID_TOKEN' }), {
        status: 401,
      }),
    );

    await expect(
      signInWithAppleIdToken({ idToken: 'id-token', nonce: 'raw-nonce' }),
    ).rejects.toEqual(expect.objectContaining<Partial<AuthApiError>>({ code: 'INVALID_ID_TOKEN' }));
  });
});

describe('isTransientRefreshError', () => {
  it.each([
    ['a network TypeError', new TypeError('Network request failed'), true],
    ['408', new AuthApiError('slow', undefined, 408), true],
    ['429', new AuthApiError('busy', undefined, 429), true],
    ['500', new AuthApiError('busy', undefined, 500), true],
    ['503', new AuthApiError('busy', undefined, 503), true],
    ['400', new AuthApiError('no', undefined, 400), false],
    ['404', new AuthApiError('gone', undefined, 404), false],
    ['422', new AuthApiError('bad', undefined, 422), false],
    ['401', new AuthApiError('no', undefined, 401), false],
    ['403', new AuthApiError('no', undefined, 403), false],
    ['a status-less AuthApiError', new AuthApiError('Not signed in.', 'UNAUTHORIZED'), false],
  ])('classifies %s', (_name, error, expected) => {
    expect(isTransientRefreshError(error)).toBe(expected);
  });
});

describe('server of the auth calls', () => {
  const stored = (accessToken: string, expiresAt = Date.now() + 600_000) =>
    JSON.stringify({ accessToken, refreshToken: `refresh-${accessToken}`, expiresAt });
  const selectTenant = (origin: string) =>
    useTenantStore.getState().setTenant(parseTenant({ origin }));
  const fetchMock = jest.fn<Promise<Response>, [string, RequestInit]>();
  const flush = () => new Promise((resolve) => setImmediate(resolve));

  beforeEach(() => {
    fetchMock.mockReset().mockImplementation(async () => new Response('{}', { status: 200 }));
    global.fetch = fetchMock as unknown as typeof fetch;
    jest.mocked(SecureStore.getItemAsync).mockReset().mockResolvedValue(stored('a'));
    jest.mocked(SecureStore.setItemAsync).mockReset().mockResolvedValue();
    jest.mocked(SecureStore.deleteItemAsync).mockReset().mockResolvedValue();
  });
  afterEach(() => {
    jest.restoreAllMocks();
    useTenantStore.getState().setTenant(null);
  });

  it('fixed brand keeps the build-time origin', async () => {
    selectTenant('https://app.acme.test');
    await revokeMobileToken();
    await getCurrentUser();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://api.example.test/api/auth/mobile/revoke',
      'https://api.example.test/api/v1/me',
    ]);
  });

  describe('shared brand', () => {
    beforeEach(() => void jest.replaceProperty(brand, 'tenantMode', 'shared'));

    it('follows the selected whitelabel, Origin header included', async () => {
      selectTenant('https://app.acme.test');
      await revokeMobileToken();
      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe('https://app.acme.test/api/auth/mobile/revoke');
      expect(init.headers).toMatchObject({ Origin: 'https://app.acme.test' });
    });

    it('sends nothing to the platform without a whitelabel', async () => {
      const calls = [
        () => signInWithEmail('a@b.test', 'pw'),
        () => requestPasswordReset('a@b.test'),
        () => startSocialSignIn('google'),
        () => getCurrentUser(),
        () => refreshAccessToken(),
        () => revokeMobileToken(),
      ];
      for (const call of calls) {
        await expect(call()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
      }
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([200, 401, 503])(
      'a refresh of the old whitelabel answering %i late leaves the new session alone',
      async (status) => {
        let answerOld: (response: Response) => void = () => {};
        fetchMock.mockReturnValueOnce(new Promise((resolve) => (answerOld = resolve)));
        selectTenant('https://app.acme.test');
        const old = refreshAccessToken().catch((error: unknown) => error);
        await flush();

        selectTenant('https://chat.beta.test');
        answerOld(new Response(stored('late'), { status }));
        expect(await old).toBeInstanceOf(AuthApiError);
        expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
        expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();

        fetchMock.mockResolvedValueOnce(new Response(stored('b')));
        await expect(refreshAccessToken()).resolves.toBe('b');
        expect(fetchMock.mock.calls[1]![0]).toBe('https://chat.beta.test/api/auth/mobile/token');
      },
    );

    it('a new session does not join the refresh of the old one', async () => {
      let answerOld: (response: Response) => void = () => {};
      fetchMock.mockReturnValueOnce(new Promise((resolve) => (answerOld = resolve)));
      selectTenant('https://app.acme.test');
      const old = refreshAccessToken().catch((error: unknown) => error);
      await flush();

      selectTenant('https://chat.beta.test');
      fetchMock.mockResolvedValueOnce(new Response(stored('b')));
      // The old request is still running here.
      await expect(refreshAccessToken()).resolves.toBe('b');
      answerOld(new Response(stored('late')));
      expect(await old).toBeInstanceOf(AuthApiError);
    });

    it('never sends the tokens of a new session to the old server', async () => {
      for (const call of [refreshAccessToken, revokeMobileToken, getCurrentUser]) {
        selectTenant('https://app.acme.test');
        // The new session starts while the old work reads the token store.
        jest.mocked(SecureStore.getItemAsync).mockImplementationOnce(async () => {
          selectTenant('https://chat.beta.test');
          return stored('b');
        });
        await call().catch(() => {});
      }
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('a late 401 of /v1/me does not refresh the new session', async () => {
      selectTenant('https://app.acme.test');
      fetchMock.mockImplementationOnce(async () => {
        selectTenant('https://chat.beta.test');
        return new Response('{}', { status: 401 });
      });
      await expect(getCurrentUser()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['password sign-in', () => signInWithEmail('a@b.test', 'pw')],
      ['password change', () => changePassword('old', 'new')],
    ])('drops the tokens of a late %s', async (_name, call) => {
      selectTenant('https://app.acme.test');
      fetchMock.mockImplementationOnce(async () => {
        selectTenant('https://chat.beta.test');
        return new Response(stored('late'));
      });
      await expect(call()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
      expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    });
  });
});
