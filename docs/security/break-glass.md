# Break-glass: no admin can sign in

Use this only when **no admin can sign in to the back-office** because every admin
has lost their authenticator apps (phones lost, reset or replaced without a backup).

If at least one admin can still sign in, don't use this page. That admin resets the
other account's authenticators instead (`admin_reset_factors`, from the member's page
once it exists). The member then sets up a new app at their next sign-in.

## Prevention

- Keep **at least two admins**.
- Each admin adds a **backup authenticator app** on a second device (back-office,
  **Sécurité du compte** > **Ajouter une application de secours**).

## Who can do it

Only the club owner, who holds the Supabase account. The procedure needs the Supabase
dashboard, which has its own sign-in and second factor. Nobody can do it from the app
or the back-office.

## Procedure

1. **Check the identity of the person asking**, outside of email: in person, or by
   calling a known phone number. Someone who took over the mailbox must not get the
   account. Write down how you checked.
2. Sign in to the Supabase dashboard and open the project (staging or production),
   then **SQL Editor**.
3. Run this, with the admin's email and a short note on what happened and how the
   identity was checked:

   ```sql
   select app.break_glass_reset_factors(
     'admin@example.com',
     'Lost phone, no backup. Identity checked in person by <owner> on <date>.'
   );
   ```

   The result says how many apps were removed and whether a suspension was lifted:
   `{"factors_removed": 1, "reactivated": false}`.

   What it does, in one transaction:
   - removes all of that admin's authenticator apps;
   - signs them out everywhere;
   - clears their failed-code counter;
   - lifts a suspension caused by the code lockout;
   - writes an `mfa.break_glass` entry in the security audit log, with the note.

   It refuses an email that doesn't belong to an admin (`not_an_admin`) and an empty
   note. It doesn't work through the API, only in the SQL editor.

4. The admin signs in to the back-office with their password. They're asked to set
   up a new authenticator app straight away. They should then add a backup app.
   - **Password lost too:** first use **Mot de passe oublié** in the mobile app; it's
     the same account.
5. Check the audit log for the `mfa.break_glass` entry, and for anything unexpected
   around that time (sign-ins, role changes). Until the back-office **Journal d'audit**
   page exists, run this in the SQL editor:

   ```sql
   select occurred_at, event, actor_id, target, after
   from audit.entries
   where category = 'security' and occurred_at > now() - interval '1 day'
   order by occurred_at desc;
   ```

## Errors

| Message          | Meaning                                                                             |
| ---------------- | ----------------------------------------------------------------------------------- |
| `note_required`  | The note is empty.                                                                  |
| `user_not_found` | No account with this email. Check the spelling in **Authentication**.               |
| `not_an_admin`   | The account isn't an admin. An admin who can sign in resets staff accounts instead. |

## Dry run

Try the procedure once on **staging**, with a test admin account that has an
authenticator app, before you ever need it on production. Then check that the account
has to set up a new app at its next sign-in, and that the audit log shows the entry.
