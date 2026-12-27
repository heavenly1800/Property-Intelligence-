"""Wholesale scanner using centralized cache and guarded provider access."""
import os
from datetime import datetime, timezone
from typing import Annotated
from app.routers.wholesale_rentcast import fetch
from app.core.auth import require_permission
from app.infrastructure.database.supabase import service_supabase
from app.infrastructure.database.wholesale_opportunity_repository import WholesaleOpportunityRepository
from app.schemas.wholesale_opportunity import RESEARCH_PROPERTY_TYPES, SaveOpportunityInput, ScanInput, UpdateOpportunityInput
from app.schemas.wholesale_underwriting import WholesaleUnderwritingInput
from app.schemas.wholesale_opportunity import ProviderPropertyType
from app.services.repair_cost_service import RepairCostService
from app.services.wholesale_screening_rehab import catalog_revision, load_screening_catalog
from app.services.investor_records import InvestorRecordInput, search_investor_records
from app.services.wholesale_exa_sources import ExaSourceInput, budget_status as exa_budget_status, find_sources as exa_find_sources
from app.services.wholesale_opportunity_service import freshness, get_opportunity, list_opportunity_summaries, market_cache, market_requests, save_opportunity, update_opportunity
from app.services.wholesale_underwriting_service import analyze_wholesale
from app.services.wholesale_cache_inventory import cache_inventory, cached_market
from app.services.wholesale_listing_refresh import ListingRefreshInput
from fastapi import APIRouter, HTTPException, Query, Request

router = APIRouter(prefix='/wholesale-scanner', tags=['wholesale-scanner'])


def cloud_scanner_enabled():
    return os.getenv("PI_CLOUD_WHOLESALE_SCANNER") == "1"


def local_only(request: Request):
    if cloud_scanner_enabled():
        return

    if (
        os.getenv("PI_LOCAL_WHOLESALE_SCANNER") != "1"
        or not request.client
        or request.client.host not in {"127.0.0.1", "::1"}
    ):
        raise HTTPException(404, "Wholesale scanner disabled")

def engine():
    from app.routers import wholesale_engine
    return wholesale_engine

def live_allowance(user_id):
    rows = service_supabase.table('wholesale_live_search_allowances').select('remaining').eq('user_id', user_id).execute().data
    if not rows:
        return None
    if len(rows) != 1 or type(rows[0].get('remaining')) is not int or rows[0]['remaining'] not in (-1, 0, 1):
        raise RuntimeError('Invalid personal live search allowance')
    return rows[0]['remaining']


def claim_live_scan(user_id, allowance):
    if allowance == -1:
        return
    if allowance != 1:
        raise HTTPException(403, 'No live searches remain for your account.')
    # A conditional UPDATE is atomic across sessions, processes and deployments.
    # Reserve before either provider request, retaining the claim on failure.
    rows = service_supabase.table('wholesale_live_search_allowances').update({
        'remaining': 0, 'consumed_at': datetime.now(timezone.utc).isoformat()
    }).eq('user_id', user_id).eq('remaining', 1).execute().data
    if len(rows) != 1 or rows[0].get('remaining') != 0:
        raise HTTPException(403, 'No live searches remain for your account.')


def budget():
    rows = service_supabase.table('wholesale_api_budget').select('used,live_enabled').eq('id', 1).execute().data
    if len(rows) != 1 or type(rows[0].get('used')) is not int or not 0 <= rows[0]['used'] <= 45:
        raise RuntimeError('Invalid centralized budget')
    if type(rows[0].get('live_enabled')) is not bool:
        raise RuntimeError('Invalid centralized live setting')
    used = rows[0]['used']
    return {
        'reserved': used,
        'cap': 45,
        'remaining': 45-used,
        'live_enabled': rows[0]['live_enabled']
    }


def personal_budget(ctx):
    result = budget()
    allowance = live_allowance(ctx.user_id)
    result['live_searches_remaining'] = None if allowance == -1 else (allowance or 0)
    result['scan_allowed'] = ctx.role != 'viewer' or allowance is not None
    result['live_enabled'] = result['live_enabled'] and allowance in (-1, 1)
    return result


@router.get('/status')
def status(request: Request):
    local_only(request)
    ctx = require_permission("analysis.read")
    try:
        return personal_budget(ctx)
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(503, 'Centralized budget unavailable')


@router.get('/cached-markets')
def cached_markets(request: Request):
    local_only(request)
    ctx = require_permission("analysis.read")
    if ctx.role != "viewer":
        require_permission("analysis.manage")
    try:
        if ctx.role == "viewer" and live_allowance(ctx.user_id) is None:
            raise HTTPException(403, "Market search is not enabled for your account.")
        # Shared provider cache, not organization search history. Expose only
        # exact market/type availability and dates, never addresses or account data.
        return {"markets": cache_inventory(service_supabase)}
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(503, "Cached market inventory unavailable. Live search must remain off.") from None


@router.post('/scan')
def scan(data: ScanInput, request: Request):
    local_only(request)
    ctx = require_permission("analysis.read")
    if ctx.role != "viewer":
        require_permission("analysis.manage")
    mod = engine()
    listing_request, sales_request = market_requests(data.city, data.state, data.property_type)

    try:
        available = budget()
        allowance = live_allowance(ctx.user_id)
        if ctx.role == 'viewer' and allowance is None:
            raise HTTPException(403, 'Market search is not enabled for your account.')
        if data.allow_live:
            if not available['live_enabled']:
                raise HTTPException(403, 'Live RentCast requests disabled.')
            if available['remaining'] <= 0:
                raise HTTPException(429, 'Request budget exhausted.')
            if allowance not in (-1, 1):
                raise HTTPException(403, 'No live searches remain for your account.')
            cached = cached_market(cache_inventory(service_supabase), data.city, data.state, data.property_type)
            if cached:
                message = ("This market and property type are already cached. Use a cached search; no live allowance was used."
                           if cached["listing_cached"] and cached["sales_cached"] else
                           "This market and property type have a partial cache. Live search is blocked; no live allowance was used.")
                raise HTTPException(409, message)
            claim_live_scan(ctx.user_id, allowance)
        listings, listing_requests = fetch(*listing_request, data.allow_live)
        sales, sold_requests = fetch(*sales_request, data.allow_live)
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(503, 'Supabase cache or budget unavailable')

    if not isinstance(listings, list) or not isinstance(sales, list):
        raise HTTPException(502, 'Invalid cached records')

    repair_catalog = load_screening_catalog() if data.auto_repair and data.property_type not in RESEARCH_PROPERTY_TYPES else None
    rows, comps = mod.analyze(listings, sales, data, repair_catalog=repair_catalog)
    assumptions = data.model_dump(exclude={'city', 'state', 'allow_live'})
    # Always compute the revision server-side; only a saved search may
    # present it back to guard deterministic reconstruction of the baseline.
    assumptions['repair_catalog_revision'] = catalog_revision(repair_catalog) if data.auto_repair and data.property_type not in RESEARCH_PROPERTY_TYPES else None
    research_rows = mod.research_inventory(listings, data) if data.property_type in RESEARCH_PROPERTY_TYPES else []
    try:
        cache_freshness = freshness(market_cache(data.city, data.state, client=service_supabase, property_type=data.property_type))
    except Exception:
        cache_freshness = {}

    return {
        'city': data.city,
        'state': data.state,
        'listing_count': len(listings),
        'sold_count': len(sales),
        'screened': len(rows),
        'rows': rows,
        'research_rows': research_rows,
        'property_type': data.property_type,
        'comparables': comps,
        'budget': personal_budget(ctx),
        'requests_made': listing_requests + sold_requests,
        'screened_at': datetime.now(timezone.utc).isoformat(),
        'cache_freshness': cache_freshness,
        'underwriting_inputs': assumptions,
        'valuation_engine_version': mod.VALUATION_ENGINE_VERSION,
        'valuation_type': 'research-only; no valuation or net income estimate' if data.property_type in RESEARCH_PROPERTY_TYPES else 'provisional market-value proxy; not verified ARV',
        'coverage': 'one Supabase cached page per endpoint'
    }


@router.post('/investor-records')
def investor_records(data: InvestorRecordInput, request: Request):
    local_only(request)
    ctx = require_permission("analysis.read")
    if ctx.role == "viewer":
        try:
            if live_allowance(ctx.user_id) is None:
                raise HTTPException(403, "Market analysis is not enabled for your account.")
        except HTTPException:
            raise
        except Exception:
            raise HTTPException(503, "Personal search allowance unavailable") from None
    else:
        require_permission("analysis.manage")
    try:
        # Read the existing cache only; never call fetch(), reserve budget or
        # run a new live search, even if the requested cache entry is missing.
        entry = market_cache(data.city, data.state, property_type=data.property_type,
                             include_payload=True, client=service_supabase).get("properties")
    except Exception:
        raise HTTPException(503, "Cached sale records unavailable. No live request was made.") from None
    if not entry or not isinstance(entry.get("payload"), list):
        raise HTTPException(409, "No cached sale records for this market and property type. Use an existing market search; this feature never calls RentCast live.")
    return search_investor_records(entry["payload"], data, today=datetime.now(timezone.utc).date(), fetched=entry.get("fetched"))


def require_exa_owner(request: Request):
    local_only(request)
    ctx = require_permission("analysis.manage")
    if ctx.role != "owner" or not ctx.organization_id:
        raise HTTPException(403, "Independent source research is limited to the organization owner.")
    return ctx


@router.get('/source-research/status')
def source_research_status(request: Request):
    require_exa_owner(request)
    return exa_budget_status()


@router.post('/source-research')
def source_research(data: ExaSourceInput, request: Request):
    require_exa_owner(request)
    return exa_find_sources(data)


@router.get('/repair-catalog')
def repair_catalog(
    request: Request,
    state: Annotated[str, Query(pattern=r'^[A-Za-z]{2}$')],
    city: Annotated[str, Query(max_length=100)] = "",
    county: Annotated[str, Query(max_length=100)] = "",
    zip_code: Annotated[str, Query(max_length=12)] = "",
):
    local_only(request)
    require_permission("analysis.read")
    try:
        return RepairCostService.scenario_catalog(dict(state=state, city=city, county=county, zip_code=zip_code))
    except Exception:
        raise HTTPException(503, "Regional repair catalog unavailable. Bundled assumptions are still available.") from None


@router.post('/underwrite')
def underwrite(data: WholesaleUnderwritingInput, request: Request):
    local_only(request)
    ctx = require_permission("analysis.read")
    if ctx.role == 'viewer':
        try:
            if live_allowance(ctx.user_id) is None:
                raise HTTPException(403, 'Market analysis is not enabled for your account.')
        except HTTPException:
            raise
        except Exception:
            raise HTTPException(503, 'Personal search allowance unavailable')
    else:
        require_permission("analysis.manage")
    return analyze_wholesale(data)


@router.post('/opportunities')
def save_to_crm(data: SaveOpportunityInput, request: Request):
    local_only(request)
    require_permission("property.create")
    ctx = require_permission("crm.manage")
    return save_opportunity(data, ctx.organization_id, ctx.user_id)


@router.get('/opportunities')
def saved_opportunities(request: Request):
    local_only(request)
    ctx = require_permission("crm.read")
    return list_opportunity_summaries(ctx.organization_id)


@router.get('/opportunities/{property_id}')
def saved_opportunity(property_id: str, request: Request):
    local_only(request)
    ctx = require_permission("crm.read")
    return get_opportunity(ctx.organization_id, property_id)


@router.put('/opportunities/{property_id}')
def update_saved_underwriting(property_id: str, data: UpdateOpportunityInput, request: Request):
    local_only(request)
    ctx = require_permission("crm.manage")
    return update_opportunity(ctx.organization_id, ctx.user_id, property_id, data)


@router.get('/watchlist-snapshot')
def watchlist_snapshot(
    request: Request,
    city: Annotated[str, Query(min_length=1, max_length=100)],
    state: Annotated[str, Query(pattern=r'^[A-Za-z]{2}$')],
    property_type: Annotated[ProviderPropertyType, Query()] = "Single Family",
):
    """Observe an existing cached listing page only, with scanner access controls."""
    from app.services.wholesale_watchlist_snapshot import read_snapshot
    local_only(request)
    ctx = require_permission("analysis.read")
    if ctx.role != "viewer":
        require_permission("analysis.manage")
    if not city.strip():
        raise HTTPException(422, "Enter a city.")
    try:
        if ctx.role == "viewer" and live_allowance(ctx.user_id) is None:
            raise HTTPException(403, "Market search is not enabled for your account.")
        return read_snapshot(service_supabase, city.strip(), state.upper(), property_type)
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(503, "Cached listing snapshot unavailable. No live request was made.") from None


def require_refresh_owner(request: Request):
    from app.services.wholesale_listing_refresh import enabled
    local_only(request)
    ctx=require_permission("analysis.manage")
    if ctx.role!="owner" or not ctx.organization_id:
        raise HTTPException(403,"Paid listing refresh is limited to the organization owner.")
    if not enabled():
        raise HTTPException(403,"Paid listing refresh is not enabled. Cached checks remain available.")
    return ctx


@router.get('/listing-refresh-status')
def listing_refresh_status(request: Request, city: Annotated[str, Query(min_length=1,max_length=100)],
    state: Annotated[str, Query(pattern=r'^[A-Za-z]{2}$')],
    property_type: Annotated[ProviderPropertyType, Query()]="Single Family"):
    from app.services.wholesale_listing_refresh import preview
    ctx=require_refresh_owner(request)
    try:
        return preview(service_supabase,city,state,property_type,budget(),live_allowance(ctx.user_id))
    except HTTPException: raise
    except Exception: raise HTTPException(503,"Refresh eligibility unavailable. No provider request sent.") from None


@router.post('/listing-refresh')
def listing_refresh(data: ListingRefreshInput,request: Request):
    from app.services.wholesale_listing_refresh import preview,refresh
    ctx=require_refresh_owner(request)
    try:
        status=preview(service_supabase,data.city,data.state,data.property_type,budget(),live_allowance(ctx.user_id))
        return refresh(service_supabase,ctx,data,status)
    except HTTPException: raise
    except Exception: raise HTTPException(503,"Refresh unavailable. Check eligibility before attempting again.") from None
