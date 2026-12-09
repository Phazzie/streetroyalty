-- Per-person daily Claude budgets set on the AI budgets page. The page's own rows win over
-- the AI_CLAUDE_BUDGETS setting. The site's daily cap still applies on top.

create table if not exists ai_budgets (
  email text primary key,
  micro_usd bigint not null check (micro_usd >= 0),
  updated_at timestamptz not null default now()
);
