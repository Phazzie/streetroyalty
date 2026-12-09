-- Secrets the site makes for itself and must keep between deploys, so nobody has to copy
-- them into Vercel by hand. Today: the key Printful signs its webhooks with, saved when an
-- admin presses Connect webhooks. It wins over PRINTFUL_WEBHOOK_SECRET in Vercel, because
-- registering again gives Printful a new key.

create table if not exists app_secrets (
  name text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
