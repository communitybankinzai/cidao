-- 掲載を断られた主催者のイベントを、どの入口から入っても公開しない（2026-12-18 事業主決定A）
--
-- きっかけ：だがしや あめちゃん から「勝手に掲載しないで」と言われ、Instagram の巡回は 11-16 から
-- 「取り込むが公開しない」にしていた。ところが会員が手で代わりに登録した「スナックあめちゃん」（12-17）は
-- そのまま公開された。入口（手の登録・まとめ登録・巡回・定時の取り込み・あとの編集）ごとに止めると漏れるので、
-- events に入る・直る所（トリガー）で1か所にまとめて止める。
--
-- 使い方：
--   止める … insert into public.event_publish_holds (pattern, reason) values ('名前の一部', '理由');
--   やめる … 先方から掲載の OK が出たら、その行を delete してから、該当イベントの status を 'open' に戻す
--            （行が残っている間は、status を 'open' にしても 'draft' に戻される）
-- 照合：主催者名（organizer_name_text）と題名（title）を、空白（半角・全角）を除いてつなげた文字に、
--       pattern（空白を除いたもの）が含まれていれば止める。削除はしない（下書き＝一覧に出ない・データと画像は残る）。

create table if not exists public.event_publish_holds (
  id uuid primary key default gen_random_uuid(),
  pattern text not null unique,
  reason text,
  created_at timestamptz not null default now()
);

-- 運営の裏方だけが使う表。一般の利用者からは読み書きさせない（ポリシーを作らない＝service_role だけ）
alter table public.event_publish_holds enable row level security;

create or replace function public.events_apply_publish_hold()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status is distinct from 'draft'::event_status and exists (
    select 1
    from public.event_publish_holds h
    where length(replace(replace(h.pattern, ' ', ''), '　', '')) > 0
      and strpos(
        replace(replace(coalesce(new.organizer_name_text, '') || coalesce(new.title, ''), ' ', ''), '　', ''),
        replace(replace(h.pattern, ' ', ''), '　', '')
      ) > 0
  ) then
    new.status := 'draft'::event_status;
  end if;
  return new;
end;
$$;

drop trigger if exists events_publish_hold on public.events;
create trigger events_publish_hold
  before insert or update of status, title, organizer_name_text on public.events
  for each row execute function public.events_apply_publish_hold();

insert into public.event_publish_holds (pattern, reason)
values ('あめちゃん', 'だがしや あめちゃん：先方（代表）から「勝手に掲載しないで」。面談で OK が出るまで公開しない（2026-11-15 返事・2026-12-18 事業主決定A）')
on conflict (pattern) do nothing;
