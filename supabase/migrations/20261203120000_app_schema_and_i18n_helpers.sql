-- Internal schema for helpers. It is not listed in the API's exposed schemas,
-- so its functions cannot be called directly over REST; tables and RPCs that
-- clients may call live in `public`.
create schema if not exists app;
comment on schema app is 'Internal helpers (not exposed through the Data API).';
grant usage on schema app to anon, authenticated, service_role;

-- Translatable admin-editable text is jsonb {"fr": "...", "en": "..."} with French required.

-- True when `value` is {fr: non-empty text, en?: text|null} with no other keys.
create or replace function app.is_localized(value jsonb)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select coalesce(
    jsonb_typeof(value) = 'object'
    and jsonb_typeof(value -> 'fr') = 'string'
    and btrim(value ->> 'fr') <> ''
    and coalesce(jsonb_typeof(value -> 'en'), 'null') in ('string', 'null')
    and not exists (select 1 from jsonb_object_keys(value) k where k not in ('fr', 'en')),
    false)
$$;
comment on function app.is_localized(jsonb) is
  'CHECK helper: jsonb {fr, en?} with a non-empty French text.';

-- Text in `lang`, falling back to French when missing or blank.
create or replace function app.t(value jsonb, lang text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when value is null then null
    when lang = 'en' and nullif(btrim(value ->> 'en'), '') is not null then value ->> 'en'
    else value ->> 'fr'
  end
$$;
comment on function app.t(jsonb, text) is 'Localized text with French fallback.';
