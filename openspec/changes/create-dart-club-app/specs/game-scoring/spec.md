# Spec Delta

## Purpose

Records the games players play at the club, scored turn by turn in the app on traditional lanes or entered as summary results for electronic lanes, so play statistics and skill objectives can be computed automatically.

## ADDED Requirements

### Requirement: Start a game
A checked-in player SHALL be able to start a game by choosing a lane (preselected when started from a lane code), a game type and participants. Participants can be app players added by scanning their QR code or searching their nickname, or guests entered by name only. Games can be started only on the visit day the player is checked in.

#### Scenario: Game with app players and a guest
- **WHEN** a player starts a 501 game on lane T1 with one app player and one guest
- **THEN** a game is created linking both app players and the guest name to lane T1

#### Scenario: Not checked in
- **WHEN** a player who is not checked in tries to start a game
- **THEN** the app requires check-in first

#### Scenario: Unverified or anonymous caller
- **WHEN** an unauthenticated caller or a player whose new-device verification is pending tries to start a game
- **THEN** the call is rejected

### Requirement: Supported game types
The in-app scoreboard SHALL support at least: X01 (301 / 501, double-out optional), Cricket and Free scoring (rounds of 3 darts, totals only). Game types are fixed in code; whether each type is available is configured by the admin.

#### Scenario: 501 double-out bust
- **WHEN** a player with 32 remaining in a 501 double-out game scores 40
- **THEN** the turn is a bust and their remaining score stays at 32

### Requirement: Turn-by-turn scoring for traditional lanes
On traditional lanes, the app SHALL be the scoreboard. For each turn it records each of the 3 darts as segment and multiplier (single, double, triple, outer bull, bull or miss). It computes the remaining score, checkout suggestions for X01, and the winner. Corrections to the current and previous turn are allowed before the game ends.

#### Scenario: Dart entry
- **WHEN** a player enters T20, T20, S20 for a turn
- **THEN** the turn total is 140, 2 triples are recorded and remaining score is updated

#### Scenario: Correction
- **WHEN** a player edits the previous turn from S5 to S20
- **THEN** totals and statistics are recalculated

### Requirement: Summary result entry for electronic lanes
For games on electronic lanes, which score themselves, the player SHALL enter a summary when the game ends: game type, win/loss, best round score, count of rounds at 60+, 80+, 100+ and 120+ (and the 180 count), number of triples, number of doubles hit, and checkout value if any.

#### Scenario: Summary submitted
- **WHEN** a player submits an electronic lane summary with 4 triples and best round 100
- **THEN** the game is stored with source `self_reported_summary` and those values feed objective counters

### Requirement: Derived statistics
From each completed game the system SHALL derive per-player statistics: games played, play time, best round, rounds at 60+/80+/100+/120+, triples, doubles, checkouts, wins, lane types played. These feed objective counters and the player's stats screen.

#### Scenario: Personal best
- **WHEN** a player finishes a game with a best round higher than their previous personal best
- **THEN** their personal best is updated and the "beat personal best" objective counter increments

### Requirement: Plausibility limits
The system MUST reject any round score above 180, any dart value that is not valid, and summary values that are inconsistent (e.g. more 100+ rounds than rounds played). It MUST cap the number of games per player per visit day (default 30). Games exceeding these limits are flagged for admin review and do not count toward objectives.

#### Scenario: Impossible score
- **WHEN** a summary reports a best round of 200
- **THEN** submission is rejected

#### Scenario: Excessive games
- **WHEN** a player submits a 31st game on the same visit day
- **THEN** the game is saved but flagged and excluded from objective progress

### Requirement: Multi-player credit
Statistics SHALL be credited to every app player who took part in a game, but only once that player is checked in on that visit day. Guests get no credit.

#### Scenario: Partner not checked in
- **WHEN** a game includes an app player who did not check in that day
- **THEN** that player's statistics are held as pending and they are notified to check in

#### Scenario: Late check-in same day
- **WHEN** that player checks in later the same visit day
- **THEN** the pending statistics are credited to them

### Requirement: Game history
Players SHALL see a history of their games (date, lane, type, opponents' nicknames, result, key statistics).

#### Scenario: History view
- **WHEN** a player opens their game history
- **THEN** games are listed newest first with their key stats

#### Scenario: Another player's game history
- **WHEN** a player requests the game history of another player through the API
- **THEN** only games in which the requester took part are returned

#### Scenario: Edit a submitted game
- **WHEN** a player who did not create a game tries to modify its turns or summary
- **THEN** the modification is rejected
