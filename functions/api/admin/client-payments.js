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
  const r=await env.DB.prepare(`
   SELECT p.id,p.job_request_id,p.client_id,p.payment_method,p.amount_ariary,p.payer_phone,
          p.transaction_reference,p.status,p.admin_note,p.created_at,p.confirmed_at,
          j.title AS request_title,j.status AS request_status,j.agreed_budget_ariary,
          u.full_name AS client_name
   FROM client_payments p
   JOIN job_requests j ON j.id=p.job_request_id
   JOIN users u ON u.id=p.client_id
   ORDER BY p.created_at DESC,p.id DESC LIMIT 300
  `).all();
  return json({success:true,payments:r.results||[]});
 }catch(e){console.error("ADMIN_CLIENT_PAYMENTS_GET",e);return json({success:false,message:"Tsy hita ny tabilao fandoavana. Ampiharo aloha ny migration 0007."},503);}
}
export async function onRequestPost({request,env}){
 try{
  const admin=await getAdmin(request,env);if(!admin)return json({success:false,message:"Administrateur ihany."},403);
  const d=await request.json(),action=String(d.action||"");
  if(action==="record"){
   const requestId=Number(d.request_id),method=String(d.payment_method||""),amount=Number(d.amount_ariary);
   const reference=String(d.transaction_reference||"").trim().slice(0,120);
   const phone=String(d.payer_phone||"").trim().slice(0,32)||null;
   const note=String(d.admin_note||"").trim().slice(0,500)||null;
   if(!Number.isSafeInteger(requestId)||requestId<1||!["mvola","airtel_money"].includes(method)||!Number.isSafeInteger(amount)||amount<1000||reference.length<3)
    return json({success:false,message:"Fenoy tsara ny fomba fandoavana, vola ary référence de transaction."},400);
   const job=await env.DB.prepare("SELECT id,client_id,status,agreed_budget_ariary FROM job_requests WHERE id=? LIMIT 1").bind(requestId).first();
   if(!job||!["accepted","converted"].includes(job.status))return json({success:false,message:"Ny fangatahana dia tsy maintsy efa neken'ny Mpanjifa."},409);
   if(Number(job.agreed_budget_ariary)!==amount)return json({success:false,message:"Tsy maintsy mitovy amin'ny tetibola nifanarahana ny vola voarakitra."},400);
   const inserted=await env.DB.prepare(`
    INSERT INTO client_payments(job_request_id,client_id,payment_method,amount_ariary,payer_phone,transaction_reference,status,admin_note,recorded_by)
    VALUES(?,?,?,?,?,?,'pending',?,?)
   `).bind(requestId,job.client_id,method,amount,phone,reference,note,admin.id).run();
   await env.DB.prepare("INSERT INTO audit_logs(actor_user_id,action,target_type,target_id,details) VALUES(?,'client_payment_recorded','job_request',?,?)")
    .bind(admin.id,requestId,"Fandoavana voarakitra ho miandry fanamarinana: "+method+", "+amount+" Ar, référence "+reference).run();
   return json({success:true,payment_id:inserted.meta?.last_row_id??null,message:"Voarakitra ny fandoavana, mbola miandry fanamarinana."},201);
  }
  if(action==="confirm"||action==="reject"){
   const id=Number(d.payment_id),note=String(d.admin_note||"").trim().slice(0,500);
   if(!Number.isSafeInteger(id)||id<1)return json({success:false,message:"Laharana fandoavana tsy mety."},400);
   if(action==="reject"&&note.length<5)return json({success:false,message:"Lazao ny antony nandavana ny porofo."},400);
   const payment=await env.DB.prepare("SELECT id,job_request_id,amount_ariary,status FROM client_payments WHERE id=? LIMIT 1").bind(id).first();
   if(!payment||payment.status!=="pending")return json({success:false,message:"Tsy misy fandoavana miandry fanamarinana."},409);
   if(action==="confirm"){
    const request=await env.DB.prepare("SELECT agreed_budget_ariary,status,client_id FROM job_requests WHERE id=? LIMIT 1").bind(payment.job_request_id).first();
    if(!request||!["accepted","converted"].includes(request.status)||Number(request.agreed_budget_ariary)!==Number(payment.amount_ariary))
     return json({success:false,message:"Tsy mifanaraka amin'ny fifanarahana ny fandoavana."},409);
    const existing=await env.DB.prepare("SELECT id FROM client_payments WHERE job_request_id=? AND status='confirmed' AND id<>? LIMIT 1").bind(payment.job_request_id,id).first();
    if(existing)return json({success:false,message:"Efa misy fandoavana voamarina ho an'ity fangatahana ity."},409);
   }
   const status=action==="confirm"?"confirmed":"rejected";
   const upd=await env.DB.prepare("UPDATE client_payments SET status=?,admin_note=COALESCE(?,admin_note),confirmed_by=?,confirmed_at=datetime('now') WHERE id=? AND status='pending'")
    .bind(status,note||null,admin.id,id).run();
   if(!upd.meta?.changes)return json({success:false,message:"Efa nisy nikarakara ity fandoavana ity."},409);
   await env.DB.prepare("INSERT INTO audit_logs(actor_user_id,action,target_type,target_id,details) VALUES(?,?,?,?,?)")
    .bind(admin.id,"client_payment_"+status,"client_payment",id,note||("Payment "+status)).run();
   const owner=await env.DB.prepare("SELECT client_id FROM client_payments WHERE id=?").bind(id).first();
   if(owner)await env.DB.prepare("INSERT INTO notifications(user_id,title,message,is_read) VALUES(?,?,?,0)")
    .bind(owner.client_id,status==="confirmed"?"Voamarina ny fandoavanao":"Mila fanitsiana ny porofo fandoavanao",status==="confirmed"?"Voamarina ny fandoavanao. Hanohy ny fikarakarana ny iraka ny Administrateur.":"Tsy nekena ny porofo fandoavanao. Hifandray aminao ny Administrateur.").run();
   return json({success:true,message:status==="confirmed"?"Voamarina ny fandoavana. Afaka omanina ny mission.":"Nolavina ny porofo fandoavana."});
  }
  return json({success:false,message:"Hetsika tsy fantatra."},400);
 }catch(e){
  if(String(e?.message||"").includes("UNIQUE"))return json({success:false,message:"Efa nampiasaina tamin'io fomba fandoavana io io référence io."},409);
  console.error("ADMIN_CLIENT_PAYMENTS_POST",e);return json({success:false,message:"Nisy olana tamin'ny fikarakarana ny fandoavana."},500);
 }
}
