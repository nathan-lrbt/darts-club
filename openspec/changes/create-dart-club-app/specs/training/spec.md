# Spec Delta

## Purpose

Gives players guided darts exercises they log themselves, with personal statistics and records, so they have a reason to practise and to come back. Training can happen at the club or at home.

## ADDED Requirements

### Requirement: Training modules
The app SHALL offer four modules:
1. **Precision**: hit a given segment, double or triple
2. **Doubles & checkouts**: finish from given values such as 40, 32, 24 or 16
3. **Scoring**: aim for rounds of 60, 80, 100 or 120+
4. **Club challenge**: a periodic challenge published by the admin

Each module contains exercises. Each exercise has a title and instructions in each language, a target, a number of attempts or rounds, and a success rule.

#### Scenario: Browse modules
- **WHEN** a player opens Training
- **THEN** the four modules are listed with their exercises and the player's best result per exercise

### Requirement: Seeded exercises
The system SHALL be seeded with at least 3 exercises per module:
- Precision: "Around the clock", "20 doubles", "Triple 20 × 30 darts"
- Doubles & checkouts: "Checkout 40", "Doubles ladder 40-32-24-16", "Bull finish"
- Scoring: "10 rounds on T20", "60+ challenge", "100+ hunt"

Admins can add, edit and deactivate exercises.

#### Scenario: Seed present
- **WHEN** the system is first installed
- **THEN** each module contains its seeded exercises

### Requirement: Guided session logging
The player SHALL run an exercise in a guided screen and enter results as they throw: hit/miss per dart, or score per round, depending on the exercise. The screen shows the live success rate. Sessions can be completed or abandoned; abandoned sessions are not counted. Training sessions do not require check-in.

#### Scenario: Complete session
- **WHEN** a player completes "Checkout 40" with 6 successes in 15 attempts
- **THEN** a session is saved with date, duration, exercise, attempts 15, successes 6, success rate 40 % and best score

#### Scenario: Abandoned session
- **WHEN** a player quits mid-exercise and confirms abandon
- **THEN** the session is not counted in statistics or objectives

### Requirement: Session data
Each completed session SHALL store: date, duration, exercise and module, attempts, successes, success rate, best score (when relevant) and whether it was done at the club (checked in that day) or elsewhere.

#### Scenario: Location flag
- **WHEN** a checked-in player completes a session
- **THEN** the session is marked as done at the club

#### Scenario: Another player's sessions
- **WHEN** a player requests another player's training sessions through the API
- **THEN** no data is returned

### Requirement: Personal statistics and records
The app SHALL show per-exercise history: a chart of success rate over time, personal record, average of the last 5 sessions compared with the previous 5, and totals (sessions, training time).

#### Scenario: New record
- **WHEN** a session beats the player's best success rate on that exercise
- **THEN** the app celebrates the new record and updates it

### Requirement: Objective feed
Completed sessions SHALL count toward the `training_sessions_completed` metric used by loyalty objectives. Only sessions of at least 5 minutes count, and at most 5 sessions per day.

#### Scenario: Training objective progress
- **WHEN** a player completes their 5th valid session
- **THEN** "Complete 5 training sessions" is completed if its level is unlocked

### Requirement: Club challenge
An admin SHALL be able to publish a club challenge: an exercise, a start and end date, a success threshold and optional rewards. Players who meet the threshold during the period complete the challenge, which counts for the `club_challenge_completed` metric and grants the attached rewards. If the challenge requires presence at the club, only sessions done at the club count.

#### Scenario: Challenge completed
- **WHEN** a player achieves the threshold of this week's challenge during the challenge period
- **THEN** the challenge is marked completed for them and attached rewards are granted

#### Scenario: Challenge ended
- **WHEN** a player completes the exercise after the challenge end date
- **THEN** the session is recorded but does not complete the challenge

#### Scenario: Non-admin publishes a challenge
- **WHEN** a player or staff member tries to create a club challenge or an exercise
- **THEN** the change is rejected
