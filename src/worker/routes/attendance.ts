import { Hono } from "hono";
import { requireAuth, requireOwner, type AppEnv } from "../middleware/auth";
import {
  ATTENDANCE_STATUSES,
  DEFAULT_BRANCH_WORK_SETTINGS,
  applyAttendanceStatus,
  correctAttendanceDay,
  getBranchWorkSettings,
  isValidDateKey,
  isValidTimeHm,
  normalizeIsoTimestamp,
  syncAttendanceStatusLock,
  timeToMinutes,
  touchSessionActivity,
  updateBranchWorkSettings,
  type AttendanceDayRow,
  type AttendanceStatus,
  type BranchWorkSettings,
} from "../lib/attendance";
import { todayWibDate } from "../lib/time";

export const attendanceRoutes = new Hono<AppEnv>();

attendanceRoutes.use("*", requireAuth);

function positiveId(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === "string" && /^[1-9]\d*$/.test(value)) {
    const num = Number(value);
    return Number.isSafeInteger(num) && num > 0 ? num : null;
  }
  return null;
}

function parseInteger(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isInteger(value) ? value : null;
  }
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isInteger(parsed) ? parsed : null;
  }
  return null;
}

function isAttendanceStatus(value: unknown): value is AttendanceStatus {
  return (
    typeof value === "string" &&
    (ATTENDANCE_STATUSES as readonly string[]).includes(value)
  );
}

function parseRange(c: {
  req: { query: (key: string) => string | undefined };
}): { from: string; to: string } | { error: string } {
  const today = todayWibDate();
  const fromRaw = c.req.query("from");
  const toRaw = c.req.query("to");
  const from = fromRaw ?? toRaw ?? today;
  const to = toRaw ?? fromRaw ?? today;
  if (!isValidDateKey(from) || !isValidDateKey(to)) {
    return { error: "Format tanggal harus YYYY-MM-DD." };
  }
  if (from > to) {
    return { error: "Tanggal mulai tidak boleh setelah tanggal akhir." };
  }
  const days =
    (new Date(`${to}T00:00:00Z`).getTime() -
      new Date(`${from}T00:00:00Z`).getTime()) /
    86400000;
  if (days > 366) {
    return { error: "Rentang laporan maksimal 366 hari." };
  }
  return { from, to };
}

interface DayListRow extends AttendanceDayRow {
  user_name: string;
  user_username: string;
  first_branch_name: string | null;
  last_branch_name: string | null;
}

interface BranchUsageRow {
  user_id: number;
  work_date: string;
  branch_id: number | null;
  branch_name: string | null;
}

async function loadBranchesByDay(
  db: D1Database,
  days: Array<{ user_id: number; work_date: string }>
): Promise<Map<string, Array<{ branch_id: number | null; branch_name: string | null }>>> {
  const map = new Map<
    string,
    Array<{ branch_id: number | null; branch_name: string | null }>
  >();
  if (days.length === 0) return map;
  const userIds = [...new Set(days.map((d) => d.user_id))];
  const dates = [...new Set(days.map((d) => d.work_date))];
  const datePlaceholders = dates.map(() => "?").join(", ");
  const userPlaceholders = userIds.map(() => "?").join(", ");
  const { results } = await db
    .prepare(
      `SELECT DISTINCT s.user_id, s.work_date, s.branch_id, b.name AS branch_name
       FROM attendance_sessions s
       LEFT JOIN branches b ON b.id = s.branch_id
       WHERE s.mode = 'cashier' AND s.counted_for_attendance = 1
         AND s.work_date IN (${datePlaceholders})
         AND s.user_id IN (${userPlaceholders})
       ORDER BY s.user_id, s.work_date, s.started_at ASC`
    )
    .bind(...dates, ...userIds)
    .all<BranchUsageRow>();
  for (const row of results) {
    const key = `${row.user_id}|${row.work_date}`;
    const list = map.get(key) ?? [];
    if (!list.some((item) => item.branch_id === row.branch_id)) {
      list.push({ branch_id: row.branch_id, branch_name: row.branch_name });
    }
    map.set(key, list);
  }
  return map;
}

attendanceRoutes.get("/me", async (c) => {
  const user = c.get("user");
  const range = parseRange(c);
  if ("error" in range) return c.json({ error: range.error }, 400);

  const { results } = await c.env.DB.prepare(
    `SELECT d.id, d.user_id, d.work_date, d.check_in_at, d.check_out_at,
            d.first_branch_id, d.last_branch_id, d.status, d.status_source,
            d.note, d.total_minutes, d.checkout_source, d.needs_review,
            d.created_at, d.updated_at, d.updated_by,
            bf.name AS first_branch_name, bl.name AS last_branch_name
     FROM attendance_days d
     LEFT JOIN branches bf ON bf.id = d.first_branch_id
     LEFT JOIN branches bl ON bl.id = d.last_branch_id
     WHERE d.user_id = ? AND d.work_date >= ? AND d.work_date <= ?
     ORDER BY d.work_date DESC, d.id DESC
     LIMIT 400`
  )
    .bind(user.sub, range.from, range.to)
    .all<Omit<DayListRow, "user_name" | "user_username">>();

  const branchesByDay = await loadBranchesByDay(c.env.DB, results);
  const days = results.map((day) => ({
    ...day,
    branches: branchesByDay.get(`${day.user_id}|${day.work_date}`) ?? [],
  }));

  return c.json({ range, days });
});

attendanceRoutes.post("/heartbeat", async (c) => {
  const user = c.get("user");
  const row = await c.env.DB.prepare(
    "SELECT last_activity_at FROM auth_sessions WHERE id = ? AND ended_at IS NULL"
  )
    .bind(user.session_id)
    .first<{ last_activity_at: string | null }>();
  const result = await touchSessionActivity(
    c.env.DB,
    user.session_id,
    row?.last_activity_at ?? null
  );
  return c.json(result);
});

attendanceRoutes.get("/reports", requireOwner, async (c) => {
  const range = parseRange(c);
  if ("error" in range) return c.json({ error: range.error }, 400);

  const conditions = ["d.work_date >= ?", "d.work_date <= ?"];
  const binds: unknown[] = [range.from, range.to];

  const userIdRaw = c.req.query("user_id")?.trim() || "";
  if (userIdRaw) {
    const userId = positiveId(userIdRaw);
    if (!userId) return c.json({ error: "user_id tidak valid." }, 400);
    conditions.push("d.user_id = ?");
    binds.push(userId);
  }

  const statusRaw = c.req.query("status")?.trim() || "";
  if (statusRaw && statusRaw !== "all") {
    if (!isAttendanceStatus(statusRaw)) {
      return c.json({ error: "Status kehadiran tidak valid." }, 400);
    }
    conditions.push("d.status = ?");
    binds.push(statusRaw);
  }

  const branchIdRaw = c.req.query("branch_id")?.trim() || "";
  if (branchIdRaw && branchIdRaw !== "all") {
    const branchId = positiveId(branchIdRaw);
    if (!branchId) return c.json({ error: "branch_id tidak valid." }, 400);
    conditions.push(
      `EXISTS (
         SELECT 1 FROM attendance_sessions s
         WHERE s.user_id = d.user_id AND s.work_date = d.work_date
           AND s.branch_id = ? AND s.mode = 'cashier'
           AND s.counted_for_attendance = 1
       )`
    );
    binds.push(branchId);
  }

  const { results } = await c.env.DB.prepare(
    `SELECT d.id, d.user_id, d.work_date, d.check_in_at, d.check_out_at,
            d.first_branch_id, d.last_branch_id, d.status, d.status_source,
            d.note, d.total_minutes, d.checkout_source, d.needs_review,
            d.created_at, d.updated_at, d.updated_by,
            u.name AS user_name, u.username AS user_username,
            bf.name AS first_branch_name, bl.name AS last_branch_name
     FROM attendance_days d
     JOIN users u ON u.id = d.user_id
     LEFT JOIN branches bf ON bf.id = d.first_branch_id
     LEFT JOIN branches bl ON bl.id = d.last_branch_id
     WHERE ${conditions.join(" AND ")}
     ORDER BY d.work_date DESC, u.name ASC, d.id DESC
     LIMIT 1000`
  )
    .bind(...binds)
    .all<DayListRow>();

  const branchesByDay = await loadBranchesByDay(c.env.DB, results);
  const days = results.map((day) => ({
    ...day,
    branches: branchesByDay.get(`${day.user_id}|${day.work_date}`) ?? [],
  }));

  const summary: Record<AttendanceStatus, number> & {
    total_days: number;
    total_duration_minutes: number;
  } = {
    hadir: 0,
    terlambat: 0,
    izin: 0,
    sakit: 0,
    libur: 0,
    setengah_hari: 0,
    tidak_hadir: 0,
    total_days: days.length,
    total_duration_minutes: 0,
  };
  for (const day of days) {
    summary[day.status] += 1;
    summary.total_duration_minutes += Number(day.total_minutes) || 0;
  }

  return c.json({ range, summary, days });
});

attendanceRoutes.get("/days/:id", requireOwner, async (c) => {
  const id = positiveId(c.req.param("id"));
  if (!id) return c.json({ error: "ID kehadiran tidak valid." }, 400);

  const day = await c.env.DB.prepare(
    `SELECT d.*, u.name AS user_name, u.username AS user_username,
            bf.name AS first_branch_name, bl.name AS last_branch_name
     FROM attendance_days d
     JOIN users u ON u.id = d.user_id
     LEFT JOIN branches bf ON bf.id = d.first_branch_id
     LEFT JOIN branches bl ON bl.id = d.last_branch_id
     WHERE d.id = ?`
  )
    .bind(id)
    .first<DayListRow>();
  if (!day) return c.json({ error: "Data kehadiran tidak ditemukan." }, 404);

  const { results: sessions } = await c.env.DB.prepare(
    `SELECT s.id, s.auth_session_id, s.user_id, s.branch_id, b.name AS branch_name,
            s.work_date, s.mode, s.started_at, s.ended_at, s.end_reason,
            s.counted_for_attendance, s.created_at, s.updated_at
     FROM attendance_sessions s
     LEFT JOIN branches b ON b.id = s.branch_id
     WHERE s.work_date = ?
       AND (
         (s.mode = 'cashier' AND s.user_id = ?)
         OR (
           s.mode = 'owner_substitute'
           AND (
             EXISTS (
               SELECT 1
               FROM attendance_sessions cashier_session
               WHERE cashier_session.user_id = ?
                 AND cashier_session.work_date = ?
                 AND cashier_session.mode = 'cashier'
                 AND cashier_session.counted_for_attendance = 1
                 AND cashier_session.branch_id = s.branch_id
             )
             OR EXISTS (
               SELECT 1
               FROM cashier_absences a
               JOIN substitute_assignments sa ON sa.absence_id = a.id
               WHERE a.user_id = ?
                 AND a.absence_date = ?
                 AND sa.work_date = ?
                 AND sa.branch_id = s.branch_id
             )
           )
         )
       )
     ORDER BY s.started_at ASC, s.id ASC`
  )
    .bind(
      day.work_date,
      day.user_id,
      day.user_id,
      day.work_date,
      day.user_id,
      day.work_date,
      day.work_date
    )
    .all();

  const { results: edits } = await c.env.DB.prepare(
    `SELECT e.id, e.attendance_day_id, e.user_id, e.field, e.old_value,
            e.new_value, e.reason, e.edited_by, e.edited_at,
            u.name AS editor_name, u.username AS editor_username
     FROM attendance_edits e
     LEFT JOIN users u ON u.id = e.edited_by
     WHERE e.attendance_day_id = ?
     ORDER BY e.edited_at DESC, e.id DESC`
  )
    .bind(id)
    .all();

  return c.json({ day, sessions, edits });
});

attendanceRoutes.patch("/days/:id", requireOwner, async (c) => {
  const id = positiveId(c.req.param("id"));
  if (!id) return c.json({ error: "ID kehadiran tidak valid." }, 400);

  const body = await c.req
    .json<{
      status?: unknown;
      check_in_at?: unknown;
      check_out_at?: unknown;
      note?: unknown;
      reason?: unknown;
      user_id?: unknown;
      work_date?: unknown;
    }>()
    .catch(() => null);
  if (!body || typeof body !== "object") {
    return c.json({ error: "Body koreksi tidak valid." }, 400);
  }

  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (!reason) return c.json({ error: "Alasan koreksi wajib diisi." }, 400);
  if (reason.length > 500) {
    return c.json({ error: "Alasan koreksi maksimal 500 karakter." }, 400);
  }

  const hasStatus = body.status !== undefined;
  const hasCheckIn = body.check_in_at !== undefined;
  const hasCheckOut = body.check_out_at !== undefined;
  const hasNote = body.note !== undefined;
  if (!hasStatus && !hasCheckIn && !hasCheckOut && !hasNote) {
    return c.json({ error: "Tidak ada perubahan koreksi yang dikirim." }, 400);
  }

  const target = await c.env.DB.prepare(
    `SELECT d.*, u.username AS target_username
     FROM attendance_days d
     JOIN users u ON u.id = d.user_id
     WHERE d.id = ?`
  )
    .bind(id)
    .first<AttendanceDayRow & { target_username: string }>();
  if (!target) return c.json({ error: "Data kehadiran tidak ditemukan." }, 404);
  const { target_username: targetUsername, ...attendanceDay } = target;

  const changes: {
    status?: AttendanceStatus;
    check_in_at?: string | null;
    check_out_at?: string | null;
    note?: string;
  } = {};

  if (hasStatus) {
    if (!isAttendanceStatus(body.status)) {
      return c.json({ error: "Status kehadiran tidak valid." }, 400);
    }
    changes.status = body.status;
  }
  if (hasCheckIn) {
    if (body.check_in_at === null || body.check_in_at === "") {
      changes.check_in_at = null;
    } else {
      const normalized = normalizeIsoTimestamp(body.check_in_at);
      if (!normalized) {
        return c.json({ error: "Format check_in_at tidak valid." }, 400);
      }
      changes.check_in_at = normalized;
    }
  }
  if (hasCheckOut) {
    if (body.check_out_at === null || body.check_out_at === "") {
      changes.check_out_at = null;
    } else {
      const normalized = normalizeIsoTimestamp(body.check_out_at);
      if (!normalized) {
        return c.json({ error: "Format check_out_at tidak valid." }, 400);
      }
      changes.check_out_at = normalized;
    }
  }
  if (hasNote) {
    if (typeof body.note !== "string") {
      return c.json({ error: "Catatan tidak valid." }, 400);
    }
    if (body.note.length > 1000) {
      return c.json({ error: "Catatan maksimal 1000 karakter." }, 400);
    }
    changes.note = body.note;
  }

  try {
    const updated = await correctAttendanceDay(c.env.DB, {
      day: attendanceDay,
      targetUsername,
      actor: c.get("user"),
      changes,
      reason,
    });

    if (changes.status !== undefined && changes.status !== attendanceDay.status) {
      await syncAttendanceStatusLock(c.env.DB, c.get("user"), {
        userId: attendanceDay.user_id,
        targetUsername,
        workDate: attendanceDay.work_date,
        status: changes.status,
        reason,
      });
    }

    return c.json({ success: true, day: updated });
  } catch (error) {
    if (error instanceof Error && /sebelum jam masuk/.test(error.message)) {
      return c.json({ error: error.message }, 400);
    }
    throw error;
  }
});

attendanceRoutes.put("/status", requireOwner, async (c) => {
  const body = await c.req
    .json<{
      user_id?: unknown;
      work_date?: unknown;
      date?: unknown;
      status?: unknown;
      reason?: unknown;
      note?: unknown;
    }>()
    .catch(() => null);
  if (!body || typeof body !== "object") {
    return c.json({ error: "Body status tidak valid." }, 400);
  }

  const userId = positiveId(body.user_id);
  if (!userId) return c.json({ error: "user_id tidak valid." }, 400);
  const workDateRaw = body.work_date ?? body.date;
  if (!isValidDateKey(workDateRaw)) {
    return c.json({ error: "work_date harus berformat YYYY-MM-DD." }, 400);
  }
  if (!isAttendanceStatus(body.status)) {
    return c.json({ error: "Status kehadiran tidak valid." }, 400);
  }
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (!reason) return c.json({ error: "Alasan wajib diisi." }, 400);
  if (reason.length > 500) {
    return c.json({ error: "Alasan maksimal 500 karakter." }, 400);
  }

  const target = await c.env.DB.prepare(
    "SELECT id, username, role FROM users WHERE id = ?"
  )
    .bind(userId)
    .first<{ id: number; username: string; role: "owner" | "kasir" }>();
  if (!target || target.role !== "kasir") {
    return c.json({ error: "Kasir tidak ditemukan." }, 404);
  }

  const { day } = await applyAttendanceStatus(c.env.DB, c.get("user"), {
    userId: target.id,
    targetUsername: target.username,
    workDate: workDateRaw,
    status: body.status,
    reason,
  });

  return c.json({
    success: true,
    day,
  });
});

attendanceRoutes.get("/settings", requireOwner, async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT b.id AS branch_id, b.name AS branch_name, b.is_primary, b.is_active,
            COALESCE(s.work_start_time, ?) AS work_start_time,
            COALESCE(s.work_end_time, ?) AS work_end_time,
            COALESCE(s.late_tolerance_minutes, ?) AS late_tolerance_minutes,
            COALESCE(s.work_days_mask, ?) AS work_days_mask,
            s.updated_by, s.updated_at,
            u.username AS updated_by_username
     FROM branches b
     LEFT JOIN branch_work_settings s ON s.branch_id = b.id
     LEFT JOIN users u ON u.id = s.updated_by
     ORDER BY b.is_primary DESC, b.name ASC`
  )
    .bind(
      DEFAULT_BRANCH_WORK_SETTINGS.work_start_time,
      DEFAULT_BRANCH_WORK_SETTINGS.work_end_time,
      DEFAULT_BRANCH_WORK_SETTINGS.late_tolerance_minutes,
      DEFAULT_BRANCH_WORK_SETTINGS.work_days_mask
    )
    .all();
  return c.json({ settings: results });
});

attendanceRoutes.put("/settings/:branchId", requireOwner, async (c) => {
  const branchId = positiveId(c.req.param("branchId"));
  if (!branchId) return c.json({ error: "ID cabang tidak valid." }, 400);

  const branch = await c.env.DB.prepare(
    "SELECT id, name FROM branches WHERE id = ?"
  )
    .bind(branchId)
    .first<{ id: number; name: string }>();
  if (!branch) return c.json({ error: "Cabang tidak ditemukan." }, 404);

  const body = await c.req
    .json<{
      work_start_time?: unknown;
      work_end_time?: unknown;
      late_tolerance_minutes?: unknown;
      work_days_mask?: unknown;
    }>()
    .catch(() => null);
  if (!body || typeof body !== "object") {
    return c.json({ error: "Body pengaturan tidak valid." }, 400);
  }

  const current: BranchWorkSettings = await getBranchWorkSettings(
    c.env.DB,
    branchId
  );
  const workStartTime =
    body.work_start_time !== undefined
      ? body.work_start_time
      : current.work_start_time;
  const workEndTime =
    body.work_end_time !== undefined ? body.work_end_time : current.work_end_time;
  const toleranceRaw =
    body.late_tolerance_minutes !== undefined
      ? body.late_tolerance_minutes
      : current.late_tolerance_minutes;
  const maskRaw =
    body.work_days_mask !== undefined
      ? body.work_days_mask
      : current.work_days_mask;

  if (!isValidTimeHm(workStartTime) || !isValidTimeHm(workEndTime)) {
    return c.json({ error: "Format jam harus HH:MM." }, 400);
  }
  if (timeToMinutes(workStartTime) >= timeToMinutes(workEndTime)) {
    return c.json({ error: "Jam mulai harus sebelum jam selesai." }, 400);
  }
  const tolerance = parseInteger(toleranceRaw);
  if (tolerance === null || tolerance < 0 || tolerance > 180) {
    return c.json({ error: "Toleransi harus bilangan bulat 0-180 menit." }, 400);
  }
  const mask = parseInteger(maskRaw);
  if (mask === null || mask < 1 || mask > 127) {
    return c.json({ error: "work_days_mask harus bilangan bulat 1-127." }, 400);
  }

  const updated = await updateBranchWorkSettings(c.env.DB, c.get("user"), {
    branchId,
    branchName: branch.name,
    settings: {
      work_start_time: workStartTime,
      work_end_time: workEndTime,
      late_tolerance_minutes: tolerance,
      work_days_mask: mask,
    },
  });

  return c.json({
    success: true,
    settings: {
      ...updated,
      branch_id: branch.id,
      branch_name: branch.name,
    },
  });
});
