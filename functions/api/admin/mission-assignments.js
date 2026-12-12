function json(data,status=200){return Response.json(data,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});}
async function hashToken(token){const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token));return Array.from(new Uint8Array(d)).map(x=>x.toString(16).padStart(2,"0")).join("");}
async function getAdmin(request,env){
 const m=(request.headers.get("Cookie")||"").match(/(?:^|;\s*)me_session=([a-f0-9]{64})(?:;|$)/);if(!m)return null;
 const u=await env.DB.prepare("SELECT users.id,users.role,users.status,users.security_status FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.token_hash=? AND sessions.expires_at>? LIMIT 1").bind(await hashToken(m[1]),new Date().toISOString()).first();
 return u&&u.role==="admin"&&u.status==="active"&&u.security_status==="clear"?u:null;
}
export async function onRequestGet({request,env}){
 try{
  if(!await getAdmin(request,env))return json({success:false,message:"Administrateur ihany."},403);
  const [workers,missions]=await Promise.all([
   env.DB.prepare("SELECT id,full_name,phone FROM users WHERE role='worker' AND status='active' AND security_status='clear' ORDER BY full_name LIMIT 500").all(),
   env.DB.prepare(`SELECT m.id,m.title,m.budget_ariary,m.status,
    a.id AS assignment_id,a.worker_id,a.worker_pay_ariary,a.status AS assignment_status,a.payout_status,a.payout_reference,
    u.full_name AS worker_name
    FROM missions m LEFT JOIN mission_worker_assignments a
      ON a.mission_id=m.id AND a.status IN ('assigned','completed')
    LEFT JOIN users u ON u.id=a.worker_id
    WHERE m.status IN ('open','completed') ORDER BY m.created_at DESC LIMIT 200`).all()
  ]);
  return json({success:true,workers:workers.results||[],missions:missions.results||[]});
 }catch(e){console.error("ADMIN_ASSIGNMENTS_GET",e);return json({success:false,message:"Tsy afaka naka ny lisitry ny fanendrena."},500);}
}
export async function onRequestPost({request,env}){
 try{
  const admin=await getAdmin(request,env);if(!admin)return json({success:false,message:"Administrateur ihany."},403);
  const d=await request.json(),action=String(d.action||""),missionId=Number(d.mission_id);
  if(!Number.isSafeInteger(missionId)||missionId<1)return json({success:false,message:"Laharana mission tsy mety."},400);
  if(action==="assign"||action==="replace"){
   const workerId=Number(d.worker_id),pay=Number(d.worker_pay_ariary),note=String(d.admin_note||"").trim().slice(0,1000);
   if(!Number.isSafeInteger(workerId)||workerId<1||!Number.isSafeInteger(pay)||pay<1000)return json({success:false,message:"Tsy mety ny mpiasa na ny karama."},400);
   const mission=await env.DB.prepare("SELECT id,budget_ariary,status FROM missions WHERE id=? AND status='open' LIMIT 1").bind(missionId).first();
   if(!mission)return json({success:false,message:"Ny mission dia tsy maintsy efa navoaka ary mbola misokatra."},409);
   if(pay>Math.floor(Number(mission.budget_ariary)*0.9))return json({success:false,message:"Tsy tokony hihoatra ny 90% amin'ny tetibola nifanarahana ny karaman'ny Mpiasa; tazonina ny komisiona 10%."},400);
   const worker=await env.DB.prepare("SELECT id FROM users WHERE id=? AND role='worker' AND status='active' AND security_status='clear' LIMIT 1").bind(workerId).first();
   if(!worker)return json({success:false,message:"Tsy hita na tsy mavitrika ilay Mpiasa."},404);
   const current=await env.DB.prepare("SELECT id,worker_id FROM mission_worker_assignments WHERE mission_id=? AND status='assigned' LIMIT 1").bind(missionId).first();
   if(current&&action!=="replace")return json({success:false,message:"Efa misy Mpiasa voatendry. Ampiasao ny fanoloana raha tena ilaina."},409);
   if(!current&&action==="replace")return json({success:false,message:"Tsy misy Mpiasa teo aloha hosoloina."},409);
   if(current&&Number(current.worker_id)===workerId)return json({success:false,message:"Io Mpiasa io ihany no efa voatendry."},409);
   if(current&&note.length<5)return json({success:false,message:"Lazao mazava ny antony hanoloana ilay Mpiasa."},400);
   const inProgress=await env.DB.prepare("SELECT id,status FROM submissions WHERE mission_id=? AND status IN ('submitted','approved') LIMIT 1").bind(missionId).first();
   if(inProgress)return json({success:false,message:"Misy asa efa nalefa na nekena. Tsy azo soloina ny Mpiasa raha tsy voakarakara aloha ilay submission."},409);
   const statements=[];
   if(current)statements.push(env.DB.prepare("UPDATE mission_worker_assignments SET status='replaced',ended_at=datetime('now'),admin_note=? WHERE id=? AND status='assigned'").bind(note||"Nosoloina araka ny fanapahan-kevitry ny Administrateur",current.id));
   statements.push(env.DB.prepare("INSERT INTO mission_worker_assignments(mission_id,worker_id,assigned_by,worker_pay_ariary,status,payout_status,admin_note) VALUES(?,?,?,?,'assigned','not_due',?)").bind(missionId,workerId,admin.id,pay,note||null));
   statements.push(env.DB.prepare("INSERT INTO audit_logs(actor_user_id,action,target_type,target_id,details) VALUES(?,?, 'mission', ?, ?)").bind(admin.id,current?"mission_worker_replaced":"mission_worker_assigned",missionId,"Mpiasa #"+workerId+"; karama "+pay+" Ar"+(note?"; "+note:"")));
   statements.push(env.DB.prepare("INSERT INTO notifications(user_id,title,message,is_read) VALUES(?,?,?,0)").bind(workerId,"Voatendry amin'ny mission ianao","Voatendry hanao mission ianao. Karama nifanarahana: "+pay.toLocaleString("fr-FR")+" Ar. Ny fandoavana dia atao aorian'ny fanekena ny asa."));
   if(current)statements.push(env.DB.prepare("INSERT INTO notifications(user_id,title,message,is_read) VALUES(?,?,?,0)").bind(current.worker_id,"Nesorina tamin'ny mission ianao","Nosoloinao tamin'ity mission ity araka ny fanapahan-kevitry ny Administrateur."));
   await env.DB.batch(statements);
   return json({success:true,message:current?"Voasolo ny Mpiasa.":"Voatendry ny Mpiasa."});
  }
  if(action==="mark_paid"){
   const assignmentId=Number(d.assignment_id),reference=String(d.payout_reference||"").trim().slice(0,200);
   if(!Number.isSafeInteger(assignmentId)||assignmentId<1||reference.length<3)return json({success:false,message:"Ilaina ny référence na porofo fandoavana."},400);
   const row=await env.DB.prepare("SELECT worker_id,worker_pay_ariary FROM mission_worker_assignments WHERE id=? AND mission_id=? AND status='completed' AND payout_status='due'").bind(assignmentId,missionId).first();
   if(!row)return json({success:false,message:"Tsy mbola azo marihina ho voaloa ity karama ity; tsy maintsy vita sy nekena aloha ny asa."},409);
   const results=await env.DB.batch([
    env.DB.prepare("UPDATE mission_worker_assignments SET payout_status='paid',payout_reference=?,paid_at=datetime('now') WHERE id=? AND mission_id=? AND status='completed' AND payout_status='due'").bind(reference,assignmentId,missionId),
    env.DB.prepare("INSERT INTO audit_logs(actor_user_id,action,target_type,target_id,details) SELECT ?,'worker_pay_marked_paid','mission',?,? WHERE EXISTS(SELECT 1 FROM mission_worker_assignments WHERE id=? AND payout_status='paid' AND payout_reference=?)").bind(admin.id,missionId,"Assignment #"+assignmentId+"; "+row.worker_pay_ariary+" Ar; ref "+reference,assignmentId,reference),
    env.DB.prepare("INSERT INTO notifications(user_id,title,message,is_read) SELECT ?,?,?,0 WHERE EXISTS(SELECT 1 FROM mission_worker_assignments WHERE id=? AND payout_status='paid' AND payout_reference=?)").bind(row.worker_id,"Voamarika fa voaloa ny karamanao","Voarakitra ho voaloa ny karama "+Number(row.worker_pay_ariary).toLocaleString("fr-FR")+" Ar. Référence: "+reference,assignmentId,reference)
   ]);
   if(!results[0]?.meta?.changes)return json({success:false,message:"Efa nisy nikarakara ity fandoavana ity."},409);
   return json({success:true,message:"Voarakitra ho voaloa ny karama. Tsy nisy transfert nataon'ny rafitra."});
  }
  return json({success:false,message:"Hetsika tsy fantatra."},400);
 }catch(e){console.error("ADMIN_ASSIGNMENT_ACTION",e);return json({success:false,message:"Nisy olana tamin'ny fanendrena na fandoavana."},500);}
}
