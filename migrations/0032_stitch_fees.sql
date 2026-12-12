-- Stitch file fees. Printful turns each new stitched file into thread once, for a fee, on the
-- first order that uses it. The designer agrees to it when they publish, one row per stitched
-- spot's file, and it comes out of what that piece earns. Add-only; no money moves from here.
-- New art on a stitched spot is a new file, so a new row and a new agreement.
create table if not exists stitch_fees (
  design_id text not null,
  placement text not null,
  print_file_id text not null,
  maker_id text not null,
  fee_cents integer not null,
  accepted_at timestamptz not null default now(),
  primary key (design_id, print_file_id)
);
create index if not exists stitch_fees_maker_id_idx on stitch_fees (maker_id);
