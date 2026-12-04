import { saveResource } from '@/lib/config/actions';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { bo, fill } from '@/lib/text';
import { ConfigForm, input } from './ConfigForm';

const c = bo.config;
type ResourceType = keyof typeof c.types;
const TYPES = Object.keys(c.types) as ResourceType[];

interface Resource {
  id: string;
  name: string;
  type: ResourceType;
  min_capacity: number;
  max_capacity: number;
  active: boolean;
  display_order: number;
  code: string;
}

function NumberField({ name, label, value }: { name: string; label: string; value?: number }) {
  return (
    <label className="flex flex-col text-xs">
      {label}
      <input
        name={name}
        defaultValue={value === undefined ? '' : String(value)}
        inputMode="numeric"
        required
        className={`${input} w-16`}
      />
    </label>
  );
}

/** Lanes and tables: edit, deactivate, add. */
export async function ResourcesPanel() {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from('resources')
    .select('id, name, type, min_capacity, max_capacity, active, display_order, code')
    .order('display_order')
    .order('name');
  const resources = (data ?? []) as Resource[];

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <p className="text-sm text-cream/80">{c.resourcesIntro}</p>
      {TYPES.map((type) => (
        <section key={type} aria-label={c.types[type]} className="flex flex-col gap-2">
          <h2 className="text-lg text-gold">{c.types[type]}</h2>
          {resources
            .filter((r) => r.type === type)
            .map((r) => (
              <div key={r.id} className="flex flex-col gap-1 rounded bg-ink px-3 py-2">
                <ConfigForm action={saveResource} label={r.name}>
                  <input type="hidden" name="id" value={r.id} />
                  <input type="hidden" name="type" value={r.type} />
                  <label className="flex flex-col text-xs">
                    {c.resourceName}
                    <input
                      name="name"
                      defaultValue={r.name}
                      required
                      maxLength={40}
                      className={`${input} w-40`}
                    />
                  </label>
                  <NumberField name="min" label={c.minCapacity} value={r.min_capacity} />
                  <NumberField name="max" label={c.maxCapacity} value={r.max_capacity} />
                  <NumberField name="order" label={c.order} value={r.display_order} />
                  <label className="flex items-center gap-1 self-center text-sm">
                    <input type="checkbox" name="active" defaultChecked={r.active} />
                    {c.active}
                  </label>
                </ConfigForm>
                <p className="text-xs text-cream/60">
                  {fill(c.code, { code: r.code })}
                  {r.active ? '' : ` · ${c.inactive}`}
                </p>
              </div>
            ))}
        </section>
      ))}
      <section aria-label={c.addResource} className="flex flex-col gap-2">
        <h2 className="text-lg text-gold">{c.addResource}</h2>
        <ConfigForm action={saveResource} label={c.addResource} submit={c.add}>
          <label className="flex flex-col text-xs">
            {c.type}
            <select name="type" className={input} defaultValue="table">
              {TYPES.map((t) => (
                <option key={t} value={t}>
                  {c.types[t]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col text-xs">
            {c.resourceName}
            <input name="name" required maxLength={40} className={`${input} w-40`} />
          </label>
          <NumberField name="min" label={c.minCapacity} />
          <NumberField name="max" label={c.maxCapacity} />
          <NumberField name="order" label={c.order} value={0} />
        </ConfigForm>
      </section>
    </div>
  );
}
