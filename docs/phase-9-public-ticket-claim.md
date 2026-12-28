# Phase 9 — Portail public de récupération des tickets

## Parcours client
- Le frontend expose la route publique `/ticket-claim`, sans connexion Supabase.
- Le lien de notification transporte le jeton dans le fragment : `https://DOMAINE_CLIENT/ticket-claim#token=<JETON>`.
- Le navigateur lit le fragment et le retire immédiatement de l'historique avec `history.replaceState`. Le client doit ensuite cliquer explicitement sur « Récupérer mes tickets » ; le jeton est transmis dans le corps JSON de `POST /api/v1/ticket-delivery/claim`.
- Le jeton n'est jamais placé dans la query string, dans un chemin d'URL, dans `localStorage` ou dans `sessionStorage`.
- Le client voit ses codes, noms d'utilisateur, mots de passe, durée et volume du forfait. Il peut copier chaque champ ou imprimer ses tickets.
- Le portail distingue lien manquant, expiré/déjà utilisé et indisponibilité technique.

## Sécurité
- Le endpoint et la transaction SQL de consommation restent les autorités de validation : le frontend n'accorde aucun ticket.
- La récupération ne se déclenche pas au chargement de la page : le clic explicite évite qu'un scanner de liens ou un préchargement de navigateur consomme le jeton à la place du client.
- La page utilise `cache: no-store`, n'envoie pas de cookies et ne conserve pas les identifiants après fermeture/actualisation.
- Le jeton brut est retiré de la barre d'adresse avant l'appel API ; l'API ne le reçoit que dans le corps POST.
- Le backend doit être servi en HTTPS et le reverse proxy/WAF doit appliquer une limitation de débit sur la récupération.
- Les logs, outils d'analytics et enregistrements de session ne doivent jamais collecter les jetons ou identifiants. Voir les recommandations OWASP sur les données sensibles dans les journaux : https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html.

## Configuration frontend
Dans `frontend/.env` :
- `VITE_API_BASE_URL` : origine HTTPS de l'API backend, par exemple `https://api.votre-domaine.gn`.
- Si le frontend et l'API partagent exactement la même origine, laisser cette variable vide.

La route doit être publiée sous le même chemin `/ticket-claim` sur l'hébergement frontend. Les règles SPA doivent renvoyer `index.html` pour cette route.

## Limites restantes
- Le transport SMS, e-mail et WhatsApp n'est pas encore implémenté : aucun message n'est envoyé automatiquement.
- Le worker de notification doit construire le lien avec le fragment `#token=` à partir du jeton déchiffré côté serveur, puis l'envoyer via un canal configuré.
- Les migrations Supabase `0001` à `0012` ne sont pas encore appliquées à un projet de production.
- Aucun paiement réel ni test de bout en bout n'est activé tant que le projet Supabase et les identifiants marchands ne sont pas configurés.

## Tests d'acceptation
1. Ouvrir `/ticket-claim` sans jeton : message « lien incomplet ».
2. Ouvrir un lien avec jeton valide : fragment supprimé avant le POST et tickets affichés.
3. Réutiliser le même jeton : refus.
4. Utiliser un jeton expiré ou altéré : refus sans révéler son existence.
5. Vérifier que le jeton n'apparaît ni dans la requête HTTP URL, ni dans les logs, ni dans l'analytics.
6. Vérifier copie, impression, affichage mobile et absence de données en cache.