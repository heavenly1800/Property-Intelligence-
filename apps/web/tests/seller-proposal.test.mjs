import assert from "node:assert/strict";
import test from "node:test";
import { buildSellerProposal, contactRestricted, proposalEmail, proposalPhone, sellerProposalMailto } from "../src/pages/sellerProposalModel.ts";
const draft = { property: "123 Example St", sender: "Example Buyer", recipientName: "Agent", price: 125000, timing: "30 days", inspection: "Inspection contingency", assignment: "Subject to consent", other: "Discuss deposit" };
test("proposal is explicitly nonbinding, includes only seller-facing selected terms, and contains no acceptance or signature block", () => {
  const proposal = buildSellerProposal(draft);
  assert.match(proposal.subject, /Nonbinding purchase proposal/);
  assert.match(proposal.body, /\$125,000/);
  assert.match(proposal.body, /not a purchase contract or commitment/);
  assert.match(proposal.body, /Subject to consent/);
  assert.match(proposal.body, /mutually agreed written purchase agreement/);
  assert.equal(buildSellerProposal({ ...draft, price: null }), null);
  assert.equal(buildSellerProposal({ ...draft, price: -1 }), null);
  assert.equal(buildSellerProposal({ ...draft, property: "" }), null);
});
test("mailto uses encoded single address, subject and body, never sends", () => {
  const mail = sellerProposalMailto("agent+listing@example.com", draft);
  assert.match(mail, /^mailto:agent%2Blisting@example\.com\?/);
  const params = new URL(mail).searchParams;
  assert.equal(params.get("subject"), buildSellerProposal(draft).subject);
  assert.equal(params.get("body"), buildSellerProposal(draft).body);
  assert.equal(params.has("bcc"), false);
  for (const unsafe of ["agent@example.com?bcc=bad@example.com", "agent@example.com\r\nBcc:bad@example.com", "agent@example.com,other@example.com", "javascript:alert(1)"]) {
    assert.equal(proposalEmail(unsafe), null);
    assert.equal(sellerProposalMailto(unsafe, draft), null);
  }
});
test("telephone link accepts ordinary digits and punctuation only", () => {
  assert.equal(proposalPhone("+1 (760) 555-0134"), "tel:+17605550134");
  assert.equal(proposalPhone("javascript:alert(1)"), null);
  assert.equal(proposalPhone("12345"), null);
  assert.equal(proposalPhone("7605550134;pause"), null);
});

test("matching stored opt-outs and do-not-contact restrictions block outreach", () => {
  const contacts = [{email:"AGENT@example.com", email_consent_status:"opted_out"}, {phone:"7605550134", do_not_contact:true}];
  assert.equal(contactRestricted(contacts,"email","agent@example.com"),true);
  assert.equal(contactRestricted(contacts,"email","other@example.com"),false);
  assert.equal(contactRestricted(contacts,"phone","+1 (760) 555-0134"),true);
  assert.equal(contactRestricted([{email:"agent@example.com",email_consent_status:"prohibited"}],"email","agent@example.com"),true);
});

import { initialProposalContact, validProposedPrice, applyProposalSuggestions, suggestedProposalTerms } from "../src/pages/sellerProposalModel.ts";

test("prefills only positive modeled prices and a single unambiguous cached representative", () => {
  assert.equal(validProposedPrice(64500), 64500);
  for (const amount of [NaN, Infinity, -1, 0, 100000001]) assert.equal(validProposedPrice(amount), null);
  const agent = { role: "Listing agent", name: "Example Agent", email: "example@example.com" };
  assert.deepEqual(initialProposalContact([agent]), { name: "Example Agent", email: "example@example.com" });
  assert.deepEqual(initialProposalContact([agent, agent]), { name: "Example Agent", email: "example@example.com" });
  assert.deepEqual(initialProposalContact([agent, { role: "Office", name: "Different representative", email: "other@example.com" }]), { name: "", email: "" });
  assert.deepEqual(initialProposalContact([{ role: "Representative", name: "Pending", email: "recipient@example.com?bcc=bad@example.com" }]), { name: "Pending", email: "" });
  assert.deepEqual(initialProposalContact([]), { name: "", email: "" });
});

test("suggestions fill missing fields only, never change seller price, contact, property, or existing wording", () => {
  const input = { ...draft, inspection: "", assignment: "", other: "", message: "" };
  const result = applyProposalSuggestions(input, suggestedProposalTerms);
  assert.equal(result.price, input.price);
  assert.equal(result.property, input.property);
  assert.equal(result.sender, input.sender);
  assert.equal(result.recipientName, input.recipientName);
  assert.equal(result.timing, input.timing);
  assert.equal(result.inspection, suggestedProposalTerms.inspection);
  assert.equal(result.message, suggestedProposalTerms.message);
  assert.equal(result.other, "");
  assert.equal(applyProposalSuggestions({ ...draft, message: "My custom message" }, suggestedProposalTerms).message, "My custom message");
  assert.match(result.assignment, /If an assignment is considered/);
  assert.doesNotMatch(result.inspection, /\d/);
});

test("an edited message is included in copy and encoded email draft while the fixed nonbinding disclaimer remains", () => {
  const edit = { ...draft, message: "Let's discuss the property's condition before agreeing to any terms." };
  const preview = buildSellerProposal(edit);
  assert.match(preview.body, /Let's discuss the property's condition/);
  assert.match(preview.body, /nonbinding expression of interest only/);
  assert.equal(new URL(sellerProposalMailto("agent@example.com", edit)).searchParams.get("body"), preview.body);
});

import {sellerPriceReview} from "../src/pages/sellerProposalModel.ts";
test("draft negotiation review uses only validated supplied prices",()=>{
 assert.deepEqual(sellerPriceReview(100000,85000,90000),{asking:100000,modeled:85000,draft:90000,targetReduction:15000,draftReduction:10000,draftAboveTarget:5000});
 assert.equal(sellerPriceReview(100000,85000,80000).draftAboveTarget,-5000);
 assert.equal(sellerPriceReview(100000,NaN,0).draftAboveTarget,null);
 assert.equal(sellerPriceReview(100000,120000,150000).targetReduction,-20000);
});
