-- Scaffold of the rehearsal of 00794: the one of 00741 (production's bodies of get_driver_position
-- and its neighbours, md5 checked there) with 00741 applied on top, so get_driver_position_v2 is
-- the body 00741 creates. As in production, owned by postgres, which is not a superuser.
\ir ../00741/scaffold.sql
SET ROLE postgres;
\ir ../../migrations/00741_driver_position_server_age.sql
RESET ROLE;
