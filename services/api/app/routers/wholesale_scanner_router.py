"""Wholesale scanner using centralized cache and guarded provider access."""
import math
import os
from datetime import datetime, timezone
from types import SimpleNamespace
from typing import Annotated
from urllib.parse import urlencode
from app.routers.wholesale_rentcast import fetch
from app.core.auth import require_permission
from app.infrastructure.database.supabase import service_supabase
from app.schemas.wholesale_underwriting import WholesaleUnderwritingInput
from app.services.repair_cost_service import RepairCostService
from app.services.wholesale_underwriting_service import analyze_wholesale
from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field

router = APIRouter(prefix='/wholesale-scanner', tags=['wholesale-scanner'])


def local_only(request: Request):
    if os.getenv("PI_CLOUD_WHOLESALE_SCANNER") == "1":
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

class ScanInput(BaseModel):
    allow_live: bool = False
    city: Annotated[str, Field(min_length=1, max_length=100)]
    state: Annotated[str, Field(pattern=r'^[A-Za-z]{2}$')]
    max_price: Annotated[float, Field(gt=0, le=100_000_000)] = 200000
    repair: Annotated[float, Field(ge=0, le=100_000_000)] = 35000
    holding: Annotated[float, Field(ge=0, le=100_000_000)] = 12000
    buy_rate: Annotated[float, Field(ge=0, le=1)] = .02
    resale_rate: Annotated[float, Field(ge=0, lt=1)] = .07
    investor_margin: Annotated[float, Field(ge=0, lt=1)] = .15
    own_cost: Annotated[float, Field(ge=0, le=100_000_000)] = 1500
    target_fee: Annotated[float, Field(gt=0, le=100_000_000)] = 10000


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


def cached(endpoint, params):
    query = endpoint + '?' + urlencode(sorted(params.items()))
    rows = service_supabase.table('wholesale_rentcast_cache').select('payload').eq('query', query).execute().data
    if not rows:
        raise HTTPException(409, 'City not cached in Supabase. No RentCast request was made.')
    if len(rows) != 1 or not isinstance(rows[0].get('payload'), list):
        raise RuntimeError('Invalid cached response')
    return rows[0]['payload']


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
    a = SimpleNamespace(**data.model_dump())

    if not a.city.strip() or a.resale_rate + a.investor_margin >= 1 or any(not math.isfinite(v) for v in vars(a).values() if isinstance(v, float)):
        raise HTTPException(422, 'Invalid financial assumptions')

    mod = engine()
    params = {
        'city': a.city.strip(),
        'state': a.state.upper(),
        'propertyType': 'Single Family',
        'limit': 500
    }

    try:
        budget()
        listings, listing_requests = fetch('listings/sale', {**params, 'status': 'Active'}, data.allow_live)
        sales, sold_requests = fetch('properties', {**params, 'saleDateRange': 180}, data.allow_live)
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(503, 'Supabase cache or budget unavailable')

    if not isinstance(listings, list) or not isinstance(sales, list):
        raise HTTPException(502, 'Invalid cached records')

    rows, comps = mod.analyze(listings, sales, a)

    return {
        'city': params['city'],
        'state': params['state'],
        'listing_count': len(listings),
        'sold_count': len(sales),
        'screened': len(rows),
        'rows': rows,
        'comparables': comps,
        'budget': budget(),
        'requests_made': listing_requests + sold_requests,
        'screened_at': datetime.now(timezone.utc).isoformat(),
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
