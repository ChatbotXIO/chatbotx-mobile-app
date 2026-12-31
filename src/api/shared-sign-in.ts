import {
  createPkcePair,
  getCurrentUser,
  postJson,
  redeemCode,
  revokeMobileToken,
  throwIfError,
  type SessionUser,
} from '@/api/auth-endpoints';
import { getMobileDeviceId } from '@/api/auth-device';
import { AuthApiError } from '@/api/auth-error';
import { clearAuthToken } from '@/api/auth-token';
import { env } from '@/config/env';
import { queryClient } from '@/lib/query-client';
import {
  getServer,
  isCurrentServer,
  parseTenant,
  useTenantStore,
  type Server,
  type Tenant,
} from '@/stores/use-tenant-store';
import { useWorkspaceStore } from '@/stores/use-workspace-store';

/**
 * Sign-in of the shared app (`tenantMode: shared`). The email and password go to the platform
 * address of the build and nowhere else; the platform answers with the whitelabels they match, and
 * the session is then created on the chosen whitelabel's own origin. Never store or log the
 * password, the codes or the verifier.
 */
const PLATFORM: Server = { origin: env.apiBaseUrl };

export interface SharedAccount extends Tenant {
  /** One-time code for this whitelabel; lives 5 minutes. Keep in memory only. */
  code: string;
}

export interface SharedAccounts {
  /** Whitelabels whose password matches; never empty. */
  accounts: SharedAccount[];
  /** PKCE verifier, required to redeem any of the codes. Keep in memory only. */
  codeVerifier: string;
}

function parseAccount(raw: unknown): SharedAccount | null {
  const tenant = parseTenant(raw);
  const code = (raw as { code?: unknown } | null)?.code;
  return tenant && typeof code === 'string' && code ? { ...tenant, code } : null;
}

/** Step 1: finds the whitelabels this email and password sign in to. */
export async function findSharedAccounts(email: string, password: string): Promise<SharedAccounts> {
  const { codeVerifier, codeChallenge } = await createPkcePair();
  const response = await postJson(PLATFORM, '/api/auth/mobile/discover', {
    email,
    password,
    codeChallenge,
    deviceId: await getMobileDeviceId(),
  });
  await throwIfError(response);

  const body = (await response.json()) as { accounts?: unknown } | null;
  const listed: unknown[] = Array.isArray(body?.accounts) ? body.accounts : [];
  const accounts = listed.map(parseAccount).filter((account) => account !== null);
  if (accounts.length === 0) throw new Error('The platform returned no usable whitelabel.');
  return { accounts, codeVerifier };
}

/** Failures after which the one-time code is, or may be, spent. */
const spentCodeErrors = new WeakSet<object>();

/** True when this error of `signInToSharedAccount` leaves nothing to retry, so the user must enter
 * the password again. The server spends the code before any other check, so that is every failure
 * once the code was sent (a lost answer included), except a rate limit on that request. */
export function isExpiredCodeError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && spentCodeErrors.has(error);
}

let latestAttempt = 0;
/** Server of an attempt that has tokens but no profile yet. */
let redeemedServer: Server | null = null;

/** Starts a sign-in, which replaces any earlier one. The returned check turns false once another
 * one starts or the user leaves. */
export function beginSharedSignIn(): () => boolean {
  latestAttempt += 1;
  const attempt = latestAttempt;
  return () => attempt === latestAttempt;
}

/** The user left: the running sign-in, if any, will not complete. Its session is ended now or, when
 * the exchange is still pending, once that answers. If a newer sign-in started by then, the late
 * tokens are only dropped on the device, not revoked. */
export function cancelSharedSignIn(): void {
  beginSharedSignIn();
  if (redeemedServer) void endSession(redeemedServer);
}

/** Ends whatever session is left, then saves the whitelabel. Resolves to the server of this attempt
 * once it is stored. */
async function startSession(account: SharedAccount, assertLatest: () => void): Promise<Server> {
  const { setTenant } = useTenantStore.getState();

  // First, so that late answers of the old session can no longer store a token.
  await setTenant(null);
  assertLatest();
  // A forced sign-out (401) keeps cached queries, and a failed keychain wipe can keep a token.
  // Neither may reach the next whitelabel.
  await clearAuthToken();
  assertLatest();
  queryClient.clear();
  useWorkspaceStore.getState().setCurrentWorkspaceId(null);

  const saved = setTenant(account);
  const server = getServer();
  try {
    await saved;
    assertLatest();
  } catch (error) {
    if (isCurrentServer(server)) await setTenant(null).catch(() => {});
    throw error;
  }
  return server;
}

/** Undoes a failed attempt, unless a newer one took over: the state is then no longer ours. */
async function endSession(server: Server): Promise<void> {
  if (!isCurrentServer(server)) return;
  // Tokens exist here when only the profile request after the exchange failed.
  await revokeMobileToken().catch(() => {});
  if (!isCurrentServer(server)) return;
  // Both start in this tick, so a newer attempt cannot slip in between and lose its own state.
  await Promise.allSettled([clearAuthToken(), useTenantStore.getState().setTenant(null)]);
}

/**
 * Step 2: signs in to the chosen whitelabel. The whitelabel is stored before the code is redeemed,
 * so a stored token always has a known server. On failure nothing of the attempt stays on the
 * device; see `isExpiredCodeError` for whether the same account can be tried again.
 */
export async function signInToSharedAccount(
  account: SharedAccount,
  codeVerifier: string,
  isLatest = beginSharedSignIn(),
): Promise<SessionUser> {
  if (!parseTenant(account)) throw new Error('The whitelabel has no usable origin.');
  const assertLatest = () => {
    if (!isLatest()) throw new Error('Replaced by a newer sign-in.');
  };
  const server = await startSession(account, assertLatest);

  let isRedeemed = false;
  try {
    await redeemCode(server, account.code, codeVerifier);
    isRedeemed = true;
    assertLatest();
    redeemedServer = server;
    const user = await getCurrentUser(server);
    assertLatest();
    return user;
  } catch (error) {
    const isRateLimited = error instanceof AuthApiError && error.status === 429;
    if (isRedeemed || !isRateLimited) spentCodeErrors.add(error as object);
    await endSession(server);
    throw error;
  } finally {
    if (redeemedServer === server) redeemedServer = null;
  }
}

/** Mails a reset link from every whitelabel the email has an account in. Succeeds the same way when
 * there is none. */
export async function requestSharedPasswordReset(email: string): Promise<void> {
  await throwIfError(await postJson(PLATFORM, '/api/mobile/password-reset', { email }));
}
