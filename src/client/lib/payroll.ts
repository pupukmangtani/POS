import { apiFetch } from "./api";
import type {
  Payroll,
  PayrollAdjustment,
  PayrollAdjustmentType,
  PayrollPreview,
  PayrollStatus,
  SalaryProfileInput,
  SalaryProfileListItem,
} from "../types";

export async function fetchSalaryProfiles(): Promise<SalaryProfileListItem[]> {
  const response = await apiFetch<{ profiles: SalaryProfileListItem[] }>(
    "/api/payroll/profiles"
  );
  return response.profiles;
}

export async function saveSalaryProfile(
  userId: number,
  profile: SalaryProfileInput
): Promise<SalaryProfileListItem> {
  const response = await apiFetch<{ profile: SalaryProfileListItem }>(
    `/api/payroll/profiles/${userId}`,
    { method: "PUT", body: JSON.stringify(profile) }
  );
  return response.profile;
}

export async function fetchPayrollPreview(
  userId: number,
  period: string
): Promise<PayrollPreview> {
  const params = new URLSearchParams({ user_id: String(userId), period });
  const response = await apiFetch<{ preview: PayrollPreview }>(
    `/api/payroll/preview?${params.toString()}`
  );
  return response.preview;
}

export async function fetchPayrolls(filters: {
  period?: string;
  userId?: string;
  status?: PayrollStatus | "all";
}): Promise<Payroll[]> {
  const params = new URLSearchParams();
  if (filters.period) params.set("period", filters.period);
  if (filters.userId) params.set("user_id", filters.userId);
  if (filters.status && filters.status !== "all") params.set("status", filters.status);
  const query = params.size > 0 ? `?${params.toString()}` : "";
  const response = await apiFetch<{ payrolls: Payroll[] }>(`/api/payroll${query}`);
  return response.payrolls;
}

export async function fetchPayroll(payrollId: number): Promise<Payroll> {
  const response = await apiFetch<{ payroll: Payroll }>(`/api/payroll/${payrollId}`);
  return response.payroll;
}

export async function createPayrollDraft(
  userId: number,
  period: string
): Promise<{ id: number; status: "draft"; total_rupiah: number }> {
  return apiFetch("/api/payroll", {
    method: "POST",
    body: JSON.stringify({ user_id: userId, period }),
  });
}

export async function recalculatePayroll(payrollId: number): Promise<Payroll> {
  const response = await apiFetch<{ success: boolean; payroll: Payroll }>(
    `/api/payroll/${payrollId}/recalculate`,
    { method: "POST" }
  );
  return response.payroll;
}

export async function addPayrollAdjustment(
  payrollId: number,
  adjustment: Pick<PayrollAdjustment, "adjustment_type" | "amount_rupiah" | "reason">
): Promise<Payroll> {
  const response = await apiFetch<{ success: boolean; payroll: Payroll }>(
    `/api/payroll/${payrollId}/adjustments`,
    { method: "POST", body: JSON.stringify(adjustment) }
  );
  return response.payroll;
}

export async function deletePayrollAdjustment(
  payrollId: number,
  adjustmentId: number
): Promise<Payroll> {
  const response = await apiFetch<{ success: boolean; payroll: Payroll }>(
    `/api/payroll/${payrollId}/adjustments/${adjustmentId}`,
    { method: "DELETE" }
  );
  return response.payroll;
}

export async function payPayroll(
  payrollId: number,
  branchId: number
): Promise<Payroll> {
  const response = await apiFetch<{ success: boolean; payroll: Payroll }>(
    `/api/payroll/${payrollId}/pay`,
    { method: "POST", body: JSON.stringify({ branch_id: branchId }) }
  );
  return response.payroll;
}

export async function fetchMyPayrolls(): Promise<Payroll[]> {
  const response = await apiFetch<{ payrolls: Payroll[] }>("/api/payroll/me");
  return response.payrolls;
}

export async function fetchMyPayroll(payrollId: number): Promise<Payroll> {
  const response = await apiFetch<{ payroll: Payroll }>(
    `/api/payroll/me/${payrollId}`
  );
  return response.payroll;
}

export function formatPayrollPeriod(period: string): string {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return period;
  const date = new Date(`${period}-01T00:00:00+07:00`);
  return new Intl.DateTimeFormat("id-ID", {
    month: "long",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  }).format(date);
}

export function formatSalaryType(type: string | null | undefined): string {
  switch (type) {
    case "monthly":
      return "Bulanan";
    case "daily":
      return "Harian";
    case "per_shift":
      return "Per Shift";
    default:
      return "Belum diatur";
  }
}

export function formatAdjustmentType(type: PayrollAdjustmentType): string {
  switch (type) {
    case "overtime":
      return "Lembur";
    case "bonus":
      return "Bonus";
    case "deduction":
      return "Potongan";
  }
}

export function formatPayrollStatus(status: PayrollStatus): string {
  return status === "paid" ? "Dibayar" : "Draft";
}

export function formatMoneyInput(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (!digits) return "";
  const amount = Number(digits);
  return Number.isSafeInteger(amount) ? amount.toLocaleString("id-ID") : digits;
}

export function parseMoneyInput(value: string): number | null {
  const digits = value.replace(/\D/g, "");
  if (!digits) return null;
  const amount = Number(digits);
  return Number.isSafeInteger(amount) ? amount : null;
}
