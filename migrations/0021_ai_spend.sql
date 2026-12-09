-- What each paid AI service cost the shop per day, in millionths of a US dollar, so the
-- app can stop calling a service once the day's share of its monthly budget is spent.
-- No account, visitor or prompt data is stored.

create table if not exists ai_spend (
  day text not null,
  provider text not null,
  micro_usd bigint not null default 0,
  calls integer not null default 0,
  primary key (day, provider)
);
