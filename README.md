# SIB WiFi Manager

Plateforme de gestion Hotspot MikroTik multi-techniciens, multi-clients et multi-sites de Soritech Innov Business.

## Objectifs
- Installation Hotspot assistée par IA : formule Simple payante ou Premium payante.
- Enregistrement de routeurs avec facturation immédiate du premier mois.
- Tunnel VPN indépendant de l'abonnement, établi par script individuel collé dans WinBox.
- Portail captif acceptant les tickets physiques et les tickets achetés en ligne.
- Paiements Guinée, portefeuille de crédits GNF, abonnements mensuels.
- Espaces Super Admin, technicien, client et revendeur.

## Architecture cible
- Frontend : React + TypeScript.
- Backend : Node.js + TypeScript.
- Données : Supabase / PostgreSQL avec RLS.
- Intégrations : RouterOS, VPN, passerelles de paiement et notifications.

## Règles structurantes
1. L'ajout d'un routeur facture immédiatement un mois au portefeuille du payeur désigné.
2. Le statut d'abonnement est indépendant du statut du tunnel.
3. Le tunnel est provisionné par un script unique que le technicien colle dans WinBox.
4. Les tickets physiques et en ligne utilisent le même moteur de validité/authentification.
5. Un ticket en ligne n'est émis qu'après confirmation serveur du paiement.
6. Une réinstallation ne déclenche pas une nouvelle facturation mensuelle.
7. Les secrets MikroTik ne sont jamais exposés au navigateur.

## Structure
- `docs/` : architecture, règles métier et décisions.
- `supabase/migrations/` : schéma SQL versionné.
- `mikrotik/` : modèles RouterOS contrôlés et scripts de déploiement.
- `frontend/` : interfaces utilisateur.
- `backend/` : API et services métier.
- `tests/` : tests unitaires, intégration et sécurité.

## Statut
Socle de conception initial. Les intégrations de paiement et les opérations RouterOS nécessitent des identifiants marchands, environnements de test et routeurs de validation avant activation en production.


## Phase 2 — Authentification et gestion opérationnelle

Le dépôt contient maintenant :
- une barrière de connexion Supabase Auth ;
- des écrans de gestion des techniciens, clients, sites, routeurs et portefeuilles ;
- une API qui vérifie le jeton Supabase de l'utilisateur et conserve le contexte RLS ;
- une isolation des clients par technicien ;
- une procédure SQL atomique qui débite le premier mois lors de l'enregistrement d'un routeur ;
- un tarif mensuel configurable en crédits et un équivalent GNF figé dans le journal financier ;
- un workflow GitHub Actions pour compiler le frontend et le backend.

Voir [docs/phase-2-setup.md](docs/phase-2-setup.md) avant le premier déploiement.

**Attention :** le projet Supabase dédié n'a pas encore été créé ou relié. Les migrations doivent être appliquées sur une base dédiée à SIB WiFi Manager avant d'activer l'application. Ne pas réutiliser une base d'un autre produit.

## Phase 3 — Préparation des paiements et recharges

La migration `0005_payment_intents_and_topups.sql` ajoute :
- les intentions de paiement Mobile Money et checkout ;
- un journal des événements webhook avec déduplication ;
- la confirmation serveur d'une recharge de crédits ;
- une écriture atomique du portefeuille et du journal financier ;
- une fonction SQL réservée à `service_role`.

Documentation : [docs/phase-3-payments.md](docs/phase-3-payments.md).

Cette phase prépare l'intégration ; elle ne déclenche aucun paiement réel. Les connecteurs Orange Money, MTN MoMo, Chap Chap Pay et Monerails doivent être finalisés à partir de leurs spécifications officielles et des accès marchands.

## Phase 4 — Renouvellements, invitations et tickets physiques

- renouvellement des abonnements avec période de grâce et suspension en cas d'impayé ;
- invitations sécurisées des techniciens, clients et revendeurs par un super administrateur ;
- génération de lots de tickets physiques avec identifiants cryptographiquement aléatoires ;
- mots de passe stockés sous forme de hash et secret chiffré, jamais en clair ;
- appels administratifs limités au backend avec la clé Supabase secrète.

Voir [docs/phase-4-renewals-invites-tickets.md](docs/phase-4-renewals-invites-tickets.md).

## Phase 5 — Vente de tickets Wi-Fi en ligne

La migration `0007_online_ticket_sales.sql` ajoute un catalogue de forfaits, les commandes directes et les intentions de paiement sans portefeuille. L'API expose `GET /api/v1/ticket-plans` et `POST /api/v1/ticket-orders`. Les commandes sont idempotentes via l'en-tête `Idempotency-Key`.

**Important :** les adaptateurs Orange Money, MTN MoMo, Chap Chap Pay et Monerails ne sont pas encore branchés. L'API ne fabrique aucun lien de paiement et ne délivre aucun ticket avant confirmation opérateur authentifiée. Voir [docs/phase-5-online-ticket-sales.md](docs/phase-5-online-ticket-sales.md).

## Phase 6 — Confirmation et délivrance atomique

La migration `0008_atomic_online_ticket_fulfilment.sql` ajoute une transaction de confirmation serveur : vérification du montant, verrouillage commande/paiement, déduplication de l'événement, création du lot et des tickets, puis passage de la commande à `fulfilled`. Le service `backend/src/services/online-ticket-fulfilment.ts` prépare les identifiants aléatoires, hashés et chiffrés.

**Aucune notification opérateur n'est encore acceptée directement** : l'appel doit provenir d'un adaptateur qui vérifie les signatures et le statut final avec les spécifications marchandes officielles. Le mécanisme sécurisé de remise des identifiants à l'acheteur reste à réaliser. Voir [docs/phase-6-payment-confirmation-fulfilment.md](docs/phase-6-payment-confirmation-fulfilment.md).


## Phase 7 — Livraison sécurisée des tickets

Ajout d'un jeton de récupération aléatoire, stocké uniquement sous forme de hash, valable 30 minutes et consommable une seule fois. L'API `POST /api/v1/ticket-delivery/claim` restitue les identifiants après consommation atomique du jeton et déchiffrement côté serveur. Le lien utilise un fragment `#token=` retiré immédiatement par le navigateur ; le jeton est ensuite transmis uniquement dans le corps POST, jamais dans la query string ou le chemin.

La notification SMS, e-mail ou WhatsApp et les adaptateurs Mobile Money restent à connecter avec les API officielles. Appliquer la migration `0009_one_time_ticket_delivery.sql` après les migrations précédentes. Voir [docs/phase-7-secure-ticket-delivery.md](docs/phase-7-secure-ticket-delivery.md).


## Phase 8 — Paiements Guinée

Intégrations backend documentées et préparées pour Monerails (encaissement GNF Orange Money / MTN MoMo) et Chap Chap Pay (checkout E-Commerce, Orange Money / MTN MoMo et autres moyens affichés par le marchand). Les callbacks sont vérifiés par HMAC sur le corps brut, puis le statut et le montant sont relus côté fournisseur avant l'émission des tickets. Les clés test/live et secrets webhook restent côté serveur.

La file de notification conserve le jeton de récupération chiffré ; l'envoi effectif SMS/e-mail/WhatsApp attend encore le raccordement d'un transport. Les fournisseurs sont inactifs tant que les secrets marchands ne sont pas configurés. Voir [docs/phase-8-payment-providers-guinea.md](docs/phase-8-payment-providers-guinea.md).


### Migrations additionnelles (phases 8–9)

- `0010_ticket_delivery_notification_outbox.sql` : file de notifications avec jeton chiffré.
- `0011_atomic_ticket_delivery_token_issue.sql` : émission atomique du jeton hashé et de la notification.
- `0012_bind_order_to_ticket_batch.sql` : rattachement explicite de chaque commande à son lot de tickets pour éviter toute confusion entre commandes.

Appliquer les migrations dans l'ordre jusqu'à `0012` avant les tests de bout en bout.

## Phase 9 — Portail public de récupération

Le frontend expose désormais `/ticket-claim`, sans authentification client. Après ouverture du lien sécurisé, le portail consomme le jeton à usage unique, affiche les tickets récupérés, permet de copier les identifiants et propose une version imprimable. La page ne conserve pas les identifiants dans le stockage navigateur et applique une politique `no-referrer`.

Configuration : renseigner `VITE_API_BASE_URL` dans `frontend/.env` avec l'origine HTTPS du backend. Si frontend et API partagent la même origine, laisser la variable vide. Voir [docs/phase-9-public-ticket-claim.md](docs/phase-9-public-ticket-claim.md).

**Limites inchangées :** le transport de notifications SMS/e-mail/WhatsApp n'est pas encore connecté ; le projet Supabase et les migrations `0001` à `0012` ne sont pas encore déployés ; aucun paiement réel n'a été exécuté.
## Phase 10 — Notifications automatiques

Le backend comprend un worker protégé pour la file de livraison : `POST /internal/jobs/notifications/run`. Les adaptateurs Resend (e-mail), Meta WhatsApp Cloud API (modèle Utility approuvé) et Twilio SMS sont préparés. Les notifications WhatsApp et SMS nécessitent un consentement explicite enregistré sur la commande. Le worker utilise un bail SQL, `SKIP LOCKED`, des reprises bornées et une file morte.

Le statut `submitted` confirme l'acceptation par l'API du fournisseur, pas encore la réception sur l'appareil du client. Les reçus finaux doivent être raccordés aux webhooks des fournisseurs. En Guinée, vérifier les règles Twilio et faire préenregistrer le Sender ID avant d'activer le SMS.

Appliquer les migrations `0013_notification_worker.sql`, `0014_whatsapp_delivery_consent.sql` et `0015_notification_consent_enforcement.sql` après `0012`. Configurer les variables backend listées dans `backend/.env.example`. Le worker n'enverra rien tant que les secrets fournisseurs ne sont pas configurés.

Voir [docs/phase-10-notification-worker.md](docs/phase-10-notification-worker.md).

## Premier démarrage — administrateur

Le projet Supabase est déployé, mais la base ne contient encore aucun utilisateur ni organisation. Suivre [docs/initial-admin-bootstrap.md](docs/initial-admin-bootstrap.md) pour créer le compte Auth du premier administrateur, puis lui attribuer le rôle `super_admin` et initialiser son portefeuille à zéro crédit. Cette procédure doit être exécutée manuellement par le propriétaire du projet Supabase ; aucun compte privilégié n'est créé automatiquement.
