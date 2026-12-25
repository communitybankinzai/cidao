// 団体の「公式SNSで紹介してよいか」の判定（依存なし。画面・サーバー・テストから読める）。
//
// organizations.sns_share
//   true  … 団体（登録した会員）が紹介を希望した
//   false … 団体が紹介を希望しない → 下書きを作らない
//   null  … 団体に聞いていない（運営が公開情報から登録した団体・この欄ができる前の団体）

export type OrgSnsShare = boolean | null

/**
 * 登録するときに保存する値。
 * 運営が、代表者としてではなく登録した団体は「団体に聞いていない」（null）。
 * 運営がチェックを入れても、それは団体の意思ではないので true にしない。
 */
export function orgSnsShareOnCreate(input: { isAdmin: boolean; asRepresentative: boolean; checked: boolean }): OrgSnsShare {
  if (input.isAdmin && !input.asRepresentative) return null
  return input.checked
}

/** 紹介の下書きを作ってよいか。団体が「希望しない」と答えたときだけ作らない */
export function shouldAnnounceOrg(snsShare: OrgSnsShare | undefined): boolean {
  return snsShare !== false
}

/**
 * 紹介の下書きを、運営の承認なしで配信に回してよいか（2026-11-18 事業主決定A）。
 * 団体（登録した会員）が「紹介してよい」と答えたときだけ。聞いていない団体（null）は、これまでどおり承認待ち。
 */
export function orgSnsAutoApprove(snsShare: OrgSnsShare | undefined): boolean {
  return snsShare === true
}

/** 運営の承認画面の下書きに出す一言。承認する人が「団体が望んだ紹介か」を見分けるため */
export function orgSnsShareNote(snsShare: OrgSnsShare | undefined): { text: string; tone: 'ok' | 'warn' } {
  if (snsShare === true) return { text: '団体が紹介を希望', tone: 'ok' }
  if (snsShare === false) return { text: '団体は紹介を希望していません', tone: 'warn' }
  return { text: '団体の依頼ではありません（団体に未確認）', tone: 'warn' }
}

/** 団体の告知を出す先（2026-12-25 事業主決定。それまでは Threads だけだった） */
export const ORG_MEDIA = ['threads', 'facebook', 'instagram'] as const
export type OrgMedium = (typeof ORG_MEDIA)[number]

/**
 * これから下書きを作る媒体。
 * existing は、同じ団体の「未配信の下書き」と「直近30日に配信済み」の行。
 * 媒体ごとに見るので、Threads にだけ出ている団体は、残りの媒体だけが対象になる。
 */
export function orgMediaToCreate(existing: Array<{ medium: string }>): OrgMedium[] {
  const done = new Set(existing.map((r) => r.medium))
  return ORG_MEDIA.filter((m) => !done.has(m))
}

/** 紹介カードの画像に載せる紹介文。改行をつなげ、長いときは切れたと分かるように「…」を付ける */
export function orgCardIntro(description: string | null | undefined, max = 150): string {
  // 英単語どうしの間と、句読点で終わらない段落の間は空白にし、ほかの日本語の行はそのままつなぐ
  const text = (description ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/([A-Za-z0-9,.])[ \t]*\n+[ \t]*(?=[A-Za-z0-9])/g, '$1 ')
    .replace(/([^\s。、！？!?])[ \t\u3000]*\n[ \t\u3000]*\n\s*/g, '$1 ')
    .replace(/[ \t\u3000]*\n+[ \t\u3000]*/g, '')
    .trim()
  const chars = Array.from(text)
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`
}
