# Spec Delta

## Purpose

Manages the rewards players earn through the loyalty program (badges, drinks, food, play time, tournament perks, VIP status), how they are granted and how staff redeem them while respecting Swiss alcohol age limits.

## ADDED Requirements

### Requirement: Reward catalog
The system SHALL keep a reward catalog. Each reward has:
- a title and description in each language
- a type: `badge`, `status` or `voucher`
- for vouchers, an alcohol category: `none`, `fermented` or `distilled`
- an optional validity period (in days after it is granted)
- an active flag

Admins can create, edit and deactivate rewards. A reward that has already been granted cannot be deleted, only deactivated; vouchers players already hold stay valid.

#### Scenario: Create voucher
- **WHEN** an admin creates "Free draught beer" with category `fermented` and validity 60 days
- **THEN** the reward is available to attach to levels or objectives

#### Scenario: Staff tries to create a reward
- **WHEN** a staff member tries to create or edit a reward
- **THEN** the change is rejected

### Requirement: Reward triggers
An admin SHALL be able to attach any number of rewards to a level unlock, to completing a specific objective or to a club challenge, and to detach them. Trigger changes apply only to unlocks that happen after the change. An admin can also grant a reward manually to a player, with a reason.

#### Scenario: Seeded level rewards
- **WHEN** the system is first installed
- **THEN** each level unlock grants rewards as follows:
  - Rookie: Rookie badge and one free soft drink
  - Challenger: Challenger badge and one free draught beer (fermented)
  - Player: Player badge and 30 minutes of free lane time
  - Pro: Pro badge and one free tournament entry
  - Legend: Legend badge and the "1205 VIP" status

#### Scenario: Change a level reward
- **WHEN** an admin replaces the Rookie free soft drink with a free sandwich
- **THEN** players who unlock Rookie afterwards receive the sandwich, and players who already received the soft drink keep it

#### Scenario: Manual grant
- **WHEN** an admin grants "Free sandwich" to a player with reason "birthday"
- **THEN** the voucher appears in that player's wallet

### Requirement: Player wallet
Players SHALL see their rewards in a wallet in the app, grouped into available, redeemed and expired. Badges and statuses are permanent and shown on the profile.

#### Scenario: Reward granted on level up
- **WHEN** a player unlocks Challenger
- **THEN** the Challenger badge appears on their profile and a "Free draught beer" voucher appears as available in their wallet

#### Scenario: Another player's wallet
- **WHEN** a player requests another player's wallet through the API
- **THEN** no data is returned

### Requirement: Alcohol age rules
The system SHALL compute the player's age from their birthdate on the day of redemption. A voucher in the `fermented` category is redeemable only if the player has reached the configured fermented-alcohol age (default 16). A voucher in the `distilled` category is redeemable only if the player has reached the configured distilled-alcohol age (default 18). An under-age player sees the voucher as "available from <date>", and its expiry is extended until 60 days after that date.

#### Scenario: 17-year-old with spirits voucher
- **WHEN** staff try to redeem a `distilled` voucher for a 17-year-old
- **THEN** the redemption is refused, stating the player is under 18

#### Scenario: 16-year-old with beer voucher
- **WHEN** staff redeem a `fermented` voucher for a 16-year-old
- **THEN** the redemption succeeds

### Requirement: ID check reminder
When staff redeem an alcohol voucher, the back-office SHALL show the age computed from the declared birthdate and a reminder to check ID when in doubt. Staff can refuse the redemption without consuming the voucher.

#### Scenario: Redemption screen
- **WHEN** staff open an alcohol voucher redemption
- **THEN** the screen shows the player's name, age, photo/avatar and an "ID check if in doubt" notice

### Requirement: Redemption by staff
Vouchers SHALL be redeemed only by staff. Staff scan the player's QR code, select an available voucher and confirm. Each voucher can be redeemed once. Redemption is recorded with timestamp and staff member, and the player sees it as redeemed immediately.

#### Scenario: Successful redemption
- **WHEN** staff redeem an available voucher
- **THEN** it moves to "redeemed" in the player's wallet

#### Scenario: Double redemption attempt
- **WHEN** two staff devices try to redeem the same voucher at the same time
- **THEN** exactly one succeeds and the other is told it was already redeemed

#### Scenario: Player self-redeems through the API
- **WHEN** a player calls the redemption function for their own voucher
- **THEN** the call is rejected and the voucher stays available

### Requirement: Expiry
Vouchers with a validity period SHALL expire at the end of their last valid day (Europe/Zurich), unless extended under the alcohol age rules. Expired vouchers cannot be redeemed. The player gets a reminder 7 days before expiry.

#### Scenario: Expired voucher
- **WHEN** staff try to redeem a voucher past its expiry
- **THEN** the redemption is refused

### Requirement: VIP status display
Players holding a `status` reward (e.g. "1205 VIP") SHALL have it shown on their profile and on the staff scan screen, so staff can apply any on-site benefits.

#### Scenario: VIP shown to staff
- **WHEN** staff scan a Legend player's QR
- **THEN** a "1205 VIP" marker is visible
