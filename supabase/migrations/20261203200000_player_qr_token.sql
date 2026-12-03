-- Rotating signed player QR tokens (task 3.8; design decision 5; user-accounts
-- "Personal QR code").
--
-- Token: dcp1.<player_id>.<issued_at_epoch>.<base64url HMAC-SHA256>
-- The HMAC key is generated inside the database and stored in Supabase Vault: it is
-- never in the repository. Rotating it (SECURITY.md) only invalidates codes shown in
-- the last 2 minutes.

-- Create the signing key once, with a random value generated here.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'player_qr_hmac_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'player_qr_hmac_key',
                                'HMAC key for player QR tokens (rotate: see SECURITY.md)');
  end if;
end;
$$;

-- Reads a Vault secret for server-side signing. Never callable through the API.
create or replace function app.vault_secret(p_name text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v text;
begin
  select decrypted_secret into v from vault.decrypted_secrets where name = p_name;
  if v is null then
    raise exception 'missing_secret' using errcode = 'P0001';
  end if;
  return v;
end;
$$;
revoke execute on function app.vault_secret(text) from public, anon, authenticated;

create or replace function app.base64url(p bytea)
returns text
language sql
immutable
set search_path = ''
as $$ select rtrim(translate(encode(p, 'base64'), E'+/\n', '-_'), '=') $$;

create or replace function app.sign_player_token(p_player uuid, p_issued_at bigint)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select 'dcp1.' || p_player || '.' || p_issued_at || '.'
         || app.base64url(extensions.hmac('dcp1.' || p_player || '.' || p_issued_at,
                                           app.vault_secret('player_qr_hmac_key'), 'sha256'))
$$;
revoke execute on function app.sign_player_token(uuid, bigint) from public, anon, authenticated;

-- The signed-in player's current QR token.
create or replace function public.player_qr_token()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  validity int := coalesce(app.setting_int('player_qr.validity_seconds'), 120);
  issued bigint := floor(extract(epoch from now()))::bigint;
begin
  if not app.session_verified() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'token', app.sign_player_token(auth.uid(), issued),
    'expires_at', to_timestamp(issued + validity),
    'validity_seconds', validity);
end;
$$;

-- Identifies the player behind a scanned token. Callable by staff and by verified
-- players (witnesses). Failures are returned, not raised, so rate-limit counters
-- and their audit entries are kept.
create or replace function public.verify_player_token(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  validity int := coalesce(app.setting_int('player_qr.validity_seconds'), 120);
  parts text[];
  player uuid;
  issued bigint;
  now_epoch bigint := floor(extract(epoch from now()))::bigint;
  nick text;
begin
  if not (app.is_staff() or app.session_verified()) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if not app.rate_limit('verify_player_token:' || auth.uid(), 60, interval '1 minute') then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;

  if p_token is null or p_token !~ '^dcp1\.[0-9a-f-]{36}\.[0-9]{1,12}\.[A-Za-z0-9_-]{43}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  parts := string_to_array(p_token, '.');
  player := parts[2]::uuid;
  issued := parts[3]::bigint;

  if app.sign_player_token(player, issued) <> p_token then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  -- Valid from issue (5 s clock tolerance) until issue + validity.
  if issued > now_epoch + 5 or now_epoch - issued > validity then
    return jsonb_build_object('ok', false, 'error', 'expired');
  end if;

  select nickname into nick from public.profiles where id = player and status = 'active';
  if not found then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  return jsonb_build_object('ok', true, 'player_id', player, 'nickname', nick);
end;
$$;

revoke execute on function public.player_qr_token(), public.verify_player_token(text) from public, anon;
grant execute on function public.player_qr_token(), public.verify_player_token(text) to authenticated;
