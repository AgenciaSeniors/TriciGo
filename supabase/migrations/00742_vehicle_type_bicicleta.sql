-- ============================================================
-- 00742 — bicycles for deliveries: the enum value (TG-4)
--
-- Plan: docs/superpowers/plans/2026-12-10-delivery-only-bicycle-tg4.md
-- A value added by ALTER TYPE ... ADD VALUE cannot be used in the transaction that adds it
-- (same split as 00667/00668), so everything that uses 'bicicleta' comes in later files.
-- On its own this changes nothing: no vehicle has the type.
-- It cannot be undone: Postgres has no way to drop an enum value.
-- ============================================================
ALTER TYPE public.vehicle_type ADD VALUE IF NOT EXISTS 'bicicleta';
