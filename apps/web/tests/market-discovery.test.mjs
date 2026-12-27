import test from "node:test";
import assert from "node:assert/strict";
import { marketCatalog, catalogYear, catalogRelease } from "../src/pages/marketDiscoveryCatalog.ts";
import { scoreMarket, rankMarkets, prepareScannerMarket, validDiscoveryBudget } from "../src/pages/marketDiscoveryModel.ts";

const find=(city,state)=>marketCatalog.find(row=>row.city===city&&row.state===state);
const toledo=find("Toledo","OH");
const detroit=find("Detroit","MI");
const cleveland=find("Cleveland","OH");
const columbus=find("Columbus","OH");

test("national catalog contains real places with complete aggregate fields and stable source metadata",()=>{
  assert.equal(catalogYear,2025);
  assert.equal(catalogRelease,"2026-10-29");
  assert.ok(marketCatalog.length>=550);
  assert.ok(new Set(marketCatalog.map(m=>m.state)).size>=45);
  assert.equal(new Set(marketCatalog.map(m=>m.id)).size,marketCatalog.length);
  assert.ok(toledo&&detroit&&cleveland&&columbus);
  assert.equal(toledo.medianValue,136300);
  assert.ok(marketCatalog.every(m=>scoreMarket(m,200000)!==null));
  const trends=marketCatalog.filter(m=>m.metroHpi);
  assert.ok(trends.length>=300);
  assert.ok(trends.every(m=>m.metroHpi.period==="2026 Q3" && Number.isFinite(m.metroHpi.change)));
  assert.equal(toledo.metroHpi?.name,"Toledo, OH");
  assert.equal(find("Muncie","IN").metroHpi?.code,"34620");
});

test("no city input returns a deterministic national ranking with explainable bounded components",()=>{
  const a=rankMarkets(marketCatalog,{budget:200000});
  const b=rankMarkets(marketCatalog,{budget:200000});
  assert.equal(a.length,marketCatalog.length);
  assert.deepEqual(a.map(x=>x.market.id),b.map(x=>x.market.id));
  assert.ok(a.every((m,i)=>i===0||a[i-1].score>=m.score));
  assert.ok(new Set(a.slice(0,20).map(m=>m.market.state)).size>=4);
  for (const item of a) {
    assert.ok(item.score>=0&&item.score<=100);
    assert.ok(item.components.every(c=>c.points>=0&&c.points<=c.maximum));
    assert.equal(item.components.reduce((a,c)=>a+c.maximum,0),100);
    assert.ok(Math.abs(item.score-Math.max(0,item.components.reduce((a,c)=>a+c.points,0)-item.vacancyPenalty))<1e-8);
  }
});

test("budget, state, research profile and optional locality filter affect rank without changing the catalog",()=>{
  const before=JSON.stringify(marketCatalog);
  assert.ok(scoreMarket(columbus,100000).score<scoreMarket(columbus,300000).score);
  const ohio=rankMarkets(marketCatalog,{budget:200000,state:"OH"});
  assert.ok(ohio.length>3&&ohio.every(x=>x.market.state==="OH"));
  assert.deepEqual(rankMarkets(marketCatalog,{budget:200000,state:"OH",address:"Toledo"}).map(x=>x.market.city),["Toledo"]);
  const balanced=rankMarkets(marketCatalog,{budget:200000});
  const exit=rankMarkets(marketCatalog,{budget:200000,profile:"exit"});
  assert.notDeepEqual(exit.slice(0,10).map(m=>m.market.id),balanced.slice(0,10).map(m=>m.market.id));
  assert.equal(JSON.stringify(marketCatalog),before);
});

test("high vacancy is a caution, not a positive seller-motivation factor; malformed rows fail closed",()=>{
  const synthetic={...toledo,vacant:0,occupied:toledo.housingUnits,owners:toledo.housingUnits-toledo.renters};
  const vacancy={...synthetic, vacant:50000, occupied:synthetic.housingUnits-50000, owners:synthetic.owners-50000};
  const sample={...synthetic,recentOwnerMoves:Math.round(.1*synthetic.owners)};
  const other={...vacancy,recentOwnerMoves:Math.round(.1*vacancy.owners)};
  assert.ok(scoreMarket(other,200000).vacancyPenalty>scoreMarket(sample,200000).vacancyPenalty);
  assert.ok(scoreMarket(other,200000).warnings.some(x=>x.includes("vacancy")));
  assert.equal(scoreMarket({...toledo,medianValue:0},200000),null);
  assert.equal(scoreMarket({...toledo,pre1980:toledo.housingUnits+1},200000),null);
  assert.equal(scoreMarket({...toledo,medianRent:NaN},200000),null);
  assert.deepEqual(rankMarkets(marketCatalog,{budget:0}),[]);
  assert.equal(validDiscoveryBudget(Infinity),false);
});

test("opening a suggested city only pre-fills the existing scanner and keeps cached work",()=>{
  const existing={city:"Toledo",state:"OH",inputs:{max_price:150000,target_fee:10000,repair:35000,property_type:"Single Family"},page:4,
    resultsScroll:200,result:{city:"Toledo",rows:[{id:"saved"}]},workspaces:{saved:{note:"Keep"}},saved:{x:{id:"x"}},budget:{remaining:35}};
  const next=prepareScannerMarket(existing,detroit,200000);
  assert.equal(next.city,"Detroit");
  assert.equal(next.state,"MI");
  assert.equal(next.inputs.max_price,200000);
  assert.equal(next.inputs.target_fee,10000);
  assert.equal(next.result,existing.result);
  assert.equal(next.workspaces,existing.workspaces);
  assert.equal(next.budget,existing.budget);
  assert.equal(next.saved,existing.saved);
  assert.equal(next.page,0);
  assert.equal(existing.city,"Toledo");
  assert.equal(prepareScannerMarket(existing,detroit,NaN),existing);
});

test("metro pricing evidence is contextual and cannot independently boost research rank",()=>{
  const market={...toledo,metroHpi:null};
  const down={...market,metroHpi:{code:"00000",name:"Fixture",period:"2026 Q3",change:-6}};
  assert.equal(scoreMarket(market,200000).score,scoreMarket(down,200000).score);
  assert.ok(scoreMarket(down,200000).warnings.some(x=>x.includes("price decline")));
});
