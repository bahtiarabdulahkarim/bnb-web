-- =====================================================================
-- BnB (Brew and Bloom) - Pemisahan Kas Kasir vs Kas Owner, Gaji & Keuangan Owner
-- Jalankan SELURUHNYA di Supabase > SQL Editor > New query > Run
-- Aman dijalankan berulang kali (idempoten).
-- =====================================================================

-- 1. Tambah kolom sumber kas (wallet), kategori, pencatat, dan nama karyawan pada cash_entries
alter table public.cash_entries
  add column if not exists wallet text not null default 'kas_kasir'
    check (wallet in ('kas_kasir', 'kas_owner')),
  add column if not exists category text not null default 'lainnya',
  add column if not exists user_id uuid references auth.users(id),
  add column if not exists employee_name text;

-- Backfill data lama agar rapi (hanya untuk baris yang kategorinya masih default)
update public.cash_entries
set
  wallet = case when description ilike '%(QRIS)%' then 'kas_owner' else 'kas_kasir' end,
  category = 'penjualan'
where sale_id is not null and category = 'lainnya';

update public.cash_entries
set wallet = 'kas_owner', category = 'belanja_bahan'
where description like 'Pembelian %' and type = 'expense' and category = 'lainnya';

update public.cash_entries
set wallet = 'kas_owner', category = 'produksi_bahan'
where description like 'Biaya produksi %' and type = 'expense' and category = 'lainnya';

-- 2. Tambah kolom sumber dana (wallet) pada tabel purchases
alter table public.purchases
  add column if not exists wallet text not null default 'kas_owner'
    check (wallet in ('kas_kasir', 'kas_owner'));

-- 3. Perbarui RLS cash_entries:
--    - Pemilik bisa akses penuh semua catatan kas (kas_kasir & kas_owner)
--    - Karyawan/Barista hanya bisa baca & catat pengeluaran dari laci kasir (kas_kasir)
alter table public.cash_entries enable row level security;
drop policy if exists "anggota baca kas" on public.cash_entries;
drop policy if exists "anggota catat kas" on public.cash_entries;
drop policy if exists "pemilik kelola kas" on public.cash_entries;
drop policy if exists "kas_select_policy" on public.cash_entries;
drop policy if exists "kas_insert_policy" on public.cash_entries;
drop policy if exists "kas_owner_modify_policy" on public.cash_entries;
drop policy if exists "kas_owner_delete_policy" on public.cash_entries;

create policy "kas_select_policy" on public.cash_entries
  for select to authenticated
  using (public.is_owner() or (public.is_member() and wallet = 'kas_kasir'));

create policy "kas_insert_policy" on public.cash_entries
  for insert to authenticated
  with check (
    public.is_owner()
    or (
      public.is_member()
      and wallet = 'kas_kasir'
      and type = 'expense'
      and category = 'pengeluaran_kasir'
    )
  );

create policy "kas_owner_modify_policy" on public.cash_entries
  for update to authenticated
  using (public.is_owner())
  with check (public.is_owner());

create policy "kas_owner_delete_policy" on public.cash_entries
  for delete to authenticated
  using (public.is_owner());

grant select, insert, update, delete on public.cash_entries to authenticated;

-- 4. Perbarui create_sale: Tunai -> kas_kasir, QRIS -> kas_owner
create or replace function public.create_sale(
  p_items jsonb,
  p_payment_method text default 'cash',
  p_paid_amount numeric default null
)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_sale_id bigint;
  v_total numeric := 0;
  v_paid numeric;
  v_change numeric := 0;
  v_method text;
  v_wallet text;
  v_item jsonb;
  v_menu public.menus%rowtype;
  v_qty int;
  r record;
begin
  if not public.is_member() then raise exception 'Tidak diizinkan'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Keranjang kosong';
  end if;

  v_method := lower(coalesce(p_payment_method, 'cash'));
  if v_method not in ('cash', 'qris') then
    raise exception 'Metode pembayaran harus cash atau qris';
  end if;

  v_wallet := case when v_method = 'qris' then 'kas_owner' else 'kas_kasir' end;

  insert into public.sales (user_id, sold_at, total, payment_method, paid_amount, change_amount)
  values (auth.uid(), now(), 0, v_method, 0, 0)
  returning id into v_sale_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_item->>'qty')::int;
    if v_qty is null or v_qty <= 0 then raise exception 'Jumlah tidak valid'; end if;

    select * into v_menu from public.menus
    where id = (v_item->>'menu_id')::bigint and is_active;
    if not found then raise exception 'Menu tidak ditemukan atau tidak aktif'; end if;

    insert into public.sale_items (sale_id, menu_id, qty, price, subtotal)
    values (v_sale_id, v_menu.id, v_qty, v_menu.price, v_menu.price * v_qty);
    v_total := v_total + v_menu.price * v_qty;

    for r in select ingredient_id, qty as rqty from public.recipe_items where menu_id = v_menu.id loop
      update public.ingredients set stock = stock - r.rqty * v_qty where id = r.ingredient_id;
      insert into public.stock_movements (ingredient_id, type, qty, ref_type, ref_id)
      values (r.ingredient_id, 'sale', -(r.rqty * v_qty), 'sale', v_sale_id);
    end loop;
  end loop;

  if v_method = 'qris' then
    v_paid := v_total;
    v_change := 0;
  else
    v_paid := coalesce(p_paid_amount, v_total);
    if v_paid < v_total then
      raise exception 'Uang tunai kurang dari total tagihan';
    end if;
    v_change := v_paid - v_total;
  end if;

  update public.sales
  set total = v_total, paid_amount = v_paid, change_amount = v_change
  where id = v_sale_id;

  insert into public.cash_entries (type, amount, entry_date, description, sale_id, wallet, category, user_id)
  values (
    'income',
    v_total,
    (now() at time zone 'Asia/Jakarta')::date,
    'Penjualan #' || v_sale_id || ' (' || case when v_method = 'qris' then 'QRIS' else 'Tunai' end || ')',
    v_sale_id,
    v_wallet,
    'penjualan',
    auth.uid()
  );

  return v_sale_id;
end $$;

revoke execute on function public.create_sale(jsonb, text, numeric) from public, anon;
grant execute on function public.create_sale(jsonb, text, numeric) to authenticated;

-- 5. Perbarui create_purchase agar mendukung p_wallet ('kas_owner' atau 'kas_kasir')
drop function if exists public.create_purchase(bigint, numeric, numeric, text);
drop function if exists public.create_purchase(bigint, numeric, numeric, text, text);

create or replace function public.create_purchase(
  p_ingredient_id bigint,
  p_pack_qty numeric,
  p_total_cost numeric default 0,
  p_price_mode text default 'avg',
  p_wallet text default 'kas_owner'
)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_ing public.ingredients%rowtype;
  v_base numeric;
  v_id bigint;
  v_today date := (now() at time zone 'Asia/Jakarta')::date;
  v_new_pack_price numeric := 0;
  v_old_pack_price numeric := 0;
  v_diff_pct numeric := 0;
  v_final_pack_price numeric;
  v_old_stock_pos numeric;
  v_pack_size numeric;
  v_wallet text;
begin
  if not public.is_member() then raise exception 'Tidak diizinkan'; end if;
  if p_pack_qty is null or p_pack_qty <= 0 then raise exception 'Jumlah tidak valid'; end if;

  v_wallet := lower(coalesce(p_wallet, 'kas_owner'));
  if v_wallet not in ('kas_kasir', 'kas_owner') then
    v_wallet := 'kas_owner';
  end if;

  select * into v_ing from public.ingredients where id = p_ingredient_id for update;
  if not found then raise exception 'Bahan tidak ditemukan'; end if;

  v_pack_size := coalesce(nullif(v_ing.pack_size, 0), 1);
  v_base := p_pack_qty * v_pack_size;
  v_old_pack_price := coalesce(v_ing.pack_price, 0);

  if coalesce(p_total_cost, 0) > 0 then
    v_new_pack_price := round(p_total_cost / p_pack_qty, 2);
  else
    v_new_pack_price := v_old_pack_price;
  end if;

  if v_old_pack_price > 0 and v_new_pack_price > 0 then
    v_diff_pct := round(((v_new_pack_price - v_old_pack_price) / v_old_pack_price) * 100, 2);
  end if;

  insert into public.purchases (user_id, ingredient_id, pack_qty, base_qty, total_cost, purchased_at, pack_price, price_diff_pct, wallet)
  values (auth.uid(), v_ing.id, p_pack_qty, v_base, coalesce(p_total_cost, 0), v_today, v_new_pack_price, v_diff_pct, v_wallet)
  returning id into v_id;

  v_final_pack_price := v_old_pack_price;
  if coalesce(p_total_cost, 0) > 0 then
    if v_old_pack_price <= 0 or lower(coalesce(p_price_mode, 'avg')) = 'new' then
      v_final_pack_price := v_new_pack_price;
    elsif lower(coalesce(p_price_mode, 'avg')) = 'avg' then
      v_old_stock_pos := greatest(v_ing.stock, 0);
      if (v_old_stock_pos + v_base) > 0 then
        v_final_pack_price := round(
          ((v_old_stock_pos / v_pack_size) * v_old_pack_price + p_pack_qty * v_new_pack_price)
          / ((v_old_stock_pos + v_base) / v_pack_size),
          2
        );
      else
        v_final_pack_price := v_new_pack_price;
      end if;
    end if;
  end if;

  update public.ingredients
  set
    stock = stock + v_base,
    prev_pack_price = case when v_final_pack_price <> v_old_pack_price then v_old_pack_price else prev_pack_price end,
    pack_price = v_final_pack_price
  where id = v_ing.id;

  insert into public.stock_movements (ingredient_id, type, qty, ref_type, ref_id)
  values (v_ing.id, 'purchase', v_base, 'purchase', v_id);

  if coalesce(p_total_cost, 0) > 0 then
    insert into public.cash_entries (type, amount, entry_date, description, wallet, category, user_id)
    values ('expense', p_total_cost, v_today, 'Pembelian ' || v_ing.name, v_wallet, 'belanja_bahan', auth.uid());
  end if;

  return v_id;
end $$;

revoke execute on function public.create_purchase(bigint, numeric, numeric, text, text) from public, anon;
grant execute on function public.create_purchase(bigint, numeric, numeric, text, text) to authenticated;

-- 6. Perbarui create_prep_batch agar biaya tambahan masuk ke kas_owner / produksi_bahan
create or replace function public.create_prep_batch(
  p_target_ingredient_id bigint,
  p_output_qty numeric,
  p_extra_cost numeric default 0,
  p_items jsonb default '[]'::jsonb,
  p_note text default null,
  p_update_price boolean default true
)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_target public.ingredients%rowtype;
  v_item jsonb;
  v_ing public.ingredients%rowtype;
  v_qty numeric;
  v_unit_cost numeric;
  v_item_cost numeric;
  v_total_cost numeric := coalesce(p_extra_cost, 0);
  v_batch_id bigint;
  v_new_unit_cost numeric;
  v_new_pack_price numeric;
  v_pack_size numeric;
begin
  if not public.is_member() then raise exception 'Tidak diizinkan'; end if;
  if p_output_qty is null or p_output_qty <= 0 then raise exception 'Jumlah hasil produksi harus > 0'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Pilih minimal satu bahan penyusun';
  end if;

  select * into v_target from public.ingredients where id = p_target_ingredient_id for update;
  if not found then raise exception 'Bahan hasil produksi tidak ditemukan'; end if;

  insert into public.prep_batches (user_id, target_ingredient_id, output_qty, extra_cost, total_cost, unit_cost, note)
  values (auth.uid(), v_target.id, p_output_qty, coalesce(p_extra_cost, 0), 0, 0, p_note)
  returning id into v_batch_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_item->>'qty')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'Takaran bahan penyusun tidak valid'; end if;

    select * into v_ing from public.ingredients where id = (v_item->>'ingredient_id')::bigint for update;
    if not found then raise exception 'Bahan penyusun tidak ditemukan'; end if;

    v_pack_size := coalesce(nullif(v_ing.pack_size, 0), 1);
    v_unit_cost := coalesce(v_ing.pack_price, 0) / v_pack_size;
    v_item_cost := round(v_qty * v_unit_cost, 2);
    v_total_cost := v_total_cost + v_item_cost;

    insert into public.prep_batch_items (prep_batch_id, ingredient_id, qty, cost)
    values (v_batch_id, v_ing.id, v_qty, v_item_cost);

    update public.ingredients set stock = stock - v_qty where id = v_ing.id;
    insert into public.stock_movements (ingredient_id, type, qty, ref_type, ref_id, note)
    values (v_ing.id, 'manual', -v_qty, 'prep', v_batch_id, 'Produksi ' || v_target.name);
  end loop;

  v_new_unit_cost := round(v_total_cost / p_output_qty, 4);
  v_pack_size := coalesce(nullif(v_target.pack_size, 0), 1);
  v_new_pack_price := round(v_new_unit_cost * v_pack_size, 2);

  update public.prep_batches
  set total_cost = round(v_total_cost, 2), unit_cost = v_new_unit_cost
  where id = v_batch_id;

  update public.ingredients
  set
    stock = stock + p_output_qty,
    is_homemade = true,
    prev_pack_price = case when p_update_price and coalesce(pack_price, 0) <> v_new_pack_price then coalesce(pack_price, 0) else prev_pack_price end,
    pack_price = case when p_update_price then v_new_pack_price else pack_price end
  where id = v_target.id;

  insert into public.stock_movements (ingredient_id, type, qty, ref_type, ref_id, note)
  values (v_target.id, 'manual', p_output_qty, 'prep', v_batch_id, 'Hasil produksi #' || v_batch_id);

  if coalesce(p_extra_cost, 0) > 0 then
    insert into public.cash_entries (type, amount, entry_date, description, wallet, category, user_id)
    values ('expense', p_extra_cost, (now() at time zone 'Asia/Jakarta')::date, 'Biaya produksi ' || v_target.name, 'kas_owner', 'produksi_bahan', auth.uid());
  end if;

  return v_batch_id;
end $$;

-- 7. Fungsi Setor / Tarik Kas antara Laci Kasir dan Kas Owner (khusus Pemilik)
create or replace function public.transfer_cash(
  p_direction text,
  p_amount numeric,
  p_date date default ((now() at time zone 'Asia/Jakarta')::date),
  p_note text default null
)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_dir text := lower(coalesce(p_direction, ''));
  v_note text := coalesce(nullif(trim(p_note), ''), case when v_dir = 'kasir_to_owner' then 'Setoran tunai laci ke Owner' else 'Tambah modal ke laci kasir' end);
begin
  if not public.is_owner() then raise exception 'Hanya pemilik yang dapat memindahkan kas'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Nominal harus lebih dari 0'; end if;
  if v_dir not in ('kasir_to_owner', 'owner_to_kasir') then
    raise exception 'Arah transfer tidak valid';
  end if;

  if v_dir = 'kasir_to_owner' then
    insert into public.cash_entries (type, amount, entry_date, description, wallet, category, user_id)
    values ('expense', p_amount, p_date, v_note, 'kas_kasir', 'setor_tarik', auth.uid());

    insert into public.cash_entries (type, amount, entry_date, description, wallet, category, user_id)
    values ('income', p_amount, p_date, v_note, 'kas_owner', 'setor_tarik', auth.uid());
  else
    insert into public.cash_entries (type, amount, entry_date, description, wallet, category, user_id)
    values ('expense', p_amount, p_date, v_note, 'kas_owner', 'setor_tarik', auth.uid());

    insert into public.cash_entries (type, amount, entry_date, description, wallet, category, user_id)
    values ('income', p_amount, p_date, v_note, 'kas_kasir', 'setor_tarik', auth.uid());
  end if;
end $$;

revoke execute on function public.transfer_cash(text, numeric, date, text) from public, anon;
grant execute on function public.transfer_cash(text, numeric, date, text) to authenticated;
