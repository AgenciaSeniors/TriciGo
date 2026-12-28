# Part of ../run.sh: the functions and the wallets that the migration finds, and what it does with them.
fresh
if [ "$MIG" != none ]; then
  for fn in tg_ledger_maintain_usd_anchor revalue_anchored_wallets send_gift admin_reverse_gift; do unknown_body "$fn"; done

  # Paid before the migration at another rate than the one it was asked at, and returned after it. Nothing was spent in
  # the first two; 10,000 in the others.
  fresh
  db -c "SELECT stub.open('L1'), stub.open('L2', 'corporate_cash'), stub.open('L3'), stub.open('L4', 'corporate_cash'), stub.rate(1010), stub.earlier()" \
     -c "SELECT stub.recharge(w, w || ' r', 50, 1000) FROM unnest(ARRAY['L1','L2','L3','L4']) w; SELECT stub.move(w, -10000) FROM unnest(ARRAY['L3','L4']) w" \
     -c "SELECT stub.open(w, 'customer_cash') FROM unnest(ARRAY['L5','L6','L7','L8']) w; SELECT stub.move(w, 1000, 'recharge') FROM unnest(ARRAY['L5','L7']) w; SELECT stub.gift('L5', 'L6', 4); SELECT stub.gift('L7', 'L8', 900)" -c "SELECT stub.looked_at()" >/dev/null || exit 2
  # The first time from a copy with Windows line ends, as the SQL editor gets it from this PC.
  sed 's/\r$//; s/$/\r/' "$MIG" > "$TMP/crlf.sql"
  BODIES="SELECT string_agg(proname || ' ' || md5(prosrc), ', ' ORDER BY proname) FROM pg_proc WHERE pronamespace = 'public'::regnamespace"
  apply "$TMP/crlf.sql" >/dev/null || { echo "FAIL W1 a copy with Windows line ends does not run"; exit 1; }
  crlf=$(value "$BODIES") || exit 2
  apply "$MIG" >/dev/null || { echo "FAIL migration"; exit 1; }
  check "W2 both leave the same functions" "$crlf" "$(value "$BODIES")"
  # Gifts of before. The one of 4 was rounded to no dollars at all, so only the numbers moved.
  G="SELECT string_agg(balance || ' ' || round(anchor_usd_cents * 10.1), ', ' ORDER BY w) FROM unnest(ARRAY['L5','L6','L7','L8']) w, stub.wallet(w)"
  check "L5 two gifts of before" "$(value "$G")" "996 1000, 4 0, 100 101, 900 899"
  db -c "SELECT stub.ungift(id) FROM public.wallet_transfers" >/dev/null || { echo "FAIL L5 a gift of before cannot be taken back"; FAILED=1; }
  # The 900 had been rounded too, to 89 cents: the night puts back the peso that is missing.
  check "L5 and taken back" "$(value "$G")" "1000 1000, 0 0, 1000 1000, 0 0"
  db -c "SELECT stub.ungift(id) FROM public.wallet_transfers WHERE amount = 4" >/dev/null 2>&1 && { echo "FAIL L5 it was taken back twice"; FAILED=1; }
  L="SELECT string_agg(stub.balance(w) || '', ' ' ORDER BY w) FROM unnest(ARRAY['L1','L2','L3','L4']) w"
  db -c "SELECT stub.returned(w || ' r') FROM unnest(ARRAY['L1','L2','L3','L4']) w; SELECT stub.night()" >/dev/null || exit 2
  check "L1 a recharge of before, returned after: only what was spent is owed" "$(value "$L")" "0 0 -10000 -10000"

  # A wallet that never owes: the functions of today and the new ones leave the same, to the last decimal.
  CALM="SELECT count(*) || ' ' || md5(string_agg(concat_ws('|', user_id, balance, anchor_usd_cents, unbacked_cup), ';' ORDER BY user_id::text COLLATE \"C\")) FROM public.wallet_accounts"
  fresh; run_file calm.sql || { echo "FAIL calm.sql raised an error before the migration"; exit 1; }
  before=$(value "$CALM") || exit 2
  fresh; apply "$MIG" >/dev/null || { echo "FAIL migration"; exit 1; }
  run_file calm.sql || { echo "FAIL calm.sql raised an error"; exit 1; }
  check "K1 a wallet that never owes is left as today" "$(value "$CALM")" "$before"
  check "K2 and none of them owes" "$(value "SELECT count(*) FROM public.wallet_accounts WHERE debt_cup <> 0 OR balance < 0")" 0

  # And a gift that is being sent when it arrives, after the dollar fell, with another one being taken back.
  fresh; db -c "SELECT stub.rate(1000), stub.open('L9', 'customer_cash'), stub.open('L9 friend', 'customer_cash'), stub.open('L10', 'customer_cash'), stub.open('L10 friend', 'customer_cash'), stub.recharge('L9', 'L9 r', 50), stub.recharge('L10', 'L10 r', 50); CREATE TABLE stub.gift_10 AS SELECT stub.gift('L10', 'L10 friend', 50000) AS id" \
    -c "SELECT stub.looked_at()" -c "SELECT stub.rate(900)" >/dev/null || exit 2
  arrives_during "stub.gift('L9', 'L9 friend', 50000)" "stub.ungift((SELECT id FROM stub.gift_10))"
  err=$(db -c "SELECT stub.gift('L9', 'L9 friend', 50000)" 2>&1); case "$err" in *"45,000 TriciCoin"*) ;; *) echo "FAIL L9 it gives away what nobody has: $err"; FAILED=1;; esac
  db -c "SELECT stub.ungift(id) FROM stub.gift_10" >/dev/null || FAILED=1
  check "L10 and the one taken back, once more" "$(value "SELECT stub.balance('L10') || ' ' || stub.balance('L10 friend')")" "45000 0"
  # The night too: somebody can begin to owe while it waits, and it would put them back at zero, and leave the day done.
  fresh; db -c "SELECT stub.rate(1000), stub.open('L11'), stub.open('L12', 'customer_cash'), stub.recharge('L11', 'L11 r', 3), stub.recharge('L12', 'L12 r', 50), stub.looked_at()" -c "SELECT stub.rate(900)" >/dev/null || exit 2
  arrives_during "public.revalue_anchored_wallets()" "stub.ungift(stub.gift('L12', 'L11', 1000))"
  db -c "SELECT stub.move('L11', -5700)" -c "SELECT public.revalue_anchored_wallets()" >/dev/null || FAILED=1
  check "L11 the night that waited for it is done again" "$(value "SELECT stub.balance('L11') || ' ' || stub.balance('L12')")" "-2700 45000"

  # A driver or a company that was below zero before this, or had a recharge returned: nothing in the wallet says what of
  # it is a debt, what is only the dollar, and what another recharge already paid. The migration stops, and leaves nothing
  # half done.
  stops() { # <what happened> <movements before the migration>
    # Each movement in its own transaction, as they happen: with -c they would all have the same time.
    fresh; db <<< "SELECT stub.open('H1'), stub.open('H2', 'corporate_cash'); $2" >/dev/null || exit 2
    err=$(apply "${3:-$MIG}" 2>&1) && { echo "FAIL H0 it ran with $1"; FAILED=1; }
    case "$err" in *"before 00860"*) ;; *) echo "FAIL H0 $1 stopped for another reason: $err"; FAILED=1;; esac
    nothing_behind "H0 $1"
  }
  stops "a driver who was below zero before the first movement there is" "UPDATE public.wallet_accounts SET balance = -30000 WHERE user_id = stub.id('H1'); SELECT stub.adjust('H1', 50000)"
  # The driver of the store screenshots, written in the file up to the moment that was looked at: it passes with what it had then, and not with what came after.
  demo="UPDATE public.wallet_accounts SET id = '33aadd2c-1cef-4f31-9296-85bc84bb1068', balance = 100 WHERE user_id = stub.id('H1');
    INSERT INTO public.ledger_transactions (id, idempotency_key, type, status, created_at) SELECT stub.id('demo ' || i), 'demo ' || i, 'adjustment', 'posted', '2026-06-29 06:07:50.819479+00' FROM generate_series(1, 2) i;
    INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after, created_at) SELECT stub.id('demo ' || i), '33aadd2c-1cef-4f31-9296-85bc84bb1068', i * 50, 777, '2026-06-29 06:07:50.819479+00' FROM generate_series(1, 2) i; UPDATE public.wallet_accounts SET balance = 777 WHERE user_id = stub.id('H1');"
  # In the file, with the history of this one instead of the real one.
  looked="$(printf '50 777,100 777' | md5sum | cut -c1-32) 777"
  sed "s/0a8f8a5456973424192b1caca213c2fa 325722/$looked/" "$MIG" > "$TMP/demo.sql"
  grep -q "$looked" "$TMP/demo.sql" || { echo "FAIL H0 the file does not say what was looked at in the demo driver"; FAILED=1; }
  stops "a debt of the demo driver, after what was looked at" "$demo SELECT stub.move('H1', -1500)" "$TMP/demo.sql"
  stops "the demo driver below zero, with no movement after it" "$demo UPDATE public.wallet_accounts SET balance = -12000 WHERE user_id = stub.id('H1')" "$TMP/demo.sql"
  stops "the demo driver with one TriciCoin that no movement brought" "$demo UPDATE public.wallet_accounts SET balance = 778 WHERE user_id = stub.id('H1')" "$TMP/demo.sql"
  stops "the demo driver with another history" "$demo" "$MIG"
  stops "a recharge returned to the demo driver, after it" "$demo SELECT stub.recharge('H1', 'H1 r', 50); SELECT stub.returned('H1 r')" "$TMP/demo.sql"
  fresh; db <<< "SELECT stub.open('H1'); $demo SELECT stub.move('H1', -77)" >/dev/null || exit 2
  # And here the file runs twice in one session, as when it is pasted twice in the same window.
  db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$TMP/demo.sql" -f "$TMP/demo.sql" >/dev/null 2>"$TMP/twice" || { echo "FAIL H7 the demo driver as it was, and twice in one session: $(tail -n 3 "$TMP/twice")"; FAILED=1; }
  stops "a driver below zero" "SELECT stub.move('H1', -1)"
  stops "a company whose debt a recharge covered" "SELECT stub.move('H2', -50000); SELECT stub.recharge('H2', 'H2 r', 60)"
  stops "a debt that a night forgave" "SELECT stub.move('H1', -50000); SELECT stub.night()"
  # A ride read 1,500, a gift took them, and the ride wrote -1,500 with a balance of 0.
  stale="SELECT stub.move('H1', -1500, 'transfer_out');
    WITH t AS (INSERT INTO public.ledger_transactions (idempotency_key, type, status, reference_type) VALUES ('stale H1', 'ride_payment', 'posted', 'ride') RETURNING id), w AS (SELECT id FROM public.wallet_accounts WHERE user_id = stub.id('H1'))
      INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after) SELECT t.id, w.id, -1500, 0 FROM t, w;
    UPDATE public.wallet_accounts SET balance = balance - 1500 WHERE user_id = stub.id('H1');"
  stops "a debt that no entry shows" "SELECT stub.move('H1', 1500, 'recharge'); $stale SELECT stub.recharge('H1', 'H1 r', 60)"
  stops "a movement that does not add up, and nobody below zero" "SELECT stub.move('H1', 5000, 'recharge'); $stale"
  # A ride read 1,500, a gift took them, and the ride took 1,500 more and gave a subsidy of 1,700 at the same moment: what the
  # ride wrote last is right, and says nothing of the 1,500 that nobody had.
  stops "a debt that a subsidy of the same moment hides" "SELECT stub.move('H1', 1500, 'recharge'); SELECT stub.move('H1', -1500, 'transfer_out');
    WITH t AS (INSERT INTO public.ledger_transactions (idempotency_key, type, status, reference_type) VALUES ('stale H1', 'ride_payment', 'posted', 'ride'), ('subsidy H1', 'adjustment', 'posted', 'ride') RETURNING id, idempotency_key), w AS (SELECT id FROM public.wallet_accounts WHERE user_id = stub.id('H1'))
      INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after)
      SELECT t.id, w.id, CASE idempotency_key WHEN 'stale H1' THEN -1500 ELSE 1700 END, CASE idempotency_key WHEN 'stale H1' THEN 0 ELSE 200 END FROM t, w;
    UPDATE public.wallet_accounts SET balance = 200 WHERE user_id = stub.id('H1');"
  # Two that only follow each other, and not what the wallet had: it was at 0, and one goes from 3,000 to 1,500 and the other one back.
  stops "two movements of a moment that begin nowhere" "WITH t AS (INSERT INTO public.ledger_transactions (idempotency_key, type, status, reference_type) VALUES ('out H1', 'ride_payment', 'posted', 'ride'), ('in H1', 'adjustment', 'posted', 'ride') RETURNING id, idempotency_key), w AS (SELECT id FROM public.wallet_accounts WHERE user_id = stub.id('H1'))
      INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after)
      SELECT t.id, w.id, CASE idempotency_key WHEN 'out H1' THEN -1500 ELSE 1500 END, CASE idempotency_key WHEN 'out H1' THEN 1500 ELSE 3000 END FROM t, w;"
  stops "a recharge returned untouched" "SELECT stub.recharge('H1', 'H1 r', 50); SELECT stub.returned('H1 r')"
  # A part of the file, made by hand or by a run that was cut, does not say that the wallets were looked at. Whatever it is,
  # the file stops and changes nothing. H8: a column on its own; one that is not as the file makes it, with all the rest there;
  # and the file cut at each of its sections, with a debt that comes after the cut.
  owes="SELECT stub.open('H1'); SELECT stub.move('H1', -12000);"
  state="SELECT stub.balance('H1') || ' ' || md5(string_agg(proname || md5(prosrc), ',' ORDER BY proname, prosrc)) || (SELECT string_agg(column_name || is_nullable || coalesce(column_default, ''), ',' ORDER BY table_name, ordinal_position)
    FROM information_schema.columns WHERE table_schema = 'public') FROM pg_proc WHERE pronamespace = 'public'::regnamespace"
  half() { # <what there is>
    was=$(value "$state") || exit 2
    err=$(apply "$MIG" 2>&1) && { echo "FAIL H8 it ran over a part of itself: $1"; FAILED=1; }
    case "$err" in *"a part of this file is already there"*) ;; *) echo "FAIL H8 $1: it stopped for another reason: $err"; FAILED=1;; esac
    check "H8 $1: nothing changed" "$(value "$state")" "$was"
  }
  for column in "wallet_accounts ADD COLUMN debt_cup integer NOT NULL DEFAULT 0 CONSTRAINT chk_debt_cup_nonneg CHECK (debt_cup >= 0)" "payment_intents ADD COLUMN shortfall_cup integer" \
                "payment_intents ADD COLUMN shortfall_recovered_cup integer NOT NULL DEFAULT 0" "payment_intents ADD COLUMN recovers_cup integer"; do
    fresh; db <<< "$owes ALTER TABLE public.$column;" >/dev/null || exit 2; half "$column"
  done
  fresh; apply "$MIG" >/dev/null 2>&1 || { echo "FAIL H8 the migration"; exit 1; }
  db <<< "$owes ALTER TABLE public.wallet_accounts ALTER COLUMN debt_cup DROP NOT NULL, ALTER COLUMN debt_cup DROP DEFAULT;" >/dev/null || exit 2; half "debt_cup without NOT NULL"
  # Everything there, and one piece that is not as the file makes it, with the same name.
  for how in "a column of its table|ALTER TABLE public.gift_debt_payments RENAME COLUMN debt_paid_cup TO amount" \
             "a check that checks nothing|ALTER TABLE public.wallet_accounts DROP CONSTRAINT chk_debt_cup_nonneg, ADD CONSTRAINT chk_debt_cup_nonneg CHECK (true)" \
             "a check that looks at nothing of before|ALTER TABLE public.wallet_accounts DROP CONSTRAINT chk_debt_cup_nonneg, ADD CONSTRAINT chk_debt_cup_nonneg CHECK (debt_cup >= 0) NOT VALID" \
             "its table without the key|ALTER TABLE public.gift_debt_payments DROP CONSTRAINT gift_debt_payments_pkey" \
             "the body of a function|CREATE OR REPLACE FUNCTION public._recharge_shortfall(p_user_id uuid) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS 'SELECT 0'" \
             "its trigger off|ALTER TABLE public.ledger_transactions DISABLE TRIGGER trg_ledger_says_its_rate"; do
    fresh; apply "$MIG" >/dev/null 2>&1 || { echo "FAIL H8 the migration"; exit 1; }
    db -c "${how#*|}" >/dev/null || exit 2; db <<< "SELECT stub.open('H1')" >/dev/null || exit 2; half "${how%%|*}"
  done
  cuts=0
  while IFS=: read -r line title; do
    case "$title" in *"── A."*|*"── Checks"*) continue;; esac  # before A there is nothing, and at the checks there is all
    cuts=$((cuts + 1)); head -n "$((line - 1))" "$MIG" > "$TMP/cut.sql"
    fresh; apply "$TMP/cut.sql" >/dev/null 2>"$TMP/err" || { echo "FAIL H8 the file cut at $title: $(tail -1 "$TMP/err")"; FAILED=1; continue; }
    db <<< "$owes" >/dev/null || exit 2; half "cut at $title"
  done < <(grep -n '^-- ── ' "$MIG" | tr -d '\r')
  check "H8 the sections it was cut at" "$cuts" 9
  # The same debt once somebody looked at it: the file says what backs the wallet and what the recharge paid.
  sed "s/c_settled constant jsonb := jsonb_build_object(/&stub.id('H1 wallet'), jsonb_build_object('until', 'infinity', 'looked', pg_temp.m00860_looked(stub.id('H1 wallet'), 'infinity')), /; s/^  -- settled: nothing/  UPDATE public.wallet_accounts SET anchor_usd_cents = anchor_usd_cents - 150 WHERE id = stub.id('H1 wallet'); UPDATE public.ledger_transactions SET metadata = metadata || '{\"debt_paid_cup\": 1500}' WHERE id = (SELECT transaction_id FROM public.payment_intents WHERE id = stub.id('H1 r'));/" "$MIG" > "$TMP/settled.sql"
  for rate in 950 1050; do
    fresh; db <<< "SELECT stub.open('H1'); UPDATE public.wallet_accounts SET id = stub.id('H1 wallet') WHERE user_id = stub.id('H1'); SELECT stub.move('H1', 1500, 'recharge'); $stale SELECT stub.recharge('H1', 'H1 r', 60); SELECT stub.looked_at()" >/dev/null || exit 2
    apply "$TMP/settled.sql" >/dev/null || { echo "FAIL H1 the settled wallet still stops it"; FAILED=1; }
    db -c "SELECT stub.night()" >/dev/null; check "H1 settled, and the night leaves it so ($rate)" "$(value "SELECT stub.balance('H1')")" 58500
    db -c "SELECT stub.rate($rate); SELECT stub.returned('H1 r'); SELECT stub.night()" >/dev/null
    check "H1 and the recharge returned at $rate leaves the debt it paid" "$(value "SELECT balance || ' ' || debt_cup FROM public.wallet_accounts WHERE user_id = stub.id('H1')")" "-1500 1500"
  done
fi
