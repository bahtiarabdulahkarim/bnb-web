-- =====================================================================
-- BnB (Brew and Bloom) - Upgrade v2:
--   1. Pembelian stok tidak otomatis masuk kas (dicatat manual + foto struk)
--   2. Foto kondisi 4 area (Bar, Lantai 2, Ruang Tengah, Kamar Mandi) saat Buka & Tutup Shift
--   3. Tutup Shift Kasir + Pantauan Shift & Galeri Foto untuk Owner
--   4. Pengaturan Struk Penjualan & Profil Kafe + Profil Akun di Settings
-- Jalankan SELURUHNYA di Supabase > SQL Editor > New query > Run
-- =====================================================================

-- 1. Kolom foto struk belanja pada cash_entries
alter table public.cash_entries
  add column if not exists receipt_url text;

-- 2. Perbarui create_purchase agar TIDAK otomatis mencatat ke cash_entries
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

  -- Catatan: Pengeluaran kas belanja tidak lagi masuk otomatis ke cash_entries.
  -- Pemilik/kasir mencatat total belanja hari ini secara manual di Kas beserta foto struk.

  return v_id;
end $$;

-- 3. Perbarui tabel cash_shifts untuk mendukung Tutup Shift & nama kasir
alter table public.cash_shifts
  add column if not exists opened_by_name text,
  add column if not exists closed_at timestamptz,
  add column if not exists closed_by uuid references auth.users(id),
  add column if not exists closed_by_name text,
  add column if not exists closing_cash numeric(12,2),
  add column if not exists expected_cash numeric(12,2),
  add column if not exists closing_note text;

drop policy if exists "pemilik ubah shift" on public.cash_shifts;
drop policy if exists "anggota tutup shift" on public.cash_shifts;
create policy "anggota tutup shift" on public.cash_shifts
  for update to authenticated
  using (public.is_member())
  with check (public.is_member());

-- 4. Tabel foto kondisi kafe saat Buka & Tutup Shift
create table if not exists public.shift_photos (
  id bigint generated always as identity primary key,
  shift_id bigint not null references public.cash_shifts(id) on delete cascade,
  phase text not null check (phase in ('open', 'close')),
  area text not null check (area in ('bar', 'lantai_2', 'ruang_tengah', 'kamar_mandi')),
  photo_url text not null,
  taken_at timestamptz not null default now(),
  taken_by uuid references auth.users(id),
  cashier_name text not null,
  location_text text,
  lat double precision,
  lng double precision
);

alter table public.shift_photos enable row level security;
drop policy if exists "anggota baca foto shift" on public.shift_photos;
drop policy if exists "anggota tambah foto shift" on public.shift_photos;
drop policy if exists "pemilik hapus foto shift" on public.shift_photos;

create policy "anggota baca foto shift" on public.shift_photos
  for select to authenticated using (public.is_member());
create policy "anggota tambah foto shift" on public.shift_photos
  for insert to authenticated with check (public.is_member());
create policy "pemilik hapus foto shift" on public.shift_photos
  for delete to authenticated using (public.is_owner());

grant select, insert, delete on public.shift_photos to authenticated;

-- 5. Pengaturan Profil Kafe & Struk Penjualan di app_settings
alter table public.app_settings
  add column if not exists cafe_name text not null default 'BREW AND BLOOM',
  add column if not exists cafe_subtitle text not null default 'Kafe Usaha Keluarga · Wonogiri',
  add column if not exists cafe_phone text not null default '',
  add column if not exists receipt_footer text not null default E'Terima kasih sudah berkunjung!\nSimpan struk ini sebagai bukti pembayaran.',
  add column if not exists receipt_show_cashier boolean not null default true,
  add column if not exists receipt_show_method boolean not null default true;

-- 6. Fungsi aman untuk mengubah nama profil sendiri (tanpa bisa mengubah role)
create or replace function public.update_my_profile(p_name text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_name text := trim(coalesce(p_name, ''));
begin
  if auth.uid() is null then raise exception 'Belum login'; end if;
  if length(v_name) < 2 then raise exception 'Nama minimal 2 karakter'; end if;
  update public.profiles set name = v_name where id = auth.uid();
end $$;

revoke execute on function public.update_my_profile(text) from public, anon;
grant execute on function public.update_my_profile(text) to authenticated;

-- 7. Bucket Storage untuk foto kondisi shift & foto struk belanja
insert into storage.buckets (id, name, public)
values ('bnb-photos', 'bnb-photos', true)
on conflict (id) do update set public = true;

drop policy if exists "bnb_photos_public_read" on storage.objects;
drop policy if exists "bnb_photos_auth_upload" on storage.objects;
drop policy if exists "bnb_photos_owner_delete" on storage.objects;

create policy "bnb_photos_public_read" on storage.objects
  for select using (bucket_id = 'bnb-photos');

create policy "bnb_photos_auth_upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'bnb-photos');

create policy "bnb_photos_owner_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'bnb-photos' and public.is_owner());
