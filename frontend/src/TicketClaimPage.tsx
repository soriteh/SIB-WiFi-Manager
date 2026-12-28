import { useEffect, useRef, useState } from "react";
import { AlertCircle, Check, Clipboard, LoaderCircle, Printer, ShieldCheck, Ticket, Wifi } from "lucide-react";

type DeliveredTicket = {
  voucherCode: string;
  username: string;
  password: string;
  durationSeconds: number | null;
  dataLimitBytes: number | null;
};

type ClaimResponse = {
  orderId: string;
  ticketCount: number;
  tickets: DeliveredTicket[];
};

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");

function formatDuration(seconds: number | null): string {
  if (!seconds || seconds <= 0) return "Selon le forfait";
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days) return (days + " j " + (hours ? hours + " h" : "")).trim();
  if (hours) return (hours + " h " + (minutes ? minutes + " min" : "")).trim();
  return minutes + " min";
}

function formatDataLimit(bytes: number | null): string {
  if (!bytes || bytes <= 0) return "Selon le forfait";
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? gb.toFixed(1) + " Go" : Math.round(bytes / 1024 ** 2) + " Mo";
}

export default function TicketClaimPage() {
  const tokenRef = useRef<string | null>(null);
  const claimingRef = useRef(false);
  const [status, setStatus] = useState<"loading" | "ready" | "success" | "invalid" | "error" | "missing">("loading");
  const [result, setResult] = useState<ClaimResponse | null>(null);
  const [copied, setCopied] = useState("");
  const [copyError, setCopyError] = useState("");

  useEffect(() => {
    if (tokenRef.current === null) {
      const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
      tokenRef.current = params.get("token") ?? "";
      // Remove the one-time secret from browser history immediately.
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    if (!/^[A-Za-z0-9_-]{40,60}$/.test(tokenRef.current ?? "")) {
      setStatus("missing");
    } else {
      // Require an explicit customer click. Link scanners and browser prefetchers must not consume the token.
      setStatus("ready");
    }
  }, []);

  async function claimTickets() {
    const token = tokenRef.current ?? "";
    if (claimingRef.current || !/^[A-Za-z0-9_-]{40,60}$/.test(token)) return;
    claimingRef.current = true;
    setStatus("loading");
    try {
      const response = await fetch(API_BASE + "/api/v1/ticket-delivery/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
        body: JSON.stringify({ token }),
        cache: "no-store",
        credentials: "omit",
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 400 || response.status === 410) {
          tokenRef.current = null;
          setStatus("invalid");
          return;
        }
        throw new Error("DELIVERY_REQUEST_FAILED");
      }
      if (!Array.isArray(body.tickets) || body.tickets.length === 0) {
        tokenRef.current = null;
        setStatus("invalid");
        return;
      }
      tokenRef.current = null;
      setResult(body as ClaimResponse);
      setStatus("success");
    } catch {
      setStatus("error");
    } finally {
      claimingRef.current = false;
    }
  }

  async function copy(value: string, key: string) {
    setCopyError("");
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      window.setTimeout(() => setCopied(current => current === key ? "" : current), 1800);
    } catch {
      setCopyError("Copie impossible dans ce navigateur. Sélectionnez le texte manuellement.");
    }
  }

  return (
    <main className="claim-screen">
      <div className="claim-card">
        <header className="claim-brand">
          <div className="claim-mark">S<span>i</span>B</div>
          <div><b>SIB WiFi Manager</b><small>PORTAIL DE RÉCUPÉRATION DES TICKETS</small></div>
        </header>

        {status === "loading" && (
          <section className="claim-state">
            <LoaderCircle className="spin" size={30}/>
            <h1>Récupération de vos tickets</h1>
            <p>Vérification sécurisée de votre demande. Veuillez patienter.</p>
          </section>
        )}

        {status === "ready" && (
          <section className="claim-state">
            <ShieldCheck size={32}/>
            <h1>Votre lien est prêt</h1>
            <p>Appuyez sur le bouton ci-dessous pour récupérer vos tickets Wi-Fi. Le lien ne sera consommé qu'à cette étape.</p>
            <button className="claim-action" onClick={() => void claimTickets()}><Ticket size={16}/> Récupérer mes tickets</button>
            <small className="claim-expiry">Lien à usage unique · Durée de validité : 30 minutes</small>
          </section>
        )}

        {status === "missing" && (
          <section className="claim-state">
            <AlertCircle size={32}/>
            <h1>Lien incomplet</h1>
            <p>Le lien de récupération ne contient pas de jeton valide. Ouvrez le lien complet reçu après votre paiement.</p>
          </section>
        )}

        {status === "invalid" && (
          <section className="claim-state">
            <AlertCircle size={32}/>
            <h1>Lien expiré ou déjà utilisé</h1>
            <p>Pour protéger vos identifiants, le lien ne peut être utilisé qu'une seule fois et pendant une durée limitée. Consultez votre reçu ou contactez le point de vente pour obtenir de l'aide.</p>
          </section>
        )}

        {status === "error" && (
          <section className="claim-state">
            <AlertCircle size={32}/>
            <h1>Récupération indisponible</h1>
            <p>Le service ne peut pas traiter votre demande pour le moment. Vous pouvez réessayer si la connexion a été interrompue.</p>
            {tokenRef.current && <button className="claim-action" onClick={() => void claimTickets()}>Réessayer</button>}
          </section>
        )}

        {status === "success" && result && (
          <>
            <section className="claim-success">
              <div className="claim-success-icon"><Check size={22}/></div>
              <div><h1>Vos tickets sont prêts</h1><p>{result.ticketCount} ticket(s) récupéré(s) avec succès.</p></div>
              <button className="claim-print" onClick={() => window.print()}><Printer size={16}/> Imprimer</button>
            </section>
            <div className="claim-security"><ShieldCheck size={16}/> Conservez ces identifiants en lieu sûr. Ce lien de récupération est maintenant consommé.</div>
            <div className="claim-ticket-list">
              {result.tickets.map((ticket, index) => (
                <article className="claim-ticket" key={ticket.voucherCode || index}>
                  <div className="claim-ticket-head"><span><Ticket size={16}/> TICKET WI-FI</span><small>#{String(index + 1).padStart(2, "0")}</small></div>
                  <div className="claim-voucher">{ticket.voucherCode}</div>
                  <div className="claim-credentials">
                    <div><small>Nom d'utilisateur</small><b>{ticket.username}</b><button onClick={() => void copy(ticket.username, "u-" + index)} aria-label="Copier le nom d'utilisateur">{copied === "u-" + index ? <Check size={14}/> : <Clipboard size={14}/>}</button></div>
                    <div><small>Mot de passe</small><b>{ticket.password}</b><button onClick={() => void copy(ticket.password, "p-" + index)} aria-label="Copier le mot de passe">{copied === "p-" + index ? <Check size={14}/> : <Clipboard size={14}/>}</button></div>
                  </div>
                  <div className="claim-ticket-meta"><span>Durée <b>{formatDuration(ticket.durationSeconds)}</b></span><span>Volume <b>{formatDataLimit(ticket.dataLimitBytes)}</b></span></div>
                  <button className="claim-copy-all" onClick={() => void copy("Code : " + ticket.voucherCode + "\nUtilisateur : " + ticket.username + "\nMot de passe : " + ticket.password, "all-" + index)}>
                    {copied === "all-" + index ? <Check size={14}/> : <Clipboard size={14}/>} {copied === "all-" + index ? "Copié" : "Copier le ticket"}
                  </button>
                </article>
              ))}
            </div>
            {copyError && <p className="claim-copy-error">{copyError}</p>}
            <p className="claim-foot"><Wifi size={14}/> Connectez-vous au réseau Wi-Fi concerné, puis utilisez les identifiants ci-dessus sur le portail captif.</p>
          </>
        )}

        <footer className="claim-footer">© {new Date().getFullYear()} Soritech Innov Business · INNOVER • DÉVELOPPER • CONNECTER</footer>
      </div>
    </main>
  );
}
