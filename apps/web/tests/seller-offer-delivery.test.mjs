import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {deliveryLabel,verifiedEmailContact} from '../src/pages/sellerOfferDeliveryModel.ts';
const contact={contact_id:'fixture',email:'Seller@example.test',email_consent_status:'consented',email_consent_source:'Verified email: seller@example.test — agent requested proposal',email_consent_at:'2026-12-27T00:00:00Z'};

test('delivery status never claims the seller read or accepted an offer',()=>{
  assert.match(deliveryLabel('accepted'),/delivery pending/);
  assert.match(deliveryLabel('delivered'),/mail server/);
  assert.match(deliveryLabel('unknown'),/do not resend/);
  assert.match(deliveryLabel('submitting'),/do not resend/);
  assert.match(deliveryLabel('draft'),/not sent/);
});
test('contact approval must match the verified address, source, and opt-out state',()=>{
  assert.equal(verifiedEmailContact([contact],'seller@example.test'),contact);
  for(const change of [{email_consent_status:'unknown'},{email_consent_source:'Generic consent'},{email_consent_at:null},{email_opted_out_at:'now'},{do_not_contact:true},{email:'changed@example.test'}]) assert.equal(verifiedEmailContact([{...contact,...change}],'seller@example.test'),null);
  assert.equal(verifiedEmailContact([contact,contact],'seller@example.test'),null);
});
test('direct sending is explicit, exact, saved, and never triggered automatically',()=>{
  const page=readFileSync(new URL('../src/pages/SellerOfferDelivery.tsx',import.meta.url),'utf8');
  assert.match(page,/!cfg\?\.send_available \|\| !currentReview \|\| currentReview\.status !== "draft" \|\| !checked/);
  assert.match(page,/confirm_send: true, recipient: snapshot\.recipient, content_hash: snapshot\.content_hash/);
  assert.match(page,/onClick=\{\(\) => void send\(\)\}/);
  assert.match(page,/currentReview\.body/);
  assert.match(page,/if \(!canPrepare \|\| inFlight\.current \|\| !root\) return/);
  assert.match(page,/Nothing was sent/);
  assert.equal((page.match(/\$\{root\}\/\$\{encodeURIComponent\(snapshot\.offer_email_id\)\}\/send/g)||[]).length,1);
});
