from datetime import datetime, timezone
from fastapi import HTTPException
from postgrest.exceptions import APIError
from app.infrastructure.database.supabase import request_supabase

class BuyerPreferencesRepository:
    TABLE = "buyer_preferences"

    @staticmethod
    def _execute(query):
        try:
            return query.execute().data
        except APIError as exc:
            if exc.code in {"PGRST205", "42P01"}:
                raise HTTPException(503, "Buyer directory is not configured in this environment.") from exc
            raise

    @classmethod
    def list(cls, organization_id, active_only=False):
        client = request_supabase()
        rows = []
        while True:
            query = client.table(cls.TABLE).select("*").eq("organization_id", organization_id)
            if active_only:
                query = query.eq("active", True)
            page = cls._execute(query.order("buyer_id").range(len(rows), len(rows) + 99))
            rows.extend(page)
            if len(page) < 100:
                return rows

    @classmethod
    def create(cls, organization_id, values):
        return cls._execute(request_supabase().table(cls.TABLE).insert({
            **values, "organization_id": organization_id
        }))[0]

    @classmethod
    def update(cls, organization_id, buyer_id, values):
        rows = cls._execute(request_supabase().table(cls.TABLE).update({
            **values, "updated_at": datetime.now(timezone.utc).isoformat()
        }).eq("organization_id", organization_id).eq("buyer_id", str(buyer_id)))
        return rows[0] if rows else None

    @classmethod
    def delete(cls, organization_id, buyer_id):
        return bool(cls._execute(request_supabase().table(cls.TABLE).delete()
                                 .eq("organization_id", organization_id).eq("buyer_id", str(buyer_id))))
