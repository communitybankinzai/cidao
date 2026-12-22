-- 凍結の地点登録に「溶けていた」（melted）を足す（2026-12-22 事業主「『溶けていた』と登録できるボタンも足して」）。
-- 防災MAPは、溶けていた登録より前の近く（約100m以内）の凍結を、いまの地図から外して「前に凍った場所」へ移す。
alter table public.disaster_ice_reports drop constraint if exists disaster_ice_reports_kind_check;
alter table public.disaster_ice_reports add constraint disaster_ice_reports_kind_check check (kind in ('ice', 'snow', 'melted'));
comment on column public.disaster_ice_reports.kind is 'ice=路面の凍結／snow=積雪・圧雪／melted=溶けていた（凍っていなかった）';
