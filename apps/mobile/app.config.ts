import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Expo app config. Environment-specific values come from env variables (set per EAS
 * profile), never hard-coded: the owner's temporary domain must not be committed.
 *
 * APP_IDENTIFIER (iOS bundle ID / Android package) becomes permanent once the app is
 * published to the stores: confirm it with the club before the first store build.
 */
const APP_IDENTIFIER = process.env.APP_IDENTIFIER ?? 'ch.dartclub1205.app';
const APP_ENV = process.env.APP_ENV ?? 'development';
/** Expo project of the EAS builds (docs/ops/mobile-builds.md); kept out of the repository. */
const EAS_PROJECT_ID = process.env.EAS_PROJECT_ID;
const CAMERA_PERMISSION = 'The camera scans the club check-in code, lane codes and player codes.';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: APP_ENV === 'production' ? '1205 DART CLUB' : `1205 (${APP_ENV})`,
  slug: 'dartclub-1205',
  scheme: 'dartclub1205',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'dark',
  ios: {
    supportsTablet: false,
    bundleIdentifier: APP_IDENTIFIER,
  },
  android: {
    package: APP_IDENTIFIER,
    adaptiveIcon: {
      backgroundColor: '#0F3D2E',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
  },
  web: { favicon: './assets/favicon.png' },
  plugins: [
    'expo-router',
    'expo-status-bar',
    [
      'expo-camera',
      {
        cameraPermission: CAMERA_PERMISSION,
        microphonePermission: false,
        recordAudioAndroid: false,
      },
    ],
    // Profile picture from the photo library. The camera text repeats expo-camera's
    // (false here would block the camera permission that QR scanning needs).
    [
      'expo-image-picker',
      {
        photosPermission: 'Your photos are used only to choose your profile picture.',
        cameraPermission: CAMERA_PERMISSION,
        microphonePermission: false,
      },
    ],
    // Uploads source maps during EAS builds when SENTRY_AUTH_TOKEN is set (EAS secret).
    [
      '@sentry/react-native/expo',
      { url: 'https://de.sentry.io/', organization: 'darts-club', project: 'dartclub-mobile' },
    ],
  ],
  experiments: { typedRoutes: true },
  extra: { appEnv: APP_ENV, ...(EAS_PROJECT_ID ? { eas: { projectId: EAS_PROJECT_ID } } : {}) },
});
