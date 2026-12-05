function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

async function hashToken(token) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest))
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function getWorker(request, env) {
  const cookie = request.headers.get("Cookie") || "";
  const match = cookie.match(/(?:^|;\s*)me_session=([a-f0-9]{64})(?:;|$)/);
  if (!match) return null;

  return env.DB.prepare(`
    SELECT users.id, users.role, users.status, users.security_status
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ?
      AND sessions.expires_at > ?
    LIMIT 1
  `).bind(await hashToken(match[1]), new Date().toISOString()).first();
}

// Ny Mpiasa ihany no mahazo mijery ny fangatahana fisintonam-bolany.
export async function onRequestGet({ request, env }) {
  try {
    const user = await getWorker(request, env);
    if (!user || user.status !== "active" || user.security_status !== "clear") {
      return json({ success: false, message: "Midira amin'ny kaonty mavitrika sy voamarina aloha." }, 401);
    }
    if (user.role !== "worker") {
      return json({ success: false, message: "Ny Mpiasa ihany no afaka mampiasa ity fizarana ity." }, 403);
    }

    const result = await env.DB.prepare(`
      SELECT id, amount_ariary, fee_ariary, method, phone_number,
             status, requested_at, processed_at
      FROM withdrawals
      WHERE user_id = ?
      ORDER BY id DESC
      LIMIT 30
    `).bind(user.id).all();

    const withdrawals = (result.results || []).map(item => ({
      ...item,
      amount_ariary: Number(item.amount_ariary),
      fee_ariary: Number(item.fee_ariary || 0),
      payout_ariary: Number(item.amount_ariary) - Number(item.fee_ariary || 0)
    }));

    return json({ success: true, withdrawals });
  } catch (error) {
    console.error("WORKER_WITHDRAWALS_READ_ERROR:", error);
    return json({ success: false, message: "Tsy afaka naka ny tantaran'ny fisintonam-bola." }, 500);
  }
}

// Tsy mbola misy rafitra fandoavana sy famerenam-bola voamarina.
 // Ajanona eto ny POST mba tsy hisy solde alaina na fangatahana hosoratana.
 export async function onRequestPost() {
   return json({
     success: false,
     withdrawals_disabled: true,
     message: "Mbola tsy misokatra ny fisintonam-bola. Tsy nisy vola nesorina tamin'ny kitapom-bolanao."
   }, 503);
 }
