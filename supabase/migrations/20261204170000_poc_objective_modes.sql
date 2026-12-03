-- Interim validation modes for the POC (loyalty-progression "Seed objective catalog").
-- Game scoring (group 7), training (11) and tournaments (12) come after the POC, so
-- the automatic objectives counted from them could never progress and nobody could
-- leave level 1. Until those features exist (owner's decision, 2026-12-03):
--   * score feats are witnessed by another checked-in player;
--   * games played, lanes tried and play time are self-declared (daily cap applies);
--     play-time counters become one-off, since a claim adds one, not minutes;
--   * training, tournaments, club challenges and referrals are validated by staff.
-- Visits and account creation stay automatic. Only objectives still on their seeded
-- automatic metric change, so anything an admin has already edited is kept. Admins
-- switch them back to automatic once the features exist.

update public.objectives
set mode = 'witnessed', metric = null, metric_param = null, metric_length = null
where mode = 'automatic'
  and metric in ('rounds_at_least', 'best_round_at_least', 'good_round_streak',
                 'triples', 'doubles', 'personal_best_beaten');

update public.objectives
set mode = 'self_declared', metric = null
where mode = 'automatic'
  and metric in ('games_played', 'traditional_lane_played', 'electronic_lane_played',
                 'both_lane_types_played');

update public.objectives
set mode = 'self_declared', metric = null, kind = 'one_off', target = 1
where mode = 'automatic' and metric = 'play_minutes';

update public.objectives
set mode = 'staff', metric = null
where mode = 'automatic'
  and metric in ('training_sessions_completed', 'tournaments_entered',
                 'tournament_matches_won', 'tournament_final_reached',
                 'club_challenge_completed', 'friend_referred');
