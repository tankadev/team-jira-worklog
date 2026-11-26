import { type BoardParent, statusTone } from '@/lib/jira/types'

/**
 * Your subtasks on the board that you have logged no time on. Every row on the
 * board is assigned to you, and "logged" means logged by you.
 *
 * The question this answers is the one asked just before a sprint closes: is
 * there work I did and never wrote down? A Done subtask with 0h is the strong
 * signal — finished work is never free — so those lead, in red. Open ones with
 * 0h follow in a quieter tone: most are simply not started yet, but a sprint's
 * last days are when "started but never logged" hides among them.
 *
 * Each row jumps to its parent's card, where the `+ Log` button is.
 */
export function UnloggedPanel({ parents }: { parents: BoardParent[] }) {
  const rows = parents.flatMap((p) =>
    p.subtasks
      .filter((s) => s.myLoggedSeconds === 0)
      .map((s) => ({
        issueKey: s.key,
        summary: s.summary,
        statusName: s.statusName,
        done: statusTone(s.statusName) === 'done',
        anchor: p.key === '__orphan__' ? null : `#task-${p.key}`,
      })),
  )
  const total = parents.reduce((n, p) => n + p.subtasks.length, 0)
  if (!total) return null

  const done = rows.filter((r) => r.done)
  const open = rows.filter((r) => !r.done)

  return (
    <section className="card p-4">
      <div className="mb-1 eyebrow text-ink-2">Task con của bạn chưa log</div>

      <div className="mb-2 flex items-baseline gap-1.5">
        <span className="text-[32px] font-semibold leading-none tracking-[-0.03em] tabular">
          {rows.length}
        </span>
        <span className="text-body text-ink-3">/ {total} task con</span>
        {rows.length === 0 ? (
          <span className="ml-auto rounded-full bg-good-soft px-2 py-[2.5px] text-small font-medium text-good">
            đã log hết ✓
          </span>
        ) : done.length > 0 ? (
          <span className="ml-auto rounded-full bg-crit-soft px-2 py-[2.5px] text-small font-medium text-crit">
            {done.length} Done chưa log
          </span>
        ) : null}
      </div>

      {rows.length > 0 && (
        <div className="flex max-h-[320px] flex-col gap-px overflow-auto">
          {[...done, ...open].map((r) => (
            <Row key={r.issueKey} {...r} />
          ))}
        </div>
      )}
      {open.length > 0 && (
        <p className="mt-2 text-caption leading-relaxed text-ink-3">
          Task chưa Done mà 0h có thể chỉ là chưa bắt đầu — nếu đã làm thì nhớ log trước khi hết sprint.
        </p>
      )}
    </section>
  )
}

function Row({
  issueKey,
  summary,
  statusName,
  done,
  anchor,
}: {
  issueKey: string
  summary: string
  statusName: string
  done: boolean
  anchor: string | null
}) {
  const body = (
    <>
      <i
        aria-hidden
        className={'inline-block size-[6px] shrink-0 rounded-full ' + (done ? 'bg-crit' : 'bg-line-strong')}
      />
      <span className={'shrink-0 font-mono text-caption font-semibold ' + (done ? 'text-crit' : 'text-ink-2')}>
        {issueKey}
      </span>
      <span className="min-w-0 flex-1 truncate text-caption text-ink-3">{summary}</span>
      <span className="shrink-0 text-micro text-ink-3">{statusName}</span>
    </>
  )
  const cls = 'flex items-center gap-1.5 rounded-md px-1.5 py-1'
  return anchor ? (
    <a href={anchor} title={`${issueKey} — ${summary}\nBấm để tới task cha`} className={cls + ' hover:bg-surface-2'}>
      {body}
    </a>
  ) : (
    <div title={`${issueKey} — ${summary}`} className={cls}>
      {body}
    </div>
  )
}
