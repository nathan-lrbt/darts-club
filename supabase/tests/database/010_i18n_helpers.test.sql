begin;
-- Run as postgres, as on the local stack (on a hosted project the CLI connects as a
-- temporary login role); pgTAP is created inside the transaction if missing.
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(17);

-- app.is_localized
select ok(app.is_localized('{"fr":"Bonjour"}'), 'is_localized: French only');
select ok(app.is_localized('{"fr":"Bonjour","en":"Hello"}'), 'is_localized: French and English');
select ok(app.is_localized('{"fr":"Bonjour","en":null}'), 'is_localized: null English');
select ok(not app.is_localized('{"en":"Hello"}'), 'is_localized: French missing');
select ok(not app.is_localized('{"fr":"  "}'), 'is_localized: blank French');
select ok(not app.is_localized('{"fr":1}'), 'is_localized: non-text French');
select ok(not app.is_localized('{"fr":"a","en":2}'), 'is_localized: non-text English');
select ok(not app.is_localized('{"fr":"a","de":"b"}'), 'is_localized: unknown key');
select ok(not app.is_localized('"fr"'), 'is_localized: not an object');
select ok(not app.is_localized(null), 'is_localized: null');

-- app.t
select is(app.t('{"fr":"Bonjour","en":"Hello"}', 'en'), 'Hello', 't: English');
select is(app.t('{"fr":"Bonjour","en":"Hello"}', 'fr'), 'Bonjour', 't: French');
select is(app.t('{"fr":"Bonjour"}', 'en'), 'Bonjour', 't: falls back to French');
select is(app.t('{"fr":"Bonjour","en":" "}', 'en'), 'Bonjour', 't: blank English falls back');
select is(app.t(null, 'fr'), null, 't: null content');

-- Used as a CHECK constraint, it rejects content without French.
create temporary table i18n_probe (title jsonb not null check (app.is_localized(title)));
select lives_ok($$ insert into i18n_probe values ('{"fr":"Niveau 1","en":"Level 1"}') $$,
  'CHECK accepts valid content');
select throws_ok($$ insert into i18n_probe values ('{"en":"Level 1"}') $$, '23514', null,
  'CHECK rejects content without French');

select * from finish();
rollback;
