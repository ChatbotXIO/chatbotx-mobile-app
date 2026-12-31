import { act, fireEvent, render as renderBare, screen } from '@testing-library/react-native';
import { Redirect, router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect as mockUseEffect, type ReactElement } from 'react';

import { requestPasswordReset, signInWithEmail } from '@/api/auth-endpoints';
import { AuthApiError } from '@/api/auth-error';
import {
  findSharedAccounts,
  isExpiredCodeError,
  requestSharedPasswordReset,
  signInToSharedAccount,
} from '@/api/shared-sign-in';
import SettingsScreen from '@/app/(app)/(tabs)/settings/index';
import ForgotPasswordScreen from '@/app/(auth)/forgot-password';
import SignInScreen from '@/app/(auth)/sign-in';
import { ToastProvider } from '@/components/ui/toast';
import { brand } from '@/config/brand';
import { useAuthStore } from '@/stores/use-auth-store';
import { useSettingsStore } from '@/stores/use-settings-store';
import { parseTenant, useTenantStore } from '@/stores/use-tenant-store';

import { ChooseAccountScreen } from './choose-account-screen';
import { useSharedSignInStore } from './use-shared-sign-in';

// The route screens are tested here because Expo Router treats every file under src/app as a route.
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), dismissTo: jest.fn() },
  Link: ({ children }: { children: unknown }) => children,
  Redirect: jest.fn(() => null),
  // Leaving a screen is tested on the real router, in shared-sign-in-navigation.test.tsx.
  useFocusEffect: (effect: () => void) => mockUseEffect(effect, [effect]),
}));
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));
jest.mock('expo-notifications', () => ({}));
jest.mock('@/api/auth-endpoints', () => ({
  signInWithEmail: jest.fn(),
  requestPasswordReset: jest.fn(),
}));
jest.mock('@/api/shared-sign-in', () => ({
  beginSharedSignIn: () => () => true,
  cancelSharedSignIn: jest.fn(),
  findSharedAccounts: jest.fn(),
  isExpiredCodeError: jest.fn(() => false),
  requestSharedPasswordReset: jest.fn(),
  signInToSharedAccount: jest.fn(),
}));
jest.mock('@/features/auth/social-buttons', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- jest.mock factory
  const { Text } = require('react-native');
  return { SocialButtons: () => <Text>social buttons</Text> };
});
jest.mock('@/components/ui/brand-logo', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- jest.mock factory
  const { Text } = require('react-native');
  return { BrandLogo: () => <Text>brand logo</Text> };
});
jest.mock('@/features/auth/use-sign-out', () => ({ useSignOut: () => jest.fn() }));
jest.mock('@/features/settings/components/delete-account-card', () => ({
  DeleteAccountCard: () => null,
}));
jest.mock('@/features/settings/components/language-sheet', () => ({ LanguageSheet: () => null }));
jest.mock('@/features/settings/hooks/use-push-toggle', () => ({ usePushToggle: () => ({}) }));
jest.mock('@/features/workspaces/components/workspace-switcher-sheet', () => ({
  WorkspaceSwitcherSheet: () => null,
}));
jest.mock('@/features/workspaces/api/use-workspaces', () => ({ useWorkspaces: () => ({}) }));

const account = (name: string, logos = {}) => ({
  ...parseTenant({ origin: `https://${name}.test`, name, ...logos })!,
  code: `code-${name}`,
});
const ACME = account('acme', {
  logoLightUrl: 'https://acme.test/light.png',
  logoDarkUrl: 'https://acme.test/dark.png',
});
const BETA = account('beta');
const MATCHES = { accounts: [ACME, BETA], codeVerifier: 'verifier' };
const USER = { id: '1', email: 'a@b.test', name: null, mustChangePassword: false };
const matches = () => useSharedSignInStore.getState().matches;
const render = (screenElement: ReactElement) =>
  renderBare(screenElement, { wrapper: ToastProvider });
const asSharedApp = () => jest.replaceProperty(brand, 'tenantMode', 'shared');

async function submitCredentials() {
  const [email, password] = screen.getAllByDisplayValue('');
  await fireEvent.changeText(email!, ' a@b.test ');
  await fireEvent.changeText(password!, 'pw');
  await act(async () => {
    await fireEvent.press(screen.getByText('auth.signIn'));
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(isExpiredCodeError).mockReturnValue(false);
  useAuthStore.setState({ status: 'signed-out', user: null });
  useSharedSignInStore.setState({ matches: null, isSubmitting: false, errorMessage: null });
  useSettingsStore.setState({ themePreference: 'light' });
});
afterEach(async () => {
  jest.restoreAllMocks();
  await useTenantStore.getState().setTenant(null);
});

describe('ChooseAccountScreen', () => {
  beforeEach(() => {
    asSharedApp();
    useSharedSignInStore.setState({ matches: MATCHES });
  });

  it('lists each whitelabel, with a logo only where there is one, and says why some may be missing', async () => {
    await render(<ChooseAccountScreen />);

    expect(screen.getByText('acme')).toBeTruthy();
    expect(screen.getByText('beta')).toBeTruthy();
    expect(screen.queryByText('BE')).toBeNull();
    expect(screen.getAllByTestId('avatar-image').map((logo) => logo.props.source.uri)).toEqual([
      'https://acme.test/dark.png',
    ]);
    expect(screen.getByText('auth.chooseAccountBody')).toBeTruthy();
  });

  it('shows the light logo on a dark theme', async () => {
    useSettingsStore.setState({ themePreference: 'dark' });
    await render(<ChooseAccountScreen />);
    expect(screen.getByTestId('avatar-image').props.source.uri).toBe('https://acme.test/light.png');
  });

  it('signs in to the pressed whitelabel', async () => {
    jest.mocked(signInToSharedAccount).mockResolvedValue(USER);
    await render(<ChooseAccountScreen />);
    await fireEvent.press(screen.getByText('beta'));

    expect(signInToSharedAccount).toHaveBeenCalledWith(BETA, 'verifier', expect.any(Function));
    expect(router.replace).toHaveBeenCalledWith('/');
    expect(router.dismissTo).not.toHaveBeenCalled();
  });

  it('returns to sign-in, which explains it, when the code expired', async () => {
    jest.mocked(signInToSharedAccount).mockRejectedValue(new AuthApiError('x', 'X', 401));
    jest.mocked(isExpiredCodeError).mockReturnValue(true);
    const view = await render(<ChooseAccountScreen />);
    await fireEvent.press(screen.getByText('acme'));

    expect(router.dismissTo).toHaveBeenCalledWith('/(auth)/sign-in');
    await view.unmount();
    await render(<SignInScreen />);
    expect(screen.getByText('errors.auth.signInAgain')).toBeTruthy();
  });

  it('forgets the codes when left', async () => {
    const view = await render(<ChooseAccountScreen />);
    await view.unmount();
    expect(matches()).toBeNull();
  });

  it('leads to sign-in when opened without a sign-in', async () => {
    useSharedSignInStore.setState({ matches: null });
    await render(<ChooseAccountScreen />);
    expect(jest.mocked(Redirect).mock.calls[0]![0]).toEqual({ href: '/(auth)/sign-in' });
    // The router throws when it is called before its first render.
    expect(router.dismissTo).not.toHaveBeenCalled();
  });

  it('tells whitelabels of the same name apart by their domain', async () => {
    const namesake = { ...account('other'), name: 'beta' };
    useSharedSignInStore.setState({ matches: { ...MATCHES, accounts: [ACME, BETA, namesake] } });
    await render(<ChooseAccountScreen />);

    expect(screen.getByText('beta.test')).toBeTruthy();
    expect(screen.getByText('other.test')).toBeTruthy();
    expect(screen.queryByText('acme.test')).toBeNull();
  });

  it('shows why the chosen whitelabel could not be entered', async () => {
    jest
      .mocked(signInToSharedAccount)
      .mockRejectedValue(new AuthApiError('x', 'TOO_MANY_REQUESTS', 429));
    await render(<ChooseAccountScreen />);
    await fireEvent.press(screen.getByText('acme'));

    expect(screen.getByText('errors.tooManyRequests')).toBeTruthy();
    expect(screen.getByText('beta')).toBeTruthy();
  });
});

describe('sign-in screen', () => {
  it('fixed brand: keeps the logo and social buttons, and never asks for a whitelabel', async () => {
    jest.mocked(signInWithEmail).mockResolvedValue(USER);
    await render(<SignInScreen />);

    expect(screen.getByText('social buttons')).toBeTruthy();
    expect(screen.getByText('brand logo')).toBeTruthy();
    expect(screen.queryByText('settings.privacyPolicy')).toBeNull();
    await submitCredentials();
    expect(signInWithEmail).toHaveBeenCalledWith('a@b.test', 'pw');
    expect(findSharedAccounts).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith('/');
  });

  it('shared brand: no logo or social buttons, and the legal links of the brand', async () => {
    asSharedApp();
    await render(<SignInScreen />);

    expect(screen.queryByText('social buttons')).toBeNull();
    expect(screen.queryByText('brand logo')).toBeNull();
    await fireEvent.press(screen.getByText('settings.privacyPolicy'));
    await fireEvent.press(screen.getByText('settings.termsOfService'));
    expect(jest.mocked(WebBrowser.openBrowserAsync).mock.calls).toEqual([
      ['https://example.test/privacy'],
      ['https://example.test/terms'],
    ]);
  });

  it('shared brand: several matches open the choose screen and drop the password', async () => {
    asSharedApp();
    jest.mocked(findSharedAccounts).mockResolvedValue(MATCHES);
    await render(<SignInScreen />);
    await submitCredentials();

    expect(findSharedAccounts).toHaveBeenCalledWith('a@b.test', 'pw');
    expect(signInWithEmail).not.toHaveBeenCalled();
    expect(router.push).toHaveBeenCalledWith('/(auth)/choose-account');
    expect(screen.queryByDisplayValue('pw')).toBeNull();
  });

  it('shared brand: wrong credentials suggest setting a password', async () => {
    asSharedApp();
    jest
      .mocked(findSharedAccounts)
      .mockRejectedValue(new AuthApiError('x', 'INVALID_EMAIL_OR_PASSWORD', 401));
    await render(<SignInScreen />);
    await submitCredentials();
    expect(screen.getByText('errors.auth.sharedInvalidCredentials')).toBeTruthy();
    expect(screen.getByDisplayValue('pw')).toBeTruthy();
  });

  it('shared brand: the keyboard submits to the platform too', async () => {
    asSharedApp();
    jest.mocked(findSharedAccounts).mockResolvedValue(MATCHES);
    await render(<SignInScreen />);
    const [email, password] = screen.getAllByDisplayValue('');
    await fireEvent.changeText(email!, 'a@b.test');
    await fireEvent(password!, 'submitEditing');
    expect(findSharedAccounts).not.toHaveBeenCalled();

    await fireEvent.changeText(password!, 'pw');
    await fireEvent(password!, 'submitEditing');
    expect(findSharedAccounts).toHaveBeenCalledWith('a@b.test', 'pw');
    expect(signInWithEmail).not.toHaveBeenCalled();
  });

  it('shared brand: tells the user when a legal link cannot be opened', async () => {
    asSharedApp();
    jest.mocked(WebBrowser.openBrowserAsync).mockRejectedValueOnce(new Error('no browser'));
    await render(<SignInScreen />);
    await fireEvent.press(screen.getByText('settings.privacyPolicy'));
    expect(screen.getByText('errors.unknown')).toBeTruthy();
  });
});

describe('forgot password screen', () => {
  async function requestReset() {
    await render(<ForgotPasswordScreen />);
    await fireEvent.changeText(screen.getByDisplayValue(''), ' a@b.test ');
    await fireEvent.press(screen.getByText('auth.sendResetLink'));
  }

  it('shared brand: asks the platform and explains that several mails may come', async () => {
    asSharedApp();
    await requestReset();
    expect(requestSharedPasswordReset).toHaveBeenCalledWith('a@b.test');
    expect(requestPasswordReset).not.toHaveBeenCalled();
    expect(screen.getByText('auth.sharedResetLinkSent')).toBeTruthy();
  });

  it('shared brand: explains a rate limit', async () => {
    asSharedApp();
    jest
      .mocked(requestSharedPasswordReset)
      .mockRejectedValueOnce(new AuthApiError('x', 'TOO_MANY_REQUESTS', 429));
    await requestReset();
    expect(screen.getByText('auth.sharedForgotPasswordSubtitle')).toBeTruthy();
    expect(screen.getByText('errors.tooManyRequests')).toBeTruthy();
  });

  it('fixed brand: unchanged', async () => {
    await render(<ForgotPasswordScreen />);
    expect(screen.getByText('auth.forgotPasswordSubtitle')).toBeTruthy();
    await screen.unmount();
    await requestReset();
    expect(requestPasswordReset).toHaveBeenCalledWith('a@b.test');
    expect(requestSharedPasswordReset).not.toHaveBeenCalled();
    expect(screen.getByText('auth.resetLinkSent')).toBeTruthy();
  });
});

describe('settings screen', () => {
  it('names the whitelabel and opens its links, or the one of the brand where it has none', async () => {
    asSharedApp();
    const tenant = { origin: 'https://acme.test', name: 'Acme', policyUrl: 'https://acme.test/p' };
    await useTenantStore.getState().setTenant(parseTenant(tenant));
    await render(<SettingsScreen />);

    expect(screen.getByText('Acme')).toBeTruthy();
    await fireEvent.press(screen.getByText('settings.privacyPolicy'));
    await fireEvent.press(screen.getByText('settings.termsOfService'));
    expect(jest.mocked(WebBrowser.openBrowserAsync).mock.calls).toEqual([
      ['https://acme.test/p'],
      ['https://example.test/terms'],
    ]);
  });

  it.each(['settings.privacyPolicy', 'settings.termsOfService'])(
    'tells the user when %s cannot be opened',
    async (link) => {
      jest.mocked(WebBrowser.openBrowserAsync).mockRejectedValueOnce(new Error('no browser'));
      await render(<SettingsScreen />);
      await fireEvent.press(screen.getByText(link));
      expect(screen.getByText('errors.unknown')).toBeTruthy();
    },
  );

  it('fixed brand: names no whitelabel', async () => {
    await render(<SettingsScreen />);
    expect(screen.queryByText('settings.signedInTo')).toBeNull();
  });
});
