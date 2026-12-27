import { useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { canManageBuyers } from "../../pages/buyerDirectoryModel";
import { businessResearchLinks, buyerResearchDraft, privateMatchDraft, publicDirectoryLinks } from "../../pages/buyerResearchModel";
import "./BuyerResearchPanel.css";
import InvestorRecordsPanel, { type InvestorRecordMarket } from "./InvestorRecordsPanel";

export default function BuyerResearchPanel(market: InvestorRecordMarket) {
  const {role}=useAuth();
  const [company,setCompany]=useState(""),[source,setSource]=useState("");
  const [recordOpen,setRecordOpen]=useState(false);
  const links=businessResearchLinks(market);
  const subject=privateMatchDraft(market);
  const draft=buyerResearchDraft(company,source);
  return <section className="command-card buyer-research-panel" aria-labelledby="buyer-research-title">
    <p className="scanner-kicker">Buyer placement</p>
    <h2 id="buyer-research-title">Find potential business buyers</h2>
    {canManageBuyers(role)&&<div className="buyer-research-actions">
      <Link className="wholesale-button" to="/buyers" state={subject?{buyerMatchSubject:subject}:undefined}>Match our private buyers</Link>
    </div>}
    <InvestorRecordsPanel {...market} canReviewDeeds={canManageBuyers(role)} onChooseBusiness={canManageBuyers(role)?name=>{setCompany(name);setSource("");setRecordOpen(true);}:undefined}/>
    <details><summary>Additional business research and verification links</summary>
    <p>Research investment companies, acquisition programs and local investor associations for this market and property type. These external links are supplemental, not a list of confirmed buyers.</p>
    {links.length?<div className="buyer-research-actions">{links.map(link=><a key={link.label} href={link.url} target="_blank" rel="noopener noreferrer" className="wholesale-button">{link.label} ↗</a>)}</div>:<p>City and state must be available to generate market-specific research links.</p>}
    <div className="buyer-research-actions">{publicDirectoryLinks.map(link=><a key={link.label} href={link.url} target="_blank" rel="noopener noreferrer" className="wholesale-button">{link.label} ↗</a>)}</div>
    <p className="scanner-muted">The association finder locates local investor groups; the registration lookup helps verify company identity, not investment interest.</p>
    <p className="scanner-muted">Searches open in your browser only when clicked. No website search provider is connected. No buyer interest, funds or availability is verified, and no contact is sent.</p></details>
    {canManageBuyers(role)&&<details open={recordOpen} onToggle={event=>setRecordOpen(event.currentTarget.open)}><summary>Record a public business source</summary>
      <p>After checking the company's own published information, enter its business name and public source page. Only add actual, authorized criteria to the directory. Public presence alone does not establish a match.</p>
      <div className="buyer-research-fields">
        <label className="wholesale-field">Business name<input maxLength={150} value={company} onChange={e=>setCompany(e.target.value)} placeholder="Company name"/></label>
        <label className="wholesale-field">Public company source (HTTPS)<input type="url" maxLength={500} value={source} onChange={e=>setSource(e.target.value)} placeholder="https://company.com/acquisitions"/></label>
      </div>
      {draft?<Link className="wholesale-button" to="/buyers" state={{buyerResearchDraft:draft,buyerMatchSubject:subject}}>Review criteria and save to directory</Link>:<p>Enter a valid business name and public HTTPS source to continue.</p>}
      <p className="scanner-muted">No contacts or preferences are saved until you confirm them in the private directory.</p>
    </details>}
  </section>;
}
