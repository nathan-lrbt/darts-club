# Spec Delta

## Purpose

Describes the club's bookable resources, opening hours and every operating parameter, all editable by an admin without a developer, with sensible defaults.

## ADDED Requirements

### Requirement: Bookable resources
The system SHALL manage resources of three types: `electronic_lane`, `traditional_lane` and `table`. Each resource has a name, a type, a minimum and maximum capacity, an active flag and a display order. An admin can create, edit and deactivate resources.

#### Scenario: Default resources
- **WHEN** the system is first installed
- **THEN** it contains 7 electronic lanes and 3 traditional lanes with capacity 2–8 players, and a set of tables that the admin can edit (seeded with 6 tables of 4 seats)

#### Scenario: Deactivated resource
- **WHEN** an admin deactivates a lane
- **THEN** it is no longer offered for new bookings, while existing bookings on it remain visible to staff with a warning

#### Scenario: Player tries to edit a resource
- **WHEN** a player calls the API to change a lane's capacity
- **THEN** the call is rejected

### Requirement: Opening hours
The system SHALL store weekly opening hours per weekday (several ranges allowed, including closing after midnight) and dated exceptions (closures or special hours). All times SHALL be interpreted in the Europe/Zurich timezone.

#### Scenario: Closed day
- **WHEN** an admin marks 25 December as closed
- **THEN** no booking slot is offered on that date and check-in is refused that day

#### Scenario: Past-midnight closing
- **WHEN** Friday hours are 17:00–02:00
- **THEN** slots starting up to the latest start that fits before 02:00 Saturday are offered for Friday

### Requirement: Editable operating parameters
The system SHALL expose every operating parameter in an admin settings page, each with a default value and validation. A change takes effect immediately for subsequent actions.

#### Scenario: Default values
- **WHEN** the system is first installed
- **THEN** the parameters have these defaults:

| Parameter | Default |
| --- | --- |
| Booking slot grid | 30 min |
| Allowed booking durations | 60, 90, 120 min |
| Maximum booking horizon | 30 days |
| Minimum booking notice | 1 h |
| Free cancellation cutoff | 2 h before start |
| No-show grace period | 15 min |
| No-show threshold before booking restriction | 3 in 90 days |
| Booking restriction duration | 30 days |
| Maximum active future bookings per player | 3 |
| Minimum account age | 16 |
| Minimum age, fermented alcohol | 16 |
| Minimum age, distilled alcohol | 18 |
| Check-in QR rotation interval | 60 s |
| Player QR validity | 120 s |
| Visits counted per day | 1 |
| Objectives required to unlock the next level | 10 |
| Self-declared objective claims per player per day | 3 |
| Reminder lead time | 3 h |
| Electronic lane price display | CHF 1 / person / 5 min |
| Traditional lane price display | CHF 35 / 45 / 55 for 60 / 90 / 120 min |
| Default tournament fee | CHF 40 / player |

#### Scenario: Parameter change applies
- **WHEN** an admin changes the free cancellation cutoff from 2 h to 4 h
- **THEN** a player trying to cancel 3 h before start is shown that the cancellation is late

#### Scenario: Invalid value
- **WHEN** an admin enters a negative booking horizon
- **THEN** the value is rejected with a validation message

#### Scenario: Staff tries to change a parameter
- **WHEN** a staff member, or an enrolled staff device, submits a change to the cancellation cutoff
- **THEN** the change is rejected and the value is unchanged

#### Scenario: Player reads settings
- **WHEN** a player reads the settings
- **THEN** only the values players need are returned (opening hours, booking durations, displayed prices), never internal thresholds such as fraud limits

### Requirement: Price information display
The system SHALL display lane prices as information only, since payment is made on site. Prices are configurable per resource type and duration.

#### Scenario: Booking summary shows price
- **WHEN** a player selects a traditional lane for 90 minutes
- **THEN** the summary shows "CHF 45 — paid on site"

### Requirement: Configuration change audit
Every change to resources, opening hours or parameters SHALL be recorded in the audit log with author, timestamp, old value and new value.

#### Scenario: Audit entry
- **WHEN** an admin edits a parameter
- **THEN** an audit entry is created with the old and new values
