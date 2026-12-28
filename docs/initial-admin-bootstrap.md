# Initialisation du premier administrateur

Ce guide sert uniquement au premier démarrage de SIB WiFi Manager. Il ne crée aucun compte Auth et ne demande aucun mot de passe ou secret dans le dépôt.

## Pré-requis

1. Ouvrir le projet Supabase dédié `sib-wifi-manager`.
2. Dans **Authentication → Users**, créer/inviter le compte du premier administrateur avec son adresse e-mail professionnelle.
3. Vérifier que l'utilisateur a bien accepté l'invitation ou que son compte apparaît dans la liste.
4. Ouvrir **SQL Editor** avec un compte propriétaire du projet.

## Créer l'organisation SIB et attribuer le rôle super_admin

Remplacer uniquement l'adresse e-mail et le nom ci-dessous par les valeurs du compte Auth qui vient d'être créé. Exécuter le script une seule fois avec le compte de la personne qui doit réellement administrer la plateforme.

```sql
begin;

do $$
declare
  v_user_id uuid;
  v_org_id uuid;
  v_email text := 'ADMIN_EMAIL_A_REMPLACER';
  v_full_name text := 'NOM ADMINISTRATEUR A REMPLACER';
begin
  select id into strict v_user_id
  from auth.users
  where lower(email) = lower(v_email);

  insert into public.profiles (id, full_name, preferred_language)
  values (v_user_id, v_full_name, 'fr')
  on conflict (id) do update
    set full_name = excluded.full_name,
        preferred_language = 'fr';

  insert into public.organizations (name, slug, status, created_by)
  values ('Soritech Innov Business', 'soritech-innov-business', 'active', v_user_id)
  on conflict (slug) do nothing;

  select id into strict v_org_id
  from public.organizations
  where slug = 'soritech-innov-business';

  insert into public.organization_members (organization_id, user_id, role, is_active)
  values (v_org_id, v_user_id, 'super_admin', true)
  on conflict (organization_id, user_id) do update
    set role = 'super_admin',
        is_active = true;

  insert into public.credit_wallets (organization_id, owner_user_id, balance_credits, currency)
  values (v_org_id, v_user_id, 0, 'GNF')
  on conflict (organization_id, owner_user_id)
    where owner_user_id is not null
    do nothing;
end
$$;

commit;
```

## Vérifications après exécution

- Se connecter sur le frontend SIB WiFi Manager avec le compte Auth créé.
- Ouvrir **Techniciens / Sites clients / Routeurs** : le message « Aucune organisation ne vous est encore attribuée » doit avoir disparu.
- Vérifier que l'organisation `Soritech Innov Business` et le rôle `super_admin` sont présents dans `organization_members`.
- Le portefeuille est initialisé à **0 crédit**. Aucun crédit ni paiement n'est créé automatiquement.
- Définir ensuite le taux GNF/crédit et le mode de recharge avant d'enregistrer le premier routeur, car son premier mois est débité immédiatement.

## Sécurité

- Ne jamais attribuer `super_admin` à une adresse non vérifiée.
- Ne jamais placer la clé Supabase secrète/service_role dans le frontend, GitHub ou ce fichier.
- Ce script est une procédure de bootstrap opérateur, pas une route publique de l'API.
