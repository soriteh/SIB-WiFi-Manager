# Déploiement de la passerelle RouterOS SIB

## Périmètre de cette version

Le service `gateway/` implémente uniquement la lecture `hotspot.overview` via l'API REST HTTPS de RouterOS v7. Il ne crée pas de tunnel WireGuard, ne configure pas de routeur et n'exécute aucune commande arbitraire.

## Prérequis réseau

1. Héberger la passerelle sur un serveur privé connecté au réseau WireGuard.
2. Attribuer à chaque routeur une adresse IPv4 privée joignable uniquement dans le tunnel.
3. Activer l'API REST HTTPS de RouterOS v7 et installer un certificat TLS de confiance.
4. Créer sur chaque routeur un compte dédié en lecture seule, limité aux ressources Hotspot nécessaires.
5. Ne pas exposer l'API REST du routeur sur Internet.

Le client Node vérifie strictement le certificat TLS. Pour une autorité privée, monter le certificat CA et définir `NODE_EXTRA_CA_CERTS`. Ne pas désactiver la vérification TLS.

## Configuration

Copier `gateway/.env.example` vers un fichier d'environnement non versionné. Définir :
- `GATEWAY_TOKEN` : secret aléatoire d'au moins 32 octets, identique à `ROUTEROS_GATEWAY_TOKEN` dans Vercel.
- `ROUTER_INVENTORY_JSON` : inventaire des routeurs autorisés avec leur UUID SIB, URL HTTPS privée, nom et mot de passe du compte lecture seule.
- `NODE_EXTRA_CA_CERTS` si les certificats sont signés par une CA privée.

Les secrets doivent être fournis par le gestionnaire de secrets de l'hébergeur, jamais committés dans Git.

## Lancement

Depuis ce dossier :
```sh
docker build -t sib-routeros-gateway .
docker run --rm --name sib-routeros-gateway --env-file .env --network host sib-routeros-gateway
```

En production, préférer un réseau privé explicite plutôt que `--network host`, et restreindre le pare-feu entrant à l'API backend SIB.

## Contrôles de sécurité

- Jeton Bearer comparé en temps constant.
- Liste blanche d'UUIDs de routeurs.
- Adresses HTTPS IPv4 privées uniquement.
- Opération unique autorisée : `hotspot.overview`.
- Aucun champ d'identifiant ou de secret renvoyé.
- Timeout des appels RouterOS.
- Compte RouterOS lecture seule recommandé et requis pour le déploiement réel.

## Limites connues avant mise en production

- L'inventaire est injecté par variable d'environnement ; une source de secrets/inventaire centralisée sera nécessaire à grande échelle.
- Les permissions exactes du compte RouterOS doivent être validées sur un routeur de test.
- Le service doit être déployé sur un hôte ayant un tunnel WireGuard fonctionnel.
- Les tests d'intégration réels et la vérification des réponses RouterOS restent à effectuer.
