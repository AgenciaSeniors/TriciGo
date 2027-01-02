-- Optional, after run.sh: grow the rehearsal database to measure how the counts scale (the
-- eight-second statement_timeout of authenticated). 100,000 more users ("Escala Persona N") and
-- 100,000 more rides (half by them, half by the 1,100 "Masa" people). Synthetic only.
SET client_min_messages = warning;
SET ROLE postgres;
INSERT INTO public.users (id, role, full_name, phone, email)
SELECT ('b8000000-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid, 'customer',
       'Escala Persona ' || g, '+5359' || lpad(g::text, 6, '0'), 'escala' || g || '@example.invalid'
FROM generate_series(1, 100000) g;
INSERT INTO public.rides (id, customer_id, pickup_address, dropoff_address, created_at)
SELECT ('78000000-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid,
       CASE WHEN g % 2 = 0 THEN ('b8000000-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid
            ELSE ('b9000000-0000-4000-8000-' || lpad(to_hex(1 + g % 1100), 12, '0'))::uuid END,
       'Calle ' || g, 'Destino ' || g, timestamptz '2025-01-01' + g * interval '1 minute'
FROM generate_series(1, 100000) g;
RESET ROLE;
ANALYZE;
