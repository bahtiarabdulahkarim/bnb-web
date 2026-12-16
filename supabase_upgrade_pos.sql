-- =====================================================================
-- BnB (Brew and Bloom) - Upgrade POS, HPP, Modal Awal, QRIS/Cash, Struk
-- Jalankan SELURUHNYA di Supabase > SQL Editor > New query > Run
-- Aman dijalankan berulang kali (idempoten).
-- =====================================================================

-- 1. Harga beli bahan baku (per kemasan / per satuan dasar jika pack_size null)
alter table public.ingredients
  add column if not exists pack_price numeric(12,2) not null default 0;

-- 2. Biaya operasional per porsi menu (untuk hitung HPP otomatis)
alter table public.menus
  add column if not exists operational_cost numeric(12,2) not null default 0;

-- 3. Metode pembayaran (cash / qris) & nominal bayar/kembalian pada transaksi penjualan
alter table public.sales
  add column if not exists payment_method text not null default 'cash' check (payment_method in ('cash','qris')),
  add column if not exists paid_amount numeric(12,2) not null default 0,
  add column if not exists change_amount numeric(12,2) not null default 0;

-- 4. Tabel Modal Awal / Shift Kasir harian
create table if not exists public.cash_shifts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id),
  shift_date date not null default ((now() at time zone 'Asia/Jakarta')::date),
  opening_cash numeric(12,2) not null default 0 check (opening_cash >= 0),
  note text,
  opened_at timestamptz not null default now(),
  unique (shift_date)
);

alter table public.cash_shifts enable row level security;
drop policy if exists "anggota baca shift" on public.cash_shifts;
drop policy if exists "anggota buat shift" on public.cash_shifts;
drop policy if exists "pemilik ubah shift" on public.cash_shifts;

create policy "anggota baca shift" on public.cash_shifts
  for select to authenticated using (public.is_member());
create policy "anggota buat shift" on public.cash_shifts
  for insert to authenticated with check (public.is_member());
create policy "pemilik ubah shift" on public.cash_shifts
  for update to authenticated using (public.is_owner()) with check (public.is_owner());

grant select, insert, update on public.cash_shifts to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- 5. Perbarui fungsi create_sale agar mendukung metode pembayaran (cash/qris) & uang diterima
drop function if exists public.create_sale(jsonb);
drop function if exists public.create_sale(jsonb, text, numeric);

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

  insert into public.cash_entries (type, amount, entry_date, description, sale_id)
  values (
    'income',
    v_total,
    (now() at time zone 'Asia/Jakarta')::date,
    'Penjualan #' || v_sale_id || ' (' || case when v_method = 'qris' then 'QRIS' else 'Tunai' end || ')',
    v_sale_id
  );

  return v_sale_id;
end $$;

revoke execute on function public.create_sale(jsonb, text, numeric) from public, anon;
grant execute on function public.create_sale(jsonb, text, numeric) to authenticated;
