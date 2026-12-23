-- Kingcle AI 접근 코드 테이블
create table if not exists public.access_codes (
  id uuid default gen_random_uuid() primary key,
  code text unique not null,
  type text not null check (type in ('test', 'student', 'brain')),
  track text check (track in ('standard', 'entrepreneur', 'parent')),
  cohort text,
  is_active boolean default true not null,
  expires_at timestamptz,
  created_at timestamptz default now()
);

-- ★ 기존 테이블에 parent 트랙 추가 마이그레이션 (이미 테이블이 있는 경우 실행)
-- alter table public.access_codes drop constraint if exists access_codes_track_check;
-- alter table public.access_codes add constraint access_codes_track_check
--   check (track in ('standard', 'entrepreneur', 'parent'));

-- ★ 제2의 뇌 시각화용 'brain' 타입 추가 마이그레이션 (이미 테이블이 있는 경우 실행)
-- alter table public.access_codes drop constraint if exists access_codes_type_check;
-- alter table public.access_codes add constraint access_codes_type_check
--   check (type in ('test', 'student', 'brain'));

alter table public.access_codes enable row level security;

create policy "allow_anon_read" on public.access_codes
  for select to anon using (true);

-- 테스트 코드 (공개용)
insert into public.access_codes (code, type) values
  ('KINGCLE-TEST', 'test')
on conflict (code) do nothing;

-- 수강생 코드 예시 (필요에 따라 추가/수정)
-- insert into public.access_codes (code, type, track, cohort, expires_at) values
--   ('CORE-1ST-2026', 'student', 'standard', '1기', '2026-12-31'),
--   ('STARTUP-1ST-2026', 'student', 'entrepreneur', '1기', '2026-12-31');
