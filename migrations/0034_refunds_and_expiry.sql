-- Ties an order to Stripe's payment and remembers when its Stripe page closes, so a bag is never paid twice.
-- Refunds and disputes Stripe reports land here too; earnings read them. Nothing here edits sale_splits.
alter table orders add column if not exists payment_intent_id text;
create index if not exists orders_payment_intent_id_idx on orders (payment_intent_id);
alter table orders add column if not exists payment_expires_at timestamptz;
-- What Stripe really charged, in cents, so "refunded in full" is measured against the charge.
alter table orders add column if not exists charged_cents integer;
-- Stripe's running refund total for the charge, and when the first refund was seen.
alter table orders add column if not exists refunded_cents integer not null default 0;
alter table orders add column if not exists refunded_at timestamptz;
-- null, open, won or lost; the dispute it is about, so a second dispute after a won one is its own.
alter table orders add column if not exists dispute_status text;
alter table orders add column if not exists dispute_id text;
alter table orders add column if not exists disputed_at timestamptz;
-- One counter per account, bumped by every Stripe checkout start. A start may publish its page
-- only while the counter still holds its number, so the newest start wins and an older one closes its own.
create table if not exists checkout_fences (
  user_id text primary key,
  gen bigint not null default 0,
  updated_at timestamptz not null default now()
);
-- The number the start that made an order held. A start never closes the page of an equal or newer one.
alter table orders add column if not exists fence_gen bigint;
