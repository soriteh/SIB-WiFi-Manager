# Collecte périodique des statistiques Hotspot

## Endpoint interne

`POST /internal/jobs/hotspot-snapshots/run`

Authentification obligatoire via l'en-tête `x-sib-job-secret`. La valeur doit correspondre à `SCHEDULER_SECRET` et contenir au moins 32 octets. Ne jamais exposer ce secret au navigateur.

## Fonctionnement

- Sélectionne au maximum 50 routeurs dont le tunnel est déclaré connecté.
- Vérifie qu'un relevé n'a pas déjà été enregistré dans les quatre dernières minutes.
- Interroge la passerelle privée avec l'opération strictement en lecture seule `hotspot.overview`.
- Enregistre le nombre de sessions, utilisateurs, profils, octets entrants et sortants dans `router_hotspot_snapshots`.
- Continue le traitement des autres routeurs si l'un d'eux est indisponible.
- Retourne un résumé sampled / skipped / failed.

## Configuration requise côté backend

- `SUPABASE_URL`
- `SUPABASE_SECRET_KEY` (clé serveur Supabase, jamais côté navigateur)
- `SCHEDULER_SECRET`
- `ROUTEROS_GATEWAY_URL`
- `ROUTEROS_GATEWAY_TOKEN`

La passerelle doit être déployée sur une infrastructure privée accessible depuis l'API. Son inventaire doit contenir les routeurs concernés.

## Planification

Configurer un ordonnanceur externe pour appeler l'endpoint toutes les cinq minutes avec :

```http
POST /internal/jobs/hotspot-snapshots/run
x-sib-job-secret: <SCHEDULER_SECRET>
```

Le worker n'est pas une tâche active tant que l'ordonnanceur et les variables d'environnement ne sont pas configurés. Ne pas appeler cet endpoint depuis le frontend.
