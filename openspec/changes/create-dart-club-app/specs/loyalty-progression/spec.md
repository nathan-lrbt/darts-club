# Spec Delta

## Purpose

Defines the 1205 loyalty program: admin-configurable levels and objectives (by default 5 levels of 10 objectives), how objective progress is tracked and validated with minimal staff effort, and how players advance through levels. There are no points.

## ADDED Requirements

### Requirement: Levels
The system SHALL have an ordered list of loyalty levels. Each level has a name and tagline in each language, a badge image, an ordered list of objectives and an unlock threshold. The threshold is the number of its objectives a player must complete to unlock the next level, and it cannot exceed the level's active objectives. The defaults are seeded as described below.

#### Scenario: Seeded levels
- **WHEN** the system is first installed
- **THEN** 5 levels exist (01 Rookie, 02 Challenger, 03 Player, 04 Pro, 05 Legend), each with 10 objectives from the catalog below and an unlock threshold of 10

### Requirement: Admin-managed level structure
An admin SHALL be able to add, rename, reorder and remove levels, change each level's number of objectives and unlock threshold, and edit names, taglines and badges. Structural changes apply to every player immediately and are audited.

#### Scenario: Add a sixth level
- **WHEN** an admin adds a level "06 Hall of Fame" after Legend with 5 objectives and a threshold of 5
- **THEN** players who had completed Legend's threshold unlock it immediately, and the others see it as locked

#### Scenario: Lower a threshold
- **WHEN** an admin lowers the Challenger threshold from 10 to 8
- **THEN** every Challenger with at least 8 completed Challenger objectives unlocks the next level immediately

#### Scenario: Threshold above objective count
- **WHEN** an admin sets a threshold of 12 on a level with 10 active objectives
- **THEN** the change is rejected

#### Scenario: Non-admin changes structure
- **WHEN** a staff member tries to add a level or change a threshold
- **THEN** the change is rejected

### Requirement: Removing a level
Removing a level SHALL require the admin to choose the level where players currently at the removed level are moved. Objective completions are kept in history, and rewards already granted are kept. A level cannot be removed if it is the only one.

#### Scenario: Remove reached level
- **WHEN** an admin removes level "Pro", which 12 players have reached, choosing "Player" as the target
- **THEN** those 12 players are placed at "Player", are re-evaluated against the next level, and keep their granted rewards

### Requirement: Objective definition
Each objective SHALL have: title and description in each language, a level, a position, a kind (`one_off` or `counter` with a target value), a validation mode (`automatic`, `self_declared`, `witnessed` or `staff`), and for automatic objectives a metric that the system computes. Admins can create, edit, reorder and deactivate objectives.

#### Scenario: Counter objective display
- **WHEN** a player views "Hit 20 triples" with 7 triples recorded
- **THEN** the objective shows a progress bar at 7/20

### Requirement: Automatic metrics
The system SHALL compute automatic objective metrics from recorded events. Each metric can be cumulative from account creation (the default) or counted only since the objective's level was unlocked; this is set per objective.

#### Scenario: Supported metrics
- **WHEN** an admin configures an automatic objective
- **THEN** they can choose among these metrics:
- `account_created`, `visits`, `games_played`, `play_minutes`
- `traditional_lane_played`, `electronic_lane_played`, `both_lane_types_played`
- `best_round_at_least(N)`, `rounds_at_least(N)`, `triples`, `doubles`, `good_round_streak(N, length)`
- `personal_best_beaten`, `training_sessions_completed`
- `tournaments_entered`, `tournament_matches_won`, `tournament_final_reached`
- `friend_referred`, `club_challenge_completed`, `level_objectives_completed`

#### Scenario: Automatic completion
- **WHEN** a player's recorded triples reach 20 and "Hit 20 triples" is an automatic counter objective in their current or a completed level
- **THEN** the objective is marked complete with source `automatic` and the player is notified

### Requirement: Self-declared validation
For `self_declared` objectives the player SHALL tap "I did it". The claim is accepted immediately, subject to the daily claim limit (default 3 per player per day). It is recorded with source `self_declared` and remains revocable by an admin.

#### Scenario: Claim limit
- **WHEN** a player makes a 4th self-declared claim in one day with the limit set to 3
- **THEN** the claim is refused with "come back tomorrow"

### Requirement: Witnessed validation
For `witnessed` objectives the player SHALL request validation, and another player SHALL confirm by scanning the claimant's QR code. The witness must be checked in on the same visit day and must not be the claimant. A player can witness at most 5 claims per day. The claim expires if not witnessed within 15 minutes.

#### Scenario: Successful witness
- **WHEN** a checked-in witness scans the claimant's QR for a pending "Reach 100 in one round" claim and confirms
- **THEN** the objective is completed with source `witnessed` and both the witness and the claimant are recorded

#### Scenario: Witness not checked in
- **WHEN** a player not checked in today tries to witness a claim
- **THEN** the confirmation is refused

### Requirement: Staff validation
For `staff` objectives, staff SHALL scan the player's QR code in the back-office, see the player's validatable staff objectives, and mark one complete. For counters, staff can instead increment progress.

#### Scenario: Staff validates Legend title
- **WHEN** staff scan a Legend player's QR and validate "Unlock the 1205 Legend title"
- **THEN** the objective is completed with source `staff` and the staff member recorded

#### Scenario: Player calls staff validation
- **WHEN** a player calls the staff validation or counter increment function for their own account
- **THEN** the call is rejected and progress is unchanged

### Requirement: Any objective can be validated by staff
Staff SHALL be able to complete any objective, whatever its validation mode, as an override, and the override is recorded in the audit log. This covers cases where automation failed.

#### Scenario: Override
- **WHEN** staff complete an automatic objective manually
- **THEN** it is marked complete with source `staff_override` and audited

### Requirement: Level unlocking
A player SHALL start at level 1. When the number of completed objectives in their current level reaches the unlock threshold, the next level unlocks, the player is notified, and level rewards are granted (see loyalty-rewards).

#### Scenario: Level up
- **WHEN** a Rookie completes their 10th Rookie objective with the threshold at 10
- **THEN** the player becomes Challenger and receives the Challenger unlock notification

### Requirement: Validation restricted to unlocked levels
Players SHALL be able to see objectives of every level. Only objectives in unlocked levels can be completed. Automatic counters for locked levels keep accumulating, and those objectives complete immediately when their level unlocks if their target is already met.

#### Scenario: Locked level objective already met
- **WHEN** a Rookie with 120 triples recorded unlocks Challenger, whose objective is "Hit 5 triples"
- **THEN** that Challenger objective is completed immediately on unlock

#### Scenario: Claim on locked level
- **WHEN** a Rookie tries to self-declare a Pro objective
- **THEN** the claim is refused because the level is locked

### Requirement: Revocation
An admin SHALL be able to revoke a completed objective with a reason, visible to the player. If revocation drops the completed count below the threshold, the player keeps their current level but no new level unlocks until the threshold is met again. Rewards already redeemed are not reversed.

#### Scenario: Revoke suspicious claim
- **WHEN** an admin revokes a self-declared objective with reason "not confirmed"
- **THEN** the objective returns to not completed and the player sees the reason

#### Scenario: Staff tries to revoke
- **WHEN** a staff member, or an enrolled staff device, tries to revoke an objective
- **THEN** the call is rejected, because revocation is admin-only

### Requirement: Suspicious activity review
The system SHALL flag for admin review: players exceeding plausibility limits, games flagged by game-scoring, unusually fast progress (more than 10 objectives in one day), and pairs of players who repeatedly witness each other (more than 10 times in 30 days). Flagging does not block anything.

#### Scenario: Flag raised
- **WHEN** two players witness each other's claims 11 times in 30 days
- **THEN** a review item appears in the admin console

### Requirement: Progress overview
The app home screen SHALL show the current level, objectives completed out of the current total of active objectives (e.g. 12/50 with the defaults), progress in the current level, and the next suggested objective (the incomplete objective in the current level with the highest progress ratio).

#### Scenario: Home overview
- **WHEN** a Challenger with 12 objectives completed opens the app
- **THEN** the home shows "Level 02 – Challenger", "12/50" (with the default catalog) and their next suggested objective

### Requirement: Seed objective catalog
The system SHALL be seeded with the following catalog (mode in brackets: A automatic, S self-declared, W witnessed, St staff), which the admin can edit afterwards.

**01 Rookie**: Create your 1205 account [A]; First visit [A]; Play your first game [A]; Score 20+ three times [A]; Hit the board 10 times [S]; Play 30 minutes [A]; Try a traditional lane [A]; Try an electronic lane [A]; Second visit [A]; Complete a first training session [A].

**02 Challenger**: Play 5 games [A]; 3 visits [A]; Score 40 in one round [A]; Score 60+ three times [A]; Hit 5 triples [A]; Hit 3 doubles [A]; Play 2 hours in total [A]; Invite a friend who signs up and visits [A]; Take part in a club challenge [A]; 3 good rounds (40+) in a row [A].

**03 Player**: Play 20 games [A]; 5 visits [A]; Score 80 in one round [W]; Hit 10 triples [A]; Hit 5 doubles [A]; 3 rounds of 60+ [A]; Play on both lane types [A]; Enter a tournament [A]; Complete 5 training sessions [A]; Beat your personal best [A].

**04 Pro**: Play 50 games [A]; 10 visits [A]; Score 100 in one round [W]; Hit 20 triples [A]; Hit 10 doubles [A]; 5 rounds of 80+ [A]; Enter 3 tournaments [A]; Win a tournament match [A]; Complete 10 training sessions [A]; Beat your personal best twice [A].

**05 Legend**: Play 100 games [A]; 20 visits [A]; Score 120 in one round [W]; Hit 50 triples [A]; Hit 20 doubles [A]; 10 rounds of 100+ [A]; Enter 10 tournaments [A]; Reach a tournament final [A]; Complete 25 training sessions [A]; Unlock the 1205 Legend title [St].

Skill objectives counted from electronic-lane summaries rely on self-reported data. The `best_round_at_least` objectives from level 03 upward are witnessed so that the most prestigious milestones have a second person confirming them.

#### Scenario: Catalog count
- **WHEN** the seed data is loaded
- **THEN** each of the 5 default levels has exactly 10 active objectives

### Requirement: Interim validation modes
Until game scoring, training, tournaments and referrals exist, the seeded automatic objectives that depend on them SHALL use manual modes, so that players can progress through every level. Visits and account creation stay automatic. Each objective returns to its catalog mode when its feature is delivered.

#### Scenario: Score feats are witnessed
- **WHEN** a player opens "Score 20+ three times" or "Hit 5 triples" before game scoring exists
- **THEN** it offers a witness request, and each confirmed witness adds one to the counter

#### Scenario: Games, lanes and play time are self-declared
- **WHEN** a player taps "I did it" on "Play your first game" or "Play 30 minutes"
- **THEN** the objective completes, within the daily self-declared limit, and play time needs a single claim rather than one per minute

#### Scenario: Training, tournaments, challenges and referrals need staff
- **WHEN** a player opens "Complete a first training session"
- **THEN** it says staff validate it, and a staff member completes it from the player's card
