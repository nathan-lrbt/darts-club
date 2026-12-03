# Spec Delta

## Purpose

Runs the club's weekly doubles tournaments end to end in the app: publication, team registration, main and consolation brackets, result entry and feeding tournament objectives.

## ADDED Requirements

### Requirement: Tournament creation
An admin SHALL create a tournament with a name, date, start and expected end time, the lanes it uses, settings and rules text in each language. The lanes are blocked automatically for that time range. The entry fee is displayed for information and paid on site.

#### Scenario: Default tournament settings
- **WHEN** an admin creates a tournament without changing the settings
- **THEN** it uses these defaults:
  - team size 2, maximum 16 teams
  - fee CHF 40 per player
  - 6 games per match (configurable as best-of-N or a fixed number of games)
  - 3rd-place match enabled
  - consolation bracket enabled

#### Scenario: Lanes blocked
- **WHEN** a tournament using lanes E1–E7 from 19:00 to 23:00 is created
- **THEN** those lanes are unavailable for booking in that range

#### Scenario: Non-admin creates a tournament
- **WHEN** a player or staff member tries to create a tournament
- **THEN** the change is rejected

### Requirement: Recurring tournaments
An admin SHALL be able to define a weekly template from which tournaments are generated automatically on a rolling 4-week horizon.

#### Scenario: Weekly template
- **WHEN** an admin creates a template for Tuesdays, Thursdays and Sundays at 19:00
- **THEN** tournaments are generated for the next 4 weeks on those days with the template settings, and the lanes are blocked

### Requirement: Tournament listing
Players SHALL see upcoming tournaments with date, time, format, fee, places left and registration status, and past tournaments with their final standings.

#### Scenario: Places left
- **WHEN** 13 of 16 teams are registered
- **THEN** the tournament shows "3 places left"

### Requirement: Team registration
A player (the captain) SHALL register a team before the deadline by giving a team name and a partner. The partner is either an app player invited by nickname or QR scan, or a guest entered by name. An invited app partner must accept within 48 hours or before the deadline, whichever is sooner; until then the team is `pending`. A team with a guest partner is `confirmed` immediately. A player can belong to only one team per tournament.

#### Scenario: Partner accepts
- **WHEN** the invited partner accepts in the app
- **THEN** the team becomes `confirmed`

#### Scenario: Partner declines
- **WHEN** the invited partner declines
- **THEN** the captain is notified and can invite someone else or enter a guest

#### Scenario: Full tournament
- **WHEN** a captain tries to register when all places are taken by confirmed or pending teams
- **THEN** the team is added to a waiting list and promoted automatically if a place frees up

### Requirement: Withdrawal
A captain SHALL be able to withdraw the team before the registration deadline. After the deadline only staff can withdraw a team.

#### Scenario: Withdraw
- **WHEN** a captain withdraws before the deadline
- **THEN** the place is freed and the first team on the waiting list is promoted and notified

#### Scenario: Withdraw another team
- **WHEN** a player who is not the captain tries to withdraw a team
- **THEN** the call is rejected

### Requirement: Check-in and seeding
On tournament day staff SHALL mark teams as present. When staff start the tournament, the system SHALL generate the main bracket from the present teams, using a seeding order chosen by the admin: random (default) or manual. Brackets are sized to the next power of two, with byes given to the top seeds.

#### Scenario: 13 teams
- **WHEN** 13 teams are present and the tournament is started
- **THEN** a 16-slot main bracket is generated with 3 byes, which advance automatically

### Requirement: Main bracket
The main bracket SHALL be single elimination through to the final, from the round of 16 when there are 16 slots (or from the first round needed for the slot count). When enabled, a 3rd-place match is played between the semi-final losers.

#### Scenario: Semi-final losers
- **WHEN** both semi-finals have results
- **THEN** the final and the 3rd-place match are created with the right teams

### Requirement: Consolation bracket
When enabled, teams eliminated before the main semi-finals SHALL enter a single-elimination consolation bracket. Round-of-16 losers first play a qualifying round. Its winners then meet the main quarter-final losers in the consolation quarter-finals, followed by semi-finals and a final. Empty slots become byes.

#### Scenario: Full 16-team tournament
- **WHEN** a 16-team tournament has completed its round of 16
- **THEN** the 8 losers are paired in 4 consolation qualifying matches, whose 4 winners will meet the 4 main quarter-final losers in the consolation quarter-finals

#### Scenario: Consolation placement
- **WHEN** a team loses in the main quarter-finals
- **THEN** it is placed in its reserved consolation quarter-final slot and notified

### Requirement: Match assignment and results
Each match SHALL be shown with its two teams, its round and an assigned lane, which staff can change. Staff enter the result as games won by each team according to the match format. The winner advances automatically. A result can be corrected only while no later match that depends on it has a result.

#### Scenario: Result entry
- **WHEN** staff enter 4–2 for a quarter-final
- **THEN** the winning team advances to the semi-final and the losing team goes to consolation if eligible

#### Scenario: Correction locked
- **WHEN** staff try to correct a quarter-final whose semi-final already has a result
- **THEN** the correction is refused until the later result is cleared

#### Scenario: Player enters a result
- **WHEN** a player calls the result-entry function for their own match
- **THEN** the call is rejected

### Requirement: Live bracket view
Players SHALL see the main and consolation brackets update in near real time (within 10 seconds) in the app, including their own team's next match and lane.

#### Scenario: Next match notification
- **WHEN** a team's next match is ready
- **THEN** both players with app accounts get a push "Your match: lane E4"

### Requirement: Objective feed
When the tournament finishes, the system SHALL credit each app player for `tournaments_entered`, each match their team won (`tournament_matches_won`, byes excluded) and reaching the main final (`tournament_final_reached`). Guest partners get no credit.

#### Scenario: Credit after final
- **WHEN** a tournament is finished
- **THEN** each app player who took part has their tournament metrics updated

### Requirement: Cancellation
An admin SHALL be able to cancel a tournament. All registered players are notified and the lane blocks are removed.

#### Scenario: Cancelled tournament
- **WHEN** an admin cancels next Tuesday's tournament
- **THEN** registered players are notified and the lanes become bookable again
