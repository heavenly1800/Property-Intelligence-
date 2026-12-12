from datetime import date
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, model_validator

from app.schemas.wholesale_repair import Amount, Rate


class WholesaleStrategy(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["listed_assignment", "investor_value"] = "investor_value"
    buyer_discount_unit: Literal["percent", "dollars"] = "percent"
    buyer_discount: Amount = 5
    max_seller_discount_rate: Rate = .25

    @model_validator(mode="after")
    def valid_buyer_discount(self):
        if self.mode == "listed_assignment" and self.buyer_discount_unit == "percent" and self.buyer_discount >= 100:
            raise ValueError("Buyer discount percentage must be below 100.")
        return self


class ListingReference(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: Literal["cached_listing"] = "cached_listing"
    last_seen_on: date | None = None
    last_seen_at: AwareDatetime | None = None
    invalid_timestamp: bool = False
