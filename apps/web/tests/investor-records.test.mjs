import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { jsx, jsxs, Fragment } from 'react/jsx-runtime';
import ts from 'typescript';
import { researchMarket } from '../src/pages/buyerResearchModel.ts';
import * as activityModel from '../src/pages/investorActivityModel.ts';

function load(file, imports) {
  const compiled=ts.transpileModule(readFileSync(new URL('../src/components/property-detail/'+file+'.tsx',import.meta.url),'utf8'),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  const exports={};
  runInNewContext(compiled,{exports,require:n=>n==='react/jsx-runtime'?{jsx,jsxs,Fragment}:imports[n]});
  return exports;
}
const stateStub={useState:initial=>[typeof initial==='function'?initial():initial,()=>{}]};
const mapModule=load('InvestorActivityMap',{'../../pages/investorActivityModel':activityModel});
const deedModule=load('InvestorDeedReview',{'../../pages/investorActivityModel':activityModel,react:stateStub});
function nodes(root,type){
  if(!root||typeof root!=='object')return [];
  if(Array.isArray(root))return root.flatMap(child=>nodes(child,type));
  if(typeof root.type==='function')return [...(root.type===type?[root]:[]),...nodes(root.type(root.props),type)];
  if(root.props?.hidden)return [];
  return [...(root.type===type?[root]:[]),...nodes(root.props?.children,type)];
}
const exampleActivity={
  zip_activity:[
    {zip_code:'43610',sale_records:2,business_owner_records:2,distinct_current_business_owners:1},
    {zip_code:'43611',sale_records:1,business_owner_records:1,distinct_current_business_owners:1},
  ],
  unknown_zip_records:0,map_cells:[{north_index:833,east_index:-1672,sale_records:3,business_owner_records:3,area_zip_codes:[]}],
  cell_degrees:.05,minimum_records_per_cell:3,mapped_records:3,missing_or_conflicting_coordinates:0,
  sparse_cell_records:0,subject_zip:'43610',grantee_evidence_available:false,deed_type_available:false,
};
const exampleEvidence={sale_date:'2026-12-01',sale_price:90000,zip_code:'43610',square_feet:1000,county:'Lucas',assessor_parcel_id:'00-001'};
const exampleCandidate={business_name:'Fixture LLC',matching_property_count:2,same_zip_count:2,min_sale_price:90000,max_sale_price:100000,
  median_sale_price:95000,most_recent_sale:'2026-12-01',zip_matches:{'43610':2},purchaser_status:'current_owner_only',evidence:[exampleEvidence]};
const result={business_candidates:2,comparable_records:3,records_reviewed:10,cache_fetched_at:'2026-12-25T00:00:00Z',
  buyer_verification:'Not a verified deed grantee',candidates:[exampleCandidate,{...exampleCandidate,business_name:'Other LLC',matching_property_count:1,
    same_zip_count:0,zip_matches:{'43611':1},evidence:[{...exampleEvidence,zip_code:'43611',assessor_parcel_id:'00-002'}]}],activity:exampleActivity};
function fixture(response=result){
  let state=null;const calls=[];
  const exports=load('InvestorRecordsPanel',{
    react:{useState:()=>[state,value=>state=typeof value==='function'?value(state):value]},
    '../../pages/buyerResearchModel':{researchMarket},
    '../../pages/investorActivityModel':activityModel,'./InvestorActivityMap':mapModule,'./InvestorDeedReview':deedModule,
    '../../lib/api':{api:{post:async (...args)=>{calls.push(args);return response;}}}
  });
  return {calls,render:exports.default};
}
const market={city:'Toledo',state:'OH',propertyType:'Single Family',buyerPrice:100000,sqft:1000,zipCode:'43610',county:'Lucas',private_other:'do not send'};
test('explicit cached investor search sends only comparable criteria and renders business evidence and activity',async()=>{
  const f=fixture();let tree=f.render(market);assert.equal(f.calls.length,0);
  const btn=nodes(tree,'button')[0];assert.equal(btn.props.disabled,undefined);
  btn.props.onClick();await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(f.calls.length,1);assert.equal(f.calls[0][0],'/wholesale-scanner/investor-records');
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls[0][1])),{city:'Toledo',state:'OH',property_type:'Single Family',buyer_price:100000,sqft:1000,zip_code:'43610'});
  tree=f.render(market);
  assert.ok(nodes(tree,'h4').some(x=>x.props.children==='Fixture LLC'));
  assert.ok(nodes(tree,'li').length>0);
  assert.equal(nodes(tree,'svg').length,1);
  assert.ok(nodes(tree,'a').some(x=>x.props.href==='https://www.lucascountyohioauditor.gov/areis'));
  assert.equal(nodes(tree,'input').length,0,'viewer does not get deed check controls');
  const map=nodes(tree,mapModule.default)[0];
  map.props.onChooseZip('43611');
  tree=f.render(market);
  assert.ok(nodes(tree,'h4').some(x=>x.props.children==='Other LLC'));
  assert.ok(!nodes(tree,'h4').some(x=>x.props.children==='Fixture LLC'));
  assert.equal(f.calls.length,1,'ZIP narrowing never calls provider');
  assert.ok(nodes(f.render({...market,canReviewDeeds:true}),'input').length>0);
  const changed=f.render({...market,buyerPrice:200000});assert.equal(nodes(changed,'h4').length,0);
});
test('unknown or uncalculated prices cannot run a record search',()=>{
  const f=fixture();assert.equal(nodes(f.render({...market,buyerPrice:0}),'button')[0].props.disabled,true);assert.equal(f.calls.length,0);
});
test('older API response with no map or ZIP counts still displays current owner evidence',async()=>{
  const f=fixture({...result,activity:undefined});
  nodes(f.render(market),'button')[0].props.onClick();await new Promise(resolve=>setTimeout(resolve,0));
  const tree=f.render(market);
  assert.ok(nodes(tree,'h4').some(x=>x.props.children==='Fixture LLC'));
  assert.equal(nodes(tree,'svg').length,0);
});
test('aggregate validation rejects sparse, inconsistent, or claimed-grantee cells',()=>{
  assert.ok(activityModel.validateSaleActivity(exampleActivity,3));
  assert.equal(activityModel.validateSaleActivity({...exampleActivity,map_cells:[{...exampleActivity.map_cells[0],sale_records:2}]},3),null);
  assert.equal(activityModel.validateSaleActivity({...exampleActivity,grantee_evidence_available:true},3),null);
  assert.equal(activityModel.validateSaleActivity({...exampleActivity,unknown_zip_records:1},3),null);
  assert.equal(activityModel.validateSaleActivity({...exampleActivity,zip_activity:[exampleActivity.zip_activity[0],exampleActivity.zip_activity[0]]},3),null);
  assert.equal(activityModel.validateSaleActivity({...exampleActivity,mapped_records:0,missing_or_conflicting_coordinates:3,map_cells:[]},3)?.mapped_records,0);
});
test('map has north-up orientation and omits impractically wide sparse geography',()=>{
  const a={...exampleActivity,map_cells:[{north_index:832,east_index:-1672,sale_records:3,business_owner_records:2,area_zip_codes:["43610"]},
    {north_index:834,east_index:-1672,sale_records:5,business_owner_records:3,area_zip_codes:[]}]};
  const grid=activityModel.activityGrid(a);
  assert.equal(grid.rows,3);assert.equal(grid.cells[0].row,2);assert.equal(grid.cells[1].row,0);
  assert.equal(grid.cells[1].intensity,1);
  assert.equal(activityModel.activityGrid({...a,map_cells:[a.map_cells[0],{...a.map_cells[1],north_index:999}]}),null);
  assert.equal(activityModel.activityGrid({...a,map_cells:[]}),null);
});
test('deed checklist requires exact verified-by-user facts, source and instrument, stays independent of the provider',()=>{
  const draft={source:'https://county.gov/record?login=do-not-retain#section',instrument:'2026-1A',parcelMatched:true,dateMatched:true,
    priceMatched:true,namedBusinessMatched:true,saleTransferMatched:true};
  const reviewed=activityModel.recordDeedReview(exampleEvidence,draft);
  assert.equal(reviewed.source,'https://county.gov/record');
  for (const key of ['parcelMatched','dateMatched','priceMatched','namedBusinessMatched','saleTransferMatched'])
    assert.equal(activityModel.recordDeedReview(exampleEvidence,{...draft,[key]:false}),null);
  assert.equal(activityModel.recordDeedReview({...exampleEvidence,county:null},draft),null);
  assert.equal(activityModel.recordDeedReview(exampleEvidence,{...draft,source:'https://user:pass@county.gov/record'}),null);
  assert.equal(activityModel.recordDeedReview(exampleEvidence,{...draft,source:'http://county.gov/record'}),null);
  const otherEvidence={...exampleEvidence,county:'Lucas County',assessor_parcel_id:'00-002'};
  assert.equal(activityModel.evidenceKey({...exampleEvidence,county:'Lucas County',assessor_parcel_id:'00 001'}),activityModel.evidenceKey(exampleEvidence));
  const other=activityModel.recordDeedReview(otherEvidence,{...draft,instrument:'2026 / 1A'});
  const checks={[reviewed.evidence_key]:reviewed,[other.evidence_key]:other};
  assert.equal(activityModel.checkedTransferCount([exampleEvidence,otherEvidence],checks),1,'same instrument is not a repeat purchaser');
  checks[other.evidence_key]={...other,instrument:'2026-2B'};
  assert.equal(activityModel.checkedTransferCount([exampleEvidence,otherEvidence],checks),2);
  assert.equal(activityModel.checkedTransferCount([exampleEvidence],checks),1);
});

test('simple view hides detailed map and ZIP filter without changing public-record shortlist',async()=>{
  const f=fixture();
  nodes(f.render({...market,technicalView:false}),'button')[0].props.onClick();
  await new Promise(resolve=>setTimeout(resolve,0));
  let tree=f.render({...market,technicalView:false});
  assert.equal(nodes(tree,'svg').length,0);
  assert.ok(nodes(tree,'h4').some(x=>x.props.children==='Fixture LLC'));
  assert.ok(nodes(tree,'h4').some(x=>x.props.children==='Other LLC'));
  tree=f.render({...market,technicalView:true});
  assert.equal(nodes(tree,'svg').length,1);
  nodes(tree,mapModule.default)[0].props.onChooseZip('43611');
  tree=f.render({...market,technicalView:false});
  assert.ok(nodes(tree,'h4').some(x=>x.props.children==='Fixture LLC'));
  assert.ok(nodes(tree,'h4').some(x=>x.props.children==='Other LLC'));
  assert.equal(f.calls.length,1);
});
