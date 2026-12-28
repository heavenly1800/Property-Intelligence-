import { useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { canManageBuyers } from "../../pages/buyerDirectoryModel";
import { businessResearchLinks, buyerResearchDraft, privateMatchDraft, publicDirectoryLinks } from "../../pages/buyerResearchModel";
import "./BuyerResearchPanel.css";
import DealInvestorShortlist,{useInvestorShortlist} from "./DealInvestorShortlist";
import PrivateBuyerMatchPanel from "./PrivateBuyerMatchPanel";
import InvestorRecordsPanel, { type InvestorRecordMarket } from "./InvestorRecordsPanel";

export default function BuyerResearchPanel(market: InvestorRecordMarket & { technicalView: boolean; propertyId?:string; onShortlistCount?:(n:number)=>void }) {
  const {role}=useAuth();
  const manage=canManageBuyers(role);
  const shortlist=useInvestorShortlist(market.propertyId,manage,market.onShortlistCount);
  const savedIds=new Set((shortlist.rows??[]).flatMap(row=>row.buyer_id?[row.buyer_id]:[]));
  const savedBusinesses=new Set((shortlist.rows??[]).flatMap(row=>row.business_name?[row.business_name]:[]));
  const [company,setCompany]=useState(""),[source,setSource]=useState("");
  const [recordOpen,setRecordOpen]=useState(false);
  const links=businessResearchLinks(market);
  const subject=privateMatchDraft(market);
  const draft=buyerResearchDraft(company,source);
  return <details id="deal-buyer-checks" className="command-card buyer-research-panel" aria-labelledby="buyer-research-title">
    <summary id="buyer-research-title">Find buyers and investors</summary>
    <p>{canManageBuyers(role) ? "Check your private buyer list and discover other potential investors from recorded sales, all in one place." : "Discover potential investors from recorded sales."} No searches run until you ask and no contact is sent.</p>
    {manage&&<DealInvestorShortlist propertyId={market.propertyId} currentPrice={market.buyerPrice} state={shortlist}/>}
    {manage&&<PrivateBuyerMatchPanel key={JSON.stringify(subject)} subject={subject} savedIds={savedIds} shortlistBusy={shortlist.busy} onShortlist={shortlist.available&&market.buyerPrice? (buyer_id,strategy)=>void shortlist.add({source_kind:"private_directory",buyer_id,strategy,buyer_price:market.buyerPrice!}):undefined}/>}
    <InvestorRecordsPanel {...market} savedBusinesses={savedBusinesses} shortlistBusy={shortlist.busy} onShortlist={shortlist.available&&market.buyerPrice?business_name=>void shortlist.add({source_kind:"cached_sale_records",business_name,buyer_price:market.buyerPrice!}):undefined} canReviewDeeds={canManageBuyers(role)} onChooseBusiness={canManageBuyers(role)?name=>{setCompany(name);setSource("");setRecordOpen(true);}:undefined}/>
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
  </details>;
}
