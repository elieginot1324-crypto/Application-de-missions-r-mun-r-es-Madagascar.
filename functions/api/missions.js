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
export async function onRequestGet({ request, env }) {
  try {
    const user = await getUser(request, env);
    if (!user || user.status !== "active" || user.security_status !== "clear") return json({ success:false, message:"Midira amin'ny kaonty voamarina aloha." }, 401);
    let rows;
    if (user.role === "worker") {
      rows = await env.DB.prepare(`
        SELECT m.id, m.title, m.description, m.category, m.budget_ariary,
               m.workers_needed, m.status, m.created_at, u.full_name AS client_name,
               CAST(m.budget_ariary / m.workers_needed AS INTEGER) AS reward_per_worker
        FROM missions m JOIN users u ON u.id = m.client_id
        WHERE m.status = 'open'
          AND (SELECT COUNT(*) FROM submissions s
               WHERE s.mission_id = m.id AND s.status IN ('submitted','revision','approved')) < m.workers_needed
        ORDER BY m.created_at DESC LIMIT 100
      `).all();
    } else {
      return json({ success:false, message:"Ny Mpiasa ihany no mahazo mijery iraka misokatra. Ny Client dia mandefa fangatahana amin'ny Administrateur." }, 403);
    }
    return json({ success:true, missions: rows.results || [] });
  } catch (error) {
    console.error("MISSIONS_LIST_ERROR:", error);
    return json({ success:false, message:"Nisy olana tamin'ny fakana ny iraka." }, 500);
  }
}
export async function onRequestPost({ request, env }) {
  try {
    const user = await getUser(request, env);
    if (!user || user.status !== "active" || user.security_status !== "clear") {
      return json({ success:false, message:"Midira amin'ny kaonty mavitrika sy voamarina aloha." }, 401);
    }
    return json({
      success:false,
      message:"Tsy azo foronina mivantana intsony ny mission. Ny Client dia mandefa fangatahana asa amin'ny Administrateur MDG Earn; ny Administrateur ihany no manomana mission rehefa vita ny fifanarahana."
    }, 403);
  } catch (error) {
    console.error("MISSION_CREATE_BLOCKED_ERROR:", error);
    return json({ success:false, message:"Nisy olana tamin'ny fanamarinana ny fangatahana." }, 500);
  }
}
