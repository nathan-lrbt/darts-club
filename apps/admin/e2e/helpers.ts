import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { expect, type Page } from '@playwright/test';
import { bo } from '../src/lib/text';

/** Local stack only (see playwright.config.ts). */
const admin = () =>
  createClient(process.env.API_URL!, process.env.SECRET_KEY!, { auth: { persistSession: false } });

export const PASSWORD = 'E2e-local-only-pw!';

/** RFC 6238 code (SHA-1, 30 s, 6 digits) for a base32 secret. */
export function totp(secret: string, at = Date.now()): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of secret.replace(/=+$/, '').toUpperCase()) {
    bits += alphabet.indexOf(c).toString(2).padStart(5, '0');
  }
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = createHmac('sha1', key).update(counter).digest();
  const offset = h[19]! & 15;
  return String((h.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** A code from a different 30-second window, which the server must refuse. */
export const wrongCode = (secret: string) => totp(secret, Date.now() - 10 * 60_000);

export interface TestUser {
  id: string;
  email: string;
  secret?: string;
}

/** Creates a confirmed account with a role, optionally with a verified authenticator. */
export async function createUser(
  role: 'player' | 'staff' | 'admin',
  withAuthenticator: boolean,
): Promise<TestUser> {
  const email = `e2e-${role}-${randomUUID().slice(0, 8)}@example.test`;
  const service = admin();
  const created = await service.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: {
      first_name: 'E2E',
      last_name: role,
      birthdate: '1990-01-01',
      terms_version: 'e2e',
      privacy_version: 'e2e',
    },
  });
  if (created.error) throw created.error;
  const id = created.data.user.id;
  const roleUpdate = await service.from('profiles').update({ role }).eq('id', id);
  if (roleUpdate.error) throw roleUpdate.error;
  if (!withAuthenticator) return { id, email };

  const client = createClient(process.env.API_URL!, process.env.PUBLISHABLE_KEY!, {
    auth: { persistSession: false },
  });
  await client.auth.signInWithPassword({ email, password: PASSWORD });
  const factor = await client.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Phone' });
  if (factor.error) throw factor.error;
  const secret = factor.data.totp.secret;
  const verified = await client.auth.mfa.challengeAndVerify({
    factorId: factor.data.id,
    code: totp(secret),
  });
  if (verified.error) throw verified.error;
  await client.auth.signOut();
  return { id, email, secret };
}

export async function deleteUser(user: TestUser | undefined) {
  if (user) await admin().auth.admin.deleteUser(user.id);
}

export async function signIn(page: Page, user: TestUser) {
  await page.goto('/login');
  await page.getByLabel(bo.signIn.email).filter({ visible: true }).fill(user.email);
  await page.getByLabel(bo.signIn.password).filter({ visible: true }).fill(PASSWORD);
  await page.getByRole('button', { name: bo.signIn.submit }).filter({ visible: true }).click();
}

export async function enterCode(page: Page, code: string) {
  await page.getByLabel(bo.mfa.code).filter({ visible: true }).fill(code);
  await page.getByRole('button', { name: bo.mfa.verify }).filter({ visible: true }).click();
}

/** Full sign-in with the authenticator, ending on the scan screen (the back-office home). */
export async function signInFully(page: Page, user: TestUser) {
  await signIn(page, user);
  await expect(page).toHaveURL(/\/mfa$/);
  await enterCode(page, totp(user.secret!));
  await expect(page.getByRole('heading', { level: 1, name: bo.nav.scan })).toBeVisible();
}

/**
 * Makes the user's sign-ins look 10 minutes old, as if the 5-minute re-authentication
 * window had passed. Auth's tables are not reachable through the API, so this runs SQL
 * in the local database container (named after supabase/config.jsonc's project_id).
 */
export function ageSignIns(user: TestUser) {
  sql(`update auth.mfa_amr_claims set updated_at = now() - interval '10 minutes'
       where session_id in (select id from auth.sessions where user_id = '${checkedId(user)}')`);
}

/** A fresh personal QR code of the player, as their app would show it. */
export function playerToken(user: TestUser): string {
  return sql(
    `select app.sign_player_token('${checkedId(user)}', floor(extract(epoch from now()))::bigint)`,
  );
}

const checkedId = (user: TestUser) => {
  if (!/^[0-9a-f-]{36}$/.test(user.id)) throw new Error('unexpected user id');
  return user.id;
};

/** Runs SQL as postgres in the local database container (local stack only). */
export function sql(query: string): string {
  return execFileSync(
    'docker',
    [
      'exec',
      'supabase_db_darts-club',
      'psql',
      '-U',
      'postgres',
      '-v',
      'ON_ERROR_STOP=1',
      '-At',
      '-c',
      query,
    ],
    { encoding: 'utf8' },
  ).trim();
}
