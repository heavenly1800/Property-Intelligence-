import unittest
from contextlib import contextmanager
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, call, patch
from urllib.parse import quote

from fastapi import HTTPException, Response, UploadFile
from PIL import Image
from starlette.datastructures import Headers

from app.core import auth
from app.core.settings import get_settings
from app.infrastructure.database.property_media_repository import PropertyMediaRepository
from app.routers import media as routes
from app.services.property_media_service import PropertyMediaService

ORG = "11111111-1111-1111-1111-111111111111"
OTHER_ORG = "22222222-2222-2222-2222-222222222222"
PROPERTY = "PROP-001"
MEDIA = "33333333-3333-3333-3333-333333333333"
OTHER_MEDIA = "44444444-4444-4444-4444-444444444444"


def photo_bytes(fmt="PNG"):
    result = BytesIO()
    Image.new("RGB", (4, 4), "green").save(result, format=fmt)
    return result.getvalue()


def photo(content=None, mime="image/png", filename="photo.png"):
    return UploadFile(BytesIO(photo_bytes() if content is None else content), filename=filename,
                      headers=Headers({"content-type": mime}))


def private_row(**changes):
    row = {
        "organization_id": ORG,
        "property_id": PROPERTY,
        "media_id": MEDIA,
        "storage_path": PropertyMediaService._private_path(ORG, PROPERTY, MEDIA, "image/png"),
        "media_type": "image/png",
        "public_url": "https://public.example.invalid/never-return",
        "is_primary": True,
        "sort_order": 0,
    }
    return {**row, **changes}


def signed_url(bucket, path, ttl):
    return {"signedURL": f"{get_settings().SUPABASE_URL.rstrip('/')}/storage/v1/object/sign/{bucket}/{quote(path, safe='/')}?token=fake-test-signature"}


@contextmanager
def auth_context(role="owner", org=ORG):
    token = auth._context.set(auth.RequestContext("fixture-user", org, role, "fixture-membership"))
    try:
        yield
    finally:
        auth._context.reset(token)


class MediaRepositorySecurityTest(unittest.TestCase):
    def client(self, rows):
        query = MagicMock()
        for method in ("select", "eq", "neq", "order", "limit", "update", "insert", "delete"):
            getattr(query, method).return_value = query
        query.execute.return_value.data = rows
        database = MagicMock()
        database.table.return_value = query
        return database, query

    def test_property_permission_and_membership_checked_before_photo_storage(self):
        database, query = self.client([{"property_id": PROPERTY, "organization_id": ORG}])
        with auth_context("viewer"), patch("app.infrastructure.database.property_media_repository.request_supabase", return_value=database):
            self.assertEqual(PropertyMediaRepository.require_property(PROPERTY).organization_id, ORG)
            self.assertEqual(query.eq.call_args_list, [call("property_id", PROPERTY), call("organization_id", ORG)])
            for permission in ("property.update", "analysis.manage"):
                with self.assertRaises(HTTPException) as error:
                    PropertyMediaRepository.require_property(PROPERTY, permission)
                self.assertEqual(error.exception.status_code, 403)
            self.assertEqual(query.execute.call_count, 1)

    def test_property_not_present_or_wrong_org_fails_closed(self):
        for rows in ([], [{"property_id": PROPERTY, "organization_id": OTHER_ORG}]):
            database, _ = self.client(rows)
            with auth_context(), patch("app.infrastructure.database.property_media_repository.request_supabase", return_value=database):
                with self.assertRaises(HTTPException) as error:
                    PropertyMediaRepository.require_property(PROPERTY)
                self.assertEqual(error.exception.status_code, 404)

    def test_reads_and_mutations_are_qualified_by_property_and_organization(self):
        database, query = self.client([private_row()])
        with auth_context(), patch("app.infrastructure.database.property_media_repository.request_supabase", return_value=database):
            PropertyMediaRepository.list(PROPERTY)
            self.assertEqual(query.eq.call_args_list, [call("organization_id", ORG), call("property_id", PROPERTY)])
            for operation in (
                lambda: PropertyMediaRepository.get(PROPERTY, MEDIA),
                lambda: PropertyMediaRepository.update(PROPERTY, MEDIA, {"caption": "front"}),
                lambda: PropertyMediaRepository.delete(PROPERTY, MEDIA),
            ):
                query.eq.reset_mock()
                operation()
                self.assertEqual(query.eq.call_args_list, [call("organization_id", ORG), call("property_id", PROPERTY), call("media_id", MEDIA)])

    def test_analyst_can_claim_only_scoped_analysis_status(self):
        database, query = self.client([private_row()])
        with auth_context("analyst"), (
            patch("app.infrastructure.database.property_media_repository.service_supabase", database)
        ), patch.object(PropertyMediaRepository, "require_property"), patch.object(PropertyMediaRepository, "get", return_value=private_row()):
            PropertyMediaRepository.begin_analysis(PROPERTY, MEDIA)
            self.assertEqual(query.update.call_args.args[0], {"analysis_status": "analyzing"})
            self.assertEqual(query.eq.call_args_list, [call("organization_id", ORG), call("property_id", PROPERTY), call("media_id", MEDIA)])
            self.assertEqual(query.neq.call_args.args, ("analysis_status", "analyzing"))


class PrivateMediaTest(unittest.IsolatedAsyncioTestCase):
    def storage(self):
        storage = MagicMock()
        storage.get_bucket.return_value = SimpleNamespace(public=False)
        bucket = MagicMock()
        storage.from_.return_value = bucket
        bucket.create_signed_url.side_effect = lambda path, ttl: signed_url(storage.from_.call_args.args[0], path, ttl)
        return storage, bucket

    async def test_valid_upload_is_private_and_uses_actual_image_type(self):
        storage, bucket = self.storage()
        ctx = SimpleNamespace(organization_id=ORG)
        with (
            patch.object(PropertyMediaRepository, "require_property", return_value=ctx) as require,
            patch.object(PropertyMediaRepository, "list", return_value=[]),
            patch.object(PropertyMediaRepository, "create", side_effect=lambda value: {**value, "organization_id": ORG}) as create,
            patch("app.services.property_media_service.service_supabase", SimpleNamespace(storage=storage)),
            patch("app.services.property_media_service.uuid4", return_value=MEDIA),
            patch("app.services.vision_analysis_service.VisionAnalysisService.analyze", new_callable=AsyncMock) as analyze,
        ):
            result = await PropertyMediaService.upload(PROPERTY, photo(mime="image/jpeg", filename="../../unsafe.jpg"))
        require.assert_called_once_with(PROPERTY, "property.update")
        expected = PropertyMediaService._private_path(ORG, PROPERTY, MEDIA, "image/png")
        storage.get_bucket.assert_called_once_with("property-media-private")
        self.assertEqual(storage.from_.call_args_list, [call("property-media-private"), call("property-media-private")])
        self.assertEqual(bucket.upload.call_args.args[0], expected)
        self.assertEqual(bucket.upload.call_args.args[2]["content-type"], "image/png")
        self.assertEqual(create.call_args.args[0]["storage_path"], expected)
        self.assertIsNone(create.call_args.args[0]["public_url"])
        self.assertEqual(result["media_type"], "image/png")
        self.assertEqual(result["original_filename"], "unsafe.jpg")
        self.assertEqual(result["analysis_status"], "pending")
        self.assertNotIn("storage_path", result)
        self.assertNotIn("public_url", result)
        self.assertNotIn("organization_id", result)
        self.assertIn("/object/sign/property-media-private/", result["image_url"])
        self.assertEqual(result["image_url_expires_in"], 600)
        bucket.get_public_url.assert_not_called()
        analyze.assert_not_called()

    async def test_fake_mime_and_truncated_images_are_rejected_before_storage(self):
        storage, bucket = self.storage()
        for content in (b"", b"<script>alert('x')</script>", b"\xff\xd8\xffnot-a-real-jpeg", b"\x89PNG\r\n\x1a\n"):
            with (
                patch.object(PropertyMediaRepository, "require_property", return_value=SimpleNamespace(organization_id=ORG)),
                patch.object(PropertyMediaRepository, "create") as create,
                patch("app.services.property_media_service.service_supabase", SimpleNamespace(storage=storage)),
            ):
                with self.assertRaises(HTTPException) as error:
                    await PropertyMediaService.upload(PROPERTY, photo(content=content, mime="image/jpeg"))
                self.assertEqual(error.exception.status_code, 400)
            create.assert_not_called()
        bucket.upload.assert_not_called()

    async def test_public_bucket_configuration_fails_closed_before_upload(self):
        storage, bucket = self.storage()
        storage.get_bucket.return_value = SimpleNamespace(public=True)
        with (
            patch.object(PropertyMediaRepository, "require_property", return_value=SimpleNamespace(organization_id=ORG)),
            patch.object(PropertyMediaRepository, "list", return_value=[]),
            patch.object(PropertyMediaRepository, "create") as create,
            patch("app.services.property_media_service.service_supabase", SimpleNamespace(storage=storage)),
        ):
            with self.assertRaises(HTTPException) as error:
                await PropertyMediaService.upload(PROPERTY, photo())
        self.assertEqual(error.exception.status_code, 503)
        bucket.upload.assert_not_called()
        create.assert_not_called()

    async def test_upload_metadata_failure_cleans_up_exact_private_object(self):
        storage, bucket = self.storage()
        with (
            patch.object(PropertyMediaRepository, "require_property", return_value=SimpleNamespace(organization_id=ORG)),
            patch.object(PropertyMediaRepository, "list", return_value=[]),
            patch.object(PropertyMediaRepository, "create", side_effect=RuntimeError("denied")),
            patch("app.services.property_media_service.service_supabase", SimpleNamespace(storage=storage)),
            patch("app.services.property_media_service.uuid4", return_value=MEDIA),
        ):
            with self.assertRaises(HTTPException) as error:
                await PropertyMediaService.upload(PROPERTY, photo())
        self.assertEqual(error.exception.status_code, 502)
        bucket.remove.assert_called_once_with([PropertyMediaService._private_path(ORG, PROPERTY, MEDIA, "image/png")])

    def test_legacy_read_uses_signed_url_and_does_not_echo_old_public_url(self):
        storage, bucket = self.storage()
        row = private_row(storage_path=f"{PROPERTY}/{MEDIA}-front.png")
        with patch("app.services.property_media_service.service_supabase", SimpleNamespace(storage=storage)):
            result = PropertyMediaService.response(row)
        storage.from_.assert_called_once_with("property-media")
        bucket.create_signed_url.assert_called_once_with(row["storage_path"], 600)
        self.assertIn("/object/sign/property-media/", result["image_url"])
        self.assertNotIn("public_url", result)
        self.assertNotIn("storage_path", result)
        bucket.get_public_url.assert_not_called()

    def test_metadata_cannot_sign_arbitrary_other_property_or_org_storage_path(self):
        storage, bucket = self.storage()
        bad_paths = (
            PropertyMediaService._private_path(OTHER_ORG, PROPERTY, MEDIA, "image/png"),
            PropertyMediaService._private_path(ORG, "OTHER-PROPERTY", MEDIA, "image/png"),
            PropertyMediaService._private_path(ORG, PROPERTY, OTHER_MEDIA, "image/png"),
            "OTHER-PROPERTY/photo.png", f"{PROPERTY}/../secret.png",
            f"{PROPERTY}/%2e%2e%2fsecret.png", f"{PROPERTY}/nested/photo.png", "https://example.invalid/photo.png",
        )
        with patch("app.services.property_media_service.service_supabase", SimpleNamespace(storage=storage)):
            for path in bad_paths:
                self.assertIsNone(PropertyMediaService.response(private_row(storage_path=path))["image_url"])
        storage.from_.assert_not_called()
        bucket.create_signed_url.assert_not_called()

    def test_unexpected_signed_url_is_not_returned(self):
        storage, bucket = self.storage()
        bucket.create_signed_url.side_effect = None
        bucket.create_signed_url.return_value = {"signedURL": "https://other.example.invalid/object/sign/private/file?token=bad"}
        with patch("app.services.property_media_service.service_supabase", SimpleNamespace(storage=storage)):
            self.assertIsNone(PropertyMediaService.response(private_row())["image_url"])

    def test_cross_property_media_rejected_before_storage_delete_update_or_primary(self):
        storage, bucket = self.storage()
        for changes in ({"property_id": "other"}, {"organization_id": OTHER_ORG}, {"media_id": OTHER_MEDIA}):
            with (
                patch.object(PropertyMediaRepository, "require_property", return_value=SimpleNamespace(organization_id=ORG)),
                patch.object(PropertyMediaRepository, "get", return_value=private_row(**changes)),
                patch.object(PropertyMediaRepository, "delete") as delete,
                patch.object(PropertyMediaRepository, "update") as update,
                patch.object(PropertyMediaRepository, "list") as listing,
                patch("app.services.property_media_service.service_supabase", SimpleNamespace(storage=storage)),
            ):
                for action in (
                    lambda: PropertyMediaService.delete(PROPERTY, MEDIA),
                    lambda: PropertyMediaService.update(PROPERTY, MEDIA, {"caption": "test"}),
                    lambda: PropertyMediaService.set_primary(PROPERTY, MEDIA),
                ):
                    with self.assertRaises(HTTPException) as error:
                        action()
                    self.assertEqual(error.exception.status_code, 404)
                delete.assert_not_called()
                update.assert_not_called()
                listing.assert_not_called()
        bucket.remove.assert_not_called()

    def test_download_never_follows_external_url_and_checks_image_content(self):
        storage, bucket = self.storage()
        bucket.download.return_value = photo_bytes("JPEG")
        with patch("app.services.property_media_service.service_supabase", SimpleNamespace(storage=storage)):
            image, mime = PropertyMediaService.download_image(private_row())
            self.assertEqual(image, bucket.download.return_value)
            self.assertEqual(mime, "image/jpeg")
            storage.from_.assert_called_once_with("property-media-private")
            bucket.download.return_value = b"<h1>not an image</h1>"
            with self.assertRaises(HTTPException) as error:
                PropertyMediaService.download_image(private_row())
            self.assertEqual(error.exception.status_code, 415)

    async def test_delete_invalidates_summary_and_reaggregates_without_vision_provider(self):
        with (
            patch.object(PropertyMediaService, "delete") as delete,
            patch.object(routes.PropertyMediaAnalysisRepository, "delete_summary") as clear,
            patch.object(routes.PropertyConditionAnalysisService, "aggregate", new_callable=AsyncMock) as aggregate,
            patch("app.services.vision_analysis_service.VisionAnalysisService.analyze", new_callable=AsyncMock) as analyze,
        ):
            await routes.delete_media(PROPERTY, MEDIA)
        delete.assert_called_once_with(PROPERTY, MEDIA)
        clear.assert_called_once_with(PROPERTY)
        aggregate.assert_awaited_once_with(PROPERTY)
        analyze.assert_not_called()

    async def test_analysis_capability_only_reports_readiness_and_requires_permission(self):
        for enabled, key, expected in ((True, "test-secret", True), (False, "test-secret", False), (True, "", False)):
            response = Response()
            with (
                patch.object(PropertyMediaRepository, "require_property") as require,
                patch.object(routes, "get_settings", return_value=SimpleNamespace(AI_ANALYSIS_ENABLED=enabled,
                    OPENAI_API_KEY=key, PHOTO_ANALYSIS_MAX_BATCH_SIZE=12)),
                patch.object(routes.PropertyConditionAnalysisService, "analyze_media", new_callable=AsyncMock) as analyze,
            ):
                result = await routes.get_analysis_capability(PROPERTY, response)
            self.assertEqual(result, {"enabled": expected, "max_batch_size": 12})
            self.assertEqual(response.headers["Cache-Control"], "private, no-store")
            require.assert_called_once_with(PROPERTY, "analysis.manage")
            analyze.assert_not_called()
        with patch.object(PropertyMediaRepository, "require_property", side_effect=HTTPException(403, "denied")):
            with self.assertRaises(HTTPException) as error:
                await routes.get_analysis_capability(PROPERTY, Response())
            self.assertEqual(error.exception.status_code, 403)

    async def test_analysis_is_only_an_explicit_authorized_post(self):
        request = MagicMock()
        request.headers.get.return_value = None
        ctx = SimpleNamespace(organization_id=ORG)
        with (
            patch.object(PropertyMediaRepository, "require_property", return_value=ctx) as require,
            patch.object(PropertyMediaRepository, "get", return_value=private_row()),
            patch.object(routes.PropertyConditionAnalysisService, "analyze_media", new_callable=AsyncMock, return_value={"ok": True}) as analyze,
            patch.object(routes, "protected_operation_async", side_effect=lambda req, namespace, payload, operation: operation()) as protect,
        ):
            result = await routes.analyze_media(PROPERTY, MEDIA, request, False)
            # Mocking the wrapper returns the inner coroutine in this test.
            if hasattr(result, "__await__"):
                result = await result
            self.assertEqual(result, {"ok": True})
            require.assert_called_once_with(PROPERTY, "analysis.manage")
            analyze.assert_awaited_once_with(PROPERTY, MEDIA, False)
            self.assertEqual(protect.call_args.args[2]["organization_id"], ORG)
        with (
            patch.object(PropertyMediaRepository, "require_property", side_effect=HTTPException(403, "denied")),
            patch.object(routes.PropertyConditionAnalysisService, "analyze_media", new_callable=AsyncMock) as analyze,
        ):
            with self.assertRaises(HTTPException) as error:
                await routes.analyze_media(PROPERTY, MEDIA, request, False)
            self.assertEqual(error.exception.status_code, 403)
            analyze.assert_not_called()


if __name__ == "__main__":
    unittest.main()
