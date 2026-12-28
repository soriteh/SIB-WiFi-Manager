# SIB WiFi Manager

Plateforme de gestion Hotspot MikroTik multi-techniciens, multi-clients et multi-sites de Soritech Innov Business.

## Objectifs
- Installation Hotspot assistée par IA : formule Simple payante ou Premium payante.
- Enregistrement de routeurs avec facturation immédiate du premier mois.
- Tunnel VPN indépendant de l'abonnement, établi par script individuel collé dans WinBox.
- Portail captif acceptant les tickets physiques et les tickets achetés en ligne.
- Paiements Guinée, portefeuille de crédits GNF, abonnements mensuels.
- Espaces Super Admin, technicien, client et revendeur.

## Architecture cible
- Frontend : React + TypeScript.
- Backend : Node.js + TypeScript.
- Données : Supabase / PostgreSQL avec RLS.
- Intégrations : RouterOS, VPN, passerelles de paiement et notifications.

## Règles structurantes
1. L'ajout d'un routeur facture immédiatement un mois au portefeuille du payeur désigné.
2. Le statut d'abonnement est indépendant du statut du tunnel.
3. Le tunnel est provisionné par un script unique que le technicien colle dans WinBox.
4. Les tickets physiques et en ligne utilisent le même moteur de validité/authentification.
5. Un ticket en ligne n'est émis qu'après confirmation serveur du paiement.
6. Une réinstallation ne déclenche pas une nouvelle facturation mensuelle.
7. Les secrets MikroTik ne sont jamais exposés au navigateur.

## Structure
- `docs/` : architecture, règles métier et décisions.
- `supabase/migrations/` : schéma SQL versionné.
- `mikrotik/` : modèles RouterOS contrôlés et scripts de déploiement.
- `frontend/` : interfaces utilisateur.
- `backend/` : API et services métier.
- `tests/` : tests unitaires, intégration et sécurité.

## Statut
Socle de conception initial. Les intégrations de paiement et les opérations RouterOS nécessitent des identifiants marchands, environnements de test et routeurs de validation avant activation en production.
