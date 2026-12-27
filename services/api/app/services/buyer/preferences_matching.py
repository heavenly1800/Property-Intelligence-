from pydantic import ValidationError
from app.schemas.buyer_preferences import BuyerPreference, MatchSubject

def match_preferences(rows: list[dict], subject: MatchSubject) -> list[dict]:
    """Require explicit fit on all four criteria; never infer intent or reachability."""
    matches = []
    for row in rows:
        try:
            buyer = BuyerPreference.model_validate({k: v for k, v in row.items() if k in BuyerPreference.model_fields})
        except ValidationError:
            continue
        if (not buyer.active or subject.buyer_price > buyer.max_price
                or subject.buyer_price < (buyer.min_price or 0)
                or subject.property_type not in buyer.property_types
                or subject.strategy not in buyer.strategies):
            continue
        markets = [m for m in buyer.markets if m.state == subject.state and (
            m.city is None or m.city.casefold() == subject.city.casefold())]
        if not markets:
            continue
        exact_city = any(m.city is not None for m in markets)
        market_reason = f"Entered market: {subject.city}, {subject.state}" if exact_city else f"Entered statewide market: {subject.state}"
        matches.append({
            "buyer_id": row["buyer_id"], "buyer_name": buyer.buyer_name,
            "source": buyer.source, "updated_at": row.get("updated_at"),
            "market_specificity": "city" if exact_city else "state",
            "reasons": [market_reason, "Entered purchase budget includes the proposed buyer price.",
                        "Entered property type matches.", "Entered investment strategy matches."],
        })
    return sorted(matches, key=lambda m: (m["market_specificity"] != "city", m["buyer_name"].casefold(), str(m["buyer_id"])))
