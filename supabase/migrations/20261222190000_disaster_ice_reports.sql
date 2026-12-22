-- 道路の凍結・積雪の地点を、防災MAPの閲覧者が直接登録する（2026-12-22 雪の日・事業主決定A「凍結専用の地点登録」）。
-- 大雨の「通れた道・通れない道」（disaster_passed_roads）とは別の表にする。雨量の照合・冠水の通知を付けず、
-- あとで凍結の機能だけを別の画面に切り分けやすくするため。
-- 書き込みは Vercel の /api/disaster/ice-reports（service_role）経由だけ。匿名で、端末IDと IP ハッシュで間隔を制限する。

create table if not exists public.disaster_ice_reports (
  id uuid primary key default gen_random_uuid(),
  device_id text not null,                             -- 端末ごとの匿名ID（localStorage）。個人は特定しない
  kind text not null default 'ice' check (kind in ('ice', 'snow')),  -- ice=路面の凍結／snow=積雪・圧雪
  latitude double precision not null,
  longitude double precision not null,
  observed_at timestamptz not null,                    -- 見た時刻（端末から。24時間より前は受けない）
  note text not null default '',                       -- 任意の一言（120字まで）
  hidden boolean not null default false,               -- 運営が伏せた記録・本人の取り消し
  created_at timestamptz not null default now(),
  ip_hash text not null default ''                     -- 投稿間隔制限用。生IPは持たない
);

create index if not exists idx_disaster_ice_reports_observed on public.disaster_ice_reports (observed_at desc);
create index if not exists idx_disaster_ice_reports_device on public.disaster_ice_reports (device_id, created_at desc);

comment on table public.disaster_ice_reports is
  '防災MAPの閲覧者が登録した道路の凍結・積雪の地点（匿名）。地図には見た時刻から24時間だけ出す。hidden=true は運営が伏せた記録か本人の取り消し。';

alter table public.disaster_ice_reports enable row level security;
-- サーバー側 service_role 経由のみ。anon / authenticated 向けポリシーは作らない。

-- SNS巡回の検索語に凍結を足す（場所語との組み合わせは巡回側の絞り込みで見る）。
-- Instagram はハッシュタグ検索（7日で30種類までの上限があるので1つだけ）
insert into public.disaster_sns_monitor_rules (platform, query, enabled)
values
  ('threads', '凍結', true),
  ('threads', 'スリップ', true),
  ('bluesky', '凍結', true),
  ('bluesky', 'スリップ', true),
  ('instagram', '路面凍結', true)
on conflict (platform, query) do nothing;
