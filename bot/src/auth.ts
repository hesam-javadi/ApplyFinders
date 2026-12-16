/** Constant-time check of "Authorization: Bearer <secret>". */
export async function bearerMatches(request: Request, secret: string): Promise<boolean> {
  const given = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const enc = new TextEncoder();
  const a = enc.encode(given);
  const b = enc.encode(secret);
  if (a.byteLength !== b.byteLength) return false;
  return crypto.subtle.timingSafeEqual(a, b);
}
