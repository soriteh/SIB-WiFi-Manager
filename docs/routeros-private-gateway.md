# Contrat de passerelle RouterOS privée

## Objectif

L'API SIB WiFi Manager sur Vercel ne maintient aucune connexion persistante vers les routeurs. Elle délègue les opérations à une passerelle privée, joignable uniquement par HTTPS ou réseau privé.

## Authentification

L'API transmet le jeton serveur `ROUTEROS_GATEWAY_TOKEN` dans l'en-tête `Authorization: Bearer`. La passerelle doit :
- comparer le jeton en temps constant ;
- refuser toute requête sans authentification ;
- ne jamais journaliser le jeton ;
- n'accepter que les identifiants de routeurs provisionnés dans son inventaire ;
- vérifier que le routeur est rattaché à un tunnel WireGuard actif ;
- ne jamais accepter d'adresse IP, de port, de commande RouterOS ou d'identifiants arbitraires depuis le navigateur.

## Endpoint attendu

`POST /v1/routeros/read`

Requête :
```json
{
  "routerId": "UUID du routeur SIB",
  "operation": "hotspot.overview"
}
```

Réponse de succès :
```json
{
  "ok": true,
  "routerId": "UUID du routeur SIB",
  "operation": "hotspot.overview",
  "data": {
    "profiles": [],
    "users": [],
    "activeSessions": []
  }
}
```

La passerelle doit limiter la réponse à des champs non secrets :
- profils Hotspot : nom, durée, limites de débit et de données ;
- utilisateurs : nom, profil, statut désactivé/actif, date d'expiration si disponible ;
- sessions actives : utilisateur, adresse IP, MAC, durée et octets transférés.

Ne jamais renvoyer les mots de passe, secrets PPP, clés privées WireGuard ou configurations complètes du routeur.

## Contrôles obligatoires

- Timeout API : 8 secondes.
- Liste blanche d'opérations côté passerelle.
- Les opérations autorisées sont `hotspot.overview` et `system.identity` en lecture seule.
- Aucune commande d'écriture, suppression, redémarrage ou modification de configuration.
- Journaliser l'utilisateur SIB, l'organisation, le routeur, l'opération, le résultat et la durée, sans secrets.
- Appliquer des limites de débit par organisation et routeur.
- Utiliser RouterOS API-SSL (8729) dans le tunnel privé ; ne pas exposer le port API sur Internet.

## Variables backend

`ROUTEROS_GATEWAY_URL` : URL HTTPS de la passerelle privée.
`ROUTEROS_GATEWAY_TOKEN` : jeton aléatoire long, conservé uniquement dans les variables serveur Vercel et sur la passerelle.

Tant que ces deux variables et la passerelle ne sont pas déployées, l'API répond `503 ROUTEROS_GATEWAY_NOT_CONFIGURED`. Le statut de connexion VPN doit également être confirmé avant toute lecture.

## État de livraison

Le client HTTP backend et la route tenant-scoped sont ajoutés au dépôt. Le service passerelle WireGuard/RouterOS n'est pas encore déployé : aucune lecture réelle n'est annoncée comme opérationnelle.
