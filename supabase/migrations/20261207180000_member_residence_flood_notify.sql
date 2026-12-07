-- 近くの冠水道路のお知らせ（2026-12-07 事業主決定A）。
-- マイページの「住んでいる町のお知らせ」で、登録した町の近く（町の中心から約1.5km）に通れない冠水道路が
-- 追加されたら知らせるか。初期OFF。町名（town）が無いときはアプリ側で false にする。
-- 送る処理は src/lib/notify.ts の notifyFloodNearResidents（service_role で読む）。
alter table public.member_residence add column if not exists flood_notify boolean not null default false;

create index if not exists idx_member_residence_flood on public.member_residence(town) where flood_notify;
