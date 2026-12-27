import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { safeListingLink, type Deal, type ScanResult } from "./wholesaleAnalysisModel";

export type ExaBudget = { enabled: boolean; cap: number; remaining: number | null };
type SourceResult = { sources: { title: string; url: string }[]; verified: false; cap: number; remaining: number };

export function useExaBudget(isOwner: boolean, active: boolean) {
  const [budget, setBudget] = useState<ExaBudget | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setBudget(null);
    setError("");
    if (!isOwner || !active) return;
    let current = true;
    void api.get<ExaBudget>("/wholesale-scanner/source-research/status").then(value => {
      if (current) setBudget(value);
    }, () => {
      if (current) setError("Independent source status unavailable. No search was made.");
    });
    return () => { current = false; };
  }, [isOwner, active]);
  return { budget, setBudget, error };
}

export function ExaSourceResearch({ row, market, budget, onBudget }: {
  row: Deal; market: ScanResult; budget: ExaBudget; onBudget: (value: ExaBudget) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [searched, setSearched] = useState(false);
  const [sources, setSources] = useState<SourceResult["sources"]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    setSearched(false); setSources([]); setError("");
  }, [row.property_id, market.screened_at]);
  async function search() {
    if (busy || !budget.enabled || budget.remaining == null || budget.remaining <= 0 || !row.property_id) return;
    if (!window.confirm("Use one independent Exa research request for " + row.address +
      "? The source results may be outdated and will not change this listing's verification status. No RentCast credits will be used.")) return;
    setBusy(true); setError(""); setSources([]); setSearched(false);
    try {
      const response = await api.post<SourceResult>("/wholesale-scanner/source-research", {
        city: market.city, state: market.state, scanner_id: row.property_id,
        property_type: market.property_type ?? market.underwriting_inputs?.property_type ?? "Single Family",
        authorize: true,
      });
      if (response.verified !== false || !Array.isArray(response.sources)) throw Error("Invalid independent-source response.");
      setSources(response.sources.filter(item => item && safeListingLink(item.url)));
      setSearched(true);
      onBudget({enabled:true,cap:response.cap,remaining:response.remaining});
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Independent-source search failed.");
      try { onBudget(await api.get<ExaBudget>("/wholesale-scanner/source-research/status")); }
      catch { onBudget({enabled:false,cap:budget.cap,remaining:null}); }
    } finally { setBusy(false); }
  }
  if (!budget.enabled || !row.property_id) return null;
  return <div className="scanner-source-research">
    <button className="wholesale-button" type="button" disabled={busy || searched || (budget.remaining ?? 0) <= 0} onClick={() => void search()}>
      {busy ? "Finding source links…" : searched ? "Source links found" : "Find independent sources"}
    </button>
    {error && <p className="scanner-error" role="alert">{error}</p>}
    {searched && <div role="status">
      <p className="scanner-muted">Exa research links only. These may be stale, incomplete or refer to a different property. Open a permitted original source and confirm the exact address, full asking price, active status and sale method. No result establishes eligibility by itself.</p>
      {sources.length ? <ul>{sources.map(item => <li key={item.url}><a href={item.url} target="_blank" rel="noreferrer">{item.title}</a> <small>({new URL(item.url).hostname})</small></li>)}</ul>
        : <p>No source links located. The listing remains unverified.</p>}
    </div>}
  </div>;
}
