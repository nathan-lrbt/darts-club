-- Player QR tokens (task 3.8).
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(20);

create schema tests;
create function tests.create_user(p_email text, p_role public.user_role default 'player', p_nick text default null)
returns uuid language plpgsql as $$
declare uid uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, email_confirmed_at)
  values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p_email,
          jsonb_build_object('first_name','F','last_name','L','birthdate','2000-01-01','nickname',p_nick,
                             'terms_version','t','privacy_version','p'), now());
  update public.profiles set role = p_role where id = uid;
  return uid;
end $$;
create function tests.login(uid uuid, p_aal text default 'aal1', p_verified boolean default true)
returns void language plpgsql as $$
declare sid uuid := gen_random_uuid(); r text;
begin
  set local role postgres;
  select role::text into r from public.profiles where id = uid;
  insert into auth.sessions (id, user_id, aal) values (sid, uid, p_aal::auth.aal_level);
  if p_verified then
    insert into public.verified_sessions (session_id, user_id, method) values (sid, uid, 'email_code');
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', uid, 'role', 'authenticated',
    'aal', p_aal, 'session_id', sid, 'app_role', r, 'app_status', 'active')::text, true);
  set local role authenticated;
end $$;
grant usage on schema tests to anon, authenticated;
grant execute on all functions in schema tests to anon, authenticated;

select tests.create_user('pia@example.test', 'player', 'Pia') as pia \gset
select tests.create_user('wit@example.test', 'player', 'Witness') as wit \gset
select tests.create_user('sam@example.test', 'staff') as sam \gset

-- Key and helpers
select ok(exists(select 1 from vault.secrets where name = 'player_qr_hmac_key'), 'the signing key exists in Vault');
select is(length(app.vault_secret('player_qr_hmac_key')), 64, 'vault_secret returns the 256-bit key');
select throws_ok($$ select app.vault_secret('nope') $$, 'P0001', 'missing_secret', 'a missing secret is an error');
select is(app.base64url('\xfbff'::bytea), '-_8', 'base64url uses the URL-safe alphabet without padding');
select ok(app.sign_player_token(:'pia', 1000) ~ ('^dcp1\.' || :'pia' || '\.1000\.[A-Za-z0-9_-]{43}$'),
  'sign_player_token produces dcp1.<player>.<issued>.<signature>');
select isnt(app.sign_player_token(:'pia', 1000), app.sign_player_token(:'pia', 1001), 'the signature covers the issue time');

-- Player gets a token
select tests.login(:'pia');
select (public.player_qr_token()) as qr \gset
select is((:'qr'::jsonb ->> 'validity_seconds')::int, 120, 'player_qr_token is valid for 120 s by default');
select ok((:'qr'::jsonb ->> 'token') like 'dcp1.' || auth.uid() || '.%', 'the token identifies the signed-in player');

-- Staff verifies it
select tests.login(:'sam', 'aal2');
select is(public.verify_player_token(:'qr'::jsonb ->> 'token'),
  jsonb_build_object('ok', true, 'player_id', :'pia', 'nickname', 'Pia'),
  'verify_player_token: staff identify the player from a fresh token');

-- Tokens for the negative cases, signed by the server (players cannot sign).
set local role postgres;
select app.sign_player_token(:'pia', floor(extract(epoch from now()))::bigint - 121) as expired_token \gset
select app.sign_player_token(:'pia', floor(extract(epoch from now()))::bigint + 60) as future_token \gset

-- A witness (verified player) verifies it too
select tests.login(:'wit');
select is(public.verify_player_token(:'qr'::jsonb ->> 'token') ->> 'ok', 'true', 'a verified player (witness) can verify a token');

-- Expired, tampered, malformed, forged
select is(public.verify_player_token(:'expired_token') ->> 'error',
  'expired', 'a token older than 120 s is rejected as expired');
select is(public.verify_player_token(:'future_token') ->> 'error',
  'expired', 'a token issued in the future is rejected');
select is(public.verify_player_token(replace(:'qr'::jsonb ->> 'token', :'pia', :'wit')) ->> 'error',
  'invalid', 'a token with another player''s ID is rejected (tampered)');
select is(public.verify_player_token('dcp1.not-a-token') ->> 'error', 'invalid', 'a malformed token is rejected');
select is(public.verify_player_token(left(:'qr'::jsonb ->> 'token', -3) || 'AAA') ->> 'error',
  'invalid', 'a token with a forged signature is rejected');

-- Suspended player
set local role postgres;
update public.profiles set status = 'suspended' where id = :'pia';
select tests.login(:'sam', 'aal2');
select is(public.verify_player_token(:'qr'::jsonb ->> 'token') ->> 'error', 'invalid', 'a suspended player''s token is rejected');

-- Refused callers
select tests.login(:'wit', 'aal1', false);
select throws_ok($$ select public.player_qr_token() $$, '42501', 'not_authorized', 'an unverified session gets no QR token');
select throws_ok($$ select public.verify_player_token('x') $$, '42501', 'not_authorized', 'an unverified session cannot verify tokens');
set local role postgres;
set local role anon;
select throws_ok($$ select public.player_qr_token() $$, '42501', null, 'anonymous callers get no QR token');
set local role postgres;
select ok(not has_function_privilege('authenticated', 'app.vault_secret(text)', 'execute')
          and not has_function_privilege('authenticated', 'app.sign_player_token(uuid, bigint)', 'execute'),
  'API users can neither read the key nor sign tokens');

select * from finish();
rollback;
