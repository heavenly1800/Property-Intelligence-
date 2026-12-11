"""Validated inputs for user-selected rehabilitation scope."""

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, model_validator

Amount = Annotated[float, Field(ge=0, le=100_000_000, allow_inf_nan=False, strict=True)]
Rate = Annotated[float, Field(ge=0, le=1, allow_inf_nan=False, strict=True)]
Label = Annotated[str, Field(min_length=1, max_length=120)]


class RepairAllowance(BaseModel):
    model_config = ConfigDict(extra="forbid")
    category: Label
    unit: Label
    quantity: Annotated[float, Field(ge=0, le=100_000, allow_inf_nan=False, strict=True)]
    unit_cost_low: Amount
    unit_cost_high: Amount
    minimum_low: Amount = 0
    minimum_high: Amount = 0
    override: Amount | None = None

    @model_validator(mode="after")
    def ordered_costs(self):
        if self.unit_cost_low > self.unit_cost_high or self.minimum_low > self.minimum_high:
            raise ValueError("High repair allowances must be at least the low allowances")
        return self


class RepairScope(BaseModel):
    model_config = ConfigDict(extra="forbid")
    profile_name: Label | None = None
    contingency_rate: Rate = 0
    items: list[RepairAllowance] = Field(min_length=1, max_length=30)
