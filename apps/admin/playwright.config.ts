import { execFileSync, execSync } from 'node:child_process';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests of the back-office against the local Supabase stack
 * (`pnpm exec supabase start`). The local stack's URL and keys are read from
 * `supabase status`; they are local development values, never real secrets.
 */
function localSupabase(): Record<string, string> {
  if (process.env.API_URL && process.env.PUBLISHABLE_KEY && process.env.SECRET_KEY) {
    return {
      API_URL: process.env.API_URL,
      PUBLISHABLE_KEY: process.env.PUBLISHABLE_KEY,
      SECRET_KEY: process.env.SECRET_KEY,
    };
  }
  const out = execSync('pnpm exec supabase status -o env', {
    cwd: path.join(__dirname, '../..'),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const env: Record<string, string> = {};
  for (const line of out.split('\n')) {
    const match = /^(API_URL|PUBLISHABLE_KEY|SECRET_KEY)="?([^"]*)"?$/.exec(line.trim());
    if (match) env[match[1]!] = match[2]!;
  }
  return env;
}

/** The staff-device HMAC key, generated in the local database's Vault by its migration. */
function localDeviceKey(): string {
  if (process.env.STAFF_DEVICE_HMAC_KEY) return process.env.STAFF_DEVICE_HMAC_KEY;
  return execFileSync(
    'docker',
    [
      'exec',
      'supabase_db_darts-club',
      'psql',
      '-U',
      'postgres',
      '-At',
      '-c',
      "select decrypted_secret from vault.decrypted_secrets where name = 'staff_device_hmac_key'",
    ],
    { encoding: 'utf8' },
  ).trim();
}

const supabase = localSupabase();
Object.assign(process.env, supabase, { STAFF_DEVICE_HMAC_KEY: localDeviceKey() });
const PORT = 3100;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    locale: 'fr-CH',
    timezoneId: 'Europe/Zurich',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // A fake camera (test pattern) so the scan screen can start; the QR code itself
        // is injected through BarcodeDetector (see e2e/scan.spec.ts).
        launchOptions: {
          args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
        },
      },
    },
  ],
  webServer: {
    command: `pnpm build && pnpm start -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
    env: {
      SUPABASE_URL: supabase.API_URL ?? '',
      SUPABASE_PUBLISHABLE_KEY: supabase.PUBLISHABLE_KEY ?? '',
      STAFF_DEVICE_HMAC_KEY: process.env.STAFF_DEVICE_HMAC_KEY ?? '',
    },
  },
});
