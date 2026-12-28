import { json } from "../_shared.js";

const MAX_ACTIVE = 10;
const SESSION_TTL_MS = 45000;

function getMemStore() {
  if (!globalThis.__muroxQueueMap) {
    globalThis.__muroxQueueMap = new Map();
  }
  return globalThis.__muroxQueueMap;
}

async function ensureTable(db) {
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS queue_sessions (session_id TEXT PRIMARY KEY, joined_at INTEGER NOT NULL, last_seen INTEGER NOT NULL)"
    )
    .run();
}

export async function onRequestPost({ request, env }) {
  let body = {};
  try {
    body = await request.json();
  } catch {
    return json({ error: "Ungültige Anfrage." }, 400);
  }

  const action = String(body.action || "join");
  const sessionId = String(body.sessionId || "").trim();
  if (!sessionId || sessionId.length > 100) {
    return json({ error: "Ungültige Session-ID." }, 400);
  }

  const now = Date.now();
  const cutoff = now - SESSION_TTL_MS;

  if (env.LICENSE_DB) {
    try {
      await ensureTable(env.LICENSE_DB);
      await env.LICENSE_DB.prepare("DELETE FROM queue_sessions WHERE last_seen < ?").bind(cutoff).run();

      if (action === "leave") {
        await env.LICENSE_DB.prepare("DELETE FROM queue_sessions WHERE session_id = ?").bind(sessionId).run();
        return json({ ok: true, left: true });
      }

      const existing = await env.LICENSE_DB.prepare(
        "SELECT session_id, joined_at FROM queue_sessions WHERE session_id = ?"
      )
        .bind(sessionId)
        .first();

      if (existing) {
        await env.LICENSE_DB.prepare("UPDATE queue_sessions SET last_seen = ? WHERE session_id = ?")
          .bind(now, sessionId)
          .run();
      } else {
        await env.LICENSE_DB.prepare(
          "INSERT INTO queue_sessions (session_id, joined_at, last_seen) VALUES (?, ?, ?)"
        )
          .bind(sessionId, now, now)
          .run();
      }

      const rows = await env.LICENSE_DB.prepare(
        "SELECT session_id FROM queue_sessions ORDER BY joined_at ASC, session_id ASC"
      ).all();
      const list = (rows && rows.results) || [];
      const index = list.findIndex((r) => r.session_id === sessionId);
      const position = index >= 0 ? index + 1 : list.length;
      const allowed = position <= MAX_ACTIVE;

      return json({
        ok: true,
        allowed,
        position,
        queueAhead: Math.max(0, position - MAX_ACTIVE),
        activeCount: Math.min(list.length, MAX_ACTIVE),
        totalWaiting: Math.max(0, list.length - MAX_ACTIVE),
        maxActive: MAX_ACTIVE,
      });
    } catch {
      // Fallback to in-memory if D1 table creation/query fails
    }
  }

  const mem = getMemStore();
  for (const [id, entry] of mem.entries()) {
    if (entry.lastSeen < cutoff) mem.delete(id);
  }
  if (action === "leave") {
    mem.delete(sessionId);
    return json({ ok: true, left: true });
  }
  const prev = mem.get(sessionId);
  mem.set(sessionId, { joinedAt: prev ? prev.joinedAt : now, lastSeen: now });
  const ordered = [...mem.entries()].sort((a, b) => a[1].joinedAt - b[1].joinedAt);
  const idx = ordered.findIndex(([id]) => id === sessionId);
  const position = idx >= 0 ? idx + 1 : ordered.length;
  return json({
    ok: true,
    allowed: position <= MAX_ACTIVE,
    position,
    queueAhead: Math.max(0, position - MAX_ACTIVE),
    activeCount: Math.min(ordered.length, MAX_ACTIVE),
    totalWaiting: Math.max(0, ordered.length - MAX_ACTIVE),
    maxActive: MAX_ACTIVE,
  });
}
