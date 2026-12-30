import { isValidDateKey } from "./attendance";
import { todayWibDate } from "./time";

export type SalaryType = "monthly" | "daily" | "per_shift";
export type PayrollAdjustmentType = "overtime" | "bonus" | "deduction";

export interface SalaryProfileRow {
  id: number;
  user_id: number;
  salary_type: SalaryType;
  monthly_salary: number | null;
  daily_rate: number | null;
  shift_rate: number | null;
  meal_allowance_per_day: number;
  transport_allowance_per_day: number;
  denominator_branch_id: number | null;
  effective_from: string;
  is_active: number;
  created_by: number | null;
  updated_by: number | null;
  created_at: string;
  updated_at: string;
}

export interface PayrollAdjustmentRow {
  id: number;
  payroll_id: number;
  adjustment_type: PayrollAdjustmentType;
  amount_rupiah: number;
  reason: string;
  created_by: number;
  created_at: string;
}

export class PayrollError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message);
    this.name = "PayrollError";
  }
}

interface PayrollUser {
  id: number;
  name: string;
  username: string;
  role: string;
  branch_id: number | null;
}

interface WorkSchedule {
  branch_id: number;
  branch_name: string;
  work_days_mask: number;
}

interface AttendanceRow {
  id: number;
  work_date: string;
  status: string;
  check_in_at: string | null;
}

interface Rational {
  numerator: bigint;
  denominator: bigint;
}

function gcd(left: bigint, right: bigint): bigint {
  let a = left < 0n ? -left : left;
  let b = right < 0n ? -right : right;
  while (b !== 0n) {
    const remainder = a % b;
    a = b;
    b = remainder;
  }
  return a || 1n;
}

function rational(numerator: bigint, denominator: bigint): Rational {
  if (denominator <= 0n) throw new Error("Invalid rational denominator");
  const divisor = gcd(numerator, denominator);
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}

function addRational(left: Rational, right: Rational): Rational {
  return rational(
    left.numerator * right.denominator + right.numerator * left.denominator,
    left.denominator * right.denominator
  );
}

function formatRational(value: Rational): string {
  const negative = value.numerator < 0n;
  const absolute = negative ? -value.numerator : value.numerator;
  const scaled = absolute * 100n;
  let cents = scaled / value.denominator;
  const remainder = scaled % value.denominator;
  if (remainder * 2n >= value.denominator) cents += 1n;
  const whole = cents / 100n;
  const fraction = String(cents % 100n).padStart(2, "0");
  return `${negative ? "-" : ""}${whole}.${fraction}`;
}

function floorRational(value: Rational): bigint {
  if (value.numerator < 0n) {
    throw new Error("Cannot floor a negative payroll component");
  }
  return value.numerator / value.denominator;
}

function roundToNearestHundred(value: Rational): bigint {
  if (value.numerator < 0n) {
    throw new PayrollError("Total payroll tidak boleh negatif.");
  }
  const hundred = 100n;
  return ((value.numerator + value.denominator * 50n) /
    (value.denominator * hundred)) * hundred;
}

function safeNumber(value: bigint, label: string): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) {
    throw new PayrollError(`${label} melebihi batas nominal rupiah yang didukung.`);
  }
  return result;
}

function periodBounds(period: string): { start: string; end: string } {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
    throw new PayrollError("Periode harus berformat YYYY-MM.");
  }
  const [yearText, monthText] = period.split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    start: `${period}-01`,
    end: `${period}-${String(lastDay).padStart(2, "0")}`,
  };
}

function dateKeysBetween(start: string, end: string): string[] {
  if (!isValidDateKey(start) || !isValidDateKey(end) || start > end) return [];
  const result: string[] = [];
  const cursor = new Date(`${start}T00:00:00.000Z`);
  const last = new Date(`${end}T00:00:00.000Z`);
  while (cursor <= last) {
    result.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return result;
}

function isScheduledWorkday(dateKey: string, workDaysMask: number): boolean {
  const weekday = new Date(`${dateKey}T00:00:00.000Z`).getUTCDay();
  const mondayFirstIndex = (weekday + 6) % 7;
  return (workDaysMask & (1 << mondayFirstIndex)) !== 0;
}

function weightHalfUnits(status: string, scheduledWorkday: boolean, salaryType: SalaryType): number {
  switch (status) {
    case "hadir":
    case "terlambat":
      return 2;
    case "setengah_hari":
      return 1;
    case "libur":
      return scheduledWorkday && salaryType === "monthly" ? 2 : 0;
    case "izin":
    case "sakit":
    case "tidak_hadir":
      return 0;
    default:
      throw new PayrollError(`Status kehadiran '${status}' tidak dikenali.`, 500);
  }
}

function weightLabel(halfUnits: number): string {
  return halfUnits % 2 === 0
    ? String(halfUnits / 2)
    : `${Math.floor(halfUnits / 2)}.5`;
}

function amountRationalForProfile(
  profile: SalaryProfileRow,
  weightHalfUnits: number,
  denominatorDays: number
): Rational {
  switch (profile.salary_type) {
    case "monthly":
      if (!profile.monthly_salary || denominatorDays <= 0) {
        throw new PayrollError("Profil bulanan atau denominator hari kerja tidak valid.");
      }
      return rational(
        BigInt(profile.monthly_salary) * BigInt(weightHalfUnits),
        BigInt(denominatorDays) * 2n
      );
    case "daily":
      if (!profile.daily_rate) throw new PayrollError("Tarif harian profil tidak valid.");
      return rational(
        BigInt(profile.daily_rate) * BigInt(weightHalfUnits),
        2n
      );
    case "per_shift":
      if (!profile.shift_rate) throw new PayrollError("Tarif per shift profil tidak valid.");
      return rational(
        BigInt(profile.shift_rate) * BigInt(weightHalfUnits),
        2n
      );
  }
}

export interface PayrollCalculation {
  user: Pick<PayrollUser, "id" | "name" | "username">;
  period: string;
  profile: SalaryProfileRow;
  profileSnapshot: Record<string, unknown>;
  summary: Record<string, unknown>;
  components: Record<string, unknown>;
  totalRupiah: number;
  isProvisional: boolean;
}

export async function calculatePayroll(
  db: D1Database,
  userId: number,
  period: string,
  adjustments: Pick<PayrollAdjustmentRow, "adjustment_type" | "amount_rupiah">[] = []
): Promise<PayrollCalculation> {
  const bounds = periodBounds(period);
  const user = await db
    .prepare(
      `SELECT id, name, username, role, branch_id
       FROM users WHERE id = ?`
    )
    .bind(userId)
    .first<PayrollUser>();
  if (!user || user.role !== "kasir") {
    throw new PayrollError("Kasir tidak ditemukan.", 404);
  }

  const profile = await db
    .prepare("SELECT * FROM salary_profiles WHERE user_id = ? AND is_active = 1")
    .bind(userId)
    .first<SalaryProfileRow>();
  if (!profile) {
    throw new PayrollError("Profil gaji aktif kasir belum tersedia.");
  }
  if (!isValidDateKey(profile.effective_from)) {
    throw new PayrollError("Tanggal efektif profil gaji tidak valid.", 500);
  }
  if (profile.effective_from > bounds.end) {
    throw new PayrollError("Profil gaji belum berlaku pada periode yang dipilih.");
  }

  const calculationStart = profile.effective_from > bounds.start
    ? profile.effective_from
    : bounds.start;
  const scheduleBranchId =
    profile.salary_type === "monthly"
      ? profile.denominator_branch_id
      : profile.denominator_branch_id ?? user.branch_id;
  if (!scheduleBranchId) {
    throw new PayrollError(
      profile.salary_type === "monthly"
        ? "Cabang denominator kasir belum ditentukan."
        : "Cabang jadwal kasir belum ditentukan."
    );
  }

  const schedule = await db
    .prepare(
      `SELECT b.id AS branch_id, b.name AS branch_name, s.work_days_mask
       FROM branches b
       JOIN branch_work_settings s ON s.branch_id = b.id
       WHERE b.id = ?`
    )
    .bind(scheduleBranchId)
    .first<WorkSchedule>();
  if (!schedule) {
    throw new PayrollError(
      profile.salary_type === "monthly"
        ? "Cabang denominator atau pengaturan hari kerjanya tidak tersedia."
        : "Cabang jadwal atau pengaturan hari kerjanya tidak tersedia."
    );
  }

  const dates = dateKeysBetween(calculationStart, bounds.end);
  const workDates = dates.filter((date) =>
    isScheduledWorkday(date, schedule.work_days_mask)
  );
  const denominatorDays =
    profile.salary_type === "monthly" ? workDates.length : 0;
  if (profile.salary_type === "monthly" && denominatorDays === 0) {
    throw new PayrollError("Tidak ada hari kerja wajib pada periode profil gaji.");
  }

  const { results: attendanceRows } = await db
    .prepare(
      `SELECT id, work_date, status, check_in_at
       FROM attendance_days
       WHERE user_id = ? AND work_date >= ? AND work_date <= ?
       ORDER BY work_date ASC`
    )
    .bind(userId, calculationStart, bounds.end)
    .all<AttendanceRow>();
  const attendanceByDate = new Map(
    attendanceRows.map((day) => [day.work_date, day])
  );

  const statusCounts: Record<string, number> = {
    hadir: 0,
    terlambat: 0,
    setengah_hari: 0,
    izin: 0,
    sakit: 0,
    libur: 0,
    tidak_hadir: 0,
  };
  let totalWeightHalfUnits = 0;
  let allowanceDays = 0;
  let scheduledRestDays = 0;
  let ownerCancelledWorkdays = 0;
  let holidayOutsideSchedule = 0;
  let workedRestDays = 0;
  let unrecordedWorkdays = 0;
  let futureRequiredWorkdays = 0;
  const today = todayWibDate();

  for (const date of dates) {
    const scheduledWorkday = isScheduledWorkday(date, schedule.work_days_mask);
    const attendance = attendanceByDate.get(date);
    if (scheduledWorkday) {
      if (profile.salary_type === "monthly") {
        const weight = attendance
          ? weightHalfUnits(attendance.status, true, profile.salary_type)
          : 0;
        totalWeightHalfUnits += weight;
      } else if (attendance) {
        totalWeightHalfUnits += weightHalfUnits(
          attendance.status,
          true,
          profile.salary_type
        );
      }
    } else {
      scheduledRestDays += 1;
      if (attendance) {
        totalWeightHalfUnits += weightHalfUnits(
          attendance.status,
          false,
          profile.salary_type
        );
      }
    }

    if (attendance) {
      if (!(attendance.status in statusCounts)) {
        throw new PayrollError(
          `Status kehadiran '${attendance.status}' tidak dikenali.`,
          500
        );
      }
      statusCounts[attendance.status] += 1;
      if (attendance.status === "libur") {
        if (scheduledWorkday) ownerCancelledWorkdays += 1;
        else holidayOutsideSchedule += 1;
      }
      if (
        !scheduledWorkday &&
        ["hadir", "terlambat", "setengah_hari"].includes(attendance.status)
      ) {
        workedRestDays += 1;
      }
      if (["hadir", "terlambat", "setengah_hari"].includes(attendance.status)) {
        allowanceDays += 1;
      }
    } else if (scheduledWorkday) {
      if (date < today) unrecordedWorkdays += 1;
      else if (date > today) futureRequiredWorkdays += 1;
    }
  }

  const mealAllowance = BigInt(profile.meal_allowance_per_day) * BigInt(allowanceDays);
  const transportAllowance =
    BigInt(profile.transport_allowance_per_day) * BigInt(allowanceDays);
  let overtime = 0n;
  let bonus = 0n;
  let deductions = 0n;
  for (const adjustment of adjustments) {
    const amount = BigInt(adjustment.amount_rupiah);
    if (adjustment.adjustment_type === "overtime") overtime += amount;
    else if (adjustment.adjustment_type === "bonus") bonus += amount;
    else if (adjustment.adjustment_type === "deduction") deductions += amount;
  }

  const salaryExact = amountRationalForProfile(
    profile,
    totalWeightHalfUnits,
    denominatorDays
  );
  let totalExact = addRational(salaryExact, rational(mealAllowance, 1n));
  totalExact = addRational(totalExact, rational(transportAllowance, 1n));
  totalExact = addRational(totalExact, rational(overtime, 1n));
  totalExact = addRational(totalExact, rational(bonus, 1n));
  totalExact = addRational(totalExact, rational(-deductions, 1n));
  if (totalExact.numerator < 0n) {
    throw new PayrollError("Potongan melebihi total gaji; payroll tidak boleh negatif.");
  }

  const salaryBaseRupiah = floorRational(salaryExact);
  const componentSum =
    salaryBaseRupiah +
    mealAllowance +
    transportAllowance +
    overtime +
    bonus -
    deductions;
  const totalRupiahBigInt = roundToNearestHundred(totalExact);
  const roundingAdjustment = totalRupiahBigInt - componentSum;
  const totalRupiah = safeNumber(totalRupiahBigInt, "Total payroll");

  const profileSnapshot = {
    profile_id: profile.id,
    salary_type: profile.salary_type,
    monthly_salary: profile.monthly_salary,
    daily_rate: profile.daily_rate,
    shift_rate: profile.shift_rate,
    meal_allowance_per_day: profile.meal_allowance_per_day,
    transport_allowance_per_day: profile.transport_allowance_per_day,
    denominator_branch_id: profile.denominator_branch_id,
    denominator_branch_name:
      profile.salary_type === "monthly" ? schedule.branch_name : null,
    schedule_branch_id: schedule.branch_id,
    schedule_branch_name: schedule.branch_name,
    work_days_mask: schedule.work_days_mask,
    effective_from: profile.effective_from,
  };
  const summary = {
    status_counts: statusCounts,
    total_weight_half_units: totalWeightHalfUnits,
    total_weight: weightLabel(totalWeightHalfUnits),
    allowance_days: allowanceDays,
    denominator_workdays:
      profile.salary_type === "monthly" ? denominatorDays : null,
    scheduled_workdays: workDates.length,
    libur_mingguan_terjadwal: scheduledRestDays,
    libur_diliburkan: ownerCancelledWorkdays,
    libur_di_luar_jadwal: holidayOutsideSchedule,
    kerja_hari_libur: workedRestDays,
    unrecorded_workdays: unrecordedWorkdays,
    future_required_workdays: futureRequiredWorkdays,
  };
  const components = {
    salary_base_rupiah: safeNumber(salaryBaseRupiah, "Komponen gaji pokok"),
    salary_base_exact: {
      numerator: String(salaryExact.numerator),
      denominator: String(salaryExact.denominator),
      display_rupiah: formatRational(salaryExact),
    },
    meal_allowance_rupiah: safeNumber(mealAllowance, "Uang makan"),
    transport_allowance_rupiah: safeNumber(transportAllowance, "Uang transport"),
    overtime_rupiah: safeNumber(overtime, "Lembur"),
    bonus_rupiah: safeNumber(bonus, "Bonus"),
    deductions_rupiah: safeNumber(deductions, "Potongan"),
    total_before_rounding_exact: {
      numerator: String(totalExact.numerator),
      denominator: String(totalExact.denominator),
      display_rupiah: formatRational(totalExact),
    },
    rounding_adjustment_rupiah: safeNumber(roundingAdjustment, "Selisih pembulatan"),
    total_rupiah: totalRupiah,
  };
  return {
    user: { id: user.id, name: user.name, username: user.username },
    period,
    profile,
    profileSnapshot,
    summary,
    components,
    totalRupiah,
    isProvisional: bounds.end >= today,
  };
}
