"""Promote a selected, cached listing into the existing acquisition CRM."""

from datetime import datetime, timezone
from urllib.parse import urlencode

from fastapi import HTTPException

from app.infrastructure.database.supabase import service_supabase
from app.infrastructure.database.wholesale_opportunity_repository import WholesaleOpportunityRepository
from app.routers import wholesale_engine
from app.schemas.wholesale_opportunity import RESEARCH_PROPERTY_TYPES
from app.schemas.wholesale_underwriting import UnderwritingCase, UnderwritingScenarios, UnderwritingTerms, WholesaleUnderwritingInput
from app.schemas.wholesale_strategy import ListingReference
from app.services.wholesale_underwriting_service import analyze_wholesale
from app.services.wholesale_listing_evidence import address_auction_key, listing_availability
from app.services.wholesale_screening_rehab import catalog_revision, load_screening_catalog

SOURCE_NAME = "RentCast"
SCENARIO_VALUES = {"conservative": "market_value_low", "central": "market_value_proxy", "optimistic": "market_value_high"}


def market_requests(city, state, property_type="Single Family"):
    common = {"city": city.strip(), "state": state.upper(), "propertyType": property_type, "limit": 500}
    return (
        ("listings/sale", {**common, "status": "Active"}),
        ("properties", {**common, "saleDateRange": 180}),
    )


def market_cache(city, state, *, property_type="Single Family", include_payload=False, client=None):
    queries = {
        endpoint + "?" + urlencode(sorted(params.items())): endpoint
        for endpoint, params in market_requests(city, state, property_type)
    }
    columns = "query,fetched,payload" if include_payload else "query,fetched"
    database = service_supabase if client is None else client
    rows = (database.table("wholesale_rentcast_cache").select(columns)
            .in_("query", list(queries)).execute().data)
    return {queries[row["query"]]: row for row in rows if row.get("query") in queries}


def freshness(entries):
    return {endpoint: entry.get("fetched") for endpoint, entry in entries.items()}


def optional_integer(value):
    return int(value) if value is not None and 0 <= value <= 2_147_483_647 and value == int(value) else None


def imported_facts(row, raw, data):
    coords = wholesale_engine.coordinates(raw)
    return {
        "address": row["address"],
        "city": row["city"] or data.city, "state": row["state"] or data.state,
        "county": row["county"], "zip_code": row["zip_code"], "property_type": row["property_type"],
        "square_feet": optional_integer(row["sqft"]), "bedrooms": optional_integer(row["bedrooms"]),
        "bathrooms": row["bathrooms"], "year_built": optional_integer(row["year_built"]),
        "latitude": coords[0] if coords else None, "longitude": coords[1] if coords else None,
        "asking_price": row["asking_price"], "listing_url": row["listing_source_url"],
        "listing_last_seen_at": row["listing_last_seen_at"], "days_on_market": row["days_on_market"],
        "listing_status_at_source": "Active",
    }


def initial_underwriting(row, a):
    values = {name: row[field] for name, field in SCENARIO_VALUES.items()}
    cases = {
        name: UnderwritingCase(resale_value=value if value and 0 < value <= 100_000_000 else None)
        for name, value in values.items()
    }
    return WholesaleUnderwritingInput(
        asking_price=row["asking_price"], rehab_allowance=row.get("rehab_assumption", a.repair),
        strategy=a.strategy, listing_reference=ListingReference.model_validate(row.get("listing_reference") or {}),
        scenarios=UnderwritingScenarios(**cases),
        terms=UnderwritingTerms(
            bundled_holding=a.holding, bundled_resale_rate=a.resale_rate, buy_rate=a.buy_rate,
            investor_margin=a.investor_margin, own_cost=a.own_cost, buyer_contingency_rate=a.buyer_contingency_rate, target_fee=a.target_fee,
            resale_closing_rate=min(.02, a.resale_rate), commission_rate=max(0, a.resale_rate - .02),
        ),
    )


def canonical_underwriting(draft, baseline):
    cases = {}
    for name in SCENARIO_VALUES:
        case = getattr(draft.scenarios, name)
        if case.valuation_basis == "market_value_proxy":
            case = case.model_copy(update={"resale_value": getattr(baseline.scenarios, name).resale_value})
        cases[name] = case
    return draft.model_copy(update={
        "asking_price": baseline.asking_price, "listing_reference": baseline.listing_reference,
        "scenarios": UnderwritingScenarios(**cases),
    })


def snapshot(draft):
    return {"assumptions": draft.model_dump(mode="json"), "results": analyze_wholesale(draft)}


def cache_screen_time(data, entries):
    now = datetime.now(timezone.utc)
    screened = data.screened_at or now
    if screened > now:
        raise HTTPException(422, "The market screen time cannot be in the future.")
    for raw in freshness(entries).values():
        if not raw:
            continue
        try:
            fetched = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            if fetched.tzinfo is not None and fetched > screened:
                raise HTTPException(409, "The market cache changed. Scan again before saving this opportunity.")
        except (AttributeError, ValueError):
            continue
    return screened


def save_opportunity(data, organization_id, actor):
    if data.assumptions.property_type in RESEARCH_PROPERTY_TYPES:
        raise HTTPException(422, "Research-only properties need manual intake and asset-specific analysis.")
    existing = WholesaleOpportunityRepository.find_scanner(organization_id, str(data.scanner_id))
    if existing:
        return {"property_id": existing["property_id"], "created": False, "has_analysis": True}
    try:
        entries = market_cache(data.city, data.state, include_payload=True, **(
            {"property_type": data.assumptions.property_type} if data.assumptions.property_type != "Single Family" else {}
        ))
    except Exception:
        raise HTTPException(503, "The market cache is unavailable. Try saving again later.") from None
    listings = entries.get("listings/sale", {}).get("payload")
    sales = entries.get("properties", {}).get("payload")
    if not isinstance(listings, list) or not isinstance(sales, list):
        raise HTTPException(409, "The market snapshot is unavailable. Scan the cached market again.")

    screened = cache_screen_time(data, entries)
    for raw in listings:
        if not isinstance(raw, dict):
            continue
        address = wholesale_engine.record_text(raw.get("formattedAddress"))
        location = wholesale_engine.coordinates(raw)
        if wholesale_engine.property_identity(raw, address, location) == str(data.scanner_id):
            break
    else:
        raise HTTPException(404, "The selected property was not found in the cached market.")

    repair_catalog = load_screening_catalog() if data.assumptions.auto_repair else None
    if data.assumptions.auto_repair and data.assumptions.repair_catalog_revision != catalog_revision(repair_catalog):
        raise HTTPException(409, "The repair-rate catalog has changed or this search predates the current repair estimate. Scan the cached market again before saving.")
    rows, comps = wholesale_engine.analyze([raw], sales, data.assumptions,
                                          today=screened.astimezone().date(), repair_catalog=repair_catalog)
    if not rows:
        raise HTTPException(409, "The property no longer qualifies for the selected market screen.")
    row = rows[0]
    if row.get("acquisition_evidence", {}).get("auction_screen", {}).get("status") == "unavailable":
        raise HTTPException(422, "This listing is unavailable for sale. Confirm that it was relisted before saving an opportunity.")
    if row.get("acquisition_evidence", {}).get("auction_screen", {}).get("status") not in {"non_auction_reported", "likely_non_auction"}:
        raise HTTPException(422, "Sale terms must support a reported or likely conventional listing before saving a new opportunity.")
    facts = imported_facts(row, raw, data)
    if len(facts["address"]) > 500:
        raise HTTPException(422, "The cached listing address is too long to save.")
    source_id = wholesale_engine.record_id(raw.get("id"))
    source_id = source_id if 0 < len(source_id) <= 300 else None
    baseline = initial_underwriting(row, data.assumptions)
    original = snapshot(baseline)
    current = snapshot(canonical_underwriting(data.underwriting, baseline)) if data.underwriting else dict(original)
    if data.research is not None:
        current["research"] = {topic: entry.model_dump(mode="json", exclude_none=True) for topic, entry in data.research.items()}
    return WholesaleOpportunityRepository.save({
        "p_organization_id": organization_id, "p_actor_id": actor,
        "p_scanner_id": str(data.scanner_id), "p_provider_id": source_id,
        "p_property": facts, "p_listing": {"source": SOURCE_NAME, "provider_property_id": source_id, **facts},
        "p_market": {
            "row": row, "comparables": comps, "city": data.city, "state": data.state,
            "screened_at": screened.isoformat(), "cache_freshness": freshness(entries),
            "underwriting_inputs": data.assumptions.model_dump(),
            "valuation_engine_version": row["valuation_engine_version"],
        },
        "p_original": original, "p_current": current,
        "p_checklist": list(dict.fromkeys(data.checklist)), "p_note": data.note,
    })


def current_availability_evidence(row, existing):
    """Overlay current private review on returned snapshots without altering saved history."""
    address = address_auction_key(row.get("address"))
    split = address_auction_key(" ".join(str(row.get(field) or "") for field in ("address", "city", "state", "zip_code")))
    review = listing_availability({}, address, split)
    if not review:
        return existing
    reported = existing if isinstance(existing, dict) else {}
    if (reported.get("auction_screen") or {}).get("status") == "auction":
        return existing
    return {**reported, "auction_screen": review}


def list_opportunity_summaries(organization_id):
    rows = WholesaleOpportunityRepository.list_summaries(organization_id)
    return [{**row, "listing_verification": current_availability_evidence(
        row.get("property") or {}, row.get("listing_verification"))} for row in rows]


def get_opportunity(organization_id, property_id):
    row = WholesaleOpportunityRepository.get(organization_id, property_id)
    if row is None:
        raise HTTPException(404, "Saved wholesale opportunity was not found.")
    market = row.get("market_snapshot")
    if isinstance(market, dict) and isinstance(market.get("row"), dict):
        saved = market["row"]
        evidence = current_availability_evidence(saved, saved.get("acquisition_evidence"))
        if evidence is not saved.get("acquisition_evidence"):
            return {**row, "market_snapshot": {**market, "row": {**saved, "acquisition_evidence": evidence}}}
    return row


def update_opportunity(organization_id, actor, property_id, data):
    original = get_opportunity(organization_id, property_id)
    if original["version"] != data.expected_version:
        raise HTTPException(409, "This opportunity has newer underwriting. Reload it before saving changes.")
    baseline = WholesaleUnderwritingInput.model_validate(original["original_underwriting"]["assumptions"])
    current = snapshot(canonical_underwriting(data.underwriting, baseline))
    if data.research is not None:
        current["research"] = {topic: entry.model_dump(mode="json", exclude_none=True) for topic, entry in data.research.items()}
    elif "research" in original.get("current_underwriting", {}):
        # Older clients omit this field; preserve the last saved revision.
        current["research"] = original["current_underwriting"]["research"]
    updated = WholesaleOpportunityRepository.update(
        organization_id, actor, property_id, data.expected_version,
        current, list(dict.fromkeys(data.checklist)),
    )
    if updated is None:
        raise HTTPException(409, "This opportunity has newer underwriting. Reload it before saving changes.")
    return updated
