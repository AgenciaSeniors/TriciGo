-- Added to the 00714 scaffold (../00714/scaffold.sql) for the 00716 rehearsal:
-- the columns and the table the delivery check reads, with prod's types
-- (information_schema, 2026-12-04). vehicles.type is the vehicle_type enum in
-- prod and text here; the function only compares it with literals.
SET ROLE tricigo_owner;
ALTER TABLE public.rides ADD COLUMN ride_mode text NOT NULL DEFAULT 'passenger';
ALTER TABLE public.vehicles
  ADD COLUMN accepted_cargo_categories text[],
  ADD COLUMN max_cargo_weight_kg numeric,
  ADD COLUMN max_cargo_length_cm integer,
  ADD COLUMN max_cargo_width_cm integer,
  ADD COLUMN max_cargo_height_cm integer;
CREATE TABLE public.delivery_details (
  ride_id uuid NOT NULL, package_category text, estimated_weight_kg numeric,
  package_length_cm integer, package_width_cm integer, package_height_cm integer);
RESET ROLE;
