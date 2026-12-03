# Spec Delta

## Purpose

Keeps players informed through transactional emails and basic push notifications (bookings, progression, tournaments, witness requests, club broadcasts), in their language and according to their preferences.

## ADDED Requirements

### Requirement: Transactional emails
The system SHALL send emails in the player's language for:
- account verification, password reset and email change
- booking confirmation, modification and cancellation (including cancellations by the club)
- data export ready
- account deletion confirmation

These emails cannot be disabled.

#### Scenario: Booking cancelled by club
- **WHEN** staff cancel a player's booking
- **THEN** the player receives an email explaining the cancellation

### Requirement: Push notifications
The mobile app SHALL ask for push permission after the first sign-in and register the device token. The system SHALL send push notifications for:
- booking reminders
- objective completed and level unlocked
- reward granted and reward expiring soon
- witness request received (when a player near the claimant asks them to scan)
- tournament partner invitation, waiting-list promotion and next match ready
- new club challenge
- admin broadcasts

#### Scenario: Level unlocked push
- **WHEN** a player unlocks a level
- **THEN** a push notification is sent and tapping it opens the loyalty screen

#### Scenario: Push disabled at OS level
- **WHEN** a player has denied push permission
- **THEN** nothing is sent by push and the information remains available in the in-app notification list

### Requirement: In-app notification list
The app SHALL keep a list of the player's notifications from the last 90 days, with read/unread state.

#### Scenario: Unread badge
- **WHEN** a player has 2 unread notifications
- **THEN** a badge with 2 is shown on the notification icon

#### Scenario: Another player's notifications
- **WHEN** a player requests another player's notifications through the API
- **THEN** no data is returned

### Requirement: Notification preferences
Players SHALL be able to switch push on or off per category: bookings, progression and rewards, tournaments, club news and broadcasts. Marketing broadcasts MUST be off by default, so players opt in to them.

#### Scenario: Opted out of news
- **WHEN** a player disabled "club news" and an admin sends a broadcast
- **THEN** that player receives no push but sees the item in the app

### Requirement: Admin broadcast
An admin SHALL be able to send a broadcast (title and body in each language, optional link to a screen in the app) to all players who opted in to that category, either immediately or at a scheduled time. Broadcasts cannot target segments of players in this version.

#### Scenario: Scheduled broadcast
- **WHEN** an admin schedules a broadcast for Friday 17:00
- **THEN** opted-in players receive it at Friday 17:00 Europe/Zurich

#### Scenario: Non-admin broadcast
- **WHEN** a player or staff member tries to send or schedule a broadcast
- **THEN** the call is rejected and nothing is sent

### Requirement: Delivery robustness
Failed push deliveries SHALL be retried once. Device tokens reported as invalid MUST be removed. Email sending failures MUST be logged and visible to admins.

#### Scenario: Invalid token
- **WHEN** the push service reports a token as unregistered
- **THEN** the token is deleted
