-- ごみの日の町名（member_residence）から、ログインしていない利用者（anon）の権限を外す（2026-12-07）。
-- 20261207150000 では anon に権限を与えていないが、既定の権限で SELECT などが付いていた。
-- 行の決まり（RLS）で anon には1行も見えないが、本人と管理者だけの情報なので表の権限からも外しておく。
revoke all on public.member_residence from anon;
