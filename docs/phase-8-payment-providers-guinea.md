# Phase 8 — Passerelles de paiement Guinée

## Fournisseurs intégrés côté backend

### Monerails
- Création d'un encaissement via `POST https://api.monerails.com/v1/collections`.
- Devise et pays fixés à `GNF` / `GN`.
- Opérateur choisi explicitement : `MTN` ou `ORANGE`.
- Idempotence avec l'en-tête `Idempotency-Key`.
- Le client reçoit le statut et l'action suivante (validation sur téléphone, code USSD ou OTP).
- Webhook `POST /webhooks/monerails` : signature HMAC-SHA256 du timestamp et du corps brut, tolérance de cinq minutes, comparaison en temps constant.
- Avant la délivrance, le backend relit l'encaissement via l'API Monerails et contrôle le statut final, le montant, la devise et la référence client.
- Le mode `livemode` doit correspondre à `MONERAIL_LIVEMODE`.

### Chap Chap Pay
- Création d'un checkout E-Commerce via `POST https://chapchappay.com/api/ecommerce/create`.
- Le client reçoit le `payment_url` à ouvrir dans son navigateur.
- Le `order_id` externe est lié à l'identifiant de l'intention SIB.
- Webhook `POST /webhooks/chap-chap-pay` : vérification HMAC-SHA256 sur les octets bruts avec l'Encryption Password.
- Le backend relit l'opération avec `GET /api/ecommerce/{operation_id}`, contrôle la commande et le montant, et ne délivre que pour le statut `success`.
- Les notifications non définitives restent en attente : Chap Chap Pay documente des callbacks multiples et une transition possible vers `success` après un autre statut. En cas d'erreur de traitement, le tableau de bord Chap Chap Pay permet un renvoi manuel du webhook ; les réponses HTTP d'erreur ne déclenchent pas de nouvelle tentative automatique.

## API SIB

`POST /api/v1/ticket-orders`

Exemple Monerails :
```json
{
  "planId": "UUID_DU_FORFAIT",
  "quantity": 1,
  "buyerName": "Client Exemple",
  "buyerPhone": "2246XXXXXXXX",
  "buyerWhatsAppOptIn": true,
  "provider": "monerails",
  "operator": "ORANGE"
}
```

Exemple Chap Chap Pay :
```json
{
  "planId": "UUID_DU_FORFAIT",
  "quantity": 1,
  "buyerName": "Client Exemple",
  "buyerPhone": "2246XXXXXXXX",
  "buyerEmail": "client@example.com",
  "provider": "chap_chap_pay"
}
```

L'en-tête `Idempotency-Key` est obligatoire. Les montants GNF doivent être des entiers positifs. Une même commande réutilise l'opération de paiement déjà créée au lieu de créer un deuxième checkout.

## Configuration serveur

Monerails :
- `MONERAIL_API_KEY`
- `MONERAIL_WEBHOOK_SECRET` (secret `whsec_...` du webhook)
- `MONERAIL_LIVEMODE=false` en test, `true` uniquement avec la clé live.

Chap Chap Pay :
- `CHAPCHAP_API_KEY`
- `CHAPCHAP_ENCRYPTION_PASSWORD`
- `SIB_PUBLIC_URL` : origine HTTPS de l'API SIB.
- `CHAPCHAP_RETURN_URL` et `CHAPCHAP_CANCEL_URL` : URLs HTTPS de retour frontend.

Ne jamais mettre ces secrets dans le frontend, dans Git ou dans les logs.

## Livraison client
Après confirmation authentifiée, les tickets sont créés atomiquement. Le service crée un jeton de livraison valable 30 minutes, stocke son hash de validation et place le jeton chiffré dans une file de notification. La création du jeton et l'insertion de la notification sont atomiques via la migration `0011_atomic_ticket_delivery_token_issue.sql`.

**Limite actuelle :** les transports SMS, e-mail et WhatsApp ne sont pas encore connectés. Les notifications restent en file d'attente jusqu'à configuration d'un fournisseur de messagerie. Aucun message n'est prétendu envoyé.

## Activation et tests
1. Créer les comptes marchands et obtenir les clés de test.
2. Configurer les secrets côté backend uniquement.
3. Appliquer les migrations `0001` à `0012` sur une base Supabase dédiée.
4. Exposer les callbacks via un domaine HTTPS public.
5. Exécuter des paiements de test sur les deux fournisseurs.
6. Vérifier les signatures invalides, les webhooks rejoués, les montants modifiés, les commandes non payées et les transitions tardives.
7. Ne passer en production qu'après validation KYC, tests opérateur et CI.

Orange Money direct et MTN MoMo direct ne sont pas des adaptateurs séparés : ils sont accessibles ici à travers Monerails ou Chap Chap Pay. Les intégrations directes opérateur restent à part et nécessitent leurs contrats et spécifications marchands.

## Matrice de validation avant production

- Monerails : signature absente/incorrecte, timestamp hors fenêtre, mauvais `livemode`, référence client inconnue, collection non réussie, devise différente, montant différent, événement rejoué.
- Chap Chap Pay : signature HMAC incorrecte, identifiant d'opération inconnu, `order_id` différent, montant différent, callback non-success suivi de success, callback success dupliqué.
- Livraison : jeton expiré, jeton consommé, tentative de réutilisation, notification dupliquée, lot de tickets ne correspondant pas à la commande.
- Exploitation : clés test séparées des clés live, domaine HTTPS, migrations `0001` à `0012`, journalisation sans données sensibles et contrôle des limites de débit.

Le workflow CI compile le frontend et le backend. Un succès de compilation ne remplace pas les tests de paiement de bout en bout avec les comptes marchands de test.
