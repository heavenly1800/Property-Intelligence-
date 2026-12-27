from hashlib import sha256
from io import BytesIO
from pathlib import PurePosixPath
from urllib.parse import parse_qs, unquote, urljoin, urlsplit
from uuid import UUID, uuid4
import re

from fastapi import HTTPException, UploadFile
from PIL import Image, UnidentifiedImageError

from app.core.settings import get_settings
from app.infrastructure.database.property_media_repository import PropertyMediaRepository
from app.infrastructure.database.supabase import service_supabase


class PropertyMediaService:
    BUCKET = "property-media-private"
    LEGACY_BUCKET = "property-media"
    PRIVATE_PREFIX = "private/v1/"
    FORMATS = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp", "GIF": "image/gif"}
    EXTENSIONS = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif"}
    ALLOWED_TYPES = set(EXTENSIONS)
    MAX_BYTES = 10 * 1024 * 1024
    MAX_PIXELS = 25_000_000
    SIGNED_URL_SECONDS = 600

    @classmethod
    def _image_type(cls, content: bytes, declared_type: str | None = None) -> str | None:
        # Never trust a request Content-Type, extension, or magic bytes alone.
        # Decode the complete first frame, bound pixel count and verify the
        # underlying image stream. GIF/WebP animations remain image media.
        if not content or len(content) > cls.MAX_BYTES:
            return None
        try:
            with Image.open(BytesIO(content)) as image:
                image_type = cls.FORMATS.get(image.format)
                if not image_type or image.width <= 0 or image.height <= 0 or image.width * image.height > cls.MAX_PIXELS:
                    return None
                image.verify()
            with Image.open(BytesIO(content)) as image:
                image.load()
            return image_type
        except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError, SyntaxError):
            return None

    @staticmethod
    def _filename(value: str | None) -> str:
        filename = PurePosixPath((value or "photo").replace("\\", "/")).name
        filename = re.sub(r"[\x00-\x1f\x7f]", "", filename).strip()
        return filename[:200] if filename and filename not in {".", ".."} else "photo"

    @classmethod
    def _private_path(cls, organization_id: str, property_id: str, media_id: str, media_type: str) -> str:
        # Fixed-format identifiers, not caller-supplied filenames or path parts.
        # The property digest also handles externally generated property IDs.
        organization = str(UUID(organization_id))
        media = str(UUID(media_id))
        digest = sha256(property_id.encode("utf-8")).hexdigest()
        return f"{cls.PRIVATE_PREFIX}{organization}/{digest}/{media}.{cls.EXTENSIONS[media_type]}"

    @classmethod
    def storage_location(cls, media: dict) -> tuple[str, str]:
        """Resolve an already-authorized record, never accept an arbitrary URL.

        A maliciously modified metadata row cannot point to another private
        object; legacy paths are restricted to the record's own property folder.
        """
        path = media.get("storage_path")
        property_id = media.get("property_id")
        media_type = media.get("media_type")
        if not isinstance(path, str) or not isinstance(property_id, str) or not property_id or media_type not in cls.ALLOWED_TYPES:
            raise HTTPException(404, "Stored photo is unavailable.")
        if path.startswith(cls.PRIVATE_PREFIX):
            try:
                expected = cls._private_path(str(media.get("organization_id")), property_id, str(media.get("media_id")), media_type)
            except (ValueError, KeyError, TypeError, AttributeError):
                raise HTTPException(404, "Stored photo is unavailable.") from None
            if path != expected:
                raise HTTPException(404, "Stored photo is unavailable.")
            return cls.BUCKET, path
        # Existing uploads used <property_id>/<media_id>-<original_filename>.
        # Keep read/delete/analyze compatible without exposing their old
        # persisted public links or following arbitrary remote URLs.
        parts = path.split("/")
        if (
            len(parts) != 2 or parts[0] != property_id or
            any(part in {"", ".", ".."} for part in parts) or
            "\\" in path or re.search(r"[\x00-\x1f\x7f]", path) or
            re.search(r"%(?:2e|2f|5c|25)", path, re.I)
        ):
            raise HTTPException(404, "Stored photo is unavailable.")
        return cls.LEGACY_BUCKET, path

    @classmethod
    def _require_private_bucket(cls):
        try:
            bucket = service_supabase.storage.get_bucket(cls.BUCKET)
            public = bucket.get("public") if isinstance(bucket, dict) else getattr(bucket, "public", None)
            if public is not False:
                raise ValueError("Storage bucket is not private")
        except Exception:
            raise HTTPException(503, "Private photo storage is unavailable or is not configured as private.") from None

    @classmethod
    def _sign(cls, media: dict) -> str | None:
        bucket, path = cls.storage_location(media)
        result = service_supabase.storage.from_(bucket).create_signed_url(path, cls.SIGNED_URL_SECONDS)
        signed = result.get("signedURL") or result.get("signedUrl") or result.get("signed_url") if isinstance(result, dict) else None
        if not isinstance(signed, str) or not signed:
            return None
        base = get_settings().SUPABASE_URL.rstrip("/")
        if signed.startswith("/object/sign/"):
            signed = "/storage/v1" + signed
        absolute = urljoin(base + "/", signed)
        parsed = urlsplit(absolute)
        trusted = urlsplit(base)
        if (
            parsed.scheme != trusted.scheme or parsed.netloc != trusted.netloc or
            unquote(parsed.path) != f"/storage/v1/object/sign/{bucket}/{path}" or
            not parse_qs(parsed.query).get("token")
        ):
            return None
        return absolute

    @classmethod
    def response(cls, media: dict) -> dict:
        # Do not expose storage paths, legacy public URLs, or organization
        # internals. A missing object must not prevent viewing other photos.
        sanitized = {key: value for key, value in media.items() if key not in {"storage_path", "public_url", "organization_id", "image_url"}}
        try:
            signed = cls._sign(media)
        except Exception:
            signed = None
        return {**sanitized, "image_url": signed, "image_url_expires_in": cls.SIGNED_URL_SECONDS if signed else None}

    @classmethod
    def list(cls, property_id: str):
        ctx = PropertyMediaRepository.require_property(property_id)
        return [
            cls.response(media) for media in PropertyMediaRepository.list(property_id)
            if media.get("property_id") == property_id and str(media.get("organization_id")) == ctx.organization_id
        ]

    @classmethod
    def get(cls, property_id: str, media_id: str, permission: str = "property.read"):
        ctx = PropertyMediaRepository.require_property(property_id, permission)
        media = PropertyMediaRepository.get(property_id, media_id)
        if (not media or media.get("property_id") != property_id or media.get("media_id") != media_id
                or str(media.get("organization_id")) != ctx.organization_id):
            raise HTTPException(404, "Photo was not found for this property.")
        return media

    @classmethod
    async def upload(cls, property_id: str, file: UploadFile):
        ctx = PropertyMediaRepository.require_property(property_id, "property.update")
        content = await file.read(cls.MAX_BYTES + 1)
        if not content or len(content) > cls.MAX_BYTES:
            raise HTTPException(400, "Photo must be between 1 byte and 10 MB.")
        content_type = cls._image_type(content, file.content_type)
        if content_type is None:
            raise HTTPException(400, "Only valid JPEG, PNG, WebP, and GIF images up to 25 megapixels are supported.")
        media_id = str(uuid4())
        filename = cls._filename(file.filename)
        path = cls._private_path(ctx.organization_id, property_id, media_id, content_type)
        existing = PropertyMediaRepository.list(property_id)
        cls._require_private_bucket()
        storage = service_supabase.storage.from_(cls.BUCKET)
        try:
            storage.upload(path, content, {"content-type": content_type, "cache-control": "0", "upsert": "false"})
        except Exception:
            raise HTTPException(502, "Photo upload failed or private storage is unavailable.") from None
        try:
            row = PropertyMediaRepository.create({
                "media_id": media_id, "property_id": property_id, "storage_path": path, "public_url": None,
                "original_filename": filename, "media_type": content_type, "source_type": "manual_upload",
                "is_primary": not existing, "sort_order": len(existing), "analysis_status": "pending",
            })
        except Exception:
            # Best-effort cleanup of this exact private object; never attach
            # an object to a property if the scoped DB insert failed.
            try:
                storage.remove([path])
            except Exception:
                pass
            raise HTTPException(502, "Photo metadata could not be saved.") from None
        return cls.response(row)

    @classmethod
    def update(cls, property_id: str, media_id: str, data: dict):
        current = cls.get(property_id, media_id, "property.update")
        if not data:
            return cls.response(current)
        row = PropertyMediaRepository.update(property_id, media_id, data)
        if not row:
            raise HTTPException(404, "Photo was not found for this property.")
        return cls.response(row)

    @classmethod
    def delete(cls, property_id: str, media_id: str):
        media = cls.get(property_id, media_id, "property.update")
        bucket, path = cls.storage_location(media)
        # Access was explicitly checked against the selected organization and
        # exact property/media row before touching privileged object storage.
        # Keep metadata if removal fails so the user can retry cleanup.
        try:
            service_supabase.storage.from_(bucket).remove([path])
        except Exception:
            raise HTTPException(502, "Photo could not be deleted from storage; please try again.") from None
        if not PropertyMediaRepository.delete(property_id, media_id):
            raise HTTPException(404, "Photo was not found for this property.")

    @classmethod
    def set_primary(cls, property_id: str, media_id: str):
        selected = cls.get(property_id, media_id, "property.update")
        for media in PropertyMediaRepository.list(property_id):
            target = media["media_id"] == media_id
            if bool(media.get("is_primary")) != target:
                row = PropertyMediaRepository.update(property_id, media["media_id"], {"is_primary": target})
                if row and target:
                    selected = row
        return cls.response(selected)

    @classmethod
    def download_image(cls, media: dict) -> tuple[bytes, str]:
        # Used only for explicit analysis after a property/media authorization
        # check. Never send a public or user-provided URL to a vision provider.
        bucket, path = cls.storage_location(media)
        try:
            image = service_supabase.storage.from_(bucket).download(path)
        except Exception:
            raise HTTPException(502, "The stored image could not be retrieved.") from None
        content_type = cls._image_type(image, media.get("media_type"))
        if not content_type:
            raise HTTPException(415, "The stored photo is not a valid supported image.")
        return image, content_type
