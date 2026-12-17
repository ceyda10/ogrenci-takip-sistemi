-- ============================================================
--  Öğrenci Takip Sistemi — Supabase şeması
--  Supabase Dashboard → SQL Editor → bu dosyanın tamamını yapıştır → Run
--  Tekrar çalıştırılabilir. Eski sürüm kuruluysa onu da günceller
--  (öğrenci hesabına bağlı olmayan eski/örnek notlar silinir).
-- ============================================================

-- ---------- Profiller (auth.users ile 1-1) ----------
create table if not exists public.profiles (
  id             uuid primary key references auth.users (id) on delete cascade,
  full_name      text,
  email          text,
  role           text check (role in ('teacher', 'student')),
  student_number text,
  created_at     timestamptz not null default now()
);

create unique index if not exists profiles_student_number_key
  on public.profiles (student_number) where student_number is not null;

alter table public.profiles enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select to authenticated using (id = auth.uid());
-- Profil yazma işlemleri yalnızca aşağıdaki save_my_profile() fonksiyonu ile yapılır.

-- Yeni kullanıcı (e-posta veya Google) → otomatik profil
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text := new.raw_user_meta_data ->> 'role';
  v_num  text := nullif(trim(coalesce(new.raw_user_meta_data ->> 'student_number', '')), '');
begin
  if v_role not in ('teacher', 'student') then v_role := null; end if;
  if v_role = 'teacher' then v_num := null; end if;
  if v_num is not null and exists (select 1 from public.profiles where student_number = v_num) then
    v_num := null;
  end if;

  insert into public.profiles (id, full_name, email, role, student_number)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1)),
    new.email,
    v_role,
    v_num
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Kullanıcı kendi profilini kaydeder. Rol yalnızca ilk kez (boşken) seçilebilir.
create or replace function public.save_my_profile(
  p_full_name text,
  p_student_number text,
  p_role text default null
)
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_prof public.profiles;
  v_num  text := nullif(trim(coalesce(p_student_number, '')), '');
begin
  if v_uid is null then raise exception 'Oturum açılmamış'; end if;

  insert into public.profiles (id, email, full_name)
  select v_uid, u.email, split_part(u.email, '@', 1) from auth.users u where u.id = v_uid
  on conflict (id) do nothing;

  select * into v_prof from public.profiles where id = v_uid;

  if v_prof.role is null then
    if p_role not in ('teacher', 'student') or p_role is null then
      raise exception 'Lütfen bir rol seçin';
    end if;
    v_prof.role := p_role;
  end if;

  if v_prof.role = 'teacher' then v_num := null; end if;

  if v_num is not null and exists (
    select 1 from public.profiles where student_number = v_num and id <> v_uid
  ) then
    raise exception 'Bu öğrenci numarası başka bir hesaba bağlı';
  end if;

  update public.profiles
     set full_name      = coalesce(nullif(trim(p_full_name), ''), full_name),
         student_number = v_num,
         role           = v_prof.role
   where id = v_uid
  returning * into v_prof;

  return v_prof;
end;
$$;

create or replace function public.is_teacher()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'teacher');
$$;

create or replace function public.is_student(p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.profiles where id = p_id and role = 'student');
$$;

-- Eski sürümlerin fonksiyonları (dönüş tipleri değiştiği için) önce kaldırılır.
drop function if exists public.list_grades();
drop function if exists public.list_students();
drop function if exists public.save_course(bigint, text, jsonb);
drop function if exists public.save_student_grades(uuid, bigint, jsonb);

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end;
$$;

-- ---------- Dersler ----------
-- "Matematik" ve "matematik" aynı ders sayılır (büyük/küçük harf ve boşluk duyarsız benzersiz).
create table if not exists public.courses (
  id         bigint generated always as identity primary key,
  name       text not null check (length(trim(name)) > 0),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists courses_name_key on public.courses (lower(trim(name)));

-- ---------- Sınavlar (her dersin Vize, Final, Uygulama… ve yüzdeleri) ----------
create table if not exists public.assessments (
  id         bigint generated always as identity primary key,
  course_id  bigint not null references public.courses (id) on delete cascade,
  name       text not null check (length(trim(name)) > 0),
  weight     numeric(5, 2) not null check (weight > 0 and weight <= 100),
  sort_order integer not null default 0
);
create index if not exists assessments_course_idx on public.assessments (course_id);

alter table public.courses     enable row level security;
alter table public.assessments enable row level security;

drop policy if exists "courses_read"      on public.courses;
drop policy if exists "courses_teacher"   on public.courses;
drop policy if exists "assessments_read"  on public.assessments;
drop policy if exists "assessments_teacher" on public.assessments;
-- Herkes (giriş yapmış) ders yapısını görebilir; yalnızca öğretmenler değiştirebilir.
create policy "courses_read"        on public.courses     for select to authenticated using (true);
create policy "courses_teacher"     on public.courses     for all    to authenticated using (public.is_teacher()) with check (public.is_teacher());
create policy "assessments_read"    on public.assessments for select to authenticated using (true);
create policy "assessments_teacher" on public.assessments for all    to authenticated using (public.is_teacher()) with check (public.is_teacher());

-- ---------- Notlar: öğrenci hesabı × sınav ----------
create table if not exists public.grades (
  id            bigint generated always as identity primary key,
  student_id    uuid references public.profiles (id) on delete cascade,
  assessment_id bigint references public.assessments (id) on delete cascade,
  grade         integer not null check (grade between 0 and 100),
  created_by    uuid default auth.uid() references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- Eski sürümlerden geçiş ------------------------------------------------------
-- v1: öğrenci no/ad elle yazılıyordu → hesaba bağlı olmayan notlar silinir.
alter table public.grades add column if not exists student_id uuid references public.profiles (id) on delete cascade;
alter table public.grades add column if not exists assessment_id bigint references public.assessments (id) on delete cascade;
delete from public.grades where student_id is null;

-- v2: ders adı serbest metindi → her farklı ders (büyük/küçük harf birleştirilerek) bir ders olur,
--     mevcut notlar o dersin %100 ağırlıklı "Genel" sınavına taşınır.
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'grades' and column_name = 'course') then
    execute $m$
      insert into public.courses (name)
      select distinct on (lower(trim(course))) trim(course)
        from public.grades
       where assessment_id is null and course is not null and length(trim(course)) > 0
       order by lower(trim(course)), trim(course)
      on conflict do nothing
    $m$;
    execute $m$
      insert into public.assessments (course_id, name, weight, sort_order)
      select c.id, 'Genel', 100, 0
        from public.courses c
       where not exists (select 1 from public.assessments a where a.course_id = c.id)
    $m$;
    execute $m$
      update public.grades g
         set assessment_id = (select a.id from public.assessments a
                                join public.courses c on c.id = a.course_id
                               where lower(trim(c.name)) = lower(trim(g.course))
                               order by a.sort_order, a.id limit 1)
       where g.assessment_id is null
    $m$;
  end if;
end;
$$;

delete from public.grades where assessment_id is null;
-- Aynı öğrenci + sınav için birden fazla not varsa en yenisi kalır.
delete from public.grades g
 using public.grades newer
 where newer.student_id = g.student_id and newer.assessment_id = g.assessment_id and newer.id > g.id;

alter table public.grades alter column student_id set not null;
alter table public.grades alter column assessment_id set not null;
alter table public.grades drop column if exists course;
alter table public.grades drop column if exists student_number;
alter table public.grades drop column if exists student_name;
-- -----------------------------------------------------------------------------

create unique index if not exists grades_student_assessment_key on public.grades (student_id, assessment_id);
create index if not exists grades_assessment_idx on public.grades (assessment_id);

drop trigger if exists grades_touch on public.grades;
create trigger grades_touch before update on public.grades
  for each row execute function public.touch_updated_at();

alter table public.grades enable row level security;

-- Öğretmenler notları yönetir; not yalnızca öğrenci rolündeki bir hesaba girilebilir.
-- Öğrenciler tabloyu doğrudan okuyamaz, maskelenmiş veriyi list_grades() üzerinden alır.
drop policy if exists "grades_teacher_select" on public.grades;
drop policy if exists "grades_teacher_insert" on public.grades;
drop policy if exists "grades_teacher_update" on public.grades;
drop policy if exists "grades_teacher_delete" on public.grades;
create policy "grades_teacher_select" on public.grades for select to authenticated
  using (public.is_teacher());
create policy "grades_teacher_insert" on public.grades for insert to authenticated
  with check (public.is_teacher() and public.is_student(student_id));
create policy "grades_teacher_update" on public.grades for update to authenticated
  using (public.is_teacher()) with check (public.is_teacher() and public.is_student(student_id));
create policy "grades_teacher_delete" on public.grades for delete to authenticated
  using (public.is_teacher());

-- "Ceyda Kaya" → "C**** K****"
create or replace function public.mask_name(p text)
returns text
language sql
immutable
as $$
  select array_to_string(
    array(select upper(left(w, 1)) || '****' from unnest(regexp_split_to_array(trim(p), '\s+')) as w),
    ' '
  );
$$;

-- Rol bazlı not listesi (her satır bir sınav notu).
-- Öğretmen her şeyi görür; öğrenci kendi notlarını açık, diğer öğrencileri maskeli görür.
-- student_key: maskeli satırlarda bile aynı öğrencinin notlarını gruplamak için anonim anahtar.
create function public.list_grades()
returns table (
  id              bigint,
  student_key     text,
  student_id      uuid,
  student_number  text,
  student_name    text,
  course_id       bigint,
  course          text,
  assessment_id   bigint,
  assessment      text,
  weight          numeric,
  grade           integer,
  is_own          boolean,
  updated_at      timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_uid  uuid := auth.uid();
  v_role text;
begin
  if v_uid is null then raise exception 'Oturum açılmamış'; end if;
  select p.role into v_role from public.profiles p where p.id = v_uid;
  if v_role is null then return; end if;

  return query
  select g.id,
         md5(g.student_id::text),
         case when v_role = 'teacher' or g.student_id = v_uid then g.student_id end,
         case when v_role = 'teacher' or g.student_id = v_uid then coalesce(p.student_number, '')
              when p.student_number is null then ''
              else left(p.student_number, 4) || '****' end,
         case when v_role = 'teacher' or g.student_id = v_uid
              then coalesce(nullif(trim(p.full_name), ''), split_part(p.email, '@', 1))
              else public.mask_name(coalesce(nullif(trim(p.full_name), ''), split_part(p.email, '@', 1))) end,
         c.id,
         c.name,
         a.id,
         a.name,
         a.weight,
         g.grade,
         g.student_id = v_uid,
         g.updated_at
    from public.grades g
    join public.profiles p    on p.id = g.student_id
    join public.assessments a on a.id = g.assessment_id
    join public.courses c     on c.id = a.course_id
   order by c.name, p.full_name, a.sort_order, a.id;
end;
$$;

-- Öğretmenin not girerken seçebileceği öğrenciler: yalnızca kayıtlı öğrenci hesapları.
create function public.list_students()
returns table (
  id uuid,
  student_number text,
  student_name text,
  email text
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if not public.is_teacher() then
    raise exception 'Bu listeyi yalnızca öğretmenler görebilir';
  end if;

  return query
  select p.id,
         p.student_number,
         coalesce(nullif(trim(p.full_name), ''), split_part(p.email, '@', 1)),
         p.email
    from public.profiles p
   where p.role = 'student'
   order by 3;
end;
$$;

-- Ders + sınavlarını tek seferde kaydeder (yeni ders için p_id = null).
-- p_items: [{"id": 12 | null, "name": "Vize", "weight": 40}, ...] — yüzdelerin toplamı 100 olmalı.
-- Listede olmayan eski sınavlar (ve notları) silinir.
create function public.save_course(p_id bigint, p_name text, p_items jsonb)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id    bigint := p_id;
  v_name  text := trim(coalesce(p_name, ''));
  v_total numeric;
  v_item  jsonb;
  v_i     integer := 0;
  v_keep  bigint[] := '{}';
  v_aid   bigint;
begin
  if not public.is_teacher() then raise exception 'Bu işlem yalnızca öğretmenler içindir'; end if;
  if v_name = '' then raise exception 'Ders adı boş olamaz'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Derse en az bir sınav ekle';
  end if;

  if exists (select 1 from jsonb_array_elements(p_items) e
              where length(trim(coalesce(e ->> 'name', ''))) = 0) then
    raise exception 'Sınav adları boş olamaz';
  end if;
  if exists (select 1 from jsonb_array_elements(p_items) e
              where (e ->> 'weight') is null or (e ->> 'weight')::numeric <= 0 or (e ->> 'weight')::numeric > 100) then
    raise exception 'Her sınavın yüzdesi 0 ile 100 arasında olmalı';
  end if;
  if (select count(distinct lower(trim(e ->> 'name'))) from jsonb_array_elements(p_items) e) < jsonb_array_length(p_items) then
    raise exception 'Aynı derste aynı isimde iki sınav olamaz';
  end if;
  select sum((e ->> 'weight')::numeric) into v_total from jsonb_array_elements(p_items) e;
  if v_total <> 100 then
    raise exception 'Sınav yüzdelerinin toplamı 100 olmalı (şu an %)', round(v_total, 2)::float8::text;
  end if;

  if exists (select 1 from public.courses
              where lower(trim(name)) = lower(v_name) and (v_id is null or id <> v_id)) then
    raise exception '"%" adında bir ders zaten var', v_name;
  end if;

  if v_id is null then
    insert into public.courses (name) values (v_name) returning id into v_id;
  else
    update public.courses set name = v_name where id = v_id;
    if not found then raise exception 'Ders bulunamadı'; end if;
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_aid := nullif(v_item ->> 'id', '')::bigint;
    if v_aid is not null and exists (select 1 from public.assessments where id = v_aid and course_id = v_id) then
      update public.assessments
         set name = trim(v_item ->> 'name'), weight = (v_item ->> 'weight')::numeric, sort_order = v_i
       where id = v_aid;
    else
      insert into public.assessments (course_id, name, weight, sort_order)
      values (v_id, trim(v_item ->> 'name'), (v_item ->> 'weight')::numeric, v_i)
      returning id into v_aid;
    end if;
    v_keep := v_keep || v_aid;
    v_i := v_i + 1;
  end loop;

  delete from public.assessments where course_id = v_id and not (id = any (v_keep));
  return v_id;
end;
$$;

-- Bir öğrencinin bir dersteki sınav notlarını tek seferde kaydeder.
-- p_items: [{"assessment_id": 5, "grade": 70}, {"assessment_id": 6, "grade": null}]  (null → not silinir)
create function public.save_student_grades(p_student uuid, p_course bigint, p_items jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item  jsonb;
  v_aid   bigint;
  v_grade integer;
  v_n     integer := 0;
begin
  if not public.is_teacher() then raise exception 'Bu işlem yalnızca öğretmenler içindir'; end if;
  if not public.is_student(p_student) then raise exception 'Not yalnızca kayıtlı öğrenci hesaplarına girilebilir'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then raise exception 'Geçersiz not listesi'; end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_aid := (v_item ->> 'assessment_id')::bigint;
    if not exists (select 1 from public.assessments where id = v_aid and course_id = p_course) then
      raise exception 'Sınav bu derse ait değil';
    end if;
    if v_item -> 'grade' is null or jsonb_typeof(v_item -> 'grade') = 'null' then
      delete from public.grades where student_id = p_student and assessment_id = v_aid;
    else
      v_grade := (v_item ->> 'grade')::integer;
      if v_grade < 0 or v_grade > 100 then raise exception 'Not 0 ile 100 arasında olmalı'; end if;
      insert into public.grades (student_id, assessment_id, grade)
      values (p_student, v_aid, v_grade)
      on conflict (student_id, assessment_id) do update set grade = excluded.grade;
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end;
$$;

-- ---------- Yetkiler ----------
revoke all on function public.list_grades()                              from public, anon;
revoke all on function public.list_students()                            from public, anon;
revoke all on function public.save_course(bigint, text, jsonb)           from public, anon;
revoke all on function public.save_student_grades(uuid, bigint, jsonb)   from public, anon;
revoke all on function public.save_my_profile(text, text, text)          from public, anon;
revoke all on function public.is_teacher()                               from public, anon;
revoke all on function public.is_student(uuid)                           from public, anon;
grant execute on function public.list_grades()                            to authenticated;
grant execute on function public.list_students()                          to authenticated;
grant execute on function public.save_course(bigint, text, jsonb)         to authenticated;
grant execute on function public.save_student_grades(uuid, bigint, jsonb) to authenticated;
grant execute on function public.save_my_profile(text, text, text)        to authenticated;
grant execute on function public.is_teacher()                             to authenticated;
grant execute on function public.is_student(uuid)                         to authenticated;
