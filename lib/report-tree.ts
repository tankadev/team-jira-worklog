import type { ReportIssue } from './report'

/**
 * Daily report picks as a tree: parent task → its subtasks.
 *
 * Each level is ticked on its own. A ticked parent stands for its whole group —
 * one line with the parent's title (and, for "Previous day", every child's time
 * added up) — so its children are not listed as well. An unticked parent adds
 * nothing, and whichever children are ticked are listed by themselves, with no
 * parent line above them.
 */

export interface TreeItem {
  key: string
  summary: string
  seconds: number
  /** Set only for a subtask. A standard issue's Jira `parent` is its epic, not a task. */
  parentKey?: string | null
  parentSummary?: string | null
}

export interface TreeGroup<T extends TreeItem> {
  /** Null for an issue with no parent task — it sits at the top level on its own. */
  parent: { key: string; summary: string } | null
  items: T[]
  /** Time across every item in the group, ticked or not. */
  seconds: number
}

/**
 * Groups items under their parent, keeping the order in which each group first
 * appears, so a list sorted by status or key stays sorted at the group level.
 *
 * Time logged straight onto a parent task (no subtask) goes into that parent's
 * own group as a row of its own, so ticking the parent still counts it and
 * unticking it does not lose it.
 */
export function groupByParent<T extends TreeItem>(items: T[]): TreeGroup<T>[] {
  const parentKeys = new Set(items.map((i) => i.parentKey).filter(Boolean) as string[])
  const summaries = new Map<string, string>()
  for (const i of items) {
    if (i.parentKey && i.parentSummary) summaries.set(i.parentKey, i.parentSummary)
  }

  const groups: TreeGroup<T>[] = []
  const byKey = new Map<string, TreeGroup<T>>()
  for (const item of items) {
    const groupKey = item.parentKey || (parentKeys.has(item.key) ? item.key : null)
    if (!groupKey) {
      groups.push({ parent: null, items: [item], seconds: item.seconds })
      continue
    }
    let group = byKey.get(groupKey)
    if (!group) {
      group = {
        parent: {
          key: groupKey,
          summary: summaries.get(groupKey) ?? (item.key === groupKey ? item.summary : groupKey),
        },
        items: [],
        seconds: 0,
      }
      byKey.set(groupKey, group)
      groups.push(group)
    }
    group.items.push(item)
    group.seconds += item.seconds
  }
  return groups
}

/** The report lines for what is ticked, in tree order. */
export function pickedLines<T extends TreeItem>(
  groups: TreeGroup<T>[],
  itemOn: (key: string) => boolean,
  parentOn: (key: string) => boolean,
): ReportIssue[] {
  const out: ReportIssue[] = []
  for (const g of groups) {
    if (g.parent && parentOn(g.parent.key)) {
      out.push({ key: g.parent.key, summary: g.parent.summary, seconds: g.seconds })
      continue
    }
    for (const i of g.items) {
      if (itemOn(i.key)) out.push({ key: i.key, summary: i.summary, seconds: i.seconds })
    }
  }
  return out
}
