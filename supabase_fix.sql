-- =====================================================================
-- BnB (Brew and Bloom) - Perbaikan Pendaftaran & Profil Akun
-- Jalankan SELURUHNYA di Supabase > SQL Editor > New query > Run
-- Aman dijalankan berulang kali (idempoten).
-- =====================================================================

-- 1. Pastikan tabel app_settings ada & pendaftaran karyawan TERBUKA secara default
create table if not exists public.app_settings (
  id int primary key default 1 check (id = 1),
  allow_staff_signup boolean not null default true
);

alter table public.app_settings
  alter column allow_staff_signup set default true;

insert into public.app_settings (id, allow_staff_signup)
values (1, true)
on conflict (id) do update set allow_staff_signup = true;

alter table public.app_settings enable row level security;
drop policy if exists "anggota baca" on public.app_settings;
drop policy if exists "pemilik ubah" on public.app_settings;
create policy "anggota baca" on public.app_settings for select to authenticated using (public.is_member());
create policy "pemilik ubah" on public.app_settings for update to authenticated using (public.is_owner()) with check (public.is_owner());
grant select, update on public.app_settings to authenticated;

-- 2. Backfill profil untuk akun yang sudah terlanjur daftar di auth.users tapi belum punya profil
--    (Akun paling awal jadi 'owner' jika belum ada owner, sisanya jadi 'staff')
do $$
declare
  u record;
  v_has_owner boolean;
begin
  for u in
    select au.id, au.email, au.raw_user_meta_data
    from auth.users au
    left join public.profiles p on p.id = au.id
    where p.id is null
    order by au.created_at asc
  loop
    select exists (select 1 from public.profiles where role = 'owner') into v_has_owner;
    insert into public.profiles (id, name, role)
    values (
      u.id,
      coalesce(nullif(u.raw_user_meta_data->>'name', ''), split_part(u.email, '@', 1)),
      case when not v_has_owner then 'owner' else 'staff' end
    )
    on conflict (id) do nothing;
  end loop;
end $$;

-- 3. Trigger pendaftaran baru:
--    * Akun pertama otomatis jadi 'owner'
--    * Akun berikutnya otomatis jadi 'staff' (karyawan) selama allow_staff_signup = true
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_has_owner boolean;
  v_open boolean;
  v_role text;
begin
  select exists (select 1 from public.profiles where role = 'owner') into v_has_owner;
  if not v_has_owner then
    v_role := 'owner';
  else
    select allow_staff_signup into v_open from public.app_settings where id = 1;
    if not coalesce(v_open, true) then
      raise exception 'Pendaftaran karyawan sedang ditutup oleh pemilik';
    end if;
    v_role := 'staff';
  end if;

  insert into public.profiles (id, name, role)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data->>'name', ''), split_part(new.email, '@', 1)),
    v_role
  )
  on conflict (id) do nothing;

  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 4. Status pendaftaran untuk halaman login:
--    'owner' (belum ada pemilik), 'staff' (pendaftaran karyawan terbuka), 'closed' (ditutup pemilik)
create or replace function public.signup_status()
returns text language sql stable security definer set search_path = public as $$
  select case
    when not exists (select 1 from public.profiles where role = 'owner') then 'owner'
    when coalesce((select allow_staff_signup from public.app_settings where id = 1), true) then 'staff'
    else 'closed'
  end;
$$;
grant execute on function public.signup_status() to anon, authenticated;
