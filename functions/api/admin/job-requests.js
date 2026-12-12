function json(data,status=200){return Response.json(data,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});}
async function hashToken(token){const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token));return Array.from(new Uint8Array(d)).map(x=>x.toString(16).padStart(2,"0")).join("");}
async function getAdmin(request,env){
 const m=(request.headers.get("Cookie")||"").match(/(?:^|;\s*)me_session=([a-f0-9]{64})(?:;|$)/);if(!m)return null;
 const u=await env.DB.prepare("SELECT users.id,users.role,users.status,users.security_status FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.token_hash=? AND sessions.expires_at>? LIMIT 1").bind(await hashToken(m[1]),new Date().toISOString()).first();
 return u&&u.role==="admin"&&u.status==="active"&&u.security_status==="clear"?u:null;
}
export async function onRequestGet({request,env}){
 try{if(!await getAdmin(request,env))return json({success:false,message:"Administrateur ihany."},403);
 const r=await env.DB.prepare("SELECT j.id,j.client_id,j.title,j.category,j.description,j.proposed_budget_ariary,j.deadline_date,j.status,j.admin_note,j.agreed_budget_ariary,j.created_at,u.full_name AS client_name,u.phone AS client_phone FROM job_requests j JOIN users u ON u.id=j.client_id ORDER BY j.created_at ASC LIMIT 200").all();
 return json({success:true,requests:r.results||[]});}
 catch(e){console.error("ADMIN_JOB_REQUESTS_GET",e);return json({success:false,message:"Tsy afaka naka ireo fangatahana."},500);}
}
export async function onRequestPost({request,env}){
 try{
  const admin=await getAdmin(request,env);if(!admin)return json({success:false,message:"Administrateur ihany."},403);
  const d=await request.json(),id=Number(d.request_id),action=String(d.action||""),note=String(d.admin_note||"").trim().slice(0,1000);
  if(!Number.isSafeInteger(id)||id<1)return json({success:false,message:"Laharana fangatahana tsy mety."},400);
  const current=await env.DB.prepare("SELECT id,client_id,title,status,agreed_budget_ariary FROM job_requests WHERE id=? LIMIT 1").bind(id).first();
  if(!current)return json({success:false,message:"Tsy hita ilay fangatahana."},404);
  if(action==="convert"){
   const missionColumns=await env.DB.prepare("PRAGMA table_info(missions)").all();
   if(!(missionColumns.results||[]).some(column=>column.name==="job_request_id")){
    return json({success:false,message:"Tsy mbola misy ny rohy ara-tahiry mampifandray ny fangatahana sy ny mission. Tsy ovaina ny angona; mila migration voamarina aloha."},409);
   }
   const budget=Number(d.budget_ariary),workers=Number(d.workers_needed);
   if(current.status!=="accepted")return json({success:false,message:"Ny Mpanjifa dia tsy maintsy manaiky ny tolo-kevitra aloha."},409);
   const payment=await env.DB.prepare("SELECT id FROM client_payments WHERE job_request_id=? AND status='confirmed' AND amount_ariary=? ORDER BY confirmed_at DESC,id DESC LIMIT 1").bind(id,current.agreed_budget_ariary).first();
   if(!payment)return json({success:false,message:"Tsy mbola voamarina ny fandoavana MVola na Airtel Money. Tsy azo omanina ny mission."},409);
   if(!Number.isSafeInteger(current.agreed_budget_ariary)||current.agreed_budget_ariary<1000||budget!==current.agreed_budget_ariary)return json({success:false,message:"Ny tetibolan'ny mission dia tsy maintsy mitovy tanteraka amin'ny tetibola nifanarahana."},400);
   if(!Number.isInteger(workers)||workers<1||workers>1000||budget<workers)return json({success:false,message:"Tsy mety ny isan'ny Mpiasa na ny tetibola."},400);
   // Ny mission dia foronina ho pending ihany; tsy avoaka ary tsy misy filazana fa voaray ny vola.
   const results=await env.DB.batch([
    env.DB.prepare("INSERT INTO missions(client_id,title,description,category,budget_ariary,workers_needed,status,job_request_id) SELECT client_id,title,description,category,agreed_budget_ariary,?,'pending',id FROM job_requests WHERE id=? AND status='accepted' AND agreed_budget_ariary=? AND NOT EXISTS(SELECT 1 FROM missions WHERE job_request_id=?)").bind(workers,id,budget,id),
    env.DB.prepare("UPDATE job_requests SET status='converted',admin_note=?,updated_at=datetime('now') WHERE id=? AND status='accepted' AND agreed_budget_ariary=? AND EXISTS(SELECT 1 FROM missions WHERE job_request_id=?)").bind(note||null,id,budget,id),
    env.DB.prepare("INSERT INTO audit_logs(actor_user_id,action,target_type,target_id,details) SELECT ?,'job_request_converted','job_request',?,? WHERE EXISTS(SELECT 1 FROM job_requests WHERE id=? AND status='converted')").bind(admin.id,id,"Mission pending noforonina; tetibola nifanarahana: "+budget+" Ar; mbola miandry fanamarinana ny famatsiam-bola.",id),
    env.DB.prepare("INSERT INTO notifications(user_id,title,message,is_read) SELECT client_id,'Nohavaozina ny fangatahanao',?,0 FROM job_requests WHERE id=? AND status='converted'").bind("Nomanina ho iraka ny fangatahanao. Mbola miandry ny fanamarinana ny famatsiam-bola alohan'ny hamoahana azy.",id)
   ]);
   if(!results[1]?.meta?.changes)return json({success:false,message:"Tsy voaova ilay fangatahana; mety efa nisy nikarakara azy."},409);
   return json({success:true,message:"Noforonina ho pending ny mission. Tsy havoaka raha tsy voamarina ny fandoavana."});
  }
  let allowed=[];
  if(action==="in_discussion")allowed=["received"];
  else if(action==="proposal_sent")allowed=["in_discussion"];
  else if(action==="declined")allowed=["received","in_discussion","proposal_sent"];
  else return json({success:false,message:"Tsy fantatra ny hetsika."},400);
  let agreed=null;
  if(action==="proposal_sent"){
   agreed=Number(d.agreed_budget_ariary);
   if(!Number.isSafeInteger(agreed)||agreed<1000||agreed>100000000)return json({success:false,message:"Tsy maintsy mametraka tetibola nifanarahana manan-kery ianao."},400);
  }
  const placeholders=allowed.map(()=>"?").join(",");
  const upd=await env.DB.prepare("UPDATE job_requests SET status=?,admin_note=?,agreed_budget_ariary=CASE WHEN ? IS NOT NULL THEN ? ELSE agreed_budget_ariary END,updated_at=datetime('now') WHERE id=? AND status IN ("+placeholders+")").bind(action,note||null,agreed,agreed,id,...allowed).run();
  if(!upd.meta?.changes)return json({success:false,message:"Niova ny satan'ilay fangatahana na tsy azo atao intsony io hetsika io."},409);
  await env.DB.batch([
   env.DB.prepare("INSERT INTO audit_logs(actor_user_id,action,target_type,target_id,details) VALUES(?,?,'job_request',?,?)").bind(admin.id,"job_request_"+action,id,note||""),
   env.DB.prepare("INSERT INTO notifications(user_id,title,message,is_read) VALUES(?,?,?,0)").bind(current.client_id,"Nohavaozina ny fangatahanao",action==="proposal_sent"?"Nandefa tolo-kevitra ny Administrateur. Jereo ny tetibola ary valio ao amin'ny kaontinao.":action==="declined"?"Nolavina ny fangatahanao. Jereo ny sata ao amin'ny kaontinao.":"Eo am-pandinihana ny fangatahanao ny Administrateur.")
  ]);
  return json({success:true,message:"Voatahiry ny fanavaozana."});
 }catch(e){console.error("ADMIN_JOB_REQUEST_ACTION",e);return json({success:false,message:"Nisy olana tamin'ny fikarakarana fangatahana."},500);}
}
