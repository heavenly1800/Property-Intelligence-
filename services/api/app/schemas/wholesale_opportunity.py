"""Validated requests for scanner results and organization-scoped CRM saves."""

from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.schemas.wholesale_underwriting import WholesaleUnderwritingInput
from app.schemas.wholesale_strategy import WholesaleStrategy

City = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
State = Annotated[str, StringConstraints(strip_whitespace=True, to_upper=True, pattern=r"^[A-Za-z]{2}$")]
DiligenceItem = Literal[
    "Verify listing availability",
    "Verify ownership and title",
    "Review comparable sales",
    "Confirm comparable renovation condition",
    "Inspect property condition",
    "Verify rehabilitation scope",
    "Confirm transaction expenses",
    "Confirm applicable wholesaling and assignment requirements",
    "Identify an appropriate end buyer",
]


ProviderPropertyType = Literal["Single Family", "Condo", "Townhouse", "Manufactured", "Multi-Family", "Apartment", "Land"]
RESEARCH_PROPERTY_TYPES = frozenset({"Apartment", "Land"})


class ScanAssumptions(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    property_type: ProviderPropertyType = "Single Family"
    max_price: Annotated[float, Field(gt=0, le=100_000_000)] = 200_000
    repair: Annotated[float, Field(ge=0, le=100_000_000)] = 35_000
    auto_repair: bool = False
    repair_catalog_revision: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")] | None = None
    holding: Annotated[float, Field(ge=0, le=100_000_000)] = 12_000
    buy_rate: Annotated[float, Field(ge=0, le=1)] = .02
    resale_rate: Annotated[float, Field(ge=0, lt=1)] = .07
    investor_margin: Annotated[float, Field(ge=0, lt=1)] = .15
    own_cost: Annotated[float, Field(ge=0, le=100_000_000)] = 0
    buyer_contingency_rate: Annotated[float, Field(ge=0, le=1)] = 0
    target_fee: Annotated[float, Field(ge=0, le=100_000_000)] = 10_000
    strategy: WholesaleStrategy | None = None

    @model_validator(mode="after")
    def check_rates(self):
        if self.resale_rate * (1 + self.buyer_contingency_rate) + self.investor_margin >= 1:
            raise ValueError("Resale costs including contingency plus investor profit must be below 100%.")
        return self


class ScanInput(ScanAssumptions):
    allow_live: bool = False
    city: City
    state: State


class SaveOpportunityInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scanner_id: UUID
    city: City
    state: State
    assumptions: ScanAssumptions
    screened_at: AwareDatetime | None = None
    underwriting: WholesaleUnderwritingInput | None = None
    checklist: list[DiligenceItem] = Field(default_factory=list, max_length=9)
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=4000)] = ""


class UpdateOpportunityInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expected_version: Annotated[int, Field(ge=1, lt=2_147_483_647, strict=True)]
    underwriting: WholesaleUnderwritingInput
    checklist: list[DiligenceItem] = Field(default_factory=list, max_length=9)
