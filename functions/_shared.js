export function json(data, status) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

export async function hashText(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function validDeviceId(value) {
  return typeof value === "string" && /^[a-z0-9-]{16,64}$/i.test(value.trim());
}

export function normalizeCode(value) {
  return typeof value === "string" ? value.trim().toUpperCase().replace(/\s+/g, "") : "";
}

export function isAdmin(request, env) {
  const expected = env.ADMIN_TOKEN;
  const received = request.headers.get("Authorization") || "";
  return Boolean(expected && received === "Bearer " + expected);
}

export function remainingSeconds(expiresAt, now) {
  if (expiresAt === null || expiresAt === undefined) return null;
  return Math.max(0, Math.ceil((expiresAt - now) / 1000));
}