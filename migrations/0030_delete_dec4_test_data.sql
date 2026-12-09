-- The Dec 4 2026 works-check left test accounts (wc-*@example.com) and their pieces on the
-- live site ("WC Studio Test Tee", "WC phone no cap hoodie", "Wc Test Tee"). Trizzy asked
-- for all of it gone, Dec 9 2026. This deletes those accounts and everything they made.
-- Live (non-sandbox) orders are kept as records, even an order a test account placed.
-- The runner wraps the file in one transaction, so it all goes or none of it does.

-- Other people's cart lines and anything else pointing at the test pieces.
delete from cart_items
where user_id in (select id from "user" where lower(email) like 'wc-%@example.com')
   or design_id in (
     select id from designs
     where user_id in (select id from "user" where lower(email) like 'wc-%@example.com')
   );

delete from label_stock
where design_id in (
  select id from designs
  where user_id in (select id from "user" where lower(email) like 'wc-%@example.com')
);

delete from reports
where reporter_id in (select id from "user" where lower(email) like 'wc-%@example.com')
   or target_id in (select id from "user" where lower(email) like 'wc-%@example.com')
   or target_id in (
     select id from designs
     where user_id in (select id from "user" where lower(email) like 'wc-%@example.com')
   );

delete from sale_splits
where maker_id in (select id from "user" where lower(email) like 'wc-%@example.com')
  and order_id in (select id from orders where sandbox);

delete from checkout_claims
where user_id in (select id from "user" where lower(email) like 'wc-%@example.com');

delete from orders
where sandbox
  and user_id in (select id from "user" where lower(email) like 'wc-%@example.com');

-- The pieces themselves. Crowns, lineage, battles and tag scans go with them (on delete cascade).
delete from designs
where user_id in (select id from "user" where lower(email) like 'wc-%@example.com');

delete from collections
where user_id in (select id from "user" where lower(email) like 'wc-%@example.com');

-- Artwork a kept live order still points at stays, so Printful can still fetch it.
delete from print_files
where user_id in (select id from "user" where lower(email) like 'wc-%@example.com')
  and not exists (
    select 1 from orders
    where not orders.sandbox
      and strpos(orders.items_json, print_files.id) > 0
  );

delete from garment_sets
where user_id in (select id from "user" where lower(email) like 'wc-%@example.com');

delete from stores
where owner_id in (select id from "user" where lower(email) like 'wc-%@example.com');

delete from profiles
where user_id in (select id from "user" where lower(email) like 'wc-%@example.com');

delete from follows
where follower_id in (select id from "user" where lower(email) like 'wc-%@example.com')
   or maker_id in (select id from "user" where lower(email) like 'wc-%@example.com');

delete from crowns
where user_id in (select id from "user" where lower(email) like 'wc-%@example.com');

delete from battle_votes
where voter_id in (select id from "user" where lower(email) like 'wc-%@example.com');

delete from action_quotas
where user_id in (select id from "user" where lower(email) like 'wc-%@example.com');

delete from clean_results
where user_id in (select id from "user" where lower(email) like 'wc-%@example.com');

delete from "verification"
where lower("identifier") like 'wc-%@example.com';

-- Last, the accounts. Their sessions and sign-ins go with them (on delete cascade).
delete from "user"
where lower(email) like 'wc-%@example.com';
