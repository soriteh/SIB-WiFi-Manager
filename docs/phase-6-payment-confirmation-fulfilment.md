# Phase 6 — Confirmation de paiement et délivrance atomique

## Transaction SQL
La migration `0008_atomic_online_ticket_fulfilment.sql` expose `public.fulfil_paid_online_ticket_order`, exécutable uniquement avec `service_role`.

La routine :
1. verrouille l'intention de paiement et la commande ;
2. vérifie le motif `online_ticket`, le montant payé, la référence et la quantité ;
3. déduplique l'événement opérateur ;
4. crée le lot de tickets de type `online` et les tickets vendus ;
5. marque l'intention payée et la commande délivrée ;
6. journalise l'opération.

Toutes ces écritures sont dans une transaction PostgreSQL. Une erreur annule l'ensemble.

## Service backend
`backend/src/services/online-ticket-fulfilment.ts` génère des identifiants aléatoires, conserve un hash du mot de passe et chiffre le secret avec AES-256-GCM. Le service n'accepte qu'un objet de paiement déjà vérifié par un adaptateur opérateur de confiance.

Les identifiants en clair ne sont ni enregistrés ni retournés par ce service. Le mécanisme de remise au client (jeton à usage unique avec expiration, puis notification) reste à implémenter.

## Limite de sécurité non négociable
Aucun webhook public opérateur n'est activé dans cette phase. Les adaptateurs Orange Money, MTN MoMo, Chap Chap Pay et Monerails doivent vérifier la signature selon les documents officiels, puis vérifier le statut final, la devise, le montant, la référence marchande et l'identifiant d'événement avant d'appeler le service.

Ne jamais appeler ce service depuis une route publique qui accepte simplement un champ `paid=true`, une redirection navigateur ou une preuve fournie par l'acheteur.

## Configuration
Requiert `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `TICKET_ENCRYPTION_KEY` (64 caractères hexadécimaux) et `TICKET_PASSWORD_PEPPER` (32 caractères minimum). La clé secrète Supabase reste côté serveur.
