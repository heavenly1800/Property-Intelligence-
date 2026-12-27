from uuid import UUID
from pydantic import BaseModel, Field, AwareDatetime, ConfigDict, model_validator

class PipelineTaskInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    title: str = Field(min_length=1, max_length=200)
    due_at: AwareDatetime
    reminder_at: AwareDatetime | None = None
    assigned_to: UUID | None = None

    @model_validator(mode="after")
    def check_reminder(self):
        if self.reminder_at is not None and self.reminder_at >= self.due_at:
            raise ValueError("Reminder must be before the task due date.")
        return self
