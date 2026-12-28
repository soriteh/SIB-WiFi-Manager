# Phase 2 — Authentification, clients, sites et routeurs

## 1. Supabase
Créer un projet Supabase dédié à SIB WiFi Manager. Ne pas réutiliser la base SIB Gestion, SIB Stock ou IMBS Group.

Appliquer les migrations dans cet ordre :
1. `supabase/migrations/0001_initial_core.sql`
2. `supabase/migrations/0002_harden_tenant_rls.sql`
3. `supabase/migrations/0003_atomic_router_registration.sql`
4. `supabase/migrations/0004_technician_client_isolation.sql`

La migration 0003 impose le paiement du premier mois lors de l'enregistrement d'un routeur. Le tarif mensuel est défini dans `organizations.router_monthly_credits` et le taux dans `exchange_rates`.

Avant d'activer les opérations de facturation, créer au moins un taux de change valide et un portefeuille alimenté. Le solde est en crédits ; l'équivalent GNF est figé dans chaque écriture de transaction.

## 2. Frontend
Copier `frontend/.env.example` vers `frontend/.env` puis renseigner :
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY` (clé publishable ou anon)

Ne jamais mettre la clé `service_role` dans le navigateur.

Installation locale :
```bash
cd frontend
npm install
npm run dev
```

## 3. API
Copier `backend/.env.example` vers `backend/.env` puis renseigner :
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `CORS_ORIGIN`

L'API vérifie chaque jeton via Supabase Auth et effectue les requêtes avec le jeton de l'utilisateur. Les autorisations de lignes restent appliquées par RLS.

```bash
cd backend
npm install
npm run dev
```

## 4. Provisionnement initial
Le compte Super Admin et l'organisation initiale doivent être créés par un processus d'administration sécurisé, pas par une inscription publique ouverte. Ensuite :
- attribuer le rôle `super_admin` dans `organization_members`;
- créer le portefeuille du technicien ou du client;
- ajouter le taux de conversion GNF/crédit dans `exchange_rates`;
- régler `organizations.router_monthly_credits`.

## 5. Ajout d'un routeur
L'interface appelle la fonction RPC `register_router_with_first_month`. Cette fonction :
- vérifie le rôle du technicien;
- vérifie la cohérence client/site/organisation;
- vérifie le portefeuille payeur et le solde;
- débite le premier mois en crédits;
- inscrit l'équivalent GNF et le taux utilisé;
- crée la période d'abonnement d'un mois;
- inscrit une trace d'audit.

Le tunnel VPN n'est pas créé par cette opération. Il sera provisionné séparément au moyen d'un script propre au routeur, collé dans WinBox.

La migration 0004 limite chaque technicien à ses clients affectés (`assigned_technician_id`). Le Super Admin conserve la visibilité globale. Les portefeuilles et journaux sont également filtrés selon le propriétaire et le portefeuille client affecté.

## 6. Limites de cette phase
- Les invitations de techniciens et clients via Auth Admin ne sont pas encore développées.
- Le rechargement des crédits et les renouvellements automatiques ne sont pas encore activés.
- Le moteur VPN, RouterOS et l'assistant IA ne sont pas encore connectés.
- Les paiements mobiles ne sont pas encore intégrés.
