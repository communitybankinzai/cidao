-- 近くの不審者情報のお知らせ（2026-12-08 事業主決定A「公式の新着を見張って、リンクだけを知らせる」）。
-- マイページの「住んでいる町のお知らせ」で、千葉県警「くらしの安全マップ」に、登録した町の近く（町の中心から約1.5km）の
-- 不審者情報が加わったら知らせるか。初期OFF。町名（town）が無いときはアプリ側で false にする。
-- 中身（どんな事案か）は CiDAO に写さない。ちば安全・安心メールの転載には県警の承諾書が要るため（cidao/2026-11-23_防犯マップの検討.md）。
-- 送る処理は src/app/api/cron/bouhan-notify（service_role で読む）。
alter table public.member_residence add column if not exists bouhan_notify boolean not null default false;

create index if not exists idx_member_residence_bouhan on public.member_residence(town) where bouhan_notify;

-- 一度見た県警の不審者情報の番号（同じ情報で二度知らせないため）。番号と見た時刻だけを持つ
create table if not exists public.bouhan_susp_seen (
  police_id text primary key,
  seen_at timestamptz not null default now()
);
alter table public.bouhan_susp_seen enable row level security;
revoke all on public.bouhan_susp_seen from anon, authenticated;
grant all on public.bouhan_susp_seen to service_role;
