import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi import HTTPException, Response
from pydantic import ValidationError

from app.routers.seller_proposal import (
    PROMPT, DraftOutput, DraftRequest, availability, generate_draft,
)


class SellerProposalDraftTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.permission = patch("app.routers.seller_proposal.require_permission", return_value=SimpleNamespace(
            organization_id="org-a", user_id="user-a"))
        self.require = self.permission.start()
        self.addCleanup(self.permission.stop)
        self.settings_patch = patch("app.routers.seller_proposal.get_settings", return_value=SimpleNamespace(
            AI_SELLER_PROPOSAL_ENABLED=False, OPENAI_API_KEY="unused-test-key", OPENAI_VISION_MODEL="mock-model"))
        self.settings = self.settings_patch.start().return_value
        self.addCleanup(self.settings_patch.stop)
        self.limiter = patch("app.routers.seller_proposal.rate_limiter")
        self.rate = self.limiter.start()
        self.addCleanup(self.limiter.stop)
        self.client_patch = patch("app.routers.seller_proposal.AsyncOpenAI")
        self.factory = self.client_patch.start()
        self.addCleanup(self.client_patch.stop)

    async def test_disabled_by_default_and_no_provider_use(self):
        response = Response()
        self.assertEqual(availability(response), {"enabled": False})
        self.assertEqual(response.headers["Cache-Control"], "private, no-store")
        with self.assertRaises(HTTPException) as error:
            await generate_draft(DraftRequest(confirmed=True), Response())
        self.assertEqual(error.exception.status_code, 503)
        self.factory.assert_not_called()
        self.rate.check.assert_not_called()

    async def test_unauthorized_and_unconfirmed_fail_before_provider(self):
        self.settings.AI_SELLER_PROPOSAL_ENABLED = True
        with self.assertRaises(HTTPException) as error:
            await generate_draft(DraftRequest(confirmed=False), Response())
        self.assertEqual(error.exception.status_code, 400)
        self.require.side_effect = HTTPException(403)
        with self.assertRaises(HTTPException) as error:
            await generate_draft(DraftRequest(confirmed=True), Response())
        self.assertEqual(error.exception.status_code, 403)
        self.require.assert_called_with("offer.manage")
        self.factory.assert_not_called()

    async def test_explicit_request_with_mock_provider_has_no_private_data_or_automatic_retry(self):
        self.settings.AI_SELLER_PROPOSAL_ENABLED = True
        self.assertEqual(availability(Response()), {"enabled": True})
        item = DraftOutput(timing="To be agreed.", inspection="Subject to inspection.",
                           assignment="If applicable, discuss consent.", other="", message="Open to a conversation?")
        client = MagicMock()
        client.responses.parse = AsyncMock(return_value=SimpleNamespace(output_parsed=item))
        self.factory.return_value.__aenter__ = AsyncMock(return_value=client)
        self.factory.return_value.__aexit__ = AsyncMock(return_value=None)
        response = Response()
        self.assertEqual(await generate_draft(DraftRequest(confirmed=True), response), item)
        self.factory.assert_called_once_with(api_key="unused-test-key", timeout=30, max_retries=0)
        self.assertEqual(self.rate.check.call_count, 3)
        call = client.responses.parse.call_args.kwargs
        self.assertEqual(call["input"], [{"role": "user", "content": PROMPT}])
        self.assertEqual(call["max_output_tokens"], 1800)
        self.assertFalse(call["store"])
        self.assertEqual(call["text_format"], DraftOutput)
        self.assertEqual(response.headers["Cache-Control"], "private, no-store")

    async def test_rate_limit_blocks_provider_call(self):
        self.settings.AI_SELLER_PROPOSAL_ENABLED = True
        self.rate.check.side_effect = HTTPException(429)
        with self.assertRaises(HTTPException) as error:
            await generate_draft(DraftRequest(confirmed=True), Response())
        self.assertEqual(error.exception.status_code, 429)
        self.factory.assert_not_called()

    def test_rejects_property_data_input_and_numeric_ai_terms(self):
        with self.assertRaises(ValidationError):
            DraftRequest.model_validate({"confirmed": True, "address": "123 Private St"})
        with self.assertRaises(ValidationError):
            DraftOutput(timing="Close in 30 days", inspection="", assignment="", other="", message="")


if __name__ == "__main__":
    unittest.main()
