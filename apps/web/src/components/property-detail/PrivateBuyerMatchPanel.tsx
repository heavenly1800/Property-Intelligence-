import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { preferenceReview } from "../../pages/dealInvestorShortlistModel";
import type { privateMatchDraft } from "../../pages/buyerResearchModel";

type Subject = NonNullable<ReturnType<typeof privateMatchDraft>>;
type Match = { buyer_id: string; buyer_name: string; source: "buyer_opt_in" | "authorized_user_entry"; updated_at: string; reasons: string[] };
const strategies: Record<string, string> = {
  fix_and_flip: "Fix and flip", buy_and_hold: "Buy and hold", brrrr: "BRRRR",
  wholesale_assignment: "Wholesale assignment", land_development: "Land development",
  new_construction: "New construction", owner_occupant: "Owner occupant", other: "Other",
};

export default function PrivateBuyerMatchPanel({ subject,onShortlist,savedIds,shortlistBusy }: { subject: Subject | null; onShortlist?:(id:string,strategy:string)=>void;savedIds?:Set<string>;shortlistBusy?:boolean }) {
  const [strategy, setStrategy] = useState("");
  const [busy, setBusy] = useState(false);
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [error, setError] = useState("");
  const valid = Boolean(subject?.property_type && Number(subject.buyer_price) > 0 &&
    Number(subject.buyer_price) <= 1_000_000_000 && Object.hasOwn(strategies, strategy));
  async function find() {
    if (!subject || !valid || busy) return;
    setBusy(true); setError(""); setMatches(null);
    try {
      const result = await api.post<{matches: Match[]}>("/buyers/match", {
        ...subject, strategy, buyer_price: Number(subject.buyer_price),
      });
      setMatches(result.matches);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not match the private buyer list.");
    } finally { setBusy(false); }
  }

  return <section className="facts-card" aria-label="Your private buyer list">
    <h3>Match buyers you already know</h3>
    <p>Compare this property with the preferences your buyers shared or you have permission to enter. These are private records, not public sale data.</p>
    {subject && subject.property_type && Number(subject.buyer_price) > 0 ? <>
      <p>{subject.city}, {subject.state} · {new Intl.NumberFormat("en-US", {style:"currency",currency:"USD",maximumFractionDigits:0}).format(Number(subject.buyer_price))} proposed buyer price (including your fee)</p>
      <label className="wholesale-field"><span>Buyer’s investment strategy</span>
        <select value={strategy} disabled={busy} onChange={event => { setStrategy(event.target.value); setMatches(null); setError(""); }}>
          <option value="">Choose strategy</option>{Object.entries(strategies).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <button className="wholesale-button" type="button" disabled={!valid || busy} onClick={() => void find()}>{busy ? "Checking your buyer list…" : "Match private buyers"}</button>
    </> : <p>A city, state, supported property type and calculated buyer price are needed to match your private buyer list.</p>}
    {error && <p role="alert" className="wholesale-warning">{error}</p>}
    {matches && <div aria-live="polite">
      <p><strong>{matches.length} matching buyer{matches.length === 1 ? "" : "s"}</strong> from your private list. Matching does not verify current interest or funds.</p>
      {matches.length === 0 && <p>No active private buyers match all criteria. Check whether the selected strategy and modeled buyer price are correct, then review the buyers in your private list. Do not infer that other investors are unavailable.</p>}
      {matches.map(match => <article className="facts-card" key={match.buyer_id}>
        <h4>{match.buyer_name}</h4>
        <p>4 of 4 preferences matched · {match.source === "buyer_opt_in" ? "Buyer opted in" : "Authorized user entry"}</p>
        <ul>{match.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
        <p>Preferences updated {new Date(match.updated_at).toLocaleDateString()}. {preferenceReview(match.updated_at).label}</p>
        {onShortlist&&<button type="button" className="wholesale-button" disabled={shortlistBusy||savedIds?.has(match.buyer_id)} onClick={()=>onShortlist(match.buyer_id,strategy)}>{savedIds?.has(match.buyer_id)?"Saved to shortlist":"Save to deal shortlist"}</button>}
      </article>)}
    </div>}
    <p><Link to="/buyers" state={subject ? { buyerMatchSubject: subject } : undefined}>Manage your private buyer list</Link></p>
  </section>;
}
