import { useState } from "react";
import {
  Activity, ArrowDownRight, ArrowUpRight, Bot, Building2, Cable,
  ChevronDown, CircleDollarSign, CreditCard, LayoutDashboard, Menu,
  Network, Router, Search, Settings2, ShieldCheck, Ticket, Users,
  Wifi, X
} from "lucide-react";

type Section = "Vue générale" | "Routeurs" | "Techniciens" | "Sites clients" | "Tickets" | "Crédits & abonnements" | "Installation IA";

const nav: { label: Section; icon: typeof LayoutDashboard }[] = [
  { label: "Vue générale", icon: LayoutDashboard },
  { label: "Routeurs", icon: Router },
  { label: "Techniciens", icon: Users },
  { label: "Sites clients", icon: Building2 },
  { label: "Tickets", icon: Ticket },
  { label: "Crédits & abonnements", icon: CircleDollarSign },
  { label: "Installation IA", icon: Bot },
];

const stats = [
  { label: "Routeurs enregistrés", value: "—", note: "Données à connecter", icon: Router, tone: "blue" },
  { label: "Tunnels connectés", value: "—", note: "État temps réel à connecter", icon: Cable, tone: "green" },
  { label: "Tickets vendus", value: "—", note: "Ventes à connecter", icon: Ticket, tone: "orange" },
  { label: "Crédits en circulation", value: "—", note: "Portefeuilles à connecter", icon: CircleDollarSign, tone: "purple" },
];

function App() {
  const [active, setActive] = useState<Section>("Vue générale");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [search, setSearch] = useState("");

  return (
    <div className="app-shell">
      {sidebarOpen && <button className="mobile-scrim" aria-label="Fermer le menu" onClick={() => setSidebarOpen(false)} />}
      <aside className={`sidebar ${sidebarOpen ? "sidebar-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark"><span>S</span><i>i</i><span>B</span></div>
          <div><strong>SIB <em>WiFi</em></strong><small>MANAGER</small></div>
          <button className="close-menu" onClick={() => setSidebarOpen(false)} aria-label="Fermer"><X size={18}/></button>
        </div>
        <div className="workspace"><span className="workspace-dot"/><div><b>Soritech Innov Business</b><small>Espace administration</small></div><ChevronDown size={15}/></div>
        <p className="nav-caption">ESPACE DE TRAVAIL</p>
        <nav>
          {nav.map(({ label, icon: Icon }) => (
            <button key={label} className={active === label ? "nav-item active" : "nav-item"} onClick={() => { setActive(label); setSidebarOpen(false); }}>
              <Icon size={18}/><span>{label}</span>{label === "Installation IA" && <span className="new-tag">IA</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="support-card"><div className="support-icon"><ShieldCheck size={18}/></div><b>Réseau sous contrôle</b><p>Connectez vos routeurs pour commencer la supervision.</p></div>
          <button className="nav-item"><Settings2 size={18}/><span>Paramètres</span></button>
          <div className="user-row"><div className="avatar">SC</div><div><b>Administrateur SIB</b><small>Super administration</small></div><ChevronDown size={15}/></div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="top-left"><button className="menu-toggle" onClick={() => setSidebarOpen(true)} aria-label="Ouvrir le menu"><Menu/></button><div className="breadcrumb">SIB WiFi Manager <span>/</span> <b>{active}</b></div></div>
          <div className="top-actions"><label className="search"><Search size={16}/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Rechercher..."/></label><span className="top-status"><i/> Système initialisé</span><div className="avatar">SC</div></div>
        </header>

        <div className="content">
          <div className="page-heading"><div><div className="eyebrow">CENTRE DE PILOTAGE</div><h1>{active}</h1><p>Supervision centralisée de votre infrastructure Wi-Fi.</p></div><button className="primary-button" onClick={() => setActive("Installation IA")}><Bot size={17}/> Nouvelle installation IA</button></div>

          <div className="notice"><div className="notice-icon"><Activity size={18}/></div><div><b>Socle initial prêt à être connecté</b><p>Cette interface est une première base visuelle. Les indicateurs seront alimentés après raccordement de l'API et de Supabase.</p></div></div>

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
          <footer>© {new Date().getFullYear()} Soritech Innov Business · SIB WiFi Manager <span>INNOVER • DÉVELOPPER • CONNECTER</span></footer>
        </div>
      </main>
    </div>
  );
}

export default App;
