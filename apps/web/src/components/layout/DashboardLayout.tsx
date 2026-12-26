import type { ReactNode } from "react";
import Sidebar from "./Sidebar";
import Topbar from "./Topbar";
import { useAuth } from "../../context/AuthContext";
import "./workspace.css";

type Props = { children: ReactNode; fullBleed?: boolean };

export default function DashboardLayout({ children, fullBleed = false }: Props) {
  const { role } = useAuth();
  return <div className="pi-shell">
    <Sidebar />
    <div className="pi-main">
      <Topbar />
      <div className={`pi-content role-${role ?? "unknown"}${fullBleed ? " pi-content-wide" : ""}`}>
        {children}
      </div>
    </div>
  </div>;
}
