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
