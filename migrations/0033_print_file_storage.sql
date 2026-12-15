-- Print files, kept small and cleaned up. Bytes go; rows never do. A file nothing names any
-- more loses its bytes (deleted_at set, data_base64 ''), and its row and id stay, so
-- order_files, stitch_fees and any old link still point at a known file.
-- This file only adds. It writes no existing row: every new column is null or a constant
-- default, which Postgres keeps without touching the rows already there.
-- It runs after 0034-0037 on a database that has them, so it reads only tables from 0032 or before.

-- Where the bytes live. 'db' is data_base64 here; another store would hold them outside and
-- leave data_base64 ''. Each row is read from its own store, whatever new files use.
alter table print_files add column if not exists store text not null default 'db';
-- 'print' is a file sent to the printer. 'art' (a picture a layer links to) comes later.
alter table print_files add column if not exists kind text not null default 'print';
-- Measured when the file is kept. Older rows leave them null and are measured when read.
alter table print_files add column if not exists byte_size integer;
alter table print_files add column if not exists width integer;
alter table print_files add column if not exists height integer;
-- True while an upload's parts are still coming in. Such a file is never served or linked.
alter table print_files add column if not exists upload_pending boolean not null default false;
-- When the bytes were removed. The row stays as a tombstone.
alter table print_files add column if not exists deleted_at timestamptz;
-- When the daily sweep first found nothing naming the file. Its bytes may go only once this is
-- a day old and nothing names it still. A file named again loses its mark.
alter table print_files add column if not exists sweep_marked_at timestamptz;

-- The parts of an upload still coming in, in order. Joined into the file when it finishes.
create table if not exists print_file_parts (
  file_id text not null,
  part integer not null,
  data bytea not null,
  primary key (file_id, part)
);

create index if not exists print_files_user_created_idx on print_files (user_id, created_at);
create index if not exists print_files_deleted_idx on print_files (deleted_at);
create index if not exists designs_print_file_idx on designs (print_file_id);
