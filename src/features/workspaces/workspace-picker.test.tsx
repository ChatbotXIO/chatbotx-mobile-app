import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';

import { apiClient } from '@/api/client';
import { clearAuthToken, getAuthTokens, setAuthTokens } from '@/api/auth-token';
import WorkspacePickerScreen from '@/app/(app)/workspace-picker';
import { queryClient } from '@/lib/query-client';
import { useAuthStore } from '@/stores/use-auth-store';

// Lives here because Expo Router treats every file under src/app as a route.
jest.mock('@/api/client', () => ({ apiClient: { GET: jest.fn(), POST: jest.fn() } }));
jest.mock('@/api/auth-device', () => ({ getMobileDeviceId: async () => 'device-1' }));
jest.mock('expo-router', () => ({ useRouter: () => ({ replace: jest.fn() }) }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));

const USER = { id: '1', email: 'a@b.test', name: null, mustChangePassword: false };
const getMock = apiClient.GET as jest.Mock;
const postMock = apiClient.POST as jest.Mock;
const NOT_FOUND = { error: { code: 'NOT_FOUND', status: 404 } };
const EMPTY = { data: { workspaces: [] } };

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

// Sign-out clears the cache while the screen is mounted, so its queries would start their
// garbage-collection timers on unmount and keep the Jest worker alive.
const { queries, ...defaults } = queryClient.getDefaultOptions();
queryClient.setDefaultOptions({
  ...defaults,
  queries: { ...queries, gcTime: Infinity },
  mutations: { gcTime: Infinity },
});

function answerDialog(style: 'destructive' | 'cancel') {
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _body, buttons) => {
    buttons?.find((button) => button.style === style)?.onPress?.();
  });
}

async function open() {
  await render(
    <QueryClientProvider client={queryClient}>
      <WorkspacePickerScreen />
    </QueryClientProvider>,
  );
  await settle();
}

beforeEach(async () => {
  getMock.mockReset();
  postMock.mockReset().mockResolvedValue({ data: { workspace: null } });
  global.fetch = jest.fn(async () => new Response('{}')) as unknown as typeof fetch;
  await setAuthTokens({ accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 600_000 });
  useAuthStore.setState({ status: 'signed-in', user: USER });
  answerDialog('destructive');
});
afterEach(async () => {
  jest.restoreAllMocks();
  queryClient.clear();
  await clearAuthToken();
});

it.each([
  ['an empty list', 'workspaces.empty', () => getMock.mockResolvedValue(EMPTY)],
  ['a failed list', 'common.retry', () => getMock.mockResolvedValue(NOT_FOUND)],
  [
    'an empty list whose first workspace could not be created',
    'common.retry',
    () => {
      getMock.mockResolvedValue(EMPTY);
      postMock.mockResolvedValue(NOT_FOUND);
    },
  ],
  [
    'a filled list',
    'Support',
    () =>
      getMock.mockResolvedValue({
        data: { workspaces: [{ id: '11', name: 'Support', logo: null, brandColor: '#123456' }] },
      }),
  ],
])('signs out from %s', async (_name, visibleText, answer) => {
  answer();
  await open();
  expect(screen.getByText(visibleText)).toBeTruthy();

  await fireEvent.press(screen.getByText('auth.signOut'));
  await settle();

  expect(useAuthStore.getState().status).toBe('signed-out');
  expect(await getAuthTokens()).toBeNull();
});

it('asks before signing out, and cancelling keeps the session', async () => {
  answerDialog('cancel');
  getMock.mockResolvedValue(EMPTY);
  await open();

  await fireEvent.press(screen.getByText('auth.signOut'));
  await settle();

  expect(Alert.alert).toHaveBeenCalledTimes(1);
  expect(Alert.alert).toHaveBeenCalledWith(
    'auth.signOutConfirmTitle',
    'auth.signOutConfirmBody',
    expect.anything(),
  );
  expect(useAuthStore.getState().status).toBe('signed-in');
  expect((await getAuthTokens())?.accessToken).toBe('a');
});

it('offers sign-out while the list is still loading', async () => {
  getMock.mockReturnValue(new Promise(() => {}));
  await open();
  await fireEvent.press(screen.getByText('auth.signOut'));
  await settle();
  expect(useAuthStore.getState().status).toBe('signed-out');
});
