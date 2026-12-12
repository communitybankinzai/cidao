-- =============================================================
-- ログインの失敗の記録（2026-12-12 事業主決定A）
--   スマホの新規登録で「LINE の確認は通るのに CiDAO に入れず、ログイン画面に戻る」が起き、
--   原因を確かめる記録が無かった。/auth/callback で失敗したときに、失敗の種類とブラウザの種類だけを残す。
--   - 名前・LINE の情報・IP・端末の識別子は残さない（user_agent の全文も残さない）
--   - 書く：サーバーの /auth/callback（service_role）だけ
--   - 読む：運営（is_admin()）だけ
--   何度流しても安全（if not exists / drop policy if exists）
-- =============================================================

create table if not exists public.login_failures (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  -- exchange：LINE から戻ったあと、CiDAO のログインに切り替える所で失敗
  -- provider：LINE や認証の側から失敗で戻された（キャンセルを含む）
  -- missing_code：戻り先に必要な値が無かった
  stage       text not null check (stage in ('exchange', 'provider', 'missing_code')),
  -- pkce：始めたブラウザと戻ったブラウザが違う（照合の値が見つからない）
  -- flow_state：照合の期限切れ・使用済み
  -- cancelled：利用者が LINE の画面で取り消した
  -- other：上のどれでもない
  error_kind  text not null check (error_kind in ('pkce', 'flow_state', 'cancelled', 'other')),
  error_text  text check (error_text is null or char_length(error_text) <= 300),
  -- ブラウザの種類（src/lib/login-browser.ts の分類）
  browser     text not null check (char_length(browser) <= 30),
  platform    text not null check (platform in ('ios', 'android', 'other'))
);

create index if not exists idx_login_failures_created on public.login_failures (created_at desc);

alter table public.login_failures enable row level security;

drop policy if exists login_failures_select_admin on public.login_failures;
create policy login_failures_select_admin
  on public.login_failures for select
  to authenticated
  using (public.is_admin());

grant select on public.login_failures to authenticated;
grant select, insert on public.login_failures to service_role;
