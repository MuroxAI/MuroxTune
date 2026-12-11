import { hashText, isAdmin, json, normalizeCode } from "../../_shared.js";

function makeCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const hex = Array.from(bytes).map((byte) => byte.toString(16).padStart(2, "0").toUpperCase()).join("");
  return "MRX-" + hex.match(/.{1,4}/g).join("-");
}

export async function onRequestGet({ request, env }) {
  if (!isAdmin(request, env)) return json({ error: "Nicht autorisiert." }, 401);
  if (!env.LICENSE_DB) return json({ error: "Datenbank ist noch nicht eingerichtet." }, 503);
  const result = await env.LICENSE_DB.prepare(
    "SELECT substr(code_hash, 1, 12) AS id, duration_seconds, state, created_at, activated_at, expires_at FROM licenses ORDER BY created_at DESC LIMIT 100"
  ).all();
  return json({ licenses: result.results || [] });
}

export async function onRequestPost({ request, env }) {
  if (!isAdmin(request, env)) return json({ error: "Nicht autorisiert." }, 401);
  if (!env.LICENSE_DB) return json({ error: "Datenbank ist noch nicht eingerichtet." }, 503);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Ungültige Anfrage." }, 400);
  }

  if (body.action === "revoke") {
    const code = normalizeCode(body.code);
    if (!code || code.length > 100) return json({ error: "Lizenzcode fehlt." }, 400);
    const codeHash = await hashText(code);
    const result = await env.LICENSE_DB.prepare(
      "UPDATE licenses SET state = 'revoked', revoked_at = ? WHERE code_hash = ? AND state != 'revoked'"
    ).bind(Date.now(), codeHash).run();
    return json({ ok: true, changed: result.meta.changes || 0 });
  }

  if (body.action === "reset_device") {
    const code = normalizeCode(body.code);
    if (!code || code.length > 100) return json({ error: "Lizenzcode fehlt." }, 400);
    const codeHash = await hashText(code);
    const license = await env.LICENSE_DB.prepare(
      "SELECT state, expires_at, device_hash FROM licenses WHERE code_hash = ?"
    ).bind(codeHash).first();
    if (!license) return json({ error: "Lizenzcode wurde nicht gefunden." }, 404);
    if (license.state === "revoked") return json({ error: "Der Lizenzcode wurde widerrufen." }, 409);
    if (license.state === "expired" || (license.expires_at !== null && license.expires_at <= Date.now())) {
      await env.LICENSE_DB.prepare(
        "UPDATE licenses SET state = 'expired' WHERE code_hash = ? AND state = 'active'"
      ).bind(codeHash).run();
      return json({ error: "Die Lizenz ist abgelaufen." }, 409);
    }
    if (license.state !== "active") {
      return json({ error: "Der Lizenzcode wurde noch nicht aktiviert; es gibt keine Gerätebindung zurückzusetzen." }, 409);
    }
    const result = await env.LICENSE_DB.prepare(
      "UPDATE licenses SET device_hash = NULL WHERE code_hash = ? AND state = 'active' AND (expires_at IS NULL OR expires_at > ?)"
    ).bind(codeHash, Date.now()).run();
    return json({ ok: true, changed: result.meta.changes || 0 });
  }

  if (body.action === "reset_all_devices") {
    const result = await env.LICENSE_DB.prepare(
      "UPDATE licenses SET device_hash = NULL WHERE state = 'active'"
    ).run();
    return json({ ok: true, changed: result.meta.changes || 0 });
  }

  if (body.action === "delete_expired") {
    const now = Date.now();
    const result = await env.LICENSE_DB.prepare(
      "DELETE FROM licenses WHERE state = 'expired' OR (state = 'active' AND expires_at IS NOT NULL AND expires_at <= ?)"
    ).bind(now).run();
    return json({ ok: true, deleted: result.meta.changes || 0 });
  }

  if (body.action !== "create") return json({ error: "Unbekannte Aktion." }, 400);
  const hours = Number(body.hours);
  const quantity = Number(body.quantity);
  if (!Number.isFinite(hours) || hours < 0 || hours > 87600 || !Number.isInteger(quantity) || quantity < 1 || quantity > 25) {
    return json({ error: "Dauer oder Anzahl ist außerhalb des erlaubten Bereichs." }, 400);
  }

  const durationSeconds = Math.floor(hours * 3600);
  const createdAt = Date.now();
  const codes = [];
  const statements = [];
  for (let i = 0; i < quantity; i += 1) {
    const code = makeCode();
    codes.push(code);
    statements.push(
      env.LICENSE_DB.prepare(
        "INSERT INTO licenses (code_hash, duration_seconds, state, created_at) VALUES (?, ?, 'unused', ?)"
      ).bind(await hashText(code), durationSeconds, createdAt)
    );
  }

  try {
    await env.LICENSE_DB.batch(statements);
  } catch {
    return json({ error: "Codes konnten nicht gespeichert werden. Bitte erneut versuchen." }, 500);
  }
  return json({ ok: true, codes, durationSeconds });
}
