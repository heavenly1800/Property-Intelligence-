from fastapi import HTTPException

from app.core.auth import context, require_permission
from app.infrastructure.database.supabase import request_supabase, service_supabase


class PropertyMediaRepository:
    TABLE = "property_media"

    @staticmethod
    def require_property(property_id: str, permission: str = "property.read"):
        ctx = require_permission(permission)
        if not ctx.organization_id:
            raise HTTPException(403, "Select an organization before accessing property photos.")
        rows = (
            request_supabase().table("properties")
            .select("property_id,organization_id")
            .eq("property_id", property_id)
            .eq("organization_id", ctx.organization_id)
            .limit(1)
            .execute().data
        )
        if not rows or rows[0].get("property_id") != property_id or str(rows[0].get("organization_id")) != ctx.organization_id:
            raise HTTPException(404, "Property was not found in this organization.")
        return ctx

    @staticmethod
    def _organization():
        org = context().organization_id
        if not org:
            raise HTTPException(403, "Select an organization before accessing property photos.")
        return org

    @classmethod
    def list(cls, property_id: str):
        return (
            request_supabase().table(cls.TABLE).select("*")
            .eq("organization_id", cls._organization())
            .eq("property_id", property_id)
            .order("sort_order")
            .execute().data
        )

    @classmethod
    def create(cls, data: dict):
        return request_supabase().table(cls.TABLE).insert(
            {**data, "organization_id": cls._organization()}
        ).execute().data[0]

    @classmethod
    def update(cls, property_id: str, media_id: str, data: dict):
        rows = (
            request_supabase().table(cls.TABLE).update(data)
            .eq("organization_id", cls._organization())
            .eq("property_id", property_id)
            .eq("media_id", media_id)
            .execute().data
        )
        return rows[0] if rows else None

    @classmethod
    def begin_analysis(cls, property_id: str, media_id: str):
        # Analysts may manage analysis but may not modify photo metadata under
        # RLS. Escalate only this constrained status transition after checking
        # the analysis permission and the visible property/media row.
        require_permission("analysis.manage")
        cls.require_property(property_id, "analysis.manage")
        if not cls.get(property_id, media_id):
            return None
        rows = (
            service_supabase.table(cls.TABLE)
            .update({"analysis_status": "analyzing"})
            .eq("organization_id", cls._organization())
            .eq("property_id", property_id)
            .eq("media_id", media_id)
            .neq("analysis_status", "analyzing")
            .execute().data
        )
        return rows[0] if rows else None

    @classmethod
    def finish_analysis(cls, property_id: str, media_id: str, status: str):
        if status not in {"completed", "failed"}:
            raise ValueError("Invalid photo analysis status")
        require_permission("analysis.manage")
        cls.require_property(property_id, "analysis.manage")
        if not cls.get(property_id, media_id):
            return None
        rows = (
            service_supabase.table(cls.TABLE).update({"analysis_status": status})
            .eq("organization_id", cls._organization())
            .eq("property_id", property_id)
            .eq("media_id", media_id)
            .eq("analysis_status", "analyzing")
            .execute().data
        )
        return rows[0] if rows else None

    @classmethod
    def get(cls, property_id: str, media_id: str):
        rows = (
            request_supabase().table(cls.TABLE).select("*")
            .eq("organization_id", cls._organization())
            .eq("property_id", property_id)
            .eq("media_id", media_id)
            .limit(1)
            .execute().data
        )
        return rows[0] if rows else None

    @classmethod
    def delete(cls, property_id: str, media_id: str):
        return (
            request_supabase().table(cls.TABLE).delete()
            .eq("organization_id", cls._organization())
            .eq("property_id", property_id)
            .eq("media_id", media_id)
            .execute().data
        )
