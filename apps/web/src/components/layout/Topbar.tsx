import NotificationCenter from "./NotificationCenter";
import { useAuth } from "../../context/AuthContext";
export default function Topbar() {
  const { organizations, organizationId, role, selectOrganization, signOut } = useAuth();
  return <header className="pi-topbar">
    <span className="pi-topbar-title">Acquisition command center</span>
    <div className="pi-topbar-controls">
      <select className="viewer-safe" aria-label="Organization" value={organizationId ?? ""} onChange={e=>selectOrganization(e.target.value)}>
        {organizations.map(x=><option key={x.organization_id} value={x.organization_id}>{x.organizations.name}</option>)}
      </select>
      <span className="pi-role">{role}</span>
      <NotificationCenter />
      <button className="viewer-safe pi-sign-out" onClick={()=>void signOut()}>Sign out</button>
    </div>
  </header>;
}
