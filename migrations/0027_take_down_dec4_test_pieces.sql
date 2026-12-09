-- The Dec 4 2026 works-check left test pieces on the public rack ("WC Studio Test Tee",
-- "WC phone no cap hoodie", "Wc Test Tee"), made by throwaway wc-*@example.com accounts.
-- Take them out of carts and off the rack. The pieces stay as drafts and the accounts stay.
-- Carts first, so only the lines for pieces this takes down are removed.
delete from cart_items
where design_id in (
  select d.id from designs d
  join "user" u on u.id = d.user_id
  where d.status = 'published' and lower(u.email) like 'wc-%@example.com'
);

update designs
set status = 'draft', updated_at = now()
where status = 'published'
  and user_id in (select id from "user" where lower(email) like 'wc-%@example.com');
