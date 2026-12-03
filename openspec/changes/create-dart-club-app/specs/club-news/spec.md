# Spec Delta

## Purpose

Lets the club publish news and highlight its challenges and events on the app home screen, so players have a reason to open the app even when they are not at the club.

## ADDED Requirements

### Requirement: News posts
An admin SHALL create news posts with a title and body in each language, an optional image, an optional link to a screen in the app (a tournament, a challenge, booking), a publication date and an optional expiry date. Posts can be saved as drafts, published now or scheduled.

#### Scenario: Scheduled post
- **WHEN** an admin schedules a post for Monday 09:00
- **THEN** it becomes visible to players at Monday 09:00 Europe/Zurich and not before

#### Scenario: Expired post
- **WHEN** a post's expiry date has passed
- **THEN** it is no longer shown on the home screen

#### Scenario: Player reads drafts
- **WHEN** a player requests news posts through the API
- **THEN** drafts and scheduled posts not yet published are never returned

#### Scenario: Non-admin publishes
- **WHEN** a player or staff member tries to create or edit a news post
- **THEN** the change is rejected

### Requirement: Home feed
The app home screen SHALL show, below the player's progress overview, the current club challenge (if any), the next upcoming tournament, and the latest published news posts, with newest first and pinned posts on top.

#### Scenario: Pinned post
- **WHEN** an admin pins a post about the opening party
- **THEN** it appears first in the news list

### Requirement: Language fallback
If a post has no translation in the player's language, the system SHALL show the French version.

#### Scenario: Missing English
- **WHEN** an English-language player views a post written only in French
- **THEN** the French text is shown
