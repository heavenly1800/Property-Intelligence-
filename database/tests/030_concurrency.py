"""Two real PostgreSQL sessions in disposable staging CI; no mail delivery."""
from pathlib import Path
import runpy
prior = runpy.run_path(str(Path(__file__).with_name("025_concurrency.py")))
query, race = prior["query"], prior["race"]
ORG, ACTOR = prior["ORG"], prior["ACTOR"]
PROPERTY = 'WHOLESALE-MANUAL-FIXTURE'
CONTACT = '54000000-0000-0000-0000-000000000001'
OFFER = '54000000-0000-0000-0000-000000000002'

def main():
    if query(f"SELECT EXISTS (SELECT FROM public.organizations WHERE organization_id='{ORG}' AND slug='wholesale-fixture-a');") != 't':
        raise RuntimeError('Expected disposable synthetic database; refusing to write.')
    query(f"""INSERT INTO public.property_contacts(contact_id,property_id,organization_id,first_name,email,email_consent_status,email_consent_source,email_consent_at) VALUES ('{CONTACT}','{PROPERTY}','{ORG}','Race fixture','race@example.test','consented','Verified email: race@example.test — Test',now());
      INSERT INTO public.seller_offer_emails(offer_email_id,organization_id,property_id,contact_id,created_by,recipient,sender,reply_to,subject,body,content_hash) VALUES ('{OFFER}','{ORG}','{PROPERTY}','{CONTACT}','{ACTOR}','race@example.test','sender@example.test','reply@example.test','Test','Test',repeat('e',64));""")
    operation = f"SELECT offer_email_id FROM public.claim_seller_offer_email('{ORG}','{PROPERTY}','{OFFER}','sender@example.test','reply@example.test',repeat('e',64));"
    winner, duplicate = race(operation, operation)
    if winner != OFFER or duplicate:
        raise AssertionError('Concurrent claim did not prevent duplicate send.')
    if query(f"SELECT status FROM public.seller_offer_emails WHERE offer_email_id='{OFFER}';") != 'submitting':
        raise AssertionError('Immutable claim is missing.')
    print('Concurrent duplicate seller proposal claim prevented.')

if __name__ == '__main__': main()
