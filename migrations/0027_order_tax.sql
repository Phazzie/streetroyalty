-- Sales tax Stripe Tax added on top of an order, in cents. total_cents stays the pre-tax amount.
alter table orders add column if not exists tax_cents integer not null default 0;
