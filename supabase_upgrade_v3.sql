-- =====================================================================
-- BnB (Brew and Bloom) - Upgrade v3:
--   1. Nama Customer pada transaksi penjualan & struk
--   2. Fitur Bayar Nanti (Open Bill / Tagihan Belum Lunas)
--   3. Fitur Split Bill (Bayar sebagian item & sisa tetap di Open Bill)
-- Jalankan SELURUHNYA di Supabase > SQL Editor > New query > Run
-- =====================================================================

-- 1. Tambah kolom customer_name pada tabel sales
alter table public.sales
  add column if not exists customer_name text;

-- 2. Perbarui create_sale agar mendukung p_customer_name
drop function if exists public.create_sale(jsonb, text, numeric);
drop function if exists public.create_sale(jsonb, text, numeric, text);

create or replace function public.create_sale(
  p_items jsonb,
  p_payment_method text default 'cash',
  p_paid_amount numeric default null,
  p_customer_name text default null
)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_sale_id bigint;
  v_total numeric := 0;
  v_paid numeric;
  v_change numeric := 0;
  v_method text;
  v_wallet text;
  v_cust text := nullif(trim(coalesce(p_customer_name, '')), '');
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

  insert into public.sales (user_id, sold_at, total, payment_method, paid_amount, change_amount, customer_name)
  values (auth.uid(), now(), 0, v_method, 0, 0, v_cust)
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
    'Penjualan #' || v_sale_id || ' (' || case when v_method = 'qris' then 'QRIS' else 'Tunai' end || coalesce(' · ' || v_cust, '') || ')',
    v_sale_id,
    v_wallet,
    'penjualan',
    auth.uid()
  );

  return v_sale_id;
end $$;

revoke execute on function public.create_sale(jsonb, text, numeric, text) from public, anon;
grant execute on function public.create_sale(jsonb, text, numeric, text) to authenticated;

-- 3. Tabel Open Bills (Bayar Nanti)
create table if not exists public.open_bills (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id),
  cashier_name text,
  customer_name text not null,
  items jsonb not null default '[]'::jsonb,
  total numeric(12,2) not null default 0,
  note text,
  created_at timestamptz not null default now()
);

alter table public.open_bills enable row level security;
drop policy if exists "anggota kelola open bills" on public.open_bills;
create policy "anggota kelola open bills" on public.open_bills
  for all to authenticated
  using (public.is_member())
  with check (public.is_member());

grant select, insert, update, delete on public.open_bills to authenticated;

-- 4. Fungsi Bayar Open Bill (mendukung Bayar Penuh & Split Bill per Item)
create or replace function public.pay_open_bill(
  p_bill_id bigint,
  p_items jsonb,
  p_payment_method text default 'cash',
  p_paid_amount numeric default null
)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_bill public.open_bills%rowtype;
  v_sale_id bigint;
  v_pay_map jsonb := '{}'::jsonb;
  v_item jsonb;
  v_new_items jsonb := '[]'::jsonb;
  v_new_total numeric := 0;
  v_mid text;
  v_orig_qty int;
  v_pay_qty int;
  v_rem_qty int;
  v_price numeric;
begin
  if not public.is_member() then raise exception 'Tidak diizinkan'; end if;

  select * into v_bill from public.open_bills where id = p_bill_id for update;
  if not found then raise exception 'Tagihan tidak ditemukan'; end if;

  v_sale_id := public.create_sale(p_items, p_payment_method, p_paid_amount, v_bill.customer_name);

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_mid := v_item->>'menu_id';
    v_pay_map := jsonb_set(
      v_pay_map,
      array[v_mid],
      to_jsonb(coalesce((v_pay_map->>v_mid)::int, 0) + (v_item->>'qty')::int)
    );
  end loop;

  for v_item in select * from jsonb_array_elements(v_bill.items) loop
    v_mid := v_item->>'menu_id';
    v_orig_qty := (v_item->>'qty')::int;
    v_pay_qty := coalesce((v_pay_map->>v_mid)::int, 0);
    v_rem_qty := greatest(v_orig_qty - v_pay_qty, 0);
    if v_rem_qty > 0 then
      v_price := coalesce((v_item->>'price')::numeric, 0);
      v_new_items := v_new_items || jsonb_build_array(
        jsonb_set(v_item, '{qty}', to_jsonb(v_rem_qty))
      );
      v_new_total := v_new_total + (v_price * v_rem_qty);
    end if;
  end loop;

  if jsonb_array_length(v_new_items) = 0 then
    delete from public.open_bills where id = p_bill_id;
  else
    update public.open_bills
    set items = v_new_items, total = v_new_total
    where id = p_bill_id;
  end if;

  return v_sale_id;
end $$;

revoke execute on function public.pay_open_bill(bigint, jsonb, text, numeric) from public, anon;
grant execute on function public.pay_open_bill(bigint, jsonb, text, numeric) to authenticated;
