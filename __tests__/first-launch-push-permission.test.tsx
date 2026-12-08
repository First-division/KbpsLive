import React from 'react';
import { cleanup, render, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { FirstLaunchPushPermission } from '@/components/first-launch-push-permission';
import { PUSH_NOTIFICATION_STORAGE_KEYS } from '@/hooks/usePushNotifications';

const mockStorage = new Map<string, string>();
const mockGetItem = jest.fn();
const mockSetItem = jest.fn();
const mockGetPermissionsAsync = jest.fn();
const mockRequestPermissionsAsync = jest.fn();
const mockSetNotificationChannelAsync = jest.fn();
const mockGetToken = jest.fn();
const mockInvoke = jest.fn();

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: (...args: unknown[]) => mockGetItem(...args),
  setItem: (...args: unknown[]) => mockSetItem(...args),
}));

jest.mock('expo-notifications', () => ({
  AndroidImportance: { DEFAULT: 3 },
  getPermissionsAsync: (...args: unknown[]) => mockGetPermissionsAsync(...args),
  requestPermissionsAsync: (...args: unknown[]) => mockRequestPermissionsAsync(...args),
  setNotificationChannelAsync: (...args: unknown[]) => mockSetNotificationChannelAsync(...args),
}));

jest.mock('@react-native-firebase/messaging', () => ({
  getMessaging: () => ({}),
  getToken: (...args: unknown[]) => mockGetToken(...args),
}));

jest.mock('@/lib/supabase', () => ({
  supabase: { functions: { invoke: (...args: unknown[]) => mockInvoke(...args) } },
}));

const originalPlatformDescriptor = Object.getOwnPropertyDescriptor(Platform, 'OS');

function setPlatform(platform: string) {
  Object.defineProperty(Platform, 'OS', { configurable: true, value: platform });
}

describe('FirstLaunchPushPermission', () => {
  afterEach(cleanup);

  beforeEach(() => {
    jest.clearAllMocks();
    mockStorage.clear();
    mockGetItem.mockImplementation(async (key: string) => mockStorage.get(key) ?? null);
    mockSetItem.mockImplementation(async (key: string, value: string) => {
      mockStorage.set(key, value);
    });
    mockGetPermissionsAsync.mockResolvedValue({ granted: false });
    mockRequestPermissionsAsync.mockResolvedValue({ granted: true });
    mockSetNotificationChannelAsync.mockResolvedValue(undefined);
    mockGetToken.mockResolvedValue('test-device-token');
    mockInvoke.mockResolvedValue({ error: null });
  });

  afterAll(() => {
    if (originalPlatformDescriptor) {
      Object.defineProperty(Platform, 'OS', originalPlatformDescriptor);
    } else {
      Reflect.deleteProperty(Platform, 'OS');
    }
  });

  it('requests Android permission once, sets the channel, and registers the granted device', async () => {
    setPlatform('android');
    render(<FirstLaunchPushPermission />);

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith('register-push-token', {
        body: { token: 'test-device-token', platform: 'android', enabled: true },
      });
    });
    expect(mockSetNotificationChannelAsync).toHaveBeenCalledWith('updates', {
      name: 'KBPS updates',
      importance: 3,
    });
    expect(mockRequestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(mockStorage.get(PUSH_NOTIFICATION_STORAGE_KEYS.enabled)).toBe('true');
    expect(mockStorage.get(PUSH_NOTIFICATION_STORAGE_KEYS.permissionPrompted)).toBe('true');
  });

  it('remembers an iOS denial without registering the device', async () => {
    setPlatform('ios');
    mockRequestPermissionsAsync.mockResolvedValue({ granted: false });
    render(<FirstLaunchPushPermission />);

    await waitFor(() => {
      expect(mockStorage.get(PUSH_NOTIFICATION_STORAGE_KEYS.permissionPrompted)).toBe('true');
    });
    expect(mockRequestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it('skips the request when this installation already asked', async () => {
    setPlatform('ios');
    mockStorage.set(PUSH_NOTIFICATION_STORAGE_KEYS.permissionPrompted, 'true');
    render(<FirstLaunchPushPermission />);
    await waitFor(() => expect(mockGetItem).toHaveBeenCalledTimes(2));
    expect(mockRequestPermissionsAsync).not.toHaveBeenCalled();
    expect(mockInvoke).not.toHaveBeenCalled();
  });
});
