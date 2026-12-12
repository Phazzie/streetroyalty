-- Printful can hold a paid order without changing its status (a stitch sheet to approve, an address, billing).
-- held_at is when the current hold went on and hold_cleared_at when the last one ended, both by Printful's own
-- event times; the order is held while held_at is newer than hold_cleared_at. Reason and link are for the shop only.
alter table orders add column if not exists held_at timestamptz;
alter table orders add column if not exists hold_cleared_at timestamptz;
alter table orders add column if not exists hold_reason text;
alter table orders add column if not exists hold_link text;
-- When the shop was emailed about the current hold.
alter table orders add column if not exists hold_alerted_at timestamptz;
-- When the shop was emailed that Printful canceled a paid order. Its own mark, so an earlier failure email can't hide it.
alter table orders add column if not exists cancel_alerted_at timestamptz;
