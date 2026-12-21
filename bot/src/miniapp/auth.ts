// Validates Telegram.WebApp.initData, the signed launch data a Mini App sends.
// Telegram's bot-token method (core.telegram.org/bots/webapps, "Validating data
// received via the Mini App"):
//   data_check_string = every field except `hash`, as "key=value", sorted by key, joined by "\n"
//   secret_key        = HMAC_SHA256(key = "WebAppData", message = bot_token)
//   valid             = hex(HMAC_SHA256(key = secret_key, message = data_check_string)) == hash
// `signature` (Bot API 8.0+, for third-party Ed25519 checks) stays in the check string.

/** Telegram doesn't fix a window; 24 hours limits replay of leaked launch data. */
export const MAX_AGE_SECONDS = 24 * 60 * 60;
/** Tolerated clock difference for an auth_date slightly in the future. */
const FUTURE_SKEW_SECONDS = 5 * 60;

const enc = new TextEncoder();

async function hmac(key: ArrayBuffer | Uint8Array, message: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, enc.encode(message));
}

const toHex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** The data-check-string for raw initData, and its hash; null if malformed. */
export function checkString(raw: string): { dataCheckString: string; hash: string; fields: Map<string, string> } | null {
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(raw);
  } catch {
    return null;
  }
  const fields = new Map<string, string>();
  for (const [k, v] of params) {
    if (fields.has(k)) return null; // a repeated key is never sent by Telegram
    fields.set(k, v);
  }
  const hash = fields.get("hash");
  if (!hash) return null;
  const dataCheckString = [...fields]
    .filter(([k]) => k !== "hash")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
  return { dataCheckString, hash, fields };
}

/** Signs a data-check-string the way Telegram does (used by validation and tests). */
export async function signCheckString(dataCheckString: string, botToken: string): Promise<string> {
  const secret = await hmac(enc.encode("WebAppData"), botToken);
  return toHex(await hmac(secret, dataCheckString));
}

/**
 * Returns the Telegram user id when `raw` is genuine launch data for this bot,
 * at most 24 hours old, with a user. Otherwise null. `now` is in milliseconds.
 */
export async function validateInitData(
  raw: string,
  botToken: string,
  now = Date.now(),
): Promise<{ userId: number } | null> {
  if (!raw || !botToken || raw.length > 8192) return null;
  const parsed = checkString(raw);
  if (!parsed || !/^[0-9a-f]{64}$/i.test(parsed.hash)) return null;

  const expected = enc.encode(await signCheckString(parsed.dataCheckString, botToken));
  const given = enc.encode(parsed.hash.toLowerCase());
  if (expected.byteLength !== given.byteLength || !crypto.subtle.timingSafeEqual(expected, given)) return null;

  // Only now, with the signature checked, read the fields.
  const authDate = Number(parsed.fields.get("auth_date"));
  if (!Number.isInteger(authDate) || authDate <= 0) return null;
  const nowSec = Math.floor(now / 1000);
  if (nowSec - authDate > MAX_AGE_SECONDS || authDate - nowSec > FUTURE_SKEW_SECONDS) return null;

  let user: unknown;
  try {
    user = JSON.parse(parsed.fields.get("user") ?? "");
  } catch {
    return null;
  }
  const id = (user as { id?: unknown } | null)?.id;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) return null;
  return { userId: id };
}
