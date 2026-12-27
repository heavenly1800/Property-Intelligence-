import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
const sheet=fs.readFileSync(new URL('../src/professional-midnight.css',import.meta.url),'utf8');
const token=(name)=>sheet.match(new RegExp('--pi-'+name+':\\s*(#[a-f\\d]{6});','i'))?.[1];
function luminance(hex) {
  return [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255)
    .map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4)
    .reduce((sum,value,index)=>sum+value*[0.2126,0.7152,0.0722][index],0);
}
function ratio(a,b){const [light,dark]=[luminance(a),luminance(b)].sort((x,y)=>y-x);return (light+0.05)/(dark+0.05);}
test('Midnight key foregrounds meet WCAG AA text contrast',()=>{
 for(const [a,b] of [[token('text'),token('midnight')],[token('muted'),token('panel')],['#ffffff',token('button')],[token('brass'),token('raised')],[token('teal'),token('panel')],[token('danger'),'#392824'],[token('warning'),'#403524']]){
   assert.ok(a&&b);
   assert.ok(ratio(a,b)>=4.5,`${a}/${b} contrast ${ratio(a,b)}`);
 }
});
test('Theme includes core shell and actual scanner selectors without mockup figures or external assets',()=>{
 for(const selector of ['.pi-shell','.dashboard-hero','.scanner-asking-price','.scanner-value-row','.scanner-profit-summary','.listing-photo-availability','.negotiation-hero','.wholesale-warning','.scanner-error']) assert.ok(sheet.includes(selector));
 assert.doesNotMatch(sheet,/url\s*\(|124 Maple Lane|\$12,400|\$145,000/i);
 const entry=fs.readFileSync(new URL('../src/main.tsx',import.meta.url),'utf8');
 assert.ok(entry.includes("import './professional-midnight.css'"));
});
test('Combined listing card puts the real price and profit above optional analysis and keeps warnings visible',()=>{
 const scanner=fs.readFileSync(new URL('../src/pages/WholesaleScanner.tsx',import.meta.url),'utf8');
 const card=scanner.slice(scanner.indexOf('function OpportunityCard'),scanner.indexOf('export default function WholesaleScanner'));
 const positions=['scanner-listing-top','scanner-asking-price','scanner-profit-summary','scanner-value-row','scanner-offer-row','Not enough similar sales','scanner-card-actions">{children}','Your own condition review'].map(x=>card.indexOf(x));
 assert.ok(positions.every((x,i)=>x>=0&&(i===0||x>positions[i-1])));
 assert.match(card,/ListingPhotoAvailability row=\{row\} compact/);
 assert.doesNotMatch(card,/124 Maple Lane|\$12,400/);
 const form=scanner.slice(scanner.indexOf('<form key={formRevision}'), scanner.indexOf('</form>',scanner.indexOf('<form key={formRevision}')));
 assert.ok(form.indexOf('scanner-compact-search')<form.indexOf('scanner-search-controls'));
 assert.ok(form.indexOf('scanner-search-controls')<form.indexOf('New to wholesaling?'));
});
test("simple cards omit the buyer-price line and offer controls distinguish applied from clickable",()=>{
 const scanner=fs.readFileSync(new URL('../src/pages/WholesaleScanner.tsx',import.meta.url),'utf8');
 assert.match(scanner,/technical && buyerProfit && <small>At a buyer price/);
 assert.match(scanner,/Check current listing/);
 const analysis=fs.readFileSync(new URL('../src/pages/WholesalePropertyAnalysis.tsx',import.meta.url),'utf8');
 assert.match(analysis,/Recommended price applied/);
 assert.match(analysis,/className="scanner-primary"\s+onClick=\{\(\) => setDraft\(current => updateNegotiatedSellerPrice/);
});
