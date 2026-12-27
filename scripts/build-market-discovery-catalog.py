"""Build the public, city-level market catalog from Census ACS summary tables.

Use --input-dir with the named files, or --download to fetch the official
2025 1-year tables and same-vintage Gazetteer. No API key or paid provider.
The output contains aggregate public statistics, never personal records.
Generator dependencies: python -m pip install pyshp "shapely>=2".
"""
from __future__ import annotations

import argparse
import csv
import io
import json
from pathlib import Path
import re
from urllib.request import urlopen
import zipfile

YEAR = 2025
ACS = f"https://www2.census.gov/programs-surveys/acs/summary_file/{YEAR}/table-based-SF/data/1YRData/"
GAZ = f"https://www2.census.gov/geo/docs/maps-data/data/gazetteer/{YEAR}_Gazetteer/{YEAR}_Gaz_place_national.zip"
CBSA = f"https://www2.census.gov/geo/tiger/GENZ{YEAR}/shp/cb_{YEAR}_us_cbsa_500k.zip"
HPI = "https://www.fhfa.gov/hpi/download/quarterly_datasets/hpi_at_metro.csv"
HPI_YEAR, HPI_QUARTER = 2026, 3
TABLES = ("b01003", "b25002", "b25003", "b25024", "b25034", "b25038", "b25064", "b25077")
ALIASES = {
    "Athens-Clarke County unified government (balance)": "Athens",
    "Augusta-Richmond County consolidated government (balance)": "Augusta",
    "Macon-Bibb County": "Macon",
    "Indianapolis city (balance)": "Indianapolis",
    "Lexington-Fayette urban county": "Lexington",
    "Louisville/Jefferson County metro government (balance)": "Louisville",
    "Nashville-Davidson metropolitan government (balance)": "Nashville",
}


def download(path: Path, url: str) -> None:
    # Public, finite Census files only. Fail loudly rather than replace a
    # good prior catalog with partial or placeholder data.
    with urlopen(url, timeout=60) as response:
        data = response.read(20_000_001)
    if len(data) > 20_000_000 or len(data) < 100:
        raise ValueError(f"Unexpected source size for {url}")
    path.write_bytes(data)


def table(path: Path) -> dict[str, dict[str, str]]:
    with path.open(encoding="utf-8-sig", newline="") as file:
        return {r["GEO_ID"]: r for r in csv.DictReader(file, delimiter="|") if r["GEO_ID"].startswith("1600000US")}


def val(row: dict[str, str], key: str) -> int:
    value = int(row[key])
    if value < 0:  # negative sentinels represent unavailable estimates
        raise ValueError(f"Unavailable estimate: {key}")
    return value


def metro_trends(folder: Path):
    """Match the Census representative place point to a containing MSA polygon.
    This is metro context, not a claim that the entire city lies inside the
    metro or that its price trend is city-level. Never guess a nearby metro.
    Requires pyshp and Shapely >= 2 for this offline generator only.
    """
    import shapefile
    from shapely.geometry import Point, shape
    from shapely.strtree import STRtree
    index = {}
    with (folder / "hpi.csv").open(newline="", encoding="utf-8-sig") as file:
        for row in csv.reader(file):
            if len(row) < 5:
                continue
            try:
                name, code, yr, quarter, value = row[:5]
                yr, quarter, value = int(yr), int(quarter), float(value)
            except ValueError:
                continue
            if yr in (HPI_YEAR-1,HPI_YEAR) and quarter == HPI_QUARTER and value > 0:
                index[(code, yr)] = (name, value)
    with shapefile.Reader(str(folder / "cbsa.zip")) as reader:
        pairs = [(shape(r.shape.__geo_interface__), r.record.as_dict()) for r in reader.iterShapeRecords() if r.record.as_dict()["LSAD"] == "M1"]
    tree = STRtree([p[0] for p in pairs])

    def lookup(lat, lon):
        try:
            matches = list(tree.query(Point(float(lon),float(lat)), predicate="within"))
            if len(matches) != 1:
                return None
            record = pairs[int(matches[0])][1]
            code = record["CBSAFP"]
            prev, current = index.get((code,HPI_YEAR-1)), index.get((code,HPI_YEAR))
            if prev is None or current is None:
                return None
            return dict(code=code,name=current[0],period=f"{HPI_YEAR} Q{HPI_QUARTER}",change=round(100*(current[1]/prev[1]-1),2))
        except (ValueError, TypeError, KeyError):
            return None
    return lookup


def build(folder: Path) -> list[dict]:
    tables = {name: table(folder / f"{name}.dat") for name in TABLES}
    with zipfile.ZipFile(folder / "places.zip") as z:
        with z.open(f"{YEAR}_Gaz_place_national.txt") as source:
            places = list(csv.DictReader(io.TextIOWrapper(source, encoding="utf-8-sig"), delimiter="|"))
    lookup_metro = metro_trends(folder)
    out = []
    seen = set()
    for place in places:
        geo = place["GEOIDFQ"]
        if geo not in tables["b25077"] or place["USPS"] == "PR":
            continue
        try:
            # Census estimates: housing units, renter/owner households, one-unit
            # structures, built before 1980, owner moved in 2023 or later.
            value = val(tables["b25077"][geo], "B25077_E001")
            moe = val(tables["b25077"][geo], "B25077_M001")
            pop = val(tables["b01003"][geo], "B01003_E001")
            units = val(tables["b25002"][geo], "B25002_E001")
            occupied = val(tables["b25002"][geo], "B25002_E002")
            vacant = val(tables["b25002"][geo], "B25002_E003")
            owners = val(tables["b25003"][geo], "B25003_E002")
            renters = val(tables["b25003"][geo], "B25003_E003")
            detached = val(tables["b25024"][geo], "B25024_E002")
            attached = val(tables["b25024"][geo], "B25024_E003")
            old = sum(val(tables["b25034"][geo], f"B25034_E{i:03d}") for i in range(7, 12))
            recent = val(tables["b25038"][geo], "B25038_E003")
            rent = val(tables["b25064"][geo], "B25064_E001")
            if not (value > 0 and pop > 0 and units > 0 and owners > 0 and occupied > 0 and rent > 0):
                continue
            if not (vacant + occupied == units and owners + renters == occupied and
                    recent <= owners and old <= units and detached + attached <= units):
                continue
        except (KeyError, ValueError):
            continue
        name = place["NAME"]
        city = ALIASES.get(name, re.sub(r" (?:city|town|village|borough|municipality|CDP)$", "", name))
        if geo in seen or not city or not re.fullmatch(r"[A-Z]{2}", place["USPS"]):
            continue
        seen.add(geo)
        out.append(dict(id=geo, city=city, state=place["USPS"], censusName=name,
                        population=pop, medianValue=value, valueMoe=moe, medianRent=rent,
                        housingUnits=units, occupied=occupied, vacant=vacant, owners=owners, renters=renters,
                        oneUnitHomes=detached+attached, pre1980=old, recentOwnerMoves=recent,
                        metroHpi=lookup_metro(place["INTPTLAT"], place["INTPTLONG"])))
    if len(out) < 550:
        raise ValueError(f"Unexpected incomplete national coverage ({len(out)} places)")
    return sorted(out, key=lambda x: (x["state"], x["city"], x["id"]))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input-dir", type=Path, required=True)
    parser.add_argument("--download", action="store_true")
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[1] / "apps/web/src/pages/marketDiscoveryCatalog.ts")
    args = parser.parse_args()
    args.input_dir.mkdir(parents=True, exist_ok=True)
    if args.download:
        for name in TABLES:
            download(args.input_dir / f"{name}.dat", f"{ACS}acsdt1y{YEAR}-{name}.dat")
        download(args.input_dir / "places.zip", GAZ)
        download(args.input_dir / "cbsa.zip", CBSA)
        download(args.input_dir / "hpi.csv", HPI)
    rows = build(args.input_dir)
    header = '// Generated by scripts/build-market-discovery-catalog.py; U.S. Census Bureau and FHFA public aggregate data.\nimport type { MarketRecord } from "./marketDiscoveryModel";\n\n'
    content = header + f'export const catalogYear = {YEAR};\nexport const catalogRelease = "2026-10-29";\nexport const marketCatalog: MarketRecord[] = [\n'
    content += "\n".join("  " + json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "," for row in rows) + "\n];\n"
    args.output.write_text(content, encoding="utf-8")
    print(f"{len(rows)} Census places in {len({r['state'] for r in rows})} states/DC; {args.output.stat().st_size} bytes")


if __name__ == "__main__":
    main()
