"""Assumption-only inputs for wholesale analysis. Monetary values are USD."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.wholesale_repair import Amount, Rate, RepairScope
from app.schemas.wholesale_strategy import ListingReference, WholesaleStrategy

Months = Annotated[int, Field(ge=1, le=120, strict=True)]
PositiveAmount = Annotated[float, Field(gt=0, le=100_000_000, allow_inf_nan=False, strict=True)]


class UnderwritingTerms(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["simple", "detailed"] = "simple"
    holding_months: Months = 6
    renovation_months: Months = 3
    bundled_holding: Amount = 12_000
    bundled_resale_rate: Rate = .07
    buy_rate: Rate = .02
    investor_margin: Rate = .15
    minimum_investor_profit: Amount = 0
    own_cost: Amount = 0
    # Missing on older stored assumptions: preserve legacy underwriting without a new reserve.
    buyer_contingency_rate: Rate = 0
    target_fee: Amount = 10_000
    assignment_fee: Amount | None = None
    wholesaler_earnest: Amount = 0
    buyer_earnest: Amount = 0

    purchase_closing_fixed: Amount = 0
    monthly_taxes: Amount = 0
    monthly_insurance: Amount = 0
    monthly_utilities: Amount = 0
    monthly_other: Amount = 0
    loan_fraction: Rate = 0
    annual_interest_rate: Rate = 0
    points_rate: Rate = 0
    origination_fee: Amount = 0
    resale_closing_rate: Rate = .02
    commission_rate: Rate = .05
    resale_other: Amount = 0

    @model_validator(mode="after")
    def valid_rates(self):
        resale_rate = self.bundled_resale_rate if self.mode == "simple" else self.resale_closing_rate + self.commission_rate
        if resale_rate * (1 + self.buyer_contingency_rate) + self.investor_margin >= 1:
            raise ValueError("Active resale rates including contingency plus investor margin must be below 100%")
        return self


class UnderwritingCase(BaseModel):
    model_config = ConfigDict(extra="forbid")

    resale_value: PositiveAmount | None = None
    valuation_basis: Literal["market_value_proxy", "manual_assumption"] = "market_value_proxy"
    seller_price: Amount | None = None
    repair_override: Amount | None = None
    holding_months: Months | None = None
    holding_savings: Amount = 0


class UnderwritingScenarios(BaseModel):
    model_config = ConfigDict(extra="forbid")

    conservative: UnderwritingCase
    central: UnderwritingCase
    optimistic: UnderwritingCase


class WholesaleUnderwritingInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    asking_price: PositiveAmount
    rehab_allowance: Amount = 35_000
    terms: UnderwritingTerms = Field(default_factory=UnderwritingTerms)
    scenarios: UnderwritingScenarios
    repair_scope: RepairScope | None = None
    strategy: WholesaleStrategy | None = None
    listing_reference: ListingReference | None = None

    @model_validator(mode="after")
    def valid_durations(self):
        for case in (self.scenarios.conservative, self.scenarios.central, self.scenarios.optimistic):
            if self.terms.renovation_months > (case.holding_months or self.terms.holding_months):
                raise ValueError("Renovation duration must fit within every holding scenario")
        return self
