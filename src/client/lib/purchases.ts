import type { PurchasePreview, PurchasePreviewLine } from "../types";

export function calculatePurchasePreview(
  lines: PurchasePreviewLine[],
  headerDiscount: number,
  freight: number,
  paidAmount: number
): PurchasePreview {
  const complete = lines.every((line) => line.unitPurchasePrice !== null);
  const grossLines = lines.map((line) =>
    line.unitPurchasePrice === null ? null : line.qty * line.unitPurchasePrice
  );
  const netBeforeHeader = lines.map((line, index) => {
    const gross = grossLines[index];
    return gross === null ? null : Math.max(0, gross - line.itemDiscount);
  });
  const weightedSubtotal = netBeforeHeader.reduce<number>(
    (total, amount) => total + (amount ?? 0),
    0
  );
  let lastPositiveWeight = -1;
  for (let index = 0; index < lines.length; index++) {
    if ((netBeforeHeader[index] ?? 0) > 0) lastPositiveWeight = index;
  }

  let remainingHeaderDiscount = headerDiscount;
  const previewLines = lines.map((line, index) => {
    const grossAmount = grossLines[index];
    const beforeHeader = netBeforeHeader[index];
    if (grossAmount === null || beforeHeader === null) {
      return {
        grossAmount,
        headerDiscountAllocation: null,
        netAmount: null,
        netCostPerBase: null,
      };
    }

    const allocation =
      index === lastPositiveWeight
        ? remainingHeaderDiscount
        : weightedSubtotal > 0
          ? (headerDiscount * beforeHeader) / weightedSubtotal
          : 0;
    remainingHeaderDiscount -= allocation;
    const netAmount = beforeHeader - allocation;
    return {
      grossAmount,
      headerDiscountAllocation: allocation,
      netAmount,
      netCostPerBase: line.baseQty > 0 ? netAmount / line.baseQty : null,
    };
  });

  const grossSubtotal = grossLines.reduce<number>((total, amount) => total + (amount ?? 0), 0);
  const itemDiscountTotal = lines.reduce<number>(
    (total, line) => total + line.itemDiscount,
    0
  );
  const netItemTotal = previewLines.reduce<number>(
    (total, line) => total + (line.netAmount ?? 0),
    0
  );
  const totalAmount = netItemTotal + freight;

  return {
    complete,
    grossSubtotal,
    itemDiscountTotal,
    headerDiscount,
    netItemTotal,
    freight,
    totalAmount,
    supplierDebt: Math.max(0, totalAmount - paidAmount),
    lines: previewLines,
  };
}
