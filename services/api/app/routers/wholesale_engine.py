"""Offline wholesale screening, valuation, and underwriting."""

import math
import re
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime
from urllib.parse import urlencode, urlsplit
from uuid import NAMESPACE_URL, uuid5

from app.routers.wholesale_valuation_v4 import (
    MAX_DISTANCE_MILES,
    MAX_SALE_AGE_DAYS,
    MIN_COMPARABLES,
    VERSION as VALUATION_ENGINE_VERSION,
    evaluate_matches,
    finite_number,
    positive_median,
)
from app.schemas.wholesale_underwriting import UnderwritingCase, UnderwritingTerms
from app.schemas.wholesale_strategy import ListingReference
from app.services.wholesale_underwriting_service import bundled_rehab, evaluate_strategy_case, solve_case
from app.services.wholesale_listing_evidence import listing_evidence, listing_representation
from app.services.wholesale_condition_evidence import listing_condition_evidence
from app.services.wholesale_screening_rehab import estimate_screening_rehab

NEIGHBORHOOD_RADII = (0.5, 1, 2, MAX_DISTANCE_MILES)
MAX_COMPARABLES = 8
CATEGORY_ORDER = (
    "Meets target provisionally",
    "Positive but below target",
    "Negotiation candidate",
    "Verification required",
    "Not viable under assumptions",
    "Insufficient evidence",
)
MISSING_FIELD_LABELS = {
    "coordinates": "location",
    "property_type": "property type",
    "bedrooms": "bedrooms",
    "bathrooms": "bathrooms",
    "days_on_market": "days on market",
    "remarks": "listing remarks",
}


@dataclass(frozen=True)
class Sale:
    source_id: str
    address: str
    coordinates: tuple[float, float]
    property_type: str
    sqft: float
    bedrooms: float | None
    bathrooms: float | None
    units: float | None
    day: date
    reported_date: str
    age: int
    price: float
    price_per_sqft: float


def record_text(value):
    return value.strip() if isinstance(value, str) else ""


def address_key(address):
    return " ".join(address.casefold().split())


def record_id(value):
    if type(value) is int:
        return str(value)
    return record_text(value)


def property_identity(listing, address, location):
    provider_id = record_id(listing.get("id")).casefold()
    identity = f"id:{provider_id}" if provider_id else (
        f"address:{address_key(address)}|{record_text(listing.get('zipCode'))}|{location}"
    )
    return str(uuid5(NAMESPACE_URL, "urn:property-intelligence:rentcast:" + identity))


def listing_url(record):
    url = record_text(record.get("listingUrl"))
    try:
        parts = urlsplit(url)
        if parts.scheme in {"http", "https"} and parts.hostname and not parts.username and not parts.password:
            return parts._replace(query="", fragment="").geturl()
    except ValueError:
        pass
    return None


def listing_contacts(record):
    """Provided listing representatives only; no inferred property owners."""
    contacts = []
    for key, role in (("listingAgent", "Listing agent"), ("listingOffice", "Listing brokerage")):
        entry = record.get(key)
        if not isinstance(entry, dict):
            continue
        name = record_text(entry.get("name"))[:160] or None
        phone = record_text(entry.get("phone"))
        email = record_text(entry.get("email"))
        phone = phone if re.fullmatch(r"[+0-9(). -]{7,30}", phone) and len(re.sub(r"\D", "", phone)) >= 7 else None
        email = email if len(email) <= 254 and re.fullmatch(r"[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+", email) else None
        if name or phone or email:
            contacts.append({"role": role, "name": name, "phone": phone, "email": email})
    return contacts


def nonnegative_number(value):
    number = finite_number(value)
    return number if number is not None and number >= 0 else None


def coordinates(record):
    lat, lon = map(finite_number, (record.get("latitude"), record.get("longitude")))
    if lat is not None and lon is not None and -90 <= lat <= 90 and -180 <= lon <= 180:
        return lat, lon
    return None


def distance_miles(subject, comparable):
    lat1, lon1 = map(math.radians, subject)
    lat2, lon2 = map(math.radians, comparable)
    haversine = math.sin((lat2 - lat1) / 2)**2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2)**2
    return 3958.8 * 2 * math.asin(math.sqrt(min(1, max(0, haversine))))


def prepare_sales(records, today):
    sales = []
    groups = defaultdict(set)
    for record in records:
        if not isinstance(record, dict):
            continue
        source_id = record_id(record.get("id"))
        address = record_text(record.get("formattedAddress"))
        price = finite_number(record.get("lastSalePrice"))
        reported_date = record_text(record.get("lastSaleDate"))
        try:
            day = date.fromisoformat(reported_date[:10])
        except ValueError:
            continue
        age = (today - day).days
        if price is None or price <= 0 or not 0 <= age <= MAX_SALE_AGE_DAYS:
            continue
        if address:
            groups[(price, day)].add(address_key(address))
        sqft = finite_number(record.get("squareFootage"))
        location = coordinates(record)
        property_type = record_text(record.get("propertyType")).casefold()
        if not (source_id or address) or not sqft or sqft < 0 or location is None or not property_type:
            continue
        price_per_sqft = price / sqft
        if not math.isfinite(price_per_sqft) or price_per_sqft <= 0:
            continue
        sales.append(Sale(
            source_id, address, location, property_type, sqft,
            nonnegative_number(record.get("bedrooms")), nonnegative_number(record.get("bathrooms")),
            nonnegative_number(record.get("unitCount")), day, reported_date, age, price, price_per_sqft,
        ))
    suspected_group_sales = {key for key, addresses in groups.items() if len(addresses) >= 3}
    return sales, suspected_group_sales


def select_comparables(sales, grouped_sales, listing, subject, sqft, address):
    if subject["coordinates"] is None or not subject["property_type"]:
        return [], 0, 0, []
    source_id = record_id(listing.get("id")).casefold()
    subject_address = address_key(address)
    units = nonnegative_number(listing.get("unitCount"))
    candidates = []
    for sale in sales:
        if ((sale.source_id and sale.source_id.casefold() == source_id)
                or address_key(sale.address) == subject_address
                or sale.property_type != subject["property_type"]
                or not 0.75 <= sale.sqft / sqft <= 1.25
                or (units is not None and sale.units is not None and units != sale.units)):
            continue
        if any(
            subject[field] is not None and getattr(sale, field) is not None
            and abs(subject[field] - getattr(sale, field)) > 1
            for field in ("bedrooms", "bathrooms")
        ):
            continue
        distance = distance_miles(subject["coordinates"], sale.coordinates)
        implied_value = sale.price_per_sqft * sqft
        if distance <= MAX_DISTANCE_MILES and math.isfinite(implied_value) and implied_value > 0:
            candidates.append((distance, sale))

    candidates.sort(key=lambda item: (
        item[0], item[1].age, address_key(item[1].address), item[1].source_id, item[1].price,
    ))
    seen_ids, seen_addresses = set(), set()
    unique = []
    exclusions = []
    excluded_grouped = 0
    for distance, sale in candidates:
        sale_id = sale.source_id.casefold()
        sale_address = address_key(sale.address)
        if (sale_id and sale_id in seen_ids) or (sale_address and sale_address in seen_addresses):
            exclusions.append((distance, sale, "Duplicate property record"))
            continue
        if sale_id:
            seen_ids.add(sale_id)
        if sale_address:
            seen_addresses.add(sale_address)
        if (sale.price, sale.day) in grouped_sales:
            excluded_grouped += 1
            exclusions.append((distance, sale, "Possible grouped or non-arm’s-length sale"))
            continue
        unique.append((distance, sale))

    # Prefer the closest viable neighborhood, widening when outlier removal leaves too few sales.
    for radius in NEIGHBORHOOD_RADII:
        neighborhood = [(distance, sale) for distance, sale in unique if distance <= radius][:MAX_COMPARABLES]
        matches = neighborhood
        if len(neighborhood) >= MIN_COMPARABLES:
            center = positive_median([sale.price_per_sqft for _, sale in neighborhood])
            matches = [(distance, sale) for distance, sale in neighborhood if 0.55 <= sale.price_per_sqft / center <= 1.45]
            if len(matches) >= MIN_COMPARABLES:
                break
    outliers = [(distance, sale, "Price per square foot outside the neighborhood tolerance")
                for distance, sale in neighborhood if (distance, sale) not in matches]
    exclusions.extend(outliers)
    exclusions.sort(key=lambda item: item[0])
    return matches, excluded_grouped, len(outliers), exclusions[:12]


def apply_underwriting(row, rehab_allowance, terms, strategy=None, *, today=None):
    rehab = bundled_rehab(rehab_allowance)
    row.update(
        rehab_assumption=rehab_allowance,
        rehab_estimate_basis="underwriting_assumption",
        rehab_scenarios=rehab,
        wholesaler_expenses=terms.own_cost,
        target_net_income=terms.target_fee,
    )
    outputs = (
        "buyer_purchase_closing_estimate", "buyer_resale_cost_estimate", "buyer_contingency_estimate", "buyer_max_price_proxy",
        "max_seller_offer_for_target_fee", "net_assignment_at_asking_proxy", "net_margin_at_asking_pct",
        "required_seller_discount_pct", "downside_net", "upside_net", "downside_max_seller_offer",
        "downside_required_seller_discount_pct", "gross_assignment_spread_at_asking",
        "required_seller_discount_dollars", "screened_net_exact", "buyer_profit_range",
    )
    row.update(dict.fromkeys(outputs))
    reference = ListingReference.model_validate(row.get("listing_reference") or {})
    if row["market_value_proxy"] is None:
        result = evaluate_strategy_case(row["asking_price"], UnderwritingCase(), terms, rehab["central"],
                                        strategy, reference, today=today)
        row.update(optimization=result["optimization"], strategy_analysis={"central": result["strategy"]})
        return

    asking = row["asking_price"]
    cases = {
        name: evaluate_strategy_case(asking, UnderwritingCase.model_construct(resale_value=row[key]), terms, rehab[name],
                                     strategy, reference, today=today)
        for name, key in (("conservative", "market_value_low"), ("central", "market_value_proxy"),
                          ("optimistic", "market_value_high"))
    }
    conservative, central, optimistic = (cases[name] for name in ("conservative", "central", "optimistic"))
    # Evaluate all three value/repair cases at the *same* modeled end-buyer
    # purchase price used for the scanner's headline wholesaler estimate.
    # The split between seller price and assignment fee does not change buyer
    # project costs. Never compare profits at three different buyer prices.
    buyer_price = central["buyer_ceiling"]
    buyer_profit_range = None
    if buyer_price is not None and math.isfinite(buyer_price) and buyer_price >= 1:
        fixed_buyer_terms = terms.model_copy(update={"assignment_fee": 0})
        buyer_profits = [
            solve_case(asking, UnderwritingCase.model_construct(
                resale_value=row[key], seller_price=buyer_price), fixed_buyer_terms, rehab[name])["investor_net_profit"]
            for name, key in (("conservative", "market_value_low"), ("central", "market_value_proxy"),
                              ("optimistic", "market_value_high"))
        ]
        if all(value is not None and math.isfinite(value) for value in buyer_profits):
            buyer_profit_range = {"buyer_price": buyer_price, "low": min(buyer_profits),
                                  "central": buyer_profits[1], "high": max(buyer_profits)}
    margin = central["net_at_buyer_ceiling_margin_pct"]
    seller_max = central["max_seller_offer"]
    downside_max = conservative["max_seller_offer"]
    row.update(
        optimization=central["optimization"],
        buyer_profit_range=buyer_profit_range,
        strategy_analysis={name: case["strategy"] for name, case in cases.items()},
        downside_target_met=conservative["optimization"]["classification"] == "Target achieved provisionally",
        buyer_purchase_closing_estimate=round(central["buyer_closing_at_ceiling"]),
        buyer_resale_cost_estimate=round(central["disposition"]["bundled_disposition"]),
        buyer_contingency_estimate=round(central["buyer_contingency_at_ceiling"]),
        buyer_max_price_proxy=round(central["buyer_ceiling"]),
        max_seller_offer_for_target_fee=round(seller_max) if seller_max is not None else None,
        net_assignment_at_asking_proxy=round(central["net_at_buyer_ceiling"]),
        net_margin_at_asking_pct=round(margin, 2) if margin is not None else None,
        required_seller_discount_pct=round(central["required_discount_pct"], 2) if central["required_discount_pct"] is not None else None,
        screened_net_exact={name: case["net_at_buyer_ceiling"] for name, case in cases.items()},
        downside_net=round(conservative["net_at_buyer_ceiling"]),
        upside_net=round(optimistic["net_at_buyer_ceiling"]),
        downside_max_seller_offer=round(downside_max) if downside_max is not None else None,
        downside_required_seller_discount_pct=round(conservative["required_discount_pct"], 2) if conservative["required_discount_pct"] is not None else None,
        gross_assignment_spread_at_asking=round(central["spread_at_buyer_ceiling"]),
        required_seller_discount_dollars=round(central["required_discount"]) if seller_max else None,
    )


def rank_rows(rows, target):
    for row in rows:
        downside = row["downside_net"]
        anomalies = row["listing_anomalies"]
        if downside is None:
            category = "Insufficient evidence"
            score = None
        else:
            discount = row["downside_required_seller_discount_pct"]
            discount = 100 if discount is None else discount
            # Bounded downside, evidence, discount and completeness contributions.
            # Upside and central fees never contribute to the score.
            profit = (1 + min(1, max(-1, downside / (target or 10_000)))) / 2
            complete = 1 - len(row["missing_listing_fields"]) / len(MISSING_FIELD_LABELS)
            score = max(0, 45 * profit + 0.35 * row["comparable_evidence_score"]
                        + 10 * (1 - discount / 100) + 10 * complete - min(30, 10 * len(anomalies)))
            if anomalies or row["comparable_evidence_quality"] == "weak":
                # Put potentially viable flagged deals in a review queue. Keep deals
                # that miss even the central discount screen with the nonviable rows.
                central_discount = row["required_seller_discount_pct"]
                category = "Verification required" if central_discount is not None and central_discount <= 30 else "Not viable under assumptions"
            elif downside > 0 and downside >= target:
                category = "Meets target provisionally"
            elif downside > 0:
                category = "Positive but below target"
            elif discount <= 30:
                category = "Negotiation candidate"
            else:
                category = "Not viable under assumptions"
        row.update(
            category=category,
            status=f"{category}; ARV and repairs unverified",
            risk_adjusted_score=round(score, 1) if score is not None else None,
        )

    rows.sort(key=lambda row: (
        CATEGORY_ORDER.index(row["category"]),
        -(row["risk_adjusted_score"] or 0),
        -(row["downside_net"] or 0),
        address_key(row["address"]),
    ))


def research_inventory(listings, a):
    """Return only source listing facts, without residential economics or implied value."""
    rows = []
    seen = set()
    for listing in listings:
        if not isinstance(listing, dict) or listing.get("status") != "Active":
            continue
        address = record_text(listing.get("formattedAddress"))
        if record_text(listing.get("propertyType")).casefold() != a.property_type.casefold():
            continue
        price = finite_number(listing.get("price"))
        if not address or price is None or not 0 < price <= a.max_price:
            continue
        property_id = property_identity(listing, address, coordinates(listing))
        if property_id in seen:
            continue
        seen.add(property_id)
        lot_size = finite_number(listing.get("lotSize"))
        sqft = finite_number(listing.get("squareFootage"))
        rows.append({
            "property_id": property_id, "address": address, "property_type": a.property_type,
            "city": record_text(listing.get("city")) or None,
            "state": record_text(listing.get("state")) or None,
            "asking_price": price, "lot_size": lot_size if lot_size and lot_size > 0 else None,
            "sqft": sqft if sqft and sqft > 0 else None,
            "days_on_market": nonnegative_number(listing.get("daysOnMarket")),
            "listing_source_url": listing_url(listing),
            "listing_search_url": "https://www.google.com/search?" + urlencode({"q": address + " real estate listing"}),
            "listing_last_seen_at": listing_date(listing.get("lastSeenDate")),
            "research_only": True,
            "acquisition_evidence": listing_evidence(listing, price=price, market_value=None, days_on_market=None)[0],
        })
    return sorted(rows, key=lambda row: (row["asking_price"], address_key(row["address"])))


def analyze(listings, sales, a, *, today=None, repair_catalog=None):
    if a.property_type in {"Land", "Apartment"}:
        return [], []
    today = today or date.today()
    sales, grouped_sales = prepare_sales(sales, today)
    terms = UnderwritingTerms(bundled_holding=a.holding, bundled_resale_rate=a.resale_rate, buy_rate=a.buy_rate,
                              investor_margin=a.investor_margin, own_cost=a.own_cost, buyer_contingency_rate=a.buyer_contingency_rate, target_fee=a.target_fee)
    rows, evidence = [], []
    seen_properties = set()
    for listing in listings:
        if not isinstance(listing, dict) or listing.get("status") != "Active":
            continue
        raw_type = record_text(listing.get("propertyType"))
        if raw_type and raw_type.casefold() != a.property_type.casefold():
            continue
        price = finite_number(listing.get("price"))
        sqft = finite_number(listing.get("squareFootage"))
        address = record_text(listing.get("formattedAddress"))
        if price is None or not 0 < price <= a.max_price or not sqft or sqft < 0 or not address:
            continue

        subject = {
            "coordinates": coordinates(listing),
            "property_type": record_text(listing.get("propertyType")).casefold(),
            "bedrooms": nonnegative_number(listing.get("bedrooms")),
            "bathrooms": nonnegative_number(listing.get("bathrooms")),
            "days_on_market": nonnegative_number(listing.get("daysOnMarket")),
            "remarks": " ".join(filter(None, (record_text(listing.get(field)) for field in (
                "description", "listingDescription", "remarks",
            )))).casefold(),
        }
        property_id = property_identity(listing, address, subject["coordinates"])
        if property_id in seen_properties:
            continue
        seen_properties.add(property_id)
        matches, excluded_grouped, excluded_outliers, exclusions = select_comparables(
            sales, grouped_sales, listing, subject, sqft, address,
        )
        valuation = evaluate_matches([
            (distance, sale.age, sale.price_per_sqft, {"squareFootage": sale.sqft})
            for distance, sale in matches
        ], sqft)
        market_value = valuation["base"]
        acquisition_evidence, anomalies = listing_evidence(
            listing, price=price, market_value=market_value, days_on_market=subject["days_on_market"],
        )
        missing = [label for key, label in MISSING_FIELD_LABELS.items() if subject[key] is None or subject[key] == ""]
        flags = anomalies + [f"{label} unavailable" for label in missing]
        if excluded_grouped:
            flags.append("possible grouped sales excluded")
        if excluded_outliers:
            flags.append("price-per-square-foot outliers excluded")
        if valuation["quality"] in {"weak", "moderate"}:
            flags.append("limited comparable evidence")

        row = {
            "property_id": property_id,
            "address": address,
            "property_type": record_text(listing.get("propertyType")) or None,
            "bedrooms": subject["bedrooms"],
            "bathrooms": subject["bathrooms"],
            "year_built": nonnegative_number(listing.get("yearBuilt")),
            "city": record_text(listing.get("city")) or None,
            "state": record_text(listing.get("state")) or None,
            "county": record_text(listing.get("county")) or None,
            "zip_code": record_text(listing.get("zipCode")) or None,
            "listing_source_url": listing_url(listing),
            "listing_contacts": listing_contacts(listing),
            "listing_last_seen_at": listing_date(listing.get("lastSeenDate")),
            "listing_reference": reference_from_listing(listing.get("lastSeenDate")).model_dump(mode="json"),
            "asking_price": price,
            "sqft": sqft,
            "lot_size": nonnegative_number(listing.get("lotSize")),
            "days_on_market": subject["days_on_market"],
            "sold_comp_count": len(matches),
            "valuation_engine_version": VALUATION_ENGINE_VERSION,
            "market_value_low": valuation["low"],
            "market_value_base": market_value,
            "market_value_high": valuation["high"],
            "market_value_proxy": market_value,
            "verified_arv": None,
            "arv_verification_status": "unverified_no_renovation_evidence",
            "property_condition": "unknown",
            "listing_condition_evidence": listing_condition_evidence(listing),
            "listing_representation": listing_representation(listing),
            "comparable_evidence_score": valuation["score"],
            "comparable_evidence_quality": valuation["quality"],
            "evidence_score_components": valuation["components"],
            "comp_quality": {"strong": "stronger", "moderate": "limited", "weak": "limited",
                             "insufficient": "insufficient"}[valuation["quality"]],
            "excluded_grouped_sales": excluded_grouped,
            "excluded_outlier_sales": excluded_outliers,
            "excluded_comparables": [comparable_record(address, property_id, distance, sale, None, reason)
                                     for distance, sale, reason in exclusions],
            "listing_anomalies": anomalies,
            "acquisition_evidence": acquisition_evidence,
            "missing_listing_fields": missing,
            "flags": "; ".join(flags),
            "listing_search_url": "https://www.google.com/search?" + urlencode({"q": address + " real estate listing"}),
        }
        rehab_allowance = a.repair
        if a.auto_repair:
            rehab_allowance, rehab_evidence = estimate_screening_rehab(
                sqft, subject["bathrooms"], row["state"] or a.state, row["county"] or "",
                listing=listing, catalog=repair_catalog, today=today,
            )
        apply_underwriting(row, rehab_allowance, terms, a.strategy, today=today)
        if a.auto_repair:
            row["rehab_estimate_basis"] = "automatic_screening_allowance"
            row["rehab_estimate_evidence"] = rehab_evidence
            if rehab_evidence["scope_verification_required"]:
                warning = "Listing-described repair scope not fully priced; obtain scope and contractor quotes"
                row["listing_anomalies"].append(warning)
                row["flags"] = "; ".join(filter(None, (row["flags"], warning)))
        rows.append(row)

        weights = valuation["weights"] or [None] * len(matches)
        for (distance, sale), weight in zip(matches, weights, strict=True):
            reason = ("Included in weighted neighborhood valuation" if weight is not None
                      else "Eligible sale; too little usable evidence to assign a weight")
            evidence.append(comparable_record(address, property_id, distance, sale, weight, reason))

    rank_rows(rows, a.target_fee)
    return rows, evidence


def listing_date(value):
    day = record_text(value)[:10]
    try:
        return date.fromisoformat(day).isoformat()
    except ValueError:
        return None


def reference_from_listing(value):
    raw = record_text(value)
    if not raw:
        return ListingReference()
    try:
        if len(raw) == 10:
            return ListingReference(last_seen_on=date.fromisoformat(raw))
        timestamp = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        if timestamp.tzinfo is not None:
            return ListingReference(last_seen_on=timestamp.date(), last_seen_at=timestamp)
    except ValueError:
        pass
    return ListingReference(invalid_timestamp=True)


def comparable_record(address, property_id, distance, sale, weight, reason):
    return {
        "subject": address, "subject_property_id": property_id, "comp_address": sale.address or None,
        "sale_price": sale.price, "sale_date": sale.reported_date, "sqft": sale.sqft,
        "distance_miles": round(distance, 2), "price_per_sqft": round(sale.price_per_sqft, 2),
        "condition": "unverified", "source": "RentCast property records", "source_id": sale.source_id or None,
        "valuation_weight": weight, "reason": reason,
    }
