-- Optional authenticator for players (task 4.3, account-security "Optional authenticator
-- for players"): once an account has a verified authenticator, it replaces the email code.
-- Only an aal2 session then counts as verified, and only the authenticator counts as the
-- second factor of a re-authentication. A trusted-device token or an email code recorded
-- for the session no longer opens player data, whatever calls verify-device directly.
-- An unfinished enrollment (factor not verified yet) changes nothing.

-- True when the account has at least one verified authenticator.
create or replace function app.has_verified_factor(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from auth.mfa_factors f
    where f.user_id = p_user and f.status = 'verified'
  )
$$;
revoke execute on function app.has_verified_factor(uuid) from public, anon, authenticated;

-- The session completed its second step: authenticator (aal2), or the new-device email
-- code / a trusted device for accounts without an authenticator.
create or replace function app.session_verified()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
     and app.is_active()
     and (
       coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
       or (
         exists (
           select 1
           from public.verified_sessions v
           where v.session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid
             and v.user_id = auth.uid()
         )
         and not app.has_verified_factor(auth.uid())
       )
     )
$$;

-- When the session last proved both the password and its second factor (null: not both).
-- The email code counts only for accounts without an authenticator.
create or replace function app.recent_auth_at(p_session uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  -- Both are required (least() alone would ignore a missing one).
  select case when pw.at is not null and second.at is not null then least(pw.at, second.at) end
  from (select max(updated_at) as at from auth.mfa_amr_claims
        where session_id = p_session and authentication_method = 'password') pw,
       (select greatest(
          (select max(updated_at) from auth.mfa_amr_claims
           where session_id = p_session and authentication_method = 'totp'),
          (select v.verified_at from public.verified_sessions v
           where v.session_id = p_session and v.method = 'email_code'
             and not app.has_verified_factor(v.user_id))) as at) second
$$;
