# Phase 7 — Livraison sécurisée des tickets achetés en ligne

## Comportement
1. Le module de paiement appelle `fulfilVerifiedOnlinePayment` uniquement après validation authentifiée du statut, du montant, de la devise et de la référence auprès du fournisseur.
2. Après création atomique des tickets, le backend génère un jeton aléatoire de 256 bits.
3. Seul le condensat SHA-256 du jeton est enregistré dans `ticket_delivery_tokens`. Le jeton brut est retourné au seul adaptateur serveur de paiement pour remise au canal de notification.
4. Le jeton expire après 30 minutes et ne peut être consommé qu'une seule fois.
5. Le client transmet le jeton à `POST /api/v1/ticket-delivery/claim`. Le backend consomme le jeton dans une transaction SQL, récupère les identifiants chiffrés et déchiffre les mots de passe côté serveur.
6. La réponse contient les identifiants de tickets et porte les en-têtes `Cache-Control: no-store` et `Pragma: no-cache`.

## Endpoint
`POST /api/v1/ticket-delivery/claim`

Corps JSON :
```json
{ "token": "<jeton reçu par le client>" }
```

Le lien est invalidé à la première récupération réussie ou à l'expiration. Une nouvelle récupération ne restitue pas les identifiants.

## Sécurité et limites
- Aucun jeton brut n'est stocké en base.
- La clé AES-256-GCM et le pepper restent exclusivement côté serveur.
- La fonction SQL de consommation est réservée à `service_role`.
- Les erreurs ne révèlent pas si un jeton précis existe.
- Le reverse proxy / WAF doit appliquer une limitation de débit stricte sur cet endpoint et journaliser les abus sans enregistrer le jeton ni les identifiants.
- Le transport doit être HTTPS. Ne jamais mettre le jeton dans les paramètres d'URL, les journaux ou les outils d'analytics.
- Aucun SMS, e-mail ou WhatsApp n'est envoyé automatiquement à ce stade : l'adaptateur de notification doit être connecté après obtention des accès et modèles officiels.
- Les adaptateurs Mobile Money officiels ne sont pas encore configurés ; aucun paiement réel n'est activé.

## Déploiement
Appliquer les migrations dans l'ordre, notamment `0008_atomic_online_ticket_fulfilment.sql` puis `0009_one_time_ticket_delivery.sql`. Vérifier les permissions SQL sur une base de test avant production.

Variables requises :
- `SUPABASE_URL`
- `SUPABASE_SECRET_KEY`
- `TICKET_ENCRYPTION_KEY` : 64 caractères hexadécimaux.
- `TICKET_PASSWORD_PEPPER` : secret d'au moins 32 caractères.

## Tests d'acceptation indispensables
- jeton correct : tickets retournés une seule fois ;
- même jeton réutilisé : refus ;
- jeton expiré ou altéré : refus ;
- commande non payée/non livrée : refus ;
- montant différent : aucun ticket émis ;
- événements fournisseur dupliqués : aucune seconde commande de tickets ;
- échec de déchiffrement : aucune donnée chiffrée renvoyée au navigateur ;
- endpoint protégé par limitation de débit et HTTPS.
