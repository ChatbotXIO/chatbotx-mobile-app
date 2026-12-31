import { router, type Href } from 'expo-router';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';

import { AuthApiError } from '@/api/auth-error';
import {
  beginSharedSignIn,
  cancelSharedSignIn,
  findSharedAccounts,
  isExpiredCodeError,
  signInToSharedAccount,
  type SharedAccount,
  type SharedAccounts,
} from '@/api/shared-sign-in';
import { isNetworkError } from '@/lib/describe-api-error';
import { describeAuthError } from '@/lib/describe-auth-error';
import { consumePendingDeepLink } from '@/lib/pending-deep-link';
import { useAuthStore } from '@/stores/use-auth-store';

interface SharedSignInState {
  /** Whitelabels to choose from, with their one-time codes. Never persist, log or pass these on as
   * route params. */
  matches: SharedAccounts | null;
  isSubmitting: boolean;
  errorMessage: string | null;
}

/** Shared by the sign-in and the choose screen, so only one sign-in runs at a time and its outcome
 * shows on whichever of the two the user is on. In memory only. */
export const useSharedSignInStore = create<SharedSignInState>()(() => ({
  matches: null,
  isSubmitting: false,
  errorMessage: null,
}));

const SHARED_ERROR_KEYS: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: 'errors.auth.sharedInvalidCredentials',
  EMAIL_NOT_VERIFIED: 'errors.auth.sharedEmailNotVerified',
};

/** Copy for a failed request of the shared app's signed-out screens. */
export function describeSharedAuthError(error: unknown, t: TFunction): string {
  // Before the spent code: the connection is what the user has to fix.
  if (isNetworkError(error)) return t('errors.network');
  if (isExpiredCodeError(error)) return t('errors.auth.signInAgain');
  if (error instanceof AuthApiError) {
    const key = error.code && SHARED_ERROR_KEYS[error.code];
    if (key) return t(key);
    // better-auth's own rate limit answers without a code.
    if (error.status === 429) return t('errors.tooManyRequests');
  }
  return describeAuthError(error, t);
}

/** Call when the user leaves the sign-in or the choose screen: cancels the running sign-in, frees
 * the screens for the next one and drops the codes. An error shown beside the codes goes with them;
 * the one that explains why they were dropped stays for the sign-in screen. */
export function leaveSharedSignIn(): void {
  cancelSharedSignIn();
  useSharedSignInStore.setState(({ matches, errorMessage }) => ({
    matches: null,
    isSubmitting: false,
    errorMessage: matches ? null : errorMessage,
  }));
}

/** Sign-in of the shared app: one matching whitelabel signs in at once, several open the choose
 * screen. */
export function useSharedSignIn() {
  const { t } = useTranslation();
  const state = useSharedSignInStore();
  const setSignedIn = useAuthStore((auth) => auth.setSignedIn);

  async function run(step: (isLatest: () => boolean) => Promise<void>): Promise<void> {
    if (useSharedSignInStore.getState().isSubmitting) return;
    const isLatest = beginSharedSignIn();
    useSharedSignInStore.setState({ isSubmitting: true, errorMessage: null });
    try {
      await step(isLatest);
    } catch (error) {
      // After the user left, neither the error nor the state is theirs any more.
      if (!isLatest()) return;
      useSharedSignInStore.setState({
        errorMessage: describeSharedAuthError(error, t),
        ...(isExpiredCodeError(error) ? { matches: null } : null),
      });
    } finally {
      if (isLatest()) useSharedSignInStore.setState({ isSubmitting: false });
    }
  }

  async function enter(
    account: SharedAccount,
    codeVerifier: string,
    isLatest: () => boolean,
  ): Promise<void> {
    const user = await signInToSharedAccount(account, codeVerifier, isLatest);
    setSignedIn(user);
    const pendingDeepLink = user.mustChangePassword ? null : consumePendingDeepLink();
    router.replace((pendingDeepLink ?? '/') as Href);
  }

  return {
    ...state,
    signIn: (email: string, password: string) =>
      run(async (isLatest) => {
        const found = await findSharedAccounts(email, password);
        if (!isLatest()) return;
        const [first, ...others] = found.accounts;
        if (first && others.length === 0) {
          await enter(first, found.codeVerifier, isLatest);
          return;
        }
        useSharedSignInStore.setState({ matches: found });
        router.push('/(auth)/choose-account');
      }),
    choose: (account: SharedAccount) =>
      run(async (isLatest) => {
        const { matches } = useSharedSignInStore.getState();
        if (matches) await enter(account, matches.codeVerifier, isLatest);
      }),
  };
}
