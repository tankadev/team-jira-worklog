'use client'

import { useState } from 'react'

import { Icon } from '../icons'
import { IssueDetail } from './issue-detail'
import { useNav } from './navigation'

/**
 * The pen at the end of a parent's header: opens the same detail dialog a
 * subtask key opens, so the parent's title and description can be fixed
 * without leaving the board.
 *
 * The board is refreshed on close only when something was saved — the header
 * shows the parent's summary, and a stale one after a rename looks like the
 * save was lost.
 */
export function ParentEditButton({
  issueKey,
  readOnly = false,
  readOnlyReason,
}: {
  issueKey: string
  /** Someone else's parent: the dialog opens to read, not to edit. */
  readOnly?: boolean
  readOnlyReason?: string
}) {
  const [open, setOpen] = useState(false)
  const [changed, setChanged] = useState(false)
  const { refresh } = useNav()

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setChanged(false)
          setOpen(true)
        }}
        title={readOnly ? (readOnlyReason ?? `Xem chi tiết ${issueKey}`) : `Sửa task cha ${issueKey}`}
        aria-label={readOnly ? `Xem chi tiết ${issueKey}` : `Sửa task cha ${issueKey}`}
        className="grid size-7 shrink-0 place-items-center rounded-md border border-line-strong bg-surface text-ink-2 shadow-card hover:border-accent hover:text-accent-ink"
      >
        <Icon name="square-pen" className="size-3.5" />
      </button>
      {open && (
        <IssueDetail
          issueKey={issueKey}
          readOnly={readOnly}
          onChanged={() => setChanged(true)}
          onClose={() => {
            setOpen(false)
            if (changed) refresh()
          }}
        />
      )}
    </>
  )
}
