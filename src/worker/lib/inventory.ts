export interface WeightedAverageCostInput {
  existingQty: number;
  existingAvgCost: number;
  incomingQty: number;
  incomingUnitCost: number;
}

export class InventoryError extends Error {
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = "InventoryError";
  }
}

export type InventoryGuardOperation =
  | "checkout_stock"
  | "manual_stock"
  | "credit_limit"
  | "void";

export function appendInventoryAtomicGuard(
  statements: D1PreparedStatement[],
  db: D1Database,
  operation: InventoryGuardOperation
): void {
  // Keep the insert adjacent to the guarded UPDATE so changes() refers to it.
  statements.push(
    db
      .prepare(
        "INSERT INTO inventory_atomic_guard (operation, rows_changed) VALUES (?, changes())"
      )
      .bind(operation),
    db.prepare("DELETE FROM inventory_atomic_guard WHERE operation = ?").bind(operation)
  );
}

export function isInventoryGuardError(error: unknown, code: string): boolean {
  return error instanceof Error && error.message.includes(code);
}

export function calculateWeightedAverageCost({
  existingQty,
  existingAvgCost,
  incomingQty,
  incomingUnitCost,
}: WeightedAverageCostInput): number {
  if (
    !Number.isFinite(existingQty) ||
    !Number.isFinite(existingAvgCost) ||
    !Number.isFinite(incomingQty) ||
    !Number.isFinite(incomingUnitCost)
  ) {
    throw new InventoryError("Kuantitas dan biaya harus berupa angka terbatas.");
  }
  if (existingAvgCost < 0 || incomingUnitCost < 0) {
    throw new InventoryError("Biaya HPP tidak boleh negatif.");
  }
  if (incomingQty <= 0) {
    throw new InventoryError("Kuantitas stok masuk harus lebih besar dari 0.");
  }
  if (existingQty <= 0) return incomingUnitCost;

  const totalQty = existingQty + incomingQty;
  const existingValue = existingQty * existingAvgCost;
  const incomingValue = incomingQty * incomingUnitCost;
  const weightedAverage = (existingValue + incomingValue) / totalQty;

  if (
    !Number.isFinite(totalQty) ||
    !Number.isFinite(existingValue) ||
    !Number.isFinite(incomingValue) ||
    !Number.isFinite(weightedAverage) ||
    weightedAverage < 0
  ) {
    throw new InventoryError("Hasil perhitungan HPP tidak valid.");
  }

  return weightedAverage;
}
