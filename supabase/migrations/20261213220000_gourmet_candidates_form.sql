-- 食レポマップで「お店を選ばずに URL だけ」送られた投稿を、承認待ちの候補として受ける（2026-12-13 事業主決定 A）。
-- 運営が管理画面（/admin/gourmet）でお店を付けて承認すると、地図に出る。
-- 何度流しても安全（if exists / if not exists）。

alter table public.gourmet_candidates drop constraint if exists gourmet_candidates_source_check;
alter table public.gourmet_candidates add constraint gourmet_candidates_source_check
  check (source in ('instagram-hashtag', 'instagram-account', 'form'));

-- フォームから来たときだけ入る：投稿した人の入力（ひとこと・SNS紹介の同意・自分の投稿か）と、取り消し・連続登録の判定に使う端末の印
alter table public.gourmet_candidates add column if not exists form_meta jsonb;
comment on column public.gourmet_candidates.form_meta is 'source=form のときだけ：{comment, sns_ok, is_own, device_id, ip_hash}。承認時に gourmet_reports へ引き継ぐ';

create index if not exists gourmet_candidates_form_device
  on public.gourmet_candidates ((form_meta->>'device_id'), created_at desc) where source = 'form';

-- 確認：3 行（制約・列・索引）
-- select conname from pg_constraint where conname = 'gourmet_candidates_source_check'
-- union all select column_name from information_schema.columns where table_name = 'gourmet_candidates' and column_name = 'form_meta'
-- union all select indexname from pg_indexes where indexname = 'gourmet_candidates_form_device';
