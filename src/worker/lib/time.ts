const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

function toWibDate(date = new Date()): Date {
  return new Date(date.getTime() + WIB_OFFSET_MS);
}

export function nowWibIso(date = new Date()): string {
  const wib = toWibDate(date);
  return wib.toISOString().slice(0, 19) + "+07:00";
}

export function todayWibDate(date = new Date()): string {
  return toWibDate(date).toISOString().slice(0, 10);
}

export function addDaysWib(days: number, date = new Date()): string {
  const target = new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
  return todayWibDate(target);
}

export function invoiceDatePartWib(date = new Date()): string {
  return todayWibDate(date).replace(/-/g, "");
}
