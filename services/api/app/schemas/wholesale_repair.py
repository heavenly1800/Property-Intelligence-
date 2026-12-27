"""Validated inputs for user-selected rehabilitation scope."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

Amount = Annotated[float, Field(ge=0, le=100_000_000, allow_inf_nan=False, strict=True)]
Rate = Annotated[float, Field(ge=0, le=1, allow_inf_nan=False, strict=True)]
Label = Annotated[str, Field(min_length=1, max_length=120)]


RepairSource = Literal[
    "manual_estimate", "regional_allowance", "contractor_quote",
    "prior_actual_reference", "template_reference",
]


class MaterialLaborRates(BaseModel):
    """Optional user-entered per-unit split; combined catalog rates stay unsplit."""
    model_config = ConfigDict(extra="forbid")
    material_low: Amount
    material_high: Amount
    labor_low: Amount
    labor_high: Amount

    @model_validator(mode="after")
    def ordered_ranges(self):
        if self.material_low > self.material_high or self.labor_low > self.labor_high:
            raise ValueError("Material and labor high allowances must be at least their low allowances")
        return self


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
    # Optional provenance is part of the saved assumption, not verified evidence.
    source_kind: RepairSource | None = None
    source_detail: Annotated[str, Field(max_length=240)] | None = None
    material_labor: MaterialLaborRates | None = None

    @model_validator(mode="after")
    def ordered_costs(self):
        if self.unit_cost_low > self.unit_cost_high or self.minimum_low > self.minimum_high:
            raise ValueError("High repair allowances must be at least the low allowances")
        if self.material_labor is not None:
            if self.source_kind == "regional_allowance":
                raise ValueError("Combined regional allowances do not establish a material/labor split")
            split = self.material_labor
            if (abs(self.unit_cost_low - (split.material_low + split.labor_low)) > .005
                    or abs(self.unit_cost_high - (split.material_high + split.labor_high)) > .005):
                raise ValueError("Combined unit allowance must match the material and labor split")
        return self


class RepairScope(BaseModel):
    model_config = ConfigDict(extra="forbid")
    profile_name: Label | None = None
    contingency_rate: Rate = 0
    items: list[RepairAllowance] = Field(min_length=1, max_length=30)

    @model_validator(mode="after")
    def bounded_budget(self):
        high = round(sum(
            round(item.override if item.override is not None else
                  max(item.minimum_high, item.quantity * item.unit_cost_high) if item.quantity else 0, 2)
            for item in self.items
        ), 2)
        if round(high + round(high * self.contingency_rate, 2), 2) > 100_000_000:
            raise ValueError("Total repair budget exceeds the supported amount")
        return self
