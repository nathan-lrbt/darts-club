# Spec Delta

## Purpose

Provides the web back-office that staff and admins use to run the club day to day and configure the app without a developer. It is optimized for quick actions on a tablet or phone at the bar.

## ADDED Requirements

### Requirement: Back-office access
The back-office SHALL be a web application that staff and admins can sign in to with their app credentials plus their authenticator code, or open from an enrolled staff device in staff-device mode (see account-security). Players who try to sign in are refused.

#### Scenario: Player tries back-office
- **WHEN** a player signs in to the back-office
- **THEN** access is refused

### Requirement: Scan-first player screen
The back-office SHALL open on a "Scan" action that uses the device camera to read a player QR code. On a valid scan it shows a player card with:
- nickname, name, avatar and age
- VIP status
- whether the player is checked in today
- the player's bookings for today
- available vouchers, with a redeem action
- staff-mode objectives they can validate
- pending witnessed claims
- buttons for manual check-in and counter increments

#### Scenario: Scan to card
- **WHEN** staff scan a valid player QR
- **THEN** the player card opens within 2 seconds

### Requirement: Member search and detail
Staff SHALL search members by name, nickname or email. Admins additionally see the full member detail page: profile, role, level, objective history with their validation sources, rewards, visits, bookings, no-show count, games, tournaments, and flags. Admins can suspend accounts, correct birthdates, grant rewards and lift booking restrictions from it.

#### Scenario: Search
- **WHEN** staff search "dupont"
- **THEN** matching members are listed with nickname, level and today's check-in status

### Requirement: Configuration pages
Admins SHALL have pages to manage:
- venue settings, resources and opening hours
- levels, objectives and rewards
- training exercises and club challenges
- tournaments and templates
- news and broadcasts
- roles
- registered check-in display devices and enrolled staff devices
- staff second-factor resets

#### Scenario: Edit objective
- **WHEN** an admin changes "Hit 20 triples" to target 25
- **THEN** the change applies to all players who have not yet completed it, and those who already completed it keep it

### Requirement: Review queue
Admins SHALL see a review queue of flagged items (plausibility, fast progress, mutual witnessing, flagged games). Each item can be dismissed or acted on (revoke objective, exclude game, suspend account).

#### Scenario: Exclude flagged game
- **WHEN** an admin excludes a flagged game
- **THEN** its statistics are removed from the player's counters, and any objective that is no longer met is revoked with an automatic reason

### Requirement: Statistics dashboard
Admins SHALL see a dashboard over a selectable period with:
- active players and new sign-ups
- visits per day and per weekday
- bookings by resource type, occupancy rate, cancellations and no-shows
- players per level and objective completion rates
- rewards granted and redeemed
- tournament participation

All figures can be exported as CSV.

#### Scenario: Occupancy
- **WHEN** an admin selects last month
- **THEN** the dashboard shows booked hours divided by available hours, per resource type

#### Scenario: Staff opens the dashboard
- **WHEN** a staff member or an enrolled staff device opens the statistics dashboard or requests a CSV export
- **THEN** access is denied

### Requirement: Audit log
The system SHALL record every staff and admin action that changes data (validations, overrides, redemptions, booking changes, blocks, results, configuration changes, role changes, suspensions, revocations) with author, timestamp, target and before/after values. Only admins can view the log. Protection and retention follow the observability spec.

#### Scenario: Audit of redemption
- **WHEN** staff redeem a voucher
- **THEN** an audit entry records the staff member, the player, the voucher and the time

#### Scenario: Staff reads the audit log
- **WHEN** a staff member requests audit entries through the API
- **THEN** no data is returned

### Requirement: Responsive layout
The back-office MUST be usable on a tablet (≥ 768 px) and on a phone (≥ 360 px) for the scan, calendar and tournament-result screens. The configuration screens target desktop and tablet.

#### Scenario: Phone scan
- **WHEN** staff open the scan screen on a phone
- **THEN** the camera and player card are usable without horizontal scrolling
