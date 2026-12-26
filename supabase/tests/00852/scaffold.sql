-- Scaffold of the rehearsal of 00852: the one of 00834 (production's bodies, checked by md5, with the
-- policies of rides and ride_waypoints), and the type the location has in production.
\ir ../00834/scaffold.sql
ALTER TABLE public.ride_waypoints ALTER COLUMN location TYPE geography(Point, 4326);
