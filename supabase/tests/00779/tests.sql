INSERT INTO rehearsal._t_fail
SELECT 'T1 vehicle_type is the four old types and bicicleta, in that order', string_agg(enumlabel, ',' ORDER BY enumsortorder)
  FROM pg_enum WHERE enumtypid = 'public.vehicle_type'::regtype
HAVING string_agg(enumlabel, ',' ORDER BY enumsortorder) IS DISTINCT FROM 'triciclo,moto,auto,confort,bicicleta';
