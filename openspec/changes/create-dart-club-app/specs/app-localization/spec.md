# Spec Delta

## Purpose

Makes the player app, emails and editable content available in French and English for Geneva's mixed local and international clientele, with French as the reference language.

## ADDED Requirements

### Requirement: Supported languages
The player app, the transactional emails and the push notifications SHALL be available in French (`fr-CH`, the default) and English (`en`). The back-office SHALL be available in French, with English optional.

#### Scenario: Default language
- **WHEN** a new user's device is set to German
- **THEN** the app is shown in French

#### Scenario: Device in English
- **WHEN** a new user's device is set to English
- **THEN** the app is shown in English

### Requirement: Language preference
Players SHALL be able to choose their language in their account settings. The choice is stored on the account and used for emails and push notifications.

#### Scenario: Switch to English
- **WHEN** a player switches their language to English
- **THEN** the app interface and subsequent emails and pushes are in English

### Requirement: Translatable content
All admin-editable player-facing content SHALL have a French field (required) and an English field (optional). This covers level names, objectives, rewards, exercises, challenges, tournament rules, news and broadcasts. Wherever the English field is empty, French is shown.

#### Scenario: Missing translation
- **WHEN** an objective has no English title and the player uses English
- **THEN** the French title is shown

#### Scenario: Non-admin edits a translation
- **WHEN** a player or staff member tries to change the English title of an objective
- **THEN** the change is rejected

### Requirement: Swiss formats
Dates, times and amounts SHALL use Swiss conventions in both languages: 24-hour time, `dd.MM.yyyy` dates in French, and amounts as `CHF 1'234.50`. All times are in Europe/Zurich.

#### Scenario: Price format
- **WHEN** a price of 1234.5 is displayed
- **THEN** it is shown as "CHF 1'234.50"
