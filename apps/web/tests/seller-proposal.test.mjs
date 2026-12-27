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
