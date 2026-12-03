# Spec Delta

## Purpose

Makes the system observable without exposing personal data. It defines a tamper-evident audit and security log, error and crash tracking, structured technical logs with redaction, uptime monitoring, alerting and log retention, all within the Swiss nLPD.

## ADDED Requirements

### Requirement: Append-only audit log
Audit and security entries SHALL be append-only. No role, server function or admin MUST be able to update or delete an entry; only the automatic retention job may delete expired entries.

#### Scenario: Admin tries to delete an entry
- **WHEN** an admin, or any server function other than the retention job, tries to update or delete an audit entry
- **THEN** the operation is rejected and the entry is unchanged

### Requirement: Tamper-evident hash chain
Each audit entry SHALL store a hash computed over its own content and the previous entry's hash. A nightly job SHALL verify the whole chain. Any break SHALL raise a security alert naming the first inconsistent entry. Retention deletions are recorded as checkpoints, so the chain stays verifiable.

#### Scenario: Chain verified
- **WHEN** the nightly verification runs on an untouched log
- **THEN** it reports the chain as valid

#### Scenario: Tampering detected
- **WHEN** an entry has been altered directly in the database
- **THEN** the nightly verification fails and admins and the project owner are alerted

### Requirement: Log retention
Business audit entries SHALL be kept for 1 year and security events for 2 years, then deleted automatically. Error-tracking events SHALL be kept for 30 days. Platform technical logs follow the hosting providers' default retention. The privacy policy MUST state these periods.

#### Scenario: Expired business entry
- **WHEN** a business audit entry becomes older than 1 year
- **THEN** the retention job deletes it and records a chain checkpoint

#### Scenario: Security event at 18 months
- **WHEN** a security event is 18 months old
- **THEN** it is still present

### Requirement: No personal data or secrets in technical logs
Technical logs and error reports SHALL identify users only by their opaque user ID. They MUST NOT contain the following, which are removed by a shared redaction step before anything is written or sent:
- passwords, tokens, device secrets
- PINs and verification codes
- email addresses and phone numbers
- names and birthdates
- request or response bodies

#### Scenario: Error with personal data
- **WHEN** an error is raised while processing a sign-up containing an email and a birthdate
- **THEN** the error report and the log line contain the user ID (if any) and the error, but neither the email nor the birthdate

#### Scenario: Token in a URL
- **WHEN** a logged URL contains a token or code query parameter
- **THEN** its value is replaced by `[REDACTED]`

### Requirement: Structured technical logs
Server-side code (database functions excepted) SHALL write logs as single-line JSON with: timestamp, level (`debug`, `info`, `warn`, `error`), event name, request ID, user ID when known, and duration for requests. Production MUST NOT emit `debug` logs.

#### Scenario: Request log line
- **WHEN** a server action completes
- **THEN** one JSON line is written with its event name, request ID, user ID, status and duration

### Requirement: Error and crash tracking
The mobile app, the admin app and the server functions SHALL report unhandled errors and crashes to an error-tracking service hosted in the EU, tagged with release version and environment. IP addresses MUST NOT be stored, and only the user ID may be attached.

#### Scenario: Mobile crash
- **WHEN** the mobile app crashes on a player's phone
- **THEN** a crash report with the app version, the environment and the user ID (no other personal data) reaches the error-tracking service

### Requirement: Uptime monitoring
An external monitor SHALL check the back-office health endpoint and a backend health endpoint every 5 minutes. The health endpoints return only a status and version, never internal details.

#### Scenario: Backend down
- **WHEN** the backend health check fails twice in a row
- **THEN** the project owner receives an email alert

#### Scenario: Health endpoint content
- **WHEN** anyone calls a health endpoint
- **THEN** the response contains only the status and version

### Requirement: Alerting
The project owner SHALL receive email alerts for downtime, error spikes and new error types. Admins and the project owner SHALL also be alerted, by email and in the back-office, for these security events:
- PIN or staff-device lockouts
- a request from a revoked staff device
- 5 or more failed staff/admin sign-ins on one account within 15 minutes
- a factor reset
- an audit chain failure

#### Scenario: Revoked device used
- **WHEN** a revoked staff device sends a request
- **THEN** the request is rejected and admins and the project owner are alerted

### Requirement: Log access
Only admins SHALL read the audit and security log through the back-office. Access to the error-tracking and hosting dashboards is limited to named project maintainers, each with MFA enabled on those services.

#### Scenario: Player reads logs
- **WHEN** a player or staff member requests audit or security entries through the API
- **THEN** no data is returned
