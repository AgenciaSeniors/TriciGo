-- 00823: a "no" to marketing e-mail can come from the link of the e-mail itself (TG-3).
--
-- The campaigns and the win_back e-mail told people to reply to be taken off the list. They now carry
-- a signed link and the List-Unsubscribe header, and the Edge Function marketing-unsubscribe writes
-- marketing_opt_in = false with source 'email_link'. The constraint of 00618 only knew the three places
-- of the apps. Knowing how many people leave from an e-mail is how marketing sees that a campaign tired
-- its readers.
--
-- Nothing else changes: the trigger of 00618 still stamps the time, and the source stays while the
-- choice does. The function works without this migration (it then writes the choice without the source,
-- which the trigger records as 'settings').
--
-- Rehearsal: supabase/tests/00823/run.sh.

SET LOCAL lock_timeout = '2s';

ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS users_marketing_opt_in_source_chk,
  ADD CONSTRAINT users_marketing_opt_in_source_chk CHECK (
    marketing_opt_in_source IS NULL OR marketing_opt_in_source IN ('signup', 'prompt', 'settings', 'email_link'));

COMMENT ON COLUMN public.users.marketing_opt_in_source IS
  'Where the current choice was made: signup, prompt, settings (00618) or email_link, the unsubscribe link of a marketing e-mail (00823).';
