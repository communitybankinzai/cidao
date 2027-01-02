// 印西の市民活動団体（WEB 公開情報からの取込で 1 行説明しかない）を
// Web 検索＋Claude で {公式サイト・SNSリンク・長文活動説明・活動エリア} を構造化抽出して
// organizations の新規列に provisional 保存するパイプライン。
//
// 使い方：
//   node scripts/enrich-organizations.mjs --limit 3              # まず 3 件で精度確認
//   node scripts/enrich-organizations.mjs --limit 3 --dry-run    # DB 書き込みなし
//   node scripts/enrich-organizations.mjs --org <UUID>           # 特定 1 件
//   node scripts/enrich-organizations.mjs --all                  # 未拡充 全件
//   node scripts/enrich-organizations.mjs --reenrich --limit 3   # enriched_at があっても再実行
//
// モデルは claude-haiku-4-5（コスト重視）。web_search_20250305（basic 版）を使用。
// 1件あたり ~$0.01-0.03 想定（220件で $2-7）。

import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import pg from 'pg'
import Anthropic from '@anthropic-ai/sdk'

// ---- env -------------------------------------------------------
function loadEnv() {
  const c = readFileSync('.env.local', 'utf8')
  const env = {}
  for (const line of c.split(/\r?\n/)) {
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    const eq = t.indexOf('=')
    if (eq < 0) continue
    env[t.slice(0, eq).trim()] = t.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '')
  }
  return env
}

// ---- args ------------------------------------------------------
const args = process.argv.slice(2)
function hasFlag(name) { return args.includes(`--${name}`) }
function argValue(name) {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null
}

const OPT = {
  limit: Number(argValue('limit') || 3),
  org: argValue('org'),
  all: hasFlag('all'),
  reenrich: hasFlag('reenrich'),
  dryRun: hasFlag('dry-run'),
  sleepMs: Number(argValue('sleep') || 1500),
  // --model claude-sonnet-4-6 でモデル比較試走（既定は Haiku）
  model: argValue('model') || 'claude-haiku-4-5',
}

// $/1M tokens（input, output）。コスト概算表示用
const MODEL_RATES = {
  'claude-haiku-4-5': [1, 5],
  'claude-sonnet-4-6': [3, 15],
}
const RATES = MODEL_RATES[OPT.model] || [1, 5]

// ---- env / clients --------------------------------------------
const env = loadEnv()
if (!env.DATABASE_URL) { console.error('DATABASE_URL 未設定'); process.exit(1) }
if (!env.ANTHROPIC_API_KEY) { console.error('ANTHROPIC_API_KEY 未設定'); process.exit(1) }

const db = new pg.Client({ connectionString: env.DATABASE_URL, ssl: { rejectUnauthorized: false } })
await db.connect()

// 手元のキーは「anthropic-workspace-id ヘッダーが必須」と 400 を返す（src/lib/disaster-sns-road-ai.ts と同じ事情）。
// .env.local に ANTHROPIC_WORKSPACE_ID があるときだけ付ける。
const anthropic = new Anthropic({
  apiKey: env.ANTHROPIC_API_KEY,
  defaultHeaders: env.ANTHROPIC_WORKSPACE_ID ? { 'anthropic-workspace-id': env.ANTHROPIC_WORKSPACE_ID } : undefined,
})

// ---- 対象団体取得 ---------------------------------------------
// 既に入っている欄を上書きしないため、拡充で書く欄はすべて読んでおく（2027-01-02）。
const ORG_COLS = 'id, name, type, description, inzai_registration_number, website_url, sns_links, ' +
  'activity_detail, activity_area, contact_email, contact_url, info_verified'
let orgs
if (OPT.org) {
  const r = await db.query(`SELECT ${ORG_COLS} FROM public.organizations WHERE id = $1`, [OPT.org])
  orgs = r.rows
} else {
  const where = OPT.reenrich ? '' : 'WHERE enriched_at IS NULL'
  const limit = OPT.all ? '' : `LIMIT ${OPT.limit}`
  const r = await db.query(`
    SELECT ${ORG_COLS}
    FROM public.organizations
    ${where}
    ORDER BY created_at ASC
    ${limit}
  `)
  orgs = r.rows
}
console.log(`対象団体: ${orgs.length}件 (${OPT.dryRun ? 'DRY-RUN' : 'WRITE'})\n`)

// ---- 構造化抽出ツール（strict）-------------------------------
const SUBMIT_TOOL = {
  name: 'submit_enrichment',
  description:
    '団体について Web 検索で集めた情報を構造化して提出する。' +
    '判明しなかったフィールドは null（文字列）/ {}（オブジェクト）/ "unknown"（活動エリア）でよい。' +
    '推測で埋めるのではなく、出典のある事実のみを記載する。',
  strict: true,
  input_schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      website_url: {
        type: ['string', 'null'],
        description: '団体公式サイトの URL（http/https）。SNSアカウントURLはここに入れず sns_links に入れる。なければ null。',
      },
      sns_links: {
        type: 'object',
        additionalProperties: false,
        description: '判明した SNS アカウントの URL。それぞれ無い場合は省略可。',
        properties: {
          x: { type: ['string', 'null'], description: 'X (Twitter) アカウントURL' },
          facebook: { type: ['string', 'null'], description: 'Facebookページ/アカウントURL' },
          instagram: { type: ['string', 'null'], description: 'InstagramアカウントURL' },
          youtube: { type: ['string', 'null'], description: 'YouTubeチャンネルURL' },
          line: { type: ['string', 'null'], description: 'LINE 公式アカウントURL' },
          note: { type: ['string', 'null'], description: 'note アカウントURL' },
          blog: { type: ['string', 'null'], description: 'ブログ（Amebaなど）URL' },
        },
      },
      activity_detail: {
        type: ['string', 'null'],
        description:
          '団体の活動内容を 200〜600 文字程度の日本語で詳しく記述する。' +
          '事業内容・主な活動・対象地域・実績・特徴などを盛り込む。' +
          '誇張せず、出典に基づいた事実のみ。情報が薄ければ短くてよい。判明しなければ null。',
      },
      activity_area: {
        type: 'string',
        description: '主な活動エリア。例：印西市内全域、印西市中央部、千葉県北総地域、全国、オンライン中心、不明 など。',
      },
      contact_email: {
        type: ['string', 'null'],
        description: '公式に公開されている連絡先メールアドレス（あれば）',
      },
      contact_url: {
        type: ['string', 'null'],
        description: '問い合わせフォーム等の URL（あれば）',
      },
      sources: {
        type: 'array',
        description: '抽出に使った主な出典 URL（取得できたページ）。最大5件。それ以上見つかっても重要なものから5件のみ。',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            url: { type: 'string' },
            note: { type: 'string', description: '何を参照したか短いメモ（例：公式トップ、活動紹介、団体一覧）' },
          },
          required: ['url', 'note'],
        },
      },
      notes: {
        type: ['string', 'null'],
        description: '抽出時の注意・確信度の低い点・候補が複数あった場合などの短いメモ',
      },
    },
    required: [
      'website_url', 'sns_links', 'activity_detail', 'activity_area',
      'contact_email', 'contact_url', 'sources', 'notes',
    ],
  },
}

const WEB_SEARCH_TOOL = {
  type: 'web_search_20250305',
  name: 'web_search',
  max_uses: 5,
}

const SYSTEM = `あなたは印西市の市民活動団体に関する公開情報を Web から収集して構造化する調査アシスタントです。

タスク：与えられた団体について web_search を 2〜4 回程度使い、公式サイト・SNS・活動内容を調べ、最後に submit_enrichment ツールを必ず1回呼んで結果を提出してください。

検索戦略：
1. まず団体名そのままで検索（必要に応じて "印西" / "市民活動" を補う）
2. 公式サイトらしき候補が出たらドメイン名で再検索（SNSリンクを見つける）
3. 印西市市民活動センター（inzai-cac.org）に該当団体ページがあれば優先的に参照
4. 取り込み元となった WEB 公開情報のページは元データなのでそれ "以外" の情報源を優先

注意：
- 同名の別団体（特に他自治体の団体）を取り違えないこと。印西市の団体であることを必ず確認する
- 確信が持てない情報は null にして notes に書く。推測で埋めない
- SNS アカウントは「その団体本人のアカウント」と確信できるもののみ
- 出典 URL は必ず実際に web_search で見つけたものを sources に入れる

書いてはいけないこと（団体の公開ページにそのまま載るため）：
- 団体への評価・課題・弱み（例：高齢化、担い手不足、会員の減少、活動の停滞、解散や廃止のおそれ）。活動の中身だけを書く
- 「現在の活動状況は不明」「確認できない」などの推測や断り書きは activity_detail に書かない（notes に書く）
- 団体が解散した・役割を終えた・活動を休止した、と断定しない。事業や路線の廃止・終了などの出来事も activity_detail には書かず notes に書く（団体本人に確かめていないため）
- 個人の氏名（代表者・役員・事務局の担当者を含む）、個人の電話番号・携帯番号・住所。activity_detail にも notes にも書かない
- contact_email は団体の窓口として公開されているアドレスだけ。個人のものか迷うときは null
- 引用の印やタグ（cite など）を文に入れない。ふつうの文章だけで書く`

// ---- 1団体ぶんを処理 -----------------------------------------
async function enrichOne(org) {
  const regNote = org.inzai_registration_number
    ? `印西市市民活動推進条例 第10条登録済み（登録番号 ${org.inzai_registration_number}）`
    : '印西市未登録'
  const userPrompt =
    `団体名: ${org.name}\n` +
    `種別: ${org.type}（${regNote}）\n` +
    `既存の短い説明: ${org.description || '(なし)'}\n\n` +
    `この団体について Web 検索で公式サイト・SNS・活動詳細を調べ、最後に必ず submit_enrichment を呼んで提出してください。`

  let resp
  try {
    resp = await anthropic.messages.create({
      model: OPT.model,
      max_tokens: 4096,
      system: SYSTEM,
      tools: [WEB_SEARCH_TOOL, SUBMIT_TOOL],
      tool_choice: { type: 'auto' },
      messages: [{ role: 'user', content: userPrompt }],
    })
  } catch (e) {
    console.error(`  ✗ API エラー: ${e.message}`)
    return { ok: false, reason: 'api_error' }
  }

  // submit_enrichment の tool_use ブロックを探す
  const submit = resp.content.find((b) => b.type === 'tool_use' && b.name === 'submit_enrichment')
  const usage = resp.usage
  const cost =
    ((usage.input_tokens || 0) * RATES[0] + (usage.output_tokens || 0) * RATES[1]) / 1_000_000

  if (!submit) {
    console.error(`  ✗ submit_enrichment が呼ばれなかった (stop_reason=${resp.stop_reason}, tokens in/out=${usage.input_tokens}/${usage.output_tokens}, $${cost.toFixed(4)})`)
    return { ok: false, reason: 'no_tool_call' }
  }

  return { ok: true, data: cleanExtraction(submit.input), usage, cost }
}

// ---- 文の掃除（2027-01-02）-----------------------------------
// web_search の引用の印「(cite index="30-1">…</cite>」が文に残ることがある（試走5件中2件）。印だけ取り除く。
// 電話番号は団体の公開ページに載せない（個人の携帯が混じるため）。指示文でも禁じているが、出てきたら伏せる。
const PHONE_RE = /0\d{1,4}[-‐－ー(（]\d{1,4}[-‐－ー)）]\d{3,4}|0[789]0\d{8}/g
function cleanText(v) {
  if (typeof v !== 'string') return v
  const t = v
    .replace(/[<(（]\/?cite\b[^>]*>/gi, '')
    .replace(/<\/cite>/gi, '')
    .replace(PHONE_RE, '（電話番号は省略）')
    .replace(/[ \t]+\n/g, '\n')
    .trim()
  return t || null
}
function cleanExtraction(d) {
  return { ...d, activity_detail: cleanText(d.activity_detail), activity_area: cleanText(d.activity_area) || d.activity_area, notes: cleanText(d.notes) }
}

// ---- URL の生存確認（ハルシネート防止）-----------------------
// 教訓（2026-06-27）：claude-haiku-4-5 + web_search で
// 「公式サイト」として `machijuku.info` を返されたが、実体は 404・Wix の
// "ConnectYourDomain" 空ドメイン。AI のメモには「公式サイトで活動内容が詳しく記載」
// と書かれていた＝**存在しないページの内容を捏造**していた。
// → 保存前に必ず実 fetch して、(a) 2xx でないもの、(b) parked domain パターンを
// マッチするものは null に落とす。
async function isUrlAlive(url) {
  try {
    const ctrl = new AbortController()
    const t = setTimeout(() => ctrl.abort(), 10000)
    const res = await fetch(url, { method: 'GET', redirect: 'follow', signal: ctrl.signal })
    clearTimeout(t)
    if (!res.ok) return { alive: false, reason: `http_${res.status}` }
    const text = await res.text()
    if (text.length < 200) return { alive: false, reason: 'empty_body' }
    // parked domain / 工事中 / ドメイン売却ページ等
    const parked = /ConnectYourDomain|wixErrorPagesApp|This domain may be for sale|Buy this domain|domain.*(expired|for sale)|under construction|coming soon/i
    if (parked.test(text)) return { alive: false, reason: 'parked_or_placeholder' }
    return { alive: true }
  } catch (e) {
    return { alive: false, reason: `fetch_error: ${e.message.slice(0, 60)}` }
  }
}

// ---- メールアドレスの確認（2027-01-02 事業主決定）---------------
// 団体の代表アドレスは載せてよい。ただし AI の作り話や、連絡先として公開されていないアドレスを防ぐため、
// 公式サイト・問い合わせページ・出典のページを実際に開き、同じアドレスが本文にあるときだけ書き込む。
// 確かめられなかったアドレスは書き込まず、enrichment_source（proposed と url_verification）に残す。
async function emailOnPages(email, ext) {
  const needle = String(email).trim().toLowerCase()
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(needle)) return { found: false, reason: 'not_an_address' }
  const urls = [ext.website_url, ext.contact_url, ...(ext.sources || []).map((x) => x?.url)]
    .filter((u) => typeof u === 'string' && /^https?:\/\//.test(u))
  for (const u of [...new Set(urls)]) {
    try {
      const ctrl = new AbortController()
      const t = setTimeout(() => ctrl.abort(), 10000)
      const res = await fetch(u, { method: 'GET', redirect: 'follow', signal: ctrl.signal })
      clearTimeout(t)
      if (!res.ok) continue
      const text = (await res.text()).replace(/&#0*64;|&#x0*40;|&commat;|＠/gi, '@').toLowerCase()
      if (text.includes(needle)) return { found: true, url: u }
    } catch { /* 開けないページは飛ばす */ }
  }
  return { found: false, reason: `not_on_${urls.length}_pages` }
}

// ---- DB 更新（空欄のみ補完）----------------------------------
async function writeBack(org, ext) {
  const cleanUrl = (u) => (typeof u === 'string' && /^https?:\/\//.test(u) ? u : null)
  const snsClean = {}
  for (const [k, v] of Object.entries(ext.sns_links || {})) {
    const c = cleanUrl(v)
    if (c) snsClean[k] = c
  }

  // 空欄のみ補完（既存のユーザー入力を上書きしない）
  const updates = []
  const params = []
  let n = 1
  function set(col, val) {
    updates.push(`${col} = $${n++}`)
    params.push(val)
  }

  // website_url は **必ず実 fetch して生存確認**してから保存（ハルシネート防止）
  const verifiedNotes = []
  if (!org.website_url && cleanUrl(ext.website_url)) {
    const v = await isUrlAlive(ext.website_url)
    if (v.alive) {
      set('website_url', cleanUrl(ext.website_url))
    } else {
      verifiedNotes.push(`website_url "${ext.website_url}" rejected: ${v.reason}`)
      console.log(`    ⚠️ website_url 死亡 (${v.reason}) → 保存しない`)
    }
  }
  // sns_links も各URLを fetch（Facebook/X等は基本的に 200 を返すので parked 判定のみ有効）
  if ((!org.sns_links || Object.keys(org.sns_links).length === 0) && Object.keys(snsClean).length > 0) {
    const snsVerified = {}
    for (const [k, u] of Object.entries(snsClean)) {
      const v = await isUrlAlive(u)
      if (v.alive) snsVerified[k] = u
      else verifiedNotes.push(`sns.${k} "${u}" rejected: ${v.reason}`)
    }
    if (Object.keys(snsVerified).length > 0) set('sns_links', JSON.stringify(snsVerified))
  }
  // ここから下の欄も、空欄のときだけ埋める（2027-01-02。団体や運営が入れた中身を上書きしない）
  if (!org.activity_detail && ext.activity_detail && ext.activity_detail.length >= 30) set('activity_detail', ext.activity_detail)
  if (!org.activity_area && ext.activity_area) set('activity_area', ext.activity_area)
  if (!org.contact_email && ext.contact_email && /@/.test(ext.contact_email)) {
    const m = await emailOnPages(ext.contact_email, ext)
    if (m.found) set('contact_email', ext.contact_email.trim())
    else verifiedNotes.push(`contact_email "${ext.contact_email}" not written: ${m.reason}`)
  }
  if (!org.contact_url && ext.contact_url && cleanUrl(ext.contact_url)) set('contact_url', cleanUrl(ext.contact_url))

  // メタデータは常に更新
  set('enriched_at', new Date().toISOString())
  set('enrichment_source', JSON.stringify({
    model: OPT.model,
    fetched_at: new Date().toISOString(),
    sources: ext.sources || [],
    notes: ext.notes || null,
    proposed: {
      website_url: ext.website_url,
      sns_links: ext.sns_links,
      activity_detail_len: ext.activity_detail?.length || 0,
      activity_area: ext.activity_area,
      contact_email: ext.contact_email,
      contact_url: ext.contact_url,
    },
    url_verification: verifiedNotes,
  }))
  // 確認済みの印は外さない（すでに true の団体はそのまま）
  if (!org.info_verified) set('info_verified', false)

  params.push(org.id)
  const sql = `UPDATE public.organizations SET ${updates.join(', ')} WHERE id = $${n}`
  await db.query(sql, params)
}

// ---- メインループ --------------------------------------------
let totalCost = 0
let okCount = 0
let failCount = 0

for (const [i, org] of orgs.entries()) {
  console.log(`[${i + 1}/${orgs.length}] ${org.name}`)
  const r = await enrichOne(org)
  if (!r.ok) { failCount++; if (i < orgs.length - 1) await sleep(OPT.sleepMs); continue }

  totalCost += r.cost
  okCount++
  const d = r.data
  console.log(`  ✓ tokens in/out=${r.usage.input_tokens}/${r.usage.output_tokens} $${r.cost.toFixed(4)} (累計 $${totalCost.toFixed(4)})`)
  console.log(`    website: ${d.website_url || '(なし)'}`)
  console.log(`    sns: ${Object.keys(d.sns_links || {}).filter((k) => d.sns_links[k]).join(',') || '(なし)'}`)
  console.log(`    activity_detail: ${(d.activity_detail || '').slice(0, 80)}${(d.activity_detail || '').length > 80 ? '…' : ''}`)
  console.log(`    activity_area: ${d.activity_area}`)
  console.log(`    sources: ${(d.sources || []).length}件`)

  if (!OPT.dryRun) {
    try {
      await writeBack(org, d)
      console.log(`    💾 DB更新`)
    } catch (e) {
      console.error(`    ✗ DB更新失敗: ${e.message}`)
    }
  } else {
    // DRY-RUN では説明文の全文と、空欄だけ埋める判定を見せる（目で確かめるため）
    console.log(`    全文: ${d.activity_detail || '(なし)'}`)
    console.log(`    メモ: ${d.notes || '(なし)'}`)
    const keep = ['website_url', 'activity_detail', 'activity_area', 'contact_email', 'contact_url'].filter((k) => org[k])
    if (org.sns_links && Object.keys(org.sns_links).length > 0) keep.push('sns_links')
    console.log(`    入力済みで上書きしない欄: ${keep.join(', ') || '(なし)'}${org.info_verified ? ' / 確認済みの印は残す' : ''}`)
    if (d.contact_email) {
      const m = await emailOnPages(d.contact_email, d)
      console.log(`    ✉ ${d.contact_email} → ${m.found ? `書き込む（${m.url} にあり）` : `書き込まない（${m.reason}）`}${org.contact_email ? '（入力済みなので元のまま）' : ''}`)
    }
    // DRY-RUN でもハルシネート検証はする（捏造率比較用）。website_url / sns / sources 全URLを実 fetch
    const urls = []
    if (d.website_url) urls.push(['website_url', d.website_url])
    for (const [k, v] of Object.entries(d.sns_links || {})) if (v) urls.push([`sns.${k}`, v])
    for (const s of d.sources || []) if (s?.url) urls.push(['source', s.url])
    for (const [label, u] of urls) {
      const v = await isUrlAlive(u)
      console.log(`    🔎 ${v.alive ? '✅' : `❌ ${v.reason}`} [${label}] ${u}`)
    }
  }

  if (i < orgs.length - 1) await sleep(OPT.sleepMs)
}

console.log(`\n=== 完了 ===`)
console.log(`成功: ${okCount}件 / 失敗: ${failCount}件 / 合計コスト: $${totalCost.toFixed(4)}`)
if (orgs.length > 0) {
  console.log(`平均: $${(totalCost / Math.max(okCount, 1)).toFixed(4)}/件 → 全220件想定: $${((totalCost / Math.max(okCount, 1)) * 220).toFixed(2)}`)
}

await db.end()
