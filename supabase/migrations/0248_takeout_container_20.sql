-- Kyla, Dec 22: Taft's take-out container is now ₱20 (was ₱15). Past bills keep the price they were charged.
update menu_items set price = 20
 where branch_id = (select id from branches where code = 'TAFT') and item_type = 'fee' and name = 'Take-out container' and price = 15;
