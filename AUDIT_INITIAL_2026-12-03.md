# MADAGASCAR EARN V2 — Audit technique initiale
Date: 2026-12-03
Branche de travail: integration/client-admin-workflow-20261203
Base: main
Périmètre: comparaison statique main/principal, routes API, écrans client/admin et migrations suivis par Git.
Important: aucun code applicatif ni aucune base D1 n'a été modifié pendant cet audit.

## Résumé
Le workflow client → administrateur est présent dans principal, mais il n'est pas encore prêt à être intégré tel quel. Plusieurs écarts de sécurité et de logique métier sont visibles dans le code. Le problème de liaison D1 (env.DB absent) reste distinct: le code consulté utilise bien env.DB, mais le code seul ne permet pas de prouver quelle liaison Cloudflare est injectée au runtime.

## Constats classés par priorité

### P0 — À corriger avant toute mise en production

1. **Les contrôles security_status sont absents de plusieurs API**
   - Fichiers: functions/api/missions.js, functions/api/submissions.js, functions/api/notifications.js, functions/api/admin/missions.js, functions/api/admin/submissions.js, functions/api/admin/stats.js.
   - Constat: ces routes vérifient le statut actif et/ou le rôle, mais ne vérifient pas systématiquement users.security_status='clear'. À l'inverse, dashboard.js, auth/me.js, job-requests.js et admin/job-requests.js appliquent ce contrôle.
   - Risque: un compte actif marqué review/rejected peut encore accéder à certaines fonctions selon la route.
   - Action: harmoniser les gardes d'authentification côté serveur; vérifier rôle + status + security_status sur chaque endpoint sensible.

2. **La publication d'une mission repose sur un booléen envoyé par le navigateur**
   - Fichier: functions/api/admin/missions.js.
   - Constat: la route publie si data.funding_confirmed === true et si une note contient au moins 8 caractères. Cette valeur est contrôlée côté client et n'est pas une preuve de paiement enregistrée dans D1.
   - Risque: une mission peut être publiée sans preuve durable que le paiement client a réellement été reçu et rapproché.
   - Action: avant activation réelle, enregistrer une confirmation de paiement vérifiée côté serveur (acteur admin, montant, référence, date, preuve/trace et audit); la publication doit dépendre de cet état enregistré, pas d'un simple booléen du POST.

3. **La création de mission ne valide pas le financement réel ni la cohérence avec le budget accepté**
   - Fichier: functions/api/admin/job-requests.js.
   - Constat: action convert crée une mission pending après acceptation client et prend budget_ariary directement depuis la requête. Elle ne vérifie pas que ce montant correspond à agreed_budget_ariary enregistré, ni qu'un paiement client équivalent a été confirmé.
   - Risque: le montant mission peut différer de l'accord client; le workflow peut avancer sans rapprochement de paiement.
   - Action: imposer la valeur d'accord enregistrée, ou enregistrer une modification validée; bloquer conversion/publication tant que le paiement correspondant n'est pas vérifié.

### P1 — À corriger avant ouverture aux utilisateurs

4. **GET /api/notifications modifie les données**
   - Fichier: functions/api/notifications.js.
   - Constat: chaque lecture GET exécute un UPDATE qui remplace le texte de certaines notifications.
   - Risque: une consultation modifie l'historique; répétition non nécessaire; comportement surprenant et difficile à auditer.
   - Action: GET doit uniquement lire. Si une migration de texte est nécessaire, la faire une fois dans une migration dédiée ou corriger le texte à la création.

5. **Le dashboard affiche un portefeuille au client**
   - Fichiers: functions/api/dashboard.js et dashboard.html.
   - Constat: l'API retourne wallet.balance_ariary pour tous les rôles et le HTML affiche la carte « Vola ao amin'ny kitapom-bolanao » sans condition de rôle.
   - Risque: contraire à la règle métier convenue (le client ne doit pas avoir de portefeuille de travailleur).
   - Action: ne retourner/afficher le portefeuille que pour les rôles qui en ont besoin; masquer la carte côté UI ne suffit pas, l'API doit aussi respecter le modèle métier.

6. **La migration suivie par Git ne crée pas la table job_requests**
   - Fichier: migrations/0003_client_workflow.sql.
   - Constat: cette migration ajoute missions.job_request_id et crée client_admin_messages, mais les API utilisent aussi job_requests; aucune migration suivie dans les dossiers migrations de main/principal ne crée cette table.
   - Risque: un environnement D1 vierge ou une base Production non préparée échouera sur les routes job-requests avec « no such table: job_requests ».
   - Note: la table existe dans le Preview D1 selon les vérifications déjà fournies par le propriétaire, mais cela ne garantit pas la présence dans Production ni la reproductibilité de l'installation.
   - Action: créer une migration additive et documentée pour job_requests, après vérification du schéma Production; ne pas l'exécuter à l'aveugle sur une base existante.

7. **Le traitement d'une demande n'impose pas de transition de statut stricte**
   - Fichier: functions/api/admin/job-requests.js.
   - Constat: les actions in_discussion, proposal_sent et declined sont acceptées depuis tout statut sauf converted; aucune validation de transition n'empêche par exemple de renvoyer une demande declined vers proposal_sent ou d'écraser un état accepté.
   - Risque: historique métier incohérent et changements concurrents difficiles à tracer.
   - Action: définir explicitement les transitions autorisées et utiliser des UPDATE conditionnels selon le statut actuel.

8. **La réponse client à une proposition n'exige pas un montant convenu valide**
   - Fichier: functions/api/job-requests.js.
   - Constat: accept_proposal change le statut proposal_sent vers accepted sans vérifier agreed_budget_ariary > 0.
   - Risque: une demande peut être acceptée sans montant convenu exploitable.
   - Action: vérifier l'existence et la validité du montant avant l'acceptation.

9. **La validation du montant convenu est insuffisante**
   - Fichier: functions/api/admin/job-requests.js.
   - Constat: agreed_budget_ariary est converti avec Number(...) mais aucune validation entière/plage n'est appliquée dans les actions de négociation; des valeurs invalides peuvent être persistées.
   - Action: valider comme entier sûr, positif et dans la plage métier; refuser NaN, décimales, zéro et montants excessifs.

## Écarts de structure entre les branches

- principal contient les nouvelles routes: api/job-requests.js, api/messages.js, api/admin/job-requests.js, api/admin/submissions.js, ainsi que migrations/0003_client_workflow.sql et assets/android-compact.css.
- main contient des routes/fonctions absentes de principal: api/admin/database-schema.js, api/admin/wallet-audit.js, api/admin/withdrawals.js, api/wallet/transactions.js, api/withdrawals.js, migrations/0003_wallet_transactions.sql, 0004_wallet_transaction_idempotency.sql et 0005_withdrawal_request_idempotency.sql.
- principal contient api/admin/submissions.js, absent de main; l'écran admin de principal l'appelle.
- Les branches ne doivent donc pas être fusionnées en bloc: cela risquerait de perdre des fonctions de portefeuille/retrait/idempotence de main ou d'introduire des migrations incompatibles.
- Le fichier functions/api/health.js est identique dans les deux branches lors de la comparaison précédente; son appel env.DB.prepare ne permet pas, à lui seul, d'expliquer l'absence de binding observée au runtime.

## État D1 déjà connu (ne pas réexécuter)
Le propriétaire a confirmé dans Preview: job_requests, client_admin_messages, missions.job_request_id et quiz_rounds existent; PRAGMA foreign_key_check n'a retourné aucune violation; client_admin_messages compte 0 ligne et quiz_rounds 2 lignes. Ne pas rejouer migrations 0003_client_workflow ni supprimer/recréer des tables.

## Plan d'action recommandé
1. Corriger d'abord les contrôles security_status sur toutes les routes concernées.
2. Rendre GET notifications strictement en lecture seule.
3. Corriger le modèle client (pas de portefeuille client).
4. Définir les transitions et validations de job_requests.
5. Concevoir un état de paiement vérifiable avant conversion/publication; ne pas simuler une preuve par un booléen UI.
6. Ajouter une migration reproductible pour job_requests uniquement après vérification Production.
7. Effectuer les tests statiques et de parcours sur cette branche, puis ouvrir une PR de revue. Aucun merge Production ni déploiement automatique n'est demandé à ce stade.

## Limites de cet audit
Audit statique des fichiers accessibles via GitHub; pas d'exécution locale complète, pas d'accès direct à la configuration Pages/D1, et pas de test runtime authentifié. Les constats ci-dessus sont des anomalies visibles dans le code, pas une preuve que chacune a déjà causé un incident en production.


## Fanavaozana 2026-12-03 — fanitsiana ao amin'ny sampana integration

### Vita ao amin'ny sampana ihany (mbola tsy production)
- Nampiana ny fanamarinana `security_status === "clear"` amin'ny POST `missions` sy `submissions`.
- Nofehezina ho an'ny Worker ihany ny angona solde sy tantaran'ny Wallet ao amin'ny `dashboard.html` sy `functions/api/dashboard.js`; tsy averin'ny API ho an'ny Client intsony izany.
- Nampidirina ny API `/api/job-requests` sy `/api/admin/job-requests` miaraka amin'ny fanamarinana session, role, status ary security status.
- Nohamafisina ny fiovan'ny satan'ny fangatahana: `received -> in_discussion -> proposal_sent -> accepted`; misy fandavana amin'ny dingana mifanaraka aminy. Tsy ekena ny tolo-kevitra raha tsy misy tetibola nifanarahana manan-kery.
- Ny conversion ho mission dia mitaky tetibola mitovy tanteraka amin'ny tetibola nifanarahana ary mamorona mission `pending` ihany. Tsy avoaka ho an'ny Worker izany. Voasakana koa ny conversion raha tsy hita ao amin'ny schema ny `missions.job_request_id`.
- Nohavaozina ny pejy `missions.html`: tsy afaka mamorona mission mivantana intsony ny Client; mandefa fangatahana asa/tetikasa amin'ny Administrateur izy.
- Nampiana tontonana ao amin'ny `admin.html` handinihana fangatahana, hanombohana fifampiresahana, handefasana tolo-kevitra, handavana, ary hanomanana mission miandry fanamarinana.
- Nampiana migration additive `0006_client_job_requests.sql` mampiasa `CREATE TABLE IF NOT EXISTS`; tsy novaina na nofafana ny angona efa misy.

### Mbola tsy voavaha / tsy azo lazaina fa voasedra
- Tsy mbola misy rafitra mifandray manamarina fa tena voaray ny vola avy amin'ny Client. Noho izany dia mbola voasakana ao amin'ny `functions/api/admin/missions.js` ny famoahana mission (HTTP 409). Aza esorina io sakana io raha tsy misy porofo ara-bola sy rafitra escrow/ledger azo antoka.
- Tsy mbola voamarina ny fisian'ny `missions.job_request_id` sy ny schema rehetra ao amin'ny Production D1. Ny API dia manakana conversion raha tsy hita io tsanganana io.
- Tsy mbola voamarina ny D1 binding ao amin'ny runtime Cloudflare; ny olana `hasDBBinding:false` dia mbola misaraka amin'ireo fanovana kaody ireo.
- Tsy mbola nisy runtime test na D1 migration natao. Ireo fanovana ireo dia novakiana indray tao GitHub ihany; mbola mila Preview deployment sy fitsapana rehefa azo antoka ny binding.
- Tsy nisy fanovana natao tamin'ny Production branch na Production D1.


### Fanamarinana fanampiny taorian'ny fanitsiana
- Nohitsiana ny regex famakiana cookie session tao amin'ny API roa: `/api/job-requests` sy `/api/admin/job-requests`, mba hahafahana mamaky ny `me_session` na dia misy cookie hafa mialoha azy aza.
- Nohitsiana ny fanamarinana endrika daty `YYYY-MM-DD` amin'ny fangatahana Client; tsy tokony holavina intsony ny daty ara-dalàna noho ny escaping diso.
- Naverina novakiana tao GitHub ireo rakitra roa ary voamarina fa regex tokana no ao amin'ny source.
- Ity dia fanamarinana static/read-back ihany. Tsy mbola nisy JavaScript runtime test, Preview deployment, na D1 execution.


### Fanazavana manan-danja momba ny migration sy ny Production
- Ny `0006_client_job_requests.sql` ao amin'ny integration dia mamorona ny tabilao `job_requests` raha tsy mbola misy azy. Tsy manampy ny `missions.job_request_id` izy.
- Ny Preview D1 dia efa nasehon'ny valin'ny SQL nomen'ny mpampiasa fa manana `job_requests`, `client_admin_messages`, ary `missions.job_request_id`.
- Tsy mbola voamarina ny schema Production. Noho izany dia tsy nampidirina an-jambany tao amin'ny migration 0006 ny `ALTER TABLE missions ADD COLUMN job_request_id`, satria mety hianjera raha efa misy ilay tsanganana.
- Ny API conversion dia manamarina ny fisian'ny `missions.job_request_id` alohan'ny hanovana fangatahana ho mission. Raha tsy hita dia miverina HTTP 409 ary tsy manova angona.
- Midika izany fa azo andramana misaraka ny fandefasana fangatahana sy ny fifampiraharahana raha misy ny tabilao `job_requests`; fa ny conversion ho mission dia mbola miankina amin'ny fanamarinana sy fanomanana schema manokana ho an'ny Production.


### Fanitsiana fanampiny momba ny fitsipika Client → Admin
- Voasakana ao amin'ny `functions/api/missions.js` ny Client tsy hijery mivantana ny lisitry ny mission ary tsy hamorona mission mivantana amin'ny API. Ny Worker ihany no mahazo mijery mission misokatra; ny Client dia mampiasa `/api/job-requests`.
- Voasakana ao amin'ny `functions/api/submissions.js` ny Client tsy hijery ny asa nalefan'ny Worker na hanao review mivantana. Ny Worker ihany no mahazo mijery ny submissions-ny.
- Naverina nampidirina ao amin'ny integration ny `functions/api/admin/submissions.js` sy ny tontonana mifanaraka aminy ao amin'ny `admin.html`, mba ny Administrateur no hanaiky, hangataka fanitsiana, na handà ny asa. Nohamafisina ao amin'ny API fa mila Admin mavitrika sy `security_status='clear'`.
- Nohavaozina ny hafatra ho an'ny Worker: ny Administrateur MDG Earn no manamarina ny asa, fa tsy ny Client.
- Tsy midika ho fandoavana ho azy ny fanekena submission; mbola tsy misy rafitra escrow/ledger manamarina sy manatanteraka ny famindrana valisoa.
- Fanamarinana natao: read-back GitHub ny rakitra novaina sy ny fisian'ny endpoint/panel. Tsy mbola runtime test na deployment.
