import createClient, { type Middleware } from 'openapi-fetch';

import {
  getValidAccessToken,
  isTransientRefreshError,
  refreshAccessToken,
} from '@/api/auth-endpoints';
import { getAuthTokens } from '@/api/auth-token';
import { env } from '@/config/env';
import { useWorkspaceStore } from '@/stores/use-workspace-store';

import type { paths } from './generated/schema';

/**
 * A 401 burst can arrive after another request already rotated the token. When the stored access
 * token differs from the bearer the failed request carried, reuse it and skip a second rotation;
 * otherwise join the shared refresh flight.
 */
async function tokenForRetry(request: Request): Promise<string> {
  const sentBearer = request.headers.get('Authorization')?.replace(/^Bearer /, '');
  const stored = await getAuthTokens();
  if (stored && sentBearer && stored.accessToken !== sentBearer) return stored.accessToken;
  return refreshAccessToken();
}

/**
 * Adds the mobile credential and selected workspace to every public API call.
 * The request is retried once after a 401, after the shared refresh flight
 * completes, so concurrent calls cannot rotate the refresh token repeatedly.
 */
async function fetchWithAuthRetry(request: Request): Promise<Response> {
  const retryRequest =
    request.method === 'GET' || request.method === 'HEAD' ? null : request.clone();
  const response = await fetch(request);
  if (response.status !== 401 || request.headers.has('x-mobile-refresh-retry')) {
    return response;
  }

  try {
    const token = await tokenForRetry(request);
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

/**
 * Proactive refresh can be rejected (tokens already cleared by `refreshAccessToken`). Send the
 * request without credentials so it 401s through the normal path and the global handler signs the
 * user out immediately. Transient failures (429/5xx/offline) are
 * rethrown so they surface as failed requests, not sign-outs.
 */
async function resolveAccessToken(): Promise<string | null> {
  try {
    return await getValidAccessToken();
  } catch (error) {
    if (isTransientRefreshError(error)) throw error;
    return null;
  }
}

const authMiddleware: Middleware = {
  async onRequest({ request }) {
    const token = await resolveAccessToken();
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
  baseUrl: `${env.apiBaseUrl}/api`,
  fetch: fetchWithAuthRetry,
  querySerializer,
});

apiClient.use(authMiddleware);
