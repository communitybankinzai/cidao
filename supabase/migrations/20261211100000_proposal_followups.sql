-- =============================================================
-- 提案のその後（Decidim の「公式回答」「実施状況」の考え方）
--   可決・否決・集計済になった提案について、運営が経過を時系列で記録する。
--   - 外部・市政提案（external）：届けた → 市の受け止め → 施策に反映／見送り
--   - CBI内部・主催事業（internal / hosted）：決まった → 進行中 → できた／中断
--   - 共通：経過メモ（note）
--   読む：誰でも（ただし親の提案が下書きのものは除く）
--   書く：運営（committee / super。既存の is_committee_or_super()）だけ
-- =============================================================

create table if not exists public.proposal_followups (
  id           uuid primary key default gen_random_uuid(),
  proposal_id  uuid not null references public.proposals(id) on delete cascade,
  stage        text not null
    check (stage in (
      'delivered', 'city_response', 'reflected', 'not_adopted',
      'decided', 'in_progress', 'done', 'paused',
      'note'
    )),
  note         text check (note is null or char_length(note) <= 1000),
  department   text check (department is null or char_length(department) <= 60),
  happened_on  date not null default current_date,
  created_by   uuid references public.members(id) on delete set null,
  created_at   timestamptz not null default now()
);

create index if not exists idx_proposal_followups_proposal
  on public.proposal_followups (proposal_id, happened_on, created_at);

alter table public.proposal_followups enable row level security;

-- 読む：誰でも。ただし親の提案が下書きのものは見せない
drop policy if exists proposal_followups_select_public on public.proposal_followups;
create policy proposal_followups_select_public
  on public.proposal_followups for select
  to anon, authenticated
  using (
    exists (
      select 1 from public.proposals p
       where p.id = proposal_followups.proposal_id
         and p.status <> 'draft'
    )
  );

-- 書く：運営（committee / super）だけ
drop policy if exists proposal_followups_insert_admin on public.proposal_followups;
create policy proposal_followups_insert_admin
  on public.proposal_followups for insert
  to authenticated
  with check (public.is_committee_or_super());

drop policy if exists proposal_followups_update_admin on public.proposal_followups;
create policy proposal_followups_update_admin
  on public.proposal_followups for update
  to authenticated
  using (public.is_committee_or_super())
  with check (public.is_committee_or_super());

drop policy if exists proposal_followups_delete_admin on public.proposal_followups;
create policy proposal_followups_delete_admin
  on public.proposal_followups for delete
  to authenticated
  using (public.is_committee_or_super());

-- この Supabase は新しい表に権限が自動付与されない。明示する（書く側は RLS で運営に絞る）
grant select on public.proposal_followups to anon, authenticated;
grant insert, update, delete on public.proposal_followups to authenticated;
grant all on public.proposal_followups to service_role;

-- 既定で付いてくる余計な権限（truncate は RLS を素通りする）は外しておく
revoke truncate, references, trigger on public.proposal_followups from anon, authenticated;
