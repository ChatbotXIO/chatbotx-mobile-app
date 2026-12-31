import { act, fireEvent } from '@testing-library/react-native';
import { router, Stack } from 'expo-router';
import { renderRouter, screen, type RenderRouterResult } from 'expo-router/testing-library';
import { Text } from 'react-native';

import { clearAuthToken, getAuthTokens } from '@/api/auth-token';
import AppLayout from '@/app/(app)/_layout';
import AuthLayout from '@/app/(auth)/_layout';
import ChooseAccountRoute from '@/app/(auth)/choose-account';
import ForgotPasswordScreen from '@/app/(auth)/forgot-password';
import SignInScreen from '@/app/(auth)/sign-in';
import { ToastProvider } from '@/components/ui/toast';
import { brand } from '@/config/brand';
import { useAuthStore } from '@/stores/use-auth-store';
import { useTenantStore } from '@/stores/use-tenant-store';

import { useSharedSignInStore } from './use-shared-sign-in';

// Runs on the real router: what counts as leaving a screen depends on its focus and mount events.
// Its bundled mocks would replace the Reanimated and Worklets ones of jest.config.js.
jest.mock('expo-router/build/testing-library/mocks', () => ({}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));
jest.mock('@/features/auth/social-buttons', () => ({ SocialButtons: () => null }));
jest.mock('@/api/auth-device', () => ({ getMobileDeviceId: async () => 'device-1' }));

const account = (name: string) => ({ origin: `https://${name}.test`, name, code: `code-${name}` });
const USER = { id: '1', email: 'a@b.test', name: null, mustChangePassword: false };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const oneMatch = () => json({ accounts: [account('acme')] });
const twoMatches = () => json({ accounts: [account('acme'), account('beta')] });
const tokens = () => json({ accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 600_000 });

const fetchMock = jest.fn<Promise<Response>, [string, RequestInit]>();
const paths = () => fetchMock.mock.calls.map(([url]) => url.replace('/api/auth/mobile', ''));
let view: RenderRouterResult;
const pathname = () => view.getPathname();
const status = () => useAuthStore.getState().status;

const ROUTES = {
  _layout: () => (
    <ToastProvider>
      <Stack screenOptions={{ headerShown: false }} />
    </ToastProvider>
  ),
  index: () => <Text>signed in</Text>,
  '(app)/_layout': AppLayout,
  '(app)/conversations/[conversationId]/index': () => <Text>conversation</Text>,
  '(auth)/_layout': AuthLayout,
  '(auth)/sign-in': SignInScreen,
  '(auth)/choose-account': ChooseAccountRoute,
  '(auth)/forgot-password': ForgotPasswordScreen,
};

const wait = () => new Promise((resolve) => setTimeout(resolve, 30));
const settle = () => act(wait);

async function open(initialUrl: string) {
  view = await renderRouter(ROUTES, { initialUrl });
  // `renderRouter` switches to fake timers.
  jest.useRealTimers();
  await settle();
}
async function press(label: string) {
  await fireEvent.press(screen.getByText(label));
  await settle();
}
/** The next request is answered when the test says so. */
function holdAnswer() {
  let resolveAnswer: (response: Response) => void = () => {};
  fetchMock.mockReturnValueOnce(new Promise((resolve) => (resolveAnswer = resolve)));
  return (response: Response) => resolveAnswer(response);
}
async function typeCredentials() {
  const [email, password] = screen.getAllByDisplayValue('');
  await fireEvent.changeText(email!, 'a@b.test');
  await fireEvent.changeText(password!, 'pw');
}
async function openChooser() {
  await open('/sign-in');
  fetchMock.mockResolvedValueOnce(twoMatches());
  await typeCredentials();
  await press('auth.signIn');
  expect(pathname()).toBe('/choose-account');
}
async function expectNoSession() {
  expect(status()).toBe('signed-out');
  expect(await getAuthTokens()).toBeNull();
  expect(useTenantStore.getState().tenant).toBeNull();
}

beforeEach(async () => {
  await clearAuthToken();
  await useTenantStore.getState().setTenant(null);
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  jest.replaceProperty(brand, 'tenantMode', 'shared');
  useAuthStore.setState({ status: 'signed-out', user: null });
  useSharedSignInStore.setState({ matches: null, isSubmitting: false, errorMessage: null });
});
afterEach(() => {
  jest.useRealTimers();
});

it('the choose screen on top of sign-in does not cancel: choosing signs in', async () => {
  await openChooser();
  fetchMock.mockResolvedValueOnce(tokens()).mockResolvedValueOnce(json(USER));
  await press('beta');

  expect(status()).toBe('signed-in');
  expect(pathname()).toBe('/');
  expect((await getAuthTokens())?.accessToken).toBe('a');
  expect(paths()).not.toContain('https://beta.test/revoke');
  expect(useSharedSignInStore.getState().matches).toBeNull();
});

it('back while the code is exchanged: does not sign in and ends the late session', async () => {
  await openChooser();
  const answer = holdAnswer();
  await press('acme');
  await press('auth.backToSignIn');
  expect(pathname()).toBe('/sign-in');

  fetchMock.mockResolvedValueOnce(json({}));
  answer(tokens());
  await settle();

  expect(paths().slice(1)).toEqual(['https://acme.test/token', 'https://acme.test/revoke']);
  expect(pathname()).toBe('/sign-in');
  await expectNoSession();
});

it('hardware back while the profile loads: ends the session at once', async () => {
  await openChooser();
  fetchMock.mockResolvedValueOnce(tokens());
  const answer = holdAnswer();
  await press('acme');
  fetchMock.mockResolvedValueOnce(json({}));
  await act(() => router.back());
  await settle();

  expect(paths().at(-1)).toBe('https://acme.test/revoke');
  await expectNoSession();
  answer(json(USER));
  await settle();
  await expectNoSession();
  expect(pathname()).toBe('/sign-in');
});

it('a new sign-in is not locked by the unanswered one that was left', async () => {
  await openChooser();
  const answer = holdAnswer();
  await press('acme');
  await press('auth.backToSignIn');

  fetchMock
    .mockResolvedValueOnce(json({ accounts: [account('beta')] }))
    .mockResolvedValueOnce(tokens())
    .mockResolvedValueOnce(json(USER));
  await fireEvent.changeText(screen.getByDisplayValue(''), 'pw');
  await press('auth.signIn');
  expect(status()).toBe('signed-in');

  answer(json({ code: 'INVALID_EXCHANGE_CODE' }, 401));
  await settle();
  expect(status()).toBe('signed-in');
  expect(useTenantStore.getState().tenant?.name).toBe('beta');
});

it.each([
  ['several matches', twoMatches],
  ['one match', oneMatch],
])('forgot password opened before the answer (%s): stays there', async (_name, matches) => {
  await open('/sign-in');
  const answer = holdAnswer();
  await typeCredentials();
  // Not awaited: it ends with the sign-in, which is still waiting for its answer.
  const submitted = fireEvent.press(screen.getByText('auth.signIn'));
  await wait();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  router.push('/(auth)/forgot-password');
  await wait();
  expect(pathname()).toBe('/forgot-password');
  answer(matches());
  await submitted;
  await settle();

  expect(pathname()).toBe('/forgot-password');
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(useSharedSignInStore.getState()).toMatchObject({ matches: null, isSubmitting: false });
  await expectNoSession();
});

describe('a link opens a second sign-in screen on top of the choose screen', () => {
  async function openSecondSignIn() {
    await openChooser();
    await act(() => router.push('/conversations/1'));
    await settle();
    expect(pathname()).toBe('/sign-in');
  }

  it('drops the codes and stays on that screen', async () => {
    await openSecondSignIn();
    expect(useSharedSignInStore.getState().matches).toBeNull();
    expect(screen.queryByText('auth.chooseAccount')).toBeNull();
  });

  it('cancels a choice that is still running', async () => {
    await openChooser();
    const answer = holdAnswer();
    await press('acme');
    await act(() => router.push('/conversations/1'));
    await settle();
    fetchMock.mockResolvedValueOnce(json({}));
    answer(tokens());
    await settle();

    expect(paths().at(-1)).toBe('https://acme.test/revoke');
    expect(pathname()).toBe('/sign-in');
    await expectNoSession();
  });

  it.each([
    ['several matches', twoMatches],
    ['one match', oneMatch],
  ])('leaving that one before the answer (%s) cancels it too', async (_name, matches) => {
    await openSecondSignIn();
    const answer = holdAnswer();
    await typeCredentials();
    const submitted = fireEvent.press(screen.getByText('auth.signIn'));
    await wait();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    router.push('/(auth)/forgot-password');
    await wait();
    answer(matches());
    await submitted;
    await settle();

    expect(pathname()).toBe('/forgot-password');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await expectNoSession();
  });

  it('going back to the emptied choose screen leads on to sign-in', async () => {
    await openSecondSignIn();
    await act(() => router.back());
    await settle();
    expect(pathname()).toBe('/sign-in');
    expect(router.canGoBack()).toBe(false);
  });
});

it('a rate limit of the choose screen does not follow the user back', async () => {
  await openChooser();
  fetchMock.mockResolvedValueOnce(json({}, 429));
  await press('acme');
  expect(screen.getByText('errors.tooManyRequests')).toBeTruthy();
  await press('auth.backToSignIn');

  expect(pathname()).toBe('/sign-in');
  expect(screen.queryByText('errors.tooManyRequests')).toBeNull();
});

it('an expired code leads back to sign-in, which explains it', async () => {
  await openChooser();
  fetchMock.mockResolvedValueOnce(json({ code: 'INVALID_EXCHANGE_CODE' }, 401));
  await press('acme');

  expect(pathname()).toBe('/sign-in');
  expect(screen.getByText('errors.auth.signInAgain')).toBeTruthy();
});

it('a cold-start link to the choose screen leads to sign-in', async () => {
  await open('/choose-account');
  expect(pathname()).toBe('/sign-in');
});
