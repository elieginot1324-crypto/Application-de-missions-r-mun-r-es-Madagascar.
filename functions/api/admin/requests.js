function json(data,status=200){return Response.json(data,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});}
async function hashToken(token){const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token));return Array.from(new Uint8Array(digest)).map(b=>b.toString(16).padStart(2,"0")).join("");}
async function getAdmin(request,env){
 const cookie=request.headers.get("Cookie")||"",match=cookie.match(/(?:^|;\s*)me_session=([a-f0-9]{64})(?:;|$)/);
 if(!match)return null;
 const user=await env.DB.prepare(`SELECT users.id,users.role,users.status FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.token_hash=? AND sessions.expires_at>? LIMIT 1`).bind(await hashToken(match[1]),new Date().toISOString()).first();
 return user&&user.role==="admin"&&user.status==="active"?user:null;
}
export async function onRequestGet({request,env}){
 try{
  const admin=await getAdmin(request,env);if(!admin)return json({success:false,message:"Administrateur ihany no mahazo miditra."},403);
  const result=await env.DB.prepare(`SELECT r.id,r.client_id,r.title,r.category,r.description,r.proposed_budget_ariary,r.deadline_date,r.status,r.admin_note,r.agreed_budget_ariary,r.created_at,r.updated_at,u.full_name AS client_name,u.email AS client_email,u.phone AS client_phone FROM job_requests r JOIN users u ON u.id=r.client_id ORDER BY CASE r.status WHEN 'received' THEN 0 WHEN 'in_discussion' THEN 1 WHEN 'proposal_sent' THEN 2 ELSE 3 END,r.created_at ASC LIMIT 200`).all();
  return json({success:true,requests:result.results||[]});
 }catch(error){console.error("ADMIN_JOB_REQUESTS_LIST_ERROR:",error);return json({success:false,message:"Tsy afaka naka ny fangatahana asa."},500);}
}
export async function onRequestPost({request,env}){
 try{
  const admin=await getAdmin(request,env);if(!admin)return json({success:false,message:"Administrateur ihany no mahazo manao izany."},403);
  const data=await request.json(),id=Number(data.request_id),status=String(data.status||""),note=String(data.admin_note||"").trim().slice(0,3000);
  const allowed=["in_discussion","proposal_sent","accepted","declined"];
  if(!Number.isSafeInteger(id)||id<1||!allowed.includes(status))return json({success:false,message:"Tsy mety ny fangatahana."},400);
  const budget=data.agreed_budget_ariary==null||data.agreed_budget_ariary===""?null:Number(data.agreed_budget_ariary);
  if(budget!==null&&(!Number.isSafeInteger(budget)||budget<1000||budget>1000000000))return json({success:false,message:"Tsy mety ny tetibola nifanarahana."},400);
  const row=await env.DB.prepare("SELECT id,client_id,title,status,admin_note,agreed_budget_ariary FROM job_requests WHERE id=? LIMIT 1").bind(id).first();
  if(!row)return json({success:false,message:"Tsy hita ilay fangatahana."},404);
  const oldNote=String(row.admin_note||"");
  const newNote=note||"";
  const oldBudget=row.agreed_budget_ariary==null?null:Number(row.agreed_budget_ariary);
  const statusChanged=row.status!==status;
  const budgetChanged=oldBudget!==budget;
  const noteChanged=oldNote!==newNote;
  const updateStatement=env.DB.prepare("UPDATE job_requests SET status=?,admin_note=?,agreed_budget_ariary=?,updated_at=? WHERE id=?").bind(status,note||null,budget,new Date().toISOString(),id);

  const budgetText=budget===null?"": " Tetibola nifanarahana: "+budget.toLocaleString("fr-FR")+" Ar.";
  const statusMessages={
   in_discussion:{title:"Eo am-piresahana ny fangatahanao",message:"Eo am-pandinihana sy fifampiresahana ny fangatahanao: "+row.title+"."+budgetText+" Consultez votre espace client pour découvrir les détails de cette mise à jour et suivre l’évolution de votre projet."},
   proposal_sent:{title:"Nalefa ho anao ny tolotra",message:"Nandefa tolotra momba ny fangatahanao ny MADAGASCAR EARN: "+row.title+"."+budgetText+" Consultez votre espace client pour découvrir l’offre et y répondre."},
   accepted:{title:"Nekena ny fangatahanao",message:"Neken'ny MADAGASCAR EARN ny fangatahanao: "+row.title+"."+budgetText+" Consultez votre espace client pour découvrir les détails de cette mise à jour et suivre l’évolution de votre projet."},
   declined:{title:"Tsy nekena ny fangatahanao",message:"Tsy neken'ny MADAGASCAR EARN ny fangatahanao: "+row.title+"."+ (newNote?" Fanamarihana: "+newNote:"")+" Consultez votre espace client pour découvrir les détails de cette mise à jour et suivre l’évolution de votre projet."}
  };
  let notification=null;
  if(statusChanged){
   notification=statusMessages[status];
  }else if(budgetChanged){
   notification={title:"Nohavaozina ny tetibola nifanarahana",message:"Nohavaozina ny tetibola momba ny fangatahanao: "+row.title+"."+budgetText+" Consultez votre espace client pour découvrir les détails de cette mise à jour et suivre l’évolution de votre projet."};
  }else if(noteChanged){
   notification={title:"Nisy fanamarihana vaovao momba ny fangatahanao",message:"Nisy fanamarihana vaovao momba ny fangatahanao: "+row.title+". "+newNote+" Consultez votre espace client pour découvrir les détails de cette mise à jour et suivre l’évolution de votre projet."};
  }

  const statements=[
   updateStatement,
   env.DB.prepare("INSERT INTO audit_logs(actor_user_id,action,target_type,target_id,details) VALUES(?,?,'job_request',?,?)").bind(admin.id,"job_request_"+status,id,note||"Sata novain'ny Administrateur")
  ];
  if(notification){
   statements.push(env.DB.prepare("INSERT INTO notifications(user_id,title,message,is_read) VALUES(?,?,?,0)").bind(row.client_id,notification.title,notification.message));
  }
  const batchResults=await env.DB.batch(statements);
  if(!batchResults?.[0]?.meta?.changes)return json({success:false,message:"Tsy nisy fanovana voatahiry."},409);
  return json({success:true,message:notification?"Voatahiry ny fanovana ary nalefa tamin'ny Mpanjifa ny fampahafantarana mifanaraka amin'izany.":"Voatahiry ny fanovana. Tsy nisy fanovana vaovao ka tsy nandefa fampahafantarana indray."});
 }catch(error){console.error("ADMIN_JOB_REQUEST_UPDATE_ERROR:",error);return json({success:false,message:"Nisy olana tamin'ny fanavaozana."},500);}
}
