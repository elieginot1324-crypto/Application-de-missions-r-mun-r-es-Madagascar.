function json(data, status = 200) {
  return Response.json(data, { status, headers: {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  }});
}

async function hashToken(token) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, "0")).join("");
}

async function getUser(request, env) {
  const cookie = request.headers.get("Cookie") || "";
  const match = cookie.match(/(?:^|;\s*)me_session=([a-f0-9]{64})(?:;|$)/);
  if (!match) return null;
  return env.DB.prepare(`
    SELECT users.id, users.full_name, users.role, users.status, users.security_status
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ? LIMIT 1
  `).bind(await hashToken(match[1]), new Date().toISOString()).first();
}

function canUseMessages(user) {
  return Boolean(user && user.status === "active" &&
    user.security_status === "clear" && ["admin", "client"].includes(user.role));
}

async function getActiveClient(env, clientId) {
  return env.DB.prepare(`
    SELECT id FROM users
    WHERE id = ? AND role = 'client' AND status = 'active'
      AND security_status = 'clear'
    LIMIT 1
  `).bind(clientId).first();
}

export async function onRequestGet({ request, env }) {
  try {
    const user = await getUser(request, env);
    if (!canUseMessages(user)) return json({ success:false, message:"Tsy nahazo alalana." }, 403);

    const url = new URL(request.url);
    if (user.role === "client") {
      const result = await env.DB.prepare(`
        SELECT id, sender_role, message, created_at, read_at
        FROM client_admin_messages WHERE client_id = ?
        ORDER BY id ASC LIMIT 300
      `).bind(user.id).all();
      return json({ success:true, messages:result.results || [] });
    }

    const rawClientId = url.searchParams.get("client_id");
    if (rawClientId !== null) {
      const clientId = Number(rawClientId);
      if (!Number.isSafeInteger(clientId) || clientId < 1) {
        return json({ success:false, message:"Tsy mety ny kaontin'ny Mpanjifa." }, 400);
      }
      const client = await env.DB.prepare(`
        SELECT id FROM users WHERE id = ? AND role = 'client' LIMIT 1
      `).bind(clientId).first();
      if (!client) return json({ success:false, message:"Tsy hita ny kaontin'ny Mpanjifa." }, 404);
      const result = await env.DB.prepare(`
        SELECT id, sender_role, message, created_at, read_at
        FROM client_admin_messages WHERE client_id = ?
        ORDER BY id ASC LIMIT 300
      `).bind(clientId).all();
      return json({ success:true, messages:result.results || [] });
    }

    const result = await env.DB.prepare(`
      SELECT u.id AS client_id, u.full_name AS client_name,
        (SELECT message FROM client_admin_messages m2 WHERE m2.client_id = u.id ORDER BY m2.id DESC LIMIT 1) AS last_message,
        (SELECT created_at FROM client_admin_messages m2 WHERE m2.client_id = u.id ORDER BY m2.id DESC LIMIT 1) AS last_message_at,
        (SELECT COUNT(*) FROM client_admin_messages m3
          WHERE m3.client_id = u.id AND m3.sender_role = 'client' AND m3.read_at IS NULL) AS unread_count
      FROM users u
      WHERE u.role = 'client' AND EXISTS (
        SELECT 1 FROM client_admin_messages m WHERE m.client_id = u.id
      )
      ORDER BY last_message_at DESC LIMIT 100
    `).all();
    return json({ success:true, conversations:result.results || [] });
  } catch (error) {
    console.error("CLIENT_ADMIN_MESSAGES_GET_ERROR:", error);
    return json({ success:false, message:"Tsy afaka naka ny hafatra." }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const user = await getUser(request, env);
    if (!canUseMessages(user)) return json({ success:false, message:"Tsy nahazo alalana." }, 403);

    const data = await request.json();
    const action = String(data.action || "send");

    if (action === "mark_read") {
      let clientId;
      let senderRole;
      if (user.role === "client") {
        clientId = user.id;
        senderRole = "admin";
      } else {
        clientId = Number(data.client_id);
        if (!Number.isSafeInteger(clientId) || clientId < 1) {
          return json({ success:false, message:"Safidio aloha ny Mpanjifa." }, 400);
        }
        const client = await env.DB.prepare(`
          SELECT id FROM users WHERE id = ? AND role = 'client' LIMIT 1
        `).bind(clientId).first();
        if (!client) return json({ success:false, message:"Tsy hita ny kaontin'ny Mpanjifa." }, 404);
        senderRole = "client";
      }
      await env.DB.prepare(`
        UPDATE client_admin_messages SET read_at = datetime('now')
        WHERE client_id = ? AND sender_role = ? AND read_at IS NULL
      `).bind(clientId, senderRole).run();
      return json({ success:true, message:"Voamarika fa novakiana." });
    }

    if (action !== "send") return json({ success:false, message:"Tsy fantatra ny hetsika." }, 400);
    const message = String(data.message || "").trim();
    if (!message || message.length > 3000) {
      return json({ success:false, message:"Ny hafatra dia tsy maintsy misy ary tsy mihoatra ny 3 000 tarehintsoratra." }, 400);
    }

    let clientId;
    if (user.role === "client") {
      clientId = user.id;
    } else {
      clientId = Number(data.client_id);
      if (!Number.isSafeInteger(clientId) || clientId < 1) {
        return json({ success:false, message:"Safidio aloha ny Mpanjifa." }, 400);
      }
      const client = await getActiveClient(env, clientId);
      if (!client) return json({ success:false, message:"Tsy misy na tsy mavitrika intsony io kaontin'ny Mpanjifa io." }, 404);
    }

    await env.DB.prepare(`
      INSERT INTO client_admin_messages (client_id, sender_user_id, sender_role, message)
      VALUES (?, ?, ?, ?)
    `).bind(clientId, user.id, user.role, message).run();

    return json({ success:true, message:"Voaray ary voatahiry ny hafatra." }, 201);
  } catch (error) {
    console.error("CLIENT_ADMIN_MESSAGES_POST_ERROR:", error);
    return json({ success:false, message:"Tsy voatahiry ny hafatra." }, 500);
  }
}
