-- Handles that read the same can't belong to two people, and a renamed maker's old handle
-- stays theirs for a while, so old links and printed tags still find them.
--
-- The skeleton is a handle as it reads on screen: lower case, no underscores, digits read as
-- the letters they pass for (0→o 1→l 2→z 3→e 4→a 5→s 6→b 7→t 8→b 9→g), i read as l, then
-- rn read as m and vv as w. `handleSkeleton` in src/lib/social/handles.ts must stay
-- identical to this expression; a test pins the two together.
--
-- The index on profiles is plain, not unique: handles made before this rule may already
-- share a skeleton, and they stay as they are.
alter table profiles add column if not exists handle_skeleton text
  generated always as (
    replace(replace(translate(replace(lower(handle), '_', ''), '0123456789i', 'olzeasbtbgl'), 'rn', 'm'), 'vv', 'w')
  ) stored;
create index if not exists profiles_handle_skeleton_idx on profiles (handle_skeleton);

-- When the handle last changed, for the one-rename-a-day rule. Null until the first rename.
alter table profiles add column if not exists handle_changed_at timestamptz;

-- An old handle, held for the person who left it. held_until is 90 days on, or 'infinity'
-- when the person had published pieces (their printed tags carry the handle).
create table if not exists handle_holds (
  handle text primary key,
  skeleton text generated always as (
    replace(replace(translate(replace(lower(handle), '_', ''), '0123456789i', 'olzeasbtbgl'), 'rn', 'm'), 'vv', 'w')
  ) stored,
  user_id text not null,
  held_until timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists handle_holds_skeleton_idx on handle_holds (skeleton);
create index if not exists handle_holds_user_id_idx on handle_holds (user_id);
