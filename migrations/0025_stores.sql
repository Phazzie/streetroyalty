-- Designer stores. Every piece belongs to a store, and every sale records who gets what.
-- Add-only: new tables and new columns with safe defaults. Nothing old is changed or dropped.

-- One store per account for now. The id is 'st_' plus the owner's id, so making it twice
-- from two servers lands on the same row. kind is 'house' for the label's own shops.
create table if not exists stores (
  id text primary key,
  owner_id text not null unique,
  name text not null,
  kind text not null default 'designer',
  look_json text not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Which store a piece sells in. Empty on older rows until the owner's store is made.
alter table designs add column if not exists store_id text;
create index if not exists designs_store_idx on designs (store_id);

-- The designer's price, as an amount on top of the site price for that size (it can be
-- below zero). Zero means the site price. Bigger sizes keep costing what the printer adds.
alter table designs add column if not exists price_delta_cents integer not null default 0;

-- The split of each order line, written when checkout starts and never edited after.
-- What a designer is owed is the sum over orders that were paid. No money moves from here.
create table if not exists sale_splits (
  order_id text not null,
  line_key text not null,
  design_id text not null,
  store_id text not null,
  store_kind text not null,
  maker_id text not null,
  quantity integer not null,
  unit_cents integer not null,
  gross_cents integer not null,
  making_cents integer not null,
  card_fee_cents integer not null,
  house_bps integer not null,
  house_cents integer not null,
  maker_cents integer not null,
  created_at timestamptz not null default now(),
  primary key (order_id, line_key)
);
create index if not exists sale_splits_store_idx on sale_splits (store_id);
create index if not exists sale_splits_maker_idx on sale_splits (maker_id);
