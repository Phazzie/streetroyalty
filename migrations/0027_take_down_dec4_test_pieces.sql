-- The Dec 4 2026 works-check left test pieces on the public rack ("WC Studio Test Tee",
-- "WC phone no cap hoodie", "Wc Test Tee"), made by throwaway wc-*@example.com accounts.
-- Take them off the rack and out of carts. They stay as drafts, and nothing is deleted.
update designs
set status = 'draft', updated_at = now()
where status = 'published'
  and user_id in (select id from "user" where lower(email) like 'wc-%@example.com');

delete from cart_items
where design_id in (
  select d.id from designs d
  join "user" u on u.id = d.user_id
  where lower(u.email) like 'wc-%@example.com'
);
