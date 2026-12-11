function json(data,status=200){return Response.json(data,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});}
async function hashToken(token){const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token));return Array.from(new Uint8Array(digest)).map(b=>b.toString(16).padStart(2,"0")).join("");}
async function getUser(request,env){const cookie=request.headers.get("Cookie")||"",match=cookie.match(/(?:^|;\\s*)me_session=([a-f0-9]{64})(?:;|$)/);if(!match)return null;return env.DB.prepare("SELECT u.id,u.role,u.status,u.security_status FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? LIMIT 1").bind(await hashToken(match[1]),new Date().toISOString()).first();}
function makeCode(){return Array.from(crypto.getRandomValues(new Uint8Array(8))).map(b=>b.toString(16).padStart(2,"0")).join("").toUpperCase();}
export async function onRequestGet({request,env}){
 try{
  const user=await getUser(request,env);if(!user||user.status!=="active"||user.security_status!=="clear")return json({success:false,message:"Midira amin'ny kaonty mavitrika sy voamarina aloha."},401);
  if(user.role!=="worker")return json({success:false,message:"Ny Mpiasa ihany no mahazo rohy fanasana."},403);
  let row=await env.DB.prepare("SELECT referral_code FROM users WHERE id=?").bind(user.id).first();
  for(let i=0;(!row||!row.referral_code)&&i<4;i++){const code=makeCode();try{await env.DB.prepare("UPDATE users SET referral_code=? WHERE id=? AND referral_code IS NULL").bind(code,user.id).run();}catch(e){if(!String(e?.message||"").includes("UNIQUE"))throw e;}row=await env.DB.prepare("SELECT referral_code FROM users WHERE id=?").bind(user.id).first();}
  if(!row?.referral_code)return json({success:false,message:"Tsy afaka namorona kaody fanasana. Avereno andramana."},503);
  const stats=await env.DB.prepare("SELECT COUNT(*) AS total,SUM(CASE WHEN status IN ('pending','verified') THEN 1 ELSE 0 END) AS pending,SUM(CASE WHEN status='paid' THEN 1 ELSE 0 END) AS paid FROM referrals WHERE referrer_id=?").bind(user.id).first();
  const origin=new URL(request.url).origin;return json({success:true,referral_code:row.referral_code,referral_url:origin+"/?ref="+encodeURIComponent(row.referral_code),stats:{total:Number(stats?.total||0),pending:Number(stats?.pending||0),paid:Number(stats?.paid||0)}});
 }catch(e){console.error("REFERRAL_GET_ERROR:",e);return json({success:false,message:"Nisy olana tamin'ny fakana ny rohy fanasana."},500);}
}