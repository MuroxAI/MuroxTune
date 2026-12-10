import { hashText, json, normalizeCode, remainingSeconds, validDeviceId } from "../../_shared.js";

export async function onRequestPost({ request, env }) {
  if (!env.LICENSE_DB) return json({ error: "Lizenzdienst ist noch nicht eingerichtet." }, 503);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Ungültige Anfrage." }, 400);
  }

  const code = normalizeCode(body.code);
  const deviceId = body.deviceId;
  if (!code || code.length > 100 || !validDeviceId(deviceId)) {
    return json({ error: "Lizenzcode oder Gerätekennung fehlt." }, 400);
  }

  const codeHash = await hashText(code);
  const deviceHash = await hashText(deviceId);
  const now = Date.now();
  const license = await env.LICENSE_DB.prepare(
    "SELECT state, activated_at, expires_at, device_hash FROM licenses WHERE code_hash = ?"
  ).bind(codeHash).first();

  if (!license || license.state !== "active" || license.device_hash !== deviceHash) {
    return json({ error: "Lizenz ist nicht aktiv oder gehört zu einem anderen Gerät." }, 403);
  }
  if (license.expires_at !== null && license.expires_at <= now) {
    await env.LICENSE_DB.prepare("UPDATE licenses SET state = 'expired' WHERE code_hash = ?").bind(codeHash).run();
    return json({ error: "Die Lizenz ist abgelaufen." }, 403);
  }

  return json({
    ok: true,
    activatedAt: license.activated_at,
    expiresAt: license.expires_at,
    remainingSeconds: remainingSeconds(license.expires_at, now)
  });
}