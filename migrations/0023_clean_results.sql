-- A cleaned-up picture too big to send back in one answer waits here while the studio
-- fetches it in parts, then is deleted. Rows older than an hour are swept.
-- Holds the designer's own picture for a minute or so; nothing else.

create table if not exists clean_results (
  id text primary key,
  user_id text not null,
  mime text not null,
  data text not null,
  created_at timestamptz not null default now()
);
