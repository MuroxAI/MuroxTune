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
  const existing = await env.LICENSE_DB.prepare(
    "SELECT code_hash, duration_seconds, state, activated_at, expires_at, device_hash FROM licenses WHERE code_hash = ?"
  ).bind(codeHash).first();

  if (!existing || existing.state === "revoked" || existing.state === "expired") {
    return json({ error: "Lizenzcode ist ungültig, abgelaufen oder gesperrt." }, 403);
  }

  if (existing.state === "unused") {
    const expiry = existing.duration_seconds === 0 ? null : now + existing.duration_seconds * 1000;
    await env.LICENSE_DB.prepare(
      "UPDATE licenses SET state = 'active', activated_at = ?, expires_at = ?, device_hash = ? WHERE code_hash = ? AND state = 'unused'"
    ).bind(now, expiry, deviceHash, codeHash).run();
  } else if (existing.state === "active" && existing.device_hash === null) {
    if (existing.expires_at !== null && existing.expires_at <= now) {
      await env.LICENSE_DB.prepare("UPDATE licenses SET state = 'expired' WHERE code_hash = ? AND state = 'active'").bind(codeHash).run();
      return json({ error: "Die Lizenz ist abgelaufen." }, 403);
    }
    await env.LICENSE_DB.prepare(
      "UPDATE licenses SET device_hash = ? WHERE code_hash = ? AND state = 'active' AND device_hash IS NULL"
    ).bind(deviceHash, codeHash).run();
  } else if (existing.state === "active" && deviceId.startsWith("SN:") && validDeviceId(body.previousDeviceId)) {
    const prevHash = await hashText(body.previousDeviceId);
    if (existing.device_hash === prevHash) {
      await env.LICENSE_DB.prepare(
        "UPDATE licenses SET device_hash = ? WHERE code_hash = ? AND state = 'active' AND device_hash = ?"
      ).bind(deviceHash, codeHash, prevHash).run();
    }
  }

  const license = await env.LICENSE_DB.prepare(
    "SELECT duration_seconds, state, activated_at, expires_at, device_hash FROM licenses WHERE code_hash = ?"
  ).bind(codeHash).first();

  if (!license || license.state !== "active" || license.device_hash !== deviceHash) {
    return json({ error: "Dieser Code wurde bereits auf einem anderen Gerät aktiviert." }, 409);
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
