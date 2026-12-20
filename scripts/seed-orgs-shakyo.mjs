// CiDAO seed: 印西市社会福祉協議会 ボランティアセンター登録団体のうち、CiDAO 未掲載の団体を追加（2026-12-20）
//
// Usage:
//   node scripts/seed-orgs-shakyo.mjs           # dry-run（DB に書かない）
//   node scripts/seed-orgs-shakyo.mjs --apply   # 本実行
//
// seed-orgs.mjs と同じ形：代表者はシステムプレースホルダー（claim 待ち）、メッセージ受付なし、公開、募集状況は unknown。
// DB へ直接入れるので「新しい団体」の全会員通知・SNS 紹介の下書きは出ない（どちらも画面の登録処理から出る）。
// 既存（name 一致）はスキップするので、何度流しても二重にならない。

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { createClient } from '@supabase/supabase-js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const APPLY = process.argv.includes('--apply')
const PLACEHOLDER_REPRESENTATIVE_ID = '943a665e-474d-46da-9f2d-a8cfa0f1bcaa'
const VALID_CATS = new Set(['machizukuri', 'kodomo', 'fukushi', 'kankyo', 'bunka', 'bosai', 'tabunka', 'sangyo', 'gyosei', 'other'])

function loadEnvLocal() {
  const env = {}
  for (const line of readFileSync(join(__dirname, '..', '.env.local'), 'utf8').split(/\r?\n/)) {
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    const eq = t.indexOf('=')
    if (eq < 0) continue
    let v = t.slice(eq + 1).trim()
    if ((v.startsWith("'") && v.endsWith("'")) || (v.startsWith('"') && v.endsWith('"'))) v = v.slice(1, -1)
    env[t.slice(0, eq).trim()] = v
  }
  return env
}

function legalForm(name) {
  return /^(特定非営利活動法人|NPO法人)/.test(name) ? 'npo_corp' : 'unincorporated'
}

export function buildDescription(o) {
  return (
    `${o.name}（印西市社会福祉協議会 ボランティアセンター登録団体）\n` +
    `主な活動: ${o.activity}\n` +
    `活動日: ${o.days}\n` +
    `会員数: ${o.members}名（2026年5月20日現在）\n\n` +
    `活動への参加・お問い合わせは、印西市ボランティアセンター（TEL 0476-42-0294）へ。\n` +
    `※ 印西市社会福祉協議会「令和8年度 ボランティアセンター登録団体一覧（2026年5月20日現在）」から登録`
  )
}

const env = loadEnvLocal()
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const data = JSON.parse(readFileSync(join(__dirname, 'seed-orgs-shakyo-2026-12-20.json'), 'utf8'))

console.log(`mode: ${APPLY ? 'APPLY' : 'DRY-RUN'} / 件数: ${data.orgs.length}`)
let inserted = 0, skipped = 0, failed = 0
for (const o of data.orgs) {
  for (const c of o.cats) if (!VALID_CATS.has(c)) throw new Error(`不正な分野 ${c}（${o.name}）`)
  const { data: ex, error: exErr } = await sb.from('organizations').select('id').eq('name', o.name).limit(1)
  if (exErr) throw new Error(exErr.message)
  if (ex.length > 0) { skipped++; console.log(`  - 既存のためスキップ: ${o.name}`); continue }
  const row = {
    name: o.name, type: 'civic_group', legal_form: legalForm(o.name), description: buildDescription(o),
    representative_id: PLACEHOLDER_REPRESENTATIVE_ID, accept_messages: false, public_flag: true, recruitment_status: 'unknown',
  }
  if (!APPLY) {
    inserted++
    if (inserted <= 2) console.log(JSON.stringify({ ...row, cats: o.cats }, null, 1))
    continue
  }
  const { data: ins, error } = await sb.from('organizations').insert(row).select('id').single()
  if (error) { failed++; console.error(`  ✗ ${o.name}: ${error.message}`); continue }
  const cats = o.cats.map((c, i) => ({ org_id: ins.id, category: c, is_primary: i === 0 }))
  const { error: cErr } = await sb.from('organization_categories').insert(cats)
  if (cErr) { failed++; console.error(`  ✗ 分野 ${o.name}: ${cErr.message}`); continue }
  inserted++
}
console.log(`=== 結果: 追加 ${inserted} / スキップ ${skipped} / 失敗 ${failed}`)
