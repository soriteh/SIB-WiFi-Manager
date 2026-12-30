# Provisionnement des pairs WireGuard SIB

## File de traitement privée (leases)

La migration `0021_claim_router_tunnel_provisioning_jobs.sql` ajoute des leases et deux fonctions réservées à `service_role` :

- `claim_router_tunnel_provisioning_requests(worker_id, limit, lease_seconds)` réclame atomiquement les demandes en attente ou dont le lease a expiré, avec `FOR UPDATE SKIP LOCKED`.
- `finish_router_tunnel_provisioning_request(request_id, worker_id, status, error_code)` permet au worker propriétaire du lease de publier un état contrôlé.

Les lots sont limités à 10 demandes, les leases à 30–600 secondes et le nombre de tentatives à 10. Les rôles `anon` et `authenticated` ne peuvent pas appeler ces fonctions. Les données retournées ne contiennent aucune clé privée.

La vérification des privilèges a confirmé que `service_role` peut appeler les deux fonctions et que `authenticated` ne le peut pas.

**Limite actuelle :** la file est prête à être consommée, mais aucun worker de production n'est encore déployé. Le worker devra être hébergé dans l'infrastructure privée, utiliser la clé Supabase côté serveur uniquement, puis appliquer les règles de stockage et de livraison sécurisée des paramètres WireGuard avant toute mise en service.

## Demande de provisionnement depuis l'API SIB

Après réservation d'une adresse, un membre autorisé peut créer une demande de provisionnement :

`POST /api/v1/routers/:routerId/tunnel/provision`

La fonction SQL `request_router_tunnel_provisioning(uuid)` vérifie l'identité, l'appartenance à l'organisation, le rôle technicien/administrateur et l'existence d'une réservation active. Elle crée une demande en état `queued`, ou renvoie la demande déjà ouverte pour ce routeur. Une contrainte unique empêche plusieurs demandes ouvertes simultanées.

La réponse HTTP 202 signifie uniquement que la demande est enregistrée. Elle ne signifie pas que le pair WireGuard a été créé ni que le routeur est connecté. Aucun worker privé ne consomme encore cette file, et aucune clé privée n'est générée par cette route.

États prévus : `queued`, `processing`, `peer_created`, `connected`, `failed`, `cancelled`. La prochaine brique d'infrastructure devra consommer la file avec une identité de service restreinte, verrouiller atomiquement les demandes, limiter les tentatives et journaliser uniquement des codes d'erreur non sensibles.

## Réservation d'adresse dans SIB

La migration `supabase/migrations/0019_reserve_router_wireguard_addresses.sql` crée un registre privé des adresses VPN et la fonction `reserve_router_tunnel_address(uuid)`. L'API expose cette réservation via :

`POST /api/v1/routers/:routerId/tunnel/reserve-address`

La réservation est limitée aux membres autorisés de l'organisation du routeur (administrateur d'organisation ou technicien, selon les règles de rôles SIB). Elle est atomique, réutilise l'adresse déjà réservée au routeur et alloue une adresse unique dans le pool `10.80.0.2` à `10.80.0.254`. Les tables ne sont pas directement accessibles aux rôles `anon` et `authenticated` ; l'accès passe par la fonction contrôlée.

Cette opération réserve uniquement l'adresse IP. Elle ne génère pas de clés, ne modifie pas le VPS, ne configure pas MikroTik et ne marque pas le tunnel comme connecté. Le pool doit correspondre au sous-réseau réellement configuré sur le futur serveur WireGuard.

## Script de provisionnement

Le script `gateway/scripts/provision-wireguard-peer.sh` ajoute un pair à l'interface WireGuard du VPS et à sa configuration persistante.

Prérequis :
- Linux avec `wireguard-tools` et Python 3 ;
- interface WireGuard `wg0` déjà configurée et active ;
- fichier serveur `/etc/wireguard/wg0.conf` existant ;
- droits root ;
- variable `WG_SERVER_ENDPOINT` définie avec le DNS/IP public et le port UDP du serveur, par exemple `vpn.example.net:51820`.

Exécution :

```sh
sudo WG_SERVER_ENDPOINT=vpn.example.net:51820 ./provision-wireguard-peer.sh site-conakry-01 10.80.0.2
```

Le script :
1. valide le slug et l'adresse IPv4 privée ;
2. refuse de remplacer un pair existant ou de réutiliser une adresse ;
3. génère une paire de clés WireGuard ;
4. ajoute le pair au fichier WireGuard et à l'interface active ;
5. conserve la clé privée du routeur dans `/etc/wireguard/sib-peer-keys/` avec permissions root-only.

La clé privée du routeur n'est jamais affichée par le script. Elle doit être remise au technicien autorisé par un canal secret approprié, puis supprimée du serveur après confirmation de l'installation, selon la politique de conservation SIB. Ne jamais l'envoyer dans un ticket, un e-mail non chiffré, un chat, un journal ou Git.

## Valeurs à configurer côté MikroTik

Le script affiche les paramètres non secrets :
- clé publique de la passerelle ;
- endpoint public de la passerelle ;
- adresse VPN du routeur ;
- keepalive de 25 secondes.

Le technicien configure ensuite l'interface WireGuard et le pair sur RouterOS, avec une clé privée du routeur obtenue par le canal secret. Le routage et les règles de pare-feu doivent limiter l'accès aux seules ressources nécessaires.

## Limites et contrôles avant automatisation

Cette étape est un outil d'administration local, pas une API publique. Ne pas l'exposer directement à Internet ni l'appeler depuis le navigateur. Pour l'automatisation multi-tenant, il faudra ajouter un service de contrôle d'accès qui vérifie l'organisation propriétaire, réserve atomiquement les adresses VPN, conserve les secrets dans un coffre dédié et journalise les actions sans clé privée.

Tester d'abord sur un routeur de laboratoire. Vérifier le handshake avec `wg show wg0`, la connectivité IP et l'accès REST HTTPS RouterOS depuis le VPS. Le script ne configure pas automatiquement le routeur distant.
