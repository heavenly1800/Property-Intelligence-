import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { api } from "../lib/api";
import { getProperty } from "../services/propertyService";
import { canManageBuyers, parseMarkets } from "./buyerDirectoryModel";
import { buyerResearchDraft, privateMatchDraft } from "./buyerResearchModel";
import "./WholesaleScanner.css";
import "./BuyerDirectory.css";
const types:Record<string,string> = {single_family:"Single-family home", condo:"Condo", townhouse:"Townhouse", multifamily:"Multifamily", manufactured:"Manufactured/mobile home", land:"Land", commercial:"Commercial", mixed_use:"Mixed use", other:"Other"};
const strategies:Record<string,string> = {fix_and_flip:"Fix and flip",buy_and_hold:"Buy and hold",brrrr:"BRRRR",wholesale_assignment:"Wholesale assignment",land_development:"Land development",new_construction:"New construction",owner_occupant:"Owner occupant",other:"Other"};
type Market={city:string|null;state:string};
type Source="buyer_opt_in"|"authorized_user_entry";
type Preference={buyer_id:string;buyer_name:string;contact_details:string|null;source:Source;preference_note:string|null;min_price:number|null;max_price:number;markets:Market[];property_types:string[];strategies:string[];active:boolean;updated_at:string};
type Match={buyer_id:string;buyer_name:string;source:Source;updated_at:string;reasons:string[]};
type Editor={name:string;contact:string;source:Source;note:string;min:string;max:string;markets:string;types:string[];strategies:string[];active:boolean;confirmed:boolean};
const blank:Editor={name:"",contact:"",source:"authorized_user_entry",note:"",min:"",max:"",markets:"",types:[],strategies:[],active:true,confirmed:false};
const sourceLabel=(source:Source)=>source==="buyer_opt_in"?"Buyer opted in":"Authorized user entry";
const money=(price:number)=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0}).format(price);
const errorText=(err:unknown)=>err instanceof Error?err.message:"Buyer directory request failed.";
const options=(values:Record<string,string>)=>Object.entries(values).map(([value,label])=><option key={value} value={value}>{label}</option>);
function choices(values:Record<string,string>, selected:string[], change:(value:string[])=>void) {
  return Object.entries(values).map(([key,label])=><label className="buyer-directory-checkbox" key={key}><input type="checkbox" checked={selected.includes(key)} onChange={e=>change(e.target.checked?[...selected,key]:selected.filter(v=>v!==key))}/>{label}</label>);
}
function Directory(){
 const [params]=useSearchParams(); const propertyId=params.get("property");
 const location=useLocation();
 const entry = location.state?.buyerResearchDraft;
 const matchDraft = location.state?.buyerMatchSubject;
 const verifiedDraft = entry && typeof entry.name==="string" && typeof entry.source==="string" ? buyerResearchDraft(entry.name, entry.source) : null;
 const [rows,setRows]=useState<Preference[]|null>(null), [error,setError]=useState(""), [notice,setNotice]=useState("");
 const [editor,setEditor]=useState<Editor>(()=>verifiedDraft?{...blank,name:verifiedDraft.name,note:"Public business source: "+verifiedDraft.source}:blank),[editing,setEditing]=useState<string|null>(null),[showEditor,setShowEditor]=useState(Boolean(verifiedDraft)),[busy,setBusy]=useState(false);
 const [subject,setSubject]=useState(()=>privateMatchDraft({city:matchDraft?.city,state:matchDraft?.state,propertyType:matchDraft?.property_type,buyerPrice:Number(matchDraft?.buyer_price)})??{city:"",state:"",property_type:"",buyer_price:"",strategy:""}),[subjectName,setSubjectName]=useState(""),[matchResult,setMatchResult]=useState<Match[]|null>(null),[matchError,setMatchError]=useState(""),[matching,setMatching]=useState(false);
 const modify=(patch:Partial<Editor>)=>setEditor(value=>({...value,...patch}));
 const modifySubject=(patch:Partial<typeof subject>)=>{setSubject(value=>({...value,...patch}));setMatchResult(null);};
 const refresh=async()=>{try{setRows(await api.get<Preference[]>("/buyers/preferences"));setError("");}catch(failure){setRows(null);setError(errorText(failure));}};
 useEffect(()=>{void refresh();},[]);
 useEffect(()=>{if(!propertyId)return;let active=true;
  void getProperty(propertyId).then(property=>{if(!active)return;
    const known:Record<string,string>={"single family":"single_family","single family residential":"single_family","single family home":"single_family","single_family":"single_family",condo:"condo",condominium:"condo",townhouse:"townhouse","multi family":"multifamily","multi-family":"multifamily",multifamily:"multifamily",manufactured:"manufactured","manufactured home":"manufactured","mobile home":"manufactured",land:"land","vacant land":"land",commercial:"commercial","mixed use":"mixed_use"};
    setSubject({city:property.city??"",state:property.state??"",property_type:known[property.property_type?.trim().toLowerCase()??""]??"",buyer_price:"",strategy:""});setSubjectName(property.address);setMatchResult(null);
  },()=>{if(active)setMatchError("Selected property could not be loaded. Enter criteria manually.");});return()=>{active=false;};},[propertyId]);
 function startNew(){setEditor(blank);setEditing(null);setShowEditor(true);setNotice("");}
 function startEdit(row:Preference){setEditor({name:row.buyer_name,contact:row.contact_details??"",source:row.source,note:row.preference_note??"",min:row.min_price?.toString()??"",max:row.max_price.toString(),markets:row.markets.map(m=>m.city?m.city+", "+m.state:m.state).join("; "),types:row.property_types,strategies:row.strategies,active:row.active,confirmed:false});setEditing(row.buyer_id);setShowEditor(true);setNotice("");}
 async function save(e:FormEvent){e.preventDefault();setBusy(true);setError("");setNotice("");try{
   const markets=parseMarkets(editor.markets);if(!markets.length||!editor.types.length||!editor.strategies.length||!editor.confirmed)throw new Error("Enter a market, property type and strategy, and confirm permission.");
   if(editor.min&&Number(editor.min)>Number(editor.max))throw new Error("Minimum price must not exceed maximum price.");
   const payload={buyer_name:editor.name,contact_details:editor.contact||null,source:editor.source,preference_note:editor.note||null,min_price:editor.min===""?null:Number(editor.min),max_price:Number(editor.max),markets,property_types:editor.types,strategies:editor.strategies,active:editor.active,permission_confirmed:editor.confirmed};
   if(editing)await api.put("/buyers/preferences/"+editing,payload);else await api.post("/buyers/preferences",payload);
   setNotice("Buyer preferences saved.");setShowEditor(false);setMatchResult(null);await refresh();
 }catch(failure){setError(errorText(failure));}finally{setBusy(false);}}
 async function remove(row:Preference){if(!window.confirm("Remove "+row.buyer_name+" from your private directory?"))return;setBusy(true);setError("");try{await api.delete("/buyers/preferences/"+row.buyer_id);setNotice("Buyer removed.");setMatchResult(null);await refresh();}catch(failure){setError(errorText(failure));}finally{setBusy(false);}}
 async function find(e:FormEvent){e.preventDefault();setMatching(true);setMatchError("");setMatchResult(null);try{const result=await api.post<{matches:Match[]}>("/buyers/match",{...subject,buyer_price:Number(subject.buyer_price)});setMatchResult(result.matches);}catch(failure){setMatchError(errorText(failure));}finally{setMatching(false);}}
 return <main className="acquisition-workspace wholesale-workspace professional-scanner buyer-directory">
 <Link to="/" className="scanner-back">Dashboard</Link><header className="workspace-header"><div><p className="scanner-kicker">Your private buyer list</p><h1>Find buyers and investors</h1><p>Match known buyers using preferences they shared or you are authorized to enter. No external lookups or automated contact.</p></div></header>
 {error&&<p role="alert">{error} {!rows&&<button onClick={()=>void refresh()}>Retry</button>}</p>}{notice&&<p role="status">{notice}</p>}
 <section className="command-card scanner-card"><h2>Find buyers for a property</h2>{subjectName&&<p><strong>Selected property:</strong> {subjectName}. Confirm criteria before matching.</p>}
 <form className="buyer-directory-form" onSubmit={find}>
 <label className="wholesale-field">City<input required disabled={matching} value={subject.city} onChange={e=>modifySubject({city:e.target.value})}/></label>
 <label className="wholesale-field">State (two letters)<input required disabled={matching} pattern="[A-Za-z]{2}" maxLength={2} value={subject.state} onChange={e=>modifySubject({state:e.target.value.toUpperCase()})}/></label>
 <label className="wholesale-field">Property type<select required disabled={matching} value={subject.property_type} onChange={e=>modifySubject({property_type:e.target.value})}><option value="">Choose type</option>{options(types)}</select></label>
 <label className="wholesale-field">Proposed buyer purchase price ($)<input required disabled={matching} min={1} max={1000000000} step="0.01" type="number" value={subject.buyer_price} onChange={e=>modifySubject({buyer_price:e.target.value})}/></label>
 <label className="wholesale-field">Buyer strategy<select required disabled={matching} value={subject.strategy} onChange={e=>modifySubject({strategy:e.target.value})}><option value="">Choose strategy</option>{options(strategies)}</select></label>
 <div className="buyer-directory-wide"><button disabled={!rows||matching} className="scanner-primary">{matching?"Checking…":"Find matching buyers"}</button></div></form><p className="scanner-muted">Enter what the end buyer would pay, including assignment fee. Matching does not verify intent, funds or availability.</p>
 {matchError&&<p role="alert">{matchError}</p>}
 {matchResult&&(matchResult.length?<div className="scanner-cards">{matchResult.map(m=><article key={m.buyer_id} className="command-card scanner-card"><h3>{m.buyer_name}</h3><p className="scanner-classification">4 of 4 preferences matched</p><p>{sourceLabel(m.source)}</p><ul>{m.reasons.map(r=><li key={r}>{r}</li>)}</ul><p>Preferences last updated {new Date(m.updated_at).toLocaleDateString()}. Verify directly.</p></article>)}</div>:<p>No active buyers match all entered criteria. This does not mean there are no buyers in the market.</p>)}</section>
 <section className="command-card scanner-card"><div className="buyer-directory-heading"><h2>Known buyers</h2><button className="scanner-primary" disabled={!rows||busy} onClick={startNew}>Add buyer</button></div>
 {showEditor&&<form className="buyer-directory-form" onSubmit={save}><h3 className="buyer-directory-wide">{editing?"Edit what the buyer wants":"Add a buyer you have permission to list"}</h3>{verifiedDraft&&<p className="buyer-directory-wide">Public business source prefilled. Enter only verified, authorized buyer criteria; do not infer interest, budget or strategy from the search listing.</p>}
 <label className="wholesale-field">Buyer or business name<input required maxLength={150} value={editor.name} onChange={e=>modify({name:e.target.value})}/></label>
 <label className="wholesale-field">Contact details (optional)<input maxLength={500} value={editor.contact} onChange={e=>modify({contact:e.target.value})}/></label>
 <label className="wholesale-field">Minimum purchase price ($, optional)<input min={0} max={1000000000} type="number" step="0.01" value={editor.min} onChange={e=>modify({min:e.target.value})}/></label>
 <label className="wholesale-field">Maximum purchase price ($)<input required min={1} max={1000000000} type="number" step="0.01" value={editor.max} onChange={e=>modify({max:e.target.value})}/></label>
 <label className="wholesale-field buyer-directory-wide">Markets (e.g. Toledo, OH; CA for entire state)<textarea required value={editor.markets} onChange={e=>modify({markets:e.target.value})}/></label>
 <fieldset><legend>Property types sought</legend>{choices(types,editor.types,value=>modify({types:value}))}</fieldset>
 <fieldset><legend>Investment strategies</legend>{choices(strategies,editor.strategies,value=>modify({strategies:value}))}</fieldset>
 <label className="wholesale-field">Source<select value={editor.source} onChange={e=>modify({source:e.target.value as Source})}><option value="authorized_user_entry">Authorized user entry</option><option value="buyer_opt_in">Buyer opted in</option></select></label>
 <label className="wholesale-field">Preference notes (optional)<textarea maxLength={500} value={editor.note} onChange={e=>modify({note:e.target.value})}/></label>
 <label className="buyer-directory-wide buyer-directory-checkbox"><input type="checkbox" checked={editor.active} onChange={e=>modify({active:e.target.checked})}/>Active in matching</label>
 <label className="buyer-directory-wide buyer-directory-checkbox"><input type="checkbox" required checked={editor.confirmed} onChange={e=>modify({confirmed:e.target.checked})}/>I confirm I am authorized to store these preferences and contact details, and they were not inferred.</label>
 <div className="scanner-card-actions buyer-directory-wide"><button className="scanner-primary" disabled={busy}>{busy?"Saving…":"Save preferences"}</button><button type="button" onClick={()=>setShowEditor(false)}>Cancel</button></div></form>}
 {!rows&&!error&&<p role="status">Loading private directory…</p>}{rows&&!rows.length&&<p>No buyers added yet. We don’t include made-up contacts.</p>}
 {rows&&<div className="scanner-cards">{rows.map(row=><article key={row.buyer_id} className="command-card scanner-card"><h3>{row.buyer_name}</h3><p>{sourceLabel(row.source)} · {row.active?"Active":"Inactive"}</p>{row.contact_details&&<p className="buyer-directory-contact">{row.contact_details}</p>}<p>Purchase budget: {row.min_price==null?"No minimum":money(row.min_price)} to {money(row.max_price)}</p><p>Markets: {row.markets.map(m=>m.city?m.city+", "+m.state:m.state).join("; ")}</p><p>Property types: {row.property_types.map(t=>types[t]??t).join(", ")}</p><p>Strategies: {row.strategies.map(s=>strategies[s]??s).join(", ")}</p>{row.preference_note&&<p className="buyer-directory-contact">{row.preference_note}</p>}<div className="scanner-card-actions"><button disabled={busy} onClick={()=>startEdit(row)}>Edit</button><button disabled={busy} onClick={()=>void remove(row)}>Remove</button></div></article>)}</div>}</section></main>;
}
export default function BuyerDirectory(){const {role,organizationId}=useAuth();if(!canManageBuyers(role))return <main className="acquisition-workspace"><h1>Buyer directory</h1><p role="alert">This private directory is available to authorized CRM managers only.</p><Link to="/">Dashboard</Link></main>;return <Directory key={organizationId}/>;}
