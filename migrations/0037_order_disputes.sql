-- One row per Stripe dispute, so two disputes on one charge can't overwrite each other. Lost is final for its row,
-- and a late "created" never reopens a closed one. orders.dispute_status is derived from these rows: lost, else open, else won.
create table if not exists order_disputes (
  dispute_id text primary key,
  order_id text not null,
  status text not null check (status in ('open', 'won', 'lost')),
  dispute_created_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists order_disputes_order_id_idx on order_disputes (order_id);
