import { updateSetting } from '@/lib/config/actions';
import { formatValue, priceRows, unitOf, type SettingRow } from '@/lib/config/values';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { bo, fill } from '@/lib/text';
import { ConfigForm, input } from './ConfigForm';

const c = bo.config;
type Group = keyof typeof c.groups;
const GROUPS = Object.keys(c.groups) as Group[];

/** The label of a setting; a key added later without a label shows as is. */
export function settingLabel(key: string): string {
  const [group, name] = key.split('.') as [string, string];
  const labels = (c.params as Record<string, Record<string, string> | undefined>)[group];
  return labels?.[name] ?? key;
}

function Fields({ setting }: { setting: SettingRow }) {
  const label = settingLabel(setting.key);
  const unit = unitOf(setting.key, setting.kind);
  const range = fill(c.range, { min: String(setting.min_value), max: String(setting.max_value) });

  switch (setting.kind) {
    case 'chf_rate': {
      const v = setting.value as { chf: number; minutes: number };
      return (
        <>
          <input
            name="chf"
            defaultValue={String(v.chf)}
            aria-label={`${label} (CHF)`}
            className={`${input} w-20`}
          />
          <span className="text-sm">{c.rateEvery}</span>
          <input
            name="minutes"
            defaultValue={String(v.minutes)}
            aria-label={`${label} (${c.units.minutes})`}
            className={`${input} w-16`}
          />
          <span className="text-sm">{c.units.minutes}</span>
        </>
      );
    }
    case 'chf_by_minutes': {
      const rows = [...priceRows(setting.value), { minutes: '', chf: '' }];
      return (
        <div className="flex flex-col gap-1">
          <p className="text-xs text-cream/70">{c.byMinutesHint}</p>
          {rows.map((row, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                name={`minutes_${i}`}
                defaultValue={row.minutes}
                aria-label={`${c.minutes} ${i + 1}`}
                className={`${input} w-16`}
              />
              <span className="text-sm">{c.units.minutes}</span>
              <input
                name={`chf_${i}`}
                defaultValue={row.chf}
                aria-label={`${c.price} ${i + 1}`}
                className={`${input} w-20`}
              />
              <span className="text-sm">{c.units.chf}</span>
            </div>
          ))}
        </div>
      );
    }
    default:
      return (
        <>
          <input
            name="value"
            defaultValue={formatValue(setting.kind, setting.value)}
            aria-label={label}
            inputMode={setting.kind === 'integer_list' ? 'text' : 'decimal'}
            className={`${input} ${setting.kind === 'integer_list' ? 'w-40' : 'w-24'}`}
          />
          {unit && <span className="text-sm">{c.units[unit]}</span>}
          <span className="text-xs text-cream/60">
            {setting.kind === 'integer_list' ? `${c.listHint} ` : ''}({range})
          </span>
        </>
      );
  }
}

/** Every operating parameter, grouped, each saved on its own. */
export async function SettingsPanel() {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from('settings')
    .select('key, kind, value, min_value, max_value')
    .order('key');
  const settings = (data ?? []) as SettingRow[];
  const groupOf = (key: string) => key.split('.')[0]!;
  const groups = [
    ...GROUPS,
    ...new Set(settings.map((s) => groupOf(s.key)).filter((g) => !GROUPS.includes(g as Group))),
  ];

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <p className="text-sm text-cream/80">{c.settingsIntro}</p>
      {groups.map((group) => {
        const items = settings.filter((s) => groupOf(s.key) === group);
        if (items.length === 0) return null;
        return (
          <section
            key={group}
            aria-label={c.groups[group as Group] ?? group}
            className="flex flex-col gap-3"
          >
            <h2 className="text-lg text-gold">{c.groups[group as Group] ?? group}</h2>
            {items.map((s) => (
              <div key={s.key} className="flex flex-col gap-1 rounded bg-ink px-3 py-2">
                <p className="text-sm">{settingLabel(s.key)}</p>
                <ConfigForm action={updateSetting.bind(null, s.key)} label={settingLabel(s.key)}>
                  <Fields setting={s} />
                </ConfigForm>
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
