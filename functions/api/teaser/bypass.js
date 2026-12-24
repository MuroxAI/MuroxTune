import { json } from "../../_shared.js";

const DEFAULT_KEY_SHA256 = "145160a0bf2e66dbc49c3674343f450672fe639889f04e65ba5af2207d19223e";

async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function onRequestPost({ request, env }) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Ungültige Anfrage." }, 400);
  }

  const key = typeof body.key === "string" ? body.key.trim() : "";
  if (!key) {
    return json({ error: "Falscher Admin-Key." }, 401);
  }

  const matchesEnv =
    (env.TEASER_ADMIN_KEY && key === env.TEASER_ADMIN_KEY) ||
    (env.ADMIN_TOKEN && key === env.ADMIN_TOKEN);

  if (matchesEnv) {
    return json({ ok: true });
  }

  if (!env.TEASER_ADMIN_KEY && (await sha256Hex(key)) === DEFAULT_KEY_SHA256) {
    return json({ ok: true });
  }

  return json({ error: "Falscher Admin-Key." }, 401);
}
