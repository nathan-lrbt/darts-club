-- Default loyalty catalog (task 8.6; loyalty-progression "Seed objective catalog").
-- 5 levels of 10 objectives, threshold 10 (setting loyalty.objectives_to_unlock).
-- Admins edit everything afterwards; this runs once, on an empty catalog.

do $$
declare
  lvl uuid;
  threshold int := coalesce(app.setting_int('loyalty.objectives_to_unlock'), 10);
begin
  if exists (select 1 from public.levels) then
    return;
  end if;

  insert into public.levels (position, name, tagline, unlock_threshold)
  values (1, jsonb_build_object('fr', '01 Rookie', 'en', '01 Rookie'), jsonb_build_object('fr', 'Les premières fléchettes', 'en', 'Your first darts'), threshold) returning id into lvl;
  insert into public.objectives (level_id, position, title, kind, target, mode, metric, metric_param, metric_length) values
    (lvl, 1, jsonb_build_object('fr', 'Créer votre compte 1205', 'en', 'Create your 1205 account'), 'one_off', 1, 'automatic', 'account_created', null, null),
    (lvl, 2, jsonb_build_object('fr', 'Première visite', 'en', 'First visit'), 'one_off', 1, 'automatic', 'visits', null, null),
    (lvl, 3, jsonb_build_object('fr', 'Jouer votre première partie', 'en', 'Play your first game'), 'one_off', 1, 'automatic', 'games_played', null, null),
    (lvl, 4, jsonb_build_object('fr', 'Faire 20+ trois fois', 'en', 'Score 20+ three times'), 'counter', 3, 'automatic', 'rounds_at_least', 20, null),
    (lvl, 5, jsonb_build_object('fr', 'Toucher la cible 10 fois', 'en', 'Hit the board 10 times'), 'one_off', 1, 'self_declared', null, null, null),
    (lvl, 6, jsonb_build_object('fr', 'Jouer 30 minutes', 'en', 'Play 30 minutes'), 'counter', 30, 'automatic', 'play_minutes', null, null),
    (lvl, 7, jsonb_build_object('fr', 'Essayer une piste traditionnelle', 'en', 'Try a traditional lane'), 'one_off', 1, 'automatic', 'traditional_lane_played', null, null),
    (lvl, 8, jsonb_build_object('fr', 'Essayer une piste électronique', 'en', 'Try an electronic lane'), 'one_off', 1, 'automatic', 'electronic_lane_played', null, null),
    (lvl, 9, jsonb_build_object('fr', 'Deuxième visite', 'en', 'Second visit'), 'counter', 2, 'automatic', 'visits', null, null),
    (lvl, 10, jsonb_build_object('fr', 'Terminer un premier entraînement', 'en', 'Complete a first training session'), 'one_off', 1, 'automatic', 'training_sessions_completed', null, null);

  insert into public.levels (position, name, tagline, unlock_threshold)
  values (2, jsonb_build_object('fr', '02 Challenger', 'en', '02 Challenger'), jsonb_build_object('fr', 'On prend le rythme', 'en', 'Finding your rhythm'), threshold) returning id into lvl;
  insert into public.objectives (level_id, position, title, kind, target, mode, metric, metric_param, metric_length) values
    (lvl, 1, jsonb_build_object('fr', 'Jouer 5 parties', 'en', 'Play 5 games'), 'counter', 5, 'automatic', 'games_played', null, null),
    (lvl, 2, jsonb_build_object('fr', '3 visites', 'en', '3 visits'), 'counter', 3, 'automatic', 'visits', null, null),
    (lvl, 3, jsonb_build_object('fr', 'Faire 40 en une volée', 'en', 'Score 40 in one round'), 'one_off', 1, 'automatic', 'best_round_at_least', 40, null),
    (lvl, 4, jsonb_build_object('fr', 'Faire 60+ trois fois', 'en', 'Score 60+ three times'), 'counter', 3, 'automatic', 'rounds_at_least', 60, null),
    (lvl, 5, jsonb_build_object('fr', 'Réussir 5 triples', 'en', 'Hit 5 triples'), 'counter', 5, 'automatic', 'triples', null, null),
    (lvl, 6, jsonb_build_object('fr', 'Réussir 3 doubles', 'en', 'Hit 3 doubles'), 'counter', 3, 'automatic', 'doubles', null, null),
    (lvl, 7, jsonb_build_object('fr', 'Jouer 2 heures au total', 'en', 'Play 2 hours in total'), 'counter', 120, 'automatic', 'play_minutes', null, null),
    (lvl, 8, jsonb_build_object('fr', 'Parrainer un ami qui s''inscrit et vient au club', 'en', 'Invite a friend who signs up and visits'), 'one_off', 1, 'automatic', 'friend_referred', null, null),
    (lvl, 9, jsonb_build_object('fr', 'Participer à un défi du club', 'en', 'Take part in a club challenge'), 'one_off', 1, 'automatic', 'club_challenge_completed', null, null),
    (lvl, 10, jsonb_build_object('fr', '3 bonnes volées (40+) d''affilée', 'en', '3 good rounds (40+) in a row'), 'one_off', 1, 'automatic', 'good_round_streak', 40, 3);

  insert into public.levels (position, name, tagline, unlock_threshold)
  values (3, jsonb_build_object('fr', '03 Player', 'en', '03 Player'), jsonb_build_object('fr', 'Un vrai joueur du club', 'en', 'A true club player'), threshold) returning id into lvl;
  insert into public.objectives (level_id, position, title, kind, target, mode, metric, metric_param, metric_length) values
    (lvl, 1, jsonb_build_object('fr', 'Jouer 20 parties', 'en', 'Play 20 games'), 'counter', 20, 'automatic', 'games_played', null, null),
    (lvl, 2, jsonb_build_object('fr', '5 visites', 'en', '5 visits'), 'counter', 5, 'automatic', 'visits', null, null),
    (lvl, 3, jsonb_build_object('fr', 'Faire 80 en une volée', 'en', 'Score 80 in one round'), 'one_off', 1, 'witnessed', null, null, null),
    (lvl, 4, jsonb_build_object('fr', 'Réussir 10 triples', 'en', 'Hit 10 triples'), 'counter', 10, 'automatic', 'triples', null, null),
    (lvl, 5, jsonb_build_object('fr', 'Réussir 5 doubles', 'en', 'Hit 5 doubles'), 'counter', 5, 'automatic', 'doubles', null, null),
    (lvl, 6, jsonb_build_object('fr', '3 volées de 60+', 'en', '3 rounds of 60+'), 'counter', 3, 'automatic', 'rounds_at_least', 60, null),
    (lvl, 7, jsonb_build_object('fr', 'Jouer sur les deux types de pistes', 'en', 'Play on both lane types'), 'one_off', 1, 'automatic', 'both_lane_types_played', null, null),
    (lvl, 8, jsonb_build_object('fr', 'Participer à un tournoi', 'en', 'Enter a tournament'), 'one_off', 1, 'automatic', 'tournaments_entered', null, null),
    (lvl, 9, jsonb_build_object('fr', 'Terminer 5 entraînements', 'en', 'Complete 5 training sessions'), 'counter', 5, 'automatic', 'training_sessions_completed', null, null),
    (lvl, 10, jsonb_build_object('fr', 'Battre votre record personnel', 'en', 'Beat your personal best'), 'one_off', 1, 'automatic', 'personal_best_beaten', null, null);

  insert into public.levels (position, name, tagline, unlock_threshold)
  values (4, jsonb_build_object('fr', '04 Pro', 'en', '04 Pro'), jsonb_build_object('fr', 'La précision devient une habitude', 'en', 'Precision becomes a habit'), threshold) returning id into lvl;
  insert into public.objectives (level_id, position, title, kind, target, mode, metric, metric_param, metric_length) values
    (lvl, 1, jsonb_build_object('fr', 'Jouer 50 parties', 'en', 'Play 50 games'), 'counter', 50, 'automatic', 'games_played', null, null),
    (lvl, 2, jsonb_build_object('fr', '10 visites', 'en', '10 visits'), 'counter', 10, 'automatic', 'visits', null, null),
    (lvl, 3, jsonb_build_object('fr', 'Faire 100 en une volée', 'en', 'Score 100 in one round'), 'one_off', 1, 'witnessed', null, null, null),
    (lvl, 4, jsonb_build_object('fr', 'Réussir 20 triples', 'en', 'Hit 20 triples'), 'counter', 20, 'automatic', 'triples', null, null),
    (lvl, 5, jsonb_build_object('fr', 'Réussir 10 doubles', 'en', 'Hit 10 doubles'), 'counter', 10, 'automatic', 'doubles', null, null),
    (lvl, 6, jsonb_build_object('fr', '5 volées de 80+', 'en', '5 rounds of 80+'), 'counter', 5, 'automatic', 'rounds_at_least', 80, null),
    (lvl, 7, jsonb_build_object('fr', 'Participer à 3 tournois', 'en', 'Enter 3 tournaments'), 'counter', 3, 'automatic', 'tournaments_entered', null, null),
    (lvl, 8, jsonb_build_object('fr', 'Gagner un match de tournoi', 'en', 'Win a tournament match'), 'one_off', 1, 'automatic', 'tournament_matches_won', null, null),
    (lvl, 9, jsonb_build_object('fr', 'Terminer 10 entraînements', 'en', 'Complete 10 training sessions'), 'counter', 10, 'automatic', 'training_sessions_completed', null, null),
    (lvl, 10, jsonb_build_object('fr', 'Battre votre record personnel deux fois', 'en', 'Beat your personal best twice'), 'counter', 2, 'automatic', 'personal_best_beaten', null, null);

  insert into public.levels (position, name, tagline, unlock_threshold)
  values (5, jsonb_build_object('fr', '05 Legend', 'en', '05 Legend'), jsonb_build_object('fr', 'Le panthéon du 1205', 'en', 'The 1205 hall of fame'), threshold) returning id into lvl;
  insert into public.objectives (level_id, position, title, kind, target, mode, metric, metric_param, metric_length) values
    (lvl, 1, jsonb_build_object('fr', 'Jouer 100 parties', 'en', 'Play 100 games'), 'counter', 100, 'automatic', 'games_played', null, null),
    (lvl, 2, jsonb_build_object('fr', '20 visites', 'en', '20 visits'), 'counter', 20, 'automatic', 'visits', null, null),
    (lvl, 3, jsonb_build_object('fr', 'Faire 120 en une volée', 'en', 'Score 120 in one round'), 'one_off', 1, 'witnessed', null, null, null),
    (lvl, 4, jsonb_build_object('fr', 'Réussir 50 triples', 'en', 'Hit 50 triples'), 'counter', 50, 'automatic', 'triples', null, null),
    (lvl, 5, jsonb_build_object('fr', 'Réussir 20 doubles', 'en', 'Hit 20 doubles'), 'counter', 20, 'automatic', 'doubles', null, null),
    (lvl, 6, jsonb_build_object('fr', '10 volées de 100+', 'en', '10 rounds of 100+'), 'counter', 10, 'automatic', 'rounds_at_least', 100, null),
    (lvl, 7, jsonb_build_object('fr', 'Participer à 10 tournois', 'en', 'Enter 10 tournaments'), 'counter', 10, 'automatic', 'tournaments_entered', null, null),
    (lvl, 8, jsonb_build_object('fr', 'Atteindre une finale de tournoi', 'en', 'Reach a tournament final'), 'one_off', 1, 'automatic', 'tournament_final_reached', null, null),
    (lvl, 9, jsonb_build_object('fr', 'Terminer 25 entraînements', 'en', 'Complete 25 training sessions'), 'counter', 25, 'automatic', 'training_sessions_completed', null, null),
    (lvl, 10, jsonb_build_object('fr', 'Obtenir le titre de Légende du 1205', 'en', 'Unlock the 1205 Legend title'), 'one_off', 1, 'staff', null, null, null);
end;
$$;

-- Existing players start at level 1 (and get credit for visits already recorded).
select app.evaluate_player(id) from public.profiles;
