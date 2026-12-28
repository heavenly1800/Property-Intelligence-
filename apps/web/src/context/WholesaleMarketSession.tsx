import { createContext, useContext, useEffect, useState } from "react";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { useAuth } from "./AuthContext";
import { scanAssumptions, scannerDefaults } from "../pages/wholesaleAnalysisModel";
import type { Budget, SaveOutcome, ScannerAssumptions, ScanResult, WorkspaceNotes } from "../pages/wholesaleAnalysisModel";
import { defaultFilters } from "../pages/wholesaleMarketModel";
import type { MarketFilters } from "../pages/wholesaleMarketModel";
import { defaultExclusions } from "../pages/wholesaleAcquisitionModel";
import type { AcquisitionView, Exclusion } from "../pages/wholesaleAcquisitionModel";

import { browserHistoryStorage, historyKey, readHistory, writeHistory } from "../pages/wholesaleSearchHistory";
import type { RecentSearch } from "../pages/wholesaleSearchHistory";

type MarketSession = {
  recentSearches: RecentSearch[];
  city: string;
  state: string;
  inputs: ScannerAssumptions;
  lastAssumptions: ScannerAssumptions;
  lastMinimumPrice: number;
  result: ScanResult | null;
  budget: Budget | null;
  filters: MarketFilters;
  acquisitionView: AcquisitionView;
  exclusions: Exclusion[];
  minimumPrice: number;
  page: number;
  workspaces: Record<string, WorkspaceNotes>;
  saved: Record<string, SaveOutcome>;
  resultsScroll: number | null;
  technicalView: boolean;
};

const initial: MarketSession = {
  city: "", state: "", inputs: { ...scannerDefaults, max_price: 0 }, recentSearches: [], lastAssumptions: scanAssumptions(scannerDefaults),
  lastMinimumPrice: 0, result: null, budget: null, filters: { ...defaultFilters, sort: "motivation" }, page: 0, workspaces: {}, saved: {}, resultsScroll: null,
  technicalView: false, acquisitionView: "all", exclusions: defaultExclusions, minimumPrice: 0,
};

const Context = createContext<[MarketSession, Dispatch<SetStateAction<MarketSession>>] | null>(null);

function SessionScope({ children, storageKey }: { children: ReactNode; storageKey: string | null }) {
  const sessionState = useState(() => ({ ...initial, recentSearches: readHistory(browserHistoryStorage(), storageKey) }));
  const history = sessionState[0].recentSearches;
  useEffect(() => { writeHistory(browserHistoryStorage(), storageKey, history); }, [storageKey, history]);
  return <Context.Provider value={sessionState}>{children}</Context.Provider>;
}

export function WholesaleMarketSession({ children }: { children: ReactNode }) {
  const { session, organizationId } = useAuth();
  return <SessionScope key={JSON.stringify([session?.user.id, organizationId])} storageKey={historyKey(session?.user.id, organizationId)}>{children}</SessionScope>;
}

export function useWholesaleMarket() {
  const context = useContext(Context);
  if (!context) throw new Error("Wholesale market session is unavailable.");
  return context;
}


/** View preference belongs to the active signed-in organization, not its data. */
export function WholesaleViewToggle() {
  const [market, setMarket] = useWholesaleMarket();
  const choose = (technicalView: boolean) => setMarket(current => ({ ...current, technicalView }));
  return <div className="scanner-card-actions" role="group" aria-label="Workspace display mode">
    <span>View</span>
    <button type="button" aria-pressed={!market.technicalView} onClick={() => choose(false)}
      className={!market.technicalView ? "scanner-primary" : "wholesale-button"}>Simple</button>
    <button type="button" aria-pressed={market.technicalView} onClick={() => choose(true)}
      className={market.technicalView ? "scanner-primary" : "wholesale-button"}>Technical</button>
  </div>;
}
