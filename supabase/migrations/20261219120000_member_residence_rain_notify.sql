-- 雨の前のお知らせ（2026-12-19 事業主決定B「気象庁の雨雲で30分前」）。
-- マイページの「住んでいる町のお知らせ」で、登録した町に30分以内に雨が来る見込みなら知らせるか。初期OFF。
-- 町名（town）が無いときはアプリ側で false にする。送る処理は src/app/api/cron/rain-notify（service_role で読む）。
alter table public.member_residence add column if not exists rain_notify boolean not null default false;

create index if not exists idx_member_residence_rain on public.member_residence(town) where rain_notify;

-- 町ごとに最後に「まもなく雨」を送った時刻（同じ町へ3時間重ねて送らないため）。町名と時刻だけを持つ
create table if not exists public.rain_notify_towns (
  town text primary key,
  notified_at timestamptz not null
);
alter table public.rain_notify_towns enable row level security;
revoke all on public.rain_notify_towns from anon, authenticated;
grant all on public.rain_notify_towns to service_role;
