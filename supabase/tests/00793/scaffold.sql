-- Scaffold of the rehearsal of migration 00793 (submit_corporate_client_request_keyed).
-- 00793 calls submit_corporate_client_request (00791), so the scaffold is the
-- 00791 scaffold (00601 objects, migration 00601, the UPDATE side of
-- corporate_accounts) plus migration 00791 itself, as production has it.
-- Alice aaaa and Bob bbbb are customers, Carol cccc an admin, Dave dddd a driver.
-- Everything is owned by postgres, who applies the migration without superuser.
\ir ../00791/scaffold.sql
SET ROLE postgres;
\ir ../../migrations/00791_submit_corporate_client_request.sql
RESET ROLE;
