-- Printful's catalog as the studio sees it, refreshed by the catalog sync. One row per
-- Printful catalog product: whether the studio can print it and, if not, why. Printable
-- pieces carry their spots, colours, sizes, prices and variants once their details are read.

create table if not exists pod_catalog (
  product_id text primary key,
  name text not null,
  type text not null default '',
  piece_group text not null default '',
  printable boolean not null default false,
  reason text not null default '',
  -- The piece as Printful lists it, before prices.
  summary_json text,
  -- {"summary": priced summary, "variants": [...]} once its details are read.
  detail_json text,
  listed_at timestamptz not null,
  detailed_at timestamptz
);

create index if not exists pod_catalog_printable on pod_catalog (printable, detailed_at);

-- One row: when the full list was last read, and a lock so two runs never overlap.
create table if not exists pod_catalog_state (
  id integer primary key,
  listed_at timestamptz,
  printful_total integer not null default 0,
  lock_until timestamptz,
  last_run_at timestamptz,
  last_report text
);
