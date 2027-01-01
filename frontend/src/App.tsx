import { useEffect, useState } from "react";
import ManagementPage from "./modules/ManagementPage";
import HybridHub from "./modules/HybridHub";
import { supabase } from "./lib/supabase";
import {
  Activity, ArrowDownRight, ArrowUpRight, Bot, Building2, Cable,
  ChevronDown, CircleDollarSign, CreditCard, LayoutDashboard, LogOut, Menu,
  Network, RefreshCw, Router, Search, Settings2, ShieldCheck, Ticket, Users,
  Wifi, Wrench, X
} from "lucide-react";

type Section = "Vue générale" | "Routeurs" | "Supervision réseau" | "Techniciens" | "Sites clients" | "Tickets" | "Crédits & abonnements" | "Installation IA" | "Paramètres" | "Console plateforme" | "Hotspot & Mikhmon" | "Maintenance";

type AccountRole = "platform_admin" | "organization_admin" | "technician" | "client" | "reseller" | "unknown";

const navGroups: { title: string; items: { label: Section; icon: typeof LayoutDashboard; tag?: string }[] }[] = [
  { title: "PILOTAGE", items: [{ label: "Vue générale", icon: LayoutDashboard }] },
  { title: "INFRASTRUCTURE", items: [
    { label: "Routeurs", icon: Router },
    { label: "Supervision réseau", icon: Activity },
    { label: "Maintenance", icon: Wrench },
    { label: "Sites clients", icon: Building2 },
    { label: "Techniciens", icon: Users },
  ] },
  { title: "SERVICES WI-FI", items: [
    { label: "Hotspot & Mikhmon", icon: Wifi, tag: "HUB" },
    { label: "Tickets", icon: Ticket },
    { label: "Installation IA", icon: Bot, tag: "IA" },
  ] },
  { title: "FINANCES", items: [{ label: "Crédits & abonnements", icon: CircleDollarSign }] },
];

const statDefinitions = [
  { label: "Routeurs enregistrés", note: "Routeurs visibles dans votre espace", icon: Router, tone: "blue" },
  { label: "Tunnels connectés", note: "Connexions VPN actives", icon: Cable, tone: "green" },
  { label: "Tickets vendus", note: "Module tickets à activer", icon: Ticket, tone: "orange" },
  { label: "Crédits en circulation", note: "Solde des portefeuilles accessibles", icon: CircleDollarSign, tone: "purple" },
];

function App() {
  const [active, setActive] = useState<Section>("Vue générale");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [search, setSearch] = useState("");
  const [metrics, setMetrics] = useState(["—", "—", "—", "—"]);
  const [dataConnection, setDataConnection] = useState<"checking" | "online" | "offline" | "unconfigured">("checking");
  const [metricsError, setMetricsError] = useState("");
  const [metricsRefresh, setMetricsRefresh] = useState(0);
  const [accountName, setAccountName] = useState("Compte connecté");
  const [accountEmail, setAccountEmail] = useState("");
  const [accountRole, setAccountRole] = useState<AccountRole>("unknown");
  const [workspaceLabel, setWorkspaceLabel] = useState("Espace client");
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    if (!supabase) return;
    let cancelled = false;
    void (async () => {
      const { data } = await supabase.auth.getUser();
      if (cancelled || !data.user) return;
      const email = data.user.email ?? "";
      const metadataName = data.user.user_metadata?.full_name ?? data.user.user_metadata?.name;
      setAccountName(typeof metadataName === "string" && metadataName.trim() ? metadataName.trim() : email.split("@")[0] || "Compte connecté");
      setAccountEmail(email);
      const platformRole = data.user.app_metadata?.platform_role;
      if (platformRole === "admin") {
        setAccountRole("platform_admin");
        setWorkspaceLabel("Administration globale SIB");
        return;
      }
      const { data: memberships } = await supabase!.from("organization_members")
        .select("organization_id,role")
        .eq("user_id", data.user.id)
        .eq("is_active", true)
        .order("created_at", { ascending: true })
        .limit(1);
      if (cancelled) return;
      const membership = memberships?.[0] as { organization_id: string; role: string } | undefined;
      if (membership) {
        setAccountRole(membership.role === "super_admin" ? "platform_admin" : membership.role as AccountRole);
        const { data: organization } = await supabase!.from("organizations")
          .select("name").eq("id", membership.organization_id).maybeSingle();
        if (!cancelled && organization?.name) setWorkspaceLabel(organization.name);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  async function handleSignOut() {
    if (!supabase || signingOut) return;
    setSigningOut(true);
    const { error } = await supabase.auth.signOut();
    setSigningOut(false);
    if (error) window.alert("La déconnexion a échoué. Réessayez.");
  }

  useEffect(() => {
    if (!supabase) {
      setDataConnection("unconfigured");
      setMetrics(["—", "—", "—", "—"]);
      setMetricsError("Configuration Supabase absente. Vérifiez VITE_SUPABASE_URL et VITE_SUPABASE_ANON_KEY.");
      return;
    }
    if (accountRole === "platform_admin") {
      setDataConnection("online");
      setMetricsError("");
      return;
    }
    let cancelled = false;
    async function loadMetrics() {
      setDataConnection("checking");
      setMetricsError("");
      try {
        const [routerResult, tunnelResult, walletResult] = await Promise.all([
          supabase!.from("routers").select("id", { count: "exact", head: true }),
          supabase!.from("routers").select("id", { count: "exact", head: true }).eq("tunnel_status", "connected"),
          supabase!.from("credit_wallets").select("balance_credits"),
        ]);
        if (cancelled) return;
        const failures = [routerResult.error, tunnelResult.error, walletResult.error].filter(Boolean);
        setDataConnection(failures.length ? "offline" : "online");
        setMetricsError(failures.map(error => error?.message || "Erreur Supabase").join(" · "));
        const credits = (walletResult.data ?? []).reduce((sum, wallet) => sum + Number(wallet.balance_credits ?? 0), 0);
        setMetrics([
          routerResult.error ? "Indisponible" : String(routerResult.count ?? 0),
          tunnelResult.error ? "Indisponible" : String(tunnelResult.count ?? 0),
          "Non disponible",
          walletResult.error ? "Indisponible" : credits.toLocaleString("fr-FR"),
        ]);
      } catch (cause) {
        if (cancelled) return;
        setDataConnection("offline");
        setMetrics(["Indisponible", "Indisponible", "Non disponible", "Indisponible"]);
        setMetricsError(cause instanceof Error ? cause.message : "Impossible de joindre Supabase.");
      }
    }
    void loadMetrics();
    return () => { cancelled = true; };
  }, [accountRole, metricsRefresh]);

  const stats = statDefinitions.map((item, index) => ({ ...item, value: metrics[index] }));

  return (
    <div className="app-shell">
      {sidebarOpen && <button className="mobile-scrim" aria-label="Fermer le menu" onClick={() => setSidebarOpen(false)} />}
      <aside className={`sidebar ${sidebarOpen ? "sidebar-open" : ""} ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
        <div className="brand">
          <div className="brand-mark"><span>S</span><i>i</i><span>B</span></div>
          <div><strong>SIB <em>WiFi</em></strong><small>MANAGER</small></div>
          <button className="close-menu" onClick={() => setSidebarOpen(false)} aria-label="Fermer"><X size={18}/></button><button className="collapse-menu" onClick={() => setSidebarCollapsed(v => !v)} aria-label={sidebarCollapsed ? "Développer le menu" : "Réduire le menu"} title={sidebarCollapsed ? "Développer le menu" : "Réduire le menu"}><Menu size={16}/></button>
        </div>
        <div className="workspace"><span className="workspace-dot"/><div><b>{workspaceLabel}</b><small>{accountRole === "platform_admin" ? "Console Super Admin" : accountRole === "organization_admin" ? "Administration client" : "Espace utilisateur"}</small></div>{accountRole !== "platform_admin" && <ChevronDown size={15}/>}</div>
        <nav className="sidebar-navigation" aria-label="Navigation principale">
          {(accountRole === "platform_admin" ? [{ title: "PLATEFORME SIB", items: [{ label: "Console plateforme" as Section, icon: ShieldCheck }] }] : navGroups).map(group => <div className="nav-group" key={group.title}>
            <p className="nav-caption">{group.title}</p>
            {group.items.map(({ label, icon: Icon, tag }) => (
              <button key={label} title={sidebarCollapsed ? label : undefined} aria-current={active === label ? "page" : undefined} className={active === label ? "nav-item active" : "nav-item"} onClick={() => { setActive(label); setSidebarOpen(false); }}>
                <Icon size={18}/><span className="nav-label">{label}</span>{tag && <span className="new-tag">{tag}</span>}
              </button>
            ))}
          </div>)}
        </nav>
        <div className="sidebar-bottom">
          <div className="support-card"><div className="support-icon"><ShieldCheck size={18}/></div><b>Réseau sous contrôle</b><p>Connectez vos routeurs pour commencer la supervision.</p></div>
          <button title={sidebarCollapsed ? "Paramètres" : undefined} className={active === "Paramètres" ? "nav-item active" : "nav-item"} onClick={() => { setActive("Paramètres"); setSidebarOpen(false); }}><Settings2 size={18}/><span className="nav-label">Paramètres</span></button>
          <div className="user-row"><div className="avatar">{accountName.split(/[\s._-]+/).filter(Boolean).slice(0,2).map(part => part[0]?.toUpperCase()).join("") || "SIB"}</div><div className="user-details"><b>{accountName}</b><small>{accountEmail || "Compte SIB"}</small></div><button className="signout-button" onClick={() => void handleSignOut()} disabled={signingOut} title="Se déconnecter" aria-label="Se déconnecter"><LogOut size={15}/></button></div>
        </div>
      </aside>

      <main className={`main ${sidebarCollapsed ? "main-expanded" : ""}`}>
        <header className="topbar">
          <div className="top-left"><button className="menu-toggle" onClick={() => setSidebarOpen(true)} aria-label="Ouvrir le menu"><Menu/></button><div className="breadcrumb">SIB WiFi Manager <span>/</span> <b>{active}</b></div></div>
          <div className="top-actions"><label className="search"><Search size={16}/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Rechercher..."/></label><span className={"top-status connection-" + dataConnection} title={metricsError || "État de la connexion aux données"}><i/> {dataConnection === "checking" ? "Vérification…" : dataConnection === "online" ? "Services accessibles" : dataConnection === "unconfigured" ? "Configuration requise" : "Connexion indisponible"}</span><div className="avatar">SC</div></div>
        </header>

        <div className="content">
          {active === "Hotspot & Mikhmon" && accountRole !== "platform_admin" ? <HybridHub /> : accountRole === "platform_admin" ? <section className="management-page">
            <div className="page-heading"><div><div className="eyebrow">SUPER ADMIN</div><h1>Console plateforme</h1><p>Espace réservé à l'administration globale de SIB WiFi Manager.</p></div></div>
            <div className="notice"><div className="notice-icon"><ShieldCheck size={18}/></div><div><b>Accès Super Admin détecté</b><p>Cette console est distincte des espaces clients. Les données et opérations d'une organisation ne sont pas exposées ici par les écrans clients.</p></div></div>
            <section className="stats-grid">
              {[["Organisations clientes","Gestion centralisée des espaces"],["Abonnements","Offres et renouvellements"],["Paiements","Transactions et rapprochements"],["Sécurité","Rôles et accès plateforme"]].map(([label,note]) => <article className="stat-card" key={label}><div className="stat-label">{label}</div><div className="stat-value">À configurer</div><div className="stat-note">{note}</div></article>)}
            </section>
            <article className="panel"><div className="panel-head"><div><h2>Console globale</h2><p>Les modules globaux seront raccordés à des API serveur réservées au rôle plateforme.</p></div><span className="soft-pill">Accès isolé</span></div><p>Les administrateurs clients continuent de gérer uniquement leur propre organisation depuis leur espace client.</p></article>
          </section> : active === "Vue générale" ? <>
          <div className="page-heading"><div><div className="eyebrow">"ESPACE CLIENT"</div><h1>{active}</h1><p>"Supervision de l'infrastructure Wi-Fi de votre organisation."</p></div><button className="primary-button" onClick={() => setActive("Installation IA")}><Bot size={17}/> Nouvelle installation IA</button></div>

          <div className={"notice " + (dataConnection === "offline" || dataConnection === "unconfigured" ? "notice-error" : "")}><div className="notice-icon"><Activity size={18}/></div><div><b>{dataConnection === "online" ? "Connexion aux données établie" : dataConnection === "checking" ? "Vérification de la connexion…" : dataConnection === "unconfigured" ? "Configuration Supabase requise" : "Connexion aux données interrompue"}</b><p>{dataConnection === "online" ? "Les services Supabase répondent. Les indicateurs sont actualisés à partir de votre espace." : dataConnection === "checking" ? "Vérification de l’accès aux routeurs, tunnels et crédits." : metricsError || "Vérifiez la connexion réseau et la configuration de l’application."}</p>{dataConnection !== "online" && <button className="secondary-button" onClick={() => setMetricsRefresh(value => value + 1)}><RefreshCw size={14}/> Réessayer</button>}</div></div>

          <section className="stats-grid">
            {stats.map(({ label, value, note, icon: Icon, tone }) => <article className="stat-card" key={label}><div className={`stat-icon ${tone}`}><Icon size={19}/></div><div className="stat-label">{label}</div><div className="stat-value">{value}</div><div className="stat-note">{note}</div></article>)}
          </section>

          <section className="two-column">
            <article className="panel"><div className="panel-head"><div><h2>État de l'infrastructure</h2><p>État des services et composants</p></div><span className="soft-pill">Initialisation</span></div>
              <div className="service-list">
                {[["Gestion des routeurs","En attente de configuration",Router],["Tunnel VPN","Scripts à provisionner",Cable],["Portail captif","Non configuré",Wifi],["Passerelles de paiement","Clés marchandes requises",CreditCard]].map(([name, status, Icon]) => { const I = Icon as typeof Router; return <div className="service-row" key={name as string}><div className="service-symbol"><I size={17}/></div><div><b>{name as string}</b><small>{status as string}</small></div><span className="pending-dot"/> </div>; })}
              </div>
            </article>
            <article className="panel"><div className="panel-head"><div><h2>Démarrage rapide</h2><p>Les premières étapes de mise en service</p></div></div>
              <div className="quick-list">
                <button onClick={() => setActive("Techniciens")}><span className="quick-number">01</span><span><b>Créer un compte technicien</b><small>Définir son portefeuille et ses accès</small></span><ArrowUpRight size={17}/></button>
                <button onClick={() => setActive("Sites clients")}><span className="quick-number">02</span><span><b>Ajouter un client et un site</b><small>Organiser les emplacements Wi-Fi</small></span><ArrowUpRight size={17}/></button>
                <button onClick={() => setActive("Routeurs")}><span className="quick-number">03</span><span><b>Enregistrer un routeur</b><small>Déclencher le premier mois d'abonnement</small></span><ArrowUpRight size={17}/></button>
                <button onClick={() => setActive("Installation IA")}><span className="quick-number">04</span><span><b>Lancer l'assistant IA</b><small>Préparer l'installation Hotspot payante</small></span><ArrowUpRight size={17}/></button>
              </div>
            </article>
          </section>

          <section className="panel rule-panel"><div className="panel-head"><div><h2>Règles opérationnelles</h2><p>Principes appliqués dans SIB WiFi Manager</p></div><ShieldCheck size={20}/></div><div className="rule-grid"><div><b>Abonnement ≠ tunnel VPN</b><p>L'ajout du routeur facture le mois. Le tunnel est établi séparément par script dans WinBox.</p></div><div><b>Tickets physiques + en ligne</b><p>Un même portail accepte les deux origines avec les mêmes règles de validité.</p></div><div><b>Paiement vérifié côté serveur</b><p>Aucun ticket en ligne n'est émis sur la seule base d'une redirection navigateur.</p></div></div></section>
          </> : <ManagementPage section={active} />}
          <footer>© {new Date().getFullYear()} Soritech Innov Business · SIB WiFi Manager <span>INNOVER • DÉVELOPPER • CONNECTER</span></footer>
        </div>
      </main>
    </div>
  );
}

export default App;
