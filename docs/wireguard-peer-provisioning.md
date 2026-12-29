# Provisionnement des pairs WireGuard SIB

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
