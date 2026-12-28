# Phase 10 — Service de notifications et file de livraison

## Canaux
- E-mail : Resend API. Le service utilise une clé d'envoi limitée, un domaine expéditeur vérifié et une clé d'idempotence basée sur l'identifiant de notification.
- WhatsApp : Meta WhatsApp Cloud API avec un modèle Utility approuvé. Le corps du modèle doit contenir exactement deux variables texte dans cet ordre : nom du client, URL de récupération.
- SMS : Twilio Programmable Messaging. Pour la Guinée, configurer un Sender ID alphanumérique préenregistré et vérifier les opérateurs ciblés. Twilio indique que les Sender IDs alphanumériques doivent être préenregistrés et que les long codes internationaux ne sont pas pris en charge sur MTN et Sotelgui.

## Consentement
- L'e-mail est utilisé lorsque le client a fourni une adresse e-mail.
- WhatsApp n'est sélectionné que si `buyer_whatsapp_opt_in=true`.
- SMS n'est sélectionné que si `buyer_sms_opt_in=true`.
- Le point de vente doit recueillir le consentement explicite correspondant avant d'envoyer la commande. Les deux colonnes sont à `false` par défaut. Le worker vérifie à nouveau ces indicateurs au moment de réserver la notification, y compris pour les anciennes lignes de la file.
- Une commande en ligne doit fournir une adresse e-mail ou accepter explicitement l'un des canaux téléphone.

## Worker
Endpoint interne : `POST /internal/jobs/notifications/run`.
En-tête requis : `x-sib-job-secret: <SCHEDULER_SECRET>`.
Corps facultatif : `{ "limit": 10 }` (maximum 50).

Le worker réserve les lignes via `FOR UPDATE SKIP LOCKED`, pose un bail de 90 secondes, déchiffre le jeton en mémoire, construit un lien HTTPS `/ticket-claim#token=...`, envoie par le canal choisi et enregistre l'identifiant fournisseur. Les erreurs temporaires sont retentées avec backoff exponentiel ; les erreurs de configuration ou définitives vont en file morte (`dead_letter`) pour intervention.

Le statut `submitted` signifie que l'API du fournisseur a accepté la soumission et retourné un identifiant. Il ne signifie pas que le terminal du destinataire a confirmé la réception. Le statut `delivered` est réservé à une future intégration des webhooks de reçus de livraison.

## Configuration backend
- `TICKET_CLAIM_BASE_URL` : origine HTTPS du frontend.
- Resend : `RESEND_API_KEY`, `RESEND_FROM`.
- WhatsApp : `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_GRAPH_API_VERSION`, `WHATSAPP_TICKET_TEMPLATE_NAME`, `WHATSAPP_TICKET_TEMPLATE_LANGUAGE`.
- Twilio : `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_SMS_SENDER_ID`, éventuellement `TWILIO_STATUS_CALLBACK_URL`.
- `SCHEDULER_SECRET` protège le worker.

## Déploiement
Appliquer les migrations `0013_notification_worker.sql`, `0014_whatsapp_delivery_consent.sql` et `0015_notification_consent_enforcement.sql` après `0012`. Configurer les secrets dans l'environnement backend uniquement. Programmer l'appel du worker à intervalle court (par exemple toutes les minutes) après les tests en environnement marchand.

## Limites / précautions
- Aucun secret de fournisseur n'est commité dans Git.
- Le worker ne journalise ni le jeton, ni les tickets, ni le destinataire.
- Les erreurs sont stockées sous forme de codes techniques limités.
- Les tentatives Twilio / WhatsApp peuvent être ambiguës après un timeout réseau : vérifier l'état fournisseur avant une relance manuelle pour éviter un doublon.
- La livraison SMS en Guinée dépend des Sender IDs autorisés et des réseaux destinataires ; ne pas activer avant validation opérateur.
- Aucun message n'est envoyé tant que les clés, l'expéditeur, le modèle WhatsApp approuvé et le consentement client ne sont pas configurés.

## Références techniques
- Meta WhatsApp Cloud API : https://developers.facebook.com/documentation/business-messaging/whatsapp/overview
- Resend Email API et idempotence : https://resend.com/features/email-api et https://resend.com/docs/dashboard/emails/idempotency-keys
- Twilio Messages API : https://www.twilio.com/docs/messaging/api/message-resource
- Twilio SMS Guidelines Guinée : https://www.twilio.com/en-us/guidelines/gn/sms