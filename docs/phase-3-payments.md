# Phase 3 — Paiements et recharge de crédits

## Ce qui est ajouté

La migration `0005_payment_intents_and_topups.sql` prépare un socle de paiement indépendant des fournisseurs :

- intentions de paiement avec montant GNF, portefeuille cible et crédits attendus ;
- fournisseurs identifiés : Orange Money, MTN MoMo, Chap Chap Pay, Monerails et paiement manuel ;
- références fournisseur uniques ;
- journal des événements webhook avec identifiant d'événement unique ;
- confirmation atomique d'une recharge de crédits ;
- contrôle du montant payé par rapport au montant attendu ;
- protection contre le rejeu d'un même événement ;
- écriture de la transaction de crédit et mise à jour du portefeuille dans la même transaction SQL ;
- fonction de confirmation accessible uniquement au rôle PostgreSQL `service_role`.

## Séquence cible

1. Le backend crée une intention de paiement en état `pending`, avec un montant GNF et une quantité de crédits calculée au taux courant.
2. Le backend demande au fournisseur de paiement de créer une transaction/checkout et enregistre la référence fournisseur.
3. Le client est redirigé vers le checkout ou suit les instructions Mobile Money.
4. Le webhook arrive sur le backend.
5. Le backend vérifie la signature, l'identité du marchand, la référence, le montant, la devise et l'état auprès du fournisseur.
6. Après validation seulement, le backend appelle le RPC public `confirm_credit_topup` (wrapper invoker réservé à `service_role`) avec le client Supabase utilisant la clé `service_role`.
7. La fonction SQL crédite le portefeuille et journalise l'opération de façon atomique et idempotente.

## Sécurité impérative

- Ne jamais considérer la redirection navigateur comme une preuve de paiement.
- Ne jamais créditer sur la seule base d'un statut envoyé par le frontend.
- Ne jamais exposer `SUPABASE_SERVICE_ROLE_KEY`, clés API, secrets webhook ou clés privées dans le frontend.
- Ne pas accepter un webhook sans vérification cryptographique et validation serveur de la transaction.
- Ne pas utiliser un endpoint générique de confirmation public.
- Les règles exactes de signature, endpoints, statuts et rapprochement doivent être implémentés à partir de la documentation officielle et des identifiants marchands de chaque fournisseur. Aucun format de webhook n'est supposé dans cette phase.

## Déploiement

Appliquer les migrations dans l'ordre `0001` à `0005` sur le projet Supabase dédié SIB WiFi Manager. Ne pas appliquer sur une base d'un autre produit.

La migration 0005 crée le schéma et la fonction SQL ; elle ne déclenche aucun paiement réel et ne connecte aucun compte marchand.
