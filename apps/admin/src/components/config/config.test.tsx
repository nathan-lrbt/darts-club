import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConfigState } from '@/lib/config/actions';
import { bo } from '@/lib/text';

const state = vi.hoisted(() => ({ tables: {} as Record<string, unknown[] | null> }));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    from: (table: string) => {
      const query = {
        select: () => query,
        order: () => query,
        gte: () => query,
        then: (resolve: (r: unknown) => void) =>
          resolve({ data: state.tables[table], error: null }),
      };
      return query;
    },
  }),
}));
vi.mock('@/lib/config/actions', () => ({
  updateSetting: vi.fn(),
  saveResource: vi.fn(),
  setWeekday: vi.fn(),
  setException: vi.fn(),
  clearException: vi.fn(),
}));

const { ConfigForm } = await import('./ConfigForm');
const { ConfigTabs } = await import('./ConfigTabs');
const { SettingsPanel, settingLabel } = await import('./SettingsPanel');
const { ResourcesPanel } = await import('./ResourcesPanel');
const { HoursPanel, zurichToday } = await import('./HoursPanel');

const c = bo.config;
const region = (name: string) => screen.getByRole('region', { name });
const value = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;
const field = (name: string) => (screen.getByRole('textbox', { name }) as HTMLInputElement).value;

describe('ConfigForm', () => {
  const send = async (result: ConfigState) => {
    const action = vi.fn(async () => result);
    render(
      <ConfigForm action={action} label="Form">
        <input name="value" aria-label="Value" defaultValue="1" />
      </ConfigForm>,
    );
    await act(async () => fireEvent.click(screen.getByRole('button', { name: c.save })));
    return action;
  };

  it('sends the fields and shows that the change is saved', async () => {
    const action = await send({ ok: c.saved });
    expect((action.mock.calls[0] as unknown[])[1]).toBeInstanceOf(FormData);
    expect(screen.getByRole('status').textContent).toBe(c.saved);
  });

  it('shows a refusal', async () => {
    await send({ error: 'Nope' });
    expect(screen.getByRole('alert').textContent).toBe('Nope');
  });
});

describe('ConfigTabs', () => {
  it('links the three pages and marks the current one', () => {
    render(<ConfigTabs current="hours" />);
    const links = screen.getAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual([
      '/settings',
      '/settings/resources',
      '/settings/hours',
    ]);
    expect(screen.getByRole('link', { current: 'page' }).textContent).toBe(c.tabs.hours);
  });
});

describe('SettingsPanel', () => {
  beforeEach(() => {
    state.tables.settings = [
      { key: 'booking.horizon_days', kind: 'integer', value: 30, min_value: 1, max_value: 365 },
      {
        key: 'booking.durations_minutes',
        kind: 'integer_list',
        value: [60, 90],
        min_value: 15,
        max_value: 480,
      },
      {
        key: 'prices.electronic_lane',
        kind: 'chf_rate',
        value: { chf: 1, minutes: 5 },
        min_value: 0,
        max_value: 1000,
      },
      {
        key: 'prices.traditional_lane',
        kind: 'chf_by_minutes',
        value: { '90': 45, '60': 35 },
        min_value: 0,
        max_value: 1000,
      },
      { key: 'tournaments.default_fee', kind: 'chf', value: 40, min_value: 0, max_value: 1000 },
      { key: 'future.thing', kind: 'integer', value: 2, min_value: 0, max_value: 9 },
    ];
  });

  it('groups the settings with labels, units and ranges', async () => {
    render(await SettingsPanel());
    const booking = region(c.groups.booking);
    expect(within(booking).getByText(c.params.booking.horizon_days)).toBeTruthy();
    expect(field(c.params.booking.horizon_days)).toBe('30');
    expect(within(booking).getByText(c.units.days)).toBeTruthy();
    expect(within(booking).getByText(/entre 1 et 365/)).toBeTruthy();
    expect(field(c.params.booking.durations_minutes)).toBe('60, 90');
    expect(field(c.params.tournaments.default_fee)).toBe('40');
  });

  it('edits prices per person and per duration', async () => {
    render(await SettingsPanel());
    expect(field(`${c.params.prices.electronic_lane} (CHF)`)).toBe('1');
    expect(field(`${c.params.prices.electronic_lane} (${c.units.minutes})`)).toBe('5');
    expect([1, 2, 3].map((i) => field(`${c.minutes} ${i}`))).toEqual(['60', '90', '']);
    expect([1, 2, 3].map((i) => field(`${c.price} ${i}`))).toEqual(['35', '45', '']);
  });

  it('still shows a setting added later without a label', async () => {
    render(await SettingsPanel());
    expect(region('future')).toBeTruthy();
    expect(settingLabel('future.thing')).toBe('future.thing');
  });

  it('shows nothing when the settings cannot be read', async () => {
    state.tables.settings = null;
    render(await SettingsPanel());
    expect(screen.queryAllByRole('form')).toHaveLength(0);
  });
});

describe('ResourcesPanel', () => {
  it('lists resources by type, with their sticker code, and offers to add one', async () => {
    state.tables.resources = [
      {
        id: 'r1',
        name: 'Piste 1',
        type: 'electronic_lane',
        min_capacity: 2,
        max_capacity: 8,
        active: true,
        display_order: 1,
        code: 'abc12345',
      },
      {
        id: 'r2',
        name: 'Table 9',
        type: 'table',
        min_capacity: 1,
        max_capacity: 4,
        active: false,
        display_order: 9,
        code: 'def67890',
      },
    ];
    render(await ResourcesPanel());
    const lane = screen.getByRole('form', { name: 'Piste 1' });
    expect((within(lane).getByLabelText(c.resourceName) as HTMLInputElement).value).toBe('Piste 1');
    expect((within(lane).getByLabelText(c.maxCapacity) as HTMLInputElement).value).toBe('8');
    expect((within(lane).getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
    expect(within(region(c.types.table)).getByText(/def67890 · désactivée/)).toBeTruthy();
    expect(within(region(c.types.traditional_lane)).queryAllByRole('form')).toHaveLength(0);
    const add = screen.getByRole('form', { name: c.addResource });
    expect(within(add).getByRole('button', { name: c.add })).toBeTruthy();
  });

  it('shows only the add form when there is no resource yet', async () => {
    state.tables.resources = null;
    render(await ResourcesPanel());
    expect(screen.getAllByRole('form')).toHaveLength(1);
  });
});

describe('HoursPanel', () => {
  it('shows the week, closed days and upcoming exceptions', async () => {
    state.tables.opening_hours = [
      { weekday: 5, opens: '17:00:00', closes: '02:00:00' },
      { weekday: 7, opens: '12:00:00', closes: '14:00:00' },
      { weekday: 7, opens: '17:00:00', closes: '22:00:00' },
    ];
    state.tables.opening_exceptions = [
      { day: '2026-12-25', closed: true, opens: null, closes: null, note: { fr: 'Noël' } },
      { day: '2026-12-31', closed: false, opens: '18:00:00', closes: '20:00:00', note: null },
      { day: '2026-12-31', closed: false, opens: '21:00:00', closes: '04:00:00', note: null },
    ];
    render(await HoursPanel());
    expect(value(`Vendredi ${c.opens} 1`)).toBe('17:00');
    expect(value(`Vendredi ${c.closes} 1`)).toBe('02:00');
    expect(value(`Dimanche ${c.opens} 2`)).toBe('17:00');
    expect(screen.getByRole('form', { name: 'Lundi' }).parentElement!.textContent).toContain(
      c.closedDay,
    );
    expect(screen.getByRole('listitem', { name: '2026-12-25' }).textContent).toContain('Noël');
    expect(screen.getByRole('listitem', { name: '2026-12-31' }).textContent).toContain(
      '18:00 – 20:00, 21:00 – 04:00',
    );
    expect(screen.getByRole('form', { name: `${c.remove} 2026-12-25` })).toBeTruthy();
    expect(screen.getByRole('form', { name: c.addException })).toBeTruthy();
  });

  it('says when no date is planned', async () => {
    state.tables.opening_hours = null;
    state.tables.opening_exceptions = null;
    render(await HoursPanel());
    expect(screen.getByText(c.exceptionsNone)).toBeTruthy();
  });

  it('dates "today" in Geneva', () => {
    expect(zurichToday(new Date('2026-12-04T23:30:00Z'))).toBe('2026-12-05');
    expect(zurichToday(new Date('2026-07-01T21:30:00Z'))).toBe('2026-07-01');
  });
});
