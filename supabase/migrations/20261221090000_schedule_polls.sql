-- 日程調整（2026-12-21 事業主決定A）
--
-- 「調整さん」のように、候補の日時を並べて ○△× を集める道具。誰でも自由に使える。
-- ・作る人：CiDAO にログインした会員（いたずらで大量に作られないように・作った人だけが直す／締め切る／消す）
-- ・答える人：ログインなし。リンクから名前を入れて答える（会員でない人にも頼めるように）
-- ・リンクを知っている人だけが見られる（一覧に出さない）。読み書きはすべてサーバー（service_role）を通し、
--   作った人かどうか・回答を直す鍵が合うかはサーバーで確かめる。そのため、一般の利用者向けのポリシーは作らない。

create table if not exists public.schedule_polls (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.members(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  description text check (description is null or char_length(description) <= 1000),
  closed_at timestamptz,                         -- 締め切った時刻（null＝受付中）
  decided_option_id uuid,                        -- 決まった候補（任意）
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists schedule_polls_owner_idx on public.schedule_polls (owner_id, created_at desc);

create table if not exists public.schedule_poll_options (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid not null references public.schedule_polls(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 60),  -- 例「12/24(水) 19:00〜」
  sort integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists schedule_poll_options_poll_idx on public.schedule_poll_options (poll_id, sort);

create table if not exists public.schedule_poll_responses (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid not null references public.schedule_polls(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 30),
  comment text check (comment is null or char_length(comment) <= 200),
  answers jsonb not null default '{}'::jsonb,    -- { 候補id: "yes" | "maybe" | "no" }
  edit_token_hash text not null,                 -- 答えた人だけが直せる鍵（sha256。鍵そのものは答えた人の端末にだけ残る）
  member_id uuid references public.members(id) on delete set null,  -- ログインして答えたときだけ入る
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists schedule_poll_responses_poll_idx on public.schedule_poll_responses (poll_id, created_at);

alter table public.schedule_polls
  drop constraint if exists schedule_polls_decided_option_fk,
  add constraint schedule_polls_decided_option_fk
    foreign key (decided_option_id) references public.schedule_poll_options(id) on delete set null;

-- 一般の利用者（anon / authenticated）からは直接読み書きさせない。ポリシーを作らない＝service_role だけ
alter table public.schedule_polls enable row level security;
alter table public.schedule_poll_options enable row level security;
alter table public.schedule_poll_responses enable row level security;
