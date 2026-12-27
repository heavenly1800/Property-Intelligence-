"""Optional, explicitly requested seller-offer wording. Never sends or saves outreach."""
import re

from fastapi import APIRouter, HTTPException, Response
from openai import AsyncOpenAI
from pydantic import BaseModel, ConfigDict, Field, StrictBool, ValidationError, field_validator

from app.core.auth import require_permission
from app.core.resilience import rate_limiter
from app.core.settings import get_settings

router = APIRouter(prefix="/seller-proposal", tags=["Seller Proposal"])

# This is the entire prompt. No property or contact data or user draft text is sent.
PROMPT = """Draft generic, concise, friendly starter wording for a nonbinding real estate purchase discussion.
There is NO known specific property, seller identity, price, funding, agreed closing date, deposit,
inspection period, or legal jurisdiction. Leave all such details unspecified, and do not invent facts.
Timing must remain mutually agreed; inspection and relevant sale/title checks must be conditional.
Assignment should only invite discussion if applicable and permitted, with necessary consent and
disclosures to be confirmed. Additional terms should be empty unless a neutral subject for discussion
is useful. The message must be a short invitation to discuss terms; no pressure or promises.
Do not include numbers, money, deadlines, legal assertions, binding commitments, signature text,
or any claim of cash, financing, seller agreement, availability or inspection findings. Format as
the requested fields only; do not add greetings, salutations, property identifiers, or pricing.
This is optional editable wording, not a contract or legal advice."""


class DraftRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirmed: StrictBool


class DraftOutput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    timing: str = Field(max_length=180)
    inspection: str = Field(max_length=500)
    assignment: str = Field(max_length=500)
    other: str = Field(max_length=750)
    message: str = Field(max_length=1000)

    @field_validator("timing", "inspection", "assignment", "other", "message")
    @classmethod
    def validate_wording(cls, value: str) -> str:
        # Generic starter wording cannot contain numeric terms or money. The user
        # can enter chosen prices separately in the local form after review.
        if re.search(r"[0-9$%\x00-\x08\x0b\x0c\x0e-\x1f]", value):
            raise ValueError("Draft wording must not contain numeric terms or control characters.")
        return value.strip()


def ai_available(settings) -> bool:
    return bool(settings.AI_SELLER_PROPOSAL_ENABLED and settings.OPENAI_API_KEY.strip())


@router.get("/ai-availability")
def availability(response: Response):
    require_permission("offer.manage")
    response.headers["Cache-Control"] = "private, no-store"
    return {"enabled": ai_available(get_settings())}


@router.post("/ai-draft", response_model=DraftOutput)
async def generate_draft(data: DraftRequest, response: Response):
    ctx = require_permission("offer.manage")
    if not ctx.organization_id:
        raise HTTPException(403, "Select a workspace before drafting an offer.")
    if not data.confirmed:
        raise HTTPException(400, "Confirm the AI drafting request first.")
    settings = get_settings()
    if not ai_available(settings):
        raise HTTPException(503, "AI drafting is not enabled. Use the free suggested wording instead.")
    response.headers["Cache-Control"] = "private, no-store"
    # Deliberately tight process-local limits, even if general rate limiting is disabled.
    # Not a billing quota; the separate server-side flag defaults off.
    rate_limiter.check(f"seller-proposal-ai-user:{ctx.organization_id}:{ctx.user_id}", 3, 600)
    rate_limiter.check(f"seller-proposal-ai-workspace:{ctx.organization_id}", 10, 3600)
    rate_limiter.check("seller-proposal-ai-global", 20, 3600)
    try:
        async with AsyncOpenAI(api_key=settings.OPENAI_API_KEY, timeout=30, max_retries=0) as client:
            result = await client.responses.parse(
                model=settings.OPENAI_VISION_MODEL,
                input=[{"role": "user", "content": PROMPT}],
                text_format=DraftOutput,
                max_output_tokens=1800,
                store=False,
            )
        if result.output_parsed is None:
            raise ValueError("No structured wording returned")
        return DraftOutput.model_validate(result.output_parsed.model_dump())
    except (ValidationError, ValueError):
        raise HTTPException(502, "AI returned unsuitable wording. Use the free draft instead.") from None
    except Exception:
        raise HTTPException(502, "AI drafting is temporarily unavailable. Use the free draft instead.") from None
