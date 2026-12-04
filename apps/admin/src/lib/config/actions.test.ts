import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bo, fill } from '@/lib/text';
import { fakeSupabase, form, Redirect, type FakeSupabase } from '@/test/fakes';

const state = vi.hoisted(() => ({
  supabase: null as unknown,
  requireAdmin: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => state.supabase,
}));
vi.mock('@/lib/auth/access', () => ({ requireAdmin: () => state.requireAdmin() }));
vi.mock('next/cache', () => ({ refresh: () => state.refresh() }));

const { updateSetting, saveResource, setWeekday, setException, clearException } =
  await import('./actions');

const c = bo.config;
const ID = '0b9f3b0e-8a52-4a4b-9a43-1f6c2c3d4e5f';
let sb: FakeSupabase;
let rpcError: { message: string; code?: string } | null;
let row: unknown;

beforeEach(() => {
  sb = fakeSupabase();
  rpcError = null;
  row = { kind: 'integer', min_value: 1, max_value: 365 };
  sb.rpc.mockImplementation(async () => ({ data: null, error: rpcError }));
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: row }) };
  state.supabase = { ...sb, from: vi.fn(() => query) };
  state.requireAdmin.mockReset().mockResolvedValue({ status: 'ready', role: 'admin' });
  state.refresh.mockReset();
});

const range = fill(c.range, { min: '1', max: '365' });

describe('updateSetting', () => {
  it('saves a valid value and refreshes the page', async () => {
    expect(await updateSetting('booking.horizon_days', undefined, form({ value: '45' }))).toEqual({
      ok: c.saved,
    });
    expect(sb.rpc).toHaveBeenCalledWith('admin_update_setting', {
      p_key: 'booking.horizon_days',
      p_value: 45,
    });
    expect(state.refresh).toHaveBeenCalled();
  });

  it('refuses text that is not a value, with the allowed range', async () => {
    expect(await updateSetting('booking.horizon_days', undefined, form({ value: 'x' }))).toEqual({
      error: fill(c.invalidValue, { range }),
    });
    expect(sb.rpc).not.toHaveBeenCalled();
  });

  it('shows the range when the database refuses the value', async () => {
    rpcError = { message: 'invalid_setting_value' };
    expect(await updateSetting('booking.horizon_days', undefined, form({ value: '-3' }))).toEqual({
      error: fill(c.invalidValue, { range }),
    });
    rpcError = { message: 'not_authorized' };
    expect(await updateSetting('booking.horizon_days', undefined, form({ value: '3' }))).toEqual({
      error: c.error,
    });
    expect(state.refresh).not.toHaveBeenCalled();
  });

  it('reports an unknown setting', async () => {
    row = null;
    expect(await updateSetting('nope.nope', undefined, form({ value: '1' }))).toEqual({
      error: c.error,
    });
  });

  it('checks the admin role before anything', async () => {
    state.requireAdmin.mockRejectedValue(new Redirect('/'));
    await expect(updateSetting('visits.per_day', undefined, form({ value: '1' }))).rejects.toThrow(
      Redirect,
    );
    expect(sb.rpc).not.toHaveBeenCalled();
  });
});

describe('saveResource', () => {
  const lane = {
    id: ID,
    type: 'traditional_lane',
    name: ' Lane 1 ',
    min: '2',
    max: '8',
    order: '3',
  };

  it('edits a resource, with its active box', async () => {
    expect(await saveResource(undefined, form({ ...lane, active: 'on' }))).toEqual({ ok: c.saved });
    expect(sb.rpc).toHaveBeenCalledWith('admin_upsert_resource', {
      p_id: ID,
      p_name: 'Lane 1',
      p_type: 'traditional_lane',
      p_min_capacity: 2,
      p_max_capacity: 8,
      p_active: true,
      p_display_order: 3,
    });
    await saveResource(undefined, form(lane));
    expect(sb.rpc).toHaveBeenLastCalledWith(
      'admin_upsert_resource',
      expect.objectContaining({ p_active: false }),
    );
  });

  it('adds a new resource, active', async () => {
    await saveResource(undefined, form({ ...lane, id: '' }));
    expect(sb.rpc).toHaveBeenCalledWith(
      'admin_upsert_resource',
      expect.objectContaining({ p_id: null, p_active: true }),
    );
  });

  it('refuses bad fields before calling the database', async () => {
    for (const bad of [
      { id: 'x' },
      { type: 'pool_table' },
      { name: '' },
      { name: 'x'.repeat(41) },
      { min: '-1' },
      { max: 'many' },
    ]) {
      expect(await saveResource(undefined, form({ ...lane, ...bad }))).toEqual({
        error: c.resourceInvalid,
      });
    }
    expect(sb.rpc).not.toHaveBeenCalled();
  });

  it('maps database refusals', async () => {
    rpcError = { message: 'duplicate key', code: '23505' };
    expect(await saveResource(undefined, form(lane))).toEqual({ error: c.resourceDuplicate });
    rpcError = { message: 'check violation', code: '23514' };
    expect(await saveResource(undefined, form(lane))).toEqual({ error: c.resourceInvalid });
  });
});

describe('setWeekday', () => {
  it('replaces the ranges of one weekday', async () => {
    const f = form({ opens_0: '17:00', closes_0: '02:00', opens_1: '', closes_1: '' });
    expect(await setWeekday(5, undefined, f)).toEqual({ ok: c.saved });
    expect(sb.rpc).toHaveBeenCalledWith('admin_set_opening_hours', {
      p_weekday: 5,
      p_ranges: [{ opens: '17:00', closes: '02:00' }],
    });
  });

  it('closes a weekday with no range', async () => {
    await setWeekday(1, undefined, new FormData());
    expect(sb.rpc).toHaveBeenCalledWith('admin_set_opening_hours', { p_weekday: 1, p_ranges: [] });
  });

  it('explains refused ranges', async () => {
    expect(await setWeekday(1, undefined, form({ opens_0: '17:00' }))).toEqual({
      error: c.rangesErrors.invalid_ranges,
    });
    rpcError = { message: 'overlapping_ranges' };
    expect(await setWeekday(1, undefined, new FormData())).toEqual({
      error: c.rangesErrors.overlapping_ranges,
    });
    rpcError = { message: 'boom' };
    expect(await setWeekday(1, undefined, new FormData())).toEqual({ error: c.error });
  });
});

describe('setException and clearException', () => {
  it('closes a day, with a message to players', async () => {
    const f = form({ day: '2026-12-25', closed: 'on', note_fr: 'Noël', note_en: 'Christmas' });
    expect(await setException(undefined, f)).toEqual({ ok: c.saved });
    expect(sb.rpc).toHaveBeenCalledWith('admin_set_opening_exception', {
      p_day: '2026-12-25',
      p_closed: true,
      p_ranges: [],
      p_note: { fr: 'Noël', en: 'Christmas' },
    });
  });

  it('sets special hours, without a message', async () => {
    await setException(undefined, form({ day: '2026-12-31', opens_0: '18:00', closes_0: '04:00' }));
    expect(sb.rpc).toHaveBeenCalledWith('admin_set_opening_exception', {
      p_day: '2026-12-31',
      p_closed: false,
      p_ranges: [{ opens: '18:00', closes: '04:00' }],
      p_note: null,
    });
  });

  it('sends a French-only message, and lets the database refuse an English-only one', async () => {
    await setException(undefined, form({ day: '2026-12-25', closed: 'on', note_fr: 'Fermé' }));
    expect(sb.rpc).toHaveBeenLastCalledWith(
      'admin_set_opening_exception',
      expect.objectContaining({ p_note: { fr: 'Fermé' } }),
    );
    rpcError = { message: 'invalid_note' };
    expect(
      await setException(undefined, form({ day: '2026-12-25', closed: 'on', note_en: 'Closed' })),
    ).toEqual({ error: c.rangesErrors.invalid_note });
    expect(sb.rpc).toHaveBeenLastCalledWith(
      'admin_set_opening_exception',
      expect.objectContaining({ p_note: { fr: '', en: 'Closed' } }),
    );
  });

  it('refuses a missing date or half-filled hours', async () => {
    expect(await setException(undefined, form({ day: '25.12.2026', closed: 'on' }))).toEqual({
      error: c.rangesErrors.invalid_exception,
    });
    expect(await setException(undefined, form({ day: '2026-12-31', opens_0: '18:00' }))).toEqual({
      error: c.rangesErrors.invalid_ranges,
    });
    expect(sb.rpc).not.toHaveBeenCalled();
  });

  it('removes a date', async () => {
    expect(await clearException(undefined, form({ day: '2026-12-25' }))).toEqual({ ok: c.saved });
    expect(sb.rpc).toHaveBeenCalledWith('admin_clear_opening_exception', { p_day: '2026-12-25' });
    expect(await clearException(undefined, form({ day: 'x' }))).toEqual({
      error: c.rangesErrors.invalid_exception,
    });
    rpcError = { message: 'boom' };
    expect(await clearException(undefined, form({ day: '2026-12-25' }))).toEqual({
      error: c.error,
    });
  });
});
