import { json } from "../../_shared.js";

export async function onRequestPost({ request, env }) {
  const expected = env.TEASER_ADMIN_KEY || env.ADMIN_TOKEN;
  if (!expected) {
    return json({ error: "TEASER_ADMIN_KEY / ADMIN_TOKEN ist nicht in Cloudflare gesetzt." }, 503);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Ungültige Anfrage." }, 400);
  }

  const key = typeof body.key === "string" ? body.key.trim() : "";
  if (!key || key !== expected) {
    return json({ error: "Falscher Admin-Key." }, 401);
  }

  return json({ ok: true });
}
