"""Shared wholesale purchase ceilings, cash requirements, and scenario analysis."""

import math
from datetime import date

from app.core.settings import get_settings
from app.schemas.wholesale_underwriting import UnderwritingCase, UnderwritingTerms, WholesaleUnderwritingInput
from app.schemas.wholesale_strategy import ListingReference, WholesaleStrategy
from app.services.financing_analysis_service import FinancingAnalysisService

SCENARIOS = {"conservative": "high", "central": "central", "optimistic": "low"}
MIN_SELLER_PRICE = .01
# Absorb floating-point arithmetic at exact breakpoints without treating a
# fractional-cent financial shortfall as a passing result.
MONEY_TOLERANCE = 1e-7
NEAR_TARGET_FRACTION = .10
MODEST_DISCOUNT_PCT = 15
MODEST_SAVINGS_FRACTION = .20
REFERENCE_MAX_AGE_DAYS = 30
FORMULAS = {
    "buyer_ceiling": "(Resale proceeds after resale costs and their contingency − rehab and fixed costs including contingency − required investor profit) ÷ (1 + price-dependent acquisition costs including contingency).",
    "buyer_contingency": "Reserve = entered percentage × all non-purchase buyer project expenses (rehab, holding, financing expenses, purchase closing, resale/disposition). Principal and credited deposits are excluded. Reserve is deducted once from modeled profit, on the entered rehab allowance (which may itself include a repair-specific allowance); it is not a verified expense.",
    "seller_ceiling": "Buyer acquisition ceiling − optional estimated wholesaler out-of-pocket expenses − desired net wholesale income. A fixed assignment fee also caps the seller price.",
    "investor_return": "Investor net profit ÷ total project cost, including purchase, rehab, holding, financing expenses, disposition, and contingency reserve.",
    "break_even_value": "Buyer costs before percentage-based resale charges including contingency ÷ (1 − percentage resale charges including contingency).",
    "cash": "Earnest money is modeled as credited or recoverable under the contract. Loan principal funds purchase and is repaid on resale. Both are shown separately from expenses.",
}


def buyer_ceiling(value, repair, fixed_costs, price_cost_rate, resale_rate, investor_margin, profit_floor=0,
                  *, floor_at_zero=True):
    """Solve the buyer's target on costs that scale linearly with the purchase price."""
    if profit_floor > value * investor_margin:
        available = value * (1 - resale_rate) - repair - fixed_costs - profit_floor
    else:
        available = value * (1 - resale_rate - investor_margin) - repair - fixed_costs
    ceiling = available / (1 + price_cost_rate)
    return max(0, ceiling) if floor_at_zero else ceiling


def seller_ceiling(buyer_max, own_cost, target, assignment_fee=None):
    required_fee = own_cost + target
    if assignment_fee is not None and assignment_fee < required_fee:
        return 0
    return max(0, buyer_max - (required_fee if assignment_fee is None else assignment_fee))


def bundled_rehab(allowance: float) -> dict[str, float]:
    return {"conservative": allowance + 25_000, "central": allowance, "optimistic": max(0, allowance - 15_000)}


def round_offer(amount, increment):
    return max(0, math.floor(amount / increment) * increment)


def offer_range(ceiling, buffer, increment):
    high = round_offer(ceiling, increment)
    recommended = min(high, round_offer(high * (1 - buffer), increment))
    low = min(recommended, round_offer(high * (1 - 2 * buffer), increment))
    return low, recommended, high


def finite_percent(value, basis):
    ratio = (value / basis) * 100 if value is not None and basis else math.inf
    return ratio if math.isfinite(ratio) else None


def optimization_diagnostics(price, resale, repair, carry, fixed_costs, price_rate, resale_rate,
                             terms, net, profit, required_profit, buyer_limit=None):
    """Invert the same linear cost model used by buyer_ceiling."""
    multiplier = 1 + terms.buyer_contingency_rate
    repair, carry, fixed_costs, price_rate, resale_rate = (value * multiplier for value in (repair, carry, fixed_costs, price_rate, resale_rate))
    def criterion(current, threshold, *, maximum=False):
        if current is None or threshold is None:
            return {"status": "unavailable", "current": current, "threshold": threshold,
                    "shortfall": None, "shortfall_pct": None}
        gap = max(0, current - threshold if maximum else threshold - current)
        return {"status": "satisfied" if gap <= MONEY_TOLERANCE else "violated",
                "current": current, "threshold": threshold,
                "shortfall": gap, "shortfall_pct": finite_percent(gap, threshold)}

    fee = terms.assignment_fee if terms.assignment_fee is not None else terms.target_fee + terms.own_cost
    fixed_fee_shortfall = fee < terms.target_fee + terms.own_cost
    positive_price = criterion(price, MIN_SELLER_PRICE)
    criteria = {
        "net_income": criterion(net if resale is not None or terms.assignment_fee is not None else None, terms.target_fee),
        "investor_profit": criterion(profit, required_profit),
        "positive_seller_price": positive_price,
    }
    if resale is None:
        return {"criteria": criteria, "classification": "Insufficient data", "characteristics": [],
                "flexibility": None, "next_action": "Verify comparable sales before underwriting the acquisition.",
                "target": terms.target_fee, "thresholds": None}

    def seller_limit(target):
        required_fee = terms.own_cost + target
        if terms.assignment_fee is not None and terms.assignment_fee < required_fee:
            return None
        target_fee = required_fee if terms.assignment_fee is None else terms.assignment_fee
        ceiling = buyer_ceiling(resale, repair, fixed_costs, price_rate, resale_rate,
                              terms.investor_margin, terms.minimum_investor_profit,
                              floor_at_zero=False)
        limit = (min(ceiling, buyer_limit) if buyer_limit is not None else ceiling) - target_fee
        return limit if limit >= MIN_SELLER_PRICE else None

    thresholds = {}

    def threshold(key, value, unavailable=False):
        thresholds[key] = {"status": "unavailable" if unavailable else "impossible" if value is None else "achievable",
                           "value": value}

    limit = seller_limit(terms.target_fee)
    discount = max(0, price - limit) if limit is not None else None
    threshold("max_seller_price", limit)
    threshold("seller_reduction", discount)
    threshold("seller_discount_pct", finite_percent(discount, price), not price)
    income_only = limit if buyer_limit is None else buyer_limit - fee
    threshold("income_only_seller_price", income_only if income_only is not None and income_only >= MIN_SELLER_PRICE else None)
    if terms.assignment_fee is not None:
        thresholds["income_only_seller_price"] = {
            "status": "impossible" if fixed_fee_shortfall else "not_applicable", "value": None,
        }
    threshold("break_even_seller_price", seller_limit(0))

    # Hold price and the required assignment fee fixed. Expense savings can
    # only improve investor economics through those existing cost components.
    acquisition = max(MIN_SELLER_PRICE, price) + fee
    satisfies_price_cap = buyer_limit is None or acquisition <= buyer_limit + MONEY_TOLERANCE
    available = resale * (1 - resale_rate) - required_profit - acquisition * (1 + price_rate)
    rehab_limit = available - fixed_costs
    holding_limit = available - repair - (fixed_costs - carry)
    combined_gap = max(0, repair + fixed_costs - available)
    price_valid = price >= MIN_SELLER_PRICE and satisfies_price_cap
    if buyer_limit is not None:
        actual_fee = net + terms.own_cost if net is not None else None
        criteria["buyer_discount"] = criterion(price + actual_fee if actual_fee is not None else None,
                                               buyer_limit, maximum=True)
    threshold("max_rehab", rehab_limit / multiplier if not fixed_fee_shortfall and price_valid and rehab_limit >= 0 else None)
    threshold("max_holding", holding_limit / multiplier if not fixed_fee_shortfall and price_valid and holding_limit >= 0 else None)
    threshold("rehab_savings", max(0, repair - rehab_limit) / multiplier if thresholds["max_rehab"]["value"] is not None else None)
    threshold("holding_savings", max(0, carry - holding_limit) / multiplier if thresholds["max_holding"]["value"] is not None else None)
    threshold("combined_expense_savings", combined_gap / multiplier if not fixed_fee_shortfall and price_valid and combined_gap <= repair + carry else None)
    fixed_project = acquisition * (1 + price_rate) + repair + fixed_costs
    minimum_resale = max(
        (fixed_project + terms.minimum_investor_profit) / (1 - resale_rate),
        fixed_project / (1 - resale_rate - terms.investor_margin),
    )
    threshold("min_resale", minimum_resale if not fixed_fee_shortfall and price_valid and 0 < minimum_resale <= 100_000_000 else None)

    # Screen the current band first, then prefer the smallest plausible lever.
    # The residual feasibility check only evaluates price, rehab and carry at
    # their mathematical lower bounds. It does not assume terms are available.
    achieved = price_valid and all(item["status"] == "satisfied" for item in criteria.values())
    income_gap = criteria["net_income"]["shortfall"] or 0
    discount_pct = thresholds["seller_discount_pct"]["value"]
    saving_fraction = combined_gap / (repair + carry) if repair + carry else math.inf
    modest_discount = discount_pct is not None and 0 < discount_pct <= MODEST_DISCOUNT_PCT
    modest_savings = thresholds["combined_expense_savings"]["value"] is not None and 0 < saving_fraction <= MODEST_SAVINGS_FRACTION
    near = (not achieved and price_valid and terms.target_fee > 0 and
            0 < income_gap <= terms.target_fee * NEAR_TARGET_FRACTION and
            criteria["investor_profit"]["status"] == "satisfied")
    zero_cost_ceiling = buyer_ceiling(resale, 0, fixed_costs - carry, price_rate, resale_rate,
                                     terms.investor_margin, terms.minimum_investor_profit,
                                     floor_at_zero=False)
    if buyer_limit is not None:
        zero_cost_ceiling = min(zero_cost_ceiling, buyer_limit)
    salvageable = not fixed_fee_shortfall and zero_cost_ceiling >= MIN_SELLER_PRICE + fee
    characteristics = [label for applies, label in (
        (near, "Near target"), (modest_discount, "Negotiation opportunity"),
        (modest_savings, "Cost-sensitive opportunity"), (not achieved and salvageable, "Potentially salvageable"),
    ) if applies]
    if achieved:
        classification, action = "Target achieved provisionally", "Verify resale evidence and property condition."
    elif near:
        classification, action = "Near target", "Verify transaction costs and the smallest required adjustment."
    elif modest_discount:
        classification, action = "Negotiation opportunity", "Confirm asking price and seller flexibility."
    elif modest_savings:
        classification, action = "Cost-sensitive opportunity", "Obtain independent repair and holding estimates."
    elif salvageable:
        classification, action = "Significant restructuring required", "Validate whether combined price and cost changes are realistic."
    else:
        classification, action = "Not financially viable under evaluated scenarios", "Recheck assignment terms and resale evidence before proceeding."
    adjustments = [1] if salvageable else []
    if discount_pct is not None:
        adjustments.append(discount_pct / 100)
    if thresholds["combined_expense_savings"]["value"] is not None:
        adjustments.append(0 if combined_gap == 0 else saving_fraction)
    flexibility = 100 if achieved else round(100 * (1 - min(adjustments))) if adjustments else 0
    return {"criteria": criteria, "thresholds": thresholds, "classification": classification,
            "characteristics": characteristics, "flexibility": flexibility, "next_action": action, "target": terms.target_fee}


def solve_case(asking, case: UnderwritingCase, terms: UnderwritingTerms, repair, *, finance_stress=1,
               negotiation_terms=None, buyer_limit=None):
    resale = case.resale_value
    price = asking if case.seller_price is None else case.seller_price
    months = case.holding_months or terms.holding_months
    detailed = terms.mode == "detailed"
    if detailed:
        holding = {key: getattr(terms, f"monthly_{key}") * months for key in ("taxes", "insurance", "utilities", "other")}
        resale_rates = {"closing": terms.resale_closing_rate, "commission": terms.commission_rate}
    else:
        holding = {"bundled_holding_and_financing": terms.bundled_holding * months / terms.holding_months * finance_stress}
        resale_rates = {"bundled_disposition": terms.bundled_resale_rate}
    original_carry = sum(holding.values())
    savings = min(original_carry, case.holding_savings)
    if savings and original_carry:
        holding = {key: value * (1 - savings / original_carry) for key, value in holding.items()}

    loan_fraction = terms.loan_fraction if detailed else 0
    interest_rate = terms.annual_interest_rate * finance_stress
    # The loan stays at its initial balance through the hold. Finance a share of
    # the end buyer's acquisition only, keeping the price ceiling linear.
    interest_per_dollar = FinancingAnalysisService.interest_only_interest(loan_fraction, interest_rate, months)
    points_per_dollar = loan_fraction * terms.points_rate * finance_stress
    origination = terms.origination_fee * finance_stress if loan_fraction else 0
    closing_fixed = terms.purchase_closing_fixed if detailed else 0
    resale_fixed = terms.resale_other if detailed else 0
    resale_rate = sum(resale_rates.values())
    carry = sum(holding.values())
    fixed_costs = carry + origination + closing_fixed + resale_fixed
    price_cost_rate = terms.buy_rate + interest_per_dollar + points_per_dollar

    multiplier = 1 + terms.buyer_contingency_rate
    investor_maximum = buyer_ceiling(resale, repair * multiplier, fixed_costs * multiplier, price_cost_rate * multiplier, resale_rate * multiplier,
                            terms.investor_margin, terms.minimum_investor_profit) if resale is not None else None
    maximum = (min(investor_maximum, buyer_limit)
               if investor_maximum is not None and buyer_limit is not None else investor_maximum)
    seller_max = seller_ceiling(maximum, terms.own_cost, terms.target_fee, terms.assignment_fee) if maximum is not None else None
    spread_capacity = maximum - price if maximum is not None else None
    assignment = terms.assignment_fee
    if assignment is None and spread_capacity is not None:
        assignment = max(0, spread_capacity)
    buyer_price = price + assignment if assignment is not None else None
    net_wholesale = assignment - terms.own_cost if assignment is not None else None
    required_profit = max(terms.minimum_investor_profit, resale * terms.investor_margin) if resale is not None else None
    disposition = {key: (resale * rate if resale is not None else None) for key, rate in resale_rates.items()}
    if detailed:
        disposition["other"] = resale_fixed

    purchase_closing = principal = interest = points = project_cost = profit = roi = break_even = buyer_cash = buyer_cash_due = contingency_basis = contingency_cost = None
    if buyer_price is not None:
        principal = buyer_price * loan_fraction
        interest = buyer_price * interest_per_dollar
        points = buyer_price * points_per_dollar
        purchase_closing = buyer_price * terms.buy_rate + closing_fixed
        upfront = buyer_price - principal + purchase_closing + origination + points
        buyer_cash_due = max(0, upfront - terms.buyer_earnest)
        buyer_cash = max(terms.buyer_earnest, upfront + repair + carry + interest)
        fixed_project = buyer_price + purchase_closing + repair + carry + interest + points + origination + resale_fixed
        break_even = (buyer_price + (fixed_project - buyer_price) * multiplier) / (1 - resale_rate * multiplier)
        if resale is not None:
            contingency_basis = fixed_project - buyer_price + resale * resale_rate
            contingency_cost = contingency_basis * terms.buyer_contingency_rate
            buyer_cash = max(terms.buyer_earnest, upfront + repair + carry + interest + contingency_cost)
            project_cost = fixed_project + resale * resale_rate + contingency_cost
            profit = resale - project_cost
            roi = finite_percent(profit, project_cost)
        elif terms.buyer_contingency_rate > 0:
            # Reserve includes resale-dependent costs. Do not expose an apparently
            # complete peak cash estimate before resale value is known.
            buyer_cash = None
    break_even_purchase = buyer_ceiling(resale, repair * multiplier, fixed_costs * multiplier, price_cost_rate * multiplier, resale_rate * multiplier, 0) if resale is not None else None
    capacity_net = spread_capacity - terms.own_cost if spread_capacity is not None else None
    safe_max = min(asking, seller_max) if seller_max is not None else None
    negotiation = None
    if safe_max and negotiation_terms:
        low, recommended, high = offer_range(safe_max, *negotiation_terms)
        if high > 0:
            negotiation = {"low": low, "recommended": recommended, "high": high}
    warnings = []
    if resale is None:
        warnings.append("Resale value is missing. Enter a manual assumption to estimate purchase limits.")
    if buyer_price is not None and investor_maximum is not None and buyer_price > investor_maximum + .005:
        warnings.append("The buyer acquisition price exceeds the modeled investor ceiling.")
    if buyer_price is not None and buyer_limit is not None and buyer_price > buyer_limit + MONEY_TOLERANCE:
        warnings.append("The buyer acquisition price exceeds the selected below-asking discount ceiling.")
    if terms.assignment_fee is not None and terms.assignment_fee < terms.own_cost + terms.target_fee:
        warnings.append("The fixed assignment fee falls short of the desired net wholesale income.")
    if terms.buyer_earnest and buyer_price is not None and buyer_cash_due == 0:
        warnings.append("Confirm the lender’s treatment of any deposit credit exceeding cash due at closing.")
    if case.holding_savings > original_carry:
        warnings.append("Hypothetical holding savings were capped at modeled holding expenses.")

    return {
        "valuation_basis": case.valuation_basis,
        "resale_value": resale,
        "asking_price": asking,
        "negotiated_purchase_price": price,
        "buyer_acquisition_price": buyer_price,
        "assignment_fee": assignment,
        "gross_assignment_spread": assignment,
        "spread_at_buyer_ceiling": spread_capacity,
        "net_wholesale_income": net_wholesale,
        "net_at_buyer_ceiling": capacity_net,
        "net_at_buyer_ceiling_margin_pct": finite_percent(capacity_net, price),
        "investor_required_profit": required_profit,
        "buyer_ceiling": maximum,
        "investor_buyer_ceiling": investor_maximum,
        "buyer_closing_at_ceiling": maximum * terms.buy_rate + closing_fixed if maximum is not None else None,
        "max_seller_offer": seller_max,
        "negotiation_range": negotiation,
        "required_discount": max(0, asking - seller_max) if seller_max is not None else None,
        "required_discount_pct": max(0, asking - seller_max) / asking * 100 if seller_max is not None else None,
        "investor_net_profit": profit,
        "investor_roi_pct": roi,
        "break_even_resale": break_even,
        "break_even_buyer_price": break_even_purchase,
        "break_even_seller_price": seller_ceiling(maximum, terms.own_cost, 0, terms.assignment_fee) if maximum is not None else None,
        "buyer_project_cost": project_cost,
        "buyer_contingency_rate": terms.buyer_contingency_rate,
        "buyer_contingency_basis": contingency_basis,
        "buyer_contingency_cost": contingency_cost,
        "buyer_contingency_at_ceiling": (repair + fixed_costs + maximum * price_cost_rate + resale * resale_rate) * terms.buyer_contingency_rate if maximum is not None and resale is not None else None,
        "holding_months": months,
        "renovation_months": terms.renovation_months,
        "acquisition": {"buyer_purchase_closing": purchase_closing,
                        "buyer_closing_percentage_cost": buyer_price * terms.buy_rate if buyer_price is not None else None,
                        "buyer_closing_fixed_cost": closing_fixed, "wholesaler_expenses": terms.own_cost},
        "rehab_cost": repair,
        "holding": holding,
        "holding_savings_applied": savings,
        "optimization": optimization_diagnostics(price, resale, repair, carry, fixed_costs, price_cost_rate,
                                                 resale_rate, terms, net_wholesale, profit, required_profit, buyer_limit),
        "financing": {"interest": interest if detailed else None, "points": points if detailed else None,
                      "origination": origination if detailed else None, "principal": principal if detailed else None},
        "disposition": disposition,
        "cash": {"wholesaler_earnest": terms.wholesaler_earnest, "buyer_earnest": terms.buyer_earnest,
                 "wholesaler_upfront": terms.own_cost + terms.wholesaler_earnest,
                 "buyer_cash_due_at_closing": buyer_cash_due, "buyer_peak_cash_before_resale": buyer_cash},
        "warnings": warnings,
    }


def evaluate_strategy_case(asking, case, terms, repair, strategy: WholesaleStrategy | None = None,
                           reference: ListingReference | None = None, *, today=None, **options):
    """Apply transaction constraints to the shared cost solver and price a candidate contract."""
    if strategy is None or strategy.mode == "investor_value":
        outcome = solve_case(asking, case, terms, repair, **options)
        outcome["strategy"] = {"mode": "investor_value", "legacy": strategy is None}
        return outcome

    configured_discount = asking * strategy.buyer_discount / 100 if strategy.buyer_discount_unit == "percent" else strategy.buyer_discount
    required_discount = max(MIN_SELLER_PRICE, configured_discount)
    buyer_limit = max(0, math.floor((asking - required_discount + MONEY_TOLERANCE) * 100) / 100)
    outcome = solve_case(asking, case, terms, repair, buyer_limit=buyer_limit, **options)
    investor_maximum = outcome["investor_buyer_ceiling"]
    exact_limit = (outcome["optimization"]["thresholds"] or {}).get("max_seller_price", {}).get("value")
    seller_max = math.floor((exact_limit + MONEY_TOLERANCE) * 100) / 100 if exact_limit is not None else None
    seller_discount = asking - seller_max if seller_max is not None else None
    seller_discount_pct = finite_percent(seller_discount, asking)
    preferred_floor = max(MIN_SELLER_PRICE, math.ceil((asking * (1 - strategy.max_seller_discount_rate) - MONEY_TOLERANCE) * 100) / 100)
    fee = terms.assignment_fee if terms.assignment_fee is not None else terms.target_fee + terms.own_cost
    fixed_fee_shortfall = fee < terms.target_fee + terms.own_cost
    ceiling_impossible = buyer_limit < fee + MIN_SELLER_PRICE - MONEY_TOLERANCE
    observed = reference.last_seen_on if reference else None
    age = ((today or date.today()) - observed).days if observed else None
    reference_status = ("invalid" if reference and reference.invalid_timestamp else "missing" if age is None else "invalid" if age < 0 else
                        "stale" if age > REFERENCE_MAX_AGE_DAYS else "recent_cached")
    binding = []
    if investor_maximum is None or buyer_limit <= investor_maximum + MONEY_TOLERANCE:
        binding.append("buyer_discount")
    if investor_maximum is not None and investor_maximum <= buyer_limit + MONEY_TOLERANCE:
        binding.append("investor_return")
    if fixed_fee_shortfall:
        binding.append("fixed_assignment_fee")
    proposed = None
    savings = None

    if seller_max is not None:
        candidate = solve_case(asking, case.model_copy(update={"seller_price": seller_max}),
                               terms.model_copy(update={"assignment_fee": fee}), repair, buyer_limit=buyer_limit, **options)
        proposed = {key: candidate[key] for key in (
            "negotiated_purchase_price", "buyer_acquisition_price", "assignment_fee",
            "net_wholesale_income", "investor_net_profit", "investor_roi_pct", "investor_required_profit",
        )}
        proposed["buyer_discount"] = asking - candidate["buyer_acquisition_price"]

    if fixed_fee_shortfall or ceiling_impossible:
        status = "Mathematically impossible under selected strategy"
    elif reference_status != "recent_cached" or investor_maximum is None:
        status = "Requires listing or valuation verification"
    elif seller_max is not None and seller_max >= preferred_floor:
        status = "Potential negotiation opportunity within configured constraints"
    else:
        # Check cost improvements at the preferred seller floor using the same
        # financing, profit, and wholesale constraints as the main result.
        preferred = solve_case(asking, case.model_copy(update={"seller_price": preferred_floor}), terms,
                               repair, buyer_limit=buyer_limit, **options)
        savings = preferred["optimization"]["thresholds"]["combined_expense_savings"]["value"]
        if savings is not None and savings > MONEY_TOLERANCE:
            status = "Requires verified cost improvements"
        elif seller_max is not None:
            status = "Negotiation exceeding preferred discount limits"
        else:
            status = "Significant financial restructuring required"

    outcome["strategy"] = {
        "mode": "listed_assignment", "legacy": False, "status": status, "binding_constraints": binding,
        "reference_asking_price": asking, "reference_source": reference.source if reference else None,
        "reference_last_seen_on": observed.isoformat() if observed else None, "reference_status": reference_status,
        "reference_last_seen_at": reference.last_seen_at.isoformat() if reference and reference.last_seen_at else None,
        "required_buyer_discount": required_discount, "buyer_discount_ceiling": buyer_limit,
        "max_buyer_acquisition_price": outcome["buyer_ceiling"], "investor_buyer_ceiling": investor_maximum,
        "max_seller_contract_price": seller_max, "required_seller_reduction": seller_discount,
        "required_seller_discount_pct": seller_discount_pct, "max_seller_discount_pct": strategy.max_seller_discount_rate * 100,
        "within_seller_preference": seller_max is not None and seller_max >= preferred_floor,
        "wholesaler_expenses": terms.own_cost, "target_net_income": terms.target_fee,
        "expense_savings_at_preferred_seller_price": savings, "proposed": proposed,
    }
    outcome["max_seller_offer"] = seller_max
    outcome["required_discount"] = seller_discount
    outcome["required_discount_pct"] = seller_discount_pct
    outcome["break_even_seller_price"] = (outcome["optimization"]["thresholds"] or {}).get(
        "break_even_seller_price", {}).get("value")
    return outcome


def analyze_wholesale(data: WholesaleUnderwritingInput) -> dict:
    from app.services.repair_cost_service import RepairCostService

    rehab = RepairCostService.price_scenario(data.repair_scope) if data.repair_scope else None
    bundled = bundled_rehab(data.rehab_allowance)
    settings = get_settings()
    negotiation_terms = settings.OFFER_NEGOTIATION_BUFFER_PERCENTAGE, settings.OFFER_ROUNDING_INCREMENT
    results = {}
    for name, band in SCENARIOS.items():
        case = getattr(data.scenarios, name)
        repair = case.repair_override
        if repair is None:
            repair = rehab["totals"][band] if rehab else bundled[name]
        results[name] = evaluate_strategy_case(data.asking_price, case, data.terms, repair, data.strategy,
                                               data.listing_reference, negotiation_terms=negotiation_terms)
        results[name]["rehab_basis"] = ("manual_override" if case.repair_override is not None else
                                        "itemized_scope" if rehab else "bundled_assumption")

    central = data.scenarios.central
    baseline = results["central"]
    price, repair, value, months = (baseline[key] for key in ("negotiated_purchase_price", "rehab_cost", "resale_value", "holding_months"))
    stresses = [
        ("Market value −10%", {"resale_value": value * .9} if value is not None else {}, repair, 1),
        ("Rehab cost +20%", {}, repair * 1.2, 1),
        ("Negotiated seller price −10%", {"seller_price": price * .9}, repair, 1),
        ("Holding duration +2 months", {"holding_months": months + 2}, repair, 1),
        ("Financing costs +20%" if data.terms.mode == "detailed" else "Bundled holding / finance +20%", {}, repair, 1.2),
    ]
    sensitivity = []
    for label, changes, stressed_repair, multiplier in stresses:
        stressed = evaluate_strategy_case(data.asking_price, central.model_copy(update=changes), data.terms, stressed_repair,
                                          data.strategy, data.listing_reference, finance_stress=multiplier)
        sensitivity.append({"label": label, **{key: stressed[key] for key in
                            ("net_wholesale_income", "net_at_buyer_ceiling", "investor_net_profit", "max_seller_offer")}})

    return {"scenarios": results, "rehab": rehab, "sensitivity": sensitivity, "formulas": FORMULAS,
            "verified_arv": None, "arv_verification_status": "unverified", "condition": "unknown"}
