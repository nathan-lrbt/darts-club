# Mobile builds (EAS)

The `preview` profile in `apps/mobile/eas.json` builds the app against **staging**: an
installable Android APK, and an iOS build for registered devices when an Apple Developer
account exists (task P.1). Its name on the phone is "1205 (staging)".

Run every command from `apps/mobile`.

## 1. Once: Expo account and project

```bash
cd apps/mobile
pnpm dlx eas-cli@latest login
pnpm dlx eas-cli@latest init
```

`init` creates the project on expo.dev and prints its **project ID**. The app config is
dynamic, so the ID is not written into the repository: it is read from `EAS_PROJECT_ID`.
Keep it in your shell before any `eas` command (for example in your shell profile):

```bash
export EAS_PROJECT_ID=<project ID>
```

## 2. Once: the `preview` environment variables

expo.dev → the project → **Environment variables** → add each to the **preview**
environment (or `eas env:create --environment preview --name <name> --value <value>
--visibility <plaintext|sensitive|secret>`):

| Name                                   | Value                                              | Visibility |
| -------------------------------------- | -------------------------------------------------- | ---------- |
| `EAS_PROJECT_ID`                       | the project ID (the build machine needs it too)    | plaintext  |
| `EXPO_PUBLIC_SUPABASE_URL`             | `https://<staging project ref>.supabase.co`        | plaintext  |
| `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | the staging publishable key (`sb_publishable_…`)   | plaintext  |
| `EXPO_PUBLIC_KNOWN_LINK_HOSTS`         | `staging.<domain>`                                 | plaintext  |
| `EXPO_PUBLIC_SENTRY_DSN`               | the dartclub-mobile DSN (task 1.13; empty for now) | plaintext  |
| `EXPO_PUBLIC_TURNSTILE_SITE_KEY`       | the staging site key (task 4.4; empty until then)  | plaintext  |
| `EXPO_PUBLIC_TURNSTILE_ORIGIN`         | `https://staging.<domain>` (task 4.4)              | plaintext  |
| `SENTRY_AUTH_TOKEN`                    | source-map upload token (task 1.13)                | secret     |

Until Sentry is set up (task 1.13), also add `SENTRY_DISABLE_AUTO_UPLOAD` = `true`
(plaintext): release builds upload their source maps to Sentry, and without
`SENTRY_AUTH_TOKEN` the build fails at its last step (`Auth token is required for this
request` in the "Run gradlew" phase). Remove it once the token is in place.

Each variable must have **preview** ticked among its environments: one created for
Development only is invisible to this profile, and the build then has no Supabase,
Turnstile or Sentry settings (it fails at the Sentry upload). Check with
`pnpm dlx eas-cli@latest env:list --environment preview --format short | sed 's/=.*//'`.

`EXPO_PUBLIC_*` values are built into the app: only public values belong there, never a
secret or service-role key. `APP_ENV=staging` comes from the profile itself.

## 3. Build and install

```bash
pnpm dlx eas-cli@latest build --profile preview --platform android
```

Preview builds contain only `arm64-v8a` code (every current Android phone), which compiles the native code once instead of four
times. Such an APK does not install on x86 emulators.

**On your own machine** (no queue; needs JDK 17 and the Android SDK): add `--local`, with
`JAVA_HOME` pointing to JDK 17 and `ANDROID_HOME` to the SDK, for example
`JAVA_HOME=/usr/lib/jvm/java-17-openjdk ANDROID_HOME=$HOME/Android/Sdk pnpm dlx eas-cli@latest build --profile preview --platform android --local`.
It uses the same EAS environment variables and writes the APK into the current folder;
install it with `adb install <file>.apk` or by copying it to the phone.

The build runs on Expo's servers and ends with a link and a QR code. Open it on the phone,
download the APK and allow installing it (Android asks once for the browser). Each build
gets a higher version code, so a new APK installs over the previous one.

**iOS** (Apple Developer account needed): register each phone once with
`pnpm dlx eas-cli@latest device:create`, then build with `--platform ios`. Only registered
phones can install it.

## 4. Check (task P.1)

1. The app installs from the EAS link and opens as "1205 (staging)".
2. Sign in with a staging account: the new-device code arrives by email (staging sends real
   emails once Brevo is set up, task 3.4) and the app opens on Home.
3. Optional: the error reports reach Sentry's dartclub-mobile project with environment
   `staging` (task 1.13).
