const encoder = new TextEncoder();
export const AUTH_SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function fromHex(hex: string): Uint8Array {
  const len = hex.length / 2;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? encoder.encode(input) : input;
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(str: string): Uint8Array {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations: 100000,
      hash: "SHA-256",
    },
    keyMaterial,
    256
  );
  return `pbkdf2$100000$${toHex(salt)}$${toHex(new Uint8Array(derived))}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iterations = Number(parts[1]);
  const salt = fromHex(parts[2]);
  const expected = fromHex(parts[3]);

  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    expected.length * 8
  );
  const actual = new Uint8Array(derived);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) {
    diff |= actual[i] ^ expected[i];
  }
  return diff === 0;
}

export interface TokenPayload {
  sub: number;
  username: string;
  name: string;
  role: "owner" | "kasir";
  session_id: string;
  branch_id: number | null;
  mode: "normal" | "cashier" | "substitute";
  valid_for_date: string | null;
  exp: number;
}

export function jakartaDateKey(date = new Date()): string {
  const parts = new Map(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value])
  );
  const year = parts.get("year");
  const month = parts.get("month");
  const day = parts.get("day");
  if (!year || !month || !day) throw new Error("Gagal menentukan tanggal WIB.");
  return `${year}-${month}-${day}`;
}

async function getHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function signJwt(
  payload: Omit<TokenPayload, "exp">,
  secret: string,
  ttlSeconds = AUTH_SESSION_TTL_SECONDS
): Promise<string> {
  const fullPayload: TokenPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = base64UrlEncode(JSON.stringify(fullPayload));
  const data = `${header}.${body}`;
  const key = await getHmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(data));
  return `${data}.${base64UrlEncode(new Uint8Array(sig))}`;
}

export async function verifyJwt(
  token: string,
  secret: string,
  options: { allowExpired?: boolean } = {}
): Promise<TokenPayload | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const key = await getHmacKey(secret);
  let signature: Uint8Array;
  try {
    signature = base64UrlDecode(sig);
  } catch {
    return null;
  }
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    signature,
    encoder.encode(`${header}.${body}`)
  );
  if (!valid) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(body))) as Partial<TokenPayload>;
    if (
      !Number.isSafeInteger(payload.sub) ||
      typeof payload.username !== "string" ||
      typeof payload.name !== "string" ||
      (payload.role !== "owner" && payload.role !== "kasir") ||
      typeof payload.session_id !== "string" ||
      !payload.session_id ||
      (payload.branch_id !== null &&
        (typeof payload.branch_id !== "number" ||
          !Number.isSafeInteger(payload.branch_id) ||
          payload.branch_id <= 0)) ||
      (payload.mode !== "normal" && payload.mode !== "cashier" && payload.mode !== "substitute") ||
      (payload.valid_for_date !== null &&
        (typeof payload.valid_for_date !== "string" ||
          !/^\d{4}-\d{2}-\d{2}$/.test(payload.valid_for_date))) ||
      (payload.role === "kasir" && (payload.mode !== "cashier" || payload.branch_id === null)) ||
      (payload.role === "owner" &&
        ((payload.mode === "normal" &&
          (payload.branch_id !== null || payload.valid_for_date !== null)) ||
          (payload.mode === "substitute" &&
            (payload.branch_id === null || payload.valid_for_date === null)) ||
          payload.mode === "cashier")) ||
      !Number.isSafeInteger(payload.exp) ||
      !payload.exp ||
      (!options.allowExpired && payload.exp < Math.floor(Date.now() / 1000))
    ) {
      return null;
    }
    return payload as TokenPayload;
  } catch {
    return null;
  }
}
