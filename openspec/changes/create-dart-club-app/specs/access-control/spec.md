# Spec Delta

## Purpose

Defines the player, staff and admin roles and what each is allowed to see and do, so daily operations and configuration are separated and personal data stays protected.

## ADDED Requirements

### Requirement: Three roles
Every person's account SHALL have exactly one role: `player`, `staff` or `admin`. New accounts SHALL be created as `player`. Staff and admin accounts SHALL also be able to use the player app as players. Enrolled staff devices (see account-security) are technical principals, not people, and cannot be given a role.

#### Scenario: Default role
- **WHEN** a person signs up through the app
- **THEN** their account has the `player` role

### Requirement: Role assignment
Only an admin SHALL be able to change an account's role. The system MUST prevent removing the last remaining admin.

#### Scenario: Admin promotes staff
- **WHEN** an admin sets a player's role to `staff`
- **THEN** that account can sign in to the back-office with staff permissions

#### Scenario: Last admin protected
- **WHEN** the only admin tries to demote themselves
- **THEN** the change is rejected

### Requirement: Player permissions
A player SHALL be able to read and modify only their own personal data, bookings, games, training sessions and tournament registrations. They can read public content (news, tournaments, brackets, objective catalog, availability) and the nicknames of other players. A player MUST NOT see other players' email, phone or birthdate.

#### Scenario: Access to another player's data
- **WHEN** a player attempts to read another player's bookings through the API
- **THEN** the request returns no data

### Requirement: Staff permissions
Staff SHALL be able to use the back-office for daily operations, either from their own session verified with their second factor or from an enrolled staff device after entering their PIN:
- scan player QR codes and look up players by name, nickname or email
- view a player's objectives and rewards
- validate staff-mode objectives
- redeem rewards
- view, create, modify, cancel and mark no-show bookings
- block resources
- enter tournament match results

#### Scenario: Staff redeem reward
- **WHEN** a staff member scans a player QR and redeems an available reward
- **THEN** the reward is marked redeemed

#### Scenario: Staff denied configuration
- **WHEN** a staff member opens the settings, objective editor or role management pages
- **THEN** access is denied

### Requirement: Admin permissions
Admins SHALL have all staff permissions plus the following, which are available only from their own session verified with their second factor and never from a staff device:
- edit venue configuration and parameters
- manage levels, objectives and rewards
- revoke objectives
- manage tournaments
- publish news and challenges
- send broadcasts
- manage roles, reset second factors, enroll and revoke staff devices
- view statistics and the audit log
- correct player birthdates
- suspend accounts

#### Scenario: Admin edits parameter
- **WHEN** an admin changes the booking cancellation cutoff
- **THEN** the new value is saved and applies to subsequent cancellations

### Requirement: Server-side enforcement
Permissions MUST be enforced on the server (database access policies and server functions), not only by hiding UI elements.

#### Scenario: Forged request
- **WHEN** a player calls the reward-redemption endpoint directly
- **THEN** the server rejects the call as unauthorized

### Requirement: Account suspension
An admin SHALL be able to suspend an account. A suspended account cannot sign in, book, check in or have objectives validated until it is reactivated.

#### Scenario: Suspended sign-in
- **WHEN** a suspended player tries to sign in
- **THEN** sign-in is refused with a message to contact the club
