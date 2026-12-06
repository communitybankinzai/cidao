'use client'

// 印西のてんき（2026-12-06）。Open-Meteo（無料・鍵不要・CC BY 4.0）を開いた端末から直接読む。サーバーの処理は使わない。
// 出すのは「いま」「この先12時間の雨の確率」「7日間」だけにして、画面をすっきりさせる。
// 見た目（2026-12-06 事業主指示・CBI基調）：「いま」は紺の帯の中に大きく（TenkiNow）、帯の下に雨の棒と、横に流せる7日間（TenkiDetail）。
// 2つの部品は同じ読み込み（forecastPromise）を共有するので、天気の問い合わせは1回だけ。
import { useEffect, useState } from 'react'
import { Umbrella } from 'lucide-react'

const API =
  'https://api.open-meteo.com/v1/forecast?latitude=35.8323&longitude=140.1458' +
  '&current=temperature_2m,weather_code,wind_speed_10m,precipitation' +
  '&hourly=precipitation_probability,weather_code,temperature_2m' +
  '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
  '&timezone=Asia%2FTokyo&forecast_days=7&wind_speed_unit=ms'

type Forecast = {
  current: { time: string; temperature_2m: number; weather_code: number; wind_speed_10m: number; precipitation: number }
  hourly: { time: string[]; precipitation_probability: (number | null)[]; weather_code: number[]; temperature_2m: number[] }
  daily: { time: string[]; weather_code: number[]; temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_probability_max: (number | null)[] }
}

// WMO の天気コード → 絵と言葉
export function weatherOf(code: number): { icon: string; text: string } {
  if (code === 0) return { icon: '☀️', text: '晴れ' }
  if (code <= 2) return { icon: '🌤️', text: '晴れ時々くもり' }
  if (code === 3) return { icon: '☁️', text: 'くもり' }
  if (code <= 48) return { icon: '🌫️', text: '霧' }
  if (code <= 57) return { icon: '🌦️', text: '霧雨' }
  if (code <= 67) return { icon: '🌧️', text: '雨' }
  if (code <= 77) return { icon: '🌨️', text: '雪' }
  if (code <= 82) return { icon: '🌧️', text: 'にわか雨' }
  if (code <= 86) return { icon: '🌨️', text: 'にわか雪' }
  return { icon: '⛈️', text: '雷雨' }
}

/** 雨の確率の最大値 → かさの言葉 */
export function umbrellaAdvice(maxPop: number): string {
  if (maxPop >= 50) return 'かさを持って出かけましょう'
  if (maxPop >= 30) return '折りたたみのかさがあると安心'
  return 'かさはいらなそうです'
}

const WEEK = ['日', '月', '火', '水', '木', '金', '土']

function dayLabel(date: string, i: number): { top: string; sub: string } {
  const d = new Date(`${date}T00:00:00+09:00`)
  const md = `${d.getMonth() + 1}/${d.getDate()}`
  if (i === 0) return { top: '今日', sub: md }
  if (i === 1) return { top: '明日', sub: md }
  return { top: `${WEEK[d.getDay()]}曜`, sub: md }
}

let forecastPromise: Promise<Forecast> | null = null
function loadForecast(): Promise<Forecast> {
  if (!forecastPromise) {
    forecastPromise = fetch(API).then((r) => (r.ok ? (r.json() as Promise<Forecast>) : Promise.reject(new Error(String(r.status)))))
    forecastPromise.catch(() => {
      forecastPromise = null
    })
  }
  return forecastPromise
}

function useForecast(): { data: Forecast | null; error: boolean } {
  const [state, setState] = useState<{ data: Forecast | null; error: boolean }>({ data: null, error: false })
  useEffect(() => {
    let cancelled = false
    loadForecast().then(
      (data) => !cancelled && setState({ data, error: false }),
      () => !cancelled && setState({ data: null, error: true }),
    )
    return () => {
      cancelled = true
    }
  }, [])
  return state
}

function next12(data: Forecast) {
  const startIdx = Math.max(0, data.hourly.time.findIndex((t) => t >= data.current.time.slice(0, 13)))
  return data.hourly.time.slice(startIdx, startIdx + 12).map((t, k) => ({
    hour: Number(t.slice(11, 13)),
    pop: data.hourly.precipitation_probability[startIdx + k] ?? 0,
  }))
}

function greeting(hour: number): string {
  if (hour >= 4 && hour < 11) return 'おはようございます'
  if (hour >= 11 && hour < 17) return 'こんにちは'
  return 'こんばんは'
}

/** 紺の帯の中に置く「いま」 */
export function TenkiNow() {
  const { data, error } = useForecast()
  if (error) return <p className="text-sm text-white/85">いまの天気を読み込めませんでした。</p>
  if (!data) return <p className="h-24 text-sm text-white/70">読み込み中…</p>
  const now = weatherOf(data.current.weather_code)
  const hour = Number(data.current.time.slice(11, 13))
  const maxPop = Math.max(0, ...next12(data).map((h) => h.pop))
  return (
    <section aria-label="いまの天気" className="relative">
      <span aria-hidden className="pointer-events-none absolute -top-4 right-0 text-7xl leading-none opacity-90 md:text-8xl">
        {now.icon}
      </span>
      <p className="text-xs text-white/75">{greeting(hour)}・いまの印西（市役所付近）</p>
      <p className="mt-1 flex items-end gap-2">
        <span className="text-6xl font-bold leading-none tabular-nums">{Math.round(data.current.temperature_2m)}</span>
        <span className="pb-1 text-2xl font-semibold">℃</span>
        <span className="pb-1.5 text-base font-semibold">{now.text}</span>
      </p>
      <p className="mt-2 flex flex-wrap gap-1.5 text-xs">
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-200 px-2.5 py-1 font-bold text-[#17324F]">
          <Umbrella aria-hidden className="size-3.5" />
          {umbrellaAdvice(maxPop)}
        </span>
        <span className="rounded-full bg-white/15 px-2.5 py-1">風 {data.current.wind_speed_10m.toFixed(1)} m/s</span>
        <span className="rounded-full bg-white/15 px-2.5 py-1">
          今日 {Math.round(data.daily.temperature_2m_max[0])}° / {Math.round(data.daily.temperature_2m_min[0])}°
        </span>
      </p>
    </section>
  )
}

/** 帯の下：12時間の雨の棒と、横に流せる7日間 */
export function TenkiDetail() {
  const { data, error } = useForecast()
  if (error) {
    return (
      <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
        天気を読み込めませんでした。少し待ってから開き直すか、
        <a href="https://www.jma.go.jp/bosai/forecast/#area_type=offices&area_code=120000" target="_blank" rel="noopener noreferrer" className="underline">
          気象庁の天気予報（千葉県）
        </a>
        を見てください。
      </p>
    )
  }
  if (!data) return null

  const hours = next12(data)
  const weekMax = Math.max(...data.daily.temperature_2m_max)
  const weekMin = Math.min(...data.daily.temperature_2m_min)
  const span = Math.max(1, weekMax - weekMin)

  return (
    <div className="space-y-4">
      <section aria-labelledby="tenki-rain" className="rounded-3xl bg-white p-4 ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700">
        <h2 id="tenki-rain" className="text-sm font-bold text-slate-900 dark:text-slate-50">
          この先12時間の雨の確率
        </h2>
        <ol className="mt-3 grid grid-cols-12 items-end gap-1" aria-label="1時間ごとの雨の確率">
          {hours.map((h) => (
            <li key={h.hour} className="flex flex-col items-center gap-1">
              <span className={`text-[10px] tabular-nums ${h.pop >= 30 ? 'font-bold text-[#17324F] dark:text-sky-300' : 'text-slate-400'}`}>{h.pop}</span>
              <span className="flex h-20 w-full items-end overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                <span
                  className="w-full rounded-full"
                  style={{ height: `${Math.max(4, h.pop)}%`, background: h.pop >= 50 ? '#17324F' : h.pop >= 30 ? '#3b6a99' : '#9cc3e6' }}
                />
              </span>
              <span className="text-[10px] tabular-nums text-slate-600 dark:text-slate-300">{h.hour}時</span>
            </li>
          ))}
        </ol>
        <p className="mt-2 text-right text-[10px] text-slate-400">数字は％</p>
      </section>

      <section aria-labelledby="tenki-week" className="space-y-2">
        <h2 id="tenki-week" className="flex items-baseline justify-between text-sm font-bold text-slate-900 dark:text-slate-50">
          7日間
          <span className="text-xs font-normal text-slate-500 dark:text-slate-400">横に動かせます →</span>
        </h2>
        <div className="-mx-4 overflow-x-auto px-4 pb-2 [scrollbar-width:none]">
          <ul className="flex w-max snap-x gap-2">
            {data.daily.time.map((d, i) => {
              const w = weatherOf(data.daily.weather_code[i])
              const lab = dayLabel(d, i)
              const hi = data.daily.temperature_2m_max[i]
              const lo = data.daily.temperature_2m_min[i]
              const pop = data.daily.precipitation_probability_max[i]
              return (
                <li
                  key={d}
                  className={`flex w-24 snap-start flex-col items-center gap-1 rounded-3xl px-2 py-3 text-center ${
                    i === 0 ? 'text-white' : 'bg-white text-slate-900 ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-100 dark:ring-slate-700'
                  }`}
                  style={i === 0 ? { background: '#17324F' } : undefined}
                >
                  <span className="text-sm font-bold">{lab.top}</span>
                  <span className={`text-[11px] ${i === 0 ? 'text-white/70' : 'text-slate-500 dark:text-slate-400'}`}>{lab.sub}</span>
                  <span aria-hidden className="text-3xl leading-none">
                    {w.icon}
                  </span>
                  <span className="text-[11px] leading-tight">{w.text}</span>
                  {/* 1週間の中での気温の幅を、縦の棒で見せる */}
                  <span aria-hidden className={`relative my-1 h-12 w-1.5 rounded-full ${i === 0 ? 'bg-white/20' : 'bg-slate-100 dark:bg-slate-800'}`}>
                    <span
                      className="absolute inset-x-0 rounded-full bg-gradient-to-b from-rose-400 to-sky-400"
                      style={{ top: `${((weekMax - hi) / span) * 100}%`, bottom: `${((lo - weekMin) / span) * 100}%` }}
                    />
                  </span>
                  <span className="text-sm font-bold tabular-nums">
                    <span className={i === 0 ? 'text-rose-200' : 'text-rose-600 dark:text-rose-400'}>{Math.round(hi)}°</span>
                    <span className="mx-0.5 opacity-50">/</span>
                    <span className={i === 0 ? 'text-sky-200' : 'text-sky-700 dark:text-sky-300'}>{Math.round(lo)}°</span>
                  </span>
                  <span className={`inline-flex items-center gap-0.5 text-[11px] tabular-nums ${i === 0 ? 'text-white/80' : 'text-slate-500 dark:text-slate-400'}`}>
                    <Umbrella aria-hidden className="size-3" />
                    {pop ?? '-'}%
                  </span>
                </li>
              )
            })}
          </ul>
        </div>
      </section>
    </div>
  )
}
