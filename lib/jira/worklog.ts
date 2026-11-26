import 'server-only'

import { DEFAULT_TZ, endOfDay, hoursToSeconds, jiraStarted, startOfDay } from '../time'
import { SETTING_KEYS, getSetting, requireProjectKey } from '../settings'
import { type JiraIssue, jiraFetch, searchJql } from './client'

export interface WorklogEntry {
  id: string
  issueKey: string
  issueSummary: string
  timeSpentSeconds: number
  started: string
  /** Local date the entry belongs to, YYYY-MM-DD. */
  date: string
  comment?: string
  /** The parent task, when the issue is a subtask. Never the epic of a standard issue. */
  parentKey?: string | null
  parentSummary?: string | null
}

/** Parent task of a subtask; null for a standard issue, whose `parent` is its epic. */
function parentOf(issue: JiraIssue): { parentKey: string | null; parentSummary: string | null } {
  if (!issue.fields.issuetype?.subtask || !issue.fields.parent) {
    return { parentKey: null, parentSummary: null }
  }
  return {
    parentKey: issue.fields.parent.key,
    parentSummary: issue.fields.parent.fields?.summary ?? null,
  }
}

interface RawWorklog {
  id: string
  started?: string
  timeSpentSeconds?: number
  author?: { accountId?: string }
  comment?: unknown
}

function escapeJql(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

function localDate(iso: string, tz: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso))
}

/**
 * Worklogs this user recorded between two dates, inclusive.
 *
 * Done in two passes because Jira has no "give me my worklogs" endpoint: JQL
 * finds the issues touched in the window, then each issue's worklogs are read
 * and filtered down to this author and these dates. `worklogDate` in JQL matches
 * any author, so the per-entry author check is what makes the result correct on
 * a shared issue.
 */
export async function getWorklogs(
  fromDate: string,
  toDate: string,
  accountId: string,
  tz = DEFAULT_TZ,
  /**
   * Issue ids currently on screen. Logging to an issue that had no worklog in
   * this window yet leaves it out of the JQL result until the index catches up,
   * so the hours appear to vanish right after a successful save. Passing the
   * ids forces Jira to reconcile them first.
   */
  reconcileIds: string[] = [],
  /**
   * Issue keys to read directly, on top of whatever the JQL finds.
   *
   * `worklogDate` is an index query, so an issue whose first worklog of the day
   * was written seconds ago is missing from the result. Reading its worklogs
   * straight from `/issue/{key}/worklog` is index-free and always current —
   * which is what makes "how much have I logged today" correct immediately
   * after logging, rather than one refresh later.
   */
  alwaysInclude: string[] = [],
): Promise<WorklogEntry[]> {
  const projectKey = requireProjectKey()

  const jql =
    `project = "${escapeJql(projectKey)}"` +
    ` AND worklogAuthor = currentUser()` +
    ` AND worklogDate >= "${fromDate}" AND worklogDate <= "${toDate}"` +
    ` ORDER BY updated DESC`

  // `parent` and `issuetype` let the daily report group entries under their task.
  const issues = await searchJql<JiraIssue>(jql, ['summary', 'parent', 'issuetype'], {
    limit: 200,
    reconcileIssues: reconcileIds,
    // The placement query (it passes `alwaysInclude`) decides where the next
    // entry starts on the clock. With reads cached for half an hour, a day
    // logged elsewhere meanwhile would be missed and the entry would overlap
    // it — so that one read is always live.
    fresh: alwaysInclude.length > 0,
  })

  const extra = alwaysInclude.filter((key) => key && !issues.some((i) => i.key === key))
  if (extra.length) {
    const found = await searchJql<JiraIssue>(
      `key in (${extra.map((k) => `"${escapeJql(k)}"`).join(',')})`,
      ['summary', 'parent', 'issuetype'],
      { limit: extra.length },
    )
    issues.push(...found)
  }

  if (!issues.length) return []

  const after = startOfDay(fromDate, tz) - 1
  const before = endOfDay(toDate, tz) + 1

  const entries = await Promise.all(
    issues.map(async (issue) => {
      const res = await jiraFetch<{ worklogs?: RawWorklog[] }>(
        `/rest/api/3/issue/${encodeURIComponent(issue.key)}/worklog` +
          `?startedAfter=${after}&startedBefore=${before}&maxResults=200`,
        // `fresh` skips the read cache. Only the placement query asks for
        // it: that read decides where the next entry starts, and a copy cached
        // seconds ago is precisely the one missing the entry just written.
        { fresh: alwaysInclude.length > 0 },
      )
      return (res.worklogs ?? [])
        .filter((w) => w.author?.accountId === accountId && w.started)
        .map<WorklogEntry>((w) => ({
          id: w.id,
          issueKey: issue.key,
          issueSummary: issue.fields.summary ?? '',
          ...parentOf(issue),
          timeSpentSeconds: w.timeSpentSeconds ?? 0,
          started: w.started!,
          date: localDate(w.started!, tz),
        }))
        .filter((w) => w.date >= fromDate && w.date <= toDate)
    }),
  )

  // One issue can arrive from both passes; a worklog counted twice would push
  // every later entry an hour down the clock.
  const seen = new Set<string>()
  return entries.flat().filter((e) => !seen.has(e.id) && seen.add(e.id))
}

/**
 * All-time seconds this user logged on each of `keys`, keyed by issue key.
 * Issues the user never logged on are left out of the map.
 *
 * Jira's `timespent` counts everyone, so a subtask a teammate logged an hour on
 * would read as "logged" to the person it is assigned to. Same two passes as
 * {@link getWorklogs}: JQL narrows to the issues this user ever logged on, then
 * only those have their worklogs read and summed by author — an issue with no
 * worklog of theirs costs nothing.
 *
 * `alsoLogged` takes keys already known to carry this user's time (from the
 * window fetch). `worklogAuthor` is an index query, so a first log written a
 * moment ago can be missing from it; without these the task just logged would
 * still be listed as unlogged.
 */
export async function myLoggedSecondsByIssue(
  keys: string[],
  accountId: string,
  alsoLogged: Iterable<string> = [],
): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  const wanted = new Set(keys)
  if (!wanted.size) return out

  const logged = new Set<string>()
  for (const k of alsoLogged) if (wanted.has(k)) logged.add(k)

  const CHUNK = 50
  const all = [...wanted]
  const found = await Promise.all(
    Array.from({ length: Math.ceil(all.length / CHUNK) }, (_, i) =>
      searchJql<JiraIssue>(
        `key in (${all
          .slice(i * CHUNK, (i + 1) * CHUNK)
          .map((k) => `"${escapeJql(k)}"`)
          .join(',')}) AND worklogAuthor = currentUser()`,
        ['summary'],
        { limit: CHUNK },
      ),
    ),
  )
  for (const issue of found.flat()) logged.add(issue.key)

  await Promise.all(
    [...logged].map(async (key) => {
      const res = await jiraFetch<{ worklogs?: RawWorklog[] }>(
        `/rest/api/3/issue/${encodeURIComponent(key)}/worklog?maxResults=5000`,
      )
      const seconds = (res.worklogs ?? [])
        .filter((w) => w.author?.accountId === accountId)
        .reduce((n, w) => n + (w.timeSpentSeconds ?? 0), 0)
      if (seconds > 0) out.set(key, seconds)
    }),
  )
  return out
}

/**
 * Working minutes this user has already logged on `date`.
 *
 * This is what decides where the next worklog starts, so `issueKey` is read
 * directly rather than through the index — see `alwaysInclude`.
 */
export async function loggedMinutesOnDate(
  date: string,
  accountId: string,
  tz: string,
  issueKey: string,
): Promise<number> {
  const entries = await getWorklogs(date, date, accountId, tz, [], [issueKey])
  const seconds = entries.reduce((total, e) => total + e.timeSpentSeconds, 0)
  return Math.round(seconds / 60)
}

export function sumByDate(entries: WorklogEntry[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const e of entries) out.set(e.date, (out.get(e.date) ?? 0) + e.timeSpentSeconds)
  return out
}

export function sumByIssue(entries: WorklogEntry[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const e of entries) out.set(e.issueKey, (out.get(e.issueKey) ?? 0) + e.timeSpentSeconds)
  return out
}

export interface CreateWorklogInput {
  issueKey: string
  hours: number
  date: string
  comment?: string
  /** Local start time as minutes from midnight — 10:00 is 600. */
  startMinute?: number
  tz?: string
}

function toAdf(text: string) {
  return {
    type: 'doc',
    version: 1,
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  }
}

/**
 * Logs work against an issue.
 *
 * `notifyUsers=false` because logging several entries in a row would otherwise
 * email every watcher once per entry. `startMinute` is chosen by the caller from
 * what the day already holds, so entries lay end to end across the working day
 * instead of every one of them landing on 09:00.
 */
export async function createWorklog(input: CreateWorklogInput) {
  const tz = input.tz ?? DEFAULT_TZ
  const body: Record<string, unknown> = {
    // Send exactly one of timeSpent / timeSpentSeconds — Jira rejects both.
    timeSpentSeconds: hoursToSeconds(input.hours),
    started: jiraStarted(input.date, tz, input.startMinute ?? 9 * 60),
  }
  if (input.comment?.trim()) body.comment = toAdf(input.comment.trim())

  return jiraFetch<{ id: string; timeSpentSeconds: number }>(
    `/rest/api/3/issue/${encodeURIComponent(input.issueKey)}/worklog?notifyUsers=false&adjustEstimate=leave`,
    { method: 'POST', body },
  )
}

export async function deleteWorklog(issueKey: string, worklogId: string) {
  return jiraFetch(
    `/rest/api/3/issue/${encodeURIComponent(issueKey)}/worklog/${encodeURIComponent(worklogId)}?notifyUsers=false&adjustEstimate=leave`,
    { method: 'DELETE' },
  )
}

/** One worklog as Jira holds it — read fresh, since it decides a write. */
export async function getWorklog(issueKey: string, worklogId: string) {
  return jiraFetch<{ id: string; started: string; timeSpentSeconds: number; author?: { accountId?: string } }>(
    `/rest/api/3/issue/${encodeURIComponent(issueKey)}/worklog/${encodeURIComponent(worklogId)}`,
    { fresh: true },
  )
}

/**
 * Changes when a worklog started and/or how long it ran. Only the fields given
 * are sent, so moving a day keeps the comment and editing hours keeps the day.
 */
export async function updateWorklog(
  issueKey: string,
  worklogId: string,
  change: { started?: string; timeSpentSeconds?: number },
) {
  const body: Record<string, unknown> = {}
  if (change.started) body.started = change.started
  if (change.timeSpentSeconds) body.timeSpentSeconds = change.timeSpentSeconds
  return jiraFetch<{ id: string }>(
    `/rest/api/3/issue/${encodeURIComponent(issueKey)}/worklog/${encodeURIComponent(worklogId)}?notifyUsers=false&adjustEstimate=leave`,
    { method: 'PUT', body },
  )
}
