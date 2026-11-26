'use client'

import { useSearchParams } from 'next/navigation'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { DAY_OFF_LABEL, type DayOffKind } from '@/lib/quota'
import { type ReportIssue, renderReport } from '@/lib/report'
import { type TreeGroup, type TreeItem, groupByParent, pickedLines } from '@/lib/report-tree'
import { statusStyle } from '@/lib/status-style'
import { formatDateVi, formatDuration } from '@/lib/time'

import { NavSpinner, useNav } from '../board/navigation'
import { refreshTodayCandidatesAction } from './actions'

export interface TodayCandidate {
  key: string
  summary: string
  statusName: string
  parentKey?: string | null
  parentSummary?: string | null
}

/** What the user ticked for one report day, kept so a reload does not lose it. */
interface Picks {
  /** Previous-day issues left out of the report. Stored as exclusions, so a log added later shows up ticked. */
  skip: string[]
  today: string[]
  off: boolean
  /**
   * Parent tasks ticked in each block. A ticked parent is written as one line
   * standing for its whole group; its children are then not listed. Optional:
   * picks saved before the tree existed have none.
   */
  prevParents?: string[]
  todayParents?: string[]
}

/**
 * The report text once the user has typed into it, with the generated text it
 * started from. Absent while the box still follows the ticks.
 */
interface Edit {
  text: string
  /** The generated report at the moment editing began — what `stale` compares against. */
  baseline: string
}

/**
 * The report, assembled from what the user ticks.
 *
 * Rendered here rather than on the server so each tick shows up in the text at
 * once — a round trip to Jira per checkbox would make picking six tasks take
 * half a minute.
 */
export function ReportOutput({
  template,
  date,
  prevDate,
  prevDayOff,
  earlierDate,
  earlierIssues,
  displayName,
  sprintName,
  sprintId,
  previousIssues,
  todayCandidates: initialCandidates,
  templates,
  templateId,
  showKey,
}: {
  template: string
  /** The day the report is written for. */
  date: string
  /** The last working day before it — what "Previous day" covers. */
  prevDate: string
  /** How prevDate is marked as leave in the app, if it is. */
  prevDayOff: DayOffKind | null
  /**
   * The day worked before prevDate, when prevDate was a whole day off with
   * nothing logged. Its work replaces the "Off" line once Off is unticked.
   */
  earlierDate: string | null
  earlierIssues: ReportIssue[]
  displayName?: string
  sprintName?: string
  sprintId: number | null
  previousIssues: ReportIssue[]
  todayCandidates: TodayCandidate[]
  templates: Array<{ id: number; name: string; isDefault: boolean }>
  templateId: number
  showKey: boolean
}) {
  const params = useSearchParams()
  const { navigate, pending } = useNav()
  const [copied, setCopied] = useState(false)

  const storageKey = `report-picks:${date}`
  const [picks, setPicks] = useState<Picks>(() => ({
    skip: [],
    // Nothing ticked: the user picks what goes under "Today" themselves.
    today: [],
    // Nothing logged on a working day reads as a day off — the usual reason.
    off: true,
  }))

  // Shown at once from the render, then re-read live: the render may be an
  // hour old out of the client cache, missing a task assigned since.
  const [todayCandidates, setTodayCandidates] = useState(initialCandidates)
  const [syncing, setSyncing] = useState(true)
  useEffect(() => {
    let live = true
    setTodayCandidates(initialCandidates)
    setSyncing(true)
    refreshTodayCandidatesAction(sprintId).then((fresh) => {
      if (!live) return
      if (fresh) setTodayCandidates(fresh)
      setSyncing(false)
    })
    return () => {
      live = false
    }
  }, [sprintId, initialCandidates])

  // Restored after mount: the server cannot read this browser's storage.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(storageKey)
      if (saved) setPicks(JSON.parse(saved) as Picks)
    } catch {
      // Storage blocked or unreadable — the defaults stand.
    }
  }, [storageKey])

  // The box follows the ticks until the first keystroke; from then on the
  // user's text is kept, per report day, so a reload does not lose it.
  const editKey = `report-text:${date}`
  const [edit, setEdit] = useState<Edit | null>(null)
  useEffect(() => {
    try {
      const saved = localStorage.getItem(editKey)
      setEdit(saved ? (JSON.parse(saved) as Edit) : null)
    } catch {
      setEdit(null)
    }
  }, [editKey])

  function saveEdit(next: Edit | null) {
    setEdit(next)
    try {
      if (next) localStorage.setItem(editKey, JSON.stringify(next))
      else localStorage.removeItem(editKey)
    } catch {
      // Not remembered across reloads, but the edit still stands on screen.
    }
  }

  function update(next: Picks) {
    setPicks(next)
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
    } catch {
      // Not remembered across reloads, but the report still works.
    }
  }

  const skip = new Set(picks.skip)
  const today = new Set(picks.today)
  const prevParents = new Set(picks.prevParents ?? [])
  const todayParents = new Set(picks.todayParents ?? [])

  const noPrevLogs = previousIssues.length === 0
  // Off unticked on a day off with nothing logged: "Previous day" reports the
  // last day actually worked instead. The skip/parent picks are keyed by issue,
  // and the day off has none of its own, so they carry over unchanged.
  const useEarlier = noPrevLogs && !picks.off && earlierDate !== null && earlierIssues.length > 0
  const reportedIssues = useEarlier ? earlierIssues : previousIssues
  const reportedDate = useEarlier ? earlierDate : prevDate

  const prevGroups = groupByParent(reportedIssues)
  const todayGroups = groupByParent(todayCandidates.map((t) => ({ ...t, seconds: 0 })))

  const selectedPrev = pickedLines(prevGroups, (k) => !skip.has(k), (k) => prevParents.has(k))
  const selectedToday = pickedLines(todayGroups, (k) => today.has(k), (k) => todayParents.has(k))

  const body = renderReport(template, {
    date: reportedDate,
    reportDate: date,
    issues: selectedPrev,
    totalSeconds: selectedPrev.reduce((n, i) => n + i.seconds, 0),
    previousOff: noPrevLogs && picks.off,
    displayName,
    sprintName,
    showKey,
    todayIssues: selectedToday,
  })

  const shown = edit?.text ?? body
  // Ticks, template or the key toggle moved on since editing began: the edited
  // text no longer says what the picks say, and silently keeping it would be
  // copying a report that misses the task just ticked.
  const stale = edit !== null && edit.baseline !== body

  // Grown to fit after every change, so the whole report reads at once the way
  // the read-only block did. A line count is not enough: long task titles wrap.
  const box = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight + 2}px`
  }, [shown])

  function rebuild() {
    if (edit && edit.text !== edit.baseline && !confirm('Dựng lại sẽ thay bản đang sửa bằng bản tự động. Tiếp tục?')) return
    saveEdit(null)
  }

  function pickTemplate(id: string) {
    const q = new URLSearchParams(params.toString())
    q.set('template', id)
    navigate(`/report?${q}`)
  }

  function toggleKey(next: boolean) {
    const q = new URLSearchParams(params.toString())
    if (next) q.set('key', '1')
    else q.delete('key')
    navigate(`/report?${q}`)
  }

  function togglePrev(key: string) {
    const next = new Set(skip)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    update({ ...picks, skip: [...next] })
  }

  function togglePrevParent(key: string) {
    const next = new Set(prevParents)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    update({ ...picks, prevParents: [...next] })
  }

  function toggleTodayParent(key: string) {
    const next = new Set(todayParents)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    update({ ...picks, todayParents: [...next] })
  }

  function toggleToday(key: string) {
    const next = new Set(today)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    // Kept in the candidates' own order, so the report lists them the same way.
    update({ ...picks, today: todayCandidates.filter((t) => next.has(t.key)).map((t) => t.key) })
  }

  const prevTree = (
    <PickTree
      groups={prevGroups}
      itemOn={(k) => !skip.has(k)}
      parentOn={(k) => prevParents.has(k)}
      onItem={togglePrev}
      onParent={togglePrevParent}
      parentTail={(g) => (
        <span className="mt-px shrink-0 font-mono text-caption text-ink-3">{formatDuration(g.seconds)}</span>
      )}
      itemTail={(i) => (
        <span className="mt-px shrink-0 font-mono text-caption text-ink-3">{formatDuration(i.seconds)}</span>
      )}
    />
  )

  async function copy() {
    try {
      await navigator.clipboard.writeText(shown)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // Clipboard needs a secure context; selecting the text is the fallback.
      const box = document.getElementById('report-body') as HTMLTextAreaElement | null
      box?.select()
    }
  }

  return (
    <section className="card p-5">
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="eyebrow text-ink-2">Nội dung report</div>
        <div className="flex flex-wrap items-center gap-1.5">
          <NavSpinner />
          <label className="flex items-center gap-1.5 text-body text-ink-2 select-none">
            <input
              type="checkbox"
              checked={showKey}
              disabled={pending}
              onChange={(e) => toggleKey(e.target.checked)}
              className="accent-accent disabled:opacity-60"
            />
            Mã task
          </label>
          <select
            value={templateId || ''}
            disabled={pending}
            onChange={(e) => pickTemplate(e.target.value)}
            className="h-9 rounded-lg border border-line bg-surface px-3 shadow-card hover:border-line-strong text-body disabled:opacity-60"
          >
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.isDefault ? ' (mặc định)' : ''}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={copy}
            className="rounded-lg bg-accent shadow-card px-3 py-1.5 text-body font-semibold text-on-accent hover:bg-accent-2"
          >
            {copied ? 'Đã copy ✓' : 'Copy'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-4">
          <PickGroup
            title="Previous day"
            sub={formatDateVi(prevDate)}
            count={noPrevLogs && !useEarlier ? undefined : `${selectedPrev.length} dòng`}
            onAll={
              noPrevLogs && !useEarlier
                ? undefined
                : (on) =>
                    update({
                      ...picks,
                      skip: on ? [] : reportedIssues.map((i) => i.key),
                      prevParents: [],
                    })
            }
            allOn={skip.size === 0 && prevParents.size === 0}
          >
            {noPrevLogs ? (
              <>
                <PickRow checked={picks.off} onToggle={() => update({ ...picks, off: !picks.off })}>
                  <span className="font-medium">Off</span>
                </PickRow>
                <p className="px-2 pt-1 text-small leading-relaxed text-ink-3">
                  {prevDayOff
                    ? `Ngày này đã đánh dấu ${DAY_OFF_LABEL[prevDayOff].toLowerCase()}.`
                    : 'Không có worklog nào ngày này.'}{' '}
                  {earlierDate && earlierIssues.length > 0
                    ? `Bỏ chọn Off để ghi công việc ngày làm việc trước đó (${formatDateVi(earlierDate)}).`
                    : 'Bỏ chọn nếu không muốn ghi Off.'}
                </p>
                {useEarlier && (
                  <div className="mt-2 border-t border-line pt-1.5">
                    <div className="px-2 pb-1 text-small text-ink-3">
                      Công việc ngày {formatDateVi(earlierDate)}
                    </div>
                    {prevTree}
                  </div>
                )}
              </>
            ) : (
              prevTree
            )}
          </PickGroup>

          <PickGroup
            title="Today"
            sub={syncing ? 'giao cho bạn · chưa Done · đang cập nhật…' : 'giao cho bạn · chưa Done'}
            count={todayCandidates.length ? `${selectedToday.length} dòng` : undefined}
            onAll={
              todayCandidates.length
                ? (on) =>
                    update({
                      ...picks,
                      today: on ? todayCandidates.map((t) => t.key) : [],
                      todayParents: [],
                    })
                : undefined
            }
            allOn={today.size === todayCandidates.length && todayParents.size === 0}
          >
            {todayCandidates.length ? (
              <div className="-mr-1 max-h-[360px] overflow-y-auto pr-1">
                <PickTree
                  groups={todayGroups}
                  itemOn={(k) => today.has(k)}
                  parentOn={(k) => todayParents.has(k)}
                  onItem={toggleToday}
                  onParent={toggleTodayParent}
                  parentTail={(g) => (
                    <span className="mt-px shrink-0 text-caption text-ink-3">{g.items.length} task con</span>
                  )}
                  itemTail={(t) => (
                    <span
                      title={t.statusName}
                      className={
                        'mt-px max-w-[110px] shrink-0 truncate rounded-[5px] px-[6px] py-[2px] status-text ' +
                        statusStyle(t.statusName)
                      }
                    >
                      {t.statusName}
                    </span>
                  )}
                />
              </div>
            ) : (
              <p className="px-2 text-small text-ink-3">Không có task nào đang mở trong sprint này.</p>
            )}
          </PickGroup>
        </div>

        <div className="flex flex-col gap-2 xl:sticky xl:top-5">
          <div className="flex items-center gap-2">
            <span
              className={'badge ' + (edit ? 'bg-warn-soft text-warn' : 'bg-good-soft text-good')}
              title={
                edit
                  ? 'Đã sửa — tick thêm task sẽ không tự đổi nội dung này'
                  : 'Nội dung tự cập nhật khi bạn tick task; gõ vào để sửa'
              }
            >
              {edit ? 'đã sửa tay' : 'tự cập nhật'}
            </span>
            {edit && (
              <button
                type="button"
                onClick={rebuild}
                className="text-small font-medium text-accent-ink hover:underline"
              >
                Dựng lại
              </button>
            )}
          </div>

          <textarea
            id="report-body"
            ref={box}
            value={shown}
            onChange={(e) => saveEdit({ text: e.target.value, baseline: edit?.baseline ?? body })}
            rows={8}
            spellCheck={false}
            aria-label="Nội dung report"
            className="w-full resize-none overflow-hidden rounded-xl border border-line bg-ground px-4 py-3.5 font-mono text-small leading-[1.75] focus:border-accent focus:outline-none"
          />

          {stale && (
            <div className="rounded-md bg-warn-soft px-3 py-1.5 text-small text-warn">
              Lựa chọn đã đổi so với bản đang sửa —{' '}
              <button type="button" onClick={rebuild} className="font-semibold underline underline-offset-2">
                dựng lại
              </button>{' '}
              để cập nhật, hoặc tự sửa tiếp.
            </div>
          )}
        </div>
      </div>
    </section>
  )
}

function PickGroup({
  title,
  sub,
  count,
  onAll,
  allOn,
  children,
}: {
  title: string
  sub: string
  count?: string
  onAll?: (on: boolean) => void
  allOn: boolean
  children: React.ReactNode
}) {
  return (
    <div className="rounded-xl border border-line p-1.5">
      <div className="flex items-baseline gap-2 px-2 pb-1.5 pt-1">
        <b className="text-body font-semibold">{title}</b>
        <span className="min-w-0 flex-1 truncate text-small text-ink-3">{sub}</span>
        {count && <span className="font-mono text-caption text-ink-3">{count}</span>}
        {onAll && (
          <button
            type="button"
            onClick={() => onAll(!allOn)}
            className="text-small font-medium text-accent-ink hover:underline"
          >
            {allOn ? 'Bỏ hết' : 'Chọn hết'}
          </button>
        )}
      </div>
      {children}
    </div>
  )
}

function PickRow({
  checked,
  onToggle,
  disabled = false,
  title,
  children,
}: {
  checked: boolean
  onToggle: () => void
  disabled?: boolean
  title?: string
  children: React.ReactNode
}) {
  return (
    <label
      title={title}
      className={
        'flex items-start gap-2.5 rounded-lg px-2 py-1.5 text-body transition-colors ' +
        (disabled ? 'cursor-default opacity-50 ' : 'cursor-pointer hover:bg-surface-2 ') +
        (checked && !disabled ? '' : 'text-ink-3')
      }
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={onToggle}
        className="mt-[3px] shrink-0 accent-accent"
      />
      {children}
    </label>
  )
}

/**
 * Picks laid out as parent task → subtasks.
 *
 * Ticking a parent writes one line for the whole task, so its children are
 * greyed out while it is on — they are covered by that line, and listing them
 * as well would say the same work twice. Their own ticks are kept, so unticking
 * the parent brings back exactly what was there before.
 */
function PickTree<T extends TreeItem>({
  groups,
  itemOn,
  parentOn,
  onItem,
  onParent,
  parentTail,
  itemTail,
}: {
  groups: TreeGroup<T>[]
  itemOn: (key: string) => boolean
  parentOn: (key: string) => boolean
  onItem: (key: string) => void
  onParent: (key: string) => void
  parentTail: (group: TreeGroup<T>) => React.ReactNode
  itemTail: (item: T) => React.ReactNode
}) {
  return (
    <div className="flex flex-col">
      {groups.map((g) => {
        if (!g.parent) {
          const i = g.items[0]
          return (
            <PickRow key={i.key} checked={itemOn(i.key)} onToggle={() => onItem(i.key)}>
              <IssueLine issueKey={i.key} summary={i.summary} />
              {itemTail(i)}
            </PickRow>
          )
        }
        const parent = g.parent
        const covered = parentOn(parent.key)
        return (
          <div key={`p:${parent.key}`} className="mt-0.5 first:mt-0">
            <PickRow
              checked={covered}
              onToggle={() => onParent(parent.key)}
              title={
                covered
                  ? 'Đang ghi một dòng cho cả task cha — bỏ chọn để chọn từng task con'
                  : 'Chọn để ghi task cha thay cho các task con'
              }
            >
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 break-words leading-[19px]" title={parent.summary}>
                  <span className="mr-1.5 rounded-[5px] bg-blue-soft px-1 py-px chip-text text-blue">Task cha</span>
                  <span className="mr-1.5 font-mono text-caption text-ink-3">{parent.key}</span>
                  <span className="font-medium">{parent.summary}</span>
                </span>
              </span>
              {parentTail(g)}
            </PickRow>
            <div className="ml-[15px] border-l border-line-strong pl-1.5">
              {g.items.map((i) => (
                <PickRow
                  key={i.key}
                  checked={itemOn(i.key)}
                  disabled={covered}
                  onToggle={() => onItem(i.key)}
                  title={covered ? `Đã gộp vào dòng task cha ${parent.key}` : undefined}
                >
                  <IssueLine issueKey={i.key} summary={i.summary} />
                  {itemTail(i)}
                </PickRow>
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function IssueLine({ issueKey, summary }: { issueKey: string; summary: string }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="line-clamp-2 break-words leading-[19px]" title={summary}>
        <span className="mr-1.5 font-mono text-caption text-ink-3">{issueKey}</span>
        {summary}
      </span>
    </span>
  )
}
