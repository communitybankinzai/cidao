-- 凍結・積雪・溶けていた を、地点だけでなく道に沿った線でも登録できるようにする
-- （2026-12-22 事業主「冠水マップと同様、線でも表記できるように。積雪はありうる」）。
-- path は [[緯度,経度], ...] の配列（2〜300点）。latitude / longitude には線の真ん中の点を入れ、
-- これまでの地点の扱い（前に凍った場所のまとめ・溶けていたとの照合）をそのまま使えるようにする。
alter table public.disaster_ice_reports add column if not exists path jsonb;
alter table public.disaster_ice_reports drop constraint if exists disaster_ice_reports_path_check;
alter table public.disaster_ice_reports add constraint disaster_ice_reports_path_check
  check (path is null or (jsonb_typeof(path) = 'array' and jsonb_array_length(path) between 2 and 300));
