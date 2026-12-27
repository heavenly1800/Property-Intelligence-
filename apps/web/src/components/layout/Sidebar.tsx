import { useAuth } from "../../context/AuthContext";
import { NavLink } from "react-router-dom";
import { canManageBuyers } from "../../pages/buyerDirectoryModel";
import { marketDiscoveryPath } from "../../pages/marketDiscoveryModel";
import { savedOpportunitiesPath } from "../../pages/savedOpportunitiesModel";

const navigation = [
  { heading: "Workspace", items: [
    { to: "/", label: "Overview", icon: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z" },
    { to: marketDiscoveryPath, label: "Market discovery", icon: "M3 16l6-6 4 4 8-8 M16 6h5v5" },
    { to: "/wholesale-scanner", label: "Market scanner", icon: "M4 19l5-6 4 3 7-10 M15 6h5v5" },
    { to: savedOpportunitiesPath, label: "Saved opportunities", icon: "M6 3h12v18l-6-4-6 4z" },
    { to: "/properties", label: "Acquisition pipeline", icon: "M3 11l9-8 9 8 M5 10v11h14V10 M10 21v-6h4v6" },
    { to: "/buyers", label: "Buyer directory", icon: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 M17 4a4 4 0 0 1 0 8 M22 21v-2a4 4 0 0 0-3-4" },
  ] },
  { heading: "Tools", items: [
    { to: "/intake", label: "Property intake", icon: "M4 5h16v14H4z M12 8v8 M8 12h8" },
    { to: "/share", label: "Share listing", icon: "M12 15V3 M7 8l5-5 5 5 M5 12v8h14v-8" },
    { to: "/notifications", label: "Notifications", icon: "M5 17h14l-2-3V9a5 5 0 0 0-10 0v5z M10 21h4" },
    { to: "/settings", label: "Settings", icon: "M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8 M12 2v3 M12 19v3 M2 12h3 M19 12h3 M5 5l2 2 M17 17l2 2 M19 5l-2 2 M7 17l-2 2" },
  ] },
];

export default function Sidebar() {
  const { role } = useAuth();
  return <aside className="pi-sidebar">
    <NavLink className="pi-brand" to="/">
      <span className="pi-brand-icon" aria-hidden="true">
        <svg viewBox="0 0 32 32" fill="none"><path d="M6 25V15l10-9 10 9v10H6Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/><path d="M10 23l5-5 3 2 5-7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>
      </span>
      <span>Property<br/><strong>Intelligence</strong><small>Acquisition workspace</small></span>
    </NavLink>
    <nav aria-label="Workspace navigation">
      {navigation.map(group => <div className="pi-nav-group" key={group.heading}>
        <p>{group.heading}</p>
        {group.items.filter(item => item.to !== "/buyers" || canManageBuyers(role)).map(item => <NavLink key={item.to} to={item.to} end={item.to === "/"} className={({isActive})=> "pi-nav-link" + (isActive ? " active" : "")}>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={item.icon}/></svg>
          <span>{item.label}</span>
        </NavLink>)}
      </div>)}
    </nav>
    <p className="pi-sidebar-footer"><span/> Private organization workspace</p>
  </aside>;
}
