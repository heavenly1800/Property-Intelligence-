import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { safeListingLink, usd, type Deal, type ScanResult } from "./wholesaleAnalysisModel";

import { planExaPriorityResearch, type SaleReviewCandidate } from "./wholesaleMarketModel";

export type ExaBudget = { enabled: boolean; cap: number; remaining: number | null };
type SourceResult = { sources: { title: string; url: string; repair_highlight?: {quote: string; published_date: string | null; status: "cached_unverified"} }[]; verified: false; cap: number; remaining: number };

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

type RowResearch = { state: "searching" | "complete" | "failed"; sources?: SourceResult["sources"]; error?: string };

/** Research links stay in component state, not the saved listing or CRM.
 * A batch is explicit, sequential, bounded and stops at the first failure. */
export function ExaPriorityResearch({ candidates, offset, market, exaBudget, onBudget }: {
  candidates: SaleReviewCandidate[]; offset: number; market: ScanResult;
  exaBudget: ExaBudget | null; onBudget: (value: ExaBudget) => void;
}) {
  const active = useRef(true);
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [outcomes, setOutcomes] = useState<Record<string, RowResearch>>({});
  const [status, setStatus] = useState("");
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const attempted = new Set(Object.keys(outcomes));
  const eligible = planExaPriorityResearch(candidates, exaBudget?.enabled ? exaBudget.remaining : null, attempted);
  async function run(rows: Deal[]) {
    if (!exaBudget?.enabled || running.current || !rows.length ||
        rows.length > Math.min(exaBudget.remaining ?? 0, 12)) return;
    const confirmed = window.confirm(
      `Use up to ${rows.length} independent Exa source ${rows.length === 1 ? "search" : "searches"} for ${rows.length === 1 ? rows[0].address : "these priority listings"}? No RentCast credits. Results are links and possibly short cached repair-related listing claims. Listing eligibility and repair estimates will not change.`);
    if (!confirmed) return;
    running.current = true;
    setBusy(true); setStatus(`Checking 0 of ${rows.length} priority listings…`);
    let completed = 0;
    try {
      for (const row of rows) {
        if (!active.current || !row.property_id) break;
        const id = row.property_id;
        setOutcomes(current => ({...current, [id]: {state:"searching"}}));
        try {
          const response = await api.post<SourceResult>("/wholesale-scanner/source-research", {
            city: market.city, state: market.state, scanner_id: id,
            property_type: market.property_type ?? market.underwriting_inputs?.property_type ?? "Single Family",
            authorize: true,
          });
          if (!active.current) break;
          if (response.verified !== false || !Array.isArray(response.sources) ||
              !Number.isInteger(response.remaining) || response.remaining < 0 || response.remaining > response.cap)
            throw Error("Invalid independent-source response.");
          setOutcomes(current => ({...current, [id]: {state:"complete",sources:response.sources.filter(item => item && safeListingLink(item.url))}}));
          onBudget({enabled:true,cap:response.cap,remaining:response.remaining});
          completed++;
          setStatus(`Source checks completed: ${completed} of ${rows.length}. Sale terms still require independent review.`);
          if (response.remaining === 0) break;
        } catch (failure) {
          if (!active.current) break;
          setOutcomes(current => ({...current,[id]:{state:"failed",error:failure instanceof Error?failure.message:"Independent-source search failed."}}));
          setStatus(`Stopped after ${completed} successful ${completed === 1 ? "check" : "checks"}; no automatic retries.`);
          try { const currentBudget=await api.get<ExaBudget>("/wholesale-scanner/source-research/status"); if (active.current) onBudget(currentBudget); }
          catch { if (active.current) onBudget({enabled:false,cap:exaBudget.cap,remaining:null}); }
          break;
        }
      }
    } finally {
      running.current = false;
      if (active.current) setBusy(false);
    }
  }
  return <>
    {exaBudget?.enabled && <div className="scanner-card-actions">
      <button type="button" className="scanner-primary" disabled={busy || !eligible.length} onClick={() => void run(eligible)}>
        {busy ? "Checking sources…" : eligible.length ? `Find sources for ${eligible.length} priority ${eligible.length === 1 ? "listing" : "listings"}` : "No unchecked priority listings on this page"}
      </button>
      <small>One Exa request per listing, maximum 12 on this page; no RentCast requests.</small>
    </div>}
    {status && <p role="status">{status}</p>}
    <ol start={offset + 1}>{candidates.map(({row, screening}) => {
      const id = row.property_id;
      const result = id ? outcomes[id] : undefined;
      const link = safeListingLink(row.acquisition_evidence?.auction_screen?.source) ?? safeListingLink(row.listing_source_url) ?? safeListingLink(row.listing_search_url);
      const permitted = eligible.some(candidate => candidate.property_id === id);
      return <li key={id ?? row.address}>
        <strong>{row.address}</strong><br/>
        <small>Sale method unverified · Saved advertised price {usd(row.asking_price)} (not verified asking price).</small><br/>
        <small>Cautious estimated profit {usd(screening.conservative)} · {screening.percent}% of target only if ordinary sale terms and assumptions are confirmed.</small>
        {link && <> · <a href={link} target="_blank" rel="noreferrer">Check listing terms</a></>}
        {exaBudget?.enabled && id && <div className="scanner-source-research">
          <button className="wholesale-button" type="button" disabled={busy || !permitted || !!result} onClick={() => void run([row])}>
            {result?.state === "searching" ? "Finding sources…" : result?.state === "complete" ? "Source search complete" : result?.state === "failed" ? "Check failed" : "Find independent sources"}
          </button>
        </div>}
        {result?.error && <p role="alert" className="scanner-error">{result.error}</p>}
        {result?.state === "complete" && <div role="status">
          <p className="scanner-muted">These are links and optional cached listing excerpts to check, not confirmed facts. Check the exact address, full asking price, active status, sale terms and condition independently. Cached claims can be old; repair estimates will not change automatically.</p>
          {result.sources?.length ? <ul>{result.sources.map(item => <li key={item.url}><a href={item.url} target="_blank" rel="noreferrer">{item.title}</a> <small>({new URL(item.url).hostname})</small>{item.repair_highlight?.status === "cached_unverified" && typeof item.repair_highlight.quote === "string" && <div>
            <small>Cached listing claim · unverified, may be stale{item.repair_highlight.published_date ? ` · Source publication date: ${item.repair_highlight.published_date}` : " · Date unavailable"}</small>
            <blockquote>{item.repair_highlight.quote}</blockquote>
            <small>Review the original listing and inspect the property. This excerpt is not a repair estimate or condition verification.</small>
          </div>}</li>)}</ul> : <p>No source links found. Sale method remains unverified.</p>}
        </div>}
      </li>;
    })}</ol>
  </>;
}
