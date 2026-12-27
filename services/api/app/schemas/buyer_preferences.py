"""Explicitly entered buyer criteria, not inferred buyer intent."""
from typing import Annotated, Literal
from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, StringConstraints, model_validator

ShortText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=150)]
State = Annotated[str, StringConstraints(pattern=r"^[A-Z]{2}$"), BeforeValidator(lambda value: value.strip().upper() if isinstance(value, str) else value)]
Money = Annotated[float, Field(ge=0, le=1_000_000_000, allow_inf_nan=False)]
PropertyType = Literal["single_family", "condo", "townhouse", "multifamily", "manufactured", "land", "commercial", "mixed_use", "other"]
Strategy = Literal["fix_and_flip", "buy_and_hold", "brrrr", "wholesale_assignment", "land_development", "new_construction", "owner_occupant", "other"]

class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")

class Market(StrictModel):
    state: State
    city: ShortText | None = None

class BuyerPreference(StrictModel):
    buyer_name: ShortText
    contact_details: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] | None = None
    source: Literal["buyer_opt_in", "authorized_user_entry"]
    preference_note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] | None = None
    min_price: Money | None = None
    max_price: Annotated[Money, Field(gt=0)]
    markets: list[Market] = Field(min_length=1, max_length=30)
    property_types: list[PropertyType] = Field(min_length=1, max_length=20)
    strategies: list[Strategy] = Field(min_length=1, max_length=20)
    active: bool = True

    @model_validator(mode="after")
    def validate_range(self):
        if self.min_price is not None and self.min_price > self.max_price:
            raise ValueError("Minimum price must not exceed maximum price.")
        return self

class BuyerPreferenceInput(BuyerPreference):
    permission_confirmed: Literal[True]

class MatchSubject(StrictModel):
    city: ShortText
    state: State
    property_type: PropertyType
    buyer_price: Annotated[Money, Field(gt=0)]
    strategy: Strategy
