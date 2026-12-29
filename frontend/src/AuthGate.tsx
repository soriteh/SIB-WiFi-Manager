import { FormEvent, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { ArrowRight, LoaderCircle, LockKeyhole, ShieldCheck, UserPlus, Wifi } from "lucide-react";
import App from "./App";
import { supabase, supabaseConfigured } from "./lib/supabase";

const apiBase = import.meta.env.VITE_API_BASE_URL?.trim();

async function bootstrapWorkspace(session: Session, workspaceName: string, phone: string) {
  if (!apiBase) throw new Error("API non configurée. Contactez l'administrateur de la plateforme.");
  const response = await fetch(apiBase.replace(/\/$/, "") + "/api/v1/workspaces/bootstrap", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.access_token },
    body: JSON.stringify({ workspaceName, phone }),
  });
  const payload = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) {
    const messages: Record<string, string> = {
      EMAIL_NOT_VERIFIED: "Vérifiez d'abord votre adresse e-mail, puis reconnectez-vous.",
      WORKSPACE_BOOTSTRAP_NOT_CONFIGURED: "Le service de création d'espace n'est pas encore configuré.",
      WORKSPACE_CREATION_FAILED: "La création de votre espace a échoué. Réessayez plus tard.",
      PLATFORM_ADMIN_NO_CUSTOMER_WORKSPACE: "Cette adresse est réservée à l’administration globale SIB. Connectez-vous au compte Super Admin au lieu de créer un espace client.",
    };
    throw new Error(messages[payload.error ?? ""] ?? "Impossible de créer votre espace.");
  }
}

export default function AuthGate() {
  const [session, setSession] = useState<Session | null>(null);
  const [checking, setChecking] = useState(true);
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!supabase) { setChecking(false); return; }
    let alive = true;
    supabase.auth.getSession().then(async ({ data, error: sessionError }) => {
      if (!alive) return;
      if (sessionError) setError(sessionError.message);
      const initialSession = data.session;
      const workspace = String(initialSession?.user.user_metadata?.workspace_name ?? "");
      let pending: { workspaceName?: string; phone?: string; fullName?: string } | null = null;
      try {
        const raw = window.localStorage.getItem("sib_oauth_signup");
        if (raw) pending = JSON.parse(raw) as { workspaceName?: string; phone?: string; fullName?: string };
      } catch { window.localStorage.removeItem("sib_oauth_signup"); }
      if (initialSession && pending?.workspaceName) {
        try {
          await bootstrapWorkspace(initialSession, pending.workspaceName, pending.phone ?? "");
          window.localStorage.removeItem("sib_oauth_signup");
        } catch (cause) {
          if (alive) setError(cause instanceof Error ? cause.message : "Initialisation de l'espace impossible.");
        }
      } else if (initialSession && workspace) {
        try {
          await bootstrapWorkspace(initialSession, workspace, String(initialSession.user.user_metadata?.phone ?? ""));
        } catch (cause) {
          if (alive) setError(cause instanceof Error ? cause.message : "Initialisation de l'espace impossible.");
        }
      }
      if (!alive) return;
      setSession(initialSession);
      setChecking(false);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      // SIGNED_IN is committed by the form only after workspace bootstrap has completed.
      if (event === "SIGNED_OUT" || event === "TOKEN_REFRESHED") setSession(nextSession);
    });
    return () => { alive = false; subscription.unsubscribe(); };
  }, []);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true); setError(""); setNotice("");
    const { data, error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (signInError) setError(signInError.message);
    else if (data.session) {
      const name = String(data.session.user.user_metadata?.workspace_name ?? "");
      if (name) {
        try { await bootstrapWorkspace(data.session, name, String(data.session.user.user_metadata?.phone ?? "")); }
        catch (cause) { setError(cause instanceof Error ? cause.message : "Initialisation de l'espace impossible."); }
      }
      setSession(data.session);
    }
    setBusy(false);
  }

  async function signUp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    if (password.length < 8) { setError("Le mot de passe doit contenir au moins 8 caractères."); return; }
    if (email.trim().toLowerCase() === "soritechn@gmail.com") {
      setError("Cette adresse est réservée à l’administration globale SIB. Utilisez la connexion Super Admin.");
      setMode("login");
      return;
    }
    setBusy(true); setError(""); setNotice("");
    const { data, error: signupError } = await supabase.auth.signUp({
      email: email.trim().toLowerCase(),
      password,
      options: { data: { full_name: fullName.trim(), workspace_name: workspaceName.trim(), phone: phone.trim() } },
    });
    if (signupError) {
      const message = signupError.message.toLowerCase();
      if (message.includes("user already registered") || message.includes("already been registered") || message.includes("already exists")) {
        setError("Cette adresse e-mail possède déjà un compte. Connectez-vous avec votre mot de passe ou choisissez un autre fournisseur de connexion associé à ce compte.");
      } else {
        setError(signupError.message);
      }
    } else if (data.session) {
      try {
        await bootstrapWorkspace(data.session, workspaceName.trim(), phone.trim());
        setNotice("Votre compte client et votre espace indépendant sont créés.");
        setSession(data.session);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Initialisation de l'espace impossible.");
      }
    } else {
      setNotice("Compte créé. Consultez votre boîte e-mail et confirmez votre adresse. Vous pourrez ensuite vous connecter pour finaliser la création de votre espace.");
    }
    setBusy(false);
  }

  async function signInWithProvider(provider: "google" | "azure" | "apple") {
    if (!supabase) return;
    setError(""); setNotice("");
    if (mode === "signup") {
      if (workspaceName.trim().length < 2) {
        setError("Saisissez d'abord le nom de votre entreprise ou de votre espace.");
        return;
      }
      window.localStorage.setItem("sib_oauth_signup", JSON.stringify({
        workspaceName: workspaceName.trim(), phone: phone.trim(), fullName: fullName.trim(),
      }));
    }
    setBusy(true);
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo: window.location.origin },
    });
    if (oauthError) {
      window.localStorage.removeItem("sib_oauth_signup");
      setError(oauthError.message);
      setBusy(false);
    }
  }

  async function signOut() {
    if (!supabase) return;
    setBusy(true);
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) setError(signOutError.message);
    setBusy(false);
  }

  if (checking) return <div className="auth-screen"><div className="auth-loading"><LoaderCircle className="spin" size={24}/> Vérification de la session sécurisée…</div></div>;

  if (!supabaseConfigured) {
    return <div className="auth-screen"><div className="auth-card setup-card">
      <div className="auth-brand"><div className="auth-mark">S<span>i</span>B</div><div><b>SIB WiFi Manager</b><small>INNOVER • DÉVELOPPER • CONNECTER</small></div></div>
      <div className="auth-icon"><LockKeyhole size={22}/></div><h1>Connexion à Supabase requise</h1>
      <p>L'authentification Supabase doit être configurée pour activer les comptes.</p>
      <div className="env-instructions"><b>À configurer dans <code>frontend/.env</code></b><pre>VITE_SUPABASE_URL=https://VOTRE_PROJET.supabase.co{"\n"}VITE_SUPABASE_ANON_KEY=VOTRE_CLE_PUBLISHABLE</pre></div>
      <div className="auth-foot"><ShieldCheck size={15}/> La clé secrète Supabase ne doit jamais être placée dans le frontend.</div>
    </div></div>;
  }

  if (!session) {
    return <div className="auth-screen"><div className="auth-card">
      <div className="auth-brand"><div className="auth-mark">S<span>i</span>B</div><div><b>SIB WiFi Manager</b><small>INNOVER • DÉVELOPPER • CONNECTER</small></div></div>
      <div className="auth-icon">{mode === "signup" ? <UserPlus size={22}/> : <Wifi size={22}/>}</div>
      <div className="auth-kicker">ESPACE SÉCURISÉ</div>
      <h1>{mode === "signup" ? "Créer votre espace" : "Bienvenue"}</h1>
      <p>{mode === "signup" ? "Inscrivez-vous pour créer votre compte client et votre espace indépendant. Seule l'adresse officielle de l'administration SIB accède à la console Super Admin." : "Connectez-vous pour gérer votre infrastructure Wi-Fi."}</p>
      <form onSubmit={mode === "signup" ? signUp : signIn} className="auth-form">
        {mode === "signup" && <>
          <label htmlFor="auth-name">Nom complet</label><input id="auth-name" required minLength={2} maxLength={120} autoComplete="name" value={fullName} onChange={e => setFullName(e.target.value)} placeholder="Votre nom complet"/>
          <label htmlFor="auth-workspace">Nom de votre entreprise ou espace</label><input id="auth-workspace" required minLength={2} maxLength={120} value={workspaceName} onChange={e => setWorkspaceName(e.target.value)} placeholder="Ex. Mon entreprise Wi-Fi"/>
          <label htmlFor="auth-phone">Téléphone</label><input id="auth-phone" type="tel" autoComplete="tel" value={phone} onChange={e => setPhone(e.target.value)} placeholder="+224 ..."/>
        </>}
        <label htmlFor="auth-email">Adresse e-mail</label><input id="auth-email" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="nom@exemple.com"/>{mode === "signup" && <small className="auth-email-hint">Toutes les adresses e-mail valides sont acceptées : Gmail, Outlook, Yahoo, iCloud, Proton et adresses professionnelles.</small>}
        <label htmlFor="auth-password">Mot de passe</label><input id="auth-password" type="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} minLength={mode === "signup" ? 8 : undefined} required value={password} onChange={e => setPassword(e.target.value)} placeholder={mode === "signup" ? "8 caractères minimum" : "Votre mot de passe"}/>
        {error && <div className="auth-error">{error}{mode === "signup" && error.includes("possède déjà un compte") && <button type="button" onClick={() => { setMode("login"); setError(""); setNotice(""); }} style={{display:"block",marginTop:10,padding:0,border:0,background:"transparent",color:"inherit",textDecoration:"underline",fontWeight:700,cursor:"pointer"}}>Aller à la connexion</button>}</div>}
        {notice && <div className="auth-notice">{notice}</div>}
        <button type="submit" disabled={busy}>{busy ? <LoaderCircle className="spin" size={17}/> : <>{mode === "signup" ? "Créer mon compte" : "Se connecter"} <ArrowRight size={17}/></>}</button>
      </form>
      <div style={{display:"flex",alignItems:"center",gap:12,margin:"20px 0 12px",color:"#8290a5",fontSize:12}}><span style={{height:1,background:"#dbe2ea",flex:1}}/><span>ou continuer avec</span><span style={{height:1,background:"#dbe2ea",flex:1}}/></div>
      <div style={{display:"grid",gridTemplateColumns:"repeat(3,minmax(0,1fr))",gap:8}}>
        <button type="button" disabled={busy} onClick={() => signInWithProvider("google")} style={{minHeight:44,border:"1px solid #d8e0e9",borderRadius:9,background:"#fff",color:"#17243a",display:"flex",alignItems:"center",justifyContent:"center",gap:7,cursor:"pointer",fontWeight:600}}><b style={{color:"#4285F4",fontSize:17}}>G</b><span>Google</span></button>
        <button type="button" disabled={busy} onClick={() => signInWithProvider("azure")} style={{minHeight:44,border:"1px solid #d8e0e9",borderRadius:9,background:"#fff",color:"#17243a",display:"flex",alignItems:"center",justifyContent:"center",gap:7,cursor:"pointer",fontWeight:600}}><b style={{color:"#0078D4",fontSize:17}}>▦</b><span>Microsoft</span></button>
        <button type="button" disabled={busy} onClick={() => signInWithProvider("apple")} style={{minHeight:44,border:"1px solid #d8e0e9",borderRadius:9,background:"#fff",color:"#17243a",display:"flex",alignItems:"center",justifyContent:"center",gap:7,cursor:"pointer",fontWeight:600}}><b style={{color:"#111",fontSize:17}}>●</b><span>Apple</span></button>
      </div>
      <button className="auth-switch" type="button" onClick={() => { setMode(mode === "signup" ? "login" : "signup"); setError(""); setNotice(""); }}>
        {mode === "signup" ? "Déjà inscrit ? Se connecter" : "Pas encore de compte ? Créer un compte"}
      </button>
      <div className="auth-foot"><ShieldCheck size={15}/> Compte protégé par Supabase Auth. Utilisez une adresse e-mail à laquelle vous avez accès.</div>
    </div></div>;
  }

  return <><App/><button className="session-control" onClick={signOut} disabled={busy} title={session.user.email ?? "Compte connecté"}><span className="session-dot"/> {session.user.email ?? "Compte connecté"} · Déconnexion</button>{error && <div className="session-error">{error}</div>}</>;
}
