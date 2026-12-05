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
    if (user.role !== "worker") {
      return json({ success:false, message:"Ny Mpiasa ihany no mahazo mijery iraka." }, 403);
    }
    // Ajanona aloha ny lisitra mandra-pisy fanamarinana famatsiam-bola
    // sy karama voafaritra ho an'ny Worker. Tsy tokony hisy asa tsy azo antoka hiseho.
    return json({
      success: true,
      temporarily_unavailable: true,
      missions: [],
      message: "Mbola tsy misokatra ny iraka. Miandry ny rafitra fanamarinana ny famatsiam-bola sy ny valisoa izahay mba hiarovana ny Mpiasa."
    });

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
