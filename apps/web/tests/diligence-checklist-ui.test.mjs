import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { jsx, jsxs, Fragment } from "react/jsx-runtime";
import ts from "typescript";
import * as diligence from "../src/pages/wholesaleAcquisitionModel.ts";

const src = readFileSync(new URL("../src/pages/WholesaleDueDiligence.tsx",import.meta.url),"utf8");
const compiled = ts.transpileModule(src, {compilerOptions:{module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX}}).outputText;
const exports = {};
runInNewContext(compiled,{exports, require:name=>({
  "react/jsx-runtime":{jsx,jsxs,Fragment},
  "react":{useState:initial=>[initial,()=>{}]},
  "../services/crmService":{},
  "./wholesaleAnalysisModel":{safeListingLink:()=>null},
  "./wholesaleAcquisitionModel":diligence,
})[name]});
function nodes(tree,type){
  if(!tree||typeof tree!=="object") return [];
  if(Array.isArray(tree))return tree.flatMap(child=>nodes(child,type));
  return [...(tree.type===type?[tree]:[]),...nodes(tree.props?.children,type)];
}
const analysisSource=readFileSync(new URL("../src/pages/WholesalePropertyAnalysis.tsx",import.meta.url),"utf8");
test("analysis only nests verification checklist in research disclosure and technical comps are conditional",()=>{
  assert.match(analysisSource,/<details id="deal-evidence-checks" open=\{technicalView\} className="command-card"><summary>Due diligence research[^<]*<\/summary><WholesaleDueDiligence/);
  assert.doesNotMatch(analysisSource,/<h2>Verification checklist<\/h2>/);
  assert.match(analysisSource,/technicalView && <details className="wholesale-details" aria-labelledby="wholesale-comps">/);
  assert.match(analysisSource,/checked: syncDiligenceChecks\(current.research \?\? \{\}, research, current.checked \?\? \[\]\)/);
});

test("nested verification controls follow completed research, partial findings and manual check state",()=>{
  let draft={}; let manual=["Review comparable sales"];
  const render=()=>exports.default({row:{},draft,checked:manual,editable:true,
    setDraft:next=>{manual=diligence.syncDiligenceChecks(draft,next,manual);draft=next;},
    setCheck:(item,checked)=>{manual=checked?[...manual,item]:manual.filter(candidate=>candidate!==item);}
  });
  let tree=render();
  let checklist=nodes(tree,"input").filter(n=>n.props.type==="checkbox");
  assert.equal(checklist.length,9);
  assert.equal(checklist[0].props.checked,false);
  assert.equal(checklist[2].props.checked,true);
  // Enter an actual finding, status and source in the first checklist item.
  const status=()=>nodes(render(),"select")[0];
  const finding=()=>nodes(render(),"input").filter(n=>!n.props.type)[0];
  const reference=()=>nodes(render(),"input").filter(n=>!n.props.type)[1];
  finding().props.onChange({target:{value:"Seller confirmed active today"}});
  assert.equal(nodes(render(),"input").filter(n=>n.props.type==="checkbox")[0].props.checked,false);
  reference().props.onChange({target:{value:"Listing agent's current listing sheet"}});
  nodes(render(),"input").filter(n=>n.props.type==="date")[0].props.onChange({target:{value:new Date().toISOString().slice(0,10)}});
  status().props.onChange({target:{value:"Verified by user"}});
  checklist=nodes(render(),"input").filter(n=>n.props.type==="checkbox");
  assert.equal(checklist[0].props.checked,true);
  assert.equal(checklist[0].props.disabled,true);
  assert.equal(checklist[2].props.checked,true);
  reference().props.onChange({target:{value:"Changed source"}});
  assert.equal(status().props.value,"Unverified");
  assert.equal(nodes(render(),"input").filter(n=>n.props.type==="date")[0].props.value,"");
  assert.equal(nodes(render(),"input").filter(n=>n.props.type==="checkbox")[0].props.checked,false);
  nodes(render(),"input").filter(n=>n.props.type==="date")[0].props.onChange({target:{value:new Date().toISOString().slice(0,10)}});
  status().props.onChange({target:{value:"Verified by user"}});
  assert.equal(nodes(render(),"input").filter(n=>n.props.type==="checkbox")[0].props.checked,true);
  status().props.onChange({target:{value:"Conflicting evidence"}});
  checklist=nodes(render(),"input").filter(n=>n.props.type==="checkbox");
  assert.equal(checklist[0].props.checked,false);
  assert.equal(checklist[0].props.disabled,true);
  assert.equal(checklist[2].props.checked,true);
});
