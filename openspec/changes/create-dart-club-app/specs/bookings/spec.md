# Spec Delta

## Purpose

Lets players book an electronic lane, a traditional lane or a table from the app, for free with payment on site, and gives staff a calendar to manage bookings, blocks and no-shows.

## ADDED Requirements

### Requirement: Availability search
The player SHALL choose a resource type, a date, a number of people and a duration, and the app SHALL show the start times available on the configured slot grid. A start time is available when at least one active resource of that type has enough capacity and is free for the whole duration, within opening hours and the booking horizon, and respecting the minimum notice.

#### Scenario: Available slots
- **WHEN** a player searches traditional lanes for 4 people, 90 minutes, next Friday
- **THEN** the app lists the start times when at least one traditional lane is free for 90 minutes

#### Scenario: Party too large
- **WHEN** a player searches a lane for 10 people and lane capacity is at most 8
- **THEN** the app explains the maximum and suggests booking several lanes by contacting the club

### Requirement: Resource choice
When several resources are free, the system SHALL let the player pick a specific lane or table, or else assign one automatically (the lowest display order among those free).

#### Scenario: Specific lane
- **WHEN** a player chooses lane E3 for an available slot
- **THEN** the booking is created on lane E3

### Requirement: Create booking
Booking creation SHALL be atomic: two players can never hold overlapping bookings on the same resource. A player cannot exceed the maximum number of active future bookings (default 3). A booking stores player, resource, start, end, party size, optional note, and status (`confirmed`, `arrived`, `completed`, `cancelled`, `no_show`).

#### Scenario: Race on last slot
- **WHEN** two players submit a booking for the same lane and time at the same moment
- **THEN** exactly one succeeds and the other is told the slot is no longer available, with alternatives

#### Scenario: Booking limit
- **WHEN** a player with 3 active future bookings tries to book again
- **THEN** the booking is refused with the limit explained

### Requirement: Booking confirmation
After creation, the system SHALL show a confirmation in the app and send a confirmation email with date, time, resource, party size, indicative price "paid on site", and links to manage the booking.

#### Scenario: Confirmation email
- **WHEN** a booking is created
- **THEN** a confirmation email is sent in the player's language

### Requirement: Modify booking
The player SHALL be able to change the date, time, duration or party size of a confirmed booking until the free-cancellation cutoff, subject to availability. The modification is atomic: either the new slot is secured or the original is kept.

#### Scenario: Modify to unavailable slot
- **WHEN** a player tries to move a booking to a full slot
- **THEN** the change is refused and the original booking is unchanged

### Requirement: Cancel booking
The player SHALL be able to cancel a confirmed booking at any time before it starts. A cancellation after the free-cancellation cutoff (default 2 h before start) is recorded as a late cancellation and counts as half a no-show toward the restriction threshold.

#### Scenario: Free cancellation
- **WHEN** a player cancels 5 hours before start
- **THEN** the booking is cancelled with no penalty and a cancellation email is sent

#### Scenario: Late cancellation
- **WHEN** a player cancels 1 hour before start with the cutoff at 2 h
- **THEN** the booking is cancelled and recorded as a late cancellation

#### Scenario: Cancel someone else's booking
- **WHEN** a player calls the cancel function on another player's booking
- **THEN** the call is rejected and the booking is unchanged

### Requirement: No-show handling
A booking not marked `arrived` within the grace period after start (default 15 min) SHALL be flagged as a no-show candidate on the staff calendar. Staff can confirm it as a no-show or mark the player as arrived. No-show candidates that nobody handles are automatically confirmed as no-shows at closing time.

#### Scenario: Automatic no-show
- **WHEN** a booking was never marked arrived and the club closes
- **THEN** its status becomes `no_show`

### Requirement: Booking restriction
When a player reaches the no-show threshold (default 3 in 90 days, late cancellations counting 0.5), the system SHALL block new bookings for the restriction duration (default 30 days) and tell the player. An admin can lift the restriction.

#### Scenario: Restricted player
- **WHEN** a player with 3 no-shows in 90 days tries to book
- **THEN** booking is refused, showing the date the restriction ends

### Requirement: Reminders
The system SHALL send a push notification reminder before each booking (default 3 h before start) to players who enabled push.

#### Scenario: Reminder
- **WHEN** a booking starts in 3 hours
- **THEN** the player receives a reminder push

### Requirement: Booking history
Players SHALL see their upcoming and past bookings with their status.

#### Scenario: History
- **WHEN** a player opens "My bookings"
- **THEN** upcoming bookings are listed first, followed by past ones with their status

### Requirement: Staff calendar
The back-office SHALL show a day/week calendar with resources as columns, displaying bookings, blocks, tournaments and no-show candidates. Staff can create bookings for walk-ins or phone requests (linked to an account or under a guest name and phone), and can modify, cancel, mark arrived or mark no-show.

#### Scenario: Phone booking
- **WHEN** staff create a booking for a caller without an account
- **THEN** the booking is saved under the guest name and blocks the resource like any other booking

#### Scenario: Player reads the staff calendar
- **WHEN** a player requests the list of all bookings through the API
- **THEN** only their own bookings are returned; other players' names and phone numbers are never exposed

#### Scenario: Staff device action without PIN
- **WHEN** a booking change is sent from an enrolled staff device without a valid staff PIN
- **THEN** the change is rejected

### Requirement: Resource blocks
Staff SHALL be able to block one or more resources for a time range with a reason (maintenance, private event, tournament). Blocked ranges are unavailable for booking. If a block overlaps existing bookings, staff are warned and can choose to cancel those bookings, which notifies the affected players.

#### Scenario: Private event block
- **WHEN** staff block all lanes on Saturday 18:00–23:00 for a private event that overlaps 2 bookings and choose to cancel them
- **THEN** the 2 bookings are cancelled with a club-cancellation notice to the players, and the slots are unavailable

#### Scenario: Player creates a block
- **WHEN** a player calls the block function
- **THEN** the call is rejected
