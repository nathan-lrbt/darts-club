import { describe, expect, it } from 'vitest';
import { describeObject, findUntested, isReferenced, type DbObject } from './db-test-coverage';

describe('isReferenced', () => {
  it('matches whole identifiers only', () => {
    expect(isReferenced('check_in', 'select app.check_in($1)')).toBe(true);
    expect(isReferenced('check_in', 'select app.staff_check_in($1)')).toBe(false);
    expect(isReferenced('check_in', 'select app.check_in_count()')).toBe(false);
  });

  it('matches quoted policy names with spaces and is case-insensitive', () => {
    expect(
      isReferenced(
        'Owners read own profile',
        `policies_are('public','profiles', array['owners read own profile'])`,
      ),
    ).toBe(true);
  });

  it('escapes regex characters in names', () => {
    expect(isReferenced('a.b', 'axb')).toBe(false);
    expect(isReferenced('a.b', 'a.b')).toBe(true);
  });
});

describe('findUntested', () => {
  const objects: DbObject[] = [
    { kind: 'function', schema: 'public', name: 'is_admin' },
    { kind: 'policy', schema: 'public', name: 'profiles_owner_read', table: 'profiles' },
  ];

  it('returns objects that no test mentions', () => {
    expect(findUntested(objects, ['select is_admin();'])).toEqual([objects[1]]);
  });

  it('returns nothing when everything is referenced', () => {
    expect(findUntested(objects, ['is_admin', 'profiles_owner_read'])).toEqual([]);
  });
});

describe('describeObject', () => {
  it('formats functions and policies', () => {
    expect(describeObject({ kind: 'function', schema: 'app', name: 'f' })).toBe('function app.f()');
    expect(describeObject({ kind: 'policy', schema: 'public', name: 'p', table: 't' })).toBe(
      'policy "p" on public.t',
    );
    expect(describeObject({ kind: 'policy', schema: 'public', name: 'p' })).toBe(
      'policy "p" on public.?',
    );
  });
});
