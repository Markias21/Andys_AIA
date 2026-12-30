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

-- ── 휴대폰 알림 ────────────────────────────────────────────────

-- 알림을 켠 기기. 값은 브라우저의 푸시 구독에서 온다.
create table if not exists public.aia_push_subscriptions (
    id         bigint      generated always as identity primary key,
    user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
    endpoint   text        not null check (endpoint like 'https://%' and length(endpoint) <= 1024),
    p256dh     text        not null check (length(p256dh) <= 200),
    auth       text        not null check (length(auth) <= 100),
    created_at timestamptz not null default now(),
    unique (user_id, endpoint)
);

-- 마지막으로 확인한 결과. notified 는 종목마다 이미 알린 이유이고, unchecked 는 값을 몰라 확인하지 못한 종목의 이름이다.
create table if not exists public.aia_alerts (
    user_id    uuid        primary key references auth.users (id) on delete cascade,
    checked_at timestamptz not null,
    notified   jsonb       not null,
    unchecked  jsonb       not null
);

-- 알림 함수(aia-notify)만 쓰는 값 한 줄. 사용자에게는 권한을 주지 않는다.
-- cron_secret 은 예약 작업이 보낸 요청인지 확인하는 값이다.
-- function_url 과 signing_key(알림 서명 키)는 알림을 처음 켤 때 알림 함수가 채운다.
create table if not exists public.aia_notify_settings (
    only_row     boolean primary key default true check (only_row),
    cron_secret  text    not null default gen_random_uuid()::text || gen_random_uuid()::text,
    function_url text,
    signing_key  jsonb
);
insert into public.aia_notify_settings default values on conflict do nothing;

alter table public.aia_push_subscriptions enable row level security;
alter table public.aia_alerts enable row level security;
alter table public.aia_notify_settings enable row level security; -- 정책이 없으므로 서버 함수만 읽을 수 있다

drop policy if exists "own push subscriptions" on public.aia_push_subscriptions;
create policy "own push subscriptions" on public.aia_push_subscriptions
    for all to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));

drop policy if exists "own alerts" on public.aia_alerts;
create policy "own alerts" on public.aia_alerts
    for select to authenticated
    using (user_id = (select auth.uid()));

revoke all on public.aia_push_subscriptions, public.aia_alerts, public.aia_notify_settings from anon, authenticated;
grant select, insert, delete on public.aia_push_subscriptions to authenticated;
grant select on public.aia_alerts to authenticated;
grant all on public.aia_push_subscriptions, public.aia_alerts, public.aia_notify_settings to service_role;

-- ── 매매 기록 ──────────────────────────────────────────────────

-- 사고판 이유. 매매 자체는 PIA 의 내역에서 만들고 여기에는 직접 적은 것만 둔다.
-- PIA 는 최근 내역을 지우고 다시 넣어 번호가 바뀌므로, 종목과 체결일과 매수/매도로 잇는다.
-- stock 은 '통화|종목 코드'이고 reasons 의 값은 public/journal.js 의 REASONS 에 있다.
-- follow_up 은 살 때는 틀렸다고 볼 기준, 팔 때는 배운 점이다.
create table if not exists public.aia_trade_notes (
    user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
    stock      text        not null check (length(stock) between 1 and 100),
    traded_on  date        not null,
    flow       text        not null check (flow in ('buy', 'sell')),
    reasons    text[]      not null check (cardinality(reasons) <= 10),
    memo       text        not null check (length(memo) <= 2000),
    follow_up  text        not null check (length(follow_up) <= 2000),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    primary key (user_id, stock, traded_on, flow)
);
alter table public.aia_trade_notes enable row level security;

drop policy if exists "own trade notes" on public.aia_trade_notes;
create policy "own trade notes" on public.aia_trade_notes
    for all to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));

revoke all on public.aia_trade_notes from anon, authenticated;
grant select, insert, update, delete on public.aia_trade_notes to authenticated;
grant select on public.aia_trade_notes to service_role;

-- 이유를 적으라고 이미 알린 매매.
alter table public.aia_alerts add column if not exists reminded jsonb not null default '[]';

-- 산 날을 알기 위한 매매 내역. PIA 는 pia_transactions 를 서버 함수에 열어 두지 않았다. PIA 의 권한을 바꾸지 않고
-- 필요한 열만 읽도록 함수를 둔다. 알림 함수만 부를 수 있다. 열과 순서는 public/pia.js 의 TRADES_QUERY 와 같다.
-- 돌려주는 열을 바꾸려면 지우고 다시 만들어야 한다.
drop function if exists public.aia_trades(bigint[]);
create function public.aia_trades(p_accounts bigint[])
returns table (account_id bigint, currency text, symbol text, name text, flow text, date date, traded_on date, quantity text, amount text)
language sql stable security definer set search_path = ''
as $$
    select t.account_id, t.currency, t.symbol, t.name, t.flow, t.date, t.traded_on, t.quantity::text, t.amount::text
    from public.pia_transactions t
    where t.account_id = any (p_accounts) and t.flow in ('buy', 'sell') and t.quantity is not null
    order by t.date desc, t.number desc, t.id desc
$$;
revoke execute on function public.aia_trades(bigint[]) from public, anon, authenticated;
grant execute on function public.aia_trades(bigint[]) to service_role;

-- 한국 장과 미국 장의 종가가 확정된 뒤(한국 시간 평일 16시 30분, 화~토요일 7시 30분)에 확인한다. PC 가 꺼져 있어도 동작한다.
-- 알림을 켠 적이 없으면 function_url 이 비어 있어 아무 일도 하지 않는다.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.schedule('aia-notify', '30 7,22 * * 1-5', $$
    select net.http_post(
        url := function_url,
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', cron_secret),
        timeout_milliseconds := 60000
    )
    from public.aia_notify_settings
    where function_url is not null
$$);
