-- 00850: is_admin() is worked out once per query, not once per row, on the thirteen tables that are
-- read or grow the most; and three created_at indexes for the panel's lists.
--
-- Why: 23 policies of these tables call is_admin() bare. It is plpgsql (00592) and reads the
-- caller's role, so an admin's read pays it once per row, and any other caller pays it for every row
-- that is not theirs. Inside (SELECT ...) Postgres runs it once per query, and only if it is needed.
-- It is what 00606 did for aa_select, and what the policies of 00642, 00663 and 00668 do already
-- (is_marketing() and is_operator() are wrapped on all thirteen, so they do not change here).
--
-- Nobody sees or writes anything different: is_admin() takes no argument and is STABLE, so it gives
-- the same answer for every row of a statement. Only that call changes. Command, roles and the rest
-- of each expression stay as they are: the new expression is the live one with that call replaced,
-- and the policy is only altered (no DROP).
--
-- Every policy must have the expression read from production on 2026-12-25 (md5 of pg_get_expr) or
-- the one this file leaves. With any other, the migration stops and changes nothing.
--
-- The indexes: /users, /rides and /drivers list the newest rows, twenty at a time. Without an index
-- on created_at Postgres reads and sorts the whole table for each page. The cost is one more index
-- entry for each update that touches an indexed column: a driver's heartbeat writes some 200 bytes
-- more.
--
-- Locks: ALTER POLICY takes ACCESS EXCLUSIVE. The thirteen tables are taken at once with NOWAIT, or
-- none is: if the app holds one, every lock is let go and it tries again 0.1 s later, 50 times. So it
-- never waits while it holds a table: it cannot be part of a deadlock nor make the app queue behind
-- it. (lock_timeout alone does not give that: it counts for each table, and thirteen waits in a row
-- outlast the 1 s of deadlock_timeout.) If the 50 tries fail it stops with 55P03, changes nothing,
-- and is run again. A second run finds everything done and takes no lock that blocks the app.
--
-- Rehearsal: supabase/tests/00850/run.sh. Measurements: supabase/tests/00850/bench.sh.

DO $mig$
DECLARE
  c_wrapped constant text := '( SELECT is_admin() AS is_admin)';
  c_tables constant text[] := ARRAY['driver_profiles', 'rides', 'ride_offers', 'users', 'wallet_accounts',
    'notifications', 'ride_location_events', 'ride_messages', 'driver_documents', 'ledger_transactions',
    'ledger_entries', 'support_tickets', 'audit_log'];
  c_indexed constant text[] := ARRAY['driver_profiles', 'rides', 'users'];
  v_table text;
  v_pending integer;
  v_try integer := 0;
  p record;
BEGIN
  -- pg_get_expr writes names as this path sees them, and the md5 were read with production's path.
  PERFORM set_config('search_path', '"$user", public, extensions', true);
  PERFORM set_config('lock_timeout', '500ms', true);

  CREATE TEMP TABLE _00850_policies (tbl text, pol text, cmd "char", old_md5 text, new_md5 text) ON COMMIT DROP;
  INSERT INTO _00850_policies VALUES
    ('audit_log', 'al_select', 'r', '5533b5b0c6cb6bc41c771c2f6a2c8f37', 'f5a6f165dae5375977a3ceadb54f3eb6'),
    ('driver_documents', 'dd_admin_insert', 'a', '5533b5b0c6cb6bc41c771c2f6a2c8f37', 'f5a6f165dae5375977a3ceadb54f3eb6'),
    ('driver_documents', 'dd_admin_select', 'r', '5533b5b0c6cb6bc41c771c2f6a2c8f37', 'f5a6f165dae5375977a3ceadb54f3eb6'),
    ('driver_documents', 'dd_select', 'r', 'b81c7ded0c0bf19638234cf32d588ee1', '6d9f679b77eff85c983410158572bb4f'),
    ('driver_documents', 'dd_update', 'w', '5533b5b0c6cb6bc41c771c2f6a2c8f37', 'f5a6f165dae5375977a3ceadb54f3eb6'),
    ('driver_profiles', 'dp_admin_select', 'r', '5533b5b0c6cb6bc41c771c2f6a2c8f37', 'f5a6f165dae5375977a3ceadb54f3eb6'),
    ('driver_profiles', 'dp_select_own', 'r', 'd15b9022ff60eb14005cf258af74ad74', '31e4db3484f0ebfcd462f95fd8166243'),
    ('driver_profiles', 'dp_update_own', 'w', 'd15b9022ff60eb14005cf258af74ad74', '31e4db3484f0ebfcd462f95fd8166243'),
    ('ledger_entries', 'le_select', 'r', '4d6326f7a40580600b68f302c93c49c1', '9f4cafa78cd75e14a4e3d61d9466b05b'),
    ('ledger_transactions', 'lt_select', 'r', '5ae3173a4c111b00e61e0180f3c304c2', '997612dafbbd1f482e63bd6cc9b36b09'),
    ('notifications', 'notification_insert', 'a', '5533b5b0c6cb6bc41c771c2f6a2c8f37', 'f5a6f165dae5375977a3ceadb54f3eb6'),
    ('notifications', 'notification_select', 'r', '6af153ac401c7672c3dd0388fce6cd4a', '5d10279e195805ff54c70dbdf6720315'),
    ('notifications', 'notification_update', 'w', '6af153ac401c7672c3dd0388fce6cd4a', '5d10279e195805ff54c70dbdf6720315'),
    ('ride_location_events', 'rl_select', 'r', '28b58323f44773f4d490722cffcd736c', '8199420e67e158c12c5edc4272a0a0de'),
    ('ride_messages', 'rm_select', 'r', 'd7abc5652056f12e468259f7fe897598', '3011a1864f0ceb465ebae9b9f01a6cb4'),
    ('ride_offers', 'ro_select_driver', 'r', 'd879c277bbc3e393f0fa3f9fe27cde15', '2d5c29994b502a1e3ca4de12f5172997'),
    ('rides', 'r_admin_select', 'r', '5533b5b0c6cb6bc41c771c2f6a2c8f37', 'f5a6f165dae5375977a3ceadb54f3eb6'),
    ('rides', 'r_select_customer', 'r', 'a276fc9073410189d0aa341b80936c1a', 'cfa0b474832d02b9d5b8512344280b99'),
    ('rides', 'r_update', 'w', '8fa1bb3d7220232a637656fcf64dbbaa', '7d182972e61e1bd8d6077eb8ec6d5fe0'),
    ('support_tickets', 'st_admin_select', 'r', '5533b5b0c6cb6bc41c771c2f6a2c8f37', 'f5a6f165dae5375977a3ceadb54f3eb6'),
    ('users', 'users_admin_select', 'r', '5533b5b0c6cb6bc41c771c2f6a2c8f37', 'f5a6f165dae5375977a3ceadb54f3eb6'),
    ('users', 'users_select_own', 'r', '9ca5937d6c7aa6a00adae777b328b598', '16c686f1538899813b4a780dc518df86'),
    ('wallet_accounts', 'wa_select', 'r', 'd15b9022ff60eb14005cf258af74ad74', '31e4db3484f0ebfcd462f95fd8166243');

  -- What each policy is now. qual or with_check, never both: none of the 23 has the two.
  CREATE TEMP VIEW _00850_live AS
    SELECT w.*, pp.polcmd AS live_cmd, pp.polqual IS NOT NULL AS is_qual,
           pp.polqual IS NOT NULL AND pp.polwithcheck IS NOT NULL AS has_both,
           pg_get_expr(coalesce(pp.polqual, pp.polwithcheck), pp.polrelid) AS expr
      FROM _00850_policies w
      LEFT JOIN pg_policy pp
        ON pp.polrelid = to_regclass('public.' || w.tbl) AND pp.polname = w.pol;

  SELECT count(*) INTO v_pending FROM _00850_live WHERE md5(expr) IS DISTINCT FROM new_md5;
  FOREACH v_table IN ARRAY c_indexed LOOP
    IF to_regclass('public.idx_' || v_table || '_created_at') IS NULL THEN v_pending := v_pending + 1; END IF;
  END LOOP;
  IF v_pending > 0 THEN
    LOOP
      BEGIN
        EXECUTE 'LOCK TABLE ' || (SELECT string_agg('public.' || t, ', ' ORDER BY n)
                                    FROM unnest(c_tables) WITH ORDINALITY AS u(t, n))
                || ' IN ACCESS EXCLUSIVE MODE NOWAIT';
        EXIT;
      EXCEPTION WHEN lock_not_available THEN
        -- Leaving this block let go of the tables it had taken.
        v_try := v_try + 1;
        IF v_try = 50 THEN RAISE; END IF;
      END;
      PERFORM pg_sleep(0.1);
    END LOOP;
  END IF;

  -- Read again under the locks: nothing can change between this check and the ALTER.
  FOR p IN SELECT * FROM _00850_live ORDER BY tbl, pol LOOP
    IF p.expr IS NULL THEN
      RAISE EXCEPTION '00850: policy % on public.% not found', p.pol, p.tbl;
    END IF;
    IF p.live_cmd <> p.cmd OR p.has_both OR md5(p.expr) NOT IN (p.old_md5, p.new_md5) THEN
      RAISE EXCEPTION '00850: policy % on public.% is not the one expected (command %, md5 %)',
        p.pol, p.tbl, p.live_cmd, md5(p.expr);
    END IF;
    CONTINUE WHEN md5(p.expr) = p.new_md5;
    EXECUTE format('ALTER POLICY %I ON public.%I %s (%s)', p.pol, p.tbl,
      CASE WHEN p.is_qual THEN 'USING' ELSE 'WITH CHECK' END,
      replace(p.expr, 'is_admin()', c_wrapped));
  END LOOP;

  FOREACH v_table IN ARRAY c_indexed LOOP
    -- Not CREATE INDEX IF NOT EXISTS: that one locks the table even when the index is there.
    IF to_regclass('public.idx_' || v_table || '_created_at') IS NULL THEN
      EXECUTE format('CREATE INDEX %I ON public.%I (created_at DESC)', 'idx_' || v_table || '_created_at', v_table);
    END IF;
    IF pg_get_indexdef(to_regclass('public.idx_' || v_table || '_created_at'))
       IS DISTINCT FROM format('CREATE INDEX idx_%s_created_at ON public.%s USING btree (created_at DESC)', v_table, v_table) THEN
      RAISE EXCEPTION '00850: idx_%_created_at exists and is another index', v_table;
    END IF;
  END LOOP;

  SELECT count(*) INTO v_pending FROM _00850_live
   WHERE md5(expr) IS DISTINCT FROM new_md5 OR live_cmd <> cmd OR has_both;
  IF v_pending > 0 THEN
    RAISE EXCEPTION '00850: % policies did not end with the expected expression', v_pending;
  END IF;

  DROP VIEW _00850_live;
  DROP TABLE _00850_policies;
END
$mig$;
