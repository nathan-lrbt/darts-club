# Spec Delta

## Purpose

Lets players prove their presence at the club themselves, without staff, so visits, booking arrivals and on-lane games are recorded automatically and can feed loyalty objectives.

## ADDED Requirements

### Requirement: Rotating venue check-in code
The system SHALL provide a check-in display page, for a screen or tablet at the bar, that shows a QR code. The code encodes a signed token that changes at the configured interval (default 60 s) and is accepted only for a short grace period after it is replaced. The page MUST work only on devices registered by an admin.

#### Scenario: Display refresh
- **WHEN** the check-in page has been open for 60 seconds
- **THEN** a new QR code replaces the previous one

#### Scenario: Unregistered device
- **WHEN** someone opens the check-in page URL on an unregistered device
- **THEN** no QR code is shown

### Requirement: Player check-in
A signed-in player SHALL check in by scanning the venue QR code with the in-app scanner. A valid scan during opening hours records a visit. Only the configured number of visits per day counts (default 1); later scans the same day are accepted but do not add a visit.

#### Scenario: First check-in of the day
- **WHEN** a player scans a valid venue code during opening hours
- **THEN** a visit is recorded, visit-based objectives are updated, and the app confirms "Welcome to 1205!"

#### Scenario: Second scan same day
- **WHEN** the same player scans again the same day
- **THEN** no extra visit is counted and the app shows they are already checked in

#### Scenario: Stale or forged code
- **WHEN** a player scans a code that has expired beyond the grace period or has an invalid signature
- **THEN** check-in is refused with "scan the code on the screen at the bar"

#### Scenario: Outside opening hours
- **WHEN** a player scans a valid code while the club is closed
- **THEN** check-in is refused

### Requirement: Visit day boundary
A "visit day" SHALL be an opening day: check-ins after midnight but before closing time count toward the previous day's opening.

#### Scenario: After-midnight scan
- **WHEN** a player checked in at 21:00 Friday scans again at 00:30 Saturday before the 02:00 closing
- **THEN** no additional visit is counted

### Requirement: Booking arrival
When a player checks in and has a booking starting within the next 30 minutes or already in progress, the system SHALL mark that booking as `arrived`.

#### Scenario: Arrival marked
- **WHEN** a player with a 19:00 booking checks in at 18:50
- **THEN** the booking status becomes `arrived` and it cannot be marked no-show

### Requirement: Resource codes
Each lane and table SHALL have a static QR code (and optionally an NFC tag) identifying it. Scanning a resource code requires the player to be checked in that visit day. It opens the actions for that resource: starting a scored game on that lane (see game-scoring), or checking in if not yet done.

#### Scenario: Lane code without check-in
- **WHEN** a player who has not checked in today scans the code on lane T2
- **THEN** the app asks them to scan the venue check-in code first

#### Scenario: Lane code after check-in
- **WHEN** a checked-in player scans the code on lane T2
- **THEN** the app offers to start a game on lane T2 with the lane preselected

### Requirement: Address-independent resource codes
Resource codes SHALL be links on the app's configured public base address. The in-app scanner MUST also accept codes printed with any previously configured base address, so stickers keep working after a domain change.

#### Scenario: Sticker from previous address
- **WHEN** a player scans a lane sticker printed before the club switched to its own domain
- **THEN** the in-app scanner recognizes the lane as usual

### Requirement: Staff manual check-in
Staff SHALL be able to check a player in manually from the back-office (by scanning the player's QR code or searching by name) as a fallback when the venue screen is unavailable. Manual check-ins are recorded with the staff member as author.

#### Scenario: Screen offline
- **WHEN** staff check a player in manually
- **THEN** a visit is recorded exactly as with a self check-in, plus the staff author

#### Scenario: Player tries staff check-in
- **WHEN** a player calls the staff check-in function to check in another player
- **THEN** the call is rejected and no visit is recorded
