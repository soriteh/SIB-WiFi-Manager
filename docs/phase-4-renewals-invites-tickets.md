# Phase 4 — Renouvellements, invitations et tickets physiques

## Renouvellement des abonnements

La migration `0006_renewals_and_ticket_inventory.sql` ajoute la fonction `public.process_due_router_renewals`, wrapper invoker accessible uniquement à `service_role`. Elle appelle la fonction interne `private.process_due_router_renewals`.

- traitement par lots (500 abonnements au maximum par exécution) ;
- verrouillage concurrent `FOR UPDATE SKIP LOCKED` ;
- débit du portefeuille payeur à chaque échéance ;
- montant GNF et taux figés dans la transaction ;
- renouvellement d'un mois à la fois ;
- période de grâce de 3 jours par défaut ;
- suspension après la période de grâce si le solde reste insuffisant ;
- idempotence par abonnement et échéance.

Un worker serveur doit appeler quotidiennement `process_due_router_renewals`. L'API expose `POST /internal/jobs/renewals/run`, protégé par l'en-tête `x-sib-job-secret` et une valeur `SCHEDULER_SECRET` d'au moins 32 caractères. Configure un ordonnanceur externe quotidien (par exemple Vercel Cron ou un scheduler d'hébergement) pour appeler cet endpoint. Aucun cron n'est créé automatiquement. Si pg_cron est utilisé, gérer les jobs via les fonctions officielles pg_cron, et non par modification directe de `cron.job`.

## Invitations des utilisateurs

Endpoint : `POST /api/v1/invites`

Corps :
```json
{
  "organizationId": "UUID",
  "email": "technicien@example.com",
  "fullName": "Nom du technicien",
  "role": "technician"
}
```

Rôles invitables : `technician`, `client`, `reseller`. Pour `client`, fournir aussi `clientId`. Seul un membre `super_admin` actif peut inviter. Les droits effectifs sont stockés dans `organization_members` et `client_users`, jamais dans les métadonnées utilisateur.

Le backend utilise `auth.admin.inviteUserByEmail` avec `SUPABASE_SECRET_KEY` (clé `sb_secret_...`) côté serveur. L'URL de retour doit être autorisée dans les paramètres Supabase Auth.

## Génération de lots de tickets physiques

Endpoint : `POST /api/v1/ticket-batches`

Exemple :
```json
{
  "organizationId": "UUID",
  "clientId": "UUID",
  "siteId": "UUID",
  "routerId": "UUID",
  "label": "Lot comptoir - 1 heure",
  "count": 100,
  "durationSeconds": 3600,
  "priceGnf": 5000
}
```

L'API vérifie le rôle et l'accès au client/site/routeur, puis :
- génère des identifiants imprévisibles avec `node:crypto` ;
- conserve uniquement un hash avec pepper et un secret chiffré AES-256-GCM ;
- crée le lot et les vouchers dans une seule transaction SQL via `public.create_ticket_batch` ;
- retourne les identifiants en clair une seule fois pour impression ou export immédiat.

Les mots de passe en clair ne sont pas stockés dans la base. Le secret AES et le pepper ne doivent jamais être commités ni transmis au frontend.

## Variables backend

- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY` (préférée pour l'auth utilisateur ; ancienne `SUPABASE_ANON_KEY` encore acceptée)
- `SUPABASE_SECRET_KEY` (`sb_secret_...`, serveur uniquement)
- `INVITE_REDIRECT_URL`
- `TICKET_ENCRYPTION_KEY` (64 caractères hexadécimaux)
- `TICKET_PASSWORD_PEPPER` (au moins 32 caractères aléatoires)\n- `SCHEDULER_SECRET` (au moins 32 caractères aléatoires, réservé à l'ordonnanceur)

Supabase déprécie progressivement les clés `anon` et `service_role` au profit des clés `sb_publishable_...` et `sb_secret_...`. Voir la documentation officielle : https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys.

## Limites actuelles

- Les paiements en ligne et les webhooks des opérateurs restent à brancher sur les contrats et documentations marchands.
- Les tickets physiques sont générés ; leur synchronisation vers MikroTik/Hotspot et le rendu PDF imprimable restent à réaliser.
- La vente en ligne doit créer les vouchers uniquement après confirmation serveur du paiement.
- Le worker de renouvellement doit être planifié et supervisé avant production.

## Déploiement

Appliquer les migrations 0001 à 0006 sur le projet Supabase dédié SIB WiFi Manager. La migration ne doit pas être appliquée à une base d'un autre produit.
