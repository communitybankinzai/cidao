// 掲示板のSNS紹介文の書き出し（「CBIは、◯◯さんの地域での活動を応援しています。」）を作る。
// 投稿文（sns-template.ts）と掲載画面の見本の両方がこの関数を使うので、見本と実際の投稿はずれない。
//
// CBI の会員は、ほかの団体や市の募集を CBI 名義で代わりに載せることが多い。そのとき
// 「CBIは、CBIさんの活動を応援しています」とならないよう、ここで必ず見分ける（2026-12-28 事業主指示）。

// CBI 自身の団体ページの id。団体名を変えても見分けられるよう、名前ではなくこちらを先に見る
export const CBI_ORG_ID = '7ae8dd32-3f08-44fa-a65e-0a8337fa78ad'

const CBI_NOTICE = 'CBIからのお知らせです。'
const NAMELESS = 'CBIは、印西で続けられているこの活動を応援しています。'

// 前後に英字が続くもの（CBIS合唱団 など）は別の名前なので CBI とみなさない。
// 画面でも動くので、古い iPhone（iOS 16.3 以前）が読めない後読み (?<!…) は使わない
const CBI_WORD = /(^|[^a-z])cbi(?![a-z])|communitybankinzai|コミュニティー?バンク(印西|いんざい|インザイ|inzai)/

function cbiPosition(name: string): number {
  // 全角・大文字小文字・空白の違いをそろえてから探す
  const m = CBI_WORD.exec(name.normalize('NFKC').toLowerCase().replace(/\s+/g, ''))
  return m ? m.index + (m[1]?.length ?? 0) : -1
}

export function freefreeEndorsement(
  posterName?: string | null,
  opts: { posterOrgId?: string | null; maxName?: number } = {},
): string {
  if (opts.posterOrgId === CBI_ORG_ID) return CBI_NOTICE
  const name = posterName?.trim()
  if (!name) return NAMELESS
  const at = cbiPosition(name)
  if (at === 0) return CBI_NOTICE
  // 「◯◯（CBI掲載）」のように途中に入る名前は、名指しをせずに活動を紹介する
  if (at > 0) return NAMELESS
  const max = opts.maxName ?? 40
  const shown = name.length <= max ? name : name.slice(0, max - 1) + '…'
  const honorific = /(さん|様|さま)$/.test(name) ? '' : 'さん'
  return `CBIは、${shown}${honorific}の地域での活動を応援しています。`
}
