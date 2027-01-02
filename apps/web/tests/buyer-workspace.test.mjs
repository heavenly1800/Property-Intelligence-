import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { jsx, jsxs, Fragment } from 'react/jsx-runtime';
import ts from 'typescript';
import * as researchModel from '../src/pages/buyerResearchModel.ts';
import * as directoryModel from '../src/pages/buyerDirectoryModel.ts';
import * as shortlistModel from '../src/pages/dealInvestorShortlistModel.ts';

function load(file, imports) {
  const source=readFileSync(new URL('../src/components/property-detail/'+file+'.tsx',import.meta.url),'utf8');
  const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  const exports={};
  runInNewContext(compiled,{exports, require:n=> n==='react/jsx-runtime'?{jsx,jsxs,Fragment}:imports[n]});
  return exports.default;
}
function nodes(root, type) {
  if (!root || typeof root !== 'object') return [];
  if (Array.isArray(root)) return root.flatMap(child => nodes(child,type));
  return [...(root.type===type?[root]:[]),...nodes(root.props?.children,type)];
}

test('private and public record searches share a single in-analysis entry with role separation', () => {
  const privatePanel=() => null, publicPanel=() => null, shortlistPanel=() => null;
  const requested=[];
  const role={value:"owner"};
  const panel=load("BuyerResearchPanel",{
    react:{useState:initial=>[initial,()=>{}]},
    'react-router-dom':{Link:()=>null},
    '../../context/AuthContext':{useAuth:()=>({role:role.value})},
    '../../pages/buyerDirectoryModel':directoryModel,
    '../../pages/buyerResearchModel':researchModel,
    './DealInvestorShortlist':{__esModule:true,default:shortlistPanel,useInvestorShortlist:(id,allowed)=>{requested.push([id,allowed]);return {rows:[],available:allowed,busy:false,add:()=>{}};}},
    './PrivateBuyerMatchPanel':{__esModule:true,default:privatePanel},
    './InvestorRecordsPanel':{__esModule:true,default:publicPanel}
  });
  const market={city:"Toledo",state:"OH",propertyType:"Single Family",buyerPrice:100000,technicalView:false,propertyId:"fixture"};
  const tree=panel(market);
  assert.equal(tree.type,"details");
  assert.equal(nodes(tree,"summary")[0].props.children,"Find buyers and investors");
  assert.equal(nodes(tree,privatePanel).length,1);
  assert.equal(nodes(tree,shortlistPanel).length,1);
  assert.deepEqual(requested[0],["fixture",true]);
  assert.equal(nodes(tree,publicPanel).length,1);
  assert.equal(nodes(tree,publicPanel)[0].props.technicalView,false);
  assert.equal(nodes(tree,publicPanel)[0].props.canReviewDeeds,true);
  role.value="viewer";
  const viewer=panel(market);
  assert.equal(nodes(viewer,privatePanel).length,0);
  assert.equal(nodes(viewer,publicPanel).length,1);
  assert.equal(nodes(viewer,publicPanel)[0].props.canReviewDeeds,false);
});

test('in-page private matching requires chosen strategy and does not make requests on render',async()=>{
  let values=[], cursor=0;
  const calls=[];
  const panel=load("PrivateBuyerMatchPanel",{
    '../../pages/dealInvestorShortlistModel':shortlistModel,
    react:{useState:initial=>{const i=cursor++;if(i>=values.length)values.push(initial);return[values[i],value=>values[i]=value];}},
    'react-router-dom':{Link:()=>null},
    '../../lib/api':{api:{post:async(...args)=>{calls.push(args);return {matches:[{buyer_id:"ID",buyer_name:"Authorized buyer",source:"buyer_opt_in",updated_at:"2026-12-27",reasons:["Budget","Market","Type","Strategy"]}]};}}},
  });
  const subject=researchModel.privateMatchDraft({city:"Toledo",state:"OH",propertyType:"Single Family",buyerPrice:100000});
  const render=()=>{cursor=0;return panel({subject});};
  let tree=render();
  assert.equal(nodes(tree,"button")[0].props.disabled,true);
  assert.equal(calls.length,0);
  nodes(tree,"select")[0].props.onChange({target:{value:"fix_and_flip"}});
  tree=render();
  assert.equal(nodes(tree,"button")[0].props.disabled,false);
  nodes(tree,"button")[0].props.onClick();
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.deepEqual(JSON.parse(JSON.stringify(calls)),[["/buyers/match",{...subject,strategy:"fix_and_flip",buyer_price:100000}]]);
  tree=render();
  assert.ok(nodes(tree,"h4").some(node=>node.props.children==="Authorized buyer"));
});
