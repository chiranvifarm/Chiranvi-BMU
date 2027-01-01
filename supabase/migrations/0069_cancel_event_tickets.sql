-- =====================================================================================================
-- 0069 · Events: a guest's ticket can be cancelled
--   event_guests.payment_status gains 'Cancelled' (next to 'Pending' and 'Paid'). The guest stays on the list,
--   but no longer counts as a guest, a ticket or revenue. Who may change it: Events → Edit, as before (0068).
-- Safe to run again.
-- =====================================================================================================

alter table public.event_guests drop constraint if exists event_guests_payment_status_check;
alter table public.event_guests add constraint event_guests_payment_status_check
  check (payment_status in ('Pending', 'Paid', 'Cancelled'));
