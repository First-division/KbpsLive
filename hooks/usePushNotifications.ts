import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '@/lib/supabase';

export const PUSH_NOTIFICATION_STORAGE_KEYS = {
  enabled: '@kbps/push/enabled/v1',
  token: '@kbps/push/token/v1',
  permissionPrompted: '@kbps/push/permission-prompted/v1',
} as const;

export type PushPlatform = 'android' | 'ios';

export function getPushPlatform(): PushPlatform | null {
  return Platform.OS === 'android' || Platform.OS === 'ios' ? Platform.OS : null;
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function savePushToken(token: string, platform: PushPlatform, enabled: boolean) {
  if (!supabase) throw new Error('Push notifications require the app Supabase configuration.');
  const { error: saveError } = await supabase.functions.invoke('register-push-token', {
    body: { token, platform, enabled },
  });
  if (saveError) throw saveError;
  await AsyncStorage.setItem(PUSH_NOTIFICATION_STORAGE_KEYS.token, token);
}

export async function syncPushToken(platform: PushPlatform): Promise<string> {
  const messagingModule = require('@react-native-firebase/messaging') as typeof import('@react-native-firebase/messaging');
  const token = await messagingModule.getToken(messagingModule.getMessaging());
  if (!token) throw new Error('Firebase did not return a device token.');
  await savePushToken(token, platform, true);
  return token;
}

export function usePushNotifications() {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refreshSubscription = useRef<(() => void) | null>(null);
  const platform = getPushPlatform();

  const saveToken = useCallback(async (token: string, isEnabled: boolean) => {
    if (!platform) throw new Error('Push notifications are available in the iOS and Android apps.');
    await savePushToken(token, platform, isEnabled);
  }, [platform]);

  const syncToken = useCallback(async () => {
    if (!platform) throw new Error('Push notifications are available in the iOS and Android apps.');
    await syncPushToken(platform);
  }, [platform]);

  const subscribeToTokenRefresh = useCallback(async () => {
    refreshSubscription.current?.();
    const messagingModule = require('@react-native-firebase/messaging') as typeof import('@react-native-firebase/messaging');
    refreshSubscription.current = messagingModule.onTokenRefresh(messagingModule.getMessaging(), (token) => {
      void saveToken(token, true).catch((refreshError) => {
        setError(`Could not update this device's notification registration: ${getErrorMessage(refreshError)}`);
      });
    });
  }, [saveToken]);

  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(PUSH_NOTIFICATION_STORAGE_KEYS.enabled).then(async (savedPreference) => {
      if (savedPreference !== 'true' || !active) return;
      setEnabled(true);
      try {
        await syncToken();
        if (active) await subscribeToTokenRefresh();
      } catch (syncError) {
        if (active) setError(`Could not sync this device's notification registration: ${getErrorMessage(syncError)}`);
      }
    }).catch((storageError) => {
      if (active) setError(`Could not read the notification preference: ${getErrorMessage(storageError)}`);
    });
    return () => {
      active = false;
      refreshSubscription.current?.();
      refreshSubscription.current = null;
    };
  }, [subscribeToTokenRefresh, syncToken]);

  const toggle = useCallback(async () => {
    if (!platform) {
      setError('Push notifications are available in the iOS and Android apps.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (enabled) {
        const token = await AsyncStorage.getItem(PUSH_NOTIFICATION_STORAGE_KEYS.token);
        if (!token) throw new Error('This device has no saved notification registration to turn off.');
        await saveToken(token, false);
        await AsyncStorage.removeItem(PUSH_NOTIFICATION_STORAGE_KEYS.token);
        await AsyncStorage.removeItem(PUSH_NOTIFICATION_STORAGE_KEYS.enabled);
        refreshSubscription.current?.();
        refreshSubscription.current = null;
        setEnabled(false);
        return;
      }

      const notifications = require('expo-notifications') as typeof import('expo-notifications');
      if (Platform.OS === 'android') {
        await notifications.setNotificationChannelAsync('updates', {
          name: 'KBPS updates',
          importance: notifications.AndroidImportance.DEFAULT,
        });
      }

      const currentPermission = await notifications.getPermissionsAsync();
      const permission = currentPermission.granted
        ? currentPermission
        : await notifications.requestPermissionsAsync();
      if (!permission.granted) {
        throw new Error('Notification permission was not granted. Change it in your device settings to opt in.');
      }

      await AsyncStorage.setItem(PUSH_NOTIFICATION_STORAGE_KEYS.permissionPrompted, 'true');
      await syncToken();
      await AsyncStorage.setItem(PUSH_NOTIFICATION_STORAGE_KEYS.enabled, 'true');
      await subscribeToTokenRefresh();
      setEnabled(true);
    } catch (toggleError) {
      setError(getErrorMessage(toggleError));
    } finally {
      setBusy(false);
    }
  }, [enabled, platform, saveToken, subscribeToTokenRefresh, syncToken]);

  return { enabled, busy, error, available: platform !== null, toggle };
}
