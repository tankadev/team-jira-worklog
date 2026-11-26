import {
  acceptsStoryPoints,
  isOwnedByOther,
  issueHygiene,
  loggedButTodo,
  statusTone,
} from "@/lib/jira/types";
import type { BoardParent } from "@/lib/jira/types";
import { listDaysOff } from "@/lib/days-off";
import { type DayOffKind, scheduleForDate } from "@/lib/quota";
import {
  SETTING_KEYS,
  getSetting,
  getTeamScope,
  getWorkSchedule,
} from "@/lib/settings";
import { formatDuration } from "@/lib/time";

import { CollapseBody, CollapseTrigger, Collapsible } from "./collapsible";
import { DatesEditor } from "./dates-editor";
import { HygieneBadge } from "./hygiene-badge";
import { ParentEditButton } from "./parent-edit";
import { NoPointsChip, PointsEditor, PointsRollup } from "./points-editor";
import { QuickSubtask } from "./quick-subtask";
import { SprintFixButton } from "./sprint-fix";
import { StatusPill } from "./status-pill";
import { SubtaskRow } from "./subtask-row";
import { TypeIcon } from "./type-icon";

/**
 * A parent task and its subtasks.
 *
 * The header is laid out as three lines rather than one: identity and the two
 * controls that act on the parent (status, points) sit on top where they are
 * reachable, the summary gets a full line so long Vietnamese titles do not
 * squeeze the controls, and the rollup sits underneath as supporting detail.
 */
export function ParentGroup({
  group,
  date,
  dateLabel,
  isToday,
  sprintEnd = null,
  datesSupported = true,
  dayLoggedSeconds = 0,
  dayQuotaHours = 0,
  myAccountId = null,
  currentSprint = null,
}: {
  group: BoardParent;
  date: string;
  dateLabel: string;
  isToday: boolean;
  /** End of the sprint on screen, offered as a one-click due date. */
  sprintEnd?: string | null;
  /** False on a project with neither date field — hides the chip entirely. */
  datesSupported?: boolean;
  /**
   * Everything this user has logged on the selected day, across every issue.
   * Drives the "what time will this land at" preview — the placement depends on
   * the whole day, not on this row.
   */
  dayLoggedSeconds?: number;
  /** The selected day's quota, so a row can offer "log the rest of the day". */
  dayQuotaHours?: number;
  /** Whose board this is, for deciding what may be edited on the parent. */
  myAccountId?: string | null;
  /** The sprint on screen, so a sprintless parent can be put into it. */
  currentSprint?: { id: number; name: string } | null;
}) {
  const step = Number(getSetting(SETTING_KEYS.logStepHours) ?? "0.5") || 0.5;
  const presets = (getSetting(SETTING_KEYS.logPresets) ?? "0.5,1,2,4,8")
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);

  const budgets: Record<number, string> = {
    1: getSetting(SETTING_KEYS.pointBudget1) ?? "1-2h",
    2: getSetting(SETTING_KEYS.pointBudget2) ?? "4h",
    3: getSetting(SETTING_KEYS.pointBudget3) ?? "1d-2d",
  };

  const team = getTeamScope();
  /**
   * The day being logged into, not a generic one.
   *
   * The preview on each row has to agree with what the server will write, and
   * the server now shifts a half day of leave onto its own half of the clock —
   * a preview still reading 09:00 would be the one number the user checks
   * against and the one that turns out wrong.
   */
  const daysOffToday = listDaysOff(date, date);
  const dayOff: DayOffKind | undefined = daysOffToday[date];
  const schedule = scheduleForDate(date, getWorkSchedule(), daysOffToday);
  const isOrphan = group.key === "__orphan__";

  /**
   * A parent someone else owns is shown but not touched: the subtask under it is
   * the user's work, its status, dates and estimate are not. An unassigned
   * parent stays editable — nobody's plan is being overwritten.
   */
  const ownedByOther = isOwnedByOther(group.assigneeAccountId, myAccountId);
  const hygiene = issueHygiene(group, team);
  const pointable = acceptsStoryPoints(group.issueTypeName);
  const lockReason = ownedByOther
    ? `${group.key} do ${group.assigneeName} phụ trách — chỉ xem, không sửa được từ đây`
    : undefined;
  // Full logged time across every child, not just the ones the filter leaves
  // visible, so the header total doesn't shrink when Done subtasks are hidden.
  const loggedTotal = group.childTimeSpentTotal;
  /**
   * Subtasks on screen with nothing logged yet — the ones that end a sprint as
   * "worked but never written down". Done ones are called out on their own:
   * an open subtask with 0h may simply not be started, a Done one with 0h is
   * almost always a forgotten log.
   */
  // Every row on the board is already one of yours (`assignee = currentUser()`),
  // and "logged" here means logged *by you* — a teammate's hour on your subtask
  // does not cover it.
  const unlogged = group.subtasks
    .filter((s) => s.myLoggedSeconds === 0)
    // Done first: those are the forgotten logs, the open ones may not be started.
    .sort(
      (a, b) =>
        Number(statusTone(b.statusName) === "done") -
        Number(statusTone(a.statusName) === "done"),
    );
  const myLoggedTotal = group.subtasks.reduce(
    (n, s) => n + s.myLoggedSeconds,
    0,
  );

  return (
    <Collapsible
      as="article"
      id={isOrphan ? undefined : `task-${group.key}`}
      className="card scroll-mt-4"
    >
      {/* Folded, the header is the whole card: round its foot and drop the
          rule that separated it from rows no longer shown. */}
      <header className="rounded-t-[13px] border-b border-line bg-surface-2/70 px-4 py-3 group-data-collapsed/fold:rounded-b-[13px] group-data-collapsed/fold:border-b-0">
        <div className="flex flex-wrap items-center gap-2">
          {!isOrphan && (
            <>
              {/* Tier marker, matching the Epic badge above it: the three levels
                  should be identifiable without counting indentation. */}
              <span className="rounded-[5px] bg-blue-soft px-1.5 py-0.5 chip-text text-blue">
                Task cha
              </span>
              {/* The Jira issue type is separate — a parent may be a Task, a Bug
                  or an Improve, and which one matters when reading the board. */}
              <span className="inline-flex items-center gap-1 rounded-[5px] bg-surface-2 px-1.5 py-0.5 chip-text text-ink-3">
                <TypeIcon name={group.issueTypeName} className="size-3" />
                {group.issueTypeName}
              </span>
            </>
          )}

          <span className="font-mono text-small font-semibold text-ink-2">
            {isOrphan ? "—" : group.key}
          </span>

          {!isOrphan && group.statusName && (
            <StatusPill
              issueKey={group.key}
              statusName={group.statusName}
              issueType={group.issueTypeName}
              readOnly={ownedByOther}
              readOnlyReason={lockReason}
            />
          )}

          {/* Where a QC-filed Bug goes stale: hours logged on its children while
              the Bug itself never left To Do. */}
          {!isOrphan && loggedButTodo(loggedTotal, group.statusName) && (
            <span
              title={`${group.key} đã log ${formatDuration(loggedTotal)} nhưng vẫn đang To Do — nhớ chuyển trạng thái`}
              className="badge bg-warn-soft text-warn"
            >
              ⚠ vẫn To Do
            </span>
          )}

          {!isOrphan && <HygieneBadge hygiene={hygiene} />}

          {group.outOfSprint && (
            <span
              title={`${group.key} không thuộc sprint nào — task con của bạn vẫn hiện ở đây để log giờ`}
              className="badge bg-warn-soft text-warn"
            >
              ⚠ chưa gán sprint
            </span>
          )}
          {group.outOfSprint && currentSprint && !ownedByOther && (
            <SprintFixButton
              issueKey={group.key}
              sprintId={currentSprint.id}
              sprintName={currentSprint.name}
              addsLabel={hygiene.missingLabel ? team.label : null}
            />
          )}

          {ownedByOther && group.assigneeName && (
            <span
              title={lockReason}
              className="badge bg-surface-2 text-ink-3"
            >
              🔒 {group.assigneeName}
            </span>
          )}

          <span className="ml-auto flex flex-wrap items-center gap-2">
            {myLoggedTotal > 0 ? (
              <span
                title={`Tổng giờ bạn đã log trên ${group.subtasks.length} task con của bạn trong ${group.key}`}
                className="font-mono text-caption text-ink-3"
              >
                bạn đã log {formatDuration(myLoggedTotal)}
              </span>
            ) : (
              group.subtasks.length > 0 && (
                <span
                  title={`Bạn chưa log giờ vào task con nào của ${group.key}`}
                  className="badge bg-surface-2 text-ink-3"
                >
                  chưa log giờ
                </span>
              )
            )}
            {!isOrphan && datesSupported && (
              <DatesEditor
                issueKey={group.key}
                startDate={group.startDate}
                dueDate={group.dueDate}
                sprintEnd={sprintEnd}
                // Was missing, so a finished parent went red the day after its
                // due date and stayed that way — the one alarm nobody can act on.
                isDone={statusTone(group.statusName) === "done"}
                readOnly={ownedByOther}
                readOnlyReason={lockReason}
              />
            )}
            {!isOrphan &&
              (pointable ? (
                <PointsEditor
                  issueKey={group.key}
                  value={group.storyPoints}
                  suggestion={group.childPointsTotal || null}
                  variant="parent"
                  readOnly={ownedByOther}
                  readOnlyReason={lockReason}
                />
              ) : (
                // An Improve carries no points: no editor to set one by mistake,
                // and a point that got there anyway shows as the error it is.
                <NoPointsChip
                  issueKey={group.key}
                  issueTypeName={group.issueTypeName}
                  value={group.storyPoints}
                  readOnly={ownedByOther}
                />
              ))}
            {/* Last on the line: the parent's title and description, in the
                same dialog a subtask key opens. */}
            {!isOrphan && (
              <ParentEditButton
                issueKey={group.key}
                readOnly={ownedByOther}
                readOnlyReason={lockReason}
              />
            )}
          </span>
        </div>

        <CollapseTrigger className="mt-2">
          <span className="text-emph font-semibold leading-snug tracking-[-0.005em]">{group.summary}</span>
        </CollapseTrigger>

        {/* Named, not counted: "2 chưa log" sends you hunting through the rows,
            the keys say which ones. Done first, in red — finished work with 0h
            is the log that gets forgotten. */}
        {unlogged.length > 0 && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="text-caption text-ink-3">
              Task con của bạn chưa log ({unlogged.length}/{group.subtasks.length}):
            </span>
            {unlogged.map((s) => {
              const done = statusTone(s.statusName) === "done";
              return (
                <span
                  key={s.key}
                  title={`${s.key} — ${s.summary}\n${s.statusName}${done ? " · đã Done mà bạn chưa log giờ" : ""}`}
                  className={
                    "badge font-mono " +
                    (done ? "bg-crit-soft text-crit" : "bg-surface-2 text-ink-2")
                  }
                >
                  {done && "⚠ "}
                  {s.key}
                  {done && " · Done"}
                </span>
              );
            })}
          </div>
        )}

        {!isOrphan && (
          <div className="mt-1">
            <PointsRollup
              value={pointable ? group.storyPoints : null}
              childTotal={group.childPointsTotal}
              childCount={group.childCount}
            />
          </div>
        )}
      </header>

      <CollapseBody className="flex flex-col">
        {group.subtasks.map((subtask, i) => (
          <SubtaskRow
            key={subtask.key}
            subtask={subtask}
            date={date}
            dateLabel={dateLabel}
            isToday={isToday}
            step={step}
            presets={presets}
            budgets={budgets}
            sprintEnd={sprintEnd}
            team={team}
            datesSupported={datesSupported}
            dayLoggedMinutes={Math.round(dayLoggedSeconds / 60)}
            dayQuotaHours={dayQuotaHours}
            schedule={schedule}
            dayOff={dayOff ?? null}
            // Only the orphan group has no add-row after it to carry the line on.
            railEnd={isOrphan && i === group.subtasks.length - 1}
          />
        ))}

        {/* Sits after the last subtask, where "one more" naturally belongs.
            A line to type into rather than a button to a dialog: most subtasks
            are a short title away from being logged against. */}
        {!isOrphan && (
          <QuickSubtask
            parentKey={group.key}
            date={date}
            isToday={isToday}
            presets={presets}
            sprintEnd={sprintEnd}
          />
        )}
      </CollapseBody>
    </Collapsible>
  );
}
