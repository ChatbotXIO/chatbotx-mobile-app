import '@/lib/install-crypto-polyfill';

import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { QueryClientProvider } from '@tanstack/react-query';
// Per-weight subpath imports: the package root re-exports all 16 weights, which would bundle every
// .ttf (~1.5 MB) even though only these two are used.
import { PlusJakartaSans_600SemiBold } from '@expo-google-fonts/plus-jakarta-sans/600SemiBold';
import { PlusJakartaSans_700Bold } from '@expo-google-fonts/plus-jakarta-sans/700Bold';
import { useFonts } from 'expo-font';
import type { ErrorBoundaryProps } from 'expo-router';
import { Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useCallback, useEffect, useState } from 'react';
import { I18nManager } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useTranslation } from 'react-i18next';

import { AuthApiError, getCurrentUser, isTransientRefreshError } from '@/api/auth-endpoints';
import { clearAuthToken, getAuthTokens } from '@/api/auth-token';
import { EmptyState } from '@/components/ui/empty-state';
import { ToastProvider } from '@/components/ui/toast';
import { initI18n } from '@/i18n';
import { applyLanguage } from '@/i18n/apply-language';
import { reconcileRTLOnLaunch } from '@/i18n/reconcile-rtl';
import { backoffDelay } from '@/lib/backoff';
import { queryClient } from '@/lib/query-client';
import { capturePendingDeepLink } from '@/lib/pending-deep-link';
// Importing this (rather than only from Settings, lazily, as before) registers
// `Notifications.setNotificationHandler` unconditionally at app start — see notifications.ts.
import { ensureAndroidNotificationChannel } from '@/lib/notifications';
import { initNotificationTapHandling } from '@/lib/notification-tap';
import { useAuthStore } from '@/stores/use-auth-store';
import { useSettingsStore, waitForSettingsHydration } from '@/stores/use-settings-store';
import { waitForWorkspaceHydration } from '@/stores/use-workspace-store';
import { getNavigationTheme } from '@/theme/navigation-theme';
import { useResolvedScheme, useTheme } from '@/theme/use-theme';

SplashScreen.preventAutoHideAsync().catch(() => {
  // Only fails if the splash screen was already hidden or never registered — either way there's
  // nothing to recover, and the bootstrap gate below still hides it once ready.
});
SplashScreen.setOptions({ duration: 300, fade: true });

// i18next resources are static/local (bundled JSON, no network) and init() is synchronous, so
// this runs once at module load — before the first render — rather than as a render-triggered
// effect. That avoids the extra render pass a `useState` + `useEffect` combo would cause.
initI18n();
// Allows the OS/dev-build shell to lay out RTL before any native view mounts; actually flipping
// direction still requires `forceRTL` + a reload — see reconcile-rtl.ts.
I18nManager.allowRTL(true);
// Must run before the auth guard's first redirect can fire — see pending-deep-link.ts.
capturePendingDeepLink();

/**
 * Bootstrap gate: waits for the persisted settings store to hydrate, then applies the persisted
 * language to i18next/dayjs and reconciles native RTL direction against it — before the splash
 * screen can hide. Module-load `initI18n()` above already picked a device-resolved language
 * synchronously; this corrects it to the user's actual saved preference once hydration completes.
 */
function useLanguageBootstrap(): boolean {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      await waitForSettingsHydration();
      const language = useSettingsStore.getState().language;
      await applyLanguage(language);
      await reconcileRTLOnLaunch(language);
    }

    bootstrap().finally(() => {
      if (!cancelled) setReady(true);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  return ready;
}

const BOOTSTRAP_MAX_ATTEMPTS = 3;
const BOOTSTRAP_BACKOFF = { baseMs: 500, maxMs: 4_000 } as const;

/** True when a failed `/v1/me` says nothing about the credentials (offline, 5xx, rate limit). */
function isTransientBootstrapError(error: unknown): boolean {
  if (error instanceof AuthApiError && error.status === undefined) return false;
  if (error instanceof AuthApiError && error.status === 401) return false;
  return isTransientRefreshError(error);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface AuthBootstrap {
  ready: boolean;
  /** Credentials are kept but the server could not be reached after bounded retries. */
  unreachable: boolean;
  retry: () => void;
}

/**
 * Bootstrap gate: resolves the auth store's `pending` status to `signed-in` or
 * `signed-out` by checking stored mobile credentials and validating them with
 * `GET /v1/me`, then hides the splash screen. Transient failures are retried with bounded
 * backoff and then surface as `unreachable` (tokens kept) rather than signing the user out; only
 * an explicit rejection clears the credentials. It also waits for the persisted workspace-store
 * snapshot so a cold start never reads `currentWorkspaceId === null` before the real value loads.
 */
function useAuthBootstrap(): AuthBootstrap {
  const [ready, setReady] = useState(false);
  const [unreachable, setUnreachable] = useState(false);
  const [attemptId, setAttemptId] = useState(0);
  const setSignedIn = useAuthStore((state) => state.setSignedIn);
  const setSignedOut = useAuthStore((state) => state.setSignedOut);

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      await waitForWorkspaceHydration();

      const tokens = await getAuthTokens();
      if (!tokens) {
        if (!cancelled) setSignedOut();
        return;
      }

      for (let attempt = 0; attempt < BOOTSTRAP_MAX_ATTEMPTS; attempt += 1) {
        try {
          const user = await getCurrentUser();
          if (!cancelled) setSignedIn(user);
          return;
        } catch (error) {
          if (cancelled) return;
          if (!isTransientBootstrapError(error)) {
            await clearAuthToken();
            if (!cancelled) setSignedOut();
            return;
          }
          if (attempt < BOOTSTRAP_MAX_ATTEMPTS - 1) {
            await sleep(backoffDelay(attempt, BOOTSTRAP_BACKOFF));
            if (cancelled) return;
          }
        }
      }
      if (!cancelled) setUnreachable(true);
    }

    bootstrap().finally(() => {
      if (!cancelled) setReady(true);
    });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- store setters are stable; reruns only on retry.
  }, [attemptId]);

  const retry = useCallback(() => {
    setUnreachable(false);
    setReady(false);
    setAttemptId((id) => id + 1);
  }, []);

  return { ready, unreachable, retry };
}

/**
 * Provider stack (outer → inner): gesture handler root (required once at the app root by
 * react-native-gesture-handler) > QueryClientProvider > BottomSheetModalProvider (so any screen
 * can open a modal bottom sheet without its own provider) > ThemeProvider (our tokens, adapted for
 * react-navigation via navigation-theme.ts). The auth bootstrap gate holds the splash screen until
 * session status resolves, before any route's own guard runs.
 */
export default function RootLayout() {
  const scheme = useResolvedScheme();
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { ready: authReady, unreachable, retry: retryBootstrap } = useAuthBootstrap();
  const languageReady = useLanguageBootstrap();
  const [fontsLoaded, fontError] = useFonts({
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
  });

  useEffect(() => {
    // A font failing to load (e.g. offline on first launch before assets are cached) must not
    // hold the splash screen forever — proceed with the system fallback font instead.
    if (authReady && languageReady && (fontsLoaded || fontError)) {
      SplashScreen.hideAsync();
    }
  }, [authReady, languageReady, fontsLoaded, fontError]);

  // Registers the Android notification channel (idempotent — safe to call again even though
  // getPushTokenAsync also calls this lazily) and wires notification-tap → navigation, once auth
  // bootstrap has resolved. `initNotificationTapHandling` itself no-ops the tap navigation when
  // `useAuthStore` isn't 'signed-in' (see notification-tap.ts), so gating on `authReady` here is
  // about giving `getLastNotificationResponseAsync` a resolved auth state to check against for the
  // cold-start case, not a hard requirement for the listener registration itself.
  useEffect(() => {
    if (!authReady) return undefined;
    ensureAndroidNotificationChannel();
    return initNotificationTapHandling();
  }, [authReady]);

  // Android only — iOS has no themable window/root background to set here, and
  // `expo-system-ui` no-ops harmlessly on iOS/web.
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(colors.bg);
  }, [colors.bg]);

  if (unreachable) {
    return (
      <EmptyState
        icon="triangle-alert"
        title={t('common.error')}
        description={t('errors.network')}
        action={{ label: t('common.retry'), onPress: retryBootstrap }}
      />
    );
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <QueryClientProvider client={queryClient}>
        <BottomSheetModalProvider>
          <ThemeProvider value={getNavigationTheme(scheme)}>
            <ToastProvider>
              <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
              <Stack screenOptions={{ headerShown: false }}>
                <Stack.Screen name="camera" options={{ presentation: 'fullScreenModal' }} />
                <Stack.Screen
                  name="image-viewer"
                  options={{
                    presentation: 'fullScreenModal',
                    animation: 'fade',
                    contentStyle: { backgroundColor: 'transparent' },
                  }}
                />
              </Stack>
            </ToastProvider>
          </ThemeProvider>
        </BottomSheetModalProvider>
      </QueryClientProvider>
    </GestureHandlerRootView>
  );
}

/** expo-router renders this in place of the whole navigation tree when a route throws during
 * render — without it, an uncaught error white-screens the app with no way back in. */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const { t } = useTranslation();
  // The message is English-only and may carry internals, so it is logged, never rendered.
  if (__DEV__) console.error(error);

  return (
    <EmptyState
      icon="triangle-alert"
      title={t('common.error')}
      description={t('errors.unknown')}
      action={{ label: t('common.retry'), onPress: retry }}
    />
  );
}
