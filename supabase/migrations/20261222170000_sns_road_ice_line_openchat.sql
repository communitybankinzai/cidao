-- 道路の凍結を、SNSの通行情報と同じ仕組みで地図に載せる（2026-12-22 雪の日・事業主決定A「後で機能を分離することも考慮」）。
-- 1) 理由 cause に ice（路面の凍結・積雪・スリップ）を足す。凍結だけを ?cause=ice で取り出せる
-- 2) 候補の媒体に line_openchat（LINEオープンチャット）を足す。API が無いので、運営が読んだ書き込みを手で入れる。
--    書き込んだ人の名前は入れない（author_username は空）。元の書き込みへのリンクも無い（permalink は空文字）

alter table public.disaster_sns_road_reports drop constraint if exists disaster_sns_road_reports_cause_check;
alter table public.disaster_sns_road_reports
  add constraint disaster_sns_road_reports_cause_check
  check (cause in ('', 'flood', 'construction', 'accident', 'fallen_tree', 'damage', 'congestion', 'ice', 'other'));

alter table public.disaster_sns_candidates drop constraint if exists disaster_sns_candidates_platform_check;
alter table public.disaster_sns_candidates
  add constraint disaster_sns_candidates_platform_check
  check (platform in ('threads', 'instagram', 'bluesky', 'line_openchat'));
