import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { Activity, Bot, Building2, Cable, CircleDollarSign, Download, LoaderCircle, MapPin, Plus, RefreshCw, Router as RouterIcon, Search, ShieldCheck, Users, Wifi } from "lucide-react";
import { supabase } from "../lib/supabase";

type Membership = { organization_id: string; role: string; is_active: boolean };
type TeamMember = { organization_id: string; user_id: string; role: string; is_active: boolean };
type TechnicianProfile = { id: string; full_name: string | null };
type Client = { id: string; name: string; phone: string | null; email: string | null; address: string | null; status: string };
type Site = { id: string; client_id: string; name: string; address: string | null; status: string };
type RouterRow = { id: string; client_id: string; site_id: string; display_name: string; model: string | null; routeros_version: string | null; serial_number: string | null; registered_at: string; created_at: string; subscription_status: string; tunnel_status: string; hotspot_status: string };
type Wallet = { id: string; owner_user_id: string | null; owner_client_id: string | null; balance_credits: number };
type RouterSubscription = { id: string; router_id: string; status: string; monthly_credits: number; period_start: string; period_end: string };
type TunnelStatus = { allocation?: { vpnAddress?: string; status?: string } | null; request?: { id?: string; status?: string; attemptCount?: number; lastErrorCode?: string | null; updatedAt?: string } | null };
type RouterDiagnostics = {identity?:string|null;boardName?:string|null;version?:string|null;architecture?:string|null;uptime?:string|null;cpuLoad?:string|null;freeMemory?:string|null;totalMemory?:string|null;serialNumber?:string|null};
type RouterNetworkDiagnostics = {interfaces:Array<{name?:string|null;type?:string|null;running?:boolean;disabled?:boolean;mtu?:string|null;macAddress?:string|null;rxByte?:string|null;txByte?:string|null;rxPacket?:string|null;txPacket?:string|null}>;addresses:Array<{address?:string|null;interface?:string|null;network?:string|null}>;routes:Array<{dstAddress?:string|null;gateway?:string|null;distance?:string|null;routingTable?:string|null}>};
type RouterInterfaceRate = {name:string;rxMbps:number;txMbps:number;sampledAt:number};
type RouterAlertSettings={disconnectWarningMinutes:number;disconnectCriticalMinutes:number;saturationWarningPercent:number;saturationCriticalPercent:number;lowAvailabilityPercent:number;monitoredInterfaceName?:string|null;interfaceCapacityMbps?:number|null;enabled:boolean;isDefault?:boolean};
type HotspotOverview = { profiles: Array<{ name?: string | null; rateLimit?: string | null }>; users: Array<{ name?: string | null; disabled?: boolean }>; activeSessions: Array<{ user?: string | null; address?:string|null; macAddress?:string|null; uptime?: string | null; bytesIn?: string | number | null; bytesOut?: string | number | null }> };
type HotspotHistory = { samples: Array<{ sampledAt: string; activeSessions: number; users: number; profiles: number; bytesIn: string | number; bytesOut: string | number }> };
type HotspotSessionHistory = { samples: Array<{sampledAt:string;username:string|null;ipAddress:string|null;macAddress:string|null;uptime:string|null;bytesIn:string|number;bytesOut:string|number}> };
type HotspotUsageSummary = {users:Array<{username:string;samples:number;bytesIn:string|number;bytesOut:string|number;totalBytes:string|number;lastSeenAt:string}>};
type ConnectivityHistory = { events: Array<{ id: number; state: "connected" | "disconnected" | "unknown"; reasonCode?: string | null; occurredAt: string }> };
type NetworkOverview = { totalRouters: number; connectedRouters: number; attentionRouters: number; recentEvents: Array<{ id: number; routerId: string; routerName: string; state: "connected" | "disconnected" | "unknown"; reasonCode?: string | null; occurredAt: string }> };
type NetworkAvailability = { windowHours: number; routers: Array<{ routerId: string; routerName: string; availabilityPercent: number | null; connectedSeconds: number; disconnectedSeconds: number | null; monitoredSeconds: number; observations: number }> };
type NetworkAlert = { id: number; routerId: string; routerName: string; type: string; severity: "warning" | "critical"; status: "open" | "resolved"; workflowStatus: "new" | "assigned" | "in_progress" | "resolved"; assignedTo?: string | null; resolutionNote?: string | null; comments?: Array<{id:number;authorUserId:string;body:string;createdAt:string}>; reasonCode?: string | null; openedAt: string; resolvedAt?: string | null };
type MaintenanceJob = {id:number;routerId:string;routerName:string;title:string;description?:string|null;priority:"low"|"normal"|"high"|"critical";status:"scheduled"|"in_progress"|"completed"|"cancelled";scheduledAt:string;assignedTo?:string|null;resolutionNote?:string|null};
const byteCount = (value: string | number | null | undefined): bigint => {
  try { const parsed = BigInt(value ?? 0); return parsed >= 0n ? parsed : 0n; }
  catch { return 0n; }
};
const routerStatusLabel = (value: string, kind: "subscription" | "tunnel" | "hotspot") => {
  const labels: Record<string,string> = {
    active:"Actif",trial:"Essai",past_due:"Paiement en retard",suspended:"Suspendu",cancelled:"Résilié",
    not_configured:"Non configuré",reserved:"Réservé",provisioning:"Provisionnement",connected:"Connecté",disconnected:"Déconnecté",failed:"Échec",
    not_installed:"Non installé",installing:"Installation",installed:"Installé",error:"Erreur"
  };
  const normalized = labels[value] ?? value.replaceAll("_"," ");
  return (kind==="subscription"?"Abonnement":kind==="tunnel"?"VPN":"Hotspot")+" : "+normalized;
};
const formatBytes = (value: bigint) => {
  const units = ["o", "Ko", "Mo", "Go", "To", "Po"];
  let amount = value < 0n ? 0n : value;
  let unit = 0;
  while (amount >= 1024n && unit < units.length - 1) { amount /= 1024n; unit += 1; }
  return unit === 0 ? amount.toString() + " " + units[unit] : Number(amount).toFixed(unit >= 3 ? 2 : 1) + " " + units[unit];
};

export default function ManagementPage({ section }: { section: string }) {
  const db = supabase;
  const [userId, setUserId] = useState("");
  const [userEmail, setUserEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [profileSaving, setProfileSaving] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteName, setInviteName] = useState("");
  const [inviteRole, setInviteRole] = useState<"technician" | "client" | "reseller">("technician");
  const [inviteClientId, setInviteClientId] = useState("");
  const [inviting, setInviting] = useState(false);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [organizationId, setOrganizationId] = useState("");
  const [clients, setClients] = useState<Client[]>([]);
  const [sites, setSites] = useState<Site[]>([]);
  const [routers, setRouters] = useState<RouterRow[]>([]);
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [routerSubscriptions, setRouterSubscriptions] = useState<Record<string, RouterSubscription>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [clientName, setClientName] = useState("");
  const [clientPhone, setClientPhone] = useState("");
  const [clientEmail, setClientEmail] = useState("");
  const [clientAddress, setClientAddress] = useState("");
  const [siteClientId, setSiteClientId] = useState("");
  const [siteName, setSiteName] = useState("");
  const [siteAddress, setSiteAddress] = useState("");
  const [routerClientId, setRouterClientId] = useState("");
  const [routerSiteId, setRouterSiteId] = useState("");
  const [routerName, setRouterName] = useState("");
  const [routerModel, setRouterModel] = useState("");
  const [routerVersion, setRouterVersion] = useState("");
  const [routerSerial, setRouterSerial] = useState("");
  const [payerWalletId, setPayerWalletId] = useState("");
  const [monthlyCredits, setMonthlyCredits] = useState(1000);
  const [routerSubscriptionMonths, setRouterSubscriptionMonths] = useState(1);
  const [gnfPerCredit, setGnfPerCredit] = useState<number | null>(null);
  const [tunnelActionId, setTunnelActionId] = useState("");
  const [tunnelStatuses, setTunnelStatuses] = useState<Record<string, TunnelStatus>>({});
  const [tunnelStatusLoading, setTunnelStatusLoading] = useState(false);
  const [artifactDownloadId, setArtifactDownloadId] = useState("");
  const [artifactDownloadErrors, setArtifactDownloadErrors] = useState<Record<string, string>>({});
  const [hotspotData, setHotspotData] = useState<Record<string, HotspotOverview>>({});
  const [routerDiagnostics,setRouterDiagnostics]=useState<Record<string,RouterDiagnostics>>({});
  const [diagnosticsLoadingId,setDiagnosticsLoadingId]=useState("");
  const [diagnosticsErrors,setDiagnosticsErrors]=useState<Record<string,string>>({});
  const [networkDiagnostics,setNetworkDiagnostics]=useState<Record<string,RouterNetworkDiagnostics>>({});
  const [networkDiagnosticsLoadingId,setNetworkDiagnosticsLoadingId]=useState("");
  const [networkDiagnosticsErrors,setNetworkDiagnosticsErrors]=useState<Record<string,string>>({});
  const [networkInterfaceRates,setNetworkInterfaceRates]=useState<Record<string,Record<string,RouterInterfaceRate>>>({});
  const [networkPreviousSamples,setNetworkPreviousSamples]=useState<Record<string,{sampledAt:number;interfaces:RouterNetworkDiagnostics["interfaces"]}>>({});
  const [networkRateHistory,setNetworkRateHistory]=useState<Record<string,Record<string,RouterInterfaceRate[]>>>({});
  const [hotspotLoadingId, setHotspotLoadingId] = useState("");
  const [hotspotErrors, setHotspotErrors] = useState<Record<string, string>>({});
  const [hotspotUpdatedAt, setHotspotUpdatedAt] = useState<Record<string, number>>({});
  const [hotspotSessionSearch,setHotspotSessionSearch]=useState<Record<string,string>>({});
  const [hotspotHistory, setHotspotHistory] = useState<Record<string, HotspotHistory>>({});
  const [hotspotHistoryErrors, setHotspotHistoryErrors] = useState<Record<string, string>>({});
  const [hotspotSessionHistory,setHotspotSessionHistory]=useState<Record<string,HotspotSessionHistory>>({});
  const [hotspotSessionHistorySearch,setHotspotSessionHistorySearch]=useState<Record<string,string>>({});
  const [hotspotUsageSummary,setHotspotUsageSummary]=useState<Record<string,HotspotUsageSummary>>({});
  const [routerFilter, setRouterFilter] = useState<"all" | "connected" | "attention">("all");
  const [routerSearch, setRouterSearch] = useState("");
  const [routerClientFilter, setRouterClientFilter] = useState("all");
  const [expandedRouterId, setExpandedRouterId] = useState<string | null>(null);
  const [editingRouterId,setEditingRouterId]=useState<string|null>(null);
  const [routerEdit,setRouterEdit]=useState({displayName:"",model:"",version:"",serial:""});
  const [routerSaveBusy,setRouterSaveBusy]=useState(false);
  const [connectivityHistory, setConnectivityHistory] = useState<Record<string, ConnectivityHistory>>({});
  const [connectivityLoadingId, setConnectivityLoadingId] = useState("");
  const [connectivityErrors, setConnectivityErrors] = useState<Record<string, string>>({});
  const [networkOverview, setNetworkOverview] = useState<NetworkOverview | null>(null);
  const [networkOverviewLoading, setNetworkOverviewLoading] = useState(false);
  const [networkOverviewError, setNetworkOverviewError] = useState("");
  const [networkAvailability, setNetworkAvailability] = useState<NetworkAvailability | null>(null);
  const [networkAlerts, setNetworkAlerts] = useState<NetworkAlert[]>([]);
  const [networkAlertFilter,setNetworkAlertFilter]=useState<"open"|"resolved"|"all">("open");
  const [networkAlertsLoading,setNetworkAlertsLoading]=useState(false);
  const [routerAlertSettings,setRouterAlertSettings]=useState<Record<string,RouterAlertSettings>>({});
  const [routerAlertSettingsBusy,setRouterAlertSettingsBusy]=useState("");
  const [routerAlertSettingsError,setRouterAlertSettingsError]=useState<Record<string,string>>({});
  const [networkAlertsError, setNetworkAlertsError] = useState("");
  const [alertNotes, setAlertNotes] = useState<Record<number,string>>({});
  const [alertActionId, setAlertActionId] = useState<number | null>(null);
  const [alertAssignees,setAlertAssignees]=useState<Record<number,string>>({});
  const [maintenanceJobs,setMaintenanceJobs]=useState<MaintenanceJob[]>([]);
  const [maintenanceTitle,setMaintenanceTitle]=useState("");
  const [maintenanceRouterId,setMaintenanceRouterId]=useState("");
  const [maintenanceDate,setMaintenanceDate]=useState("");
  const [maintenancePriority,setMaintenancePriority]=useState<"low"|"normal"|"high"|"critical">("normal");
  const [maintenanceDescription,setMaintenanceDescription]=useState("");
  const [maintenanceAssignee,setMaintenanceAssignee]=useState("");
  const [technicianProfiles,setTechnicianProfiles]=useState<TechnicianProfile[]>([]);
  const [maintenanceNote,setMaintenanceNote]=useState<Record<number,string>>({});
  const [maintenanceBusy,setMaintenanceBusy]=useState(false);
  const [maintenanceError,setMaintenanceError]=useState("");
  const [maintenanceSuccess,setMaintenanceSuccess]=useState("");
  const [installMode,setInstallMode]=useState<"simple"|"premium">("simple");
  const [installRouterId,setInstallRouterId]=useState("");
  const [installClientCount,setInstallClientCount]=useState("50");
  const [installWanCount,setInstallWanCount]=useState("1");
  const [installSsid,setInstallSsid]=useState("");
  const [installLanCidr,setInstallLanCidr]=useState("10.20.0.1/24");
  const [installDns,setInstallDns]=useState("1.1.1.1, 8.8.8.8");
  const [installPrepared,setInstallPrepared]=useState(false);
  const [installPreflight,setInstallPreflight]=useState<{system:Record<string,unknown>|null;network:{interfaces:Array<{name?:string|null;type?:string|null;running?:boolean;disabled?:boolean}>;addresses:Array<{address?:string|null;interface?:string|null;disabled?:boolean}>;routes:Array<{dstAddress?:string|null;gateway?:string|null;distance?:string|null}>}}|null>(null);
  const [installPreflightBusy,setInstallPreflightBusy]=useState(false);
  const [installPreflightError,setInstallPreflightError]=useState("");



  useEffect(() => {
    if (section !== "Supervision réseau" || !db || !organizationId) return;
    let cancelled = false;
    setNetworkOverviewLoading(true);
    setNetworkOverviewError("");
    void Promise.all([
      db.rpc("get_org_network_overview", { p_organization_id: organizationId, p_limit: 15 }),
      db.rpc("get_org_network_availability", { p_organization_id: organizationId, p_hours: 24 }),
      db.rpc("get_org_network_alerts", { p_organization_id: organizationId, p_status: networkAlertFilter, p_limit: 50 }),
    ])
      .then(([overviewResult, availabilityResult, alertsResult]) => {
        if (cancelled) return;
        if (overviewResult.error) setNetworkOverviewError("Impossible de charger la supervision réseau.");
        else setNetworkOverview(overviewResult.data as NetworkOverview);
        if (!availabilityResult.error) setNetworkAvailability(availabilityResult.data as NetworkAvailability);
        if (alertsResult.error) setNetworkAlertsError("Les alertes réseau sont temporairement indisponibles.");
        else setNetworkAlerts(((alertsResult.data as { alerts?: NetworkAlert[] } | null)?.alerts ?? []));
      })
      .catch(() => { if (!cancelled) setNetworkOverviewError("Erreur de connexion à la supervision."); })
      .finally(() => { if (!cancelled) setNetworkOverviewLoading(false); });
    return () => { cancelled = true; };
  }, [section, organizationId, db, networkAlertFilter]);

  useEffect(() => {
    if (section !== "Supervision réseau" || !db || !organizationId) return;
    let cancelled = false;
    let refreshing = false;
    const refreshVisibleAlerts = async () => {
      if (cancelled || refreshing || document.visibilityState === "hidden") return;
      refreshing = true;
      try {
        const { data, error } = await db.rpc("get_org_network_alerts", {
          p_organization_id: organizationId,
          p_status: networkAlertFilter,
          p_limit: 50,
        });
        if (cancelled) return;
        if (error) throw error;
        setNetworkAlerts((data as { alerts?: NetworkAlert[] } | null)?.alerts ?? []);
        setNetworkAlertsError("");
      } catch {
        if (!cancelled) setNetworkAlertsError("Actualisation automatique des alertes impossible. Réessayez manuellement.");
      } finally {
        refreshing = false;
      }
    };
    const interval = window.setInterval(() => void refreshVisibleAlerts(), 30000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [section, organizationId, db, networkAlertFilter]);

  useEffect(()=>{
    if(section!=="Maintenance"||!db||!organizationId)return;
    let cancelled=false;
    void db.rpc("get_org_router_maintenance",{p_organization_id:organizationId,p_limit:100})
      .then(({data,error:loadError})=>{
        if(cancelled)return;
        if(loadError){setMaintenanceError("Impossible de charger le planning de maintenance.");return;}
        setMaintenanceJobs((data as {jobs?:MaintenanceJob[]}|null)?.jobs??[]);
      });
    return ()=>{cancelled=true;};
  },[section,organizationId,db]);

  async function refreshMaintenance(){
    if(!db||!organizationId)return;
    const {data,error:loadError}=await db.rpc("get_org_router_maintenance",{p_organization_id:organizationId,p_limit:100});
    if(loadError)throw loadError;
    setMaintenanceJobs((data as {jobs?:MaintenanceJob[]}|null)?.jobs??[]);
  }
  async function createMaintenance(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!db||!organizationId||maintenanceBusy)return;
    setMaintenanceBusy(true);setMaintenanceError("");setMaintenanceSuccess("");
    try{
      const {error:createError}=await db.rpc("create_router_maintenance",{
        p_organization_id:organizationId,p_router_id:maintenanceRouterId,p_title:maintenanceTitle.trim(),
        p_description:maintenanceDescription.trim()||null,p_priority:maintenancePriority,
        p_scheduled_at:new Date(maintenanceDate).toISOString(),p_assigned_to:maintenanceAssignee||null
      });
      if(createError)throw createError;
      setMaintenanceTitle("");setMaintenanceDescription("");setMaintenanceDate("");setMaintenanceAssignee("");
      await refreshMaintenance();setMaintenanceSuccess("Maintenance planifiée.");
    }catch(cause){setMaintenanceError(cause instanceof Error?cause.message:"Création impossible. Vérifiez les champs.");}
    finally{setMaintenanceBusy(false);}
  }
  async function updateMaintenance(jobId:number,action:"start"|"complete"|"cancel"){
    if(!db||!organizationId||maintenanceBusy)return;
    const note=(maintenanceNote[jobId]??"").trim();
    if(action==="complete"&&note.length<3){setMaintenanceError("Ajoutez une note de résolution (3 caractères minimum).");return;}
    setMaintenanceBusy(true);setMaintenanceError("");setMaintenanceSuccess("");
    try{
      const {error:updateError}=await db.rpc("update_router_maintenance",{p_organization_id:organizationId,p_job_id:jobId,p_action:action,p_note:note||null});
      if(updateError)throw updateError;
      await refreshMaintenance();setMaintenanceSuccess(action==="start"?"Intervention démarrée.":action==="complete"?"Maintenance clôturée.":"Maintenance annulée.");
    }catch(cause){setMaintenanceError(cause instanceof Error?cause.message:"Mise à jour impossible.");}
    finally{setMaintenanceBusy(false);}
  }

  const role = memberships.find(m => m.organization_id === organizationId)?.role ?? "";
  const canManage = role === "technician" || role === "super_admin" || role === "organization_admin";
  const selectedRouterSites = useMemo(() => sites.filter(s => s.client_id === routerClientId), [sites, routerClientId]);
  const filteredRouters = useMemo(() => routers.filter(router => {
    const tunnelNeedsAttention = router.tunnel_status !== "connected" || tunnelStatuses[router.id]?.request?.status === "failed";
    if (routerFilter === "connected" && tunnelNeedsAttention) return false;
    if (routerFilter === "attention" && !tunnelNeedsAttention) return false;
    if (routerClientFilter !== "all" && router.client_id !== routerClientFilter) return false;
    const query = routerSearch.trim().toLocaleLowerCase("fr-FR");
    if (query) {
      const haystack = [router.display_name, router.model ?? "", clientLabel(router.client_id), siteLabel(router.site_id)].join(" ").toLocaleLowerCase("fr-FR");
      if (!haystack.includes(query)) return false;
    }
    return true;
  }), [routers, routerFilter, routerClientFilter, routerSearch, tunnelStatuses, clients, sites]);

  const load = useCallback(async () => {
    if (!db) return;
    setLoading(true);
    setError("");
    const { data: authData, error: authError } = await db.auth.getUser();
    if (authError || !authData.user) {
      setError("Session utilisateur introuvable. Reconnectez-vous.");
      setLoading(false);
      return;
    }
    setUserId(authData.user.id);
    setUserEmail(authData.user.email ?? "");
    setFullName(String(authData.user.user_metadata?.full_name ?? authData.user.user_metadata?.name ?? ""));
    const { data: memberRows, error: memberError } = await db
      .from("organization_members")
      .select("organization_id, role, is_active")
      .eq("user_id", authData.user.id)
      .eq("is_active", true);
    if (memberError) {
      setError(memberError.message);
      setLoading(false);
      return;
    }
    const list = (memberRows ?? []) as Membership[];
    setMemberships(list);
    const activeOrg = organizationId && list.some(m => m.organization_id === organizationId)
      ? organizationId
      : list[0]?.organization_id ?? "";
    if (!activeOrg) {
      setClients([]); setSites([]); setRouters([]); setWallets([]);
      setError("Aucune organisation ne vous est encore attribuée. Un administrateur SIB doit activer votre compte.");
      setLoading(false);
      return;
    }
    if (activeOrg !== organizationId) setOrganizationId(activeOrg);

    const [clientResult, siteResult, routerResult, walletResult, teamResult, organizationResult, rateResult, subscriptionResult] = await Promise.all([
      db.from("clients").select("id,name,phone,email,address,status").eq("organization_id", activeOrg).order("created_at", { ascending: false }),
      db.from("sites").select("id,client_id,name,address,status").eq("organization_id", activeOrg).order("created_at", { ascending: false }),
      db.from("routers").select("id,client_id,site_id,display_name,model,routeros_version,serial_number,registered_at,created_at,subscription_status,tunnel_status,hotspot_status").eq("organization_id", activeOrg).order("created_at", { ascending: false }),
      db.from("credit_wallets").select("id,owner_user_id,owner_client_id,balance_credits").eq("organization_id", activeOrg),
      db.from("organization_members").select("organization_id,user_id,role,is_active").eq("organization_id", activeOrg).eq("is_active", true),
      db.from("organizations").select("router_monthly_credits").eq("id", activeOrg).maybeSingle(),
      db.from("exchange_rates").select("gnf_per_credit").eq("organization_id", activeOrg).lte("effective_from", new Date().toISOString()).order("effective_from", { ascending: false }).limit(1).maybeSingle(),
      db.from("router_subscriptions").select("id,router_id,status,monthly_credits,period_start,period_end").eq("organization_id", activeOrg).order("period_end", { ascending: false }),
    ]);
    const queryError = clientResult.error ?? siteResult.error ?? routerResult.error ?? walletResult.error ?? teamResult.error ?? organizationResult.error ?? subscriptionResult.error;
    if (queryError) setError(queryError.message);
    setClients((clientResult.data ?? []) as Client[]);
    setSites((siteResult.data ?? []) as Site[]);
    setRouters((routerResult.data ?? []) as RouterRow[]);
    setWallets((walletResult.data ?? []) as Wallet[]);
    const subscriptionRows = (subscriptionResult.data ?? []) as RouterSubscription[];
    setRouterSubscriptions(Object.fromEntries(subscriptionRows.map(item => [item.router_id, item])));
    const activeTeam = (teamResult.data ?? []) as TeamMember[];
    setTeamMembers(activeTeam);
    const technicianIds = activeTeam.filter(member => member.role === "technician" || member.role === "organization_admin" || member.role === "super_admin").map(member => member.user_id);
    if (technicianIds.length) {
      const { data: profileRows } = await db.from("profiles").select("id,full_name").in("id", technicianIds);
      setTechnicianProfiles((profileRows ?? []) as TechnicianProfile[]);
    } else setTechnicianProfiles([]);
    setMonthlyCredits(Number(organizationResult.data?.router_monthly_credits ?? 1000));
    setGnfPerCredit(rateResult.data?.gnf_per_credit == null ? null : Number(rateResult.data.gnf_per_credit));
    setLoading(false);
  }, [db, organizationId]);

  useEffect(() => { void load(); }, [load]);

  async function inviteMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!db || !organizationId || !["super_admin", "organization_admin"].includes(role) || inviting) return;
    setInviting(true); setError(""); setSuccess("");
    try {
      const { data: sessionData, error: sessionError } = await db.auth.getSession();
      const token = sessionData.session?.access_token;
      if (sessionError || !token) throw new Error("Session expirée. Reconnectez-vous.");
      const apiBase = import.meta.env.VITE_API_BASE_URL?.trim();
      if (!apiBase) throw new Error("API non configurée : VITE_API_BASE_URL est manquant.");
      const response = await fetch(apiBase.replace(/\/$/, "") + "/api/v1/invites", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
        body: JSON.stringify({
          organizationId, email: inviteEmail.trim().toLowerCase(),
          fullName: inviteName.trim(), role: inviteRole,
          ...(inviteRole === "client" ? { clientId: inviteClientId } : {}),
        }),
      });
      const payload = await response.json().catch(() => ({})) as { error?: string; message?: string };
      if (!response.ok) {
        const messages: Record<string, string> = {
          ORGANIZATION_ADMIN_REQUIRED: "Seul un administrateur de l'organisation peut inviter des utilisateurs.",
          INVITATION_SERVICE_NOT_CONFIGURED: "Le service d'invitation n'est pas configuré. Vérifiez SUPABASE_SECRET_KEY côté serveur.",
          CLIENT_ID_REQUIRED: "Sélectionnez le client à rattacher à ce compte.",
          CLIENT_NOT_FOUND_IN_ORGANIZATION: "Le client sélectionné n'appartient pas à cette organisation.",
        };
        throw new Error(messages[payload.error ?? ""] ?? payload.message ?? payload.error ?? "Invitation impossible.");
      }
      setInviteEmail(""); setInviteName(""); setInviteClientId("");
      setSuccess("Invitation envoyée à " + inviteEmail.trim() + " avec le rôle " + inviteRole + ".");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Une erreur est survenue pendant l'invitation.");
    } finally {
      setInviting(false);
    }
  }

  async function addClient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!db || !organizationId || !canManage) return;
    setBusy(true); setError(""); setSuccess("");
    const { error: insertError } = await db.from("clients").insert({
      organization_id: organizationId,
      assigned_technician_id: userId,
      name: clientName.trim(),
      phone: clientPhone.trim() || null,
      email: clientEmail.trim() || null,
      address: clientAddress.trim() || null,
    });
    if (insertError) setError(insertError.message);
    else {
      setClientName(""); setClientPhone(""); setClientEmail(""); setClientAddress("");
      setSuccess("Client créé.");
      await load();
    }
    setBusy(false);
  }

  async function addSite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!db || !organizationId || !canManage) return;
    setBusy(true); setError(""); setSuccess("");
    const { error: insertError } = await db.from("sites").insert({
      organization_id: organizationId,
      client_id: siteClientId,
      name: siteName.trim(),
      address: siteAddress.trim() || null,
    });
    if (insertError) setError(insertError.message);
    else {
      setSiteName(""); setSiteAddress("");
      setSuccess("Site créé.");
      await load();
    }
    setBusy(false);
  }

  async function saveRouterDetails(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!db||!organizationId||!editingRouterId||routerSaveBusy)return;
    setRouterSaveBusy(true);setError("");setSuccess("");
    try{
      const {error:saveError}=await db.rpc("update_router_inventory_details",{
        p_organization_id:organizationId,p_router_id:editingRouterId,
        p_display_name:routerEdit.displayName.trim(),p_model:routerEdit.model.trim()||null,
        p_routeros_version:routerEdit.version.trim()||null,p_serial_number:routerEdit.serial.trim()||null
      });
      if(saveError)throw saveError;
      setEditingRouterId(null);setSuccess("Fiche technique du routeur mise à jour.");await load();
    }catch(cause){setError(cause instanceof Error?cause.message:"Mise à jour du routeur impossible.");}
    finally{setRouterSaveBusy(false);}
  }

  async function addRouter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!db || !organizationId || !canManage || busy) return;
    if (!routerClientId || !routerSiteId || !routerName.trim()) {
      setError("Sélectionnez un client, un site et renseignez le nom du routeur.");
      return;
    }
    if (!payerWalletId) {
      setError("Aucun portefeuille payeur disponible. Créez ou créditez d'abord un portefeuille.");
      return;
    }
    if (routerSerial.trim().length > 120 || routerVersion.trim().length > 40) {
      setError("Le numéro de série ou la version RouterOS dépasse la longueur autorisée.");
      return;
    }
    setBusy(true); setError(""); setSuccess("");
    try {
      const { data, error: rpcError } = await db.rpc("register_router_with_subscription_months", {
        p_organization_id: organizationId,
        p_client_id: routerClientId,
        p_site_id: routerSiteId,
        p_payer_wallet_id: payerWalletId,
        p_display_name: routerName.trim(),
        p_model: routerModel.trim() || null,
        p_idempotency_key: crypto.randomUUID(),
        p_months: routerSubscriptionMonths,
      });
      if (rpcError) {
        if (rpcError.message.includes("INSUFFICIENT_CREDITS")) throw new Error("Solde de crédits insuffisant pour payer l’abonnement sélectionné.");
        throw rpcError;
      }
      const routerId = typeof data === "string" ? data : String(data ?? "");
      if (!routerId) throw new Error("Le routeur a été enregistré, mais la référence retournée est invalide. Actualisez le parc avant toute nouvelle tentative.");
      let detailsWarning = "";
      if (routerVersion.trim() || routerSerial.trim()) {
        const { error: detailsError } = await db.rpc("update_router_inventory_details", {
          p_organization_id: organizationId,
          p_router_id: routerId,
          p_display_name: routerName.trim(),
          p_model: routerModel.trim() || null,
          p_routeros_version: routerVersion.trim() || null,
          p_serial_number: routerSerial.trim() || null,
        });
        if (detailsError) detailsWarning = " Le routeur est enregistré et facturé, mais les informations techniques complémentaires n’ont pas toutes été enregistrées : " + detailsError.message;
      }
      setRouterName(""); setRouterModel(""); setRouterVersion(""); setRouterSerial("");
      setSuccess(`Routeur enregistré : ${routerSubscriptionMonths} mois d’abonnement prépayés. Référence : ${routerId}.${detailsWarning}`);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Enregistrement du routeur impossible.");
    } finally {
      setBusy(false);
    }
  }

  const refreshTunnelStatuses = useCallback(async () => {
    if (!db || !routers.length) { setTunnelStatuses({}); return; }
    const apiBase = import.meta.env.VITE_API_BASE_URL?.trim();
    if (!apiBase) return;
    const { data: sessionData } = await db.auth.getSession();
    const token = sessionData.session?.access_token;
    if (!token) return;
    setTunnelStatusLoading(true);
    try {
      const base = apiBase.replace(/\/$/, "");
      const results = await Promise.all(routers.map(async router => {
        try {
          const response = await fetch(base + "/api/v1/routers/" + router.id + "/tunnel/provisioning-status", {
            headers: { Authorization: "Bearer " + token },
          });
          if (!response.ok) return [router.id, null] as const;
          return [router.id, await response.json() as TunnelStatus] as const;
        } catch {
          return [router.id, null] as const;
        }
      }));
      setTunnelStatuses(previous => {
        const next = { ...previous };
        for (const [id, status] of results) {
          if (status) next[id] = status;
          else delete next[id];
        }
        return next;
      });
    } finally {
      setTunnelStatusLoading(false);
    }
  }, [db, routers]);

  useEffect(() => {
    if (section !== "Routeurs" || !routers.length) return;
    void refreshTunnelStatuses();
    const interval = window.setInterval(() => void refreshTunnelStatuses(), 15000);
    return () => window.clearInterval(interval);
  }, [section, routers, refreshTunnelStatuses]);

  async function updateNetworkAlert(alertId: number, action: "assign" | "start" | "comment" | "resolve") {
    if (!db || !organizationId || alertActionId !== null) return;
    const note = (alertNotes[alertId] ?? "").trim();
    const assignee = alertAssignees[alertId] ?? "";
    if (action === "assign" && !assignee) { setNetworkAlertsError("Sélectionnez un technicien avant l’affectation."); return; }
    if ((action === "comment" || action === "resolve") && note.length < (action === "resolve" ? 3 : 1)) {
      setNetworkAlertsError(action === "resolve" ? "Ajoutez une note de résolution (3 caractères minimum)." : "Saisissez un commentaire.");
      return;
    }
    setAlertActionId(alertId);
    setNetworkAlertsError("");
    try {
      const { error: actionError } = await db.rpc("update_router_network_alert", {
        p_organization_id: organizationId, p_alert_id: alertId, p_action: action,
        p_assigned_to: action === "assign" ? assignee : null, p_note: note || null,
      });
      if (actionError) throw actionError;
      const { data, error: refreshError } = await db.rpc("get_org_network_alerts", {
        p_organization_id: organizationId, p_status: networkAlertFilter, p_limit: 50,
      });
      if (refreshError) throw refreshError;
      setNetworkAlerts((data as {alerts?:NetworkAlert[]}|null)?.alerts ?? []);
      setAlertNotes(previous => ({...previous,[alertId]:""}));
    } catch (cause) {
      setNetworkAlertsError(cause instanceof Error ? cause.message : "Action sur l'incident impossible.");
    } finally {
      setAlertActionId(null);
    }
  }

  function exportNetworkReportPdf(){
    const overview=networkOverview;
    const availability=[...(networkAvailability?.routers??[])].sort((a,b)=>(b.availabilityPercent??-1)-(a.availabilityPercent??-1));
    const alerts=networkAlerts;
    const escapeHtml=(value:unknown)=>String(value??"").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]??char));
    const dateLabel=new Date().toLocaleString("fr-FR");
    const availabilityRows=availability.map((item,index)=>`<tr><td>${index+1}</td><td>${escapeHtml(item.routerName)}</td><td>${item.availabilityPercent===null?"Données insuffisantes":item.availabilityPercent.toLocaleString("fr-FR",{maximumFractionDigits:2})+" %"}</td><td>${item.observations}</td><td>${Math.round(item.disconnectedSeconds??0)/60} min</td></tr>`).join("");
    const alertRows=alerts.map(alert=>`<tr><td>${escapeHtml(alert.routerName)}</td><td>${alert.type==="interface_saturation"?"Saturation interface":"Indisponibilité VPN"}</td><td>${alert.severity==="critical"?"Critique":"Avertissement"}</td><td>${alert.status==="resolved"?"Résolue":"Ouverte"}</td><td>${escapeHtml(new Date(alert.openedAt).toLocaleString("fr-FR"))}</td><td>${escapeHtml(alert.resolutionNote??"—")}</td></tr>`).join("");
    const printWindow=window.open("","_blank");
    if(!printWindow){setNetworkOverviewError("Autorisez les fenêtres pop-up pour exporter le rapport PDF.");return;}
    printWindow.document.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Rapport de supervision SIB WiFi Manager</title><style>
      @page{size:A4;margin:16mm}*{box-sizing:border-box}body{font:12px Arial,sans-serif;color:#172033;margin:0}header{border-bottom:3px solid #0057b9;padding-bottom:14px;margin-bottom:20px}header strong{font-size:20px;color:#0057b9}header p{margin:5px 0;color:#64748b}.meta{font-size:10px;color:#64748b;margin-top:8px}.kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:18px 0}.kpi{border:1px solid #dbe3ef;border-radius:8px;padding:12px}.kpi span{display:block;color:#64748b;font-size:10px}.kpi b{display:block;font-size:22px;margin-top:5px;color:#071a36}h2{font-size:14px;margin:22px 0 9px;color:#071a36}table{width:100%;border-collapse:collapse;font-size:10px}th,td{border:1px solid #dbe3ef;padding:7px;text-align:left;vertical-align:top}th{background:#eef4fb;color:#071a36}tr{break-inside:avoid}.empty{padding:12px;border:1px dashed #cbd5e1;color:#64748b}footer{margin-top:24px;padding-top:9px;border-top:1px solid #dbe3ef;color:#64748b;font-size:9px}@media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style></head><body>
      <header><strong>SIB WiFi Manager</strong><p>Rapport de supervision réseau · Disponibilité VPN et incidents</p><div class="meta">Organisation : ${escapeHtml(organizationId)} · Généré le ${escapeHtml(dateLabel)} · Période de disponibilité : 24 heures</div></header>
      <div class="kpis"><div class="kpi"><span>Routeurs enregistrés</span><b>${overview?.totalRouters??"—"}</b></div><div class="kpi"><span>Tunnels connectés</span><b>${overview?.connectedRouters??"—"}</b></div><div class="kpi"><span>Routeurs à vérifier</span><b>${overview?.attentionRouters??"—"}</b></div></div>
      <h2>Disponibilité VPN par routeur</h2>${availabilityRows?`<table><thead><tr><th>Rang</th><th>Routeur</th><th>Disponibilité</th><th>Transitions</th><th>Indisponibilité</th></tr></thead><tbody>${availabilityRows}</tbody></table>`:'<div class="empty">Aucune statistique de disponibilité disponible.</div>'}
      <h2>Alertes réseau (${alerts.length})</h2>${alertRows?`<table><thead><tr><th>Routeur</th><th>Type</th><th>Gravité</th><th>État</th><th>Ouverture</th><th>Résolution</th></tr></thead><tbody>${alertRows}</tbody></table>`:'<div class="empty">Aucune alerte dans le filtre actuellement sélectionné.</div>'}
      <footer>Document généré automatiquement par SIB WiFi Manager. Les indicateurs reflètent les données disponibles au moment de l'export.</footer>
      <script>window.addEventListener("load",()=>window.print());</script></body></html>`);
    printWindow.document.close();
  }

  async function refreshNetworkAlerts(){
    if(!db||!organizationId)return;
    setNetworkAlertsLoading(true);setNetworkAlertsError("");
    try{
      const {data,error}=await db.rpc("get_org_network_alerts",{p_organization_id:organizationId,p_status:networkAlertFilter,p_limit:50});
      if(error)throw error;
      setNetworkAlerts((data as {alerts?:NetworkAlert[]}|null)?.alerts??[]);
    }catch(cause){setNetworkAlertsError(cause instanceof Error?cause.message:"Impossible de charger les alertes réseau.");}
    finally{setNetworkAlertsLoading(false);}
  }

  async function loadRouterAlertSettings(routerId:string){
    if(!db||!organizationId)return;
    setRouterAlertSettingsBusy(routerId);setRouterAlertSettingsError(previous=>({...previous,[routerId]:""}));
    try{
      const {data,error}=await db.rpc("get_router_alert_settings",{p_organization_id:organizationId,p_router_id:routerId});
      if(error)throw error;
      const value=data as RouterAlertSettings;
      setRouterAlertSettings(previous=>({...previous,[routerId]:value}));
    }catch(cause){setRouterAlertSettingsError(previous=>({...previous,[routerId]:cause instanceof Error?cause.message:"Chargement des seuils impossible."}));}
    finally{setRouterAlertSettingsBusy("");}
  }
  async function saveRouterAlertSettings(routerId:string){
    const value=routerAlertSettings[routerId];
    if(!db||!organizationId||!value)return;
    setRouterAlertSettingsBusy(routerId);setRouterAlertSettingsError(previous=>({...previous,[routerId]:""}));
    try{
      const {data,error}=await db.rpc("save_router_alert_settings",{p_organization_id:organizationId,p_router_id:routerId,p_disconnect_warning_minutes:value.disconnectWarningMinutes,p_disconnect_critical_minutes:value.disconnectCriticalMinutes,p_saturation_warning_percent:value.saturationWarningPercent,p_saturation_critical_percent:value.saturationCriticalPercent,p_low_availability_percent:value.lowAvailabilityPercent,p_enabled:value.enabled,p_monitored_interface_name:value.monitoredInterfaceName??null,p_interface_capacity_mbps:value.interfaceCapacityMbps??null});
      if(error)throw error;
      setRouterAlertSettings(previous=>({...previous,[routerId]:data as RouterAlertSettings}));
      setSuccess("Seuils d’alerte enregistrés.");
    }catch(cause){setRouterAlertSettingsError(previous=>({...previous,[routerId]:cause instanceof Error?cause.message:"Enregistrement des seuils impossible."}));}
    finally{setRouterAlertSettingsBusy("");}
  }

  function exportRouterInventory(){
    const rows=filteredRouters.map(router=>({
      routeur:router.display_name,
      client:clientLabel(router.client_id),
      site:siteLabel(router.site_id),
      modele:router.model??"",
      version_routeros:router.routeros_version??"",
      numero_serie:router.serial_number??"",
      abonnement:router.subscription_status,
      expiration_abonnement:routerSubscriptions[router.id]?.period_end ?? "",
      vpn:router.tunnel_status,
      hotspot:router.hotspot_status,
      adresse_vpn:tunnelStatuses[router.id]?.allocation?.vpnAddress??"",
      enregistre_le:router.registered_at??""
    }));
    const columns=Object.keys(rows[0]??{routeur:"",client:"",site:"",modele:"",version_routeros:"",numero_serie:"",abonnement:"",expiration_abonnement:"",vpn:"",hotspot:"",adresse_vpn:"",enregistre_le:""});
    const escape=(value:unknown)=>'"'+String(value??"").replaceAll('"','""')+'"';
    const csv = "\uFEFF" + [columns.map(escape).join(";"), ...rows.map(row => columns.map(key => escape((row as Record<string, unknown>)[key])).join(";"))].join("\r\n");
    const blob=new Blob([csv],{type:"text/csv;charset=utf-8;"});
    const url=URL.createObjectURL(blob);
    const link=document.createElement("a");
    link.href=url;
    link.download="sib-wifi-parc-routeurs-"+new Date().toISOString().slice(0,10)+".csv";
    document.body.appendChild(link);link.click();link.remove();URL.revokeObjectURL(url);
  }

  async function downloadRouterOsScript(routerId: string) {
    if (!db || artifactDownloadId) return;
    setArtifactDownloadId(routerId);
    setArtifactDownloadErrors(previous => ({ ...previous, [routerId]: "" }));
    try {
      const { data: sessionData, error: sessionError } = await db.auth.getSession();
      const token = sessionData.session?.access_token;
      if (sessionError || !token) throw new Error("Session expirée. Reconnectez-vous.");
      const apiBase = import.meta.env.VITE_API_BASE_URL?.trim();
      if (!apiBase) throw new Error("API non configurée.");
      const response = await fetch(apiBase.replace(/\/$/, "") + "/api/v1/routers/" + encodeURIComponent(routerId) + "/tunnel/routeros-script", {
        headers: { Authorization: "Bearer " + token },
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({})) as { error?: string; message?: string };
        const messages: Record<string, string> = {
          ROUTER_NOT_FOUND: "Routeur introuvable ou accès refusé.",
          ROUTEROS_ARTIFACT_NOT_READY: "Le script n’est pas encore prêt. Vérifiez le provisionnement VPN.",
          ROUTEROS_GATEWAY_NOT_CONFIGURED: "La passerelle privée RouterOS n’est pas configurée.",
          ROUTEROS_ARTIFACT_NOT_AVAILABLE: "Le script MikroTik n’a pas encore été généré par le worker VPN.",
          ROUTEROS_ARTIFACT_AUTHORIZATION_FAILED: "L’autorisation de téléchargement a échoué. Vérifiez les migrations Supabase.",
          INSUFFICIENT_ORGANIZATION_ROLE: "Votre rôle ne permet pas de télécharger ce script.",
          FORBIDDEN: "Votre rôle ne permet pas de télécharger ce script.",
        };
        throw new Error(messages[payload.error ?? ""] ?? payload.message ?? payload.error ?? "Téléchargement du script impossible (HTTP " + response.status + ").");
      }
      const blob = await response.blob();
      if (!blob.size || blob.size > 131072) throw new Error("Le fichier reçu est vide ou dépasse la taille autorisée.");
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = "sib-routeros-" + routerId + ".rsc";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      setSuccess("Script MikroTik téléchargé. Importez-le dans RouterOS après vérification.");
    } catch (cause) {
      setArtifactDownloadErrors(previous => ({ ...previous, [routerId]: cause instanceof Error ? cause.message : "Téléchargement impossible." }));
    } finally {
      setArtifactDownloadId("");
    }
  }

  async function loadConnectivityHistory(routerId: string) {
    if (!db) return;
    setConnectivityLoadingId(routerId);
    setConnectivityErrors(previous => ({ ...previous, [routerId]: "" }));
    try {
      const { data: sessionData } = await db.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error("Session expirée. Reconnectez-vous.");
      const apiBase = import.meta.env.VITE_API_BASE_URL?.trim();
      if (!apiBase) throw new Error("API non configurée.");
      const response = await fetch(apiBase.replace(/\/$/, "") + "/api/v1/routers/" + routerId + "/connectivity/history?days=30", {
        headers: { Authorization: "Bearer " + token }, signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error("Historique des incidents indisponible.");
      const payload = await response.json() as ConnectivityHistory;
      setConnectivityHistory(previous => ({ ...previous, [routerId]: payload }));
    } catch (cause) {
      setConnectivityErrors(previous => ({ ...previous, [routerId]: cause instanceof Error ? cause.message : "Erreur de chargement." }));
    } finally {
      setConnectivityLoadingId("");
    }
  }

  async function loadRouterDiagnostics(routerId:string){
    if(!db||diagnosticsLoadingId)return;
    setDiagnosticsLoadingId(routerId);setDiagnosticsErrors(previous=>({...previous,[routerId]:""}));
    try{
      const {data:sessionData,error:sessionError}=await db.auth.getSession();
      const token=sessionData.session?.access_token;
      if(sessionError||!token)throw new Error("Session expirée. Reconnectez-vous.");
      const apiBase=import.meta.env.VITE_API_BASE_URL?.trim();
      if(!apiBase)throw new Error("API non configurée.");
      const response=await fetch(apiBase.replace(/\/$/,"")+"/api/v1/routers/"+routerId+"/system/diagnostics",{headers:{Authorization:"Bearer "+token},signal:AbortSignal.timeout(10000)});
      const payload=await response.json().catch(()=>({})) as {error?:string;diagnostics?:RouterDiagnostics};
      if(!response.ok){
        const messages:Record<string,string>={ROUTER_TUNNEL_NOT_CONNECTED:"Tunnel VPN non connecté.",ROUTEROS_GATEWAY_NOT_CONFIGURED:"Passerelle privée RouterOS non configurée.",ROUTEROS_GATEWAY_ROUTER_UNAVAILABLE:"Routeur absent de l’inventaire de la passerelle.",ROUTER_NOT_FOUND:"Routeur introuvable ou accès refusé."};
        throw new Error(messages[payload.error??""]??payload.error??"Diagnostic MikroTik impossible.");
      }
      if(!payload.diagnostics)throw new Error("Réponse de diagnostic invalide.");
      setRouterDiagnostics(previous=>({...previous,[routerId]:payload.diagnostics!}));
      setDiagnosticsErrors(previous=>({...previous,[routerId]:""}));
      setSuccess("Diagnostic MikroTik actualisé.");
    }catch(cause){setDiagnosticsErrors(previous=>({...previous,[routerId]:cause instanceof Error?cause.message:"Diagnostic MikroTik impossible."}));}
    finally{setDiagnosticsLoadingId("");}
  }

  async function loadNetworkDiagnostics(routerId:string){
    if(!db||networkDiagnosticsLoadingId)return;
    setNetworkDiagnosticsLoadingId(routerId);setNetworkDiagnosticsErrors(previous=>({...previous,[routerId]:""}));
    try{
      const {data:sessionData,error:sessionError}=await db.auth.getSession();
      const token=sessionData.session?.access_token;
      if(sessionError||!token)throw new Error("Session expirée. Reconnectez-vous.");
      const apiBase=import.meta.env.VITE_API_BASE_URL?.trim();
      if(!apiBase)throw new Error("API non configurée.");
      const apiBaseUrl=apiBase.endsWith("/")?apiBase.slice(0,-1):apiBase;
      const response=await fetch(apiBaseUrl+"/api/v1/routers/"+routerId+"/network/diagnostics",{headers:{Authorization:"Bearer "+token},signal:AbortSignal.timeout(10000)});
      const payload=await response.json().catch(()=>({})) as {error?:string;network?:RouterNetworkDiagnostics};
      if(!response.ok){
        const messages:Record<string,string>={ROUTER_TUNNEL_NOT_CONNECTED:"Tunnel VPN non connecté.",ROUTEROS_GATEWAY_NOT_CONFIGURED:"Passerelle privée RouterOS non configurée.",ROUTEROS_GATEWAY_ROUTER_UNAVAILABLE:"Routeur absent de l’inventaire de la passerelle."};
        throw new Error(messages[payload.error??""]??payload.error??"Diagnostic réseau impossible.");
      }
      if(!payload.network)throw new Error("Réponse de diagnostic réseau invalide.");
      const sampledAt=Date.now();
      const prior=networkPreviousSamples[routerId];
      if(prior){
        const elapsedSeconds=(sampledAt-prior.sampledAt)/1000;
        if(elapsedSeconds>=1){
          const priorByName=new Map(prior.interfaces.map(item=>[item.name??"",item]));
          const nextRates:Record<string,RouterInterfaceRate>={};
          for(const item of payload.network!.interfaces){
            const name=item.name??"";
            const before=priorByName.get(name);
            if(!name||!before||!item.running||item.disabled)continue;
            const rxDelta=byteCount(item.rxByte)-byteCount(before.rxByte);
            const txDelta=byteCount(item.txByte)-byteCount(before.txByte);
            if(rxDelta<0n||txDelta<0n)continue;
            nextRates[name]={name,rxMbps:Number(rxDelta)*8/elapsedSeconds/1_000_000,txMbps:Number(txDelta)*8/elapsedSeconds/1_000_000,sampledAt};
          }
          setNetworkInterfaceRates(current=>({...current,[routerId]:nextRates}));
          setNetworkRateHistory(current=>({...current,[routerId]:Object.fromEntries(Object.entries(nextRates).map(([name,rate])=>[name,[...(current[routerId]?.[name]??[]),rate].slice(-20)]))}));
        }
      }
      setNetworkPreviousSamples(previous=>({...previous,[routerId]:{sampledAt,interfaces:payload.network!.interfaces}}));
      setNetworkDiagnostics(previous=>({...previous,[routerId]:payload.network!}));
    }catch(cause){setNetworkDiagnosticsErrors(previous=>({...previous,[routerId]:cause instanceof Error?cause.message:"Diagnostic réseau impossible."}));}
    finally{setNetworkDiagnosticsLoadingId("");}
  }

  useEffect(()=>{
    if(!expandedRouterId||!networkDiagnostics[expandedRouterId])return;
    const routerId=expandedRouterId;
    const timer=window.setInterval(()=>{void loadNetworkDiagnostics(routerId);},15000);
    return ()=>window.clearInterval(timer);
  },[expandedRouterId,networkDiagnostics]);

  async function runInstallationPreflight(routerId:string){
    if(!db||installPreflightBusy)return;
    setInstallPreflightBusy(true);setInstallPreflightError("");setInstallPreflight(null);
    try{
      const {data:sessionData,error:sessionError}=await db.auth.getSession();
      const token=sessionData.session?.access_token;
      if(sessionError||!token)throw new Error("Session expirée. Reconnectez-vous.");
      const apiBase=import.meta.env.VITE_API_BASE_URL?.trim();
      if(!apiBase)throw new Error("API non configurée.");
      const response=await fetch(apiBase.replace(/\/$/,"")+"/api/v1/routers/"+encodeURIComponent(routerId)+"/installation/preflight",{headers:{Authorization:"Bearer "+token},signal:AbortSignal.timeout(15000)});
      const payload=await response.json().catch(()=>({})) as {error?:string;system?:Record<string,unknown>|null;network?:{interfaces:Array<{name?:string|null;type?:string|null;running?:boolean;disabled?:boolean}>;addresses:Array<{address?:string|null;interface?:string|null;disabled?:boolean}>;routes:Array<{dstAddress?:string|null;gateway?:string|null;distance?:string|null}>}};
      if(!response.ok)throw new Error(payload.error==="ROUTER_TUNNEL_NOT_CONNECTED"?"Tunnel VPN non connecté.":payload.error==="ROUTEROS_GATEWAY_NOT_CONFIGURED"?"Passerelle privée RouterOS non configurée.":payload.error??"Analyse préalable impossible.");
      if(!payload.network)throw new Error("Inventaire réseau absent de la réponse.");
      setInstallPreflight({system:payload.system??null,network:payload.network});
    }catch(cause){setInstallPreflightError(cause instanceof Error?cause.message:"Analyse préalable impossible.");}
    finally{setInstallPreflightBusy(false);}
  }

  async function loadHotspotOverview(routerId: string) {
    if (!db || hotspotLoadingId) return;
    setHotspotLoadingId(routerId);
    setHotspotErrors(previous => ({ ...previous, [routerId]: "" }));
    try {
      const { data: sessionData, error: sessionError } = await db.auth.getSession();
      const token = sessionData.session?.access_token;
      if (sessionError || !token) throw new Error("Session expirée. Reconnectez-vous.");
      const apiBase = import.meta.env.VITE_API_BASE_URL?.trim();
      if (!apiBase) throw new Error("API non configurée.");
      const response = await fetch(apiBase.replace(/\/$/, "") + "/api/v1/routers/" + routerId + "/hotspot/overview", { headers: { Authorization: "Bearer " + token } });
      const payload = await response.json().catch(() => ({})) as { error?: string; data?: HotspotOverview };
      if (!response.ok) {
        const messages: Record<string, string> = { ROUTER_TUNNEL_NOT_CONNECTED: "Tunnel VPN non connecté.", ROUTEROS_GATEWAY_NOT_CONFIGURED: "Passerelle privée RouterOS non configurée.", ROUTEROS_GATEWAY_ROUTER_UNAVAILABLE: "Routeur absent de l’inventaire de la passerelle." };
        throw new Error(messages[payload.error ?? ""] ?? payload.error ?? "Lecture Hotspot impossible.");
      }
      if (!payload.data) throw new Error("Réponse Hotspot invalide.");
      setHotspotData(previous => ({ ...previous, [routerId]: payload.data! }));
      setHotspotUpdatedAt(previous => ({ ...previous, [routerId]: Date.now() }));
      try {
        const historyResponse = await fetch(apiBase.replace(/\/$/, "") + "/api/v1/routers/" + routerId + "/hotspot/history?hours=24", {
          headers: { Authorization: "Bearer " + token },
          signal: AbortSignal.timeout(8000),
        });
        if (!historyResponse.ok) throw new Error("Historique temporairement indisponible.");
        const historyPayload = await historyResponse.json() as HotspotHistory;
        setHotspotHistory(previous => ({ ...previous, [routerId]: historyPayload }));
        setHotspotHistoryErrors(previous => ({ ...previous, [routerId]: "" }));
        const sessionHistoryResponse=await fetch(apiBase.replace(/\/$/,"")+"/api/v1/routers/"+routerId+"/hotspot/session-history?days=7&limit=500",{
          headers:{Authorization:"Bearer "+token},signal:AbortSignal.timeout(8000),
        });
        if(!sessionHistoryResponse.ok)throw new Error("Historique individuel indisponible.");
        const sessionHistoryPayload=await sessionHistoryResponse.json() as HotspotSessionHistory;
        setHotspotSessionHistory(previous=>({...previous,[routerId]:sessionHistoryPayload}));
        const usageResponse=await fetch(apiBase.replace(/\/$/,"")+"/api/v1/routers/"+routerId+"/hotspot/usage-summary?days=7&limit=10",{
          headers:{Authorization:"Bearer "+token},signal:AbortSignal.timeout(8000),
        });
        if(!usageResponse.ok)throw new Error("Synthèse de consommation indisponible.");
        const usagePayload=await usageResponse.json() as HotspotUsageSummary;
        setHotspotUsageSummary(previous=>({...previous,[routerId]:usagePayload}));
      } catch {
        setHotspotHistoryErrors(previous => ({ ...previous, [routerId]: "Impossible de charger l’historique. Les statistiques en direct restent disponibles." }));
      }
    } catch (cause) {
      setHotspotErrors(previous => ({ ...previous, [routerId]: cause instanceof Error ? cause.message : "Lecture Hotspot impossible." }));
    } finally { setHotspotLoadingId(""); }
  }
  async function requestTunnel(routerId: string) {
    if (!db || !canManage || tunnelActionId) return;
    setTunnelActionId(routerId); setError(""); setSuccess("");
    try {
      const { data: sessionData, error: sessionError } = await db.auth.getSession();
      const token = sessionData.session?.access_token;
      if (sessionError || !token) throw new Error("Session expirée. Reconnectez-vous.");
      const apiBase = import.meta.env.VITE_API_BASE_URL?.trim();
      if (!apiBase) throw new Error("API non configurée : VITE_API_BASE_URL est manquant.");
      const base = apiBase.replace(/\/$/, "");
      const headers = { Authorization: "Bearer " + token, "Content-Type": "application/json" };
      const reserveResponse = await fetch(base + "/api/v1/routers/" + routerId + "/tunnel/reserve-address", { method: "POST", headers });
      const reservePayload = await reserveResponse.json().catch(() => ({})) as { error?: string; allocation?: { vpnAddress?: string } };
      if (!reserveResponse.ok) throw new Error(reservePayload.error ?? "Réservation de l'adresse VPN impossible.");
      const provisionResponse = await fetch(base + "/api/v1/routers/" + routerId + "/tunnel/provision", { method: "POST", headers });
      const provisionPayload = await provisionResponse.json().catch(() => ({})) as { error?: string; request?: { status?: string } };
      if (!provisionResponse.ok) throw new Error(provisionPayload.error ?? "Demande de provisionnement impossible.");
      setSuccess("Demande enregistrée pour " + (reservePayload.allocation?.vpnAddress ?? "l'adresse VPN réservée") + ". État : " + (provisionPayload.request?.status ?? "queued") + ". Le worker privé doit encore être déployé.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de demander le tunnel.");
    } finally {
      setTunnelActionId("");
    }
  }

  const clientLabel = (id: string) => clients.find(c => c.id === id)?.name ?? "Client";
  const siteLabel = (id: string) => sites.find(s => s.id === id)?.name ?? "Site";
  const walletLabel = (wallet: Wallet) => wallet.owner_user_id === userId
    ? "Mon portefeuille technicien"
    : `Portefeuille client — ${clientLabel(wallet.owner_client_id ?? "")}`;

  if (loading) return <div className="management-loading"><LoaderCircle className="spin" size={20}/> Chargement des données sécurisées…</div>;

  if (section === "Techniciens") {
    return <section className="management-page">
      <div className="page-heading"><div><div className="eyebrow">ÉQUIPE & ACCÈS</div><h1>Techniciens</h1><p>Comptes rattachés à votre organisation.</p></div><button className="secondary-button" onClick={() => void load()}><RefreshCw size={15}/> Actualiser</button></div>
      {error && <div className="management-alert error">{error}</div>}
      <div className="management-grid">
        <article className="management-card"><div className="management-card-icon"><Users size={18}/></div><b>{teamMembers.filter(m => m.role === "technician").length}</b><small>Techniciens actifs dans cet espace</small></article>
        <article className="management-card"><div className="management-card-icon"><ShieldCheckIcon/></div><b>{teamMembers.filter(m => m.role === "organization_admin").length}</b><small>Administrateurs de l'organisation</small></article>
      </div>
      <div className="data-panel">
        <div className="data-panel-head"><h2>Membres de mon espace</h2><span>{teamMembers.length} membre(s)</span></div>
        {teamMembers.map(m => <div className="data-row" key={m.user_id}>
          <div className="data-avatar">{m.role.slice(0,2).toUpperCase()}</div>
          <div><b>{m.role === "super_admin" ? "Super administrateur plateforme" : m.role === "organization_admin" ? "Administrateur client" : m.role === "technician" ? "Technicien" : m.role === "client" ? "Client" : "Revendeur"}</b><small>Compte {m.user_id.slice(0,8)}… · {m.is_active ? "Actif" : "Inactif"}</small></div>
          <span className="status-chip">{m.role}</span>
        </div>)}
        {!teamMembers.length && <div className="empty-state">Aucun membre visible.</div>}
      </div>
      {success && <div className="management-alert success">{success}</div>}
      {["super_admin", "organization_admin"].includes(role) ? <form className="data-panel data-form" onSubmit={inviteMember}>
        <div className="data-panel-head"><h2><Plus size={16}/> Inviter un utilisateur</h2><span className="status-chip">Invitation sécurisée</span></div>
        <div className="form-fields-grid">
          <div><label>Nom complet *</label><input required minLength={2} maxLength={120} value={inviteName} onChange={e=>setInviteName(e.target.value)} placeholder="Nom et prénom"/></div>
          <div><label>Adresse e-mail *</label><input required type="email" maxLength={254} value={inviteEmail} onChange={e=>setInviteEmail(e.target.value)} placeholder="utilisateur@exemple.com"/></div>
          <div><label>Rôle *</label><select value={inviteRole} onChange={e=>setInviteRole(e.target.value as "technician" | "client" | "reseller")}><option value="technician">Technicien</option><option value="client">Client</option><option value="reseller">Revendeur</option></select></div>
          {inviteRole === "client" && <div><label>Client à rattacher *</label><select required value={inviteClientId} onChange={e=>setInviteClientId(e.target.value)}><option value="">Sélectionner un client</option>{clients.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></div>}
        </div>
        <button className="form-submit" disabled={inviting || !inviteName.trim() || !inviteEmail.trim() || (inviteRole === "client" && !inviteClientId)}>{inviting ? "Envoi de l'invitation…" : "Créer le compte et envoyer l'invitation"}</button>
        <p className="management-hint">L'utilisateur reçoit un e-mail Supabase pour définir son accès. Aucun mot de passe n'est créé ni affiché ici. Les rôles Super Admin ne peuvent pas être attribués depuis ce formulaire.</p>
      </form> : <p className="management-hint">La création et l'invitation des comptes sont réservées au Super Admin de l'organisation.</p>}
    </section>;
  }

  if (section === "Sites clients") {
    return <section className="management-page">
      <div className="page-heading"><div><div className="eyebrow">PORTEFEUILLE CLIENTS</div><h1>Clients & sites</h1><p>Organisez les clients et leurs emplacements Hotspot.</p></div><button className="secondary-button" onClick={() => void load()}><RefreshCw size={15}/> Actualiser</button></div>
      {error && <div className="management-alert error">{error}</div>}{success && <div className="management-alert success">{success}</div>}
      {canManage && <div className="management-grid form-grid">
        <form className="data-panel data-form" onSubmit={addClient}><div className="data-panel-head"><h2><Building2 size={16}/> Nouveau client</h2></div><label>Nom du client *</label><input required value={clientName} onChange={e=>setClientName(e.target.value)} placeholder="Nom ou entreprise"/><label>Téléphone</label><input value={clientPhone} onChange={e=>setClientPhone(e.target.value)} placeholder="+224..."/><label>E-mail</label><input type="email" value={clientEmail} onChange={e=>setClientEmail(e.target.value)} placeholder="contact@client.com"/><label>Adresse</label><input value={clientAddress} onChange={e=>setClientAddress(e.target.value)} placeholder="Ville, quartier"/><button className="form-submit" disabled={busy}><Plus size={15}/> Créer le client</button></form>
        <form className="data-panel data-form" onSubmit={addSite}><div className="data-panel-head"><h2><MapPin size={16}/> Nouveau site</h2></div><label>Client propriétaire *</label><select required value={siteClientId} onChange={e=>setSiteClientId(e.target.value)}><option value="">Sélectionner un client</option>{clients.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select><label>Nom du site *</label><input required value={siteName} onChange={e=>setSiteName(e.target.value)} placeholder="Ex. Boutique Taouyah"/><label>Adresse du site</label><input value={siteAddress} onChange={e=>setSiteAddress(e.target.value)} placeholder="Adresse / quartier"/><button className="form-submit" disabled={busy || !clients.length}><Plus size={15}/> Créer le site</button></form>
      </div>}
      <div className="data-panel"><div className="data-panel-head"><h2>Clients enregistrés</h2><span>{clients.length} client(s)</span></div>{clients.length ? clients.map(c=><div className="data-row" key={c.id}><div className="data-avatar"><Building2 size={16}/></div><div><b>{c.name}</b><small>{c.phone || c.email || c.address || "Coordonnées non renseignées"}</small></div><span className="status-chip">{c.status}</span></div>) : <div className="empty-state">Aucun client accessible pour le moment.</div>}</div>
      <div className="data-panel"><div className="data-panel-head"><h2>Sites enregistrés</h2><span>{sites.length} site(s)</span></div>{sites.length ? sites.map(s=><div className="data-row" key={s.id}><div className="data-avatar"><MapPin size={16}/></div><div><b>{s.name}</b><small>{clientLabel(s.client_id)} · {s.address || "Adresse non renseignée"}</small></div><span className="status-chip">{s.status}</span></div>) : <div className="empty-state">Aucun site enregistré.</div>}</div>
    </section>;
  }

  if (section === "Supervision réseau") {
    const overview = networkOverview;
    return <section className="management-page">
      <div className="page-heading"><div><div className="eyebrow">CENTRE DE SUPERVISION</div><h1>Supervision réseau</h1><p>État des tunnels VPN et derniers incidents de votre organisation.</p></div><div className="page-heading-actions"><button className="secondary-button" onClick={exportNetworkReportPdf} disabled={networkOverviewLoading}><Download size={14}/> Exporter PDF</button><button className="secondary-button" onClick={() => {
        if (!db || !organizationId) return;
        setNetworkOverviewLoading(true);
        setNetworkOverviewError("");
        void Promise.all([
          db.rpc("get_org_network_overview", { p_organization_id: organizationId, p_limit: 15 }),
          db.rpc("get_org_network_availability", { p_organization_id: organizationId, p_hours: 24 }),
          db.rpc("get_org_network_alerts", { p_organization_id: organizationId, p_status: "open", p_limit: 30 }),
        ]).then(([overviewResult, availabilityResult, alertsResult]) => {
          if (overviewResult.error) setNetworkOverviewError("Impossible de charger la supervision réseau.");
          else setNetworkOverview(overviewResult.data as NetworkOverview);
          if (availabilityResult.error) setNetworkOverviewError("Les statistiques de disponibilité sont temporairement indisponibles.");
          else setNetworkAvailability(availabilityResult.data as NetworkAvailability);
          if (alertsResult.error) setNetworkAlertsError("Les alertes réseau sont temporairement indisponibles.");
          else setNetworkAlerts((alertsResult.data as { alerts?: NetworkAlert[] } | null)?.alerts ?? []);
        }).catch(() => setNetworkOverviewError("Erreur de connexion à la supervision."))
          .finally(() => setNetworkOverviewLoading(false));
      }} disabled={networkOverviewLoading}><RefreshCw size={14} className={networkOverviewLoading ? "spin" : ""}/> Actualiser</button></div></div>
      {networkOverviewError && <div className="management-alert error">{networkOverviewError}</div>}
      <div className="network-overview-grid network-overview-global">
        <div><span>Routeurs enregistrés</span><strong>{overview?.totalRouters ?? "—"}</strong><small>Parc de l'organisation</small></div>
        <div><span>Tunnels connectés</span><strong>{overview?.connectedRouters ?? "—"}</strong><small>Sessions VPN confirmées</small></div>
        <div><span>À vérifier</span><strong>{overview?.attentionRouters ?? "—"}</strong><small>Déconnectés ou sans tunnel actif</small></div>
      </div>
      <div className="data-panel network-alerts-panel"><div className="data-panel-head"><h2><Activity size={15}/> Alertes réseau</h2><div className="network-alert-head-actions"><select aria-label="Filtrer les alertes réseau" value={networkAlertFilter} onChange={event=>setNetworkAlertFilter(event.target.value as "open"|"resolved"|"all")}><option value="open">Ouvertes</option><option value="resolved">Résolues</option><option value="all">Toutes</option></select><button type="button" className="secondary-button" onClick={()=>void refreshNetworkAlerts()} disabled={networkAlertsLoading}><RefreshCw size={12} className={networkAlertsLoading?"spin":""}/> Actualiser</button><span>{networkAlerts.length} alerte(s)</span></div></div>
        {networkAlertsError && <div className="management-alert error">{networkAlertsError}</div>}
        {networkAlertsLoading&&<div className="network-loading"><span className="loading-dot"/> Chargement des alertes…</div>}
        {networkAlerts.length ? networkAlerts.map(alert=><div className="network-alert-card" key={alert.id}>
          <div className="network-alert-row"><div className={alert.severity === "critical" ? "network-alert-icon critical" : "network-alert-icon"}><Activity size={15}/></div><div className="network-alert-copy"><b>{alert.routerName}</b><small>{alert.type==="interface_saturation"?"Saturation de l’interface détectée":"VPN indisponible"} depuis le {new Date(alert.openedAt).toLocaleString("fr-FR")} · {alert.reasonCode?.replaceAll("_"," ") ?? alert.type}</small><small>Suivi : {({new:"Nouveau",assigned:"Affecté",in_progress:"En intervention",resolved:"Résolu"} as Record<string,string>)[alert.workflowStatus] ?? "Nouveau"}{alert.assignedTo ? " · Technicien affecté" : ""}</small></div><span className={alert.severity === "critical" ? "alert-severity critical" : "alert-severity"}>{alert.severity === "critical" ? "Critique" : "Avertissement"}</span><span className="network-alert-status">{alert.status==="resolved"?"Résolue":"Ouverte"}</span></div>
          {alert.comments?.map(comment=><div className="network-alert-comment" key={comment.id}><small>{new Date(comment.createdAt).toLocaleString("fr-FR")}</small><span>{comment.body}</span></div>)}
          {alert.status==="open"&&<div className="network-alert-actions">{["super_admin","organization_admin"].includes(role)&&<div className="network-alert-assignment"><label htmlFor={`alert-assignee-${alert.id}`}>Technicien responsable</label><select id={`alert-assignee-${alert.id}`} value={alertAssignees[alert.id]??alert.assignedTo??""} onChange={event=>setAlertAssignees(previous=>({...previous,[alert.id]:event.target.value}))}><option value="">Choisir un technicien…</option>{technicianProfiles.map(person=><option key={person.id} value={person.id}>{person.full_name?.trim()||"Technicien"}{person.id===userId?" (vous)":""}</option>)}</select><button type="button" className="secondary-button" disabled={alertActionId!==null||!technicianProfiles.length} onClick={()=>void updateNetworkAlert(alert.id,"assign")}>Affecter</button></div>}<textarea rows={2} value={alertNotes[alert.id] ?? ""} onChange={event=>setAlertNotes(previous=>({...previous,[alert.id]:event.target.value}))} placeholder="Commentaire ou note de résolution…"/><div><button type="button" className="secondary-button" disabled={alertActionId!==null} onClick={()=>void updateNetworkAlert(alert.id,"start")}>Prendre en charge</button><button type="button" className="secondary-button" disabled={alertActionId!==null} onClick={()=>void updateNetworkAlert(alert.id,"comment")}>Ajouter une note</button><button type="button" className="primary-button" disabled={alertActionId!==null} onClick={()=>void updateNetworkAlert(alert.id,"resolve")}>{alertActionId===alert.id?"Enregistrement…":"Résoudre"}</button></div></div>}
        </div>) : <div className="network-alert-empty"><Activity size={16}/><span>Aucune coupure prolongée détectée.</span></div>}
        <small className="network-alert-footnote">Les alertes de déconnexion utilisent les seuils configurés pour chaque routeur. Les alertes de saturation nécessitent une interface et une capacité de référence configurées.</small>
      </div>
      <div className="data-panel"><div className="data-panel-head"><h2>Disponibilité VPN · 24 heures</h2><span>Calculée sur les événements enregistrés</span></div>
        {networkAvailability?.routers.length ? [...networkAvailability.routers].sort((a,b)=>(b.availabilityPercent ?? -1)-(a.availabilityPercent ?? -1)).map((item,index)=><div className="availability-row" key={item.routerId}><div><b><span style={{display:"inline-flex",alignItems:"center",justifyContent:"center",minWidth:25,height:22,marginRight:8,borderRadius:7,background:index===0?"rgba(16,185,129,.14)":"var(--surface-muted,rgba(148,163,184,.12))",color:index===0?"#059669":"inherit",fontSize:11,fontWeight:800}}>#{index+1}</span>{item.routerName}</b><small>{item.availabilityPercent === null ? "Historique insuffisant" : (item.availabilityPercent >= 99.5 ? "Très stable · " : item.availabilityPercent >= 98 ? "Stable · " : item.availabilityPercent >= 95 ? "À surveiller · " : "Instable · ") + item.availabilityPercent.toLocaleString("fr-FR",{maximumFractionDigits:2}) + " % de disponibilité"} · {item.observations} transition(s) · {Math.round(item.disconnectedSeconds ?? 0)/60} min d’indisponibilité</small></div><div className="availability-meter"><div><i style={{width:(item.availabilityPercent ?? 0)+"%"}}/></div><strong>{item.availabilityPercent === null ? "—" : item.availabilityPercent.toLocaleString("fr-FR",{maximumFractionDigits:1})+" %"}</strong></div></div>) : <div className="empty-state">Les indicateurs apparaîtront après les premiers relevés de connexion.</div>}
      </div>
      <div className="data-panel"><div className="data-panel-head"><h2>Incidents et changements récents</h2><span>{overview?.recentEvents.length ?? 0} événement(s)</span></div>
        {networkOverviewLoading && <div className="network-loading"><span className="loading-dot"/> Actualisation des données réseau…</div>}
        {!networkOverviewLoading && overview?.recentEvents.length ? overview.recentEvents.map(event=><div className="data-row" key={event.id}><div className="data-avatar"><Activity size={15}/></div><div><b>{event.routerName}</b><small>{event.state === "connected" ? "Tunnel connecté" : event.state === "disconnected" ? "Tunnel déconnecté" : "État inconnu"} · {event.reasonCode ? event.reasonCode.replaceAll("_"," ") + " · " : ""}{new Date(event.occurredAt).toLocaleString("fr-FR")}</small></div><span className={"status-chip " + (event.state === "connected" ? "status-good" : "status-warning")}>{event.state === "connected" ? "Rétabli" : "Incident"}</span></div>) : !networkOverviewLoading && <div className="empty-state">Aucun incident enregistré pour le moment.</div>}
      </div>
      <div className="management-hint">Les incidents apparaissent au fil des exécutions du worker de supervision. Un relevé périodique actif est nécessaire pour détecter les changements d'état.</div>
    </section>;
  }

  if(section==="Maintenance"){
    const canEdit=["technician","super_admin","organization_admin"].includes(role);
    const priorityLabel={low:"Faible",normal:"Normale",high:"Élevée",critical:"Critique"};
    const statusLabel={scheduled:"Planifiée",in_progress:"En cours",completed:"Terminée",cancelled:"Annulée"};
    return <section className="management-page">
      <div className="page-heading"><div><div className="eyebrow">MAINTENANCE & EXPLOITATION</div><h1>Centre de maintenance</h1><p>Planifiez, suivez et clôturez les interventions sur vos routeurs.</p></div><button className="secondary-button" onClick={()=>void refreshMaintenance()}><RefreshCw size={15}/> Actualiser</button></div>
      {maintenanceError&&<div className="management-alert error">{maintenanceError}</div>}{maintenanceSuccess&&<div className="management-alert success">{maintenanceSuccess}</div>}
      {canEdit&&<form className="data-panel maintenance-form" onSubmit={createMaintenance}>
        <div className="data-panel-head"><h2>Planifier une intervention</h2><span>{routers.length} routeur(s)</span></div>
        <div className="maintenance-form-grid">
          <label>Routeur<select required value={maintenanceRouterId} onChange={e=>setMaintenanceRouterId(e.target.value)}><option value="">Sélectionner un routeur</option>{routers.map(r=><option key={r.id} value={r.id}>{r.display_name}</option>)}</select></label>
          <label>Intitulé<input required minLength={3} maxLength={120} value={maintenanceTitle} onChange={e=>setMaintenanceTitle(e.target.value)} placeholder="Ex. Vérification du réseau Wi-Fi"/></label>
          <label>Date et heure<input required type="datetime-local" value={maintenanceDate} onChange={e=>setMaintenanceDate(e.target.value)} min={new Date().toISOString().slice(0,16)}/></label>
          <label>Priorité<select value={maintenancePriority} onChange={e=>setMaintenancePriority(e.target.value as typeof maintenancePriority)}><option value="low">Faible</option><option value="normal">Normale</option><option value="high">Élevée</option><option value="critical">Critique</option></select></label>
          <label>Technicien responsable<select value={maintenanceAssignee} onChange={e=>setMaintenanceAssignee(e.target.value)}><option value="">Non affecté</option>{technicianProfiles.map(person=><option key={person.id} value={person.id}>{person.full_name?.trim()||"Technicien"}{person.id===userId?" (vous)":""}</option>)}</select></label>
          <label className="maintenance-description">Description<textarea rows={2} maxLength={2000} value={maintenanceDescription} onChange={e=>setMaintenanceDescription(e.target.value)} placeholder="Travaux prévus, symptômes, pièces à vérifier…"/></label>
        </div>
        <button className="primary-button" type="submit" disabled={maintenanceBusy||!routers.length}><Plus size={15}/> {maintenanceBusy?"Enregistrement…":"Planifier la maintenance"}</button>
      </form>}
      <div className="data-panel"><div className="data-panel-head"><h2>Planning et historique</h2><span>{maintenanceJobs.length} intervention(s)</span></div>
        {maintenanceJobs.length?maintenanceJobs.map(job=><article className="maintenance-job" key={job.id}>
          <div className="maintenance-job-head"><div><b>{job.title}</b><small>{job.routerName} · {new Date(job.scheduledAt).toLocaleString("fr-FR")}</small></div><span className={"maintenance-priority "+job.priority}>{priorityLabel[job.priority]}</span></div>
          {job.description&&<p>{job.description}</p>}
          <div className="maintenance-job-meta"><span className={"maintenance-status "+job.status}>{statusLabel[job.status]}</span>{job.assignedTo&&<small>{technicianProfiles.find(person=>person.id===job.assignedTo)?.full_name||"Technicien affecté"}</small>}</div>
          {job.resolutionNote&&<div className="maintenance-resolution"><b>Compte rendu</b><span>{job.resolutionNote}</span></div>}
          {canEdit&&job.status!=="completed"&&job.status!=="cancelled"&&<div className="maintenance-job-actions">
            {job.status==="scheduled"&&<button className="secondary-button" disabled={maintenanceBusy} onClick={()=>void updateMaintenance(job.id,"start")}>Démarrer</button>}
            {job.status==="in_progress"&&<><textarea rows={2} value={maintenanceNote[job.id]??""} onChange={e=>setMaintenanceNote(p=>({...p,[job.id]:e.target.value}))} placeholder="Compte rendu de l'intervention…"/><button className="primary-button" disabled={maintenanceBusy} onClick={()=>void updateMaintenance(job.id,"complete")}>Clôturer</button></>}
            {["super_admin","organization_admin"].includes(role)&&<button className="secondary-button" disabled={maintenanceBusy} onClick={()=>void updateMaintenance(job.id,"cancel")}>Annuler</button>}
          </div>}
        </article>):<div className="empty-state">Aucune intervention planifiée. Créez votre première maintenance ci-dessus.</div>}
      </div>
    </section>;
  }

  if (section === "Routeurs") {
    return <section className="management-page">
      <div className="page-heading"><div><div className="eyebrow">INFRASTRUCTURE MIKROTIK</div><h1>Routeurs</h1><p>Enregistrement, abonnement mensuel et état du tunnel VPN.</p></div><button className="secondary-button" onClick={() => void load()}><RefreshCw size={15}/> Actualiser</button></div>
      {error && <div className="management-alert error">{error}</div>}{success && <div className="management-alert success">{success}</div>}
      <div className="network-overview">
        <div className="network-overview-head"><div><span className="eyebrow">SUPERVISION RÉSEAU</span><b>État du parc</b></div><span className={tunnelStatusLoading ? "network-pulse checking" : "network-pulse"}><i/>{tunnelStatusLoading ? "Vérification…" : "Suivi actif"}</span></div>
        <div className="network-overview-grid">
          <div><span>Routeurs enregistrés</span><strong>{routers.length}</strong><small>Dans cet espace</small></div>
          <div><span>Tunnels connectés</span><strong>{routers.filter(router => router.tunnel_status === "connected" && tunnelStatuses[router.id]?.request?.status !== "failed").length}</strong><small>Statut enregistré</small></div>
          <div><span>À vérifier</span><strong>{routers.filter(router => router.tunnel_status !== "connected" || tunnelStatuses[router.id]?.request?.status === "failed").length}</strong><small>Déconnectés ou en échec</small></div>
        </div>
        {routers.some(router => router.tunnel_status !== "connected" || tunnelStatuses[router.id]?.request?.status === "failed") && <div className="network-warning"><Activity size={15}/><span><b>Attention réseau :</b> certains routeurs ne sont pas connectés ou présentent une demande VPN en échec. Vérifiez leur alimentation, Internet et leur tunnel WireGuard.</span></div>}
        {!routers.length && <p className="network-empty">Ajoutez un routeur pour commencer la supervision.</p>}
      </div>
      {canManage && <form className="data-panel data-form router-form" onSubmit={addRouter}><div className="data-panel-head"><h2><RouterIcon size={16}/> Enregistrer un routeur</h2><span className="status-chip charge-chip">1er mois débité à l'ajout</span></div><div className="form-fields-grid"><div><label>Client *</label><select required value={routerClientId} onChange={e=>{setRouterClientId(e.target.value);setRouterSiteId("");}}><option value="">Sélectionner</option>{clients.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></div><div><label>Site *</label><select required value={routerSiteId} onChange={e=>setRouterSiteId(e.target.value)}><option value="">Sélectionner</option>{selectedRouterSites.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></div><div><label>Nom du routeur *</label><input required value={routerName} onChange={e=>setRouterName(e.target.value)} placeholder="Ex. MikroTik principal"/></div><div><label>Modèle</label><input maxLength={120} value={routerModel} onChange={e=>setRouterModel(e.target.value)} placeholder="Ex. hAP ax3 / RB5009"/></div><div><label>Version RouterOS</label><input maxLength={40} value={routerVersion} onChange={e=>setRouterVersion(e.target.value)} placeholder="Ex. 7.17.2"/></div><div><label>Numéro de série</label><input maxLength={120} value={routerSerial} onChange={e=>setRouterSerial(e.target.value)} placeholder="Numéro de série MikroTik"/></div><div className="form-wide"><label>Portefeuille à débiter *</label><select required value={payerWalletId} onChange={e=>setPayerWalletId(e.target.value)}><option value="">Choisir le payeur</option>{wallets.map(w=><option key={w.id} value={w.id}>{walletLabel(w)} · {w.balance_credits.toLocaleString("fr-FR")} crédits</option>)}</select></div><div><label>Durée initiale de l’abonnement *</label><select value={routerSubscriptionMonths} onChange={e=>setRouterSubscriptionMonths(Number(e.target.value))}><option value={1}>1 mois</option><option value={3}>3 mois</option><option value={6}>6 mois</option><option value={12}>12 mois</option><option value={24}>24 mois</option></select></div></div><div className="billing-note"><CircleDollarSign size={16}/><span>Tarif mensuel : {monthlyCredits.toLocaleString("fr-FR")} crédits · durée : {routerSubscriptionMonths} mois · total : {(monthlyCredits * routerSubscriptionMonths).toLocaleString("fr-FR")} crédits{gnfPerCredit !== null ? `, soit ${(monthlyCredits * routerSubscriptionMonths * gnfPerCredit).toLocaleString("fr-FR")} GNF` : " · taux GNF/crédit à configurer"}. Le total est débité à l’ajout. Le tunnel VPN sera activé séparément après installation du script MikroTik.</span></div><button className="form-submit" disabled={busy || !clients.length || !sites.length || !wallets.length}><Plus size={15}/> Enregistrer et facturer l’abonnement</button></form>}
      <div className="data-panel"><div className="data-panel-head"><h2>Parc de routeurs</h2><div className="router-head-actions"><span>{tunnelStatusLoading ? "Actualisation VPN…" : "Suivi VPN · actualisation 15 s"}</span><button className="secondary-button tunnel-refresh-button" onClick={exportRouterInventory} disabled={!filteredRouters.length}><Download size={13}/> Exporter CSV</button><button className="secondary-button tunnel-refresh-button" onClick={() => void refreshTunnelStatuses()} disabled={tunnelStatusLoading}><RefreshCw size={13} className={tunnelStatusLoading ? "spin" : ""}/> Actualiser</button></div></div><div className="router-tools"><label className="router-search"><Search size={14}/><input value={routerSearch} onChange={event=>setRouterSearch(event.target.value)} placeholder="Rechercher un routeur, modèle, client ou site…"/></label><select aria-label="Filtrer par client" value={routerClientFilter} onChange={event=>setRouterClientFilter(event.target.value)}><option value="all">Tous les clients</option>{clients.map(client=><option key={client.id} value={client.id}>{client.name}</option>)}</select></div><div className="router-filter-bar"><span>Filtrer le parc</span><div><button type="button" className={routerFilter === "all" ? "active" : ""} onClick={() => setRouterFilter("all")}>Tous <b>{routers.length}</b></button><button type="button" className={routerFilter === "connected" ? "active" : ""} onClick={() => setRouterFilter("connected")}>Connectés <b>{routers.filter(router=>router.tunnel_status==="connected").length}</b></button><button type="button" className={routerFilter === "attention" ? "active" : ""} onClick={() => setRouterFilter("attention")}>À vérifier <b>{routers.filter(router=>router.tunnel_status!=="connected" || tunnelStatuses[router.id]?.request?.status==="failed").length}</b></button></div></div>{filteredRouters.length ? filteredRouters.map(r=><div className="data-row router-data-row" key={r.id}><div className="data-avatar"><RouterIcon size={16}/></div><div><b>{r.display_name}</b><small>{clientLabel(r.client_id)} · {siteLabel(r.site_id)} · {r.model || "Modèle non précisé"}{r.routeros_version ? " · RouterOS " + r.routeros_version : ""}{r.serial_number ? " · S/N " + r.serial_number : ""}</small><div className="router-state"><span data-state={r.subscription_status}>{routerStatusLabel(r.subscription_status,"subscription")}</span><span data-state={r.tunnel_status}>{routerStatusLabel(r.tunnel_status,"tunnel")}</span><span data-state={r.hotspot_status}>{routerStatusLabel(r.hotspot_status,"hotspot")}</span></div>{routerSubscriptions[r.id]&&<div className="router-subscription-period"><small>Abonnement payé jusqu’au <b>{new Date(routerSubscriptions[r.id].period_end).toLocaleDateString("fr-FR",{day:"2-digit",month:"long",year:"numeric"})}</b> · {Math.max(0,Math.ceil((new Date(routerSubscriptions[r.id].period_end).getTime()-Date.now())/86400000))} jour(s) restant(s)</small></div>}<div className="router-detail-toggle"><button type="button" className="secondary-button" aria-expanded={expandedRouterId===r.id} onClick={()=>setExpandedRouterId(current=>current===r.id?null:r.id)}>{expandedRouterId===r.id?"Masquer les détails":"Voir la fiche technique"} <span>{expandedRouterId===r.id?"−":"＋"}</span></button></div>{expandedRouterId===r.id&&<div className="router-alert-settings"><div className="router-alert-settings-head"><b>Seuils d’alerte de ce routeur</b><button type="button" className="secondary-button" onClick={()=>void loadRouterAlertSettings(r.id)} disabled={routerAlertSettingsBusy===r.id}>{routerAlertSettingsBusy===r.id?"Chargement…":"Charger les seuils"}</button></div>{routerAlertSettingsError[r.id]&&<small className="hotspot-inline-error">{routerAlertSettingsError[r.id]}</small>}{routerAlertSettings[r.id]&&<><label className="router-alert-toggle"><input type="checkbox" checked={routerAlertSettings[r.id].enabled} disabled={!canManage} onChange={event=>setRouterAlertSettings(previous=>({...previous,[r.id]:{...previous[r.id],enabled:event.target.checked}}))}/> Activer les alertes personnalisées</label><div className="router-alert-settings-grid">{([["Déconnexion · avertissement","disconnectWarningMinutes",1,1440],["Déconnexion · critique","disconnectCriticalMinutes",2,2880],["Saturation · avertissement (%)","saturationWarningPercent",50,99],["Saturation · critique (%)","saturationCriticalPercent",60,100],["Disponibilité minimale (%)","lowAvailabilityPercent",0,100]] as const).map(([label,key,min,max])=><label key={key}>{label}<input type="number" min={min} max={max} step={key==="lowAvailabilityPercent"?0.1:1} value={routerAlertSettings[r.id][key]} disabled={!canManage} onChange={event=>setRouterAlertSettings(previous=>({...previous,[r.id]:{...previous[r.id],[key]:Number(event.target.value)}}))}/></label>)}</div>{canManage&&<button type="button" className="primary-button" onClick={()=>void saveRouterAlertSettings(r.id)} disabled={routerAlertSettingsBusy===r.id}>{routerAlertSettingsBusy===r.id?"Enregistrement…":"Enregistrer les seuils"}</button>}<div className="router-alert-settings-grid"><label>Interface à surveiller<input type="text" placeholder="ex. ether1" value={routerAlertSettings[r.id].monitoredInterfaceName??""} disabled={!canManage} onChange={event=>setRouterAlertSettings(previous=>({...previous,[r.id]:{...previous[r.id],monitoredInterfaceName:event.target.value||null}}))}/></label><label>Capacité de l’interface (Mbps)<input type="number" min="1" max="100000" placeholder="ex. 1000" value={routerAlertSettings[r.id].interfaceCapacityMbps??""} disabled={!canManage} onChange={event=>setRouterAlertSettings(previous=>({...previous,[r.id]:{...previous[r.id],interfaceCapacityMbps:event.target.value?Number(event.target.value):null}}))}/></label></div><small>Sans interface et capacité renseignées, les alertes de saturation restent désactivées. Valeurs de déconnexion par défaut : 10/60 minutes.</small></>}</div>}{expandedRouterId===r.id&&canManage&&<button type="button" className="secondary-button router-edit-trigger" onClick={()=>{setEditingRouterId(current=>current===r.id?null:r.id);setRouterEdit({displayName:r.display_name,model:r.model||"",version:r.routeros_version||"",serial:r.serial_number||""});}}>{editingRouterId===r.id?"Fermer l'édition":"Modifier la fiche"}</button>}{editingRouterId===r.id&&<form className="router-edit-form" onSubmit={saveRouterDetails}><label>Nom du routeur<input required minLength={2} maxLength={120} value={routerEdit.displayName} onChange={event=>setRouterEdit(v=>({...v,displayName:event.target.value}))}/></label><label>Modèle<input maxLength={120} value={routerEdit.model} onChange={event=>setRouterEdit(v=>({...v,model:event.target.value}))} placeholder="hAP ax3, RB5009…"/></label><label>Version RouterOS<input maxLength={60} value={routerEdit.version} onChange={event=>setRouterEdit(v=>({...v,version:event.target.value}))} placeholder="7.x"/></label><label>Numéro de série<input maxLength={120} value={routerEdit.serial} onChange={event=>setRouterEdit(v=>({...v,serial:event.target.value}))}/></label><button className="primary-button" disabled={routerSaveBusy}>{routerSaveBusy?"Enregistrement…":"Enregistrer les modifications"}</button></form>}{expandedRouterId===r.id&&<div className="router-detail-panel"><div><small>Identifiant routeur</small><b>{r.id}</b></div><div><small>Client</small><b>{clientLabel(r.client_id)}</b></div><div><small>Site</small><b>{siteLabel(r.site_id)}</b></div><div><small>Modèle</small><b>{r.model||"Non renseigné"}</b></div><div><small>Version RouterOS</small><b>{r.routeros_version||"Non détectée"}</b></div><div><small>Numéro de série</small><b>{r.serial_number||"Non renseigné"}</b></div><div><small>Enregistré le</small><b>{r.registered_at?new Date(r.registered_at).toLocaleString("fr-FR"):"—"}</b></div><div><small>Adresse VPN</small><b>{tunnelStatuses[r.id]?.allocation?.vpnAddress||"Non attribuée"}</b></div><div><small>Dernier état tunnel</small><b>{tunnelStatuses[r.id]?.request?.status||r.tunnel_status}</b></div></div>}<div className="connectivity-history-panel"><div className="connectivity-history-head"><b>Incidents VPN · 30 jours</b><button type="button" className="secondary-button" onClick={() => void loadConnectivityHistory(r.id)} disabled={connectivityLoadingId === r.id}><RefreshCw size={12} className={connectivityLoadingId === r.id ? "spin" : ""}/>{connectivityLoadingId === r.id ? "Chargement…" : "Historique"}</button></div>{connectivityErrors[r.id] && <small className="hotspot-history-error">{connectivityErrors[r.id]}</small>}{connectivityHistory[r.id] && <>{connectivityHistory[r.id].events.length ? connectivityHistory[r.id].events.slice(0,5).map(event=><div className="connectivity-event" key={event.id}><i data-state={event.state}/><span><b>{event.state === "connected" ? "Tunnel connecté" : event.state === "disconnected" ? "Tunnel déconnecté" : "État inconnu"}</b><small>{event.reasonCode ? event.reasonCode.replaceAll("_"," ") + " · " : ""}{new Date(event.occurredAt).toLocaleString("fr-FR")}</small></span></div>) : <small>Aucun changement d'état enregistré sur cette période.</small>}</>}</div>{(tunnelStatuses[r.id]?.request?.status === "peer_created" || tunnelStatuses[r.id]?.request?.status === "connected" || r.tunnel_status === "connected") && canManage && <div className="router-artifact-download"><button type="button" className="secondary-button" onClick={() => void downloadRouterOsScript(r.id)} disabled={Boolean(artifactDownloadId)}><Download size={14}/>{artifactDownloadId === r.id ? "Téléchargement…" : "Télécharger le script MikroTik (.rsc)"}</button>{artifactDownloadErrors[r.id] && <small className="hotspot-inline-error">{artifactDownloadErrors[r.id]}</small>}</div>}{tunnelStatuses[r.id]?.allocation?.vpnAddress && <div className="tunnel-live-status"><span>VPN {tunnelStatuses[r.id]?.allocation?.vpnAddress}</span><b data-state={tunnelStatuses[r.id]?.request?.status ?? "reserved"}>{tunnelStatuses[r.id]?.request?.status === "connected" ? "Connecté" : tunnelStatuses[r.id]?.request?.status === "processing" ? "Provisionnement" : tunnelStatuses[r.id]?.request?.status === "peer_created" ? "Pair créé" : tunnelStatuses[r.id]?.request?.status === "failed" ? "Échec" : tunnelStatuses[r.id]?.request?.status === "queued" ? "En attente" : "Adresse réservée"}</b></div>}{<div className="hotspot-toolbar"><button className="secondary-button hotspot-read-button" onClick={() => void loadHotspotOverview(r.id)} disabled={Boolean(hotspotLoadingId) || r.tunnel_status !== "connected"}><Activity size={14}/>{hotspotLoadingId === r.id ? "Lecture…" : hotspotData[r.id] ? "Actualiser Hotspot" : "Statistiques Hotspot"}</button>{hotspotUpdatedAt[r.id] && <small>Mis à jour à {new Date(hotspotUpdatedAt[r.id]).toLocaleTimeString("fr-FR")}</small>}<button className="secondary-button" onClick={()=>void loadRouterDiagnostics(r.id)} disabled={Boolean(diagnosticsLoadingId)}><Activity size={14}/>{diagnosticsLoadingId===r.id?"Diagnostic…":routerDiagnostics[r.id]?"Actualiser diagnostic":"Diagnostic MikroTik"}</button></div>}<button className="secondary-button" onClick={()=>void loadNetworkDiagnostics(r.id)} disabled={Boolean(networkDiagnosticsLoadingId)}><Activity size={14}/>{networkDiagnosticsLoadingId===r.id?"Réseau…":networkDiagnostics[r.id]?"Actualiser réseau":"Diagnostic réseau"}</button>{networkDiagnosticsErrors[r.id]&&<div className="hotspot-inline-error">{networkDiagnosticsErrors[r.id]}</div>}{networkDiagnostics[r.id]&&<div className="router-network-diagnostics"><div className="router-network-summary"><span><b>{networkDiagnostics[r.id].interfaces.filter(item=>item.running&&!item.disabled).length}</b><small>Interfaces actives</small></span><span><b>{networkDiagnostics[r.id].interfaces.filter(item=>!item.running||item.disabled).length}</b><small>Interfaces arrêtées</small></span><span><b>{formatBytes(networkDiagnostics[r.id].interfaces.reduce((sum,item)=>sum+byteCount(item.rxByte),0n))}</b><small>Trafic RX cumulé</small></span><span><b>{formatBytes(networkDiagnostics[r.id].interfaces.reduce((sum,item)=>sum+byteCount(item.txByte),0n))}</b><small>Trafic TX cumulé</small></span></div><b>Interfaces réseau · {networkDiagnostics[r.id].interfaces.length}</b>{networkDiagnostics[r.id].interfaces.slice(0,12).map((item,index)=><div className="router-network-interface" key={item.name||index}><span><i data-state={item.running?"connected":"disconnected"}/><strong>{item.name||"Interface"}</strong><small>{item.type||"—"} · MTU {item.mtu||"—"} · {item.macAddress||"MAC inconnue"}</small></span><span><b>{item.disabled?"DÉSACTIVÉE":item.running?"UP":"DOWN"}</b><small>RX {formatBytes(byteCount(item.rxByte))} ({item.rxPacket||"0"} paq.) · TX {formatBytes(byteCount(item.txByte))} ({item.txPacket||"0"} paq.)</small><small className="router-network-rate">{networkInterfaceRates[r.id]?.[item.name||""]?`Débit RX ${networkInterfaceRates[r.id][item.name||""].rxMbps.toFixed(2)} Mbps · TX ${networkInterfaceRates[r.id][item.name||""].txMbps.toFixed(2)} Mbps`:"Débit : mesure en attente"}</small>{networkRateHistory[r.id]?.[item.name||""]?.length>1&&<div className="router-rate-history"><span>Historique récent du débit</span><div>{networkRateHistory[r.id][item.name||""].map((sample,index,all)=><i key={sample.sampledAt+index} title={new Date(sample.sampledAt).toLocaleTimeString("fr-FR")+` · RX ${sample.rxMbps.toFixed(2)} Mbps · TX ${sample.txMbps.toFixed(2)} Mbps`} style={{height:Math.max(3,Math.min(100,Math.max(sample.rxMbps,sample.txMbps)/Math.max(0.01,...all.map(point=>Math.max(point.rxMbps,point.txMbps)))*100))+"%"}}/>)}</div></div>}</span></div>)}<b>Adresses IP · {networkDiagnostics[r.id].addresses.length}</b>{networkDiagnostics[r.id].addresses.slice(0,12).map((item,index)=><div className="router-network-line" key={item.address||index}><strong>{item.address||"—"}</strong><small>{item.interface||"Interface inconnue"} · réseau {item.network||"—"}</small></div>)}<b>Routes actives · {networkDiagnostics[r.id].routes.length}</b>{networkDiagnostics[r.id].routes.slice(0,8).map((item,index)=><div className="router-network-line" key={(item.dstAddress||"route")+index}><strong>{item.dstAddress||"—"}</strong><small>Passerelle {item.gateway||"—"} · distance {item.distance||"—"}</small></div>)}</div>}{diagnosticsErrors[r.id]&&<div className="hotspot-inline-error">{diagnosticsErrors[r.id]}</div>}{routerDiagnostics[r.id]&&<div className="router-live-diagnostics"><b>Informations système MikroTik</b><div><span>Identité</span><strong>{routerDiagnostics[r.id].identity||"—"}</strong></div><div><span>Modèle</span><strong>{routerDiagnostics[r.id].boardName||r.model||"—"}</strong></div><div><span>RouterOS</span><strong>{routerDiagnostics[r.id].version||"—"}</strong></div><div><span>Architecture</span><strong>{routerDiagnostics[r.id].architecture||"—"}</strong></div><div><span>Uptime</span><strong>{routerDiagnostics[r.id].uptime||"—"}</strong></div><div><span>Charge CPU</span><strong>{routerDiagnostics[r.id].cpuLoad!==null&&routerDiagnostics[r.id].cpuLoad!==undefined?routerDiagnostics[r.id].cpuLoad+" %":"—"}</strong></div><div><span>Mémoire libre</span><strong>{routerDiagnostics[r.id].freeMemory?formatBytes(byteCount(routerDiagnostics[r.id].freeMemory)):"—"}</strong></div><div><span>Mémoire totale</span><strong>{routerDiagnostics[r.id].totalMemory?formatBytes(byteCount(routerDiagnostics[r.id].totalMemory)):"—"}</strong></div><div className="router-resource-bars"><span>Utilisation CPU</span><div><i className={Number(routerDiagnostics[r.id].cpuLoad??0)>=90?"critical":Number(routerDiagnostics[r.id].cpuLoad??0)>=75?"warning":""} style={{width:Math.max(0,Math.min(100,Number(routerDiagnostics[r.id].cpuLoad??0)))+"%"}}/></div><b>{routerDiagnostics[r.id].cpuLoad!==null&&routerDiagnostics[r.id].cpuLoad!==undefined?routerDiagnostics[r.id].cpuLoad+" %":"Mesure indisponible"}</b></div><div className="router-resource-bars"><span>Utilisation mémoire</span><div><i className={byteCount(routerDiagnostics[r.id].totalMemory)>0n&&Number((byteCount(routerDiagnostics[r.id].totalMemory)-byteCount(routerDiagnostics[r.id].freeMemory))*100n/byteCount(routerDiagnostics[r.id].totalMemory))>=90?"critical":""} style={{width:(byteCount(routerDiagnostics[r.id].totalMemory)>0n?Math.max(0,Math.min(100,Number((byteCount(routerDiagnostics[r.id].totalMemory)-byteCount(routerDiagnostics[r.id].freeMemory))*100n/byteCount(routerDiagnostics[r.id].totalMemory)))):0)+"%"}}/></div><b>{byteCount(routerDiagnostics[r.id].totalMemory)>0n?Number((byteCount(routerDiagnostics[r.id].totalMemory)-byteCount(routerDiagnostics[r.id].freeMemory))*100n/byteCount(routerDiagnostics[r.id].totalMemory))+" %":"Mesure indisponible"}</b></div><div><span>Numéro de série</span><strong>{routerDiagnostics[r.id].serialNumber||"—"}</strong></div></div>}{hotspotErrors[r.id] && <div className="hotspot-inline-error">{hotspotErrors[r.id]}</div>}{hotspotData[r.id] && <><div className="hotspot-metrics"><div><b>{hotspotData[r.id].activeSessions.length}</b><small>Sessions actives</small></div><div><b>{hotspotData[r.id].users.filter(user => !user.disabled).length}</b><small>Utilisateurs actifs</small></div><div><b>{hotspotData[r.id].profiles.length}</b><small>Profils</small></div><div><b>{formatBytes(hotspotData[r.id].activeSessions.reduce((sum, session) => sum + byteCount(session.bytesIn) + byteCount(session.bytesOut), 0n))}</b><small>Trafic des sessions actives</small></div></div><div className="hotspot-session-list"><div className="hotspot-session-list-head"><b>Sessions en cours · {hotspotData[r.id].activeSessions.length}</b><label><Search size={12}/><input aria-label="Rechercher une session Hotspot" placeholder="Utilisateur, IP ou MAC…" value={hotspotSessionSearch[r.id]??""} onChange={event=>setHotspotSessionSearch(previous=>({...previous,[r.id]:event.target.value}))}/></label></div>{hotspotData[r.id].activeSessions.filter(session=>[session.user,session.address,session.macAddress].some(value=>(value??"").toLowerCase().includes((hotspotSessionSearch[r.id]??"").trim().toLowerCase()))).slice(0,20).map((session,index)=><div className="hotspot-session-row" key={(session.user??"session")+"-"+(session.macAddress??index)}><span><b>{session.user ?? "Utilisateur inconnu"}</b><small>{session.address??"IP inconnue"} · {session.macAddress??"MAC inconnue"}</small></span><small>{session.uptime ?? "Durée indisponible"}</small><strong>{formatBytes(byteCount(session.bytesIn)+byteCount(session.bytesOut))}</strong></div>)}{!hotspotData[r.id].activeSessions.length && <small>Aucune session active.</small>}{hotspotData[r.id].activeSessions.length>0&&!hotspotData[r.id].activeSessions.some(session=>[session.user,session.address,session.macAddress].some(value=>(value??"").toLowerCase().includes((hotspotSessionSearch[r.id]??"").trim().toLowerCase())))&&<small>Aucune session ne correspond à la recherche.</small>}</div><div className="hotspot-history"><div className="hotspot-history-head"><b>Historique · 24 heures</b><span>{hotspotHistory[r.id]?.samples.length ?? 0} relevé(s)</span></div>{hotspotHistoryErrors[r.id] && <small className="hotspot-history-error">{hotspotHistoryErrors[r.id]}</small>}{hotspotHistory[r.id]?.samples.length ? <div className="hotspot-history-chart">{hotspotHistory[r.id].samples.slice(-24).map((sample,index,arr)=><div key={sample.sampledAt + index} title={new Date(sample.sampledAt).toLocaleString("fr-FR") + " · " + sample.activeSessions + " session(s)"}><i style={{height: Math.max(5, sample.activeSessions / Math.max(1,...arr.map(item=>item.activeSessions)) * 100) + "%"}}/><small>{new Date(sample.sampledAt).toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"})}</small></div>)}</div> : <small>Les relevés apparaîtront après plusieurs consultations espacées d'au moins quatre minutes.</small>}</div><div className="hotspot-usage-summary"><div className="hotspot-history-head"><b>Top consommation · 7 jours</b><span>{hotspotUsageSummary[r.id]?.users.length??0} utilisateur(s)</span></div>{(hotspotUsageSummary[r.id]?.users??[]).map((user,index)=><div className="hotspot-usage-row" key={user.username}><span><i>{index+1}</i><b>{user.username}</b></span><strong>{formatBytes(byteCount(user.totalBytes))}</strong><small>{user.samples} relevé(s) · dernier {new Date(user.lastSeenAt).toLocaleString("fr-FR")}</small></div>)}{!hotspotUsageSummary[r.id]?.users.length&&<small>La synthèse sera disponible après collecte de relevés individuels.</small>}</div><div className="hotspot-session-history"><div className="hotspot-history-head"><b>Historique individuel · 7 jours</b><span>{hotspotSessionHistory[r.id]?.samples.length??0} relevé(s)</span></div><label className="hotspot-session-history-search"><Search size={12}/><input placeholder="Filtrer par utilisateur…" value={hotspotSessionHistorySearch[r.id]??""} onChange={event=>setHotspotSessionHistorySearch(previous=>({...previous,[r.id]:event.target.value}))}/></label>{(hotspotSessionHistory[r.id]?.samples??[]).filter(sample=>(sample.username??"").toLowerCase().includes((hotspotSessionHistorySearch[r.id]??"").trim().toLowerCase())).slice(0,30).map((sample,index)=><div className="hotspot-session-history-row" key={sample.sampledAt+"-"+sample.username+"-"+index}><span><b>{sample.username??"Utilisateur inconnu"}</b><small>{sample.ipAddress??"IP inconnue"} · {sample.macAddress??"MAC inconnue"}</small></span><span>{new Date(sample.sampledAt).toLocaleString("fr-FR")}</span><strong>{formatBytes(byteCount(sample.bytesIn)+byteCount(sample.bytesOut))}</strong></div>)}{!hotspotSessionHistory[r.id]?.samples.length&&<small>Les relevés individuels apparaîtront lors des prochaines consultations Hotspot.</small>}</div></>}{canManage && <button className="secondary-button tunnel-request-button" onClick={() => void requestTunnel(r.id)} disabled={Boolean(tunnelActionId)}><Cable size={14}/>{tunnelActionId === r.id ? "Demande en cours…" : "Demander le tunnel VPN"}</button>}</div></div>) : <div className="empty-state">{routers.length ? "Aucun routeur ne correspond à ce filtre." : "Aucun routeur enregistré."}</div>}</div>
    </section>;
  }

  if (section === "Crédits & abonnements") {
    return <section className="management-page"><div className="page-heading"><div><div className="eyebrow">FACTURATION</div><h1>Crédits & abonnements</h1><p>Portefeuilles et périodes d'abonnement des routeurs.</p></div><button className="secondary-button" onClick={() => void load()}><RefreshCw size={15}/> Actualiser</button></div>{error && <div className="management-alert error">{error}</div>}<div className="data-panel"><div className="data-panel-head"><h2>Portefeuilles accessibles</h2><span>{wallets.length} portefeuille(s)</span></div>{wallets.map(w=><div className="data-row" key={w.id}><div className="data-avatar"><CircleDollarSign size={16}/></div><div><b>{walletLabel(w)}</b><small>Solde disponible</small></div><strong className="wallet-balance">{w.balance_credits.toLocaleString("fr-FR")} crédits</strong></div>)}</div><div className="management-hint">Le taux GNF/crédit et le tarif mensuel sont conservés dans chaque transaction. Le rechargement de portefeuille et les renouvellements automatiques seront ajoutés dans le prochain lot.</div></section>;
  }

  if (section === "Installation IA") {
    const selectedInstallRouter = routers.find(router => router.id === installRouterId);
    const validCidr = /^\d{1,3}(?:\.\d{1,3}){3}\/(?:[1-9]|[12]\d|3[0-2])$/.test(installLanCidr.trim());
    const validSsid = installSsid.trim().length >= 2 && installSsid.trim().length <= 32;
    const validClients = Number(installClientCount) >= 1 && Number(installClientCount) <= 5000;
    const validWan = Number(installWanCount) === 1 || Number(installWanCount) === 2;
    const ready = Boolean(selectedInstallRouter && validCidr && validSsid && validClients && validWan);
    return <section className="management-page">
      <div className="page-heading"><div><div className="eyebrow">SIB MIKROTIK AUTOMATION CENTER</div><h1>Assistant d'installation MikroTik</h1><p>Préparez une configuration adaptée à votre routeur et à votre réseau, avant toute application.</p></div></div>
      <div className="notice"><div className="notice-icon"><Bot size={18}/></div><div><b>Assistant de préparation guidée</b><p>Renseignez les paramètres de votre installation. SIB vérifie les informations de base et prépare un dossier technique. Aucun changement ne sera appliqué au routeur depuis cet écran.</p></div></div>
      <div className="ai-choice-grid">
        <button type="button" className={installMode === "simple" ? "ai-choice ai-choice-selected" : "ai-choice"} onClick={()=>{setInstallMode("simple");setInstallPrepared(false);}}><span className="ai-label">SIMPLE</span><h2>Installation Hotspot</h2><p>Hotspot, profils, portail captif standard et prise en charge des tickets physiques.</p><b>Prestation sur devis</b></button>
        <button type="button" className={installMode === "premium" ? "ai-choice premium ai-choice-selected" : "ai-choice premium"} onClick={()=>{setInstallMode("premium");setInstallPrepared(false);}}><span className="ai-label">PREMIUM</span><h2>Hotspot + vente en ligne</h2><p>Installation simple, portail personnalisé, boutique Wi-Fi et préparation des paiements en ligne.</p><b>Prestation + intégration paiement sur devis</b></button>
      </div>
      <form className="data-panel data-form" onSubmit={event=>{event.preventDefault();setInstallPrepared(true);}}>
        <div className="data-panel-head"><h2><RouterIcon size={16}/> Paramètres de l'installation</h2><span className="status-chip">Étude préalable</span></div>
        <div className="form-fields-grid">
          <div className="form-wide"><label>Routeur MikroTik *</label><select required value={installRouterId} onChange={event=>{setInstallRouterId(event.target.value);setInstallPrepared(false);}}><option value="">Sélectionner un routeur enregistré</option>{routers.map(router=><option key={router.id} value={router.id}>{router.display_name} · {router.model||"Modèle non renseigné"} · {router.tunnel_status==="connected"?"VPN connecté":"VPN non connecté"}</option>)}</select>{!routers.length&&<small>Enregistrez d'abord un routeur dans le module Routeurs.</small>}</div><button type="button" className="secondary-button" disabled={!installRouterId||installPreflightBusy} onClick={()=>void runInstallationPreflight(installRouterId)}><Activity size={14}/>{installPreflightBusy?"Analyse MikroTik…":"Analyser les interfaces du routeur"}</button>{installPreflightError&&<small className="hotspot-inline-error">{installPreflightError}</small>}{installPreflight&&<div className="router-detail-panel"><div><small>Identité MikroTik</small><b>{String(installPreflight.system?.identity??"—")}</b></div><div><small>Modèle / RouterOS</small><b>{String(installPreflight.system?.boardName??"—")} · {String(installPreflight.system?.version??"—")}</b></div><div><small>Interfaces détectées</small><b>{installPreflight.network.interfaces.length}</b></div><div><small>Adresses IP</small><b>{installPreflight.network.addresses.filter(item=>!item.disabled).length}</b></div><div><small>Routes actives</small><b>{installPreflight.network.routes.length}</b></div><div><small>Interfaces actives</small><b>{installPreflight.network.interfaces.filter(item=>item.running&&!item.disabled).map(item=>item.name).filter(Boolean).join(", ")||"Aucune détectée"}</b></div></div>}
          <div><label>Nombre maximal de clients simultanés *</label><input type="number" min="1" max="5000" required value={installClientCount} onChange={event=>{setInstallClientCount(event.target.value);setInstallPrepared(false);}}/></div>
          <div><label>Connexions Internet WAN *</label><select value={installWanCount} onChange={event=>{setInstallWanCount(event.target.value);setInstallPrepared(false);}}><option value="1">1 connexion (simple)</option><option value="2">2 connexions (Load Balancing / Failover à définir)</option></select></div>
          <div><label>Nom du réseau Wi-Fi (SSID) *</label><input required minLength={2} maxLength={32} value={installSsid} placeholder="Ex. SIB WiFi" onChange={event=>{setInstallSsid(event.target.value);setInstallPrepared(false);}}/></div>
          <div><label>Passerelle LAN / CIDR *</label><input required value={installLanCidr} placeholder="10.20.0.1/24" onChange={event=>{setInstallLanCidr(event.target.value);setInstallPrepared(false);}}/><small>Format IPv4, par exemple 10.20.0.1/24.</small></div>
          <div className="form-wide"><label>Serveurs DNS</label><input value={installDns} onChange={event=>{setInstallDns(event.target.value);setInstallPrepared(false);}} placeholder="1.1.1.1, 8.8.8.8"/></div>
        </div>
        <div className="management-hint">Sécurité : le mot de passe Wi-Fi et les identifiants d'administration ne sont pas demandés dans ce formulaire. Ne les partagez pas ici. Le plan WAN à deux liens devra être confirmé après diagnostic des interfaces.</div>
        <button className="form-submit" disabled={!ready}><Bot size={15}/> Préparer le dossier de configuration</button>
      </form>
      {installPrepared&&selectedInstallRouter&&ready&&<div className="data-panel"><div className="data-panel-head"><h2><ShieldCheck size={16}/> Dossier technique préparé</h2><span className="status-chip">À valider</span></div>
        <div className="router-detail-panel"><div><small>Formule</small><b>{installMode==="simple"?"Installation simple":"Installation Premium"}</b></div><div><small>Routeur</small><b>{selectedInstallRouter.display_name}</b></div><div><small>Modèle / RouterOS</small><b>{selectedInstallRouter.model||"À détecter"} · {selectedInstallRouter.routeros_version||"Version à détecter"}</b></div><div><small>VPN</small><b>{selectedInstallRouter.tunnel_status==="connected"?"Connecté":"Non connecté — connexion requise"}</b></div><div><small>Clients simultanés</small><b>{Number(installClientCount).toLocaleString("fr-FR")}</b></div><div><small>WAN</small><b>{installWanCount==="2"?"Deux liens — mode à définir":"Un lien Internet"}</b></div><div><small>SSID</small><b>{installSsid.trim()}</b></div><div><small>LAN</small><b>{installLanCidr.trim()}</b></div><div><small>DNS</small><b>{installDns.trim()||"À définir"}</b></div></div>
        <div className="management-hint">Étape suivante : diagnostic réel des interfaces, vérification des sous-réseaux existants, sauvegarde RouterOS, génération d'un script adapté et validation explicite avant application. Aucun script n'a été exécuté et aucun paiement n'a été déclenché.</div>
      </div>}
      {!ready&&<div className="management-hint">Pour préparer le dossier, sélectionnez un routeur, renseignez le SSID et vérifiez le format IPv4/CIDR ainsi que le nombre de clients.</div>}
    </section>;
  }

  if (section === "Tickets") {
    return <section className="management-page"><div className="page-heading"><div><div className="eyebrow">VENTES HOTSPOT</div><h1>Tickets Wi-Fi</h1><p>Gestion unifiée des tickets physiques et des tickets achetés en ligne.</p></div></div><div className="management-hint">Le module tickets sera activé après le socle routeurs et profils Hotspot. Les tickets physiques et numériques partageront un même moteur de validation.</div></section>;
  }

  if (section === "Paramètres") {
    async function saveProfile(event: FormEvent<HTMLFormElement>) {
      event.preventDefault();
      if (!db || profileSaving) return;
      setProfileSaving(true); setError(""); setSuccess("");
      const { error: updateError } = await db.auth.updateUser({ data: { full_name: fullName.trim() } });
      if (updateError) setError(updateError.message);
      else setSuccess("Profil mis à jour.");
      setProfileSaving(false);
    }
    return <section className="management-page">
      <div className="page-heading"><div><div className="eyebrow">CONFIGURATION DU COMPTE</div><h1>Paramètres</h1><p>Informations du profil et état de votre espace SIB WiFi Manager.</p></div><button className="secondary-button" onClick={() => void load()}><RefreshCw size={15}/> Actualiser</button></div>
      {error && <div className="management-alert error">{error}</div>}{success && <div className="management-alert success">{success}</div>}
      <div className="management-grid">
        <form className="data-panel data-form" onSubmit={saveProfile}>
          <div className="data-panel-head"><h2><Users size={16}/> Profil utilisateur</h2><span className="status-chip">Compte connecté</span></div>
          <label>Nom complet</label><input value={fullName} onChange={e=>setFullName(e.target.value)} placeholder="Nom et prénom"/>
          <label>Adresse e-mail</label><input value={userEmail} readOnly aria-readonly="true"/>
          <button className="form-submit" disabled={profileSaving || !fullName.trim()}>{profileSaving ? "Enregistrement…" : "Enregistrer le profil"}</button>
        </form>
        <div className="data-panel">
          <div className="data-panel-head"><h2><ShieldCheckIcon/> Accès & sécurité</h2></div>
          <div className="data-row"><div className="data-avatar"><ShieldCheckIcon/></div><div><b>Rôle dans l'organisation</b><small>{role || "Aucun rôle actif"}</small></div><span className="status-chip">{role ? "Actif" : "En attente"}</span></div>
          <div className="data-row"><div className="data-avatar"><Building2 size={16}/></div><div><b>Organisation</b><small>{organizationId || "Aucune organisation attribuée"}</small></div></div>
          <div className="data-row"><div className="data-avatar"><Wifi size={16}/></div><div><b>Session</b><small>Authentification Supabase · identifiant {userId.slice(0,8)}…</small></div></div>
        </div>
      </div>
      <div className="data-panel">
        <div className="data-panel-head"><h2><CircleDollarSign size={16}/> Paramètres de facturation</h2><span>Lecture seule</span></div>
        <div className="data-row"><div><b>Coût mensuel par routeur</b><small>Tarif défini au niveau de l'organisation</small></div><strong className="wallet-balance">{monthlyCredits.toLocaleString("fr-FR")} crédits</strong></div>
        <div className="data-row"><div><b>Équivalent en GNF</b><small>{gnfPerCredit === null ? "Taux de conversion non configuré" : "Taux de conversion actif"}</small></div><strong className="wallet-balance">{gnfPerCredit === null ? "—" : (monthlyCredits * gnfPerCredit).toLocaleString("fr-FR") + " GNF"}</strong></div>
      </div>
      <p className="management-hint">Les paramètres sensibles de l'organisation, les rôles et les tarifs sont administrés côté serveur. Cette page permet de modifier uniquement le nom affiché sur votre profil.</p>
    </section>;
  }

  return <section className="management-page"><h1>{section}</h1><p>Module en préparation.</p></section>;
}

function ShieldCheckIcon() {
  return <Wifi size={17}/>;
}
