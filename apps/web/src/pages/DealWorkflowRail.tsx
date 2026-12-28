import { dealWorkflow, type DealProgress } from "./dealWorkflowModel";
import type { Deal,WorkspaceNotes } from "./wholesaleAnalysisModel";
import "./DealWorkflowRail.css";
function reveal(target:string){
 const node=document.getElementById(target)??(target==="seller-offer-delivery"?document.getElementById("listing-contacts"):null);
 if(!node)return;
 for(let element:HTMLElement|null=node;element;element=element.parentElement)if(element instanceof HTMLDetailsElement)element.open=true;
 if(node.id==="listing-contacts")node.querySelector("details")?.setAttribute("open","");
 if(target.startsWith("save-deal-for-photos-"))node.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')?.click();
 node.scrollIntoView({block:"start"});
 const focus=node.matches("details")?node.querySelector("summary"):node;
 if(focus instanceof HTMLElement){if(focus.tabIndex<0)focus.setAttribute("tabindex","-1");focus.focus({preventScroll:true});}
}
export default function DealWorkflowRail({row,notes,saved,editable,progress}:{row:Deal;notes?:WorkspaceNotes;saved:boolean;editable:boolean;progress:DealProgress}){
 const {steps,next,blocked}=dealWorkflow(row,notes,saved,progress,editable);
 function goTo(target:string){if(target)reveal(target);else if(row.property_id)reveal(`save-deal-for-photos-${row.property_id}`);}
 return <section className="command-card deal-workflow-rail" aria-labelledby="deal-next-heading">
  <p className="scanner-kicker">Your deal progress</p><h2 id="deal-next-heading">{next?blocked?"Stop and verify this listing":`Next: ${next.label}`:"Review deal progress"}</h2>
  {next&&<p>{next.detail}</p>}
  {next&&editable&&!blocked&&<button type="button" className="scanner-primary" onClick={()=>goTo(next.target)}>{next.id==="save"?"Go to Save deal":"Go to next step"}</button>}
  {!saved&&editable&&row.property_id&&<p className="scanner-muted">Save your deal at any point to keep your estimates and research. <button type="button" className="wholesale-button" onClick={()=>goTo("")}>Go to Save deal</button></p>}
  <ol className="deal-workflow-steps">{steps.map((step,i)=><li key={step.id} data-status={step.status}>
   <button type="button" className="deal-workflow-step" disabled={blocked&&i>0} onClick={()=>goTo(step.target)}><span>{i+1}. {step.label}</span><small>{step.status==="checked"?"Checked by you":step.status==="blocked"?"On hold":step.status==="available"?"Review":step.status==="waiting"?"Not finished":"Check needed"}</small></button>
  </li>)}</ol>
  <p className="scanner-muted">This guide records your progress, not guaranteed profit, current ownership or permission to send. Open any step to review its evidence.</p>
 </section>;
}
