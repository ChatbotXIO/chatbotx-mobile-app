import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';

import { getAuthTokens, setAuthTokens } from '@/api/auth-token';
import RootLayout from '@/app/_layout';
import { brand } from '@/config/brand';
import { useAuthStore } from '@/stores/use-auth-store';
import { parseTenant, useTenantStore } from '@/stores/use-tenant-store';

// Lives here because Expo Router treats every file under src/app as a route.
const mockRetry = jest.fn();
jest.mock('./use-auth-bootstrap', () => ({
  useAuthBootstrap: () => ({ ready: true, unreachable: true, retry: mockRetry }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
jest.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: ({ children }: { children: unknown }) => children,
}));
jest.mock('@/i18n', () => ({ initI18n: jest.fn() }));
jest.mock('@/i18n/apply-language', () => ({ applyLanguage: jest.fn() }));
jest.mock('@/i18n/reconcile-rtl', () => ({ reconcileRTLOnLaunch: jest.fn() }));
jest.mock('@/lib/notifications', () => ({ ensureAndroidNotificationChannel: jest.fn() }));
jest.mock('@/lib/notification-tap', () => ({ initNotificationTapHandling: jest.fn() }));
jest.mock('@/lib/pending-deep-link', () => ({ capturePendingDeepLink: jest.fn() }));
jest.mock('expo-font', () => ({ useFonts: () => [true, null] }));
jest.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: async () => true,
  setOptions: jest.fn(),
  hideAsync: jest.fn(),
}));
jest.mock('expo-system-ui', () => ({ setBackgroundColorAsync: jest.fn() }));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('@gorhom/bottom-sheet', () => ({
  BottomSheetModalProvider: ({ children }: { children: unknown }) => children,
}));
jest.mock('@/components/ui/toast', () => ({
  ToastProvider: ({ children }: { children: unknown }) => children,
}));
jest.mock('@/theme/navigation-theme', () => ({ getNavigationTheme: jest.fn() }));
jest.mock('expo-router', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- jest.mock factory
  const { Text } = require('react-native');
  function Stack() {
    return <Text>app routes</Text>;
  }
  Stack.Screen = function Screen() {
    return null;
  };
  return { Stack, ThemeProvider: ({ children }: { children: unknown }) => children };
});

describe('unreachable server at start', () => {
  beforeEach(() => useAuthStore.setState({ status: 'pending', user: null }));
  afterEach(async () => {
    jest.restoreAllMocks();
    await useTenantStore.getState().setTenant(null);
  });

  it('shared brand: signing out of a dead whitelabel leads to the app routes', async () => {
    jest.replaceProperty(brand, 'tenantMode', 'shared');
    await useTenantStore.getState().setTenant(parseTenant({ origin: 'https://dead.test' }));
    await setAuthTokens({ accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 600_000 });
    const fetchMock = jest.fn().mockRejectedValue(new TypeError('Network request failed'));
    global.fetch = fetchMock;
    // Confirms the dialog.
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _body, buttons) => {
      buttons?.find((button) => button.style === 'destructive')?.onPress?.();
    });

    await render(<RootLayout />);
    expect(screen.queryByText('app routes')).toBeNull();
    expect(screen.getByText('common.retry')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByText('auth.signOut'));
      await new Promise((resolve) => setImmediate(resolve));
    });

    expect(await screen.findByText('app routes')).toBeTruthy();
    expect(screen.queryByText('common.retry')).toBeNull();
    expect(fetchMock.mock.calls[0]![0]).toBe('https://dead.test/api/auth/mobile/revoke');
    expect(useAuthStore.getState().status).toBe('signed-out');
    expect(useTenantStore.getState().tenant).toBeNull();
    expect(await getAuthTokens()).toBeNull();
  });

  it('fixed brand: only offers a retry', async () => {
    await render(<RootLayout />);
    fireEvent.press(screen.getByText('common.retry'));
    expect(mockRetry).toHaveBeenCalled();
    expect(screen.queryByText('auth.signOut')).toBeNull();
  });
});
