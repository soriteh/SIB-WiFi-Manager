# Worker privé de provisionnement WireGuard

## Fonctionnement

Le processus gateway/src/provisioning-worker.js consomme la file Supabase créée par les migrations 0020–0021 :

1. Appelle claim_router_tunnel_provisioning_requests avec le rôle service uniquement, un lot de 3 demandes et un lease de 180 secondes.
2. Construit un identifiant de pair déterministe à partir de l'UUID du routeur et valide l'adresse du pool VPN.
3. Crée le pair WireGuard sur le VPS avec provision-wireguard-peer.sh si les fichiers du pair n'existent pas encore.
4. Génère le fichier RouterOS v7 via generate-routeros-wireguard-rsc.sh.
5. Enregistre peer_created via finish_router_tunnel_provisioning_request. En cas d'erreur, enregistre un code non sensible et l'état failed.\n6. Interroge les demandes peer_created et lit `wg show wg0 dump`. Si l'adresse /32 exacte possède un handshake récent (moins de 5 minutes), appelle record_router_wireguard_handshake. La RPC active l'allocation, met à jour le routeur et crée/actualise la session WireGuard en état connected.

Le worker reprend un pair existant si les deux fichiers de clé et de configuration sont présents. Il refuse un état partiel afin de ne pas écraser ou régénérer une clé potentiellement déjà installée.

## Configuration

Copier .env.example vers .env sur le VPS, puis renseigner SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY et WG_SERVER_ENDPOINT. La clé service_role doit rester uniquement sur le VPS. Ne jamais la placer dans le frontend, dans Git ou dans une variable d'environnement Vercel exposée au client.

Les chemins par défaut sont :
- clés privées : /etc/wireguard/sib-peer-keys ;
- configuration des pairs : /etc/wireguard/sib-peers ;
- scripts RouterOS : /var/lib/sib-wifi-manager/routeros.

Créer les répertoires avec propriétaire root et permissions 0700. Les fichiers générés sont en 0600.

## Installation avec systemd

Depuis le VPS, installer Node.js 22+, wireguard-tools et Python 3. Copier le dépôt dans /opt/sib-wifi-manager, puis :

```sh
cd /opt/sib-wifi-manager/gateway
npm install --omit=dev
sudo install -d -m 700 /var/lib/sib-wifi-manager/routeros
sudo cp sib-wireguard-worker.service.example /etc/systemd/system/sib-wireguard-worker.service
sudo systemctl daemon-reload
sudo systemctl enable --now sib-wireguard-worker
sudo systemctl status sib-wireguard-worker
```

Renseigner /opt/sib-wifi-manager/gateway/.env avant le démarrage. Le service doit tourner avec les privilèges nécessaires pour gérer l'interface WireGuard et les répertoires de secrets. L'unité systemd limite les écritures aux répertoires explicitement nécessaires.

## Vérification

Consulter les journaux :

```sh
sudo journalctl -u sib-wireguard-worker -f
sudo wg show wg0
sudo ls -l /var/lib/sib-wifi-manager/routeros
```

Après création d'un pair, le statut devient peer_created. Il passe à connected uniquement après observation d'un handshake récent sur l'interface WireGuard du VPS pour l'adresse /32 réservée au routeur. La migration 0034 ajoute les RPC service_role nécessaires à cette confirmation. Le worker ne marque jamais un tunnel connecté sur la seule base de la création du pair.

## Limites de sécurité et mise en service

Le fichier .rsc contient la clé privée du routeur. Il reste sur le VPS, protégé en mode 0600. Ce worker ne fournit volontairement aucune route HTTP de téléchargement et ne transmet aucune clé au navigateur. La livraison au technicien nécessite une fonctionnalité distincte avec authentification, autorisation par organisation, URL à usage unique/expiration courte, journalisation des accès et révocation/suppression après confirmation.

La file de provisionnement ne dispose pas encore d'une politique automatique de reprise des demandes en état failed ; une intervention d'administration est requise après diagnostic. Le worker ne configure pas les routes ni les règles firewall du routeur. La confirmation de handshake prouve que le pair WireGuard a échangé avec la passerelle ; elle ne valide pas à elle seule l'accès aux services internes ou la configuration Hotspot.
