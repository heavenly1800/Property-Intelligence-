"""Shared wholesale purchase ceilings, cash requirements, and scenario analysis."""

import math

from app.core.settings import get_settings
from app.schemas.wholesale_underwriting import UnderwritingCase, UnderwritingTerms, WholesaleUnderwritingInput
from app.services.financing_analysis_service import FinancingAnalysisService

SCENARIOS = {"conservative": "high", "central": "central", "optimistic": "low"}
FORMULAS = {
    "buyer_ceiling": "(Resale proceeds before price-dependent acquisition costs − rehab − fixed costs − required investor profit) ÷ (1 + buyer closing rate + interest and points per dollar of acquisition).",
    "seller_ceiling": "Buyer acquisition ceiling − wholesale transaction expenses − desired net wholesale income. A fixed assignment fee also caps the seller price.",
    "investor_return": "Investor net profit ÷ total project cost, including purchase, rehab, holding, financing expenses, and disposition.",
    "break_even_value": "Buyer costs before percentage-based resale charges ÷ (1 − percentage resale charges).",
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


def solve_case(asking, case: UnderwritingCase, terms: UnderwritingTerms, repair, *, finance_stress=1, negotiation_terms=None):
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

    maximum = buyer_ceiling(resale, repair, fixed_costs, price_cost_rate, resale_rate,
                            terms.investor_margin, terms.minimum_investor_profit) if resale is not None else None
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

    purchase_closing = principal = interest = points = project_cost = profit = roi = break_even = buyer_cash = buyer_cash_due = None
    if buyer_price is not None:
        principal = buyer_price * loan_fraction
        interest = buyer_price * interest_per_dollar
        points = buyer_price * points_per_dollar
        purchase_closing = buyer_price * terms.buy_rate + closing_fixed
        upfront = buyer_price - principal + purchase_closing + origination + points
        buyer_cash_due = max(0, upfront - terms.buyer_earnest)
        buyer_cash = max(terms.buyer_earnest, upfront + repair + carry + interest)
        fixed_project = buyer_price + purchase_closing + repair + carry + interest + points + origination + resale_fixed
        break_even = fixed_project / (1 - resale_rate)
        if resale is not None:
            project_cost = fixed_project + resale * resale_rate
            profit = resale - project_cost
            roi = finite_percent(profit, project_cost)
    break_even_purchase = buyer_ceiling(resale, repair, fixed_costs, price_cost_rate, resale_rate, 0) if resale is not None else None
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
    if buyer_price is not None and maximum is not None and buyer_price > maximum + .005:
        warnings.append("The buyer acquisition price exceeds the modeled investor ceiling.")
    if terms.assignment_fee is not None and terms.assignment_fee < terms.own_cost + terms.target_fee:
        warnings.append("The fixed assignment fee falls short of the desired net wholesale income.")
    if terms.buyer_earnest and buyer_price is not None and buyer_cash_due == 0:
        warnings.append("Confirm the lender’s treatment of any deposit credit exceeding cash due at closing.")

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
        "holding_months": months,
        "renovation_months": terms.renovation_months,
        "acquisition": {"buyer_purchase_closing": purchase_closing,
                        "buyer_closing_percentage_cost": buyer_price * terms.buy_rate if buyer_price is not None else None,
                        "buyer_closing_fixed_cost": closing_fixed, "wholesaler_expenses": terms.own_cost},
        "rehab_cost": repair,
        "holding": holding,
        "financing": {"interest": interest if detailed else None, "points": points if detailed else None,
                      "origination": origination if detailed else None, "principal": principal if detailed else None},
        "disposition": disposition,
        "cash": {"wholesaler_earnest": terms.wholesaler_earnest, "buyer_earnest": terms.buyer_earnest,
                 "wholesaler_upfront": terms.own_cost + terms.wholesaler_earnest,
                 "buyer_cash_due_at_closing": buyer_cash_due, "buyer_peak_cash_before_resale": buyer_cash},
        "warnings": warnings,
    }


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
        results[name] = solve_case(data.asking_price, case, data.terms, repair, negotiation_terms=negotiation_terms)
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
        stressed = solve_case(data.asking_price, central.model_copy(update=changes), data.terms, stressed_repair, finance_stress=multiplier)
        sensitivity.append({"label": label, **{key: stressed[key] for key in
                            ("net_wholesale_income", "net_at_buyer_ceiling", "investor_net_profit", "max_seller_offer")}})

    return {"scenarios": results, "rehab": rehab, "sensitivity": sensitivity, "formulas": FORMULAS,
            "verified_arv": None, "arv_verification_status": "unverified", "condition": "unknown"}
