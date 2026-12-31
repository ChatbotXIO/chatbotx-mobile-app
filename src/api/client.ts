import createClient, { type Middleware } from 'openapi-fetch';

import {
  getValidAccessToken,
  isTransientRefreshError,
  refreshAccessToken,
} from '@/api/auth-endpoints';
import { getAuthTokens } from '@/api/auth-token';
import { getServer, isCurrentServer, type Server } from '@/stores/use-tenant-store';
import { useWorkspaceStore } from '@/stores/use-workspace-store';

import type { paths } from './generated/schema';

/**
 * A request bound to the server of the session that made it. The URL prefix is read per request
 * because the shared app's server changes with each sign-in, and it has to be set here: React
 * Native's `new Request(url, request)` would drop the body.
 */
class ServerRequest extends Request {
  readonly server: Server;

  constructor(path: RequestInfo | URL, init?: RequestInit) {
    const server = getServer();
    super(`${server.origin}${String(path)}`, init);
    this.server = server;
  }
}

/** Stops a request whose session ended: it must not carry the next session's token, and its answer
 * (401, "Password change required", data) must not act on the next session. Never throws in a fixed
 * brand. */
function assertSessionUnchanged({ server }: ServerRequest): void {
  if (!isCurrentServer(server)) throw new Error('The session ended while the request was running.');
}

/**
 * A 401 burst can arrive after another request already rotated the token. When the stored access
 * token differs from the bearer the failed request carried, reuse it and skip a second rotation;
 * otherwise join the shared refresh flight.
 */
async function tokenForRetry(request: ServerRequest): Promise<string> {
  const sentBearer = request.headers.get('Authorization')?.replace(/^Bearer /, '');
  const stored = await getAuthTokens();
  if (stored && sentBearer && stored.accessToken !== sentBearer) return stored.accessToken;
  return refreshAccessToken(request.server);
}

/**
 * Adds the mobile credential and selected workspace to every public API call.
 * The request is retried once after a 401, after the shared refresh flight
 * completes, so concurrent calls cannot rotate the refresh token repeatedly.
 */
async function fetchWithAuthRetry(request: ServerRequest): Promise<Response> {
  const retryRequest =
    request.method === 'GET' || request.method === 'HEAD' ? null : request.clone();
  const response = await fetch(request);
  if (response.status !== 401 || request.headers.has('x-mobile-refresh-retry')) {
    return response;
  }

  try {
    const token = await tokenForRetry(request);
    assertSessionUnchanged(request);
    const headers = new Headers(request.headers);
    headers.set('Authorization', `Bearer ${token}`);
    headers.set('x-mobile-refresh-retry', '1');
    return await fetch(new Request(retryRequest ?? request, { headers }));
  } catch (error) {
    // A transient refresh failure (429/5xx/offline) must not masquerade as a 401, or the global
    // handler would sign the user out. Surface it as a failed request instead.
    if (isTransientRefreshError(error)) throw error;
    return response;
  }
}

async function fetchFromServer(request: Request): Promise<Response> {
  const response = await fetchWithAuthRetry(request as ServerRequest);
  assertSessionUnchanged(request as ServerRequest);
  return response;
}

/**
 * Proactive refresh can be rejected (tokens already cleared by `refreshAccessToken`). Send the
 * request without credentials so it 401s through the normal path and the global handler signs the
 * user out immediately. Transient failures (429/5xx/offline) are
 * rethrown so they surface as failed requests, not sign-outs.
 */
async function resolveAccessToken(server: Server): Promise<string | null> {
  try {
    return await getValidAccessToken(server);
  } catch (error) {
    if (isTransientRefreshError(error)) throw error;
    return null;
  }
}

const authMiddleware: Middleware = {
  async onRequest({ request }) {
    const token = await resolveAccessToken((request as ServerRequest).server);
    assertSessionUnchanged(request as ServerRequest);
    const workspaceId = useWorkspaceStore.getState().currentWorkspaceId;

    if (token) {
      request.headers.set('Authorization', `Bearer ${token}`);
    }
    if (workspaceId) {
      request.headers.set('x-workspace-id', workspaceId);
    }

    return request;
  },
};

/** Query params the API accepts as a single JSON-encoded string (`status=["unread"]`); bracketed
 * JSON-string keys such as `status[0]=unread` are silently ignored by the server. */
const JSON_QUERY_KEYS: Record<string, true> = {
  contactFilter: true,
  sort: true,
  status: true,
  tags: true,
};

function querySerializer(query: Record<string, unknown>): string {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    if (JSON_QUERY_KEYS[key] && typeof value === 'object') {
      params.append(key, JSON.stringify(value));
      continue;
    }

    const values = Array.isArray(value) ? value : [value];
    for (const item of values) {
      params.append(key, String(item));
    }
  }

  return params.toString();
}

/**
 * Typed fetch client for the ChatbotX REST API, generated from its OpenAPI spec.
 * Run `pnpm generate:api` to (re)generate src/api/generated/schema.ts against a running backend.
 *
 * All public API routes are versioned under `/api/v1`. Auth remains under
 * `/api/auth`; multipart uploads use the same generated client as all other
 * versioned endpoints.
 */
export const apiClient = createClient<paths>({
  baseUrl: '/api',
  Request: ServerRequest,
  fetch: fetchFromServer,
  querySerializer,
});

apiClient.use(authMiddleware);
