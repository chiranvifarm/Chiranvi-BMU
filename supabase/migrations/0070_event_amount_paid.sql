-- =====================================================================================================
-- 0070 · Events: what a guest really paid
--   event_guests.amount_paid_paise: the full price (people x the event's price), or less when they bargained.
--   Empty for guests who haven't paid, and for those marked paid before this: the page then counts the full price.
-- Safe to run again.
-- =====================================================================================================

alter table public.event_guests add column if not exists amount_paid_paise integer
  check (amount_paid_paise is null or amount_paid_paise >= 0);
