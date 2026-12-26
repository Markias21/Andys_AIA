-- Andys_AIA 의 테이블과 접근 정책. 여러 번 실행해도 안전하다.
--
-- PFmanager, PIA, QIP3 와 같은 프로젝트에서 실행한다. 이 앱이 만드는 것에는 모두 aia_ 를 붙이고,
-- 다른 앱의 테이블과 정책은 건드리지 않는다.

-- 즐겨찾기한 종목. 본인의 것만 보고 고칠 수 있다.
create table if not exists public.aia_favorites (
    user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
    symbol     text        not null check (symbol ~ '^([0-9][0-9A-Z]{5}\.(KS|KQ)|[A-Z][A-Z0-9]{0,5}(-[A-Z]{1,2})?)$'),
    name       text        not null check (length(btrim(name)) between 1 and 200),
    created_at timestamptz not null default now(),
    primary key (user_id, symbol)
);

-- GitHub Actions 가 미리 모아 둔 결과. 공개된 시세로 만든 값이라 로그인한 사용자는 모두 읽을 수 있고,
-- 쓰는 것은 aia-collect 함수만 할 수 있다.
create table if not exists public.aia_snapshots (
    kind       text        not null check (kind in ('market', 'series', 'quote', 'chart', 'profile', 'financials', 'backtest')),
    key        text        not null,
    payload    jsonb       not null,
    updated_at timestamptz not null default now(),
    primary key (kind, key)
);

alter table public.aia_favorites enable row level security;
alter table public.aia_snapshots enable row level security;

drop policy if exists "own favorites" on public.aia_favorites;
create policy "own favorites" on public.aia_favorites
    for all to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));

drop policy if exists "signed in users read snapshots" on public.aia_snapshots;
create policy "signed in users read snapshots" on public.aia_snapshots
    for select to authenticated
    using (true);

revoke all on public.aia_favorites, public.aia_snapshots from anon, authenticated;
grant select, insert, delete on public.aia_favorites to authenticated;
grant select on public.aia_snapshots to authenticated;
grant all on public.aia_favorites, public.aia_snapshots to service_role;
