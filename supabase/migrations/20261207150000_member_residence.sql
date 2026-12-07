-- ごみの日（2026-12-07 事業主決定A「前日18時・区域ごとに集計」）
-- 会員が自分で選ぶ町名と、前日18時の「あしたのごみ」のお知らせを受け取るか。
-- - 町名は個人に近い情報なので members（会員同士で一部の列を読める）には置かず、member_private と同じく
--   本人と管理者だけが読める別の表にする
-- - 町名の正しさ（市の表にある町名か）はアプリ側（src/lib/gomi.ts の isGomiTown）で確かめる
-- - 投票の地域別集計は、町名を市の11の収集区域にまとめ、5人未満の区域は「その他」にまとめて出す（管理画面のみ）
-- - 2026-10-30 以降の新しい表なので、Data API 用の権限を3つのロールに明示する（anon には与えない）

create table if not exists public.member_residence (
  member_id   uuid primary key references public.members(id) on delete cascade,
  town        text check (town is null or char_length(town) between 1 and 60),
  gomi_notify boolean not null default false,
  updated_at  timestamptz not null default now()
);

alter table public.member_residence enable row level security;

drop policy if exists member_residence_select_own on public.member_residence;
create policy member_residence_select_own on public.member_residence
  for select using (member_id = auth.uid() or public.is_admin());

drop policy if exists member_residence_insert_own on public.member_residence;
create policy member_residence_insert_own on public.member_residence
  for insert with check (member_id = auth.uid());

drop policy if exists member_residence_update_own on public.member_residence;
create policy member_residence_update_own on public.member_residence
  for update using (member_id = auth.uid()) with check (member_id = auth.uid());

drop policy if exists member_residence_delete_own on public.member_residence;
create policy member_residence_delete_own on public.member_residence
  for delete using (member_id = auth.uid());

create index if not exists idx_member_residence_notify on public.member_residence(gomi_notify) where gomi_notify;

drop trigger if exists trg_member_residence_updated on public.member_residence;
create trigger trg_member_residence_updated before update on public.member_residence
  for each row execute function public.set_updated_at();

grant select, insert, update, delete on public.member_residence to authenticated;
grant select, insert, update, delete on public.member_residence to service_role;
