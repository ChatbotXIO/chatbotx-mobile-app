import * as Crypto from 'expo-crypto';

import { brand } from '@/config/brand';
import { getMobileDeviceId } from '@/api/auth-device';
import { getServer, isCurrentServer, type Server } from '@/stores/use-tenant-store';

import { AuthApiError } from './auth-error';
import { parseRetryAfterMs } from './retry-after';
import { clearAuthToken, getAuthTokens, setAuthTokens, type AuthTokens } from './auth-token';

/**
 * Hand-rolled fetch calls against the backend's better-auth REST routes (`/api/auth/[...all]`).
 * These are NOT part of the oRPC router the generated schema.ts covers, so they can't go through
 * the typed apiClient — better-auth ships its own REST surface with its own error shape
 * (`{ message, code }`, no `status`/`defined`, unlike oRPC's `{ code, status, message, defined }`).
 */
const AUTH_PATH = '/api/auth';

/**
 * React Native's native fetch shares the OS cookie jar, so once the backend has set any cookie
 * (e.g. the OAuth state cookie from `/sign-in/social`) later requests carry it — and better-auth's
 * CSRF check rejects a cookie-bearing request without an `Origin` ("Missing or null Origin").
 * Native apps never send one, so we send the called server's own origin, which better-auth always
 * trusts (the platform and every active whitelabel domain). Derived by regex because React
 * Native's `URL` polyfill doesn't implement `.origin`.
 */
function originHeader({ origin }: Server): string {
  return origin.match(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]+/i)?.[0] ?? origin;
}

/** POSTs JSON to `server`. Errors stay in the response; see `throwIfError`. */
export function postJson(
  server: Server,
  path: string,
  body: Record<string, unknown>,
): Promise<Response> {
  return fetch(`${server.origin}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: originHeader(server) },
    body: JSON.stringify(body),
  });
}

export interface SessionUser {
  id: string;
  email: string;
  name: string | null;
  image?: string | null;
  mustChangePassword: boolean;
}

type MobileTokenResponse = AuthTokens;

export { AuthApiError };

interface AuthErrorBody {
  message?: string;
  code?: string;
}

export async function throwIfError(response: Response): Promise<void> {
  if (response.ok) return;

  let body: AuthErrorBody = {};
  try {
    body = (await response.json()) as AuthErrorBody;
  } catch {
    // Non-JSON error body — fall back to statusText below.
  }
  const message = body.message ?? response.statusText;
  const retryAfterMs = parseRetryAfterMs(response.headers.get('Retry-After'), message);
  throw new AuthApiError(message, body.code, response.status, retryAfterMs ?? undefined);
}

/** The mobile grant endpoint never creates a better-auth session. */
export async function signInWithEmail(email: string, password: string): Promise<SessionUser> {
  const server = getServer();
  const response = await postJson(server, `${AUTH_PATH}/mobile/token`, {
    deviceId: await getMobileDeviceId(),
    email,
    grantType: 'password',
    password,
  });

  await throwIfError(response);
  await storeSignedInTokens((await response.json()) as MobileTokenResponse, server);
  return getCurrentUser(server);
}

function assertCurrentServer(server: Server): void {
  if (!isCurrentServer(server)) throw new AuthApiError('Not signed in.', 'UNAUTHORIZED');
}

async function fetchCurrentUser(server: Server, token: string): Promise<SessionUser> {
  const response = await fetch(`${server.origin}/api/v1/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  await throwIfError(response);
  const user = (await response.json()) as SessionUser;
  assertCurrentServer(server);
  return user;
}

/**
 * Loads the signed-in user. A 401 on a locally-valid access token (revoked/rotated server-side)
 * triggers one shared refresh and a single retry, mirroring the API client's 401 path. Rejects when
 * the session of `server` ended meanwhile, so a late answer never signs its user in.
 */
export async function getCurrentUser(server: Server = getServer()): Promise<SessionUser> {
  const token = await getValidAccessToken(server);
  if (!token) {
    throw new AuthApiError('Not signed in.', 'UNAUTHORIZED');
  }

  try {
    return await fetchCurrentUser(server, token);
  } catch (error) {
    if (!(error instanceof AuthApiError) || error.status !== 401) throw error;
    return fetchCurrentUser(server, await refreshAccessToken(server));
  }
}

const REFRESH_REJECTED_STATUSES: ReadonlySet<number> = new Set([400, 401, 403]);

function isRefreshRejected(error: unknown): boolean {
  return (
    error instanceof AuthApiError &&
    error.status !== undefined &&
    REFRESH_REJECTED_STATUSES.has(error.status)
  );
}

const TRANSIENT_REFRESH_STATUSES: ReadonlySet<number> = new Set([408, 429]);
const SERVER_ERROR_MIN_STATUS = 500;
/** Cooldown after a transient refresh failure when the server sent no `Retry-After`. */
const DEFAULT_REFRESH_COOLDOWN_MS = 5_000;

/** A refresh failure that says nothing about the refresh token's validity: a network failure
 * (non-`AuthApiError`), 408, 429 or 5xx. Callers should surface it as a failed request, not as a
 * 401 / sign-out. Any other status (404/410/422/…) and a status-less `AuthApiError` ("Not signed
 * in": no stored tokens) are definitive answers, so the user is sent to sign-in rather than an
 * endless "unreachable" screen. */
export function isTransientRefreshError(error: unknown): boolean {
  if (!(error instanceof AuthApiError)) return true;
  const { status } = error;
  if (status === undefined) return false;
  return TRANSIENT_REFRESH_STATUSES.has(status) || status >= SERVER_ERROR_MIN_STATUS;
}

let refreshFlight: { server: Server; promise: Promise<string> } | null = null;
let refreshBlockedUntil = 0;
let lastTransientError: unknown = null;

/** Lifts the refresh cooldown and drops the remembered failure (new tokens, sign-out, tests). */
export function resetRefreshCooldown(): void {
  refreshBlockedUntil = 0;
  lastTransientError = null;
}

function startRefreshCooldown(error: unknown): void {
  const retryAfterMs = error instanceof AuthApiError ? error.retryAfterMs : undefined;
  refreshBlockedUntil = Date.now() + (retryAfterMs ?? DEFAULT_REFRESH_COOLDOWN_MS);
  lastTransientError = error;
}

/** Stores a fresh token pair from a sign-in path and lifts any refresh cooldown, since the new
 * refresh token has not failed yet. A response that arrives after its session ended is dropped, so
 * it can neither revive that session nor replace the tokens of the next one. */
async function storeSignedInTokens(tokens: MobileTokenResponse, server: Server): Promise<void> {
  assertCurrentServer(server);
  await setAuthTokens(tokens);
  resetRefreshCooldown();
}

/** Stored tokens, or null when `server` is no longer the one they belong to. */
async function getTokensFor(server: Server): Promise<AuthTokens | null> {
  const tokens = await getAuthTokens();
  return isCurrentServer(server) ? tokens : null;
}

export async function refreshAccessToken(server: Server = getServer()): Promise<string> {
  if (refreshFlight?.server === server) return refreshFlight.promise;
  if (lastTransientError !== null && Date.now() < refreshBlockedUntil) {
    throw lastTransientError;
  }

  const promise = (async () => {
    const tokens = await getTokensFor(server);
    if (!tokens) {
      throw new AuthApiError('Not signed in.', 'UNAUTHORIZED');
    }

    const response = await postJson(server, `${AUTH_PATH}/mobile/token`, {
      deviceId: await getMobileDeviceId(),
      grantType: 'refresh_token',
      refreshToken: tokens.refreshToken,
    });
    try {
      await throwIfError(response);
      const refreshed = (await response.json()) as MobileTokenResponse;
      await storeSignedInTokens(refreshed, server);
      return refreshed.accessToken;
    } catch (error) {
      // The session ended meanwhile: the stored tokens and the cooldown belong to the next one.
      if (!isCurrentServer(server)) throw error;
      // Only an explicit rejection means the refresh token is dead. Rate limits (429), 5xx and
      // network failures are transient: wiping the tokens there would sign the user out just
      // because the server was busy or the phone briefly offline.
      if (isRefreshRejected(error)) {
        // A failed wipe must not replace the rejection (a SecureStore error would read as
        // transient and the sign-out would never happen).
        await clearAuthToken().catch(() => {});
      } else if (isTransientRefreshError(error)) {
        startRefreshCooldown(error);
      }
      throw error;
    }
  })().finally(() => {
    if (refreshFlight?.promise === promise) refreshFlight = null;
  });
  refreshFlight = { server, promise };

  return promise;
}

/** Proactively rotates short-lived access tokens when fewer than 60 seconds remain. */
export async function getValidAccessToken(server: Server = getServer()): Promise<string | null> {
  const tokens = await getTokensFor(server);
  if (!tokens) return null;
  if (tokens.expiresAt - Date.now() < 60_000) {
    return refreshAccessToken(server);
  }
  return tokens.accessToken;
}

export async function requestPasswordReset(email: string): Promise<void> {
  const server = getServer();
  const response = await postJson(server, `${AUTH_PATH}/request-password-reset`, {
    email,
    redirectTo: '/auth/reset-password',
  });
  await throwIfError(response);
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  const server = getServer();
  const token = await getValidAccessToken(server);
  if (!token) {
    throw new AuthApiError('Not signed in.', 'UNAUTHORIZED');
  }

  const response = await fetch(`${server.origin}/api/v1/me/password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ currentPassword, newPassword, deviceId: await getMobileDeviceId() }),
  });
  await throwIfError(response);
  // Changing the password revokes every refresh token, including this device's; the response
  // carries a fresh pair so the user stays signed in here.
  await storeSignedInTokens((await response.json()) as MobileTokenResponse, server);
}

export async function revokeMobileToken(): Promise<void> {
  const server = getServer();
  const tokens = await getTokensFor(server);
  if (!tokens) return;

  await postJson(server, `${AUTH_PATH}/mobile/revoke`, {
    deviceId: await getMobileDeviceId(),
    refreshToken: tokens.refreshToken,
  });
}

export type SocialProvider = 'google' | 'facebook';

/** The custom-scheme URL the backend redirects to with `?code=&state=` once the browser login
 * completes. */
export const SOCIAL_CALLBACK_URL = `${brand.brandScheme}://auth-callback`;

export interface SocialSignInStart {
  /** Provider authorization URL to open in the system browser. */
  url: string;
  /** Echoed back on the redirect; must match before the code is accepted. */
  state: string;
  /** PKCE verifier, sent with the code exchange. Never leaves the device before that. */
  codeVerifier: string;
}

function toBase64Url(base64: string): string {
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
}

export async function createPkcePair(): Promise<PkcePair> {
  const codeVerifier = `${Crypto.randomUUID()}${Crypto.randomUUID()}`.replaceAll('-', '');
  const codeChallenge = toBase64Url(
    await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, codeVerifier, {
      encoding: Crypto.CryptoEncoding.BASE64,
    }),
  );
  return { codeVerifier, codeChallenge };
}

/** Starts the provider flow. The browser callback goes through the mobile one-time-code issuer
 * (no browser session is kept), protected by a PKCE challenge and a `state` value. */
export async function startSocialSignIn(provider: SocialProvider): Promise<SocialSignInStart> {
  const server = getServer();
  const { codeVerifier, codeChallenge } = await createPkcePair();
  const state = Crypto.randomUUID();

  const callbackUrl =
    `${server.origin}${AUTH_PATH}/mobile/callback?` +
    new URLSearchParams({
      redirect_uri: SOCIAL_CALLBACK_URL,
      code_challenge: codeChallenge,
      device_id: await getMobileDeviceId(),
      state,
    }).toString();

  const response = await postJson(server, `${AUTH_PATH}/sign-in/social`, {
    provider,
    callbackURL: callbackUrl,
    errorCallbackURL: callbackUrl,
  });

  await throwIfError(response);

  const body = (await response.json()) as { redirect: boolean; url: string };
  return { url: body.url, state, codeVerifier };
}

/** Redeems a one-time code (browser social login, or the shared app's sign-in) and stores the
 * tokens. */
export async function redeemCode(
  server: Server,
  code: string,
  codeVerifier: string,
): Promise<void> {
  const response = await postJson(server, `${AUTH_PATH}/mobile/token`, {
    code,
    codeVerifier,
    deviceId: await getMobileDeviceId(),
    grantType: 'exchange_code',
  });
  await throwIfError(response);
  await storeSignedInTokens((await response.json()) as MobileTokenResponse, server);
}

export async function exchangeSocialCode(code: string, codeVerifier: string): Promise<SessionUser> {
  const server = getServer();
  await redeemCode(server, code, codeVerifier);
  return getCurrentUser(server);
}

export interface AppleNonce {
  /** Sent to the backend, which hashes it and compares with the token's `nonce` claim. */
  raw: string;
  /** Lowercase SHA-256 hex of `raw`; this is what Apple embeds in the identity token. */
  hashed: string;
}

/** Generates the replay-protection nonce pair for native Sign in with Apple (expo-crypto only —
 * `crypto.subtle` doesn't exist on Hermes). */
export async function createAppleNonce(): Promise<AppleNonce> {
  const raw = `${Crypto.randomUUID()}${Crypto.randomUUID()}`.replaceAll('-', '');
  const hashed = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, raw);
  return { raw, hashed };
}

export interface AppleIdTokenInput {
  idToken: string;
  /** The RAW nonce (the hashed form went to Apple). */
  nonce: string;
  /** Apple only returns the name on the very first authorization, so forward it in that call. */
  firstName?: string | null;
  lastName?: string | null;
}

export async function signInWithAppleIdToken(input: AppleIdTokenInput): Promise<SessionUser> {
  const server = getServer();
  const firstName = input.firstName?.trim() ?? '';
  const lastName = input.lastName?.trim() ?? '';
  const hasName = firstName !== '' || lastName !== '';

  const response = await postJson(server, `${AUTH_PATH}/mobile/token`, {
    deviceId: await getMobileDeviceId(),
    grantType: 'id_token',
    idToken: input.idToken,
    nonce: input.nonce,
    provider: 'apple',
    ...(hasName ? { user: { name: { firstName, lastName } } } : {}),
  });
  await throwIfError(response);
  await storeSignedInTokens((await response.json()) as MobileTokenResponse, server);
  return getCurrentUser(server);
}
