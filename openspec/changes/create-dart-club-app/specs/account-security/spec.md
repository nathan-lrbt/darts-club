# Spec Delta

## Purpose

Protects accounts and the back-office against takeover and abuse. It covers mandatory multi-factor authentication for staff and admins, new-device email verification for players, session lifetime, re-authentication, bot protection, rate limits, and the shared staff tablet secured by personal PINs.

## ADDED Requirements

### Requirement: Mandatory authenticator for staff and admins
Every staff and admin account SHALL enroll an authenticator app (TOTP) factor. Until it is enrolled and verified in the current session, the account MUST NOT access any back-office page, staff or admin function, or staff-visible data. Its player features stay available.

#### Scenario: Staff without enrolled factor
- **WHEN** a newly promoted staff member signs in to the back-office
- **THEN** they are required to enroll an authenticator app before seeing any back-office page

#### Scenario: Staff session without second factor
- **WHEN** a staff account signed in with only a password calls a staff function directly
- **THEN** the server rejects the call

### Requirement: Second factor at every staff sign-in
Staff and admin accounts SHALL enter a valid authenticator code at every back-office sign-in, in addition to their password.

#### Scenario: Wrong code
- **WHEN** an admin enters an invalid authenticator code
- **THEN** sign-in is not completed, and after 5 consecutive failures further attempts are delayed for 15 minutes

#### Scenario: Codes tried outside the back-office
- **WHEN** someone holding a staff password requests many authenticator challenges directly from the authentication service (6 unverified within an hour by default)
- **THEN** the account's sessions are revoked, the account is suspended until an admin reactivates it (the last active admin is only signed out), and a security audit entry is written

### Requirement: Staff factor recovery
A staff or admin account SHALL be able to enroll a second authenticator as a backup. An admin SHALL be able to reset another account's factors. The reset is audited and the account must enroll again at its next sign-in. A documented break-glass procedure MUST exist for the case where the last admin loses all factors.

#### Scenario: Admin resets staff factor
- **WHEN** an admin resets a staff member's authenticator
- **THEN** the staff member's sessions are revoked, an audit entry is written, and the staff member must enroll a new authenticator at next sign-in

### Requirement: Player new-device email verification
After a successful password sign-in on a device not yet trusted for that account, a player SHALL enter a 6-digit code sent to their verified email before using the app. Codes expire after 10 minutes and allow 5 attempts. A verified device stays trusted for 90 days or until the player signs out everywhere.

#### Scenario: New phone
- **WHEN** a player signs in on a new phone with the correct password
- **THEN** the app asks for the code emailed to them and grants access only after it is entered

#### Scenario: Known device
- **WHEN** a player signs in again on a device trusted 20 days ago
- **THEN** no email code is required

#### Scenario: Unverified session blocked server-side
- **WHEN** a player session that has not completed the email code calls any function other than requesting or verifying the code
- **THEN** the server rejects the call

### Requirement: Optional authenticator for players
A player SHALL be able to enroll an authenticator app from their account settings. When enrolled, the authenticator code replaces the new-device email code and is asked at every new sign-in. A player can remove it after re-authenticating.

#### Scenario: Player with authenticator
- **WHEN** a player with an enrolled authenticator signs in on a new device
- **THEN** they are asked for the authenticator code instead of an email code

### Requirement: Session lifetime
Player sessions on the mobile app SHALL expire after 30 days without use (rolling). Personal back-office sessions SHALL expire after 12 hours of inactivity. A player SHALL be able to sign out of all devices, which also removes device trust.

#### Scenario: Inactive player
- **WHEN** a player opens the app after 31 days without use
- **THEN** they must sign in again

#### Scenario: Sign out everywhere
- **WHEN** a player chooses "sign out of all devices"
- **THEN** every session of that account is revoked and every device must verify again

### Requirement: Re-authentication for sensitive actions
The system SHALL require the password plus the current second factor (email code or authenticator) within the last 5 minutes before: account deletion, email change, password change, adding or removing an authenticator, role changes, factor resets, staff device enrollment and revocation.

#### Scenario: Delete account
- **WHEN** a player requests account deletion
- **THEN** they must re-enter their password and a fresh code before the deletion proceeds

### Requirement: Bot protection
Sign-up, sign-in, password reset and new-device code requests SHALL require a successful invisible CAPTCHA challenge. Requests without a valid challenge token are rejected.

#### Scenario: Scripted sign-up
- **WHEN** a sign-up request arrives without a valid CAPTCHA token
- **THEN** it is rejected

### Requirement: Rate limiting
The system SHALL rate-limit authentication endpoints per IP address and per account. It SHALL also rate-limit sensitive functions per user: check-in, objective claims, witness confirmations, booking creation, data export and email-code requests. A request over the limit is rejected with a "try again later" response and logged.

#### Scenario: Booking flood
- **WHEN** a player issues 30 booking requests within one minute
- **THEN** requests beyond the limit are rejected and logged

### Requirement: Enrolled staff devices
An admin who has signed in with their second factor SHALL be able to enroll a device (for example the bar tablet) as a staff device. The device gets its own revocable credential. A staff device can perform staff operations only, never admin operations or configuration changes. An admin SHALL be able to see enrolled devices and their last activity, and to revoke them instantly.

#### Scenario: Enroll tablet
- **WHEN** an admin enrolls the bar tablet and names it "Bar tablet"
- **THEN** the tablet opens the back-office in staff-device mode, and the device appears in the device list

#### Scenario: Revoked device
- **WHEN** an admin revokes the tablet
- **THEN** its next request is rejected and it shows the enrollment screen

#### Scenario: Admin page on device
- **WHEN** someone on a staff device navigates to the settings page
- **THEN** access is denied

### Requirement: Staff PIN on staff devices
Each staff and admin member SHALL set a personal 6-digit PIN from their own MFA-verified session. On a staff device, the screen is locked until a staff member picks their name and enters their PIN. It locks again after 60 seconds of inactivity. Every write action requires the acting staff member's PIN and is attributed to them. PINs are stored only as salted hashes; trivial PINs such as 000000 or 123456 are refused.

#### Scenario: Redeem on tablet
- **WHEN** a staff member on the bar tablet selects a voucher to redeem, picks their name and enters their correct PIN
- **THEN** the voucher is redeemed and the audit log records that staff member and the device

#### Scenario: Idle lock
- **WHEN** the staff device has been idle for 60 seconds
- **THEN** the screen locks and player data is hidden

### Requirement: PIN lockout
After 5 wrong PIN entries for a staff member, that member's PIN SHALL be locked for 15 minutes. After 20 wrong entries on one device within an hour, the device SHALL be suspended until an admin re-activates it. Each lockout notifies the admins.

#### Scenario: Repeated wrong PIN
- **WHEN** a wrong PIN is entered 5 times for the same staff member
- **THEN** that PIN is locked for 15 minutes and admins are notified

### Requirement: Security event log
The system SHALL record security events in the audit log, readable by admins and kept for 2 years (see observability):
- sign-ins and failed sign-ins of staff and admins
- factor enrollment, removal and reset
- new-device verifications
- PIN failures and lockouts
- device enrollment and revocation
- role changes
- rate-limit hits on sensitive functions

#### Scenario: Device revocation logged
- **WHEN** an admin revokes a staff device
- **THEN** an audit entry records the admin, the device and the time
