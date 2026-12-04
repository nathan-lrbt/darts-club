'use server';

import { refresh } from 'next/cache';
import { requireAdmin } from '@/lib/auth/access';
import { field } from '@/lib/auth/code-check';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { bo, fill } from '@/lib/text';
import { parseRanges, parseSetting, type SettingKind } from './values';

/** Outcome shown next to the form that was sent. */
export type ConfigState = { ok: string } | { error: string } | undefined;

const c = bo.config;
const RESOURCE_TYPES = ['electronic_lane', 'traditional_lane', 'table'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

async function adminClient() {
  await requireAdmin();
  return createSupabaseServerClient();
}

const saved = (): ConfigState => {
  refresh();
  return { ok: c.saved };
};

const rangesError = (message: string | undefined): ConfigState => ({
  error: c.rangesErrors[message as keyof typeof c.rangesErrors] ?? c.error,
});

/** Changes one setting; the key is bound by the page. */
export async function updateSetting(
  key: string,
  _prev: ConfigState,
  form: FormData,
): Promise<ConfigState> {
  const supabase = await adminClient();
  const { data: row } = await supabase
    .from('settings')
    .select('kind, min_value, max_value')
    .eq('key', key)
    .maybeSingle();
  if (!row) return { error: c.error };
  const limits = fill(c.range, { min: String(row.min_value), max: String(row.max_value) });
  const value = parseSetting(row.kind as SettingKind, form);
  if (value === null) return { error: fill(c.invalidValue, { range: limits }) };

  const { error } = await supabase.rpc('admin_update_setting', { p_key: key, p_value: value });
  if (error) {
    return error.message === 'invalid_setting_value'
      ? { error: fill(c.invalidValue, { range: limits }) }
      : { error: c.error };
  }
  return saved();
}

/** Adds a lane or table (no id), or edits one. */
export async function saveResource(_prev: ConfigState, form: FormData): Promise<ConfigState> {
  const supabase = await adminClient();
  const id = field(form, 'id');
  const type = field(form, 'type');
  const name = field(form, 'name');
  const numbers = ['min', 'max', 'order'].map((n) => field(form, n));
  if (
    (id && !UUID.test(id)) ||
    !(RESOURCE_TYPES as readonly string[]).includes(type) ||
    name.length < 1 ||
    name.length > 40 ||
    numbers.some((n) => !/^\d{1,4}$/.test(n))
  ) {
    return { error: c.resourceInvalid };
  }
  const [min, max, order] = numbers.map(Number) as [number, number, number];
  const { error } = await supabase.rpc('admin_upsert_resource', {
    p_id: id || null,
    p_name: name,
    p_type: type,
    p_min_capacity: min,
    p_max_capacity: max,
    p_active: id ? form.get('active') === 'on' : true,
    p_display_order: order,
  });
  if (error) return { error: error.code === '23505' ? c.resourceDuplicate : c.resourceInvalid };
  return saved();
}

/** Replaces one weekday's opening ranges (1 = Monday); no range closes the day. */
export async function setWeekday(
  weekday: number,
  _prev: ConfigState,
  form: FormData,
): Promise<ConfigState> {
  const supabase = await adminClient();
  const ranges = parseRanges(form, 3);
  if (!ranges) return rangesError('invalid_ranges');
  const { error } = await supabase.rpc('admin_set_opening_hours', {
    p_weekday: weekday,
    p_ranges: ranges,
  });
  return error ? rangesError(error.message) : saved();
}

/** Adds or replaces a dated closure or special opening hours. */
export async function setException(_prev: ConfigState, form: FormData): Promise<ConfigState> {
  const supabase = await adminClient();
  const day = field(form, 'day');
  if (!DAY.test(day)) return rangesError('invalid_exception');
  const closed = form.get('closed') === 'on';
  const ranges = closed ? [] : parseRanges(form, 2);
  if (!ranges) return rangesError('invalid_ranges');
  const fr = field(form, 'note_fr');
  const en = field(form, 'note_en');
  const { error } = await supabase.rpc('admin_set_opening_exception', {
    p_day: day,
    p_closed: closed,
    p_ranges: ranges,
    p_note: fr || en ? { fr, ...(en ? { en } : {}) } : null,
  });
  return error ? rangesError(error.message) : saved();
}

/** Removes a dated exception: the weekly hours apply again that day. */
export async function clearException(_prev: ConfigState, form: FormData): Promise<ConfigState> {
  const supabase = await adminClient();
  const day = field(form, 'day');
  if (!DAY.test(day)) return rangesError('invalid_exception');
  const { error } = await supabase.rpc('admin_clear_opening_exception', { p_day: day });
  return error ? { error: c.error } : saved();
}
