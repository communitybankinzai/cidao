-- ホーム画面のCiDAOへのログインの引き継ぎ（2026-12-07 事業主決定A）
-- 背景：iPhone のホーム画面に追加した CiDAO は Safari とログインが別。開き直すと LINE ログインからやり直しになり、
--       LINE のパスワードを忘れている人が多くて、ホーム画面への移行（＝プッシュ通知の設定）が進まない。
-- 仕組み：Safari でログイン中の本人に 6けたの番号（30分・1回限り）を出し、ホーム画面の CiDAO で入れるとログインする。
--   Supabase でサーバーからログインを作るにはメールアドレスが要るが、LINE 会員はアドレスが無い。
--   そこで、ログインを作る間だけ届かない内部用アドレスを付け（prepare）、作ったらすぐ外す（finish）。
--   2026-12-07 に使い捨てアカウントで、外した後もログインが続き、識別情報・app_metadata が元に戻ることを確認済み。

create table public.login_handoffs (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members(id) on delete cascade,
  code_hash text not null,           -- 番号そのものは持たない（サーバーの鍵での HMAC）
  expires_at timestamptz not null,
  used_at timestamptz,               -- 使った・新しい番号を出して無効にした時刻
  created_at timestamptz not null default now()
);
create index login_handoffs_active_idx on public.login_handoffs (code_hash) where used_at is null;
create index login_handoffs_member_idx on public.login_handoffs (member_id, created_at desc);

-- 番号の入れ間違い（総当たり対策）。IP は HMAC で伏せて持つ
create table public.login_handoff_failures (
  id bigint generated always as identity primary key,
  ip_hash text not null,
  created_at timestamptz not null default now()
);
create index login_handoff_failures_created_idx on public.login_handoff_failures (created_at);

alter table public.login_handoffs enable row level security;
alter table public.login_handoff_failures enable row level security;
-- 会員・未ログインからは一切触らせない（サーバーの service_role だけ）
revoke all on public.login_handoffs from anon, authenticated;
revoke all on public.login_handoff_failures from anon, authenticated;
grant all on public.login_handoffs to service_role;
grant all on public.login_handoff_failures to service_role;

-- ログインを作る間だけ、アドレスの無い会員に内部用アドレスを付ける。使うアドレスを返す（元からある人はそのアドレス）
create or replace function public.login_handoff_prepare(p_user uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
begin
  select email into v_email from auth.users where id = p_user;
  if not found then
    return null;
  end if;
  if v_email is not null and v_email <> '' then
    return v_email;
  end if;
  v_email := p_user::text || '@line.cidao.internal';
  update auth.users set email = v_email, email_confirmed_at = now()
   where id = p_user and (email is null or email = '');
  return v_email;
end;
$$;

-- 付けた内部用アドレスを外す（元からアドレスのある人には何もしない）
create or replace function public.login_handoff_finish(p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := p_user::text || '@line.cidao.internal';
begin
  update auth.users set email = null, email_confirmed_at = null
   where id = p_user and email = v_email;
  delete from auth.identities
   where user_id = p_user and provider = 'email' and identity_data ->> 'email' = v_email;
end;
$$;

revoke execute on function public.login_handoff_prepare(uuid) from public, anon, authenticated;
revoke execute on function public.login_handoff_finish(uuid) from public, anon, authenticated;
grant execute on function public.login_handoff_prepare(uuid) to service_role;
grant execute on function public.login_handoff_finish(uuid) to service_role;
