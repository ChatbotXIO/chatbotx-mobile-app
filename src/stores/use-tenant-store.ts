import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { AuthApiError } from '@/api/auth-error';
import { brand } from '@/config/brand';
import { env } from '@/config/env';
import { useAuthStore } from '@/stores/use-auth-store';

/** The server a session talks to. Compare by identity: every sign-in in the shared app makes a new
 * object, so work started for an earlier session can tell that it is stale. */
export interface Server {
  /** Prefix of every request URL: a whitelabel origin, or `API_BASE_URL` as configured. */
  readonly origin: string;
}

/** The whitelabel the user signed in to, as the platform described it at sign-in. */
export interface Tenant extends Server {
  domain: string;
  name: string;
  logoLightUrl: string | null;
  logoDarkUrl: string | null;
  /** Null when the reseller set no link; the app then shows its own. */
  policyUrl: string | null;
  termsOfServiceUrl: string | null;
}

const HTTPS_ORIGIN = /^https:\/\/[^\s/?#@\\]+$/i;
const HTTP_ORIGIN = /^http:\/\/[^\s/?#@\\]+$/i;

/** Bearer tokens go to this origin, so plain http is accepted in development only. */
function isAllowedOrigin(origin: string): boolean {
  return HTTPS_ORIGIN.test(origin) || (__DEV__ && HTTP_ORIGIN.test(origin));
}

const stringOrNull = (value: unknown): string | null =>
  typeof value === 'string' && value ? value : null;

/** Reads the known whitelabel fields off untrusted data and drops everything else (a discover
 * account also carries its one-time code). Null when there is no usable origin. */
export function parseTenant(raw: unknown): Tenant | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const value = raw as Record<string, unknown>;
  const { origin } = value;
  if (typeof origin !== 'string' || !isAllowedOrigin(origin)) return null;

  const domain = stringOrNull(value.domain) ?? origin.replace(/^https?:\/\//i, '');
  return {
    origin,
    domain,
    name: stringOrNull(value.name) ?? domain,
    logoLightUrl: stringOrNull(value.logoLightUrl),
    logoDarkUrl: stringOrNull(value.logoDarkUrl),
    policyUrl: stringOrNull(value.policyUrl),
    termsOfServiceUrl: stringOrNull(value.termsOfServiceUrl),
  };
}

interface TenantStoreState {
  tenant: Tenant | null;
  /** Keeps the `Tenant` fields only. In memory at once; resolves when stored, rejects when that
   * fails. */
  setTenant: (tenant: Tenant | null) => Promise<void>;
}

let markHydrated: () => void;
const hydrated = new Promise<void>((resolve) => {
  markHydrated = resolve;
});

/** Selected whitelabel of the shared app (`tenantMode: shared`); always null in a fixed brand.
 * Persisted so a restart keeps sending the stored token to the server that issued it. */
export const useTenantStore = create<TenantStoreState>()(
  persist(
    (set) => ({
      tenant: null,
      // zustand types `set` as void, but under `persist` it returns the storage write.
      setTenant: async (tenant) => {
        await set({ tenant: parseTenant(tenant) });
      },
    }),
    {
      name: 'tenant-store',
      storage: createJSONStorage(() => AsyncStorage),
      merge: (persisted, current) => ({
        ...current,
        tenant: parseTenant((persisted as Partial<TenantStoreState> | undefined)?.tenant),
      }),
      // Runs on a failed read too, which then counts as no whitelabel instead of a pending wait.
      onRehydrateStorage: () => () => markHydrated(),
    },
  ),
);

/** Resolves once the persisted whitelabel was read. A fixed brand has none to wait for. */
export function waitForTenantHydration(): Promise<void> {
  return brand.tenantMode === 'shared' ? hydrated : Promise.resolve();
}

// Every way a session ends (sign-out, rejected token, account deletion, failed bootstrap) goes
// through this status, so the whitelabel can never outlive its session.
useAuthStore.subscribe((state, previous) => {
  if (state.status !== 'signed-out' || previous.status === 'signed-out') return;
  const { tenant, setTenant } = useTenantStore.getState();
  // A whitelabel left in storage by a failed write is harmless: sign-in replaces it or fails.
  if (tenant) setTenant(null).catch(() => {});
});

const FIXED_SERVER: Server = { origin: env.apiBaseUrl };

function currentServer(): Server | null {
  return brand.tenantMode === 'shared' ? useTenantStore.getState().tenant : FIXED_SERVER;
}

export function hasServer(): boolean {
  return currentServer() !== null;
}

export function isCurrentServer(server: Server): boolean {
  return currentServer() === server;
}

/** Server for every request except the shared app's sign-in and password reset
 * (`api/shared-sign-in.ts`). Throws when no whitelabel is selected, so nothing else can reach the
 * platform host. */
export function getServer(): Server {
  const server = currentServer();
  if (!server) throw new AuthApiError('Not signed in.', 'UNAUTHORIZED');
  return server;
}
