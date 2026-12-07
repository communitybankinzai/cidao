import { PageShell } from '@/components/layout/PageShell'
import type { Metadata } from 'next'
import { ClipboardList } from 'lucide-react'
import { CbiBand } from '@/components/CbiBand'
import { KurashiScenes, type KurashiSection } from './_components/KurashiScenes'

// 暮らしの手続き案内（2026-12-06・事業主決定C）。ホームの「あったらいいな」の「くらし」から開く。
// 引っ越してきた人・子育て中の人が「何をどこで手続きするか」を、印西市の公式ページへの入口として並べる。
// 中身（金額・期限・必要書類）は書き写さない。古い写しを見て手続きを誤る害を避け、必ず市のページで確かめてもらう。
// リンクは 2026-12-06 に全30本を開いて確かめた（すべて 200・題名一致）。市のページが動いたら、ここも直す。
// ログインしていなくても見られる。サーバーの処理は使わない（静的なページ）。
// 見た目（2026-12-06 事業主指示）：CBI の紺の帯＋場面のタブ＋番号つきの手順。一度に1場面だけ出す（KurashiScenes）。

export const metadata: Metadata = {
  title: '暮らしの手続き案内（印西市） | CiDAO',
  description: '引っ越し・子育て・助成金・ごみの出し方など、印西市の手続きの公式ページへの入口をまとめました。',
}

const CHECKED_AT = '2026年12月6日'
const CITY = 'https://www.city.inzai.lg.jp'

// 帯の「きょうのひとこと」。このページのリンク先に書いてあることだけを短く言い直す（数字や期限を新しく足さない）
const TIPS = [
  '転入届は、引っ越した日から14日以内が目安です。',
  '助成や手当の多くは、自分で申し込まないと受け取れません。',
  'ごみの分け方と収集日は地区によって違います。市のアプリで収集日を知らせてもらえます。',
  'プラスチックごみの出し方は、令和7年10月から変わっています。',
  '市の一部の窓口は、令和8年7月1日から受付時間が変わっています。行く前に確かめましょう。',
  '捨て方に迷ったら「分別が大事典」で品目から調べられます。',
]

const SECTIONS: KurashiSection[] = [
  {
    id: 'move',
    icon: 'move',
    tab: '引っ越し',
    title: '引っ越してきたら',
    lead: '転入届は、引っ越した日から14日以内が目安です。くわしい期限と持ち物は市のページで確かめてください。',
    items: [
      { label: '転入・転出・転居の届出と住民票', path: '/0000001359.html' },
      { label: 'マイナンバーカードを持っている人の転入手続き', path: '/0000005568.html' },
      { label: '電気・ガス・水道などの手続き', path: '/0000014033.html' },
      { label: '水道の使用開始・中止の届出', path: '/0000004862.html' },
      { label: '国民健康保険', path: '/category/1-16-5-0-0.html', note: '会社の健康保険に入っていない人' },
      { label: '国民年金', path: '/category/1-16-1-0-0.html' },
      { label: '子育て世帯の転入の手続き（いんざい子育てナビ）', path: '/kosodatenavi/category/18-4-6-0-0.html' },
      { label: '転入したときの妊婦・乳幼児の健診の手続き', path: '/0000010551.html' },
      { label: '市の一部の窓口の受付時間（令和8年7月1日から変更）', path: '/0000021099.html', note: '窓口に行く前に' },
    ],
  },
  {
    id: 'child',
    icon: 'child',
    tab: '子育て',
    title: '妊娠・出産・子育て',
    lead: '妊娠の届出から保育園の申込みまで、子育ての手続きの入口です。',
    items: [
      { label: '妊娠の届出・妊婦健診など（いんざい子育てナビ）', path: '/kosodatenavi/category/18-4-2-0-0.html' },
      { label: '出生届', path: '/0000001390.html' },
      { label: '出産育児一時金', path: '/0000000248.html' },
      { label: '児童手当・こども医療費（いんざい子育てナビ）', path: '/kosodatenavi/category/18-4-4-0-0.html' },
      { label: '令和9年度の保育園入園申込み', path: '/kosodatenavi/0000022496.html' },
      { label: '予防接種', path: '/category/11-2-2-0-0.html' },
      { label: '児童館・子育て支援センター', path: '/category/11-2-4-0-0.html' },
      { label: 'いんざい子育てナビ（市の子育てサイト）', path: '/kosodatenavi/' },
    ],
  },
  {
    id: 'support',
    icon: 'support',
    tab: '助成・手当',
    title: 'もらい忘れに注意：助成・手当',
    lead: '助成や手当の多くは、自分で申し込まないと受け取れません。当てはまりそうなものがないか、一覧で確かめてください。',
    items: [
      { label: '妊娠・出産の助成・手当・支援', path: '/category/11-9-3-0-0.html' },
      { label: '子育ての助成・手当', path: '/category/11-2-1-0-0.html' },
      { label: '入園・入学の助成・手当', path: '/category/11-3-1-0-0.html' },
      { label: '住宅に関する補助', path: '/category/1-3-10-0-0.html', note: '耐震改修・空き家のリフォームなど' },
      { label: '国民健康保険の給付', path: '/category/1-16-5-3-0.html' },
    ],
  },
  {
    id: 'gomi',
    icon: 'gomi',
    tab: 'ごみ',
    title: 'ごみの出し方',
    lead: '分け方と収集日は地区によって違います。市のアプリを入れると、収集日を知らせてくれます。',
    items: [
      { label: 'わが家のごみの日（町名を選ぶと、きょう・あした出せるごみ）', path: '/gomi', internal: true, note: 'CiDAO のページ' },
      { label: '資源物とごみの分け方・出し方', path: '/0000001685.html' },
      { label: '資源物とごみの分別が大事典（品目から調べる）', path: '/0000001715.html' },
      { label: 'ごみの出し方や収集日がわかるアプリ', path: '/0000006906.html' },
      { label: '粗大ごみの出し方', path: '/0000009256.html' },
      { label: 'プラスチックごみの出し方（令和7年10月から変更）', path: '/0000019468.html' },
      { label: '外国の方向けの分け方・出し方', path: '/0000001661.html', note: 'For foreign residents' },
    ],
  },
  {
    id: 'other',
    icon: 'other',
    tab: 'そのほか',
    title: 'ほかの手続き・困ったとき',
    lead: '結婚・就職・介護・おくやみなど、ほかの場面の手続きと、市の相談窓口です。',
    items: [
      { label: 'ライフシーンから探す（結婚・就職・介護・おくやみなど）', path: '/category/1-12-0-0-0.html' },
      { label: '市の相談窓口', path: '/category/1-10-0-0-0.html' },
    ],
  },
]

export default function KurashiPage() {
  return (
    <PageShell feature="help">
      <CbiBand
        icon={ClipboardList}
        eyebrow="CiDAO × CBI くらしの道具"
        title="暮らしの手続き案内"
        lead="場面を選ぶと、印西市の公式ページへの入口が順番に出ます。押すと市のページが新しいタブで開きます。"
        tips={TIPS}
      >
        <p className="flex flex-wrap gap-1.5 text-xs">
          <span className="rounded-full bg-white/15 px-2.5 py-1">{SECTIONS.length}つの場面</span>
          <span className="rounded-full bg-white/15 px-2.5 py-1">公式ページ {SECTIONS.reduce((n, s) => n + s.items.filter((it) => !it.internal).length, 0)}件</span>
        </p>
      </CbiBand>

      <KurashiScenes sections={SECTIONS} city={CITY} />

      <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
        「CiDAO のページ」と書いたもののほかは、リンク先はすべて印西市の公式ページです（{CHECKED_AT}に確かめました）。金額・期限・必要な書類は変わることがあるので、必ず市のページで最新の内容を確かめてください。リンクが開かないときは、
        <a href={CITY} target="_blank" rel="noopener noreferrer" className="underline">
          印西市のホームページ
        </a>
        から探してください。
      </p>
    </PageShell>
  )
}
