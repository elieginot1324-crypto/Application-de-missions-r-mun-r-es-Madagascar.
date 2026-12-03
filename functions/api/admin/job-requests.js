function json(data,status=200){return Response.json(data,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});}
async function hashToken(token){const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token));return Array.from(new Uint8Array(d)).map(x=>x.toString(16).padStart(2,"0")).join("");}
async function getAdmin(request,env){const m=(request.headers.get("Cookie")||"").match(/(?:^|;\s*)me_session=([a-f0-9]{64})(?:;|$)/);if(!m)return null;const u=await env.DB.prepare("SELECT users.id,users.role,users.status,users.security_status FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.token_hash=? AND sessions.expires_at>? LIMIT 1").bind(await hashToken(m[1]),new Date().toISOString()).first();return u&&u.role==="admin"&&u.status==="active"&&u.security_status==="clear"?u:null;}
export async function onRequestGet({request,env}){try{if(!await getAdmin(request,env))return json({success:false,message:"Administrateur ihany."},403);const r=await env.DB.prepare("SELECT j.id,j.client_id,j.title,j.category,j.description,j.proposed_budget_ariary,j.deadline_date,j.status,j.admin_note,j.agreed_budget_ariary,j.created_at,u.full_name AS client_name,u.phone AS client_phone FROM job_requests j JOIN users u ON u.id=j.client_id ORDER BY j.created_at ASC LIMIT 200").all();return json({success:true,requests:r.results||[]});}catch(e){console.error("ADMIN_JOB_REQUESTS_GET",e);return json({success:false,message:"Tsy afaka naka ireo fangatahana."},500);}}
export async function onRequestPost({request,env}){
 try{
  const admin=await getAdmin(request,env);if(!admin)return json({success:false,message:"Administrateur ihany."},403);
  const d=await request.json(),id=Number(d.request_id),action=String(d.action||""),note=String(d.admin_note||"").trim().slice(0,1000);
  if(!Number.isSafeInteger(id)||id<1)return json({success:false,message:"Laharana fangatahana tsy mety."},400);
  const current=await env.DB.prepare("SELECT id,client_id,title,category,description,proposed_budget_ariary,deadline_date,status FROM job_requests WHERE id=?").bind(id).first();
  if(!current)return json({success:false,message:"Tsy hita ilay fangatahana."},404);
  if(action==="convert"){
   const budget=Number(d.budget_ariary),workers=Number(d.workers_needed);
   if(!Number.isSafeInteger(budget)||budget<1000||budget>100000000||!Number.isInteger(workers)||workers<1||workers>1000||budget<workers)return json({success:false,message:"Tsy mety ny tetibola na isan'ny Mpiasa."},400);
   if(current.status!=="accepted")return json({success:false,message:"Ekena na nisy tolo-kevitra nekena aloha vao avadika ho mission."},409);
   const results=await env.DB.batch([
    env.DB.prepare("INSERT INTO missions(client_id,title,description,category,budget_ariary,workers_needed,status,job_request_id) SELECT client_id,title,description,category,?,?,'pending',id FROM job_requests WHERE id=? AND status='accepted' AND NOT EXISTS(SELECT 1 FROM missions WHERE job_request_id=?)").bind(budget,workers,id,id),
    env.DB.prepare("UPDATE job_requests SET status='converted',agreed_budget_ariary=?,admin_note=?,updated_at=datetime('now') WHERE id=? AND status='accepted' AND EXISTS(SELECT 1 FROM missions WHERE job_request_id=?)").bind(budget,note||null,id,id),
    env.DB.prepare("INSERT INTO audit_logs(actor_user_id,action,target_type,target_id,details) SELECT ?,'job_request_converted','job_request',?,? WHERE EXISTS(SELECT 1 FROM job_requests WHERE id=? AND status='converted')").bind(admin.id,id,"Mission noforonina. Tetibola: "+budget+" Ar; Mpiasa: "+workers,id),
    env.DB.prepare("INSERT INTO notifications(user_id,title,message,is_read) SELECT client_id,'Nohavaozina ny fangatahanao',?,0 FROM job_requests WHERE id=? AND status='converted'").bind("Noforonina ho iraka ny fangatahanao: "+current.title,id)
   ]);
   if(!results[1]?.meta?.changes)return json({success:false,message:"Tsy voaova ilay fangatahana. Hamarino raha efa niova sata na efa novaina ho mission."},409);
   return json({success:true,message:"Noforonina ny mission ary miandry fanamarinana Admin alohan'ny hamoahana azy."});
  }
  const allowed=["in_discussion","proposal_sent","declined"];
  if(!allowed.includes(action))return json({success:false,message:"Tsy fantatra ny hetsika."},400);
  const upd=await env.DB.prepare("UPDATE job_requests SET status=?,admin_note=?,agreed_budget_ariary=CASE WHEN ? IS NOT NULL THEN ? ELSE agreed_budget_ariary END,updated_at=datetime('now') WHERE id=? AND status<>'converted'").bind(action,note||null,d.agreed_budget_ariary==null?null:Number(d.agreed_budget_ariary),d.agreed_budget_ariary==null?null:Number(d.agreed_budget_ariary),id).run();
  if(!upd.meta?.changes)return json({success:false,message:"Tsy azo ovaina intsony ilay fangatahana."},409);
  await env.DB.batch([
   env.DB.prepare("INSERT INTO audit_logs(actor_user_id,action,target_type,target_id,details) VALUES(?,?,'job_request',?,?)").bind(admin.id,"job_request_"+action,id,note||""),
   env.DB.prepare("INSERT INTO notifications(user_id,title,message,is_read) VALUES(?,?,?,0)").bind(current.client_id,"Nohavaozina ny fangatahanao","Niova ho "+action+" ny sata. "+(note||""))
  ]);
  return json({success:true,message:"Voatahiry ny fanavaozana."});
 }catch(e){console.error("ADMIN_JOB_REQUEST_ACTION",e);return json({success:false,message:"Nisy olana tamin'ny fikarakarana fangatahana."},500);}
}
