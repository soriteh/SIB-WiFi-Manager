import { FormEvent, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { ArrowRight, LoaderCircle, LockKeyhole, ShieldCheck, Wifi } from "lucide-react";
import App from "./App";
import { supabase, supabaseConfigured } from "./lib/supabase";

export default function AuthGate() {
  const [session, setSession] = useState<Session | null>(null);
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!supabase) {
      setChecking(false);
      return;
    }
    let alive = true;
    supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!alive) return;
      if (sessionError) setError(sessionError.message);
      setSession(data.session);
      setChecking(false);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setChecking(false);
    });
    return () => {
      alive = false;
      subscription.unsubscribe();
    };
  }, []);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError("");
    const { error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (signInError) setError(signInError.message);
    setBusy(false);
  }

  async function signOut() {
    if (!supabase) return;
    setBusy(true);
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) setError(signOutError.message);
    setBusy(false);
  }

  if (checking) {
    return <div className="auth-screen"><div className="auth-loading"><LoaderCircle className="spin" size={24}/> Vérification de la session sécurisée…</div></div>;
  }

  if (!supabaseConfigured) {
    return (
      <div className="auth-screen">
        <div className="auth-card setup-card">
          <div className="auth-brand"><div className="auth-mark">S<span>i</span>B</div><div><b>SIB WiFi Manager</b><small>INNOVER • DÉVELOPPER • CONNECTER</small></div></div>
          <div className="auth-icon"><LockKeyhole size={22}/></div>
          <h1>Connexion à Supabase requise</h1>
          <p>L'authentification est prête dans le code, mais le projet Supabase dédié à SIB WiFi Manager n'est pas encore configuré.</p>
          <div className="env-instructions"><b>À configurer dans <code>frontend/.env</code></b><pre>VITE_SUPABASE_URL=https://VOTRE_PROJET.supabase.co{"\n"}VITE_SUPABASE_ANON_KEY=VOTRE_CLE_PUBLISHABLE</pre></div>
          <div className="auth-foot"><ShieldCheck size={15}/> La clé service_role ne doit jamais être placée dans le frontend.</div>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <div className="auth-brand"><div className="auth-mark">S<span>i</span>B</div><div><b>SIB WiFi Manager</b><small>INNOVER • DÉVELOPPER • CONNECTER</small></div></div>
          <div className="auth-icon"><Wifi size={22}/></div>
          <div className="auth-kicker">ESPACE SÉCURISÉ</div>
          <h1>Bienvenue</h1>
          <p>Connectez-vous pour gérer vos clients, sites et routeurs MikroTik.</p>
          <form onSubmit={signIn} className="auth-form">
            <label htmlFor="auth-email">Adresse e-mail</label>
            <input id="auth-email" type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} placeholder="nom@entreprise.com"/>
            <label htmlFor="auth-password">Mot de passe</label>
            <input id="auth-password" type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} placeholder="Votre mot de passe"/>
            {error && <div className="auth-error">{error}</div>}
            <button type="submit" disabled={busy}>{busy ? <LoaderCircle className="spin" size={17}/> : <>Se connecter <ArrowRight size={17}/></>}</button>
          </form>
          <div className="auth-foot"><ShieldCheck size={15}/> Accès protégé par Supabase Auth et les politiques RLS.</div>
        </div>
      </div>
    );
  }

  return (
    <>
      <App />
      <button className="session-control" onClick={signOut} disabled={busy} title={session.user.email ?? "Compte connecté"}>
        <span className="session-dot"/>{session.user.email ?? "Compte connecté"} · Déconnexion
      </button>
      {error && <div className="session-error">{error}</div>}
    </>
  );
}
