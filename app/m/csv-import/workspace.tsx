'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { DateInput } from '@/app/date-input'
import {
  CSV_TEMPLATE_ROWS,
  EPIC_KEY,
  type ImportDetail,
  type ImportParent,
  type ImportRow,
  type ImportSummary,
  hasPending,
  parentPoints,
  toCsv,
} from '@/lib/modules/csv-import/model'

import {
  createRowAction,
  deleteImportAction,
  epicOptionsAction,
  importCsvAction,
  lookupEpicAction,
  syncParentPointsAction,
  updateImportSettingsAction,
  updateRowAction,
} from './actions'

const CTITLE = 'eyebrow text-ink-2'
const BTN =
  'rounded-lg border border-line-strong bg-surface px-3 py-1.5 font-medium text-body hover:bg-surface-2 disabled:opacity-50'
const BTN_SM =
  'rounded-md border border-line-strong bg-surface px-2 py-0.5 text-caption font-medium hover:bg-surface-2 disabled:opacity-50'
const BTN_PRI =
  'rounded-lg bg-accent shadow-card px-3 py-1.5 text-body font-semibold text-on-accent hover:bg-accent-2 disabled:opacity-50'
const INPUT = 'w-full rounded-lg border border-line bg-ground px-3 py-2 text-body'
const CHECK = 'size-4 shrink-0 accent-[var(--accent)]'

type Note = { ok: boolean; message: string } | null

export function Workspace({
  imports,
  current,
  jiraReady,
  teamPrefix,
  teamLabel,
  pointBudgets,
}: {
  imports: ImportSummary[]
  current: ImportDetail | null
  jiraReady: boolean
  teamPrefix: string | null
  teamLabel: string | null
  pointBudgets: string[]
}) {
  const router = useRouter()
  const [parents, setParents] = useState<ImportParent[]>(current?.parents ?? [])
  const [settings, setSettings] = useState({
    epicKey: current?.epicKey ?? '',
    startDate: current?.startDate ?? '',
    dueDate: current?.dueDate ?? '',
    assignToMe: current?.assignToMe ?? false,
  })
  const [note, setNote] = useState<Note>(null)
  const [uploading, setUploading] = useState(false)
  /** Row ids with a create in flight. One block runs at a time; Jira writes are serial anyway. */
  const [busy, setBusy] = useState<Set<number>>(new Set())
  const [running, setRunning] = useState(false)
  const [editing, setEditing] = useState<ImportRow | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [epics, setEpics] = useState<Array<{ key: string; summary: string }>>([])
  const [epicInfo, setEpicInfo] = useState<{ state: 'idle' | 'checking' | 'ok' | 'error'; text: string }>({
    state: 'idle',
    text: '',
  })

  useEffect(() => {
    if (!current || !jiraReady) return
    epicOptionsAction().then((res) => {
      if (res.ok) setEpics(res.epics)
    })
    void checkEpic(current.epicKey)
    // Once per import; later changes go through commitEpic.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** Confirms the key names an epic on Jira and shows its name, so the target is never a guess. */
  async function checkEpic(key: string) {
    if (!key) return setEpicInfo({ state: 'error', text: 'Chưa chọn epic — task cha bắt buộc nằm trong một epic' })
    if (!EPIC_KEY.test(key)) return setEpicInfo({ state: 'error', text: 'Mã epic không hợp lệ (ví dụ VT-6)' })
    if (!jiraReady) return setEpicInfo({ state: 'idle', text: '' })
    setEpicInfo({ state: 'checking', text: 'Đang kiểm tra epic…' })
    const res = await lookupEpicAction(key)
    setEpicInfo(res.ok && res.epic ? { state: 'ok', text: res.epic.summary } : { state: 'error', text: res.message })
  }

  async function commitEpic(raw: string) {
    const key = raw.trim().toUpperCase()
    setSettings((s) => ({ ...s, epicKey: key }))
    if (current && key !== current.epicKey) await saveSettings({ epicKey: key })
    await checkEpic(key)
  }

  // The create loop reads rows after each await, so it needs the latest state, not the closure's.
  const parentsRef = useRef(parents)
  useEffect(() => {
    parentsRef.current = parents
  }, [parents])

  const putRow = (row: ImportRow) =>
    setParents((list) =>
      list.map((p) =>
        p.id === row.id
          ? { ...p, ...row }
          : p.id === row.parentId
            ? { ...p, subtasks: p.subtasks.map((s) => (s.id === row.id ? row : s)) }
            : p,
      ),
    )

  const mark = (id: number, on: boolean) =>
    setBusy((set) => {
      const next = new Set(set)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })

  async function onFile(file: File | undefined) {
    if (!file) return
    setUploading(true)
    setNote(null)
    try {
      const res = await importCsvAction(file.name, await file.text())
      setNote(res)
      if (res.ok && res.id) router.push(`/m/csv-import?id=${res.id}`)
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  function downloadTemplate() {
    const url = URL.createObjectURL(new Blob([toCsv(CSV_TEMPLATE_ROWS)], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'jira-breakdown-template.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  async function saveSettings(patch: Partial<typeof settings>) {
    setSettings((s) => ({ ...s, ...patch }))
    if (!current) return
    const res = await updateImportSettingsAction(current.id, patch)
    if (!res.ok) setNote(res)
  }

  async function toggle(row: ImportRow, checked: boolean) {
    putRow({ ...row, checked })
    const res = await updateRowAction(row.id, { checked })
    if (res.row) putRow(res.row)
    if (!res.ok) setNote(res)
  }

  async function toggleAllSubtasks(parent: ImportParent, checked: boolean) {
    for (const s of parent.subtasks) if (!s.jiraKey && s.checked !== checked) await toggle(s, checked)
  }

  /** Parent first, then each checked subtask under it; stops at the parent if that fails. */
  async function createBlock(parentId: number): Promise<boolean> {
    let parent = parentsRef.current.find((p) => p.id === parentId)
    if (!parent) return false

    if (!parent.jiraKey) {
      mark(parent.id, true)
      const res = await createRowAction(parent.id)
      mark(parent.id, false)
      if (res.row) putRow(res.row)
      if (!res.ok) return false
      parent = { ...parent, ...res.row }
    }

    let allOk = true
    for (const sub of parent.subtasks) {
      const live = parentsRef.current.find((p) => p.id === parentId)?.subtasks.find((s) => s.id === sub.id) ?? sub
      if (!live.checked || live.jiraKey) continue
      mark(sub.id, true)
      const res = await createRowAction(sub.id)
      mark(sub.id, false)
      if (res.row) putRow(res.row)
      if (!res.ok) allOk = false
    }

    const sync = await syncParentPointsAction(parentId)
    if (sync.row) putRow(sync.row)
    return allOk && sync.ok
  }

  function pendingCount(list: ImportParent[]) {
    return list.reduce((n, p) => n + (p.jiraKey ? 0 : 1) + p.subtasks.filter((s) => s.checked && !s.jiraKey).length, 0)
  }

  function preflight(list: ImportParent[]): boolean {
    if (!jiraReady) {
      setNote({ ok: false, message: 'Chưa cấu hình Jira trong Settings' })
      return false
    }
    if (epicInfo.state !== 'ok') {
      setNote({ ok: false, message: 'Chọn một epic có trên Jira trước khi tạo — task cha bắt buộc nằm trong epic' })
      return false
    }
    if (settings.startDate && settings.dueDate && settings.dueDate < settings.startDate) {
      setNote({ ok: false, message: 'Due date không được sớm hơn start date' })
      return false
    }
    const n = pendingCount(list)
    return window.confirm(`Tạo ${n} issue trên Jira trong epic ${settings.epicKey} (${epicInfo.text})? Cả team sẽ thấy các ticket này.`)
  }

  async function run(list: ImportParent[]) {
    if (running || !list.length || !preflight(list)) return
    setRunning(true)
    setNote(null)
    let failed = 0
    try {
      for (const p of list) if (!(await createBlock(p.id))) failed++
    } finally {
      setRunning(false)
    }
    setNote(
      failed
        ? { ok: false, message: `${failed} task cha còn lỗi — xem tại từng dòng, bấm Tạo để thử lại` }
        : { ok: true, message: 'Đã tạo xong' },
    )
    router.refresh()
  }

  async function saveEdit(row: ImportRow, patch: { summary: string; description: string; dod: string; points: number | null }) {
    const res = await updateRowAction(row.id, patch)
    if (res.row) putRow(res.row)
    if (res.ok) setEditing(null)
    return res
  }

  async function removeImport() {
    if (!current || !window.confirm(`Xoá bản import "${current.fileName}"? Issue đã tạo trên Jira không bị ảnh hưởng.`)) return
    await deleteImportAction(current.id)
    router.push('/m/csv-import')
  }

  const selectedParents = parents.filter((p) => p.checked && hasPending(p))
  const subtaskCount = parents.reduce((n, p) => n + p.subtasks.length, 0)
  const checkedSubtasks = parents.reduce((n, p) => n + p.subtasks.filter((s) => s.checked).length, 0)
  const totalPoints = parents.reduce((n, p) => n + (parentPoints(p) ?? 0), 0)
  const createdCount = parents.reduce(
    (n, p) => n + (p.jiraKey && p.keySource !== 'csv' ? 1 : 0) + p.subtasks.filter((s) => s.jiraKey && s.keySource !== 'csv').length,
    0,
  )

  return (
    <>
      <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className={CTITLE}>Module · tạo hàng loạt task từ CSV</div>
          <h1 className="text-title font-semibold tracking-tight">Import CSV</h1>
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          {imports.length > 0 && (
            <select
              value={current?.id ?? ''}
              onChange={(e) => router.push(`/m/csv-import?id=${e.target.value}`)}
              className="min-w-0 max-w-full rounded-lg border border-line bg-ground px-2 py-1.5 text-body"
              aria-label="Bản import"
            >
              {imports.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.fileName} · {new Date(i.createdAt * 1000).toLocaleDateString('vi-VN')} · {i.parents} task cha
                  {i.created ? ` · đã tạo ${i.created}` : ''}
                </option>
              ))}
            </select>
          )}
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => onFile(e.target.files?.[0])}
          />
          <button type="button" className={BTN} onClick={downloadTemplate}>
            Tải file mẫu
          </button>
          <button type="button" className={BTN_PRI} disabled={uploading} onClick={() => fileRef.current?.click()}>
            {uploading ? 'Đang đọc…' : 'Chọn file CSV'}
          </button>
        </div>
      </header>

      {note && (
        <div
          className={
            'mb-3 rounded-lg px-3 py-2 text-body ' + (note.ok ? 'bg-good-soft text-good' : 'bg-crit-soft text-crit')
          }
        >
          {note.message}
        </div>
      )}

      {!current ? (
        <FormatGuide open />
      ) : (
        <>
          <section className="card mb-4 p-4">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,170px)_minmax(0,170px)_auto] sm:items-end">
              <label className="block">
                <span className="mb-1 block text-caption text-ink-3">Epic (Parent) · bắt buộc</span>
                <input
                  list="csv-import-epics"
                  value={settings.epicKey}
                  onChange={(e) => {
                    const key = e.target.value.toUpperCase()
                    setSettings((s) => ({ ...s, epicKey: key }))
                    // Picking from the list fires change, not blur, so commit right away.
                    if (epics.some((ep) => ep.key === key)) void commitEpic(key)
                  }}
                  onBlur={(e) => commitEpic(e.target.value)}
                  placeholder={epics.length ? 'Chọn hoặc gõ mã epic' : 'VT-6'}
                  className={
                    INPUT + ' font-mono ' + (epicInfo.state === 'error' ? 'border-crit' : epicInfo.state === 'ok' ? 'border-good' : '')
                  }
                />
                <datalist id="csv-import-epics">
                  {epics.map((ep) => (
                    <option key={ep.key} value={ep.key}>
                      {ep.summary}
                    </option>
                  ))}
                </datalist>
              </label>
              <label className="block">
                <span className="mb-1 block text-caption text-ink-3">Start date</span>
                <DateInput
                  value={settings.startDate}
                  onChange={(v) => saveSettings({ startDate: v })}
                  className={INPUT}
                  aria-label="Start date"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-caption text-ink-3">Due date</span>
                <DateInput
                  value={settings.dueDate}
                  min={settings.startDate || undefined}
                  onChange={(v) => saveSettings({ dueDate: v })}
                  className={INPUT}
                  aria-label="Due date"
                />
              </label>
              <label className="flex items-center gap-2 pb-2 text-body">
                <input
                  type="checkbox"
                  className={CHECK}
                  checked={settings.assignToMe}
                  onChange={(e) => saveSettings({ assignToMe: e.target.checked })}
                />
                Assign cho tôi
              </label>
            </div>
            {epicInfo.text && (
              <p
                className={
                  'mt-2 text-caption ' +
                  (epicInfo.state === 'ok' ? 'text-good' : epicInfo.state === 'error' ? 'text-crit' : 'text-ink-3')
                }
              >
                {epicInfo.state === 'ok' ? `Epic: ${settings.epicKey} · ${epicInfo.text}` : epicInfo.text}
              </p>
            )}
            <p className="mt-3 text-caption text-ink-3">
              Task cha là <b>Task</b> dưới epic, subtask là <b>Sub-task</b> của task cha vừa tạo. Label{' '}
              <code className="font-mono text-ink-2">{teamLabel ?? '—'}</code> và prefix{' '}
              <code className="font-mono text-ink-2">{teamPrefix ?? '—'}</code> theo Settings (tên đã có prefix thì giữ
              nguyên). Ngày để trống thì không ghi. Point: 1 = {pointBudgets[0]}, 2 = {pointBudgets[1]}, 3 ={' '}
              {pointBudgets[2]}; task cha = tổng các subtask đang check.
            </p>
          </section>

          <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-body text-ink-2">
            <span>
              <b className="text-ink">{parents.length}</b> task cha · <b className="text-ink">{checkedSubtasks}</b>/
              {subtaskCount} subtask đang check · <b className="text-ink">{totalPoints}</b> point
              {createdCount ? (
                <>
                  {' '}
                  · đã tạo <b className="text-good">{createdCount}</b>
                </>
              ) : null}
              {current.skipped ? <span className="text-ink-3"> · bỏ qua {current.skipped} dòng &quot;Task hiện có&quot;</span> : null}
            </span>
            <span className="ml-auto flex flex-wrap gap-2">
              <button
                type="button"
                className={BTN}
                disabled={running}
                onClick={async () => {
                  const on = !parents.every((p) => p.checked)
                  for (const p of parents) if (p.checked !== on) await toggle(p, on)
                }}
              >
                {parents.every((p) => p.checked) ? 'Bỏ chọn tất cả' : 'Chọn tất cả task cha'}
              </button>
              <button
                type="button"
                className={BTN_PRI}
                disabled={running || !selectedParents.length}
                onClick={() => run(selectedParents)}
              >
                {running ? 'Đang tạo…' : `Tạo ${selectedParents.length} task cha đang chọn`}
              </button>
              <button type="button" className={BTN} disabled={running} onClick={removeImport}>
                Xoá bản import
              </button>
            </span>
          </div>

          <FormatGuide />

          {current.warnings.length > 0 && (
            <ul className="mb-3 rounded-lg bg-warn-soft px-3 py-2 text-caption text-warn">
              {current.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}

          <div className="flex flex-col gap-3">
            {parents.map((p, i) => (
              <ParentBlock
                key={p.id}
                index={i + 1}
                parent={p}
                busy={busy}
                running={running}
                onToggle={toggle}
                onToggleAll={toggleAllSubtasks}
                onEdit={setEditing}
                onCreate={() => run([p])}
              />
            ))}
          </div>
        </>
      )}

      {editing && (
        <EditDialog
          row={editing}
          parent={editing.parentId == null ? (parents.find((p) => p.id === editing.id) ?? null) : null}
          pointBudgets={pointBudgets}
          onClose={() => setEditing(null)}
          onSave={(patch) => saveEdit(editing, patch)}
        />
      )}
    </>
  )
}

/** The sheet layout, shown open on an empty screen and folded once an import exists. */
function FormatGuide({ open = false }: { open?: boolean }) {
  const cols: Array<[string, string]> = [
    ['Task cha', 'Ghi "Task cha" ở dòng task cha, để trống ở dòng subtask. Bắt buộc.'],
    ['Subtask', 'Ghi "Subtask" ở dòng subtask, để trống ở dòng task cha. Subtask thuộc task cha gần nhất phía trên. Bắt buộc.'],
    ['Tên task', 'Tiêu đề trên Jira. Đã có [CTALK] thì không thêm lần nữa. Bắt buộc.'],
    ['Mã Jira', '"MỚI" (hoặc trống) để tạo mới. Ghi mã có sẵn như VT-123 ở task cha thì chỉ tạo subtask dưới task đó.'],
    ['Mô tả', 'Nội dung mô tả. Dòng bắt đầu bằng "- " thành gạch đầu dòng.'],
    ['DoD', 'Definition of Done. Không có cột này thì phần "DoD: …" ở cuối Mô tả được tách ra.'],
    ['Point', 'Subtask: 1, 2 hoặc 3. Task cha: để trống, app tự cộng các subtask đang check.'],
    ['Mã trong docs · Giờ ước tính · Phụ thuộc · Ghi chú / cần sửa', 'Chỉ để xem khi review, không đưa lên Jira.'],
  ]
  return (
    <details open={open} className="card mb-3 px-4 py-3 text-body text-ink-2">
      <summary className="cursor-pointer font-medium text-ink">Định dạng file CSV</summary>
      <div className="mt-2 space-y-2">
        <p>
          Lưu UTF-8 (Google Sheets: Tải xuống → CSV; Excel: CSV UTF-8). Dòng đầu là header, tìm cột theo tên nên đổi thứ
          tự hay bỏ cột không bắt buộc đều được. Bấm <b>Tải file mẫu</b> để có sẵn khung.
        </p>
        <dl className="grid gap-x-4 gap-y-1.5 sm:grid-cols-[minmax(0,200px)_1fr]">
          {cols.map(([name, text]) => (
            <div key={name} className="contents">
              <dt className="font-mono text-caption text-ink">{name}</dt>
              <dd className="text-caption">{text}</dd>
            </div>
          ))}
        </dl>
        <p className="text-caption text-ink-3">
          Dòng chỉ có chữ ở cột đầu (ví dụ &quot;Task hiện có trong …&quot;) bắt đầu phần ghi chú cuối file: từ đó trở xuống
          không import, cho tới dòng &quot;Task cha&quot; tiếp theo.
        </p>
      </div>
    </details>
  )
}

function ParentBlock({
  index,
  parent,
  busy,
  running,
  onToggle,
  onToggleAll,
  onEdit,
  onCreate,
}: {
  index: number
  parent: ImportParent
  busy: Set<number>
  running: boolean
  onToggle: (row: ImportRow, checked: boolean) => void
  onToggleAll: (parent: ImportParent, checked: boolean) => void
  onEdit: (row: ImportRow) => void
  onCreate: () => void
}) {
  const points = parentPoints(parent)
  const pending = parent.subtasks.filter((s) => s.checked && !s.jiraKey).length
  const done = !hasPending(parent)
  const hasError = Boolean(parent.error) || parent.subtasks.some((s) => s.checked && s.error && !s.jiraKey)
  const editable = parent.subtasks.filter((s) => !s.jiraKey)
  const allOn = editable.length > 0 && editable.every((s) => s.checked)

  const createLabel = done
    ? 'Đã tạo xong'
    : hasError
      ? 'Thử lại'
      : parent.jiraKey
        ? `Tạo ${pending} subtask còn lại`
        : `Tạo (${1 + pending})`

  return (
    <section className={'card overflow-hidden ' + (parent.checked ? '' : 'opacity-70')}>
      <div className="flex flex-wrap items-start gap-3 border-b border-line bg-surface-2/40 px-4 py-3">
        <input
          type="checkbox"
          className={CHECK + ' mt-0.5'}
          checked={parent.checked}
          onChange={(e) => onToggle(parent, e.target.checked)}
          aria-label="Chọn task cha"
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-micro text-ink-3">#{index}</span>
            <b className="text-emph font-semibold">{parent.summary || <i className="text-crit">(chưa có tên)</i>}</b>
          </div>
          {parent.description && <p className="mt-1 line-clamp-2 text-caption text-ink-2" title={parent.description}>{parent.description}</p>}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="badge bg-accent-soft text-accent-ink">{points ?? '—'} point</span>
            {parent.points != null && points !== parent.points && (
              <span className="badge bg-warn-soft text-warn" title="Point ghi trong file khác tổng subtask đang check">
                file ghi {parent.points}
              </span>
            )}
            {parent.docCode && <span className="badge bg-surface-2 text-ink-2">{parent.docCode}</span>}
            {parent.note && <span className="text-micro text-ink-3">{parent.note}</span>}
          </div>
          <RowStatus row={parent} busy={busy.has(parent.id)} />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {!parent.jiraKey && (
            <button type="button" className={BTN_SM} disabled={running} onClick={() => onEdit(parent)}>
              Edit
            </button>
          )}
          <button
            type="button"
            className={done ? BTN : BTN_PRI}
            disabled={running || done || (parent.jiraKey !== '' && pending === 0)}
            onClick={onCreate}
          >
            {createLabel}
          </button>
        </div>
      </div>

      {parent.subtasks.length > 0 && (
        <ul className="divide-y divide-line">
          {editable.length > 1 && (
            <li className="flex items-center gap-2 px-4 py-1.5 pl-11 text-caption text-ink-3">
              <button type="button" className="hover:text-ink" disabled={running} onClick={() => onToggleAll(parent, !allOn)}>
                {allOn ? 'Bỏ check tất cả subtask' : 'Check tất cả subtask'}
              </button>
              <span>· {parent.subtasks.filter((s) => s.checked).length}/{parent.subtasks.length} đang check</span>
            </li>
          )}
          {parent.subtasks.map((s) => (
            <li key={s.id} className={'flex items-start gap-3 px-4 py-2 pl-11 ' + (s.checked ? '' : 'opacity-55')}>
              <input
                type="checkbox"
                className={CHECK + ' mt-0.5'}
                checked={s.checked}
                disabled={Boolean(s.jiraKey) || busy.has(s.id)}
                onChange={(e) => onToggle(s, e.target.checked)}
                aria-label="Chọn subtask"
              />
              <div className="min-w-0 flex-1">
                <div className={'text-body ' + (s.checked ? '' : 'line-through decoration-ink-3')}>{s.summary}</div>
                {s.description && (
                  <p className="line-clamp-1 text-caption text-ink-3" title={[s.description, s.dod && `DoD: ${s.dod}`].filter(Boolean).join('\n')}>
                    {s.description}
                  </p>
                )}
                {(s.dependency || s.note) && (
                  <p className="text-micro text-ink-3">
                    {s.dependency && <>Phụ thuộc: {s.dependency}</>}
                    {s.dependency && s.note && ' · '}
                    {s.note}
                  </p>
                )}
                <RowStatus row={s} busy={busy.has(s.id)} />
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {s.hours && <span className="text-micro text-ink-3">{s.hours}</span>}
                <span className={'badge ' + (s.points ? 'bg-accent-soft text-accent-ink' : 'bg-crit-soft text-crit')}>
                  {s.points ?? '?'} pt
                </span>
                {!s.jiraKey && (
                  <button type="button" className={BTN_SM} disabled={running} onClick={() => onEdit(s)}>
                    Edit
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function RowStatus({ row, busy }: { row: ImportRow; busy: boolean }) {
  if (busy) return <div className="mt-1 text-caption text-ink-3">Đang tạo trên Jira…</div>
  if (row.jiraKey) {
    return (
      <div className="mt-1 flex flex-wrap items-center gap-2 text-caption">
        <a href={row.jiraUrl || undefined} target="_blank" rel="noreferrer" className="font-mono font-semibold text-good underline underline-offset-2">
          {row.jiraKey}
        </a>
        <span className="text-ink-3">{row.keySource === 'csv' ? 'đã có sẵn trên Jira' : 'đã tạo'}</span>
        {row.warning && <span className="text-warn">{row.warning}</span>}
      </div>
    )
  }
  if (row.error) return <div className="mt-1 text-caption text-crit">Lỗi: {row.error}</div>
  return null
}

function EditDialog({
  row,
  parent,
  pointBudgets,
  onClose,
  onSave,
}: {
  row: ImportRow
  /** Set when editing a parent: its points are the subtasks' sum unless it has none. */
  parent: ImportParent | null
  pointBudgets: string[]
  onClose: () => void
  onSave: (patch: { summary: string; description: string; dod: string; points: number | null }) => Promise<{ ok: boolean; message: string }>
}) {
  const [summary, setSummary] = useState(row.summary)
  const [description, setDescription] = useState(row.description)
  const [dod, setDod] = useState(row.dod)
  const [points, setPoints] = useState<number | null>(row.points)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const derived = parent != null && parent.subtasks.length > 0

  async function save() {
    setSaving(true)
    const res = await onSave({ summary, description, dod, points })
    setSaving(false)
    if (!res.ok) setError(res.message)
  }

  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-start justify-center overflow-auto bg-black/55 p-4 backdrop-blur-[3px] sm:p-8">
      <div role="dialog" aria-modal="true" className="w-full max-w-[640px] rounded-2xl border border-line-strong bg-surface shadow-pop">
        <header className="flex items-center gap-2 border-b border-line px-4 py-3">
          <h3 className="text-emph font-semibold">{parent ? 'Sửa task cha' : 'Sửa subtask'}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="ml-auto grid size-7 place-items-center rounded-md text-xl leading-none text-ink-3 hover:bg-surface-2 hover:text-ink"
          >
            ×
          </button>
        </header>
        <div className="flex flex-col gap-3 p-4">
          <label className="block">
            <span className="mb-1 block text-caption text-ink-3">Tên task</span>
            <input value={summary} onChange={(e) => setSummary(e.target.value)} className={INPUT} autoFocus />
          </label>
          <label className="block">
            <span className="mb-1 block text-caption text-ink-3">Mô tả</span>
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={5} className={INPUT} />
          </label>
          <label className="block">
            <span className="mb-1 block text-caption text-ink-3">Definition of Done</span>
            <textarea value={dod} onChange={(e) => setDod(e.target.value)} rows={3} className={INPUT} />
          </label>
          <div>
            <span className="mb-1 block text-caption text-ink-3">Point</span>
            {derived ? (
              <p className="text-body text-ink-2">
                {parentPoints(parent!) ?? '—'} — tổng các subtask đang check, tự tính lại khi check / bỏ check.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {[1, 2, 3].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setPoints(n)}
                    className={
                      'rounded-lg border px-3 py-1.5 text-body ' +
                      (points === n ? 'border-accent bg-accent-soft font-semibold text-accent-ink' : 'border-line-strong hover:bg-surface-2')
                    }
                  >
                    {n} <span className="text-caption text-ink-3">· {pointBudgets[n - 1]}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          {error && <p className="text-caption text-crit">{error}</p>}
        </div>
        <footer className="flex justify-end gap-2 border-t border-line px-4 py-3">
          <button type="button" className={BTN} onClick={onClose}>
            Huỷ
          </button>
          <button type="button" className={BTN_PRI} disabled={saving || !summary.trim()} onClick={save}>
            {saving ? 'Đang lưu…' : 'Lưu'}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  )
}
