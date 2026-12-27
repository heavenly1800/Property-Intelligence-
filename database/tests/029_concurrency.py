"""Two real PostgreSQL sessions in the existing disposable migration CI."""
from pathlib import Path
import runpy
prior=runpy.run_path(str(Path(__file__).with_name("025_concurrency.py")))
query,race=prior["query"],prior["race"]
ORG,ACTOR=prior["ORG"],prior["ACTOR"]
def reserve(key):
    return f"""SELECT public.reserve_wholesale_listing_refresh('{key}',
      (SELECT fetched FROM public.wholesale_rentcast_cache WHERE query='{key}'),'{ORG}','{ACTOR}');"""
def test_refresh_concurrency():
    if query(f"SELECT EXISTS (SELECT FROM public.organizations WHERE organization_id='{ORG}' AND slug='wholesale-fixture-a');")!="t":
        raise RuntimeError("Expected synthetic wholesale fixture; refusing to write.")
    q="listings/sale?city=RefreshRace&limit=500&propertyType=Single+Family&state=OH&status=Active"
    q2="listings/sale?city=CapRace&limit=500&propertyType=Condo&state=OH&status=Active"
    query(f"""UPDATE public.wholesale_api_budget SET used=10,live_enabled=true WHERE id=1;
      INSERT INTO public.wholesale_rentcast_cache(query,fetched,payload) VALUES
      ('{q}',clock_timestamp()-interval '8 days','[]'),('{q2}',clock_timestamp()-interval '8 days','[]');""")
    winner,duplicate=race(reserve(q),reserve(q))
    if not winner or duplicate: raise AssertionError("Concurrent duplicate refresh not one-shot.")
    if query(f"SELECT used,(SELECT count(*) FROM public.wholesale_listing_refresh_claims WHERE query='{q}') FROM public.wholesale_api_budget WHERE id=1;")!="11|1":
        raise AssertionError("Duplicate refresh consumed incorrect credits.")
    if query(f"SELECT payload='[]'::jsonb AND fetched<clock_timestamp()-interval '7 days' FROM public.wholesale_rentcast_cache WHERE query='{q}';")!="t":
        raise AssertionError("Reservation modified original page before completion.")
    query("UPDATE public.wholesale_api_budget SET used=44 WHERE id=1;")
    winner,denied=race(reserve(q2),"SELECT public.reserve_wholesale_query('listings/sale?city=ConcurrentInitialSearch');")
    if not winner or denied or query("SELECT used FROM public.wholesale_api_budget WHERE id=1;")!="45":
        raise AssertionError("Refresh and initial search bypassed shared cap.")
    print("Concurrent duplicate refresh and shared-cap reservation checks passed.")
if __name__=="__main__":test_refresh_concurrency()
