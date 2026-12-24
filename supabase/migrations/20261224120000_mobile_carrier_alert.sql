-- 携帯電話会社ごとの通信障害のお知らせ（2026-12-24 事業主指示）。
-- members.mobile_carriers : プロフィール編集で本人が選ぶ「使っている携帯会社」。何も選ばないのが既定。
--   列ごとの読み取り権限（20261106100000）の grant には足さないので、anon / authenticated は読めない
--   （本人の画面はサービスロールで読む。本人の行の更新はこれまでどおり）。
-- carrier_alert_log : 同じ出来事（event_id）のプッシュを1回だけにするための送った記録。個人の情報は持たない。
alter table public.members add column if not exists mobile_carriers text[] not null default '{}';

alter table public.members drop constraint if exists members_mobile_carriers_check;
alter table public.members add constraint members_mobile_carriers_check
  check (mobile_carriers <@ array['docomo','au','softbank','rakuten']::text[]);

comment on column public.members.mobile_carriers is
  '使っている携帯会社（docomo/au/softbank/rakuten・複数可）。通信障害のプッシュの宛先。本人以外には読ませない';

create table if not exists public.carrier_alert_log (
  event_id text primary key,
  carrier text not null,
  sent_at timestamptz not null default now(),
  recipients integer not null default 0,
  devices integer not null default 0
);
alter table public.carrier_alert_log enable row level security;
revoke all on public.carrier_alert_log from anon, authenticated;
grant all on public.carrier_alert_log to service_role;
