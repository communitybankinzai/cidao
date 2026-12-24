-- 携帯の通信障害の確認を15分ごとに起動する（POST /api/disaster/carrier-watch）。2026-12-24。
-- 鍵をこのファイルに書かないため、同じ鍵で動いている県道の見張りのジョブの命令を写して、呼び先だけ差し替える。
do $$
declare v_cmd text;
begin
  select command into v_cmd from cron.job where jobname = 'cidao_pref_road_kisei';
  if v_cmd is null then
    raise exception 'cidao_pref_road_kisei のジョブがありません。cidao_carrier_watch は手で登録してください';
  end if;
  perform cron.schedule('cidao_carrier_watch', '7-59/15 * * * *', replace(v_cmd, '/api/disaster/pref-road-kisei', '/api/disaster/carrier-watch'));
end $$;
