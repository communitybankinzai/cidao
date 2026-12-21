import { PageShell } from '@/components/layout/PageShell'
import { PageHeader } from '@/components/layout/PageHeader'
import Link from 'next/link'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: '日程調整（試作）の使い方 | 使い方ヘルプ | CiDAO',
  description: 'CiDAO の日程調整（試作）で、候補の日時を並べてリンクを送り、みんなの ○△× を集めて日にちを決める方法の説明（動画つき）。',
}

const card =
  'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3 scroll-mt-16'
const body = 'text-sm leading-relaxed text-slate-600 dark:text-slate-400'
const link = 'text-blue-600 hover:underline'

// 動画と表紙は防災MAPの動画と同じく cbi-site の GitHub Pages に置く（CiDAO の配信量を増やさないため）
const VIDEO_BASE = 'https://communitybankinzai.github.io/cbi-site/assets/help'

// 日程調整（/chousei・2026-12-21 試作として公開）の使い方（2026-12-21 事業主指示「使い方について動画を作り、ヘルプに掲載」）。
// 書いてあることは src/app/chousei の画面の文言と動きだけ。画面を変えたら、ここと動画（CBI\scripts\promo\chousei_howto）も直す
export default function HelpChouseiPage() {
  return (
    <PageShell feature="help" width="narrow">
      <PageHeader
        feature="help"
        title="日程調整（試作）の使い方"
        back={{ href: '/help', label: '使い方ヘルプ' }}
        compact
        summary="候補の日時を並べてリンクを送るだけ。みんなの ○△× が集まり、集まりやすい日がひと目で分かります。答える人はログインなしで答えられます。"
      />

      <section className={card} aria-label="使い方の動画">
        <h2 className="text-lg font-semibold">🎬 動画で見る</h2>
        <video
          controls
          playsInline
          preload="none"
          poster={`${VIDEO_BASE}/chousei-howto.jpg`}
          className="w-full max-h-[70vh] rounded-md bg-black"
        >
          <source src={`${VIDEO_BASE}/chousei-howto.mp4`} type="video/mp4" />
          お使いのブラウザでは動画を再生できません。下の文章をご覧ください。
        </video>
        <p className="text-xs text-slate-500 dark:text-slate-400">字幕つき。音を出さずに見られます。画面は説明用の見本です。</p>
      </section>

      <section id="make" className={card}>
        <h2 className="text-lg font-semibold">① 作る（作る人だけログイン）</h2>
        <ol className={`${body} list-decimal pl-5 space-y-1`}>
          <li>
            <Link href="/chousei" className={link}>日程調整</Link>
            を開き、「新しく日程調整を作る」を押します。作るときだけ CiDAO へのログインが必要です。
          </li>
          <li>「題」を入れます。「説明」は任意です。</li>
          <li>「候補の日時」は、候補1の日付と時刻を選び、「＋ もう1つ足す」で候補2・候補3…を同じように入れます。「まとめて文字で書く」を開けば、1行に1つずつ文字で書くこともできます。</li>
          <li>「作ってリンクを出す」を押します。</li>
        </ol>
      </section>

      <section id="share" className={card}>
        <h2 className="text-lg font-semibold">② リンクを送る</h2>
        <ul className={`${body} list-disc pl-5 space-y-1`}>
          <li>「できました。このリンクを送ってください」と出ます。「案内の文とリンクをコピー」を押して、LINE やメールに貼って送ります。</li>
          <li>リンクを知っている人だけが見られます。CiDAO の一覧には出ません。</li>
          <li>答えた人の名前とひとことは、このページを開いた人に見えます。</li>
        </ul>
      </section>

      <section id="answer" className={card}>
        <h2 className="text-lg font-semibold">③ 答える（ログインは不要）</h2>
        <ol className={`${body} list-decimal pl-5 space-y-1`}>
          <li>届いたリンクを開きます。会員でなくても答えられます。</li>
          <li>「お名前」を入れ、候補ごとに ○（参加できる）・△（たぶん・未定）・×（参加できない）を選びます。「ひとこと」は任意です。</li>
          <li>「この内容で答える」を押します。同じ端末からなら、あとで「自分の答えを直す」で直したり、「自分の答えを消す」で消したりできます。</li>
        </ol>
      </section>

      <section id="decide" className={card}>
        <h2 className="text-lg font-semibold">④ 日にちを決める（作った人）</h2>
        <ul className={`${body} list-disc pl-5 space-y-1`}>
          <li>みんなの答えが表に集まり、いちばん集まりやすい候補に「集まりやすい」の印が付きます。</li>
          <li>作った人のページの下に「作った人の操作（あなただけに見えています）」があります。「日にちを決める」で候補を選んで「この日に決める」を押すと、ページの上に「決まりました」と出ます。</li>
          <li>同じ欄で、受付を締め切る・再開する、候補を足す・消す、題と説明を直す、いたずらや重複の回答を消す、日程調整そのものを消す、ができます。日程調整を消すと元に戻せません。</li>
        </ul>
      </section>

      <section className={card}>
        <h2 className="text-lg font-semibold">試作について</h2>
        <p className={body}>
          日程調整は試作として公開しています。使う人が少なければ、公開を終えます。続けるかどうかは、
          <Link href="/proposals/ac8c9462-cce6-4a37-aa7a-644e3d91716e" className={link}>提案の投票</Link>
          で決めます。使ってみた感想も、提案のコメントにお寄せください。
        </p>
      </section>
    </PageShell>
  )
}
