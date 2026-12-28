# Phase 5 — Vente de tickets Wi-Fi en ligne

## Ce qui est ajouté
- Catalogue de forfaits Wi-Fi publiables par organisation, client, site et routeur.
- Commandes de tickets avec quantité limitée à 20, coordonnées de l'acheteur et prix figé au moment de la commande.
- Intentions de paiement directes sans portefeuille de crédits pour le motif `online_ticket`.
- Clé d'idempotence obligatoire pour éviter de créer deux commandes lors d'une répétition de requête.
- Contrôles SQL : seul un forfait actif sur un routeur dont l'abonnement est actif peut être commandé.

## Migration
Appliquer `0007_online_ticket_sales.sql` sur la base dédiée SIB WiFi Manager, après les migrations 0001 à 0006.

## Sécurité et limites
La migration prépare le catalogue, la commande et l'intention de paiement. Elle ne crée pas de checkout chez un opérateur et ne marque jamais une commande comme payée. Aucun ticket n'est généré ni livré à ce stade.

La confirmation devra être ajoutée par adaptateur opérateur, avec validation cryptographique de la notification selon la documentation officielle du fournisseur, contrôle du montant/devise/référence, journalisation anti-rejeu, puis une transaction atomique de paiement et de délivrance. Ne jamais considérer une redirection navigateur, une capture d'écran ou un paramètre client comme preuve de paiement.

## Données opérateurs requises
Pour Orange Money, MTN MoMo, Chap Chap Pay et Monerails : documentation marchande officielle, identifiants de sandbox, méthode de signature, URL de notification, procédure de vérification du statut et règles de remboursement. Aucun endpoint ou mécanisme de signature n'est inventé ici.

## RPC backend
`public.create_online_ticket_order` est exécutable uniquement par `service_role`. L'API doit appeler cette fonction exclusivement depuis le backend avec la clé secrète Supabase, jamais depuis le navigateur.
