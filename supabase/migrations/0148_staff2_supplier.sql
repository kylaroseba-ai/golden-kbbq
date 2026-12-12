-- STAFF-2 + supplier details (Taft data; does nothing where Taft isn't set up yet — PROD gets the same
-- from scripts/taft_import). Full names: Robin → Robinson Perez, Elbe → Loubert Buensalido.
-- PJC's contact details from their sticker; Blue/Black gloves bought on Shopee like the other gloves.
update profiles p set full_name = x.full_name
  from (values ('Robin', 'Robinson Perez'), ('Elbe', 'Loubert Buensalido')) x(old_name, full_name)
 where p.full_name = x.old_name
   and exists (select 1 from user_branch_roles r join branches b on b.id = r.branch_id where r.user_id = p.id and b.name ilike '%taft%');

update suppliers s set name = 'PJC Meat Trading',
       phones = array['0968-1108810', '0910-5020908', '02-8375-1189'],
       address = 'Block 12, Lot 3-C, Marang Street, Golden Acres, Talon 5, Las Piñas City',
       messenger = 'PJC Meat Trading - Las Piñas City (Facebook)',
       notes = 'Pork and beef deliveries (~every 2 weeks).'
  from branches b
 where b.id = s.branch_id and b.name ilike '%taft%' and s.name in ('PJC Meat Products Trading', 'PJC Meat Trading');

update items i set default_supplier_id = (select s.id from suppliers s where s.branch_id = i.branch_id and s.name = 'Shopee' limit 1)
  from branches b
 where b.id = i.branch_id and b.name ilike '%taft%' and i.name in ('Blue Gloves', 'Black Gloves') and i.default_supplier_id is null;
