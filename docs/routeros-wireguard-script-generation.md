# Génération du script de connexion MikroTik RouterOS v7

Le script `gateway/scripts/generate-routeros-wireguard-rsc.sh` génère un fichier d'import RouterOS v7 à partir d'un pair WireGuard déjà provisionné par `provision-wireguard-peer.sh`.

## Prérequis

- VPS Linux avec WireGuard actif (interface `wg0` par défaut) ;
- pair routeur déjà créé par le script de provisionnement ;
- clé privée du routeur conservée dans `/etc/wireguard/sib-peer-keys/<slug>.key`, propriétaire root, permissions `0600` ;
- `wg` et Python 3 installés.

## Générer le fichier

Depuis le répertoire `gateway/scripts`, en adaptant le slug, l'adresse VPN, l'endpoint public et le chemin de sortie :

```sh
sudo ./generate-routeros-wireguard-rsc.sh site-conakry-01 10.80.0.2 vpn.example.net:51820 /root/secure/site-conakry-01.rsc
```

Le générateur lit la clé privée depuis le fichier protégé, récupère la clé publique de la passerelle depuis l'interface WireGuard active et écrit un fichier RouterOS avec permissions `0600`. La clé privée n'est ni affichée, ni transmise à l'API, ni journalisée.

## Importer sur MikroTik

Transférer le fichier au technicien par un canal sécurisé, puis dans le terminal RouterOS v7 :

```routeros
/import file-name=site-conakry-01.rsc
```

Le fichier crée l'interface WireGuard `sib-wg`, ajoute l'adresse VPN /32 et configure le pair de la passerelle avec `allowed-address=10.80.0.0/24` et `persistent-keepalive=25s`. Les blocs vérifient l'existence de l'interface, de l'adresse et du pair avant de les ajouter pour limiter les doublons lors d'une réimportation.

## Contrôles obligatoires après import

Sur le MikroTik :

```routeros
/interface wireguard print detail
/interface wireguard peers print detail
```

Sur le VPS :

```sh
sudo wg show wg0
```

Confirmer le handshake récent et le trafic RX/TX. Adapter séparément le routage, les règles de pare-feu et les restrictions d'accès au réseau VPN selon le site. Le script ne crée pas de règle NAT ni de route par défaut et ne modifie pas la configuration Hotspot.

## Sécurité et limite d'automatisation

Le fichier `.rsc` contient une clé privée et doit être traité comme un secret : permissions `0600`, stockage temporaire, transfert sécurisé et suppression après import/validation. Ne jamais le committer dans Git, l'attacher à un ticket ou l'envoyer dans un chat ordinaire.

Cette brique génère le script côté VPS, mais elle ne consomme pas encore la file Supabase automatiquement et ne distribue pas le fichier via un portail technicien. Le worker privé et le canal de livraison restent nécessaires pour une connexion entièrement automatisée.
