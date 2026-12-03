# Spec Delta

## Purpose

Lets each club customer own a personal, email-based account that replaces the physical loyalty card and carries their identity, age, preferences and personal QR code.

## ADDED Requirements

### Requirement: Email and password sign-up
The system SHALL let a person create an account with email, password, first name, last name and birthdate, plus an optional phone number. The person MUST accept the terms of use and the privacy policy (with the version they accepted recorded) before the account is created.

#### Scenario: Successful sign-up
- **WHEN** a person submits valid sign-up data and accepts the terms and privacy policy
- **THEN** an account is created in an unverified state and a verification email is sent

#### Scenario: Email already registered
- **WHEN** a person signs up with an email that already belongs to an account
- **THEN** sign-up is rejected with a message that does not reveal account details beyond suggesting sign-in or password reset

#### Scenario: Terms not accepted
- **WHEN** a person submits sign-up without accepting the terms or privacy policy
- **THEN** sign-up is rejected

### Requirement: Password strength
The system SHALL require passwords of at least 10 characters and SHALL reject passwords that appear in a known-breached password list when the authentication provider supports it.

#### Scenario: Too short password
- **WHEN** a person submits a 7-character password
- **THEN** sign-up is rejected with a password-length message

### Requirement: Email verification
The system SHALL require the email address to be verified before the account can use any feature other than resending the verification email and editing its email address. The verification email carries both a one-time code, entered in the app, and a link.

#### Scenario: Unverified sign-in
- **WHEN** a user with an unverified email signs in
- **THEN** the app shows a "verify your email" screen with an option to resend the email

#### Scenario: Verification link used
- **WHEN** the user opens a valid verification link
- **THEN** the account becomes verified and the user can access the app

#### Scenario: Verification code entered
- **WHEN** the user enters the code from the verification email in the app
- **THEN** the account becomes verified and the user is signed in without a separate new-device code

### Requirement: Minimum account age
The system SHALL reject sign-up when the birthdate gives an age below the configured minimum account age (default 16). Players MUST NOT edit their birthdate after sign-up; only an admin can correct it.

#### Scenario: Under-age sign-up
- **WHEN** a person whose birthdate makes them 15 years old submits sign-up with the minimum age set to 16
- **THEN** sign-up is rejected with a message stating the minimum age

#### Scenario: Birthdate edit blocked
- **WHEN** a player tries to change their birthdate in their profile
- **THEN** the field is read-only and an explanation tells them to ask the club

### Requirement: Sign-in and session
The system SHALL let verified users sign in with email and password, followed by the second step required by account-security (new-device email code or authenticator). It SHALL keep them signed in on the device until they sign out, the session expires or the session is revoked.

#### Scenario: Wrong credentials
- **WHEN** a user submits an incorrect password
- **THEN** sign-in fails with a generic "invalid email or password" message

#### Scenario: Persistent session
- **WHEN** a signed-in player closes and reopens the app
- **THEN** they remain signed in

### Requirement: Password reset
The system SHALL let a user request a password reset by email. The email carries a one-time code that the user enters in the app, with the new password. (A code rather than a link opening the app: it works whichever device or mail app opens the email, and mail scanners that follow links cannot use it up.)

#### Scenario: Reset requested
- **WHEN** a user requests a reset for an email
- **THEN** the app shows the same confirmation whether or not the email exists, and a reset email is sent only if it does

### Requirement: Player profile
Each account SHALL have a profile showing name, optional nickname (displayed to other players), avatar, current loyalty level, objectives completed out of the total, available rewards, booking history, game and training statistics. The player can edit name, nickname, avatar, phone and language.

#### Scenario: Profile edit
- **WHEN** a player changes their nickname and saves
- **THEN** the new nickname is shown in the profile and wherever the player is displayed to others (e.g. tournament brackets, witness requests)

#### Scenario: Anonymous profile read
- **WHEN** an unauthenticated caller requests any profile through the API
- **THEN** the request returns no data

#### Scenario: Edit another player's profile
- **WHEN** a player tries to update another player's nickname through the API
- **THEN** the update is rejected and nothing changes

### Requirement: Personal QR code
Each account SHALL have a personal QR code, shown full-screen in the app, that identifies the player to staff and to other players. The code MUST be a rotating signed token valid for a short time (default 2 minutes) so that a screenshot cannot be reused later.

#### Scenario: QR display
- **WHEN** a player opens "My QR code"
- **THEN** a QR code encoding a short-lived signed token for that player is shown, with automatic refresh before expiry

#### Scenario: Expired QR scanned
- **WHEN** staff scan a player QR token older than its validity
- **THEN** the scan is rejected with an "ask the player to refresh their code" message

### Requirement: Data export
The system SHALL let a player request an export of their personal data (profile, visits, games, training, objectives, rewards, bookings, tournament entries) in a machine-readable format (JSON), delivered by email link or in-app download within 30 days.

#### Scenario: Export requested
- **WHEN** a player taps "Export my data"
- **THEN** a downloadable file containing all their personal data is produced

#### Scenario: Export of another player's data
- **WHEN** a player requests an export for another player's account through the API
- **THEN** the request is rejected and no file is produced

### Requirement: Account deletion
The system SHALL let a player delete their account from the app. Deletion MUST remove or anonymize personal data within 30 days. Aggregate statistics and tournament results MUST be kept only in anonymized form (shown as "Former player").

#### Scenario: Account deleted
- **WHEN** a player confirms account deletion after re-authenticating (password and fresh code)
- **THEN** they are signed out, can no longer sign in, and their personal data is erased or anonymized

#### Scenario: Deleted player in past brackets
- **WHEN** someone views a past tournament bracket that included a deleted player
- **THEN** that player is shown as "Former player"

### Requirement: Email change
The system SHALL let a player change their email address. The new address is used only after it has been verified.

#### Scenario: Email change verification
- **WHEN** a player changes their email
- **THEN** a verification link is sent to the new address and the old address remains active until the new one is verified
