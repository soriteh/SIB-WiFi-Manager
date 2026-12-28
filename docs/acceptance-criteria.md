# Critères d'acceptation — première version

## Socle multi-acteurs
- Un technicien peut gérer plusieurs clients.
- Un client peut posséder plusieurs sites.
- Un site peut posséder plusieurs routeurs.
- Les données sont isolées par organisation et permissions.
- Un client ne peut pas consulter les ressources d'un autre client.

## Routeur et abonnement
- L'ajout d'un routeur facture un mois au portefeuille sélectionné.
- Le payeur par défaut est le technicien créateur.
- Le client peut être choisi comme payeur avec autorisation.
- Le tunnel peut rester non connecté après la facturation.
- Le script VPN est propre au routeur et révocable.
- La reconnexion ou réinstallation ne crée pas de nouvelle mensualité.

## Installation
- L'utilisateur choisit Simple ou Premium.
- Les deux formules sont payantes.
- Le prix est calculé côté serveur.
- L'installation n'est autorisée qu'après paiement confirmé.
- Une sauvegarde est effectuée avant les modifications RouterOS.
- Le plan IA est validé par des modèles de configuration contrôlés.

## Tickets
- Un ticket physique peut être authentifié depuis le portail captif.
- Un ticket en ligne est créé après confirmation serveur.
- Les deux origines utilisent les mêmes règles de validité.
- Un webhook répété ne produit pas plusieurs tickets.

## Finances
- Les mouvements de crédits sont historisés.
- Le taux de conversion est figé sur chaque transaction.
- Le solde ne peut pas devenir négatif.
- Les écritures financières ne sont pas modifiables par le frontend.
- Les remboursements et corrections sont des écritures compensatoires.

## Sécurité
- Aucun secret RouterOS dans le navigateur.
- Webhooks vérifiés et idempotents.
- RLS activé sur les tables tenant-scoped.
- Actions sensibles journalisées.
- Les scripts et secrets peuvent être révoqués.
