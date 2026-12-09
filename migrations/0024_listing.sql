-- The store listing for a piece: a short description and the tags shoppers search by.
-- The maker writes it, or Claude writes it for them before it goes up. Older pieces
-- start with none and show as they always have.

alter table designs add column if not exists blurb text not null default '';
alter table designs add column if not exists tags_json text not null default '[]';
