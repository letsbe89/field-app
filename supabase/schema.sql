-- 현장 입력 저장 테이블 (Supabase → SQL Editor에 붙여 넣고 Run)
-- 설비 한 기당 입력 한 건. 정책(RLS 규칙)을 만들지 않으므로 외부(anon)에서는 접근할 수 없고,
-- 입장 코드를 확인하는 records 함수(서비스 키 사용)만 읽고 쓸 수 있다.
create table if not exists public.inspections (
  eq_id text primary key,
  id text not null,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.inspections enable row level security;

-- 새 프로젝트는 SQL로 만든 테이블에 API 역할 권한을 자동으로 주지 않으므로 records 함수(service_role)에만 권한을 준다.
grant select, insert, update, delete on table public.inspections to service_role;
