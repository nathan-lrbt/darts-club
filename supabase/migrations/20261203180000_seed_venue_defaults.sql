-- Default venue data (task 5.2). This is a migration, not seed.sql, so a fresh
-- staging or production database gets it too. Everything here is admin-editable.

-- 7 electronic lanes and 3 traditional lanes (2–8 players), 6 tables of 4 seats.
insert into public.resources (name, type, min_capacity, max_capacity, display_order)
select 'E' || n, 'electronic_lane', 2, 8, n from generate_series(1, 7) n;
insert into public.resources (name, type, min_capacity, max_capacity, display_order)
select 'T' || n, 'traditional_lane', 2, 8, 10 + n from generate_series(1, 3) n;
insert into public.resources (name, type, min_capacity, max_capacity, display_order)
select 'Table ' || n, 'table', 1, 4, 20 + n from generate_series(1, 6) n;

-- PROVISIONAL opening hours, to be confirmed by the club (ISO weekday, 1 = Monday):
-- Monday closed; Tuesday–Thursday 17:00–00:00; Friday–Saturday 17:00–02:00; Sunday 15:00–22:00.
insert into public.opening_hours (weekday, opens, closes) values
  (2, '17:00', '00:00'),
  (3, '17:00', '00:00'),
  (4, '17:00', '00:00'),
  (5, '17:00', '02:00'),
  (6, '17:00', '02:00'),
  (7, '15:00', '22:00');
