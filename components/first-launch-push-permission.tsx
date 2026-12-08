import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useRef } from 'react';
import { Alert, Platform } from 'react-native';

import {
  getPushPlatform,
  PUSH_NOTIFICATION_STORAGE_KEYS,
  syncPushToken,
} from '@/hooks/usePushNotifications';

export function FirstLaunchPushPermission() {
  const started = useRef(false);

  useEffect(() => {
    const platform = getPushPlatform();
    if (!platform || started.current) return;
    started.current = true;

    void (async () => {
      try {
        const [prompted, enabled] = await Promise.all([
          AsyncStorage.getItem(PUSH_NOTIFICATION_STORAGE_KEYS.permissionPrompted),
          AsyncStorage.getItem(PUSH_NOTIFICATION_STORAGE_KEYS.enabled),
        ]);
        if (prompted === 'true') return;
        if (enabled === 'true') {
          await AsyncStorage.setItem(PUSH_NOTIFICATION_STORAGE_KEYS.permissionPrompted, 'true');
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
        await AsyncStorage.setItem(PUSH_NOTIFICATION_STORAGE_KEYS.permissionPrompted, 'true');
        const permission = currentPermission.granted
          ? currentPermission
          : await notifications.requestPermissionsAsync();
        if (!permission.granted) return;

        await syncPushToken(platform);
        await AsyncStorage.setItem(PUSH_NOTIFICATION_STORAGE_KEYS.enabled, 'true');
      } catch (error) {
        console.error('Could not enable first-launch push notifications:', error);
        Alert.alert(
          'Notifications could not be set up',
          'You can try enabling them later in Settings.',
        );
      }
    })();
  }, []);

  return null;
}
