-- =====================================================================
-- BnB (Brew and Bloom) - Upgrade Produksi Bahan Sendiri & Riwayat Harga
-- Jalankan SELURUHNYA di Supabase > SQL Editor > New query > Run
-- Aman dijalankan berulang kali (idempoten).
-- =====================================================================

-- 1. Tambah kolom harga sebelumnya & penanda bahan buatan sendiri
alter table public.ingredients
  add column if not exists prev_pack_price numeric(12,2) not null default 0,
  add column if not exists is_homemade boolean not null default false;

-- 2. Tambah kolom harga per kemasan & selisih % pada tabel purchases (pisah riwayat harga lama vs baru)
alter table public.purchases
  add column if not exists pack_price numeric(12,2) not null default 0,
  add column if not exists price_diff_pct numeric(8,2) not null default 0;

-- 3. Tabel Produksi Bahan Sendiri (contoh: Simple Syrup, Sirup Lemon)
create table if not exists public.prep_batches (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id),
  target_ingredient_id bigint not null references public.ingredients(id),
  output_qty numeric(12,3) not null check (output_qty > 0),
  extra_cost numeric(12,2) not null default 0,
  total_cost numeric(12,2) not null default 0,
  unit_cost numeric(12,4) not null default 0,
  note text,
  created_at timestamptz not null default now()
);

create table if not exists public.prep_batch_items (
  id bigint generated always as identity primary key,
  prep_batch_id bigint not null references public.prep_batches(id) on delete cascade,
  ingredient_id bigint not null references public.ingredients(id),
  qty numeric(12,3) not null check (qty > 0),
  cost numeric(12,2) not null default 0
);

alter table public.prep_batches enable row level security;
alter table public.prep_batch_items enable row level security;

drop policy if exists "anggota baca prep" on public.prep_batches;
drop policy if exists "anggota baca prep items" on public.prep_batch_items;
create policy "anggota baca prep" on public.prep_batches for select to authenticated using (public.is_member());
create policy "anggota baca prep items" on public.prep_batch_items for select to authenticated using (public.is_member());

grant select on public.prep_batches, public.prep_batch_items to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- 4. Perbarui create_purchase: catat harga beli per transaksi + update harga patokan ('avg' / 'new' / 'keep')
drop function if exists public.create_purchase(bigint, numeric, numeric);
drop function if exists public.create_purchase(bigint, numeric, numeric, text);

create or replace function public.create_purchase(
  p_ingredient_id bigint,
  p_pack_qty numeric,
  p_total_cost numeric default 0,
  p_price_mode text default 'avg'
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
begin
  if not public.is_member() then raise exception 'Tidak diizinkan'; end if;
  if p_pack_qty is null or p_pack_qty <= 0 then raise exception 'Jumlah tidak valid'; end if;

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

  insert into public.purchases (user_id, ingredient_id, pack_qty, base_qty, total_cost, purchased_at, pack_price, price_diff_pct)
  values (auth.uid(), v_ing.id, p_pack_qty, v_base, coalesce(p_total_cost, 0), v_today, v_new_pack_price, v_diff_pct)
  returning id into v_id;

  -- Hitung harga patokan HPP baru sesuai mode pilihan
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
    insert into public.cash_entries (type, amount, entry_date, description)
    values ('expense', p_total_cost, v_today, 'Pembelian ' || v_ing.name);
  end if;

  return v_id;
end $$;

revoke execute on function public.create_purchase(bigint, numeric, numeric, text) from public, anon;
grant execute on function public.create_purchase(bigint, numeric, numeric, text) to authenticated;

-- 5. Fungsi Produksi Bahan Sendiri (Batch Prep): potong bahan penyusun, tambah stok hasil jadi, hitung harga dasar
-- p_items contoh: [{"ingredient_id": 6, "qty": 1000}, {"ingredient_id": 20, "qty": 1000}]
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
    insert into public.cash_entries (type, amount, entry_date, description)
    values ('expense', p_extra_cost, (now() at time zone 'Asia/Jakarta')::date, 'Biaya produksi ' || v_target.name);
  end if;

  return v_batch_id;
end $$;

revoke execute on function public.create_prep_batch(bigint, numeric, numeric, jsonb, text, boolean) from public, anon;
grant execute on function public.create_prep_batch(bigint, numeric, numeric, jsonb, text, boolean) to authenticated;
