-- 管理画面に貼る道路の情報を、LINE オープンチャットに限らず「ネットで見かけた情報」全般に広げる（2026-12-22 事業主指示）。
-- platform に web（運営が管理画面に貼った、ネットで見かけた情報）を足し、どこで見たか（X・Facebook・ニュース など）を
-- 地図の吹き出しに出せるよう、道路の情報の表に source_label を足す。

alter table public.disaster_sns_candidates drop constraint if exists disaster_sns_candidates_platform_check;
alter table public.disaster_sns_candidates add constraint disaster_sns_candidates_platform_check
  check (platform in ('threads', 'instagram', 'bluesky', 'line_openchat', 'web'));

alter table public.disaster_sns_road_reports add column if not exists source_label text not null default '';
comment on column public.disaster_sns_road_reports.source_label is
  '運営が管理画面に貼った情報の出どころ（例：X・Facebook・ニュース・LINEオープンチャット）。巡回で拾った投稿は空';
