-- Where a rack price refresh stopped, so the next run continues instead of
-- starting again at the first design. One row. after_id is null when the last
-- pass finished every design.
create table if not exists retail_recompute (
  id integer primary key,
  after_id text
);
