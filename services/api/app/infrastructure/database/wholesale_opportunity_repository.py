from fastapi import HTTPException
from postgrest.exceptions import APIError

from app.infrastructure.database.supabase import request_supabase


def execute(query):
    try:
        return query.execute().data
    except APIError as error:
        if error.code in {"PGRST202", "PGRST205", "42P01", "42883"}:
            raise HTTPException(503, "Wholesale CRM storage is unavailable. This environment requires migration 025.") from None
        raise


class WholesaleOpportunityRepository:
    TABLE = "wholesale_opportunities"

    @classmethod
    def save(cls, arguments):
        return execute(request_supabase().rpc("save_wholesale_opportunity", arguments))[0]

    @classmethod
    def find_scanner(cls, organization_id, scanner_id):
        rows = execute(request_supabase().table(cls.TABLE).select("property_id")
                       .eq("organization_id", organization_id).eq("scanner_id", scanner_id).limit(1))
        return rows[0] if rows else None

    @classmethod
    def get(cls, organization_id, property_id):
        rows = execute(request_supabase().table(cls.TABLE).select("*")
                       .eq("organization_id", organization_id).eq("property_id", property_id).limit(1))
        return rows[0] if rows else None

    @classmethod
    def update(cls, organization_id, property_id, version, patch):
        rows = execute(request_supabase().table(cls.TABLE).update(patch)
                       .eq("organization_id", organization_id).eq("property_id", property_id).eq("version", version))
        return rows[0] if rows else None
