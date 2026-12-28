"""Compute a CRM follow-up summary from already authorized, saved task rows."""
from datetime import datetime, timezone


def task_due(value):
    """Postgres emits aware timestamps; treat malformed or naive dates as unknown."""
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return parsed.astimezone(timezone.utc) if parsed.tzinfo is not None else None
    except (ValueError, TypeError, OverflowError):
        return None


def summarize_follow_ups(rows, now, include_title=False):
    active = [row for row in rows if row.get("status") not in ("completed", "cancelled")]
    dated = [(when, row) for row in active if (when := task_due(row.get("due_at"))) is not None]
    dated.sort(key=lambda item: (item[0], str(item[1].get("task_id", ""))))
    undated = sorted((row for row in active if task_due(row.get("due_at")) is None),
                     key=lambda row: (str(row.get("created_at") or ""), str(row.get("task_id") or "")))
    next_row = dated[0][1] if dated else undated[0] if undated else None
    summary = {
        "next_follow_up": dated[0][0].isoformat() if dated else None,
        "has_overdue": bool(dated and dated[0][0] < now),
        "open_task_count": len(active),
        "undated_task_count": len(undated),
    }
    # Only management roles receive this newly surfaced free-text title. Do not
    # expose descriptions, recipient/contact IDs, messages or notes in summaries.
    if include_title and next_row:
        title = next_row.get("title")
        summary["next_task_title"] = title.strip()[:200] if isinstance(title, str) and title.strip() else None
    return summary
