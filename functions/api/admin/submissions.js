function json(data,status=200){return Response.json(data,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});}
async function hashToken(token){const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token));return Array.from(new Uint8Array(digest)).map(b=>b.toString(16).padStart(2,"0")).join("");}
async function getAdmin(request,env){
 const cookie=request.headers.get("Cookie")||"",match=cookie.match(/(?:^|;\s*)me_session=([a-f0-9]{64})(?:;|$)/);
 if(!match)return null;
 const user=await env.DB.prepare("SELECT users.id,users.role,users.status,users.security_status FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.token_hash=? AND sessions.expires_at>? LIMIT 1").bind(await hashToken(match[1]),new Date().toISOString()).first();
 return user&&user.role==="admin"&&user.status==="active"&&user.security_status==="clear"?user:null;
}
export async function onRequestGet({request,env}){
 try{
  const admin=await getAdmin(request,env);if(!admin)return json({success:false,message:"Administrateur ihany no mahazo miditra."},403);
  const result=await env.DB.prepare("SELECT s.id,s.mission_id,s.worker_id,s.details,s.proof_url,s.status,s.submitted_at,m.title AS mission_title,u.full_name AS worker_name,a.worker_pay_ariary FROM submissions s JOIN missions m ON m.id=s.mission_id JOIN users u ON u.id=s.worker_id JOIN mission_worker_assignments a ON a.mission_id=s.mission_id AND a.worker_id=s.worker_id AND a.status='assigned' WHERE s.status='submitted' ORDER BY s.submitted_at ASC LIMIT 200").all();
  return json({success:true,submissions:result.results||[]});
 }catch(error){console.error("ADMIN_SUBMISSIONS_LIST_ERROR:",error);return json({success:false,message:"Tsy afaka naka ny asa nalefan'ny Mpiasa."},500);}
}
export async function onRequestPost({request,env}){
 try{
  const admin=await getAdmin(request,env);if(!admin)return json({success:false,message:"Administrateur ihany no mahazo manao izany."},403);
  const data=await request.json(),id=Number(data.submission_id),decision=String(data.decision||""),note=String(data.note||"").trim().slice(0,1000);
  if(!Number.isSafeInteger(id)||id<1||!["approved","revision","rejected"].includes(decision))return json({success:false,message:"Tsy mety ny fanapahan-kevitra."},400);
  if((decision==="revision"||decision==="rejected")&&note.length<5)return json({success:false,message:"Lazao mazava ny antony na ny fanitsiana ilaina."},400);
  const submission=await env.DB.prepare("SELECT s.id,s.mission_id,s.worker_id,m.title AS mission_title FROM submissions s JOIN missions m ON m.id=s.mission_id JOIN mission_worker_assignments a ON a.mission_id=s.mission_id AND a.worker_id=s.worker_id AND a.status='assigned' WHERE s.id=? AND s.status='submitted' LIMIT 1").bind(id).first();
  if(!submission)return json({success:false,message:"Tsy hita ilay asa na efa voakarakara."},404);
  const title=decision==="approved"?"Neken'ny Administrateur ny asanao":decision==="revision"?"Mila fanitsiana ny asanao":"Nolavin'ny Administrateur ny asanao";
  const message=decision==="approved"?"Neken'ny Administrateur ny asa ho an'ny iraka: "+submission.mission_title+". Ny Administrateur no hikarakara ny fandoavana araka ny fifanarahana.":decision==="revision"?"Angatahin'ny Administrateur ny fanitsiana: "+note:"Nolavin'ny Administrateur ny asa. Antony: "+note;
  const statements=[
   env.DB.prepare("UPDATE submissions SET status=? WHERE id=? AND status='submitted' AND EXISTS(SELECT 1 FROM mission_worker_assignments a WHERE a.mission_id=submissions.mission_id AND a.worker_id=submissions.worker_id AND a.status='assigned')").bind(decision,id)
  ];
  if(decision==="approved"){
   statements.push(env.DB.prepare("UPDATE mission_worker_assignments SET status='completed',payout_status='due',ended_at=datetime('now') WHERE mission_id=? AND worker_id=? AND status='assigned' AND EXISTS(SELECT 1 FROM submissions s WHERE s.id=? AND s.status='approved' AND s.mission_id=? AND s.worker_id=?)").bind(submission.mission_id,submission.worker_id,id,submission.mission_id,submission.worker_id));
   statements.push(env.DB.prepare("UPDATE missions SET status='completed' WHERE id=? AND status='open' AND EXISTS(SELECT 1 FROM mission_worker_assignments WHERE mission_id=? AND worker_id=? AND status='completed')").bind(submission.mission_id,submission.mission_id,submission.worker_id));
  }
  statements.push(env.DB.prepare("INSERT INTO notifications(user_id,title,message,is_read) SELECT worker_id,?,?,0 FROM submissions WHERE id=? AND status=?").bind(title,message,id,decision));
  statements.push(env.DB.prepare("INSERT INTO audit_logs(actor_user_id,action,target_type,target_id,details) SELECT ?,?,'submission',?,? WHERE EXISTS(SELECT 1 FROM submissions WHERE id=? AND status=?)").bind(admin.id,"admin_submission_"+decision,id,note||"Fanamarinana nataon'ny Administrateur",id,decision));
  // Preserve the referral reward flow: the inviter receives one internal 1,000 Ar credit
  // only after this referred worker's first approved submission. No external transfer occurs.
  if(decision==="approved"){
   statements.push(env.DB.prepare(`UPDATE referrals SET status='verified'
    WHERE referred_user_id=? AND status='pending'
      AND (SELECT COUNT(*) FROM submissions WHERE worker_id=? AND status='approved')=1
      AND EXISTS(SELECT 1 FROM users WHERE id=? AND role='worker' AND status='active' AND security_status='clear')
      AND EXISTS(SELECT 1 FROM referrals x JOIN users r ON r.id=x.referrer_id WHERE x.referred_user_id=? AND r.role='worker' AND r.status='active' AND r.security_status='clear')
      AND EXISTS(SELECT 1 FROM submissions WHERE id=? AND status='approved')`).bind(submission.worker_id,submission.worker_id,submission.worker_id,submission.worker_id,id));
   // Create the inviter's wallet if an older worker account does not yet have one.
   // Keep this in the same D1 batch so a bonus transaction can never be stranded without a wallet.
   statements.push(env.DB.prepare(`INSERT INTO wallets(user_id)
    SELECT r.referrer_id FROM referrals r
    WHERE r.referred_user_id=? AND r.status='verified'
      AND NOT EXISTS(SELECT 1 FROM wallets w WHERE w.user_id=r.referrer_id)`).bind(submission.worker_id));
   statements.push(env.DB.prepare(`INSERT INTO wallet_transactions(user_id,amount_ariary,direction,type,description,status,operation_key)
    SELECT r.referrer_id,r.bonus_ariary,'credit','referral_bonus','Bonus fanasana Mpiasa — nahavita ny iraka voalohany','confirmed','referral:'||r.id
    FROM referrals r JOIN users a ON a.id=r.referrer_id JOIN users b ON b.id=r.referred_user_id
    WHERE r.referred_user_id=? AND r.status='verified'
      AND a.role='worker' AND a.status='active' AND a.security_status='clear'
      AND b.role='worker' AND b.status='active' AND b.security_status='clear'
      AND NOT EXISTS(SELECT 1 FROM wallet_transactions w WHERE w.operation_key='referral:'||r.id)`).bind(submission.worker_id));
   statements.push(env.DB.prepare(`UPDATE wallets SET balance_ariary=balance_ariary+(
      SELECT w.amount_ariary FROM wallet_transactions w JOIN referrals r ON w.operation_key='referral:'||r.id
      WHERE r.referred_user_id=? AND w.user_id=wallets.user_id AND w.type='referral_bonus'
    ),updated_at=CURRENT_TIMESTAMP
    WHERE user_id IN(SELECT w.user_id FROM wallet_transactions w JOIN referrals r ON w.operation_key='referral:'||r.id WHERE r.referred_user_id=? AND w.type='referral_bonus')
      AND EXISTS(SELECT 1 FROM wallet_transactions w JOIN referrals r ON w.operation_key='referral:'||r.id WHERE r.referred_user_id=? AND w.user_id=wallets.user_id AND w.type='referral_bonus')
      AND changes()>0`).bind(submission.worker_id,submission.worker_id,submission.worker_id));
   statements.push(env.DB.prepare(`UPDATE referrals SET status='paid' WHERE referred_user_id=? AND status='verified'
      AND EXISTS(SELECT 1 FROM wallet_transactions w WHERE w.operation_key='referral:'||referrals.id AND w.type='referral_bonus')
      AND changes()>0`).bind(submission.worker_id));
  }
  const results=await env.DB.batch(statements);
  if(!results[0]?.meta?.changes)return json({success:false,message:"Efa nisy nikarakara ity asa ity na niova ny fanendrena."},409);
  if(decision==="approved"&&!results[1]?.meta?.changes)return json({success:false,message:"Tsy voarakitra ny satan'ny karama; avereno jerena ny asa."},409);
  return json({success:true,message:decision==="approved"?"Nekena ny asa ary voarakitra miaraka amin'izany fa azo aloa ny karama. Tsy nisy transfert nataon'ny rafitra.":decision==="revision"?"Naverina amin'ny Mpiasa hanitsiany ny asa.":"Nolavina ny asa ary nampandrenesina ny Mpiasa."});
 }catch(error){console.error("ADMIN_SUBMISSION_REVIEW_ERROR:",error);return json({success:false,message:"Nisy olana tamin'ny fanamarinana ny asa."},500);}
}
