import { Bot, Cable, CreditCard, RadioTower, ShoppingCart, Store, Ticket, Users, Wifi } from "lucide-react";

const modules = [
  { title: "Hotspot & Mikhmon", description: "Profils Hotspot, utilisateurs, sessions actives, génération de vouchers et rapports.", icon: Wifi, state: "Interface à raccorder", tone: "blue" },
  { title: "Routeurs MikroTik", description: "Inventaire multi-organisations, état des équipements et contrôle d'accès RouterOS côté serveur.", icon: RadioTower, state: "Base existante", tone: "green" },
  { title: "VPN & tunnels", description: "Provisionnement WireGuard, clés par routeur, révocation et surveillance des tunnels.", icon: Cable, state: "Infrastructure à déployer", tone: "purple" },
  { title: "Paiements", description: "Orange Money, MTN MoMo, Chap Chap Pay et Monerails avec confirmation serveur avant livraison.", icon: CreditCard, state: "Intégrations à configurer", tone: "orange" },
  { title: "Ventes & tickets", description: "Vente en ligne, lots physiques, livraison sécurisée et rapprochement des commandes.", icon: Ticket, state: "Socle existant", tone: "blue" },
  { title: "Revendeurs", description: "Portefeuilles, affectation des lots, ventes, commissions et versements partiels.", icon: Store, state: "À développer", tone: "orange" },
  { title: "Assistant IA", description: "Diagnostic guidé, génération de configuration contrôlée et vérifications avant déploiement.", icon: Bot, state: "À développer", tone: "purple" },
  { title: "Multi-clients", description: "Isolation stricte des organisations, rôles, techniciens, clients et espaces de travail.", icon: Users, state: "Socle en place", tone: "green" },
];

export default function HybridHub() {
  return <section className="management-page">
    <div className="page-heading">
      <div><div className="eyebrow">SIB WIFI PLATFORM</div><h1>Hotspot & services avancés</h1><p>Une plateforme unifiée inspirée de Mikhmon, enrichie par les paiements, le VPN, l'IA et la gestion multi-clients.</p></div>
    </div>
    <div className="notice"><div className="notice-icon"><Wifi size={18}/></div><div><b>Architecture hybride SIB</b><p>Les modules sont regroupés dans un même espace. Les états ci-dessous distinguent les fonctions déjà présentes des intégrations qui nécessitent encore un raccordement technique. Aucun accès RouterOS ou paiement n'est simulé comme opérationnel.</p></div></div>
    <div className="management-grid">
      {modules.map(({ title, description, icon: Icon, state, tone }) => <article className="management-card" key={title}>
        <div className={`stat-icon ${tone}`}><Icon size={19}/></div>
        <h3>{title}</h3>
        <p>{description}</p>
        <span className="status-chip">{state}</span>
      </article>)}
    </div>
    <article className="data-panel">
      <div className="data-panel-head"><h2>Architecture d'exécution</h2><span className="status-chip">Cible technique</span></div>
      <div className="data-row"><div className="data-avatar">01</div><div><b>Frontend multi-tenant</b><small>Console Super Admin, espace administrateur client, techniciens et revendeurs.</small></div></div>
      <div className="data-row"><div className="data-avatar">02</div><div><b>API sécurisée SIB</b><small>Contrôle des rôles, isolation par organisation, journal d'audit et tâches asynchrones.</small></div></div>
      <div className="data-row"><div className="data-avatar">03</div><div><b>Connecteurs réseau et paiement</b><small>RouterOS API via tunnel sécurisé, WireGuard et webhooks de paiement vérifiés.</small></div></div>
      <div className="data-row"><div className="data-avatar">04</div><div><b>Automatisation et IA</b><small>Assistant de configuration avec validation humaine avant toute modification réseau sensible.</small></div></div>
    </article>
  </section>;
}
