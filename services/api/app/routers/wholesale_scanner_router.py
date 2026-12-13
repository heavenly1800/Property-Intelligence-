"""Wholesale scanner using centralized cache and guarded provider access."""
import os
from datetime import datetime, timezone
from typing import Annotated
from app.routers.wholesale_rentcast import fetch
from app.core.auth import require_permission
from app.infrastructure.database.supabase import service_supabase
from app.infrastructure.database.wholesale_opportunity_repository import WholesaleOpportunityRepository
from app.schemas.wholesale_opportunity import SaveOpportunityInput, ScanInput, UpdateOpportunityInput
from app.schemas.wholesale_underwriting import WholesaleUnderwritingInput
from app.services.repair_cost_service import RepairCostService
from app.services.wholesale_opportunity_service import freshness, get_opportunity, market_cache, market_requests, save_opportunity, update_opportunity
from app.services.wholesale_underwriting_service import analyze_wholesale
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

def budget():
    rows = service_supabase.table('wholesale_api_budget').select('used,live_enabled').eq('id', 1).execute().data
    if len(rows) != 1 or type(rows[0].get('used')) is not int or not 0 <= rows[0]['used'] <= 45:
        raise RuntimeError('Invalid centralized budget')
    used = rows[0]['used']
    return {
        'reserved': used,
        'cap': 45,
        'remaining': 45-used,
        'live_enabled': rows[0]['live_enabled']
    }


@router.get('/status')
def status(request: Request):
    local_only(request)
    require_permission("analysis.read")
    try:
        return budget()
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(503, 'Centralized budget unavailable')


@router.post('/scan')
def scan(data: ScanInput, request: Request):
    local_only(request)
    require_permission("analysis.manage")
    mod = engine()
    listing_request, sales_request = market_requests(data.city, data.state)

    try:
        budget()
        listings, listing_requests = fetch(*listing_request, data.allow_live)
        sales, sold_requests = fetch(*sales_request, data.allow_live)
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(503, 'Supabase cache or budget unavailable')

    if not isinstance(listings, list) or not isinstance(sales, list):
        raise HTTPException(502, 'Invalid cached records')

    rows, comps = mod.analyze(listings, sales, data)
    try:
        cache_freshness = freshness(market_cache(data.city, data.state, client=service_supabase))
    except Exception:
        cache_freshness = {}

    return {
        'city': data.city,
        'state': data.state,
        'listing_count': len(listings),
        'sold_count': len(sales),
        'screened': len(rows),
        'rows': rows,
        'comparables': comps,
        'budget': budget(),
        'requests_made': listing_requests + sold_requests,
        'screened_at': datetime.now(timezone.utc).isoformat(),
        'cache_freshness': cache_freshness,
        'underwriting_inputs': data.model_dump(exclude={'city', 'state', 'allow_live'}),
        'valuation_engine_version': mod.VALUATION_ENGINE_VERSION,
        'valuation_type': 'provisional market-value proxy; not verified ARV',
        'coverage': 'one Supabase cached page per endpoint'
    }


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
    return WholesaleOpportunityRepository.list_summaries(ctx.organization_id)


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
