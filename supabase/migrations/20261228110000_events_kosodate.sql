-- 「子育て」の目印（2026-12-28 事業主指示「子供向けではなく、育児をする親向けでした」「子育てのラベルをつけた方が良い」）
-- 育児をする親に向けた催し（子育て相談・子育て講座など）。子どもの居場所（child_place）とは別の列。
-- 親子で参加するものは、両方を付けられる。
--   kosodate = true（親向け）
--   kosodate_checked = 人が決めた（true）か、題名からの自動判定のまま（false）か
-- 自動判定は insert のときだけ（人が決めた行・既存の行は触らない）。
-- 付け間違いを防ぐため、題名に「子育て相談」「子育て講座」などがはっきり入るときだけにする（主催名では判定しない）。

alter table public.events
  add column if not exists kosodate boolean not null default false,
  add column if not exists kosodate_checked boolean not null default false;

create index if not exists idx_events_kosodate
  on public.events (start_at) where kosodate;

comment on column public.events.kosodate is '子育ての目印。true＝育児をする親に向けた催し（相談・講座など）';
comment on column public.events.kosodate_checked is 'true＝人が決めた（運営の確認・登録時の選択）。false＝題名からの自動判定のまま、または未判定';

-- 親向けとはっきり分かる言い方。条件を変えるときはこの関数だけを直す。
create or replace function public.kosodate_title_pattern()
returns text
language sql
immutable
set search_path = ''
as $$
  select '((子育て|育児)(に関する)?(コンシェルジュ|相談|連続講座|講座|セミナー)|保護者(向け|対象|のための))'
$$;

create or replace function public.suggest_kosodate(p_title text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_title, '') ~* public.kosodate_title_pattern()
$$;

create or replace function public.events_set_kosodate()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not new.kosodate and not new.kosodate_checked then
    new.kosodate := public.suggest_kosodate(new.title);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_events_kosodate on public.events;
create trigger trg_events_kosodate
  before insert on public.events
  for each row execute function public.events_set_kosodate();

-- 親向けの催しに「子ども」を自動で付けない（それまでは題名・主催名の「子育て」だけで「親子が集まる場」が付いていた）。
-- 親向けのときは、その言い方を除いた残りの題名に「親子」などがあるときだけ付ける。主催名（子育て支援課など）では付けない。
create or replace function public.events_set_child_place()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.child_place is null and not new.child_place_checked then
    if new.kosodate or (not new.kosodate_checked and public.suggest_kosodate(new.title)) then
      new.child_place := public.suggest_child_place(
        regexp_replace(coalesce(new.title, ''), public.kosodate_title_pattern() || '|子育て|育児|乳幼児期?', '', 'gi'), null);
    else
      new.child_place := public.suggest_child_place(new.title, new.organizer_name_text);
    end if;
  end if;
  return new;
end;
$$;
