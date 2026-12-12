import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { getOrganizations, restoreSession, signIn as login, signOut as logout, type Membership } from "../services/authService";
import { getSelectedOrganization, getSession, setSelectedOrganization, type StoredSession } from "../services/authStorage";

type AuthValue = {
  session: StoredSession | null;
  loading: boolean;
  organizations: Membership[];
  organizationsLoading: boolean;
  organizationsError: string | null;
  organizationId: string | null;
  role: string | null;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  selectOrganization: (id: string) => void;
  refreshOrganizations: () => Promise<void>;
};

const Context = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSessionState] = useState(getSession);
  const [loading, setLoading] = useState(true);
  const [organizations, setOrganizations] = useState<Membership[]>([]);
  const [organizationsLoading, setOrganizationsLoading] = useState(true);
  const [organizationsError, setOrganizationsError] = useState<string | null>(null);
  const [organizationId, setOrganizationId] = useState(getSelectedOrganization);

  const refreshOrganizations = useCallback(async () => {
    const sessionToken = getSession()?.access_token;
    if (!sessionToken) return;
    const isCurrent = () => getSession()?.access_token === sessionToken;
    setOrganizationsLoading(true);
    setOrganizationsError(null);
    try {
      const rows = await getOrganizations();
      if (!Array.isArray(rows)) throw new Error("Invalid organization response.");
      if (!isCurrent()) return;
      const selected = rows.find((row) => row.organization_id === getSelectedOrganization()) ?? rows[0];
      setOrganizations(rows);
      setOrganizationId(selected?.organization_id ?? null);
      setSelectedOrganization(selected?.organization_id ?? null);
    } catch (error) {
      if (isCurrent()) {
        setOrganizationsError(error instanceof Error ? error.message : "Unable to load organizations.");
      }
      throw error;
    } finally {
      if (isCurrent()) setOrganizationsLoading(false);
    }
  }, []);

  useEffect(() => {
    void restoreSession().catch(() => null).then(async (restored) => {
      setSessionState(restored);
      if (restored) await refreshOrganizations().catch(() => undefined);
    }).finally(() => setLoading(false));
  }, [refreshOrganizations]);

  const signIn = async (email: string, password: string) => {
    const nextSession = await login(email, password);
    setOrganizationsLoading(true);
    setSessionState(nextSession);
    await refreshOrganizations();
  };

  const signOut = async () => {
    await logout();
    setSessionState(null);
    setOrganizations([]);
    setOrganizationsError(null);
    setOrganizationId(null);
  };

  const selectOrganization = (id: string) => {
    if (!organizations.some((row) => row.organization_id === id)) return;
    setSelectedOrganization(id);
    setOrganizationId(id);
    window.location.reload();
  };

  const role = organizations.find((row) => row.organization_id === organizationId)?.role ?? null;
  return (
    <Context.Provider value={{ session, loading, organizations, organizationsLoading, organizationsError,
      organizationId, role, signIn, signOut, selectOrganization, refreshOrganizations }}>
      {children}
    </Context.Provider>
  );
}

export const useAuth = () => {
  const value = useContext(Context);
  if (!value) throw new Error("AuthProvider is missing.");
  return value;
};
