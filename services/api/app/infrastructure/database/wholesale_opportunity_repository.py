from fastapi import HTTPException
from postgrest.exceptions import APIError

from app.infrastructure.database.supabase import request_supabase, service_supabase


def execute(query):
    try:
        return query.execute().data
    except APIError as error:
        if error.code in {"PGRST202", "PGRST205", "42P01", "42883"}:
            raise HTTPException(503, "Wholesale CRM storage is unavailable. This environment requires migration 025.") from None
        if error.code == "42501":
            raise HTTPException(403, "Acquisition permission required.") from None
        raise


class WholesaleOpportunityRepository:
    TABLE = "wholesale_opportunities"

    @classmethod
    def save(cls, arguments):
        return execute(service_supabase.rpc("save_wholesale_opportunity", arguments))[0]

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
    def list_summaries(cls, organization_id):
        # Embed the CRM property through the organization-qualified foreign key.
        columns = (
            "property_id,version,updated_at,property:properties!inner(address,city,state,workflow_stage),"
            "strategy:current_underwriting->assumptions->strategy->>mode,"
            "asking_price:market_snapshot->row->asking_price,"
            "target_income:current_underwriting->assumptions->terms->target_fee,"
            "rehab:current_underwriting->results->scenarios->central->rehab_cost,"
            "estimated_income:current_underwriting->results->scenarios->central->net_wholesale_income,"
            "max_seller_price:current_underwriting->results->scenarios->central->max_seller_offer,"
            "evidence_quality:market_snapshot->row->>comparable_evidence_quality,"
            "listing_anomalies:market_snapshot->row->listing_anomalies,"
            "listing_verification:market_snapshot->row->acquisition_evidence,"
            "listing_last_seen_at:market_snapshot->row->>listing_last_seen_at,"
            "original_listing_last_seen_at:original_listing->>listing_last_seen_at,"
            "financial_verification:current_underwriting->results->scenarios->central->optimization->>classification"
        )
        rows = []
        page_size = 100
        while True:
            start = len(rows)
            page = execute(request_supabase().table(cls.TABLE).select(columns)
                           .eq("organization_id", organization_id)
                           .order("updated_at", desc=True).order("property_id")
                           .range(start, start + page_size - 1))
            rows.extend(page)
            if len(page) < page_size:
                return rows

    @classmethod
    def update(cls, organization_id, actor, property_id, version, underwriting, checklist):
        rows = execute(service_supabase.rpc("update_wholesale_underwriting", {
            "p_organization_id": organization_id, "p_actor_id": actor, "p_property_id": property_id,
            "p_expected_version": version, "p_current": underwriting, "p_checklist": checklist,
        }))
        return rows[0] if rows else None
