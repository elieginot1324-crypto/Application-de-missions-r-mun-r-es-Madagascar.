function json(data,status=200){return Response.json(data,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});}
async function hashToken(token){const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token));return Array.from(new Uint8Array(d)).map(x=>x.toString(16).padStart(2,"0")).join("");}
async function getUser(request,env){
 const m=(request.headers.get("Cookie")||"").match(/(?:^|;\s*)me_session=([a-f0-9]{64})(?:;|$)/);if(!m)return null;
 return env.DB.prepare("SELECT users.id,users.role,users.status,users.security_status FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.token_hash=? AND sessions.expires_at>? LIMIT 1").bind(await hashToken(m[1]),new Date().toISOString()).first();
}
export async function onRequestGet({request,env}){
 try{
  const u=await getUser(request,env);if(!u||u.status!=="active"||u.security_status!=="clear")return json({success:false,message:"Midira amin'ny kaonty voamarina aloha."},401);
  if(u.role==="client"){
   const r=await env.DB.prepare("SELECT id,title,category,description,proposed_budget_ariary,deadline_date,status,admin_note,agreed_budget_ariary,created_at,updated_at FROM job_requests WHERE client_id=? ORDER BY created_at DESC LIMIT 100").bind(u.id).all();
   return json({success:true,requests:r.results||[]});
  }
  if(u.role==="admin"){
   const r=await env.DB.prepare("SELECT j.id,j.client_id,j.title,j.category,j.description,j.proposed_budget_ariary,j.deadline_date,j.status,j.admin_note,j.agreed_budget_ariary,j.created_at,j.updated_at,u.full_name AS client_name,u.phone AS client_phone FROM job_requests j JOIN users u ON u.id=j.client_id ORDER BY CASE j.status WHEN 'received' THEN 0 WHEN 'in_discussion' THEN 1 WHEN 'proposal_sent' THEN 2 WHEN 'accepted' THEN 3 ELSE 4 END,j.created_at ASC LIMIT 200").all();
   return json({success:true,requests:r.results||[]});
  }
  return json({success:false,message:"Tsy natao ho an'ity kaonty ity."},403);
 }catch(e){console.error("JOB_REQUESTS_GET",e);return json({success:false,message:"Tsy afaka naka ny fangatahana asa."},500);}
}
export async function onRequestPost({request,env}){
 try{
  const u=await getUser(request,env);if(!u||u.status!=="active"||u.security_status!=="clear")return json({success:false,message:"Midira amin'ny kaonty voamarina aloha."},401);
  if(u.role!=="client")return json({success:false,message:"Ny Mpanjifa ihany no afaka mandefa fangatahana."},403);
  const d=await request.json();
  if(d.action==="accept_proposal"||d.action==="decline_proposal"){
   const id=Number(d.request_id),next=d.action==="accept_proposal"?"accepted":"declined";
   if(!Number.isSafeInteger(id)||id<1)return json({success:false,message:"Laharana fangatahana tsy mety."},400);
   const r=await env.DB.prepare("UPDATE job_requests SET status=?,updated_at=datetime('now') WHERE id=? AND client_id=? AND status='proposal_sent'").bind(next,id,u.id).run();
   if(!r.meta?.changes)return json({success:false,message:"Tsy misy tolo-kevitra miandry fanekena amin'ity fangatahana ity."},409);
   return json({success:true,message:next==="accepted"?"Nekenao ny tolo-kevitra. Homanin'ny Administrateur ny mission.":"Nolavinao ny tolo-kevitra."});
  }
  const title=String(d.title||"").trim(),category=String(d.category||"").trim().slice(0,60)||null,description=String(d.description||"").trim(),budget=Number(d.proposed_budget_ariary),deadline=String(d.deadline_date||"").trim()||null;
  if(title.length<5||title.length>120)return json({success:false,message:"Ny lohateny dia tokony ho 5–120 tarehintsoratra."},400);
  if(description.length<20||description.length>5000)return json({success:false,message:"Ny fanazavana dia tokony ho 20–5 000 tarehintsoratra."},400);
  if(!Number.isSafeInteger(budget)||budget<1000||budget>100000000)return json({success:false,message:"Tsy mety ny tetibola Ariary."},400);
  if(deadline&&!/^\d{4}-\d{2}-\d{2}$/.test(deadline))return json({success:false,message:"Tsy mety ny daty farany."},400);
  const r=await env.DB.prepare("INSERT INTO job_requests(client_id,title,category,description,proposed_budget_ariary,deadline_date,status,created_at,updated_at) VALUES(?,?,?,?,?,?,'received',datetime('now'),datetime('now'))").bind(u.id,title,category,description,budget,deadline).run();
  return json({success:true,request_id:r.meta?.last_row_id??null,message:"Voaray ny fangatahanao. Hifandray aminao eto ny Administrateur."},201);
 }catch(e){console.error("JOB_REQUESTS_CREATE",e);return json({success:false,message:"Tsy tontosa ny fandefasana fangatahana."},500);}
}
