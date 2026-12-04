'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireAdmin } from '@/lib/auth/access';
import { field, isRecentlyAuthenticated } from '@/lib/auth/code-check';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { bo } from '@/lib/text';

export type RegisterState =
  { error: string; needReauth?: boolean } | { created: { name: string; key: string } } | undefined;

const REAUTH = '/reauth?next=/devices';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Admins with a recent re-authentication (the database checks both again). */
async function freshAdminClient() {
  await requireAdmin();
  const supabase = await createSupabaseServerClient();
  return (await isRecentlyAuthenticated(supabase)) ? supabase : null;
}

/**
 * Registers a bar screen. The key is returned once, to be shown to the admin and
 * carried to the screen; only its hash is stored.
 */
export async function registerDisplay(
  _prev: RegisterState,
  form: FormData,
): Promise<RegisterState> {
  const name = field(form, 'name');
  if (name.length < 1 || name.length > 60) return { error: bo.devices.nameInvalid };
  const supabase = await freshAdminClient();
  if (!supabase) return { error: bo.devices.needReauth, needReauth: true };

  const { data, error } = await supabase.rpc('admin_register_display_device', { p_name: name });
  const key = (data as { device_key?: string } | null)?.device_key;
  if (error || !key) {
    return error?.message === 'reauth_required'
      ? { error: bo.devices.needReauth, needReauth: true }
      : { error: bo.devices.error };
  }
  refresh();
  return { created: { name, key } };
}

/** Revokes a bar screen: its next request is refused and it asks to be paired. */
export async function revokeDisplay(form: FormData): Promise<void> {
  const id = field(form, 'id');
  const supabase = await freshAdminClient();
  if (!supabase) redirect(REAUTH);
  if (!UUID.test(id)) redirect('/devices?done=error');
  const { error } = await supabase.rpc('admin_revoke_display_device', { p_id: id });
  if (error) redirect(error.message === 'reauth_required' ? REAUTH : '/devices?done=error');
  redirect('/devices?done=revoked');
}
