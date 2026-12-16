-- =====================================================================
-- BnB (Brew and Bloom) - Seed Data Bahan Baku & Resep Sesuai SOP
-- Ketentuan kemasan dari pengguna:
--   * All varian syrup : 1 botol = 750 ml
--   * Susu (UHT & Fresh Milk) : 1 kotak/botol = 1000 ml (1 liter)
--   * Konversi Espresso: 18 gr biji kopi = 40 ml espresso (0.45 gr / ml)
-- Jalankan di Supabase > SQL Editor > New query > Run
-- Aman dijalankan ulang (menggunakan ON CONFLICT DO UPDATE).
-- =====================================================================

-- ---------- 1. BAHAN BAKU ----------
insert into public.ingredients (name, category, unit, pack_size, pack_name, min_stock) values
  -- Kopi & Bahan Padat
  ('Biji kopi',       'solid', 'g',   1000, 'pax 1kg',     200),
  ('Bubuk Matcha',    'solid', 'g',    500, 'pack 500g',   100),
  ('Bubuk Coklat',    'solid', 'g',    500, 'pack 500g',   100),
  ('Creamer bubuk',   'solid', 'g',   1000, 'pax 1kg',     100),
  ('Teh',             'solid', 'g',    250, 'pack 250g',    50),
  ('Gula pasir',      'solid', 'g',   1000, 'pax 1kg',     200),
  ('Lemon kering',    'solid', 'pcs',   20, 'pack 20pcs',    5),

  -- Susu (1 liter = 1000 ml)
  ('Susu UHT',        'liquid', 'ml', 1000, 'botol 1L',    1000),
  ('Fresh Milk',      'liquid', 'ml', 1000, 'botol 1L',    1000),
  ('Creamer cair',    'liquid', 'ml', 1000, 'botol 1L',     300),
  ('Susu Evaporasi',  'liquid', 'ml',  380, 'kaleng',       200),
  ('SKM',             'liquid', 'ml',  500, 'pouch 500ml',  100),

  -- All Varian Syrup (1 botol = 750 ml)
  ('Sirup All Varian','liquid', 'ml',  750, 'botol 750ml',  150),
  ('Sirup Strawberry','liquid', 'ml',  750, 'botol 750ml',  150),
  ('Sirup Lemon',     'liquid', 'ml',  750, 'botol 750ml',  150),
  ('Sirup Peach',     'liquid', 'ml',  750, 'botol 750ml',  150),
  ('Sirup Banana',    'liquid', 'ml',  750, 'botol 750ml',  150),
  ('Simple Syrup',    'liquid', 'ml',  750, 'botol 750ml',  150),

  -- Cairan Pendukung
  ('Jus jeruk',       'liquid', 'ml', 1000, 'botol 1L',     300),
  ('Air mineral',     'liquid', 'ml', 19000,'galon 19L',   2000)
on conflict (name) do update set
  category  = excluded.category,
  unit      = excluded.unit,
  pack_size = excluded.pack_size,
  pack_name = excluded.pack_name,
  min_stock = excluded.min_stock;

-- ---------- 2. DAFTAR MENU SOP ----------
-- Harga jual diset 0 jika belum diisi (silakan isi di tab Pengaturan > Menu & Harga / Kalkulator HPP)
insert into public.menus (name, price, is_active) values
  ('Single Shot Espresso',       0, true),
  ('Es Kopi Susu / Latte',       0, true),
  ('Kopi Susu Panas / Hot Latte',0, true),
  ('Red Bloom Americano',        0, true),
  ('Americano / Long Black',     0, true),
  ('Roasted Milk Tea',           0, true),
  ('Matcha Latte',               0, true),
  ('Coklat',                     0, true),
  ('Strawberry Milk',            0, true),
  ('Banana Milk',                0, true),
  ('Peach Americano',            0, true),
  ('Tea Series',                 0, true)
on conflict (name) do nothing;

-- ---------- 3. RESEP STANDAR SESUAI SOP ----------
-- Catatan espresso: 18 gr biji kopi = 40 ml espresso (0.45 gr/ml)
--   * 30 ml espresso = 13.5 gr biji kopi
--   * 25 ml espresso = 11.25 gr biji kopi
--   * 20 ml espresso = 9 gr biji kopi
insert into public.recipe_items (menu_id, ingredient_id, qty)
select m.id, i.id, v.qty
from (values
  -- 1. Single Shot Espresso (30 ml espresso)
  ('Single Shot Espresso', 'Biji kopi', 13.5),

  -- 3. All Varian Es Kopi Susu + Latte
  ('Es Kopi Susu / Latte', 'Sirup All Varian', 20),
  ('Es Kopi Susu / Latte', 'Susu UHT',        100),
  ('Es Kopi Susu / Latte', 'Creamer cair',     20),
  ('Es Kopi Susu / Latte', 'Biji kopi',        11.25),

  -- 4. All Kopi Susu Panas / Hot + Latte (susu mug full ~150 ml, 20 ml espresso = 9 gr)
  ('Kopi Susu Panas / Hot Latte', 'Sirup All Varian', 20),
  ('Kopi Susu Panas / Hot Latte', 'Susu UHT',        150),
  ('Kopi Susu Panas / Hot Latte', 'Creamer cair',     20),
  ('Kopi Susu Panas / Hot Latte', 'Biji kopi',         9),

  -- 5. Red Bloom Americano
  ('Red Bloom Americano', 'Sirup Strawberry', 15),
  ('Red Bloom Americano', 'Sirup Lemon',       5),
  ('Red Bloom Americano', 'Jus jeruk',        60),
  ('Red Bloom Americano', 'Air mineral',      30),
  ('Red Bloom Americano', 'Biji kopi',        13.5),
  ('Red Bloom Americano', 'Lemon kering',      1),

  -- 6. Americano / Long Black
  ('Americano / Long Black', 'Air mineral', 90),
  ('Americano / Long Black', 'Biji kopi',   13.5),

  -- 7. Roasted Milk Tea (proporsi per porsi 120ml dari batch 25g teh, 75g gula, 500ml susu + 30ml evaporasi)
  ('Roasted Milk Tea', 'Teh',            6),
  ('Roasted Milk Tea', 'Gula pasir',    18),
  ('Roasted Milk Tea', 'Fresh Milk',   120),
  ('Roasted Milk Tea', 'Susu Evaporasi',30),

  -- 8a. Matcha Latte
  ('Matcha Latte', 'SKM',            3),
  ('Matcha Latte', 'Air mineral',  100),
  ('Matcha Latte', 'Bubuk Matcha',  15),
  ('Matcha Latte', 'Susu UHT',     100),
  ('Matcha Latte', 'Creamer bubuk',  5),
  ('Matcha Latte', 'Simple Syrup',   5),

  -- 8b. Coklat
  ('Coklat', 'SKM',            3),
  ('Coklat', 'Air mineral',  100),
  ('Coklat', 'Bubuk Coklat',  15),
  ('Coklat', 'Susu UHT',     100),
  ('Coklat', 'Creamer bubuk',  5),
  ('Coklat', 'Simple Syrup',   5),

  -- 9a. Strawberry Milk
  ('Strawberry Milk', 'Susu UHT',        150),
  ('Strawberry Milk', 'Sirup Strawberry', 20),

  -- 9b. Banana Milk
  ('Banana Milk', 'Susu UHT',     150),
  ('Banana Milk', 'Sirup Banana',  20),

  -- 10. Peach Americano
  ('Peach Americano', 'Biji kopi',   13.5),
  ('Peach Americano', 'Sirup Peach', 20),
  ('Peach Americano', 'Air mineral', 90),

  -- 11. Tea Series
  ('Tea Series', 'Teh',              2),
  ('Tea Series', 'Sirup All Varian',20),
  ('Tea Series', 'Air mineral',     20),
  ('Tea Series', 'Simple Syrup',     5)
) as v(menu_name, ing_name, qty)
join public.menus m on m.name = v.menu_name
join public.ingredients i on i.name = v.ing_name
on conflict (menu_id, ingredient_id) do update set
  qty = excluded.qty;
