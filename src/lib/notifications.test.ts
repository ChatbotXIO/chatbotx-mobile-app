import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';

import { PushConfigError, toExpoPushTokenAsync } from './notifications';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));
jest.mock('expo-device', () => ({ isDevice: true }));
jest.mock('expo-notifications', () => ({
  AndroidImportance: { MAX: 5 },
  getExpoPushTokenAsync: jest.fn(),
  setNotificationHandler: jest.fn(),
}));

const config = Constants.expoConfig as { extra: Record<string, unknown> };

describe('toExpoPushTokenAsync', () => {
  afterEach(() => {
    config.extra = {};
    jest.clearAllMocks();
  });

  it('forwards devicePushToken so expo skips re-registering with APNs', async () => {
    config.extra = { eas: { projectId: 'project-1' } };
    jest.mocked(Notifications.getExpoPushTokenAsync).mockResolvedValue({
      type: 'expo',
      data: 'ExponentPushToken[1]',
    });
    const devicePushToken = { type: 'ios', data: 'apns-1' } as Notifications.DevicePushToken;

    await expect(toExpoPushTokenAsync(devicePushToken)).resolves.toBe('ExponentPushToken[1]');

    expect(Notifications.getExpoPushTokenAsync).toHaveBeenCalledWith({
      projectId: 'project-1',
      devicePushToken,
    });
  });

  it('throws a PushConfigError when the EAS projectId is missing', async () => {
    const devicePushToken = { type: 'ios', data: 'apns-1' } as Notifications.DevicePushToken;

    await expect(toExpoPushTokenAsync(devicePushToken)).rejects.toBeInstanceOf(PushConfigError);
    expect(Notifications.getExpoPushTokenAsync).not.toHaveBeenCalled();
  });
});
