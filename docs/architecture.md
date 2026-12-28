# Architecture et règles métier — SIB WiFi Manager

## 1. Périmètre
SIB WiFi Manager est une plateforme multi-organisations. Les acteurs sont :
- Super Admin SIB : gouvernance globale, tarifs, prestataires, supervision.
- Technicien : portefeuille de clients, sites, routeurs, interventions.
- Client : ses sites, routeurs, ventes, factures et abonnements.
- Revendeur : tickets attribués, ventes et commissions.
- Utilisateur Wi-Fi : accès au portail captif par ticket physique ou en ligne.

## 2. Installation
Deux offres payantes :
- Simple : diagnostic, Hotspot, profils, tickets physiques et portail standard.
- Premium : Simple + portail personnalisé, boutique en ligne, paiements et émission automatique.

L'IA recueille les paramètres réseau, produit un diagnostic et un plan de configuration. Elle ne génère pas de commandes libres à exécuter sans validation. Les scripts proviennent de modèles versionnés et testés.

## 3. Cycle du routeur
États distincts :
- subscription_status : pending_payment, active, grace, suspended, cancelled, expired.
- tunnel_status : not_configured, script_generated, pending, connected, disconnected, revoked, error.
- hotspot_status : not_installed, installing, active, degraded, failed.

Lors de l'ajout :
1. Vérifier l'autorisation et le payeur.
2. Débiter atomiquement le premier mois de crédits.
3. Créer le routeur et l'abonnement avec une référence de transaction.
4. Générer le script VPN individuel.
5. Attendre que le technicien le colle dans WinBox.
6. Authentifier le routeur et confirmer le tunnel.
7. Installer le Hotspot séparément, après paiement de l'installation choisie.

Le tunnel n'est jamais une condition de facturation. La connexion VPN n'est jamais assimilée à une installation Hotspot réussie.

## 4. Paiement des abonnements
Le payeur par défaut d'un routeur ajouté par un technicien est le technicien. Le client peut être désigné payeur lors de la création ou après transfert autorisé.
Chaque prélèvement conserve : montant en crédits, taux GNF/crédit appliqué, équivalent GNF, portefeuille débité, routeur, période et identifiant idempotent.
Les journaux financiers sont append-only ; les corrections passent par des écritures compensatoires.

## 5. Tickets
Les tickets physiques sont créés par lots ou par revendeurs et peuvent être vendus en espèces. Ils sont activables par identifiant/code sur le portail.
Les tickets en ligne sont créés après webhook de paiement vérifié côté serveur.
Les deux types partagent les règles de durée, validité, appareils, débit, volume et sites autorisés. L'origine du ticket est conservée pour les rapports.

## 6. Sécurité
- RLS PostgreSQL sur toutes les données tenant-scoped.
- Secrets RouterOS chiffrés côté serveur et jamais renvoyés au frontend.
- Scripts VPN uniques, révocables, à durée de validité contrôlée.
- Sauvegarde de configuration avant toute installation.
- Webhooks signés, idempotence et vérification serveur.
- Audit de toutes les actions sensibles.
- Ne pas stocker les secrets en clair dans les logs.
- Pas de suppression destructive des écritures financières.

## 7. Modules
Auth & RBAC, organisations, techniciens, clients, sites, routeurs, VPN, installation IA, Hotspot, tickets physiques, commandes en ligne, paiements, crédits, abonnements, revendeurs, commissions, interventions, notifications, audit.

## 8. Découpage de livraison
1. Socle multi-tenant et sécurité.
2. Clients, techniciens, sites et routeurs.
3. Wallets et abonnements.
4. Scripts VPN et télémétrie.
5. Installation Hotspot assistée par IA.
6. Tickets physiques.
7. Boutique et paiements en ligne.
8. Revendeurs, commissions et rapports.
