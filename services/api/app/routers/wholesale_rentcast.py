"""Centralized RentCast access with fail-closed budget enforcement."""

import json
import os
from datetime import datetime, timezone
from threading import Lock
from urllib.parse import urlencode
from urllib.request import Request, build_opener, HTTPRedirectHandler

from fastapi import HTTPException
from app.infrastructure.database.supabase import service_supabase

CAP = 45
LOCK = Lock()
ALLOWED_ENDPOINTS = {"listings/sale", "properties"}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def read_budget():
    rows = (
        service_supabase.table("wholesale_api_budget")
        .select("used,live_enabled")
        .eq("id", 1)
        .execute().data
    )

    if len(rows) != 1:
        raise RuntimeError("Centralized budget unavailable")

    used = rows[0].get("used")
    enabled = rows[0].get("live_enabled")

    if type(used) is not int or not 0 <= used <= CAP:
        raise RuntimeError("Invalid budget")

    if type(enabled) is not bool:
        raise RuntimeError("Invalid live setting")

    return {
        "reserved": used,
        "remaining": CAP - used,
        "cap": CAP,
        "live_enabled": enabled,
    }


def cache_lookup(query):
    rows = (
        service_supabase.table("wholesale_rentcast_cache")
        .select("payload")
        .eq("query", query)
        .execute().data
    )

    if not rows:
        return None

    if len(rows) != 1 or not isinstance(rows[0]["payload"], list):
        raise RuntimeError("Invalid cached response")

    return rows[0]["payload"]


def fetch(endpoint, params, allow_live=False):
    if endpoint not in ALLOWED_ENDPOINTS:
        raise HTTPException(400, "Unsupported endpoint")

    query = endpoint + "?" + urlencode(sorted(params.items()))

    with LOCK:
        try:
            budget = read_budget()
            cached = cache_lookup(query)
        except Exception:
            raise HTTPException(503, "Central storage unavailable. No request sent.")

        if cached is not None:
            return cached, 0

        if allow_live is not True:
            raise HTTPException(409, "Cache miss. Live search approval required.")

        if not budget["live_enabled"]:
            raise HTTPException(403, "Live RentCast requests disabled.")

        if budget["remaining"] <= 0:
            raise HTTPException(429, "Request budget exhausted.")

        key = os.getenv("RENTCAST_API_KEY", "").strip()

        if not key or not key.isascii() or any(c.isspace() for c in key):
            raise HTTPException(503, "RentCast key missing or invalid.")

        request = Request(
            "https://api.rentcast.io/v1/" + query,
            headers={
                "X-Api-Key": key,
                "Accept": "application/json",
            },
            method="GET",
        )

        try:
            reserved = service_supabase.rpc(
                "reserve_wholesale_query", {"p_query": query}
            ).execute().data
        except Exception:
            raise HTTPException(503, "Reservation failed. No request sent.")

        if type(reserved) is not int or not 1 <= reserved <= CAP:
            raise HTTPException(429, "Reservation denied. No request sent.")

        try:
            with build_opener(NoRedirect()).open(
                request, timeout=30
            ) as response:
                payload = json.load(response)

            if not isinstance(payload, list):
                raise ValueError("Invalid provider response")

            service_supabase.table(
                "wholesale_rentcast_cache"
            ).insert({
                "query": query,
                "fetched": datetime.now(timezone.utc).isoformat(),
                "payload": payload,
            }).execute()

        except Exception:
            raise HTTPException(
                502,
                "Provider or cache failure. Reservation retained. No automatic retry."
            )

        return payload, 1
