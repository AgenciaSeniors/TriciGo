-- 1,500 movements over 30 wallets that never owe and never lose more than they have, with the rate moving every 7 and
-- a night every 100, so the balance and what backs it differ most of the time. checks.sh compares what is left with the functions of today and with the ones of 00860: it has to be the same.
SET client_min_messages = warning;
DO $calm$
DECLARE i integer; w text; k integer; v public.wallet_accounts; n integer; u integer; r numeric := 1000;
BEGIN
  FOR i IN 0..29 LOOP PERFORM stub.open('K' || i, (ARRAY['tricicoin', 'corporate_cash', 'customer_cash'])[i % 3 + 1]); END LOOP;
  FOR i IN 1..1500 LOOP
    w := 'K' || stub.pick(i, 'who', 30); n := 100 + stub.pick(i, 'amount', 30000); k := stub.pick(i, 'what', 9);
    v := stub.wallet(w);
    IF k >= 5 THEN n := LEAST(n, v.balance); END IF;
    IF n > 0 THEN
      u := CASE WHEN k = 8 THEN LEAST(v.unbacked_cup, n) ELSE stub.pick(i, 'pesos', n + 1) END;
      CASE k
        WHEN 0, 1 THEN PERFORM stub.move(w, n, 'recharge');
        WHEN 2 THEN PERFORM stub.move(w, n, 'promo_credit');
        WHEN 3 THEN PERFORM stub.move(w, n, 'transfer_out', ROUND((n - u) / r * 100), u);
        WHEN 4 THEN PERFORM stub.adjust(w, n);
        WHEN 5, 6, 7 THEN PERFORM stub.move(w, -n);
        ELSE PERFORM stub.move(w, -n, 'transfer_out', -ROUND((n - u) / r * 100), -u);  -- a gift that leaves
      END CASE;
    END IF;
    IF i % 7 = 0 THEN r := 900 + stub.pick(i, 'rate', 200); PERFORM stub.rate(r); END IF;
    IF i % 100 = 0 THEN PERFORM stub.night(); END IF;
  END LOOP;
END
$calm$;
