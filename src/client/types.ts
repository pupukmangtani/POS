export type UserRole = "owner" | "kasir";
export type AuthMode = "normal" | "cashier" | "substitute";

export interface User {
  id: number;
  name: string;
  username: string;
  role: UserRole;
  is_active?: number;
  branch_id?: number | null;
  branch_name?: string | null;
  mode?: AuthMode;
  session_id?: string;
}

export interface Branch {
  id: number;
  name: string;
  address: string;
  phone: string;
  is_primary: number;
}

export interface BranchOption extends Branch {
  source?: "permanent" | "substitute";
}

export interface BranchPermission {
  branch_id: number;
  name: string;
  address: string;
  phone: string;
  is_primary: number;
}

export interface AuthSession {
  id: string;
  user_id: number;
  name: string;
  username: string;
  role: UserRole;
  branch_id: number | null;
  branch_name: string | null;
  mode: AuthMode;
  valid_for_date: string | null;
  started_at: string;
}

export interface CashierAbsence {
  id: number;
  user_id: number;
  cashier_name: string;
  cashier_username: string;
  absence_date: string;
  reason: string;
  marked_at: string;
  substitution_id: number | null;
  replacement_user_id: number | null;
  replacement_name: string | null;
  replacement_username: string | null;
  branch_id: number | null;
  branch_name: string | null;
  assigned_at: string | null;
}

export interface AuditLog {
  id: number;
  actor_user_id: number | null;
  actor_username: string;
  actor_role: UserRole;
  action: string;
  target_user_id: number | null;
  target_username: string | null;
  branch_id: number | null;
  session_id: string | null;
  details_json: string;
  created_at: string;
}

export interface Category {
  id: number;
  name: string;
}

export interface ProductUnit {
  id: number;
  product_id: number;
  unit_name: string;
  conversion_qty: number;
  sell_price: number;
}

export interface Product {
  id: number;
  category_id: number;
  category_name: string;
  name: string;
  sku: string;
  base_unit: string;
  stock_base: number;
  min_stock_base: number;
  cost_price_per_base?: number;
  image_url?: string;
  is_active: number;
  is_low_stock: boolean;
  units: ProductUnit[];
}

export interface Customer {
  id: number;
  name: string;
  phone: string;
  address: string;
  notes: string;
  credit_limit: number;
  total_debt: number;
  overdue_count?: number;
  nearest_due_date?: string | null;
}

export interface Transaction {
  id: number;
  invoice_no: string;
  user_id: number;
  cashier_name: string;
  customer_id: number | null;
  customer_name: string | null;
  customer_phone: string | null;
  customer_address?: string | null;
  subtotal: number;
  discount: number;
  total: number;
  paid_amount: number;
  payment_method: "tunai" | "qris" | "transfer" | "kasbon" | "dp_kasbon";
  status: "lunas" | "kasbon" | "void";
  due_date: string | null;
  notes: string;
  created_at: string;
}

export interface TransactionItem {
  id: number;
  product_id: number;
  product_name: string;
  unit_name: string;
  qty: number;
  conversion_qty: number;
  base_qty_deducted: number;
  unit_price: number;
  unit_cost?: number;
  subtotal: number;
}

export interface StoreSettings {
  store_name: string;
  store_tagline: string;
  store_address: string;
  store_phone: string;
  default_due_days: string;
}

export interface DashboardData {
  range: string;
  start_date: string;
  summary: {
    omzet: number;
    laba_kotor: number;
    jumlah_transaksi: number;
    total_piutang: number;
  };
  cashflow: {
    tunai: number;
    qris_transfer: number;
    pelunasan_kasbon: number;
    pengeluaran: number;
    arus_kas_bersih: number;
  };
  trend: Array<{ date: string; omzet: number; count: number }>;
  top_products: Array<{
    product_id: number;
    product_name: string;
    total_base_qty: number;
    base_unit: string;
    total_revenue: number;
  }>;
  low_stock: Array<{
    id: number;
    name: string;
    sku: string;
    base_unit: string;
    stock_base: number;
    min_stock_base: number;
    category_name: string;
  }>;
  overdue_kasbon: Array<{
    id: number;
    invoice_no: string;
    total: number;
    paid_amount: number;
    remaining: number;
    due_date: string;
    customer_name: string;
    customer_phone: string;
  }>;
}

export interface Expense {
  id: number;
  user_id: number;
  user_name: string;
  title: string;
  category: string;
  amount: number;
  notes: string;
  created_at: string;
  // Tahap 3E1: governance pengeluaran. Field sistem/riwayat hanya
  // dijamin ada pada response owner normal; response kasir/pengganti
  // tidak memuat purchase_id/payroll_id.
  expense_date?: string;
  receipt_url?: string | null;
  status?: "active" | "corrected" | "deleted";
  created_by?: number | null;
  edited_by?: number | null;
  updated_at?: string | null;
  replaces_id?: number | null;
  correction_reason?: string | null;
  corrected_by?: number | null;
  corrected_at?: string | null;
  deleted_by?: number | null;
  deleted_at?: string | null;
  delete_reason?: string | null;
  purchase_id?: number | null;
  payroll_id?: number | null;
}

export type PurchaseStatus = "pending" | "approved" | "rejected" | "cancelled";
export type PurchasePaymentMethod = "tunai" | "transfer" | "qris" | "utang_supplier";
export type PurchasePaymentStatus = "unpaid" | "partial" | "paid";

export interface PurchaseSummaryBase {
  id: number;
  purchase_code: string;
  branch_id: number;
  branch_name: string;
  supplier_id: number | null;
  supplier_name: string | null;
  requested_by: number;
  requested_by_name: string;
  requested_by_username: string;
  status: PurchaseStatus;
  notes: string;
  rejection_reason: string | null;
  reviewed_by: number | null;
  reviewer_name: string | null;
  reviewed_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface OwnerPurchaseSummary extends PurchaseSummaryBase {
  gross_subtotal: number | null;
  item_discount_total: number | null;
  header_discount: number | null;
  net_item_total: number | null;
  freight: number | null;
  total_amount: number | null;
  payment_method: PurchasePaymentMethod | null;
  paid_amount: number | null;
  supplier_debt: number | null;
  payment_status: PurchasePaymentStatus | null;
  due_date: string | null;
}

export interface SubmitterPurchaseSummary extends PurchaseSummaryBase {}

export interface PurchaseItemBase {
  id: number;
  product_id: number;
  product_name: string;
  unit_name: string;
  conversion_qty: number;
  qty: number;
  base_qty: number;
  position: number;
}

export interface OwnerPurchaseItem extends PurchaseItemBase {
  unit_purchase_price: number | null;
  item_discount: number;
  header_discount_allocation: number;
  net_amount: number | null;
  net_cost_per_base: number | null;
}

export interface SubmitterPurchaseItem extends PurchaseItemBase {}

export interface OwnerPurchaseDetail {
  purchase: OwnerPurchaseSummary;
  items: OwnerPurchaseItem[];
}

export interface SubmitterPurchaseDetail {
  purchase: SubmitterPurchaseSummary;
  items: SubmitterPurchaseItem[];
}

export interface OwnerSupplier {
  id: number;
  name: string;
  phone: string;
  address: string;
  is_active: number;
  total_debt: number;
  created_at?: string;
  updated_at?: string;
}

export interface SupplierOption {
  id: number;
  name: string;
  phone: string;
  address: string;
  is_active: number;
  created_at?: string;
  updated_at?: string;
}

export interface PurchaseProductOption {
  id: number;
  name: string;
  sku: string;
  base_unit: string;
  stock_base: number;
  is_active: number;
  units: PurchaseUnitOption[];
}

export interface PurchaseUnitOption {
  id: number;
  unit_name: string;
  conversion_qty: number;
}

export interface PurchasePreviewLine {
  qty: number;
  baseQty: number;
  unitPurchasePrice: number | null;
  itemDiscount: number;
}

export interface PurchasePreview {
  complete: boolean;
  grossSubtotal: number;
  itemDiscountTotal: number;
  headerDiscount: number;
  netItemTotal: number;
  freight: number;
  totalAmount: number;
  supplierDebt: number;
  lines: Array<{
    grossAmount: number | null;
    headerDiscountAllocation: number | null;
    netAmount: number | null;
    netCostPerBase: number | null;
  }>;
}

export type ApprovalRequestType =
  | "stock_purchase"
  | "stock_adjustment"
  | "price_change"
  | "new_product"
  | "new_category"
  | "general";

export type ApprovalStatus = "pending" | "approved" | "rejected" | "cancelled";

export interface NotificationItem {
  id: number;
  recipient_user_id: number | null;
  recipient_role: UserRole;
  branch_id: number | null;
  branch_name: string | null;
  type: string;
  title: string;
  message: string;
  reference_type: string | null;
  reference_id: string | null;
  read_at: string | null;
  created_at: string;
}

export interface ApprovalRequest {
  id: number;
  request_type: ApprovalRequestType;
  status: ApprovalStatus;
  branch_id: number | null;
  branch_name: string | null;
  requested_by: number;
  requested_by_name: string;
  requested_by_username: string;
  title: string;
  summary: string;
  payload_json: string;
  decided_by: number | null;
  decided_by_name: string | null;
  decision_reason: string | null;
  decided_at: string | null;
  created_at: string;
  updated_at: string;
}

export type AttendanceStatus =
  | "hadir"
  | "terlambat"
  | "izin"
  | "sakit"
  | "libur"
  | "setengah_hari"
  | "tidak_hadir";

export type AttendanceCheckoutSource =
  | "logout"
  | "force_logout"
  | "last_activity"
  | "owner_correction"
  | "midnight";

export interface AttendanceBranchUsage {
  branch_id: number | null;
  branch_name: string | null;
}

export interface AttendanceDay {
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
  checkout_source: AttendanceCheckoutSource | null;
  needs_review: number;
  created_at: string;
  updated_at: string;
  updated_by: number | null;
  first_branch_name?: string | null;
  last_branch_name?: string | null;
  user_name?: string;
  user_username?: string;
}

export interface AttendanceReportDay extends AttendanceDay {
  user_name: string;
  user_username: string;
  branches: AttendanceBranchUsage[];
}

export interface AttendanceMyDay extends AttendanceDay {
  branches: AttendanceBranchUsage[];
}

export interface AttendanceSummary extends Record<AttendanceStatus, number> {
  total_days: number;
  total_duration_minutes: number;
}

export interface AttendanceSegment {
  id: number;
  auth_session_id: string | null;
  user_id: number;
  branch_id: number | null;
  branch_name: string | null;
  work_date: string;
  mode: "cashier" | "owner_substitute";
  started_at: string;
  ended_at: string | null;
  end_reason: string | null;
  counted_for_attendance: number;
}

export interface AttendanceEdit {
  id: number;
  attendance_day_id: number;
  user_id: number;
  field: string;
  old_value: string | null;
  new_value: string | null;
  reason: string;
  edited_by: number | null;
  edited_at: string;
  editor_name: string | null;
  editor_username: string | null;
}

export interface AttendanceDayDetail {
  day: AttendanceDay & {
    user_name: string;
    user_username: string;
    first_branch_name: string | null;
    last_branch_name: string | null;
    branches?: AttendanceBranchUsage[];
  };
  sessions: AttendanceSegment[];
  edits: AttendanceEdit[];
}

export interface BranchWorkSettingsItem {
  branch_id: number;
  branch_name: string;
  is_primary: number;
  is_active: number;
  work_start_time: string;
  work_end_time: string;
  late_tolerance_minutes: number;
  work_days_mask: number;
  updated_by: number | null;
  updated_at: string | null;
  updated_by_username: string | null;
}

export type SalaryType = "monthly" | "daily" | "per_shift";
export type PayrollStatus = "draft" | "paid";
export type PayrollAdjustmentType = "overtime" | "bonus" | "deduction";

export interface SalaryProfileListItem {
  user_id: number;
  user_name: string;
  username: string;
  user_is_active: number;
  cashier_branch_id: number | null;
  id: number | null;
  salary_type: SalaryType | null;
  monthly_salary: number | null;
  daily_rate: number | null;
  shift_rate: number | null;
  meal_allowance_per_day: number | null;
  transport_allowance_per_day: number | null;
  denominator_branch_id: number | null;
  denominator_branch_name: string | null;
  effective_from: string | null;
  is_active: number | null;
  created_by: number | null;
  updated_by: number | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface PayrollProfileSnapshot {
  profile_id: number;
  salary_type: SalaryType;
  monthly_salary: number | null;
  daily_rate: number | null;
  shift_rate: number | null;
  meal_allowance_per_day: number;
  transport_allowance_per_day: number;
  denominator_branch_id: number | null;
  denominator_branch_name: string | null;
  schedule_branch_id: number;
  schedule_branch_name: string;
  work_days_mask: number;
  effective_from: string;
}

export interface PayrollSummary {
  status_counts: Record<AttendanceStatus, number>;
  total_weight_half_units: number;
  total_weight: string;
  allowance_days: number;
  denominator_workdays: number | null;
  scheduled_workdays: number;
  libur_mingguan_terjadwal: number;
  libur_diliburkan: number;
  libur_di_luar_jadwal: number;
  kerja_hari_libur: number;
  unrecorded_workdays: number;
  future_required_workdays: number;
}

export interface PayrollExactAmount {
  numerator: string;
  denominator: string;
  display_rupiah: string;
}

export interface PayrollComponents {
  salary_base_rupiah: number;
  salary_base_exact: PayrollExactAmount;
  meal_allowance_rupiah: number;
  transport_allowance_rupiah: number;
  overtime_rupiah: number;
  bonus_rupiah: number;
  deductions_rupiah: number;
  total_before_rounding_exact: PayrollExactAmount;
  rounding_adjustment_rupiah: number;
  total_rupiah: number;
}

export interface PayrollAdjustment {
  id: number;
  payroll_id?: number;
  adjustment_type: PayrollAdjustmentType;
  amount_rupiah: number;
  reason: string;
  created_by?: number;
  created_at?: string;
}

export interface PayrollSnapshot {
  user: Pick<User, "id" | "name" | "username">;
  period: string;
  profile: PayrollProfileSnapshot;
  summary: PayrollSummary;
  components: PayrollComponents;
  adjustments: PayrollAdjustment[];
  total_rupiah: number;
  is_provisional: boolean;
}

export interface Payroll {
  id: number;
  user_id: number;
  user_name: string;
  user_username: string;
  period: string;
  status: PayrollStatus;
  profile: PayrollProfileSnapshot;
  summary: PayrollSummary;
  components: PayrollComponents;
  total_rupiah: number;
  is_provisional: boolean;
  paid_at: string | null;
  paid_by: number | null;
  payment_branch_id: number | null;
  payment_branch_name: string | null;
  snapshot: PayrollSnapshot | null;
  adjustments: PayrollAdjustment[];
  created_at: string;
  updated_at: string;
}

export interface PayrollPreview {
  user: Pick<User, "id" | "name" | "username">;
  period: string;
  profile: PayrollProfileSnapshot;
  summary: PayrollSummary;
  components: PayrollComponents;
  total_rupiah: number;
  provisional: boolean;
}

export interface SalaryProfileInput {
  salary_type: SalaryType;
  monthly_salary: number | null;
  daily_rate: number | null;
  shift_rate: number | null;
  meal_allowance_per_day: number;
  transport_allowance_per_day: number;
  denominator_branch_id: number | null;
  effective_from: string;
  is_active: boolean;
}
