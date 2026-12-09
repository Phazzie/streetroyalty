-- When the shop was told a paid order is stuck, so a retry that fails again does not email twice.
alter table orders add column if not exists shop_alerted_at timestamptz;
-- When someone running the shop dealt with a stuck order (refunded it, or sorted it out with the buyer).
alter table orders add column if not exists shop_handled_at timestamptz;
