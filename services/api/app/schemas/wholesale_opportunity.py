"""Validated requests for scanner results and organization-scoped CRM saves."""

from datetime import date, datetime, timezone
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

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


# Stored inside the existing versioned underwriting JSON snapshot; no schema migration.
ResearchTopic = Literal[
    "Listing identity and status", "Full purchase price", "Transaction type",
    "Parcel and assessor information", "Ownership and seller authority", "Property characteristics",
    "Comparable sales", "Property condition", "Seller motivation evidence", "Contract assignability",
    "Other acquisition restrictions", "Title and liens", "Comparable renovation condition",
    "Property inspection", "Rehabilitation scope", "Transaction expenses", "Wholesaling requirements",
    "End buyer suitability",
]
ResearchStatus = Literal["Unknown", "Unverified", "Provisionally supported", "Verified by user",
                         "Conflicting evidence", "Not applicable"]


class ResearchEntry(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: ResearchStatus
    finding: Annotated[str, StringConstraints(max_length=300)]
    reference: Annotated[str, StringConstraints(max_length=250)]
    # Optional for historical saved records. A missing date never becomes today's date.
    reviewed_on: date | None = None

    @field_validator("reviewed_on", mode="before")
    @classmethod
    def checked_date(cls, value):
        if value is None:
            return None
        if not isinstance(value, str) or len(value) != 10:
            raise ValueError("Review date must be a YYYY-MM-DD calendar date.")
        try:
            day = date.fromisoformat(value)
        except ValueError:
            raise ValueError("Review date must be a valid calendar date.") from None
        if day.isoformat() != value or day > datetime.now(timezone.utc).date():
            raise ValueError("Review date cannot be invalid or in the future.")
        return day


ResearchDraft = Annotated[dict[ResearchTopic, ResearchEntry], Field(max_length=18)]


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
    research: ResearchDraft | None = None
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=4000)] = ""


class UpdateOpportunityInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expected_version: Annotated[int, Field(ge=1, lt=2_147_483_647, strict=True)]
    underwriting: WholesaleUnderwritingInput
    checklist: list[DiligenceItem] = Field(default_factory=list, max_length=9)
    research: ResearchDraft | None = None
