# Déploiement de la passerelle RouterOS SIB

## Périmètre

Le service `gateway/` implémente uniquement la lecture `hotspot.overview` via RouterOS REST HTTPS (RouterOS v7). Il ne crée pas automatiquement les tunnels WireGuard, ne configure pas les routeurs et n'exécute aucune commande arbitraire.

## Architecture réseau recommandée

- La passerelle tourne sur un VPS Linux dédié, avec WireGuard installé sur l'hôte.
- Chaque routeur possède un pair WireGuard et une adresse VPN unique (exemple : `10.80.0.2/32`).
- Le serveur API SIB appelle la passerelle via une URL HTTPS protégée par un jeton serveur.
- Le port RouterOS REST HTTPS (443) n'est accessible que depuis le réseau WireGuard.
- Le port d'entrée de la passerelle doit être filtré par pare-feu ou reverse proxy ; ne pas l'exposer sans TLS et contrôle d'accès.
- Les clés WireGuard privées et les identifiants RouterOS restent hors de Git.

## Configuration WireGuard

Le fichier `gateway/wireguard/sib-gateway-wg0.conf.example` fournit un modèle de pair côté serveur. Installer WireGuard sur l'hôte Linux, générer les clés sur chaque machine, puis créer un bloc `[Peer]` par routeur. Ne jamais réutiliser une clé privée entre appareils.

Exemple de plan d'adressage :
- Passerelle : `10.80.0.1/24`
- Routeur 1 : `10.80.0.2/32`
- Routeur 2 : `10.80.0.3/32`

Le pare-feu doit autoriser uniquement les flux nécessaires entre la passerelle et les IP VPN des routeurs. Les règles exactes dépendent du fournisseur VPS et du pare-feu du site client.

## Prérequis RouterOS

1. Utiliser RouterOS v7 avec REST HTTPS activé.
2. Installer un certificat TLS de confiance sur chaque routeur.
3. Créer un utilisateur technique dédié, en lecture seule, avec les droits minimaux pour les ressources Hotspot.
4. Restreindre le service REST aux adresses du réseau WireGuard.
5. Ne pas exposer l'API REST du routeur sur Internet.

Le client Node vérifie strictement le certificat TLS. Pour une autorité privée, monter le certificat CA et définir `NODE_EXTRA_CA_CERTS`. Ne pas désactiver la vérification TLS.

## Configuration de la passerelle

Copier `gateway/.env.example` vers `.env` (non versionné) et renseigner :
- `GATEWAY_TOKEN` : secret aléatoire d'au moins 32 octets, identique à `ROUTEROS_GATEWAY_TOKEN` dans Vercel.
- `ROUTER_INVENTORY_JSON` : inventaire des routeurs autorisés avec UUID SIB, URL HTTPS privée, utilisateur et mot de passe lecture seule.
- `NODE_EXTRA_CA_CERTS` si les certificats sont signés par une CA privée.

Le fichier `gateway/docker-compose.yml` démarre le service sur le réseau hôte Linux afin qu'il puisse joindre l'interface WireGuard de l'hôte. Cette configuration est destinée à un VPS Linux ; elle n'est pas portable telle quelle sur Docker Desktop Windows.

## Lancement sur le VPS Linux

1. Installer et démarrer WireGuard sur l'hôte, puis vérifier le handshake du pair routeur.
2. Installer Docker Engine et le plugin Compose.
3. Créer le fichier `gateway/.env` à partir du modèle, avec des secrets réels injectés hors Git.
4. Depuis `gateway/`, exécuter :

```sh
docker compose up -d --build
docker compose logs --tail=100
curl http://127.0.0.1:4100/health
```

5. Configurer un reverse proxy HTTPS ou un tunnel d'accès sécurisé vers le port 4100. N'autoriser que le trafic attendu provenant du backend SIB et conserver le contrôle Bearer applicatif.
6. Définir `ROUTEROS_GATEWAY_URL` et `ROUTEROS_GATEWAY_TOKEN` dans les variables d'environnement Vercel du backend, puis redéployer l'API.

## Contrat d'API

`POST /v1/routeros/read`

```json
{
  "routerId": "UUID du routeur SIB",
  "operation": "hotspot.overview"
}
```

La réponse ne contient que des données non secrètes : profils Hotspot, utilisateurs et sessions actives. Les mots de passe, secrets PPP, clés WireGuard et configurations complètes ne sont jamais renvoyés.

## Contrôles et limites

- Jeton Bearer comparé en temps constant.
- Limitation en mémoire à 120 requêtes/minute par client et 60 requêtes/minute par routeur, avec un plafond de 10 000 clés de limitation ; compléter impérativement par des limites au reverse proxy/pare-feu en production. Ces compteurs sont locaux au processus et ne remplacent pas une limitation distribuée.
- Liste blanche d'UUIDs de routeurs.
- URL HTTPS IPv4 privée uniquement.
- Opération unique autorisée : `hotspot.overview`.
- Timeout des appels RouterOS.
- Compte RouterOS lecture seule requis.
- L'inventaire est injecté par variable d'environnement ; une source de secrets centralisée sera nécessaire à grande échelle.
- Les permissions exactes du compte RouterOS doivent être validées sur un routeur de test.
- La passerelle doit être installée sur un hôte disposant d'un tunnel WireGuard fonctionnel.
- Les tests d'intégration réels restent à effectuer avant d'annoncer une connexion MikroTik opérationnelle.
