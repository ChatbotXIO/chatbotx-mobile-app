import {
  getValidAccessToken,
  isTransientRefreshError,
  refreshAccessToken,
} from '@/api/auth-endpoints';

import { apiClient } from '@/api/client';
import { brand } from '@/config/brand';
import { parseTenant, useTenantStore } from '@/stores/use-tenant-store';

// Jest hoists `jest.mock` calls above these imports at compile time regardless of source
// position, so this ordering (imports first, mocks after) is purely to satisfy `import/first` —
// it does not change which runs first.
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    expoConfig: {
      extra: {
        apiBaseUrl: 'http://localhost:3123',
        brandId: 'chatbotx',
        brandScheme: 'chatbotxmobileapp',
        brandColor: '#3c6df0',
        legal: {
          privacyUrl: 'https://example.test/privacy',
          termsUrl: 'https://example.test/terms',
        },
      },
    },
  },
}));
jest.mock('@/api/auth-token', () => ({ getAuthTokens: jest.fn().mockResolvedValue(null) }));
jest.mock('@/api/auth-endpoints', () => ({
  getValidAccessToken: jest.fn(),
  isTransientRefreshError: jest.fn(),
  refreshAccessToken: jest.fn(),
}));

/** A response from React Native's fetch realm, which is not an instance of the Response class
 * that openapi-fetch captures while it initializes. */
class ForeignResponse {
  constructor(
    private readonly bodyText: string,
    private readonly init: ResponseInit = {},
  ) {}
  get status() {
    return this.init.status ?? 200;
  }
  get statusText() {
    return this.init.statusText ?? '';
  }
  get headers() {
    return new Headers(this.init.headers);
  }
  get ok() {
    return this.status >= 200 && this.status < 300;
  }
  async text() {
    return this.bodyText;
  }
  async json() {
    return JSON.parse(this.bodyText);
  }
}

describe('apiClient', () => {
  let fetchMock: jest.Mock;
  let serverResponse: Response;

  beforeEach(() => {
    serverResponse = new Response(JSON.stringify({ id: '123' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
    fetchMock = jest.fn().mockResolvedValue(serverResponse);
    jest.mocked(getValidAccessToken).mockResolvedValue(null);
  });

  it('serializes the typed contact PATCH body and accepts an empty 204 response', async () => {
    fetchMock.mockResolvedValueOnce(new ForeignResponse('', { status: 204 }));
    const result = await apiClient.PATCH('/v1/contacts/{identifier}', {
      params: { path: { identifier: 'id:101' } },
      body: { firstName: 'Kim', email: '' },
      fetch: fetchMock,
    });
    const request = fetchMock.mock.calls[0][0] as Request;
    expect(request.method).toBe('PATCH');
    expect(request.headers.get('content-type')).toBe('application/json');
    expect(await request.json()).toEqual({ firstName: 'Kim', email: '' });
    expect(result.error).toBeUndefined();
    expect(result.data).toBeUndefined();
  });

  it('accepts a response from React Native without passing it through onResponse', async () => {
    fetchMock.mockResolvedValueOnce(
      new ForeignResponse(JSON.stringify({ id: '123' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const result = await apiClient.GET('/v1/contacts/{identifier}', {
      params: { path: { identifier: 'id:1' } },
      fetch: fetchMock,
    });

    expect(result.error).toBeUndefined();
    expect(result.data).toEqual({ id: '123' });
  });

  it('retries a 401 mutation without returning the retried response through onResponse', async () => {
    const originalFetch = global.fetch;
    const requestBodies: string[] = [];
    const globalFetch = jest
      .fn()
      .mockImplementationOnce(async (request: Request) => {
        requestBodies.push(await request.text());
        return new ForeignResponse('', { status: 401 });
      })
      .mockImplementationOnce(async (request: Request) => {
        requestBodies.push(await request.text());
        return new ForeignResponse(JSON.stringify({ id: '123' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      });
    global.fetch = globalFetch;
    jest.resetModules();

    try {
      const clientModule: typeof import('@/api/client') =
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- reload after replacing global fetch.
        require('@/api/client');
      const { apiClient: isolatedClient } = clientModule;
      const auth = jest.requireMock('@/api/auth-endpoints') as {
        getValidAccessToken: jest.Mock;
        refreshAccessToken: jest.Mock;
      };
      auth.getValidAccessToken.mockResolvedValue('expired-access-token');
      auth.refreshAccessToken.mockResolvedValue('fresh-access-token');

      await expect(
        isolatedClient.POST('/v1/contacts', {
          body: { displayName: 'Ada' },
        } as never),
      ).resolves.toMatchObject({ data: { id: '123' } });

      expect(globalFetch).toHaveBeenCalledTimes(2);
      expect(requestBodies).toEqual(['{"displayName":"Ada"}', '{"displayName":"Ada"}']);
      const retryRequest = globalFetch.mock.calls[1][0] as Request;
      expect(retryRequest.headers.get('Authorization')).toBe('Bearer fresh-access-token');
      expect(retryRequest.headers.get('x-mobile-refresh-retry')).toBe('1');
    } finally {
      global.fetch = originalFetch;
      jest.resetModules();
    }
  });

  it('retries a 401 with the already-rotated stored token without refreshing again', async () => {
    const originalFetch = global.fetch;
    const globalFetch = jest
      .fn()
      .mockResolvedValueOnce(new ForeignResponse('', { status: 401 }))
      .mockResolvedValueOnce(
        new ForeignResponse(JSON.stringify({ id: '123' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    global.fetch = globalFetch;
    jest.resetModules();

    try {
      const { apiClient: isolatedClient }: typeof import('@/api/client') =
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- reload after replacing global fetch.
        require('@/api/client');
      const auth = jest.requireMock('@/api/auth-endpoints') as {
        getValidAccessToken: jest.Mock;
        refreshAccessToken: jest.Mock;
      };
      const tokenStore = jest.requireMock('@/api/auth-token') as { getAuthTokens: jest.Mock };
      auth.getValidAccessToken.mockResolvedValue('stale-access-token');
      tokenStore.getAuthTokens.mockResolvedValue({ accessToken: 'rotated-access-token' });

      await expect(
        isolatedClient.POST('/v1/contacts', { body: { displayName: 'Ada' } } as never),
      ).resolves.toMatchObject({ data: { id: '123' } });

      expect(auth.refreshAccessToken).not.toHaveBeenCalled();
      const retryRequest = globalFetch.mock.calls[1][0] as Request;
      expect(retryRequest.headers.get('Authorization')).toBe('Bearer rotated-access-token');
    } finally {
      global.fetch = originalFetch;
      jest.resetModules();
    }
  });

  it.each([
    {
      name: 'the stored token equals the sent bearer',
      stored: { accessToken: 'sent-token' },
      sent: 'sent-token',
    },
    { name: 'no tokens are stored', stored: null, sent: 'sent-token' },
    { name: 'the request has no Authorization header', stored: { accessToken: 'any' }, sent: null },
  ])('refreshes on a 401 when $name', async ({ stored, sent }) => {
    const originalFetch = global.fetch;
    const globalFetch = jest
      .fn()
      .mockResolvedValueOnce(new ForeignResponse('', { status: 401 }))
      .mockResolvedValueOnce(
        new ForeignResponse(JSON.stringify({ id: '123' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    global.fetch = globalFetch;
    jest.resetModules();

    try {
      const { apiClient: isolatedClient }: typeof import('@/api/client') =
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- reload after replacing global fetch.
        require('@/api/client');
      const auth = jest.requireMock('@/api/auth-endpoints') as {
        getValidAccessToken: jest.Mock;
        refreshAccessToken: jest.Mock;
      };
      const tokenStore = jest.requireMock('@/api/auth-token') as { getAuthTokens: jest.Mock };
      auth.getValidAccessToken.mockResolvedValue(sent);
      auth.refreshAccessToken.mockResolvedValue('fresh-access-token');
      tokenStore.getAuthTokens.mockResolvedValue(stored);

      await expect(
        isolatedClient.POST('/v1/contacts', { body: { displayName: 'Ada' } } as never),
      ).resolves.toMatchObject({ data: { id: '123' } });

      expect(auth.refreshAccessToken).toHaveBeenCalledTimes(1);
      const retryRequest = globalFetch.mock.calls[1][0] as Request;
      expect(retryRequest.headers.get('Authorization')).toBe('Bearer fresh-access-token');
    } finally {
      global.fetch = originalFetch;
      jest.resetModules();
    }
  });

  it.each([
    { transient: true, outcome: 'rejects instead of returning the 401' },
    { transient: false, outcome: 'returns the 401' },
  ])('when the refresh fails (transient: $transient) $outcome', async ({ transient }) => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn().mockResolvedValue(new ForeignResponse('{}', { status: 401 }));
    jest.resetModules();

    try {
      const clientModule: typeof import('@/api/client') =
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- reload after replacing global fetch.
        require('@/api/client');
      const auth = jest.requireMock('@/api/auth-endpoints') as {
        getValidAccessToken: jest.Mock;
        isTransientRefreshError: jest.Mock;
        refreshAccessToken: jest.Mock;
      };
      auth.getValidAccessToken.mockResolvedValue('token');
      auth.refreshAccessToken.mockRejectedValue(new Error('refresh failed'));
      auth.isTransientRefreshError.mockReturnValue(transient);

      const call = clientModule.apiClient.GET('/v1/me' as never, {} as never);
      if (transient) {
        await expect(call).rejects.toThrow('refresh failed');
      } else {
        await expect(call).resolves.toMatchObject({ response: { status: 401 } });
      }
    } finally {
      global.fetch = originalFetch;
      jest.resetModules();
    }
  });

  it.each([
    { transient: false, outcome: 'sends the request without credentials' },
    { transient: true, outcome: 'rejects without sending the request' },
  ])('when the proactive refresh fails (transient: $transient) $outcome', async ({ transient }) => {
    jest.mocked(getValidAccessToken).mockRejectedValueOnce(new Error('refresh failed'));
    jest.mocked(isTransientRefreshError).mockReturnValueOnce(transient);

    const call = apiClient.GET('/v1/contacts/{identifier}', {
      params: { path: { identifier: 'id:1' } },
      fetch: fetchMock,
    });

    if (transient) {
      await expect(call).rejects.toThrow('refresh failed');
      expect(fetchMock).not.toHaveBeenCalled();
      return;
    }
    await call;
    const request = fetchMock.mock.calls[0][0] as Request;
    expect(request.headers.has('Authorization')).toBe(false);
  });

  it('sets Authorization: Bearer <token> when getValidAccessToken resolves a token', async () => {
    jest.mocked(getValidAccessToken).mockResolvedValueOnce('test-token');

    await apiClient.GET('/v1/contacts/{identifier}', {
      params: { path: { identifier: 'id:1' } },
      fetch: fetchMock,
    });

    const request = fetchMock.mock.calls[0][0] as Request;
    expect(request.headers.get('Authorization')).toBe('Bearer test-token');
  });

  it('leaves the Authorization header unset when getValidAccessToken resolves null', async () => {
    await apiClient.GET('/v1/contacts/{identifier}', {
      params: { path: { identifier: 'id:1' } },
      fetch: fetchMock,
    });

    const request = fetchMock.mock.calls[0][0] as Request;
    expect(request.headers.has('Authorization')).toBe(false);
  });

  it('serializes status/tags/contactFilter as JSON strings and other params as plain values', async () => {
    await apiClient.GET('/v1/conversations', {
      params: { query: { tags: ['unread', 'archived'], keyword: 'hi', perPage: 30 } },
      fetch: fetchMock,
    });

    const url = new URL((fetchMock.mock.calls[0][0] as Request).url);
    expect(url.searchParams.get('tags')).toBe('["unread","archived"]');
    expect(url.searchParams.get('keyword')).toBe('hi');
    expect(url.searchParams.get('perPage')).toBe('30');
  });

  it('repeats other array params and drops null/undefined values', async () => {
    await apiClient.GET('/v1/contacts', {
      params: { query: { include: ['tags', 'inboxes'], keyword: undefined, page: null } },
      fetch: fetchMock,
    });

    const url = new URL((fetchMock.mock.calls[0][0] as Request).url);
    expect(url.searchParams.getAll('include')).toEqual(['tags', 'inboxes']);
    expect(url.searchParams.has('keyword')).toBe(false);
    expect(url.searchParams.has('page')).toBe(false);
  });
});

describe('apiClient server', () => {
  const originalFetch = global.fetch;
  const selectTenant = (origin: string) =>
    useTenantStore.getState().setTenant(parseTenant({ origin }));

  beforeEach(() => {
    jest.mocked(getValidAccessToken).mockReset().mockResolvedValue('token-a');
    jest.mocked(refreshAccessToken).mockReset();
  });
  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
    useTenantStore.getState().setTenant(null);
  });

  it('fixed brand keeps the build-time origin', async () => {
    selectTenant('https://app.acme.test');
    const fetchMock = jest.fn().mockResolvedValue(new Response('{}'));
    await apiClient.GET('/v1/me', { fetch: fetchMock });
    expect((fetchMock.mock.calls[0][0] as Request).url).toBe('http://localhost:3123/api/v1/me');
  });

  describe('shared brand', () => {
    beforeEach(() => void jest.replaceProperty(brand, 'tenantMode', 'shared'));

    it('follows the selected whitelabel and keeps method, query and body', async () => {
      const fetchMock = jest.fn().mockImplementation(async () => new Response('{}'));
      selectTenant('https://app.acme.test');
      await apiClient.GET('/v1/contacts', {
        params: { query: { keyword: 'hi' } },
        fetch: fetchMock,
      });
      selectTenant('https://chat.beta.test');
      await apiClient.POST('/v1/contacts', {
        body: { displayName: 'Ada' },
        fetch: fetchMock,
      } as never);

      const [first, second] = fetchMock.mock.calls.map(([request]) => request as Request);
      expect(first!.url).toBe('https://app.acme.test/api/v1/contacts?keyword=hi');
      expect(second!.url).toBe('https://chat.beta.test/api/v1/contacts');
      expect(second!.method).toBe('POST');
      expect(await second!.text()).toBe('{"displayName":"Ada"}');
    });

    it('sends nothing without a whitelabel', async () => {
      const fetchMock = jest.fn();
      await expect(apiClient.GET('/v1/me', { fetch: fetchMock })).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('drops a request whose whitelabel changed while the token was read', async () => {
      const fetchMock = jest.fn();
      selectTenant('https://app.acme.test');
      jest.mocked(getValidAccessToken).mockImplementationOnce(async () => {
        selectTenant('https://chat.beta.test');
        return 'token-b';
      });
      await expect(apiClient.GET('/v1/me', { fetch: fetchMock })).rejects.toThrow('session ended');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('a late 401 neither retries with the next token nor surfaces as a 401', async () => {
      jest.mocked(isTransientRefreshError).mockReturnValue(true);
      jest.mocked(refreshAccessToken).mockResolvedValue('token-b');
      selectTenant('https://app.acme.test');
      const late = jest.fn().mockImplementation(async () => {
        selectTenant('https://chat.beta.test');
        return new Response('{}', { status: 401 });
      });
      global.fetch = late;
      await expect(apiClient.GET('/v1/me')).rejects.toThrow('session ended');
      expect(late).toHaveBeenCalledTimes(1);
    });

    it.each([200, 401, 403])(
      'rejects a %i that arrives after the session ended',
      async (status) => {
        // A rejected (non-transient) refresh returns the 401 itself, which would sign the user out.
        jest.mocked(isTransientRefreshError).mockReturnValue(false);
        jest.mocked(refreshAccessToken).mockRejectedValue(new Error('refresh rejected'));
        selectTenant('https://app.acme.test');
        global.fetch = jest.fn().mockImplementation(async () => {
          selectTenant('https://chat.beta.test');
          return new Response('{"code":"FORBIDDEN","message":"Password change required"}', {
            status,
          });
        });
        await expect(apiClient.GET('/v1/me')).rejects.toThrow('session ended');
      },
    );

    it('refreshes a 401 for the server of the request', async () => {
      jest.mocked(refreshAccessToken).mockResolvedValue('token-a2');
      selectTenant('https://app.acme.test');
      const server = useTenantStore.getState().tenant;
      global.fetch = jest
        .fn()
        .mockResolvedValueOnce(new Response('{}', { status: 401 }))
        .mockResolvedValueOnce(new Response('{}'));
      await apiClient.GET('/v1/me');
      expect(jest.mocked(refreshAccessToken).mock.calls).toEqual([[server]]);
      expect(jest.mocked(refreshAccessToken).mock.calls[0]![0]).toBe(server);
    });
  });
});
