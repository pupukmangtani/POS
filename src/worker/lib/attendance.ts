import type { TokenPayload } from "./auth";
import { jakartaDateKey } from "./auth";
import { todayWibDate } from "./time";

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

export const ACTIVITY_THROTTLE_MS = 5 * 60 * 1000;

export const ATTENDANCE_STATUSES = [
  "hadir",
  "terlambat",
  "izin",
  "sakit",
  "libur",
  "setengah_hari",
  "tidak_hadir",
] as const;

export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const LOCKING_ATTENDANCE_STATUSES = new Set<AttendanceStatus>([
  "izin",
  "sakit",
  "tidak_hadir",
]);

export type CheckoutSource =
  | "logout"
  | "force_logout"
  | "last_activity"
  | "owner_correction"
  | "midnight";

export type AttendanceMode = "cashier" | "owner_substitute";

export type AttendanceActor = Pick<TokenPayload, "sub" | "username" | "role"> & {
  session_id?: string | null;
};

export interface BranchWorkSettings {
  branch_id: number;
  work_start_time: string;
  work_end_time: string;
  late_tolerance_minutes: number;
  work_days_mask: number;
  updated_by: number | null;
  updated_at: string;
}

export interface AttendanceDayRow {
  id: number;
  user_id: number;
  work_date: string;
  check_in_at: string | null;
  check_out_at: string | null;
  first_branch_id: number | null;
  last_branch_id: number | null;
  status: AttendanceStatus;
  status_source: "system" | "owner";
  note: string;
  total_minutes: number;
  checkout_source: CheckoutSource | null;
  needs_review: number;
  created_at: string;
  updated_at: string;
  updated_by: number | null;
}

export const DEFAULT_BRANCH_WORK_SETTINGS = {
  work_start_time: "08:00",
  work_end_time: "17:00",
  late_tolerance_minutes: 30,
  work_days_mask: 63,
} as const;

export function isValidDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function isValidTimeHm(value: unknown): value is string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function normalizeIsoTimestamp(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function wibDateKeyFromIso(iso: string): string {
  return jakartaDateKey(new Date(iso));
}

export function wibMinutesFromIso(iso: string): number {
  const shifted = new Date(new Date(iso).getTime() + WIB_OFFSET_MS);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

export function wibDateKeyFromDate(date = new Date()): string {
  return jakartaDateKey(date);
}

export function endOfWibDateIso(workDate: string): string {
  const [year, month, day] = workDate.split("-").map(Number);
  const nextMidnightWibMs = Date.UTC(year, month - 1, day + 1, 0, 0, 0) - WIB_OFFSET_MS;
  return new Date(nextMidnightWibMs).toISOString();
}

export function computeInitialAttendanceStatus(
  workDate: string,
  startedAt: string,
  settings: Pick<
    BranchWorkSettings,
    "work_start_time" | "late_tolerance_minutes" | "work_days_mask"
  >
): "hadir" | "terlambat" {
  const date = new Date(startedAt);
  if (Number.isNaN(date.getTime())) return "hadir";
  const shifted = new Date(date.getTime() + WIB_OFFSET_MS);
  const weekday = shifted.getUTCDay();
  const dayBit = 1 << ((weekday + 6) % 7);
  if ((settings.work_days_mask & dayBit) === 0) {
    return "hadir";
  }
  const [startHour, startMinute] = settings.work_start_time.split(":").map(Number);
  const threshold =
    startHour * 60 + startMinute + settings.late_tolerance_minutes;
  const actual = wibMinutesFromIso(startedAt);
  if (wibDateKeyFromIso(startedAt) !== workDate) return "hadir";
  return actual > threshold ? "terlambat" : "hadir";
}

export function timeToMinutes(time: string): number {
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
}

export async function getBranchWorkSettings(
  db: D1Database,
  branchId: number | null
): Promise<BranchWorkSettings> {
  if (branchId === null) {
    return {
      branch_id: 0,
      ...DEFAULT_BRANCH_WORK_SETTINGS,
      updated_by: null,
      updated_at: "",
    };
  }
  const row = await db
    .prepare(
      `SELECT branch_id, work_start_time, work_end_time, late_tolerance_minutes,
              work_days_mask, updated_by, updated_at
       FROM branch_work_settings
       WHERE branch_id = ?`
    )
    .bind(branchId)
    .first<BranchWorkSettings>();
  if (row) return row;
  return {
    branch_id: branchId,
    ...DEFAULT_BRANCH_WORK_SETTINGS,
    updated_by: null,
    updated_at: "",
  };
}

export function attendanceAuditStatement(
  db: D1Database,
  actor: AttendanceActor,
  action: string,
  options: {
    targetUserId?: number | null;
    targetUsername?: string | null;
    branchId?: number | null;
    sessionId?: string | null;
    details?: Record<string, unknown>;
    createdAt?: string;
  } = {}
) {
  return db
    .prepare(
      `INSERT INTO audit_logs
       (actor_user_id, actor_username, actor_role, action, target_user_id,
        target_username, branch_id, session_id, details_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      actor.sub,
      actor.username,
      actor.role,
      action,
      options.targetUserId ?? null,
      options.targetUsername ?? null,
      options.branchId ?? null,
      options.sessionId !== undefined ? options.sessionId : actor.session_id ?? null,
      JSON.stringify(options.details ?? {}),
      options.createdAt ?? new Date().toISOString()
    );
}

function durationMinutes(startedAt: string, endedAt: string): number {
  const diff = new Date(endedAt).getTime() - new Date(startedAt).getTime();
  if (!Number.isFinite(diff) || diff <= 0) return 0;
  return Math.round(diff / 60000);
}

function safeMinutesBetween(start: string | null, end: string | null): number {
  if (!start || !end) return 0;
  return durationMinutes(start, end);
}

interface SegmentRow {
  id: number;
  auth_session_id: string | null;
  user_id: number;
  branch_id: number | null;
  work_date: string;
  mode: AttendanceMode;
  started_at: string;
  ended_at: string | null;
  end_reason: string | null;
  counted_for_attendance: number;
}

async function recomputeAttendanceDay(
  db: D1Database,
  userId: number,
  workDate: string,
  meta?: {
    checkoutSource?: CheckoutSource | null;
    needsReview?: boolean;
  }
): Promise<AttendanceDayRow | null> {
  const day = await db
    .prepare(
      `SELECT * FROM attendance_days WHERE user_id = ? AND work_date = ?`
    )
    .bind(userId, workDate)
    .first<AttendanceDayRow>();
  if (!day) return null;

  const { results } = await db
    .prepare(
      `SELECT id, auth_session_id, user_id, branch_id, work_date, mode,
              started_at, ended_at, end_reason, counted_for_attendance
       FROM attendance_sessions
       WHERE user_id = ? AND work_date = ? AND mode = 'cashier'
         AND counted_for_attendance = 1
       ORDER BY started_at ASC, id ASC`
    )
    .bind(userId, workDate)
    .all<SegmentRow>();

  if (results.length === 0) {
    return day;
  }

  const now = new Date().toISOString();
  const first = results[0];
  const last = results[results.length - 1];
  const hasOpen = results.some((segment) => segment.ended_at === null);
  const checkInAt = first.started_at;
  const closedSegments = results.filter((segment) => segment.ended_at !== null);
  const checkOutAt = hasOpen
    ? null
    : closedSegments.reduce<string | null>((latest, segment) => {
        if (!latest) return segment.ended_at;
        return new Date(segment.ended_at as string).getTime() >
          new Date(latest).getTime()
          ? segment.ended_at
          : latest;
      }, null);

  const totalMinutes = closedSegments.reduce(
    (sum, segment) =>
      sum + durationMinutes(segment.started_at, segment.ended_at as string),
    0
  );

  const checkoutSource = hasOpen
    ? null
    : meta?.checkoutSource !== undefined
      ? meta.checkoutSource
      : day.checkout_source;
  const needsReview = hasOpen
    ? meta?.needsReview !== undefined
      ? meta.needsReview
        ? 1
        : 0
      : day.needs_review
    : meta?.needsReview !== undefined
      ? meta.needsReview
        ? 1
        : 0
      : day.needs_review;

  await db
    .prepare(
      `UPDATE attendance_days
       SET check_in_at = ?,
           check_out_at = ?,
           first_branch_id = ?,
           last_branch_id = ?,
           total_minutes = ?,
           checkout_source = ?,
           needs_review = ?,
           updated_at = ?
       WHERE id = ?`
    )
    .bind(
      checkInAt,
      checkOutAt,
      first.branch_id ?? day.first_branch_id,
      last.branch_id ?? day.last_branch_id,
      totalMinutes,
      checkoutSource,
      needsReview,
      now,
      day.id
    )
    .run();

  return {
    ...day,
    check_in_at: checkInAt,
    check_out_at: checkOutAt,
    first_branch_id: first.branch_id ?? day.first_branch_id,
    last_branch_id: last.branch_id ?? day.last_branch_id,
    total_minutes: totalMinutes,
    checkout_source: checkoutSource,
    needs_review: needsReview,
    updated_at: now,
  };
}

export async function openAttendanceSegment(
  db: D1Database,
  params: {
    authSessionId: string;
    userId: number;
    branchId: number | null;
    mode: AttendanceMode;
    startedAt: string;
  }
): Promise<void> {
  const { authSessionId, userId, branchId, mode, startedAt } = params;
  const workDate = wibDateKeyFromIso(startedAt);
  const now = new Date().toISOString();

  if (mode === "owner_substitute") {
    await db
      .prepare(
        `INSERT OR IGNORE INTO attendance_sessions
         (auth_session_id, user_id, branch_id, work_date, mode,
          started_at, ended_at, end_reason, counted_for_attendance,
          created_at, updated_at)
         VALUES (?, ?, ?, ?, 'owner_substitute', ?, NULL, NULL, 0, ?, ?)`
      )
      .bind(authSessionId, userId, branchId, workDate, startedAt, now, now)
      .run();
    return;
  }

  const existing = await db
    .prepare(
      `SELECT * FROM attendance_days WHERE user_id = ? AND work_date = ?`
    )
    .bind(userId, workDate)
    .first<AttendanceDayRow>();

  if (!existing) {
    const settings = await getBranchWorkSettings(db, branchId);
    const status = computeInitialAttendanceStatus(workDate, startedAt, settings);
    await db
      .prepare(
        `INSERT INTO attendance_days
         (user_id, work_date, check_in_at, check_out_at, first_branch_id,
          last_branch_id, status, status_source, note, total_minutes,
          checkout_source, needs_review, created_at, updated_at, updated_by)
         VALUES (?, ?, ?, NULL, ?, ?, ?, 'system', '', 0, NULL, 0, ?, ?, NULL)`
      )
      .bind(
        userId,
        workDate,
        startedAt,
        branchId,
        branchId,
        status,
        startedAt,
        now
      )
      .run();
  } else if (
    existing.status === "tidak_hadir" &&
    existing.status_source === "owner"
  ) {
    const activeLock = await db
      .prepare(
        `SELECT id FROM cashier_absences
         WHERE user_id = ? AND absence_date = ? AND cancelled_at IS NULL`
      )
      .bind(userId, workDate)
      .first();
    if (!activeLock) {
      const settings = await getBranchWorkSettings(db, branchId);
      const status = computeInitialAttendanceStatus(workDate, startedAt, settings);
      await db
        .prepare(
          `UPDATE attendance_days
           SET status = ?, status_source = 'system', updated_at = ?
           WHERE id = ?`
        )
        .bind(status, now, existing.id)
        .run();
    }
  } else if (existing.status === "libur") {
    const settings = await getBranchWorkSettings(db, branchId);
    const status = computeInitialAttendanceStatus(workDate, startedAt, settings);
    await db
      .prepare(
        `UPDATE attendance_days
         SET status = ?, status_source = 'system', updated_at = ?
         WHERE id = ? AND status = 'libur'`
      )
      .bind(status, now, existing.id)
      .run();
  }

  await db
    .prepare(
      `INSERT OR IGNORE INTO attendance_sessions
       (auth_session_id, user_id, branch_id, work_date, mode,
        started_at, ended_at, end_reason, counted_for_attendance,
        created_at, updated_at)
       VALUES (?, ?, ?, ?, 'cashier', ?, NULL, NULL, 1, ?, ?)`
    )
    .bind(authSessionId, userId, branchId, workDate, startedAt, now, now)
    .run();

  await recomputeAttendanceDay(db, userId, workDate, {
    checkoutSource: null,
    needsReview: false,
  });
}

async function closeOpenSegmentsNow(
  db: D1Database,
  params: {
    authSessionId: string;
    endedAt: string;
    endReason: string;
    checkoutSource: CheckoutSource | null;
    needsReview: boolean;
    actor: AttendanceActor;
    targetUserId: number;
    targetUsername: string;
    auditSessionId?: string | null;
    writeAudit?: boolean;
  }
): Promise<void> {
  const { results } = await db
    .prepare(
      `SELECT id, auth_session_id, user_id, branch_id, work_date, mode,
              started_at, ended_at, end_reason, counted_for_attendance
       FROM attendance_sessions
       WHERE auth_session_id = ? AND ended_at IS NULL
       ORDER BY started_at ASC`
    )
    .bind(params.authSessionId)
    .all<SegmentRow>();

  const now = new Date().toISOString();
  for (const segment of results) {
    const safeEnd =
      new Date(params.endedAt).getTime() < new Date(segment.started_at).getTime()
        ? segment.started_at
        : params.endedAt;
    await db
      .prepare(
        `UPDATE attendance_sessions
         SET ended_at = ?, end_reason = ?, updated_at = ?
         WHERE id = ? AND ended_at IS NULL`
      )
      .bind(safeEnd, params.endReason, now, segment.id)
      .run();

    if (segment.mode === "cashier" && segment.counted_for_attendance === 1) {
      await recomputeAttendanceDay(db, segment.user_id, segment.work_date, {
        checkoutSource: params.checkoutSource,
        needsReview: params.needsReview,
      });
    }

    if (params.writeAudit !== false) {
      await attendanceAuditStatement(
        db,
        params.actor,
        "attendance_session_closed",
        {
          targetUserId: params.targetUserId,
          targetUsername: params.targetUsername,
          branchId: segment.branch_id,
          sessionId: params.auditSessionId ?? params.authSessionId,
          details: {
            auth_session_id: params.authSessionId,
            work_date: segment.work_date,
            mode: segment.mode,
            started_at: segment.started_at,
            ended_at: safeEnd,
            end_reason: params.endReason,
            checkout_source: params.checkoutSource,
            needs_review: params.needsReview ? 1 : 0,
            counted_for_attendance: segment.counted_for_attendance,
          },
          createdAt: now,
        }
      ).run();
    }
  }
}

export async function closeAttendanceSessionNow(
  db: D1Database,
  params: {
    authSessionId: string;
    endedAt: string;
    endReason: string;
    checkoutSource: CheckoutSource | null;
    needsReview?: boolean;
    actor: AttendanceActor;
    targetUserId: number;
    targetUsername: string;
    auditSessionId?: string | null;
    writeAudit?: boolean;
  }
): Promise<void> {
  await closeOpenSegmentsNow(db, {
    ...params,
    needsReview: params.needsReview ?? false,
  });
}

export async function closeAttendanceSessionAcrossDays(
  db: D1Database,
  params: {
    authSessionId: string;
    lastActivityAt: string | null;
    startedAt: string;
    endedAt: string;
    endReason: string;
    actor: AttendanceActor;
    targetUserId: number;
    targetUsername: string;
    auditSessionId?: string | null;
    writeAudit?: boolean;
  }
): Promise<void> {
  const { results } = await db
    .prepare(
      `SELECT id, auth_session_id, user_id, branch_id, work_date, mode,
              started_at, ended_at, end_reason, counted_for_attendance
       FROM attendance_sessions
       WHERE auth_session_id = ? AND ended_at IS NULL
       ORDER BY started_at ASC`
    )
    .bind(params.authSessionId)
    .all<SegmentRow>();

  const now = new Date().toISOString();
  for (const segment of results) {
    const boundary = endOfWibDateIso(segment.work_date);
    const activityCandidate =
      params.lastActivityAt && new Date(params.lastActivityAt).getTime() > 0
        ? params.lastActivityAt
        : params.startedAt;
    const cappedActivity =
      new Date(activityCandidate).getTime() < new Date(boundary).getTime()
        ? activityCandidate
        : boundary;
    const startedMs = new Date(segment.started_at).getTime();
    const effectiveMs = Math.max(startedMs, new Date(cappedActivity).getTime());
    const effectiveEnd = new Date(effectiveMs).toISOString();
    const usedMidnight =
      new Date(activityCandidate).getTime() >= new Date(boundary).getTime();
    const checkoutSource: CheckoutSource = usedMidnight ? "midnight" : "last_activity";

    await db
      .prepare(
        `UPDATE attendance_sessions
         SET ended_at = ?, end_reason = ?, updated_at = ?
         WHERE id = ? AND ended_at IS NULL`
      )
      .bind(effectiveEnd, params.endReason, now, segment.id)
      .run();

    if (segment.mode === "cashier" && segment.counted_for_attendance === 1) {
      await recomputeAttendanceDay(db, segment.user_id, segment.work_date, {
        checkoutSource,
        needsReview: true,
      });
    }

    if (params.writeAudit !== false) {
      await attendanceAuditStatement(
        db,
        params.actor,
        "attendance_session_closed",
        {
          targetUserId: params.targetUserId,
          targetUsername: params.targetUsername,
          branchId: segment.branch_id,
          sessionId: params.auditSessionId ?? params.authSessionId,
          details: {
            auth_session_id: params.authSessionId,
            work_date: segment.work_date,
            mode: segment.mode,
            started_at: segment.started_at,
            ended_at: effectiveEnd,
            end_reason: params.endReason,
            checkout_source: checkoutSource,
            needs_review: 1,
            counted_for_attendance: segment.counted_for_attendance,
          },
          createdAt: now,
        }
      ).run();
    }
  }
}

export async function closeAttendanceForExpiredAuthSession(
  db: D1Database,
  params: {
    authSessionId: string;
    lastActivityAt: string | null;
    startedAt: string;
    endedAt: string;
    endReason: string;
    actor: AttendanceActor;
    targetUserId: number;
    targetUsername: string;
  }
): Promise<void> {
  await closeAttendanceSessionAcrossDays(db, params);
}

function safeMinutesForDay(
  checkInAt: string | null,
  checkOutAt: string | null
): number {
  return safeMinutesBetween(checkInAt, checkOutAt);
}

export async function correctAttendanceDay(
  db: D1Database,
  params: {
    day: AttendanceDayRow;
    targetUsername: string;
    actor: AttendanceActor;
    changes: {
      status?: AttendanceStatus;
      check_in_at?: string | null;
      check_out_at?: string | null;
      note?: string;
    };
    reason: string;
  }
): Promise<AttendanceDayRow> {
  const { day, actor, changes, reason } = params;
  const now = new Date().toISOString();
  const editStatements: D1PreparedStatement[] = [];
  const oldValues: Record<string, unknown> = {};
  const newValues: Record<string, unknown> = {};

  const nextStatus = changes.status !== undefined ? changes.status : day.status;
  const nextStatusSource =
    changes.status !== undefined ? "owner" : day.status_source;
  const nextCheckIn =
    changes.check_in_at !== undefined ? changes.check_in_at : day.check_in_at;
  const nextCheckOut =
    changes.check_out_at !== undefined ? changes.check_out_at : day.check_out_at;
  const nextNote = changes.note !== undefined ? changes.note : day.note;

  if (nextCheckIn && nextCheckOut) {
    if (new Date(nextCheckOut).getTime() < new Date(nextCheckIn).getTime()) {
      throw new Error("Jam keluar tidak boleh sebelum jam masuk.");
    }
  }

  const checkInChanged =
    changes.check_in_at !== undefined && changes.check_in_at !== day.check_in_at;
  const checkOutChanged =
    changes.check_out_at !== undefined && changes.check_out_at !== day.check_out_at;
  const timesChanged = checkInChanged || checkOutChanged;
  const nextTotalMinutes = timesChanged
    ? safeMinutesForDay(nextCheckIn, nextCheckOut)
    : day.total_minutes;
  const nextCheckoutSource = checkOutChanged
    ? nextCheckOut === null
      ? null
      : "owner_correction"
    : day.checkout_source;
  const nextNeedsReview = timesChanged ? 0 : day.needs_review;

  const compareFields: Array<{
    field: keyof typeof changes;
    oldValue: string | null;
    newValue: string | null;
    changed: boolean;
  }> = [];

  if (changes.status !== undefined) {
    compareFields.push({
      field: "status",
      oldValue: day.status,
      newValue: nextStatus,
      changed: nextStatus !== day.status,
    });
    oldValues.status = day.status;
    newValues.status = nextStatus;
  }
  if (changes.check_in_at !== undefined) {
    compareFields.push({
      field: "check_in_at",
      oldValue: day.check_in_at,
      newValue: changes.check_in_at,
      changed: changes.check_in_at !== day.check_in_at,
    });
    oldValues.check_in_at = day.check_in_at;
    newValues.check_in_at = changes.check_in_at;
  }
  if (changes.check_out_at !== undefined) {
    compareFields.push({
      field: "check_out_at",
      oldValue: day.check_out_at,
      newValue: changes.check_out_at,
      changed: changes.check_out_at !== day.check_out_at,
    });
    oldValues.check_out_at = day.check_out_at;
    newValues.check_out_at = changes.check_out_at;
  }
  if (changes.note !== undefined) {
    compareFields.push({
      field: "note",
      oldValue: day.note,
      newValue: changes.note,
      changed: changes.note !== day.note,
    });
    oldValues.note = day.note;
    newValues.note = changes.note;
  }

  for (const field of compareFields) {
    editStatements.push(
      db
        .prepare(
          `INSERT INTO attendance_edits
           (attendance_day_id, user_id, field, old_value, new_value,
            reason, edited_by, edited_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          day.id,
          day.user_id,
          field.field,
          field.oldValue,
          field.newValue,
          reason,
          actor.sub,
          now
        )
    );
  }

  editStatements.push(
    db
      .prepare(
        `UPDATE attendance_days
         SET status = ?,
             status_source = ?,
             check_in_at = ?,
             check_out_at = ?,
             note = ?,
             total_minutes = ?,
             checkout_source = ?,
             needs_review = ?,
             updated_at = ?,
             updated_by = ?
         WHERE id = ?`
      )
      .bind(
        nextStatus,
        nextStatusSource,
        nextCheckIn,
        nextCheckOut,
        nextNote,
        Math.max(0, nextTotalMinutes),
        nextCheckoutSource,
        nextNeedsReview,
        now,
        actor.sub,
        day.id
      ),
    attendanceAuditStatement(db, actor, "attendance_corrected", {
      targetUserId: day.user_id,
      targetUsername: params.targetUsername,
      branchId: day.first_branch_id,
      details: {
        attendance_day_id: day.id,
        work_date: day.work_date,
        before: oldValues,
        after: newValues,
        reason,
        total_minutes: Math.max(0, nextTotalMinutes),
        checkout_source: nextCheckoutSource,
        needs_review: nextNeedsReview,
      },
      createdAt: now,
    })
  );

  await db.batch(editStatements);

  return {
    ...day,
    status: nextStatus,
    status_source: nextStatusSource,
    check_in_at: nextCheckIn,
    check_out_at: nextCheckOut,
    note: nextNote,
    total_minutes: Math.max(0, nextTotalMinutes),
    checkout_source: nextCheckoutSource,
    needs_review: nextNeedsReview,
    updated_at: now,
    updated_by: actor.sub,
  };
}

async function closeActiveAuthSession(
  db: D1Database,
  params: {
    sessionId: string;
    endedAt: string;
    endedBy: number;
    endReason: string;
    checkoutSource: CheckoutSource | null;
    needsReview: boolean;
    actor: AttendanceActor;
    targetUserId: number;
    targetUsername: string;
  }
): Promise<void> {
  const ended = await db
    .prepare(
      `UPDATE auth_sessions
       SET ended_at = ?, ended_by = ?, end_reason = ?
       WHERE id = ? AND ended_at IS NULL`
    )
    .bind(params.endedAt, params.endedBy, params.endReason, params.sessionId)
    .run();
  if (Number(ended.meta.changes) === 0) return;
  await closeAttendanceSessionNow(db, {
    authSessionId: params.sessionId,
    endedAt: params.endedAt,
    endReason: params.endReason,
    checkoutSource: params.checkoutSource,
    needsReview: params.needsReview,
    actor: params.actor,
    targetUserId: params.targetUserId,
    targetUsername: params.targetUsername,
    auditSessionId: params.sessionId,
  });
}

async function cancelActiveAbsenceLocks(
  db: D1Database,
  actor: AttendanceActor,
  userId: number,
  workDate: string,
  now: string
): Promise<void> {
  const { results: activeAbsences } = await db
    .prepare(
      `SELECT id FROM cashier_absences
       WHERE user_id = ? AND absence_date = ? AND cancelled_at IS NULL`
    )
    .bind(userId, workDate)
    .all<{ id: number }>();

  if (activeAbsences.length === 0) return;

  const absenceIds = activeAbsences.map((absence) => absence.id);
  const placeholders = absenceIds.map(() => "?").join(", ");
  const { results: assignments } = await db
    .prepare(
      `SELECT sa.id, sa.absence_id, sa.replacement_user_id, sa.branch_id,
              sa.work_date, r.username AS replacement_username
       FROM substitute_assignments sa
       LEFT JOIN users r ON r.id = sa.replacement_user_id
       WHERE sa.absence_id IN (${placeholders}) AND sa.cancelled_at IS NULL`
    )
    .bind(...absenceIds)
    .all<{
      id: number;
      absence_id: number;
      replacement_user_id: number | null;
      branch_id: number | null;
      work_date: string;
      replacement_username: string | null;
    }>();

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE cashier_absences
         SET cancelled_at = ?, cancelled_by = ?
         WHERE user_id = ? AND absence_date = ? AND cancelled_at IS NULL`
      )
      .bind(now, actor.sub, userId, workDate),
    db
      .prepare(
        `UPDATE substitute_assignments
         SET cancelled_at = ?, cancelled_by = ?
         WHERE absence_id IN (${placeholders}) AND cancelled_at IS NULL`
      )
      .bind(now, actor.sub, ...absenceIds),
    ...assignments.map((assignment) =>
      attendanceAuditStatement(db, actor, "substitute_cancelled", {
        targetUserId: assignment.replacement_user_id,
        targetUsername: assignment.replacement_username,
        branchId: assignment.branch_id,
        details: {
          assignment_id: assignment.id,
          absence_id: assignment.absence_id,
          work_date: assignment.work_date,
          source: "absence_lock_cancelled",
        },
        createdAt: now,
      })
    ),
  ];
  await db.batch(statements);

  if (workDate !== todayWibDate()) return;

  for (const assignment of assignments) {
    if (
      assignment.replacement_user_id === null ||
      assignment.branch_id === null ||
      assignment.work_date !== workDate
    ) {
      continue;
    }
    const permanent = await db
      .prepare(
        `SELECT 1 FROM user_branch_permissions
         WHERE user_id = ? AND branch_id = ?`
      )
      .bind(assignment.replacement_user_id, assignment.branch_id)
      .first();
    if (permanent) continue;
    const { results: sessions } = await db
      .prepare(
        `SELECT s.id, s.user_id, u.username
         FROM auth_sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.user_id = ? AND s.branch_id = ? AND s.mode = 'cashier'
           AND s.ended_at IS NULL`
      )
      .bind(assignment.replacement_user_id, assignment.branch_id)
      .all<{ id: string; user_id: number; username: string }>();
    for (const session of sessions) {
      await closeActiveAuthSession(db, {
        sessionId: session.id,
        endedAt: now,
        endedBy: actor.sub,
        endReason: "substitution_cancelled",
        checkoutSource: null,
        needsReview: false,
        actor,
        targetUserId: session.user_id,
        targetUsername: session.username,
      });
    }
  }

  const { results: substituteSessions } = await db
    .prepare(
      `SELECT s.id, s.user_id, u.username
       FROM auth_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.mode = 'substitute' AND s.ended_at IS NULL
         AND s.branch_id IN (
           SELECT branch_id FROM user_branch_permissions WHERE user_id = ?
         )
         AND NOT EXISTS (
           SELECT 1
           FROM cashier_absences a
           JOIN users absent_user ON absent_user.id = a.user_id
           JOIN user_branch_permissions p ON p.user_id = a.user_id
           WHERE p.branch_id = s.branch_id
             AND a.absence_date = ?
             AND a.cancelled_at IS NULL
             AND absent_user.is_active = 1
         )`
    )
    .bind(userId, workDate)
    .all<{ id: string; user_id: number; username: string }>();
  for (const session of substituteSessions) {
    await closeActiveAuthSession(db, {
      sessionId: session.id,
      endedAt: now,
      endedBy: actor.sub,
      endReason: "absence_cancelled",
      checkoutSource: null,
      needsReview: false,
      actor,
      targetUserId: session.user_id,
      targetUsername: session.username,
    });
  }
}

async function endCashierSessionsForStatusLock(
  db: D1Database,
  actor: AttendanceActor,
  userId: number,
  targetUsername: string,
  workDate: string,
  now: string
): Promise<void> {
  if (workDate !== todayWibDate()) return;
  const { results } = await db
    .prepare(
      `SELECT id, branch_id FROM auth_sessions
       WHERE user_id = ? AND mode = 'cashier' AND ended_at IS NULL`
    )
    .bind(userId)
    .all<{ id: string; branch_id: number | null }>();

  for (const session of results) {
    await closeActiveAuthSession(db, {
      sessionId: session.id,
      endedAt: now,
      endedBy: actor.sub,
      endReason: "cashier_absent",
      checkoutSource: "owner_correction",
      needsReview: false,
      actor,
      targetUserId: userId,
      targetUsername,
    });
  }
}

export async function syncAttendanceStatusLock(
  db: D1Database,
  actor: AttendanceActor,
  params: {
    userId: number;
    targetUsername: string;
    workDate: string;
    status: AttendanceStatus;
    reason: string;
  }
): Promise<{ absenceId: number | null }> {
  const { userId, targetUsername, workDate, status, reason } = params;
  const now = new Date().toISOString();

  if (LOCKING_ATTENDANCE_STATUSES.has(status)) {
    const activeAbsence = await db
      .prepare(
        `SELECT id FROM cashier_absences
         WHERE user_id = ? AND absence_date = ? AND cancelled_at IS NULL`
      )
      .bind(userId, workDate)
      .first<{ id: number }>();
    let absenceId: number;
    if (activeAbsence) {
      await db
        .prepare(
          `UPDATE cashier_absences
           SET reason = ?, marked_by = ?, marked_at = ?
           WHERE id = ? AND cancelled_at IS NULL`
        )
        .bind(reason, actor.sub, now, activeAbsence.id)
        .run();
      absenceId = activeAbsence.id;
    } else {
      const inserted = await db
        .prepare(
          `INSERT INTO cashier_absences
           (user_id, absence_date, reason, marked_by, marked_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .bind(userId, workDate, reason, actor.sub, now)
        .run();
      absenceId = Number(inserted.meta.last_row_id);
    }
    await endCashierSessionsForStatusLock(
      db,
      actor,
      userId,
      targetUsername,
      workDate,
      now
    );
    return { absenceId };
  }

  await cancelActiveAbsenceLocks(db, actor, userId, workDate, now);
  return { absenceId: null };
}

export async function applyAttendanceStatus(
  db: D1Database,
  actor: AttendanceActor,
  params: {
    userId: number;
    targetUsername: string;
    workDate: string;
    status: AttendanceStatus;
    reason: string;
  }
): Promise<{ day: AttendanceDayRow; absenceId: number | null }> {
  const { userId, targetUsername, workDate, status, reason } = params;
  const now = new Date().toISOString();
  const existing = await db
    .prepare(
      `SELECT * FROM attendance_days WHERE user_id = ? AND work_date = ?`
    )
    .bind(userId, workDate)
    .first<AttendanceDayRow>();

  let dayId: number;
  if (existing) {
    await db
      .prepare(
        `UPDATE attendance_days
         SET status = ?, status_source = 'owner', updated_at = ?, updated_by = ?
         WHERE id = ?`
      )
      .bind(status, now, actor.sub, existing.id)
      .run();
    dayId = existing.id;
  } else {
    const result = await db
      .prepare(
        `INSERT INTO attendance_days
         (user_id, work_date, status, status_source, note, total_minutes,
          checkout_source, needs_review, created_at, updated_at, updated_by)
         VALUES (?, ?, ?, 'owner', '', 0, NULL, 0, ?, ?, ?)`
      )
      .bind(userId, workDate, status, now, now, actor.sub)
      .run();
    dayId = Number(result.meta.last_row_id);
  }

  const editStatements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO attendance_edits
         (attendance_day_id, user_id, field, old_value, new_value,
          reason, edited_by, edited_at)
         VALUES (?, ?, 'status', ?, ?, ?, ?, ?)`
      )
      .bind(
        dayId,
        userId,
        existing?.status ?? null,
        status,
        reason,
        actor.sub,
        now
      ),
    attendanceAuditStatement(db, actor, "attendance_status_set", {
      targetUserId: userId,
      targetUsername,
      branchId: existing?.first_branch_id ?? null,
      details: {
        attendance_day_id: dayId,
        work_date: workDate,
        previous_status: existing?.status ?? null,
        status,
        reason,
      },
      createdAt: now,
    }),
  ];
  await db.batch(editStatements);

  const lockResult = await syncAttendanceStatusLock(db, actor, {
    userId,
    targetUsername,
    workDate,
    status,
    reason,
  });

  const day = await db
    .prepare(`SELECT * FROM attendance_days WHERE id = ?`)
    .bind(dayId)
    .first<AttendanceDayRow>();
  if (!day) throw new Error("Gagal membaca data kehadiran.");
  return { day, absenceId: lockResult.absenceId };
}

export async function touchSessionActivity(
  db: D1Database,
  sessionId: string,
  currentLastActivityAt: string | null,
  now = new Date()
): Promise<{ updated: boolean; last_activity_at: string | null }> {
  const nowMs = now.getTime();
  if (currentLastActivityAt) {
    const currentMs = new Date(currentLastActivityAt).getTime();
    if (Number.isFinite(currentMs) && nowMs - currentMs < ACTIVITY_THROTTLE_MS) {
      return { updated: false, last_activity_at: currentLastActivityAt };
    }
  }
  const nowIso = now.toISOString();
  const thresholdIso = new Date(nowMs - ACTIVITY_THROTTLE_MS).toISOString();
  const result = await db
    .prepare(
      `UPDATE auth_sessions
       SET last_activity_at = ?
       WHERE id = ? AND ended_at IS NULL
         AND (last_activity_at IS NULL OR last_activity_at <= ?)`
    )
    .bind(nowIso, sessionId, thresholdIso)
    .run();
  if (Number(result.meta.changes) > 0) {
    return { updated: true, last_activity_at: nowIso };
  }
  const row = await db
    .prepare("SELECT last_activity_at FROM auth_sessions WHERE id = ?")
    .bind(sessionId)
    .first<{ last_activity_at: string | null }>();
  return { updated: false, last_activity_at: row?.last_activity_at ?? null };
}

export async function markAttendanceDayForExistingAbsence(
  db: D1Database,
  actor: AttendanceActor,
  params: {
    userId: number;
    workDate: string;
    reason: string;
  }
): Promise<void> {
  const now = new Date().toISOString();
  const existing = await db
    .prepare(
      `SELECT * FROM attendance_days WHERE user_id = ? AND work_date = ?`
    )
    .bind(params.userId, params.workDate)
    .first<AttendanceDayRow>();
  if (existing) {
    if (existing.status !== "tidak_hadir") {
      await db
        .prepare(
          `UPDATE attendance_days
           SET status = 'tidak_hadir', status_source = 'owner',
               updated_at = ?, updated_by = ?
           WHERE id = ?`
        )
        .bind(now, actor.sub, existing.id)
        .run();
      await db
        .prepare(
          `INSERT INTO attendance_edits
           (attendance_day_id, user_id, field, old_value, new_value,
            reason, edited_by, edited_at)
           VALUES (?, ?, 'status', ?, 'tidak_hadir', ?, ?, ?)`
        )
        .bind(
          existing.id,
          params.userId,
          existing.status,
          params.reason,
          actor.sub,
          now
        )
        .run();
    }
  } else {
    await db
      .prepare(
        `INSERT INTO attendance_days
         (user_id, work_date, status, status_source, note, total_minutes,
          checkout_source, needs_review, created_at, updated_at, updated_by)
         VALUES (?, ?, 'tidak_hadir', 'owner', ?, 0, NULL, 0, ?, ?, ?)`
      )
      .bind(
        params.userId,
        params.workDate,
        params.reason,
        now,
        now,
        actor.sub
      )
      .run();
  }
}

export async function updateBranchWorkSettings(
  db: D1Database,
  actor: AttendanceActor,
  params: {
    branchId: number;
    branchName: string;
    settings: Pick<
      BranchWorkSettings,
      | "work_start_time"
      | "work_end_time"
      | "late_tolerance_minutes"
      | "work_days_mask"
    >;
  }
): Promise<BranchWorkSettings> {
  const before = await getBranchWorkSettings(db, params.branchId);
  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        `INSERT INTO branch_work_settings
         (branch_id, work_start_time, work_end_time, late_tolerance_minutes,
          work_days_mask, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(branch_id) DO UPDATE SET
           work_start_time = excluded.work_start_time,
           work_end_time = excluded.work_end_time,
           late_tolerance_minutes = excluded.late_tolerance_minutes,
           work_days_mask = excluded.work_days_mask,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`
      )
      .bind(
        params.branchId,
        params.settings.work_start_time,
        params.settings.work_end_time,
        params.settings.late_tolerance_minutes,
        params.settings.work_days_mask,
        actor.sub,
        now
      ),
    attendanceAuditStatement(db, actor, "attendance_settings_updated", {
      branchId: params.branchId,
      details: {
        branch_id: params.branchId,
        branch_name: params.branchName,
        before: {
          work_start_time: before.work_start_time,
          work_end_time: before.work_end_time,
          late_tolerance_minutes: before.late_tolerance_minutes,
          work_days_mask: before.work_days_mask,
        },
        after: params.settings,
      },
      createdAt: now,
    }),
  ]);
  return getBranchWorkSettings(db, params.branchId);
}

export function minutesFromIsoRange(
  startIso: string | null,
  endIso: string | null
): number {
  return safeMinutesForDay(startIso, endIso);
}
