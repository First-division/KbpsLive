import { DarkTheme, DefaultTheme, ThemeProvider } from '@react-navigation/native';
import { Stack, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { enableFreeze, enableScreens } from 'react-native-screens';
import 'react-native-reanimated';

import { ErrorBoundary } from '@/components/error-boundary';
import { FirstLaunchPushPermission } from '@/components/first-launch-push-permission';
import { ThemeModeProvider, useThemeMode } from '@/components/theme-mode';
import { supportsIOSNativeTabCompaction } from '@/constants/platform';

// Keep legacy startup mitigation on older iOS while enabling native screens
// where native tab minimization relies on platform screen primitives.
if (Platform.OS === 'ios') {
  const supportsNativeTabCompaction = supportsIOSNativeTabCompaction(Platform.Version);
  enableScreens(supportsNativeTabCompaction);
  enableFreeze(supportsNativeTabCompaction);
}

export const unstable_settings = {
  anchor: '(tabs)',
  initialRouteName: '(tabs)',
};

function RootLayoutNav() {
  const { colorScheme } = useThemeMode();
  const router = useRouter();

  useEffect(() => {
    if (Platform.OS === 'web') return;

    const openExplore = (data: Record<string, unknown> | undefined) => {
      if (data?.type === 'schedule' || data?.type === 'news') router.push('/(tabs)/explore');
    };
    let active = true;
    let unsubscribeMessage = () => {};
    let unsubscribeOpened = () => {};
    let responseSubscription: { remove: () => void } | null = null;
    void Promise.all([
      import('@react-native-firebase/messaging'),
      import('expo-notifications'),
    ]).then(([messagingModule, notifications]) => {
      if (!active) return;
      notifications.setNotificationHandler({
        handleNotification: async () => ({
          shouldShowAlert: true,
          shouldShowBanner: true,
          shouldShowList: true,
          shouldPlaySound: true,
          shouldSetBadge: false,
        }),
      });
      responseSubscription = notifications.addNotificationResponseReceivedListener((response) => {
        openExplore(response.notification.request.content.data);
      });
      const messaging = messagingModule.getMessaging();
      unsubscribeMessage = messagingModule.onMessage(messaging, async (message) => {
        await notifications.scheduleNotificationAsync({
          content: {
            title: message.notification?.title ?? 'KBPS Live update',
            body: message.notification?.body ?? 'The show schedule has changed.',
            data: message.data ?? {},
          },
          trigger: null,
        });
      });
      unsubscribeOpened = messagingModule.onNotificationOpenedApp(messaging, (message) => {
        openExplore(message.data);
      });
      void messagingModule.getInitialNotification(messaging).then((message) => {
        if (message) openExplore(message.data);
      }).catch((error: unknown) => {
        console.error('Could not read the notification that opened the app:', error);
      });
    }).catch((error: unknown) => {
      console.error('Could not initialize Firebase notification handlers:', error);
    });

    return () => {
      active = false;
      unsubscribeMessage();
      unsubscribeOpened();
      responseSubscription?.remove();
    };
  }, [router]);

  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <FirstLaunchPushPermission />
      <Stack>
        <Stack.Screen name="(tabs)" options={{ headerShown: false, animation: 'none' }} />
        <Stack.Screen name="app-guide" options={{ presentation: 'modal', headerShown: false }} />
        <Stack.Screen name="welcome-modal" options={{ presentation: 'modal', headerShown: false, gestureEnabled: false }} />
        <Stack.Screen name="whats-new-modal" options={{ presentation: 'modal', headerShown: false, gestureEnabled: false }} />
      </Stack>
      <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} />
    </ThemeProvider>
  );
}

export default function RootLayout() {
  return (
    <ErrorBoundary>
      <ThemeModeProvider>
        <RootLayoutNav />
      </ThemeModeProvider>
    </ErrorBoundary>
  );
}
