/**
 * Pure helpers for the database test-coverage check (kept separate so they can be
 * unit-tested without a database).
 */
export type DbObject = {
  kind: 'function' | 'policy';
  schema: string;
  name: string;
  table?: string;
};

/** Escape a string for use inside a RegExp. */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** True when `name` appears as a whole identifier (or quoted policy name) in `source`. */
export function isReferenced(name: string, source: string): boolean {
  const pattern = new RegExp(`(^|[^A-Za-z0-9_])${escapeRegExp(name)}($|[^A-Za-z0-9_])`, 'i');
  return pattern.test(source);
}

/** Return the objects that no test source mentions. */
export function findUntested(objects: DbObject[], testSources: string[]): DbObject[] {
  const all = testSources.join('\n');
  return objects.filter((o) => !isReferenced(o.name, all));
}

export function describeObject(o: DbObject): string {
  return o.kind === 'function'
    ? `function ${o.schema}.${o.name}()`
    : `policy "${o.name}" on ${o.schema}.${o.table ?? '?'}`;
}
