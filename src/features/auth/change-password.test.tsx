import { act, fireEvent } from '@testing-library/react-native';
import { Stack } from 'expo-router';
import { renderRouter, screen, type RenderRouterResult } from 'expo-router/testing-library';
import { Alert, Text } from 'react-native';

import { clearAuthToken, getAuthTokens, setAuthTokens } from '@/api/auth-token';
import AuthLayout from '@/app/(auth)/_layout';
import ChangePasswordScreen from '@/app/(auth)/change-password';
import { useAuthStore } from '@/stores/use-auth-store';

// Lives here because Expo Router treats every file under src/app as a route.
// The router's bundled mocks would replace the Reanimated and Worklets ones of jest.config.js.
jest.mock('expo-router/build/testing-library/mocks', () => ({}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
jest.mock('@/api/auth-device', () => ({ getMobileDeviceId: async () => 'device-1' }));

const USER = { id: '1', email: 'a@b.test', name: null, mustChangePassword: true };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const pair = (accessToken: string) => ({
  accessToken,
  refreshToken: 'r',
  expiresAt: Date.now() + 600_000,
});

const ROUTES = {
  _layout: () => <Stack screenOptions={{ headerShown: false }} />,
  index: () => <Text>signed in</Text>,
  '(auth)/_layout': AuthLayout,
  '(auth)/sign-in': () => <Text>sign-in screen</Text>,
  '(auth)/change-password': ChangePasswordScreen,
};

const fetchMock = jest.fn<Promise<Response>, [string, RequestInit]>();
let view: RenderRouterResult;

const wait = () => new Promise((resolve) => setTimeout(resolve, 30));
const settle = () => act(wait);

async function open() {
  view = await renderRouter(ROUTES, { initialUrl: '/change-password' });
  // `renderRouter` switches to fake timers.
  jest.useRealTimers();
  await settle();
}

function answerDialog(style: 'destructive' | 'cancel') {
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _body, buttons) => {
    buttons?.find((button) => button.style === style)?.onPress?.();
  });
}

async function signOut() {
  await fireEvent.press(screen.getByText('auth.signOut'));
  await settle();
}

/** What a 401 does to the session, without the button. */
async function forceSignOut() {
  await clearAuthToken();
  await act(() => useAuthStore.getState().setSignedOut());
  await settle();
}

/** Submits a new password and returns without waiting for the held answer. */
async function submitNewPassword() {
  const [current, next] = screen.getAllByDisplayValue('');
  await fireEvent.changeText(current!, 'old-password');
  await fireEvent.changeText(next!, 'new-password');
  let resolveAnswer: (response: Response) => void = () => {};
  fetchMock.mockReturnValueOnce(new Promise((resolve) => (resolveAnswer = resolve)));
  const submitted = fireEvent.press(screen.getByRole('button', { name: 'auth.changePassword' }));
  await wait();
  expect(fetchMock.mock.lastCall![0]).toBe('https://test.invalid/api/v1/me/password');
  return { submitted, answer: (response: Response) => resolveAnswer(response) };
}

beforeEach(async () => {
  fetchMock.mockReset().mockImplementation(async () => json({}));
  global.fetch = fetchMock as unknown as typeof fetch;
  await setAuthTokens(pair('a'));
  useAuthStore.setState({ status: 'signed-in', user: USER });
});
afterEach(async () => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  await clearAuthToken();
});

it('signing out leads to sign-in and leaves no session', async () => {
  answerDialog('destructive');
  await open();
  await signOut();

  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
    'https://test.invalid/api/auth/mobile/revoke',
  ]);
  expect(view.getPathname()).toBe('/sign-in');
  expect(screen.getByText('sign-in screen')).toBeTruthy();
  expect(useAuthStore.getState().status).toBe('signed-out');
  expect(await getAuthTokens()).toBeNull();
});

it('cancelling the dialog stays on the screen', async () => {
  answerDialog('cancel');
  await open();
  await signOut();

  expect(view.getPathname()).toBe('/change-password');
  expect(useAuthStore.getState().status).toBe('signed-in');
});

it('cannot sign out or submit again while the password change is pending', async () => {
  answerDialog('destructive');
  await open();
  const { submitted, answer } = await submitNewPassword();

  expect(screen.getByRole('button', { name: 'auth.signOut' })).toBeDisabled();
  await signOut();
  await fireEvent(screen.getByDisplayValue('new-password'), 'submitEditing');
  await settle();
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledTimes(1);

  answer(json({}, 500));
  await submitted;
  await settle();
  expect(screen.getByRole('button', { name: 'auth.signOut' })).toBeEnabled();
});

it('a password change answered after signing out does not bring the session back', async () => {
  await open();
  const { submitted, answer } = await submitNewPassword();
  await forceSignOut();
  expect(view.getPathname()).toBe('/sign-in');

  answer(json(pair('late')));
  await submitted;
  await settle();

  expect(await getAuthTokens()).toBeNull();
  expect(view.getPathname()).toBe('/sign-in');
});

describe('a password change answered after another user signed in', () => {
  async function signInAnotherUser() {
    expect(view.getPathname()).toBe('/sign-in');
    await setAuthTokens(pair('b'));
    await act(() => useAuthStore.getState().setSignedIn({ ...USER, id: '2' }));
    await settle();
    expect(screen.queryByText('auth.currentPassword')).toBeNull();
  }

  /** The answer stores the first user's tokens, so the second session must not go on with them. */
  async function expectSessionEnded() {
    expect(useAuthStore.getState().status).toBe('signed-out');
    expect(await getAuthTokens()).toBeNull();
    expect(view.getPathname()).toBe('/sign-in');
  }

  it('ends that session after a forced sign-out', async () => {
    await open();
    const { submitted, answer } = await submitNewPassword();
    await forceSignOut();
    await signInAnotherUser();

    // An unanswered request must not keep the session going.
    fetchMock.mockReturnValue(new Promise(() => {}));
    answer(json(pair('late')));
    await submitted;
    await settle();

    await expectSessionEnded();
  });

  it('ends that session when the password was submitted during a sign-out', async () => {
    answerDialog('destructive');
    await open();
    let answerRevoke: (response: Response) => void = () => {};
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (answerRevoke = resolve)));
    await signOut();
    expect(fetchMock.mock.lastCall![0]).toBe('https://test.invalid/api/auth/mobile/revoke');
    const { submitted, answer } = await submitNewPassword();
    answerRevoke(json({}));
    await settle();
    await signInAnotherUser();

    answer(json(pair('late')));
    await submitted;
    await settle();

    await expectSessionEnded();
  });
});

it('a changed password opens the app with the new tokens', async () => {
  await open();
  const { submitted, answer } = await submitNewPassword();
  answer(json(pair('new')));
  await submitted;
  await settle();

  expect(view.getPathname()).toBe('/');
  expect((await getAuthTokens())?.accessToken).toBe('new');
});
