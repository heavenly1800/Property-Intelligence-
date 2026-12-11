"""Offline V4 comparable valuation helpers."""

import math
import statistics
from collections.abc import Mapping


VERSION = "4.0"
MIN_COMPARABLES = 3
MAX_DISTANCE_MILES = 3
MAX_SALE_AGE_DAYS = 180


def finite_number(value):
    """Parse JSON numbers and numeric strings without accepting booleans."""
    if not isinstance(value, (int, float, str)) or isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (ValueError, OverflowError):
        return None
    return number if math.isfinite(number) else None


def weighted_percentile(values, weights, percentile):
    """Return the first value whose cumulative positive weight reaches the quantile."""
    percentile = finite_number(percentile)
    if percentile is None or not 0 <= percentile <= 1:
        return None

    pairs = []
    try:
        for value, weight in zip(values, weights, strict=True):
            value, weight = finite_number(value), finite_number(weight)
            if value is None or weight is None or weight < 0:
                return None
            if weight > 0:
                pairs.append((value, weight))
    except (TypeError, ValueError):
        return None
    if not pairs:
        return None

    largest_weight = max(weight for _, weight in pairs)
    normalized = sorted((value, weight / largest_weight) for value, weight in pairs)
    if percentile == 0:
        return normalized[0][0]
    if percentile == 1:
        return normalized[-1][0]
    threshold = math.fsum(weight for _, weight in normalized) * percentile
    running = 0.0
    for value, weight in normalized:
        running += weight
        if running >= threshold:
            return value
    return normalized[-1][0]


def positive_median(values):
    """Avoid overflowing when the two middle positive floats are very large."""
    low, high = statistics.median_low(values), statistics.median_high(values)
    return low + (high - low) / 2


def evaluate_matches(matches, subject_sqft):
    empty = {
        "low": None,
        "base": None,
        "high": None,
        "score": 0,
        "quality": "insufficient",
        "weights": [],
        "components": {},
    }

    subject_sqft = finite_number(subject_sqft)
    if subject_sqft is None or subject_sqft <= 0:
        return empty

    if not isinstance(matches, (list, tuple)) or len(matches) < MIN_COMPARABLES:
        return empty

    weights = []
    values = []
    proximity = []
    recency = []
    similarity = []

    for match in matches:
        if not isinstance(match, (list, tuple)) or len(match) != 4:
            return empty
        distance, age, pps, record = match
        if not isinstance(record, Mapping):
            return empty
        distance, age, pps, sqft = map(finite_number, (distance, age, pps, record.get("squareFootage")))
        if None in (distance, age, pps, sqft):
            return empty
        if not (0 <= distance <= MAX_DISTANCE_MILES and 0 <= age <= MAX_SALE_AGE_DAYS and pps > 0 and sqft > 0):
            return empty
        value = pps * subject_sqft
        if not math.isfinite(value) or value <= 0:
            return empty

        distance_score = 1 - distance / MAX_DISTANCE_MILES
        recency_score = 1 - age / MAX_SALE_AGE_DAYS
        size_score = max(0, 1 - abs(sqft - subject_sqft) / subject_sqft)

        weight = (
            max(.05, distance_score)
            * max(.10, recency_score)
            * max(.10, size_score)
        )

        weights.append(weight)
        values.append(value)
        proximity.append(distance_score)
        recency.append(recency_score)
        similarity.append(size_score)

    total_weight = math.fsum(weights)
    normalized_weights = [weight / total_weight for weight in weights]
    effective_sample_size = 1 / math.fsum(weight**2 for weight in normalized_weights)
    central = positive_median(values)
    dispersion = positive_median([abs(value - central) for value in values]) / central

    components = {
        "proximity": 30 * statistics.mean(proximity),
        "recency": 20 * statistics.mean(recency),
        "size_similarity": 20 * statistics.mean(similarity),
        "sample_size": 20 * min(1, effective_sample_size / 6),
        "price_consistency": 10 * max(
            0, 1 - dispersion / .30
        ),
    }

    score = round(sum(components.values()))

    base = weighted_percentile(values, weights, .50)
    low = weighted_percentile(values, weights, .20)
    high = weighted_percentile(values, weights, .80)
    # The 10% floor is an underwriting stress assumption, not a confidence interval.
    if not math.isfinite(base * 1.10):
        return empty

    return {
        "low": round(min(low, base * .90)),
        "base": round(base),
        "high": round(max(high, base * 1.10)),
        "score": score,
        "quality": (
            "strong" if score >= 80
            else "moderate" if score >= 60
            else "weak"
        ),
        "weights": normalized_weights,
        "components": {
            k: round(v, 2)
            for k, v in components.items()
        },
    }
