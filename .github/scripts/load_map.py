"""Loads the map data the AI uses to check addresses (migration 053), for the "Map data" workflow.

  roads   every named road in the chosen regions, from Ordnance Survey's free OS Open Names
          (Contains OS data (c) Crown copyright and database right; Open Government Licence)
  places  named shops, pubs, clubs, stations, hotels... from OpenStreetMap extracts on Geofabrik
          ((c) OpenStreetMap contributors, Open Database Licence)

A place without its own street gets the nearest road (within 150 m), so "Sweet Spot" still comes out as an address.
Each load is stamped; the rows of older loads for the same regions are removed only once the new load is all in, so
the AI never sees an empty table. Uses the SUPABASE_ACCESS_TOKEN secret (Database "Read and write").
"""
import csv, io, json, math, os, sys, time, urllib.error, urllib.request, zipfile

import osmium
from pyproj import Transformer

PROJECT = os.environ["PROJECT"]
TOKEN = os.environ.get("SUPABASE_ACCESS_TOKEN", "")
REGIONS = [r.strip() for r in os.environ.get("REGIONS", "West Midlands").split(",") if r.strip()]
EXTRACTS = [x.strip() for x in os.environ.get("EXTRACTS", "west-midlands,warwickshire").split(",") if x.strip()]
BATCH = time.strftime("%Y%m%d%H%M%S")
UA = {"User-Agent": "cabdesk-map-data"}

OS_URL = "https://api.os.uk/downloads/v1/products/OpenNames/downloads?area=GB&format=CSV&redirect"
GEOFABRIK = ["https://download.geofabrik.de/europe/united-kingdom/england/{}-latest.osm.pbf",
             "https://download.geofabrik.de/europe/great-britain/england/{}-latest.osm.pbf"]
OS_COLUMNS = ("ID NAMES_URI NAME1 NAME1_LANG NAME2 NAME2_LANG TYPE LOCAL_TYPE GEOMETRY_X GEOMETRY_Y MOST_DETAIL_VIEW_RES "
              "LEAST_DETAIL_VIEW_RES MBR_XMIN MBR_YMIN MBR_XMAX MBR_YMAX POSTCODE_DISTRICT POSTCODE_DISTRICT_URI "
              "POPULATED_PLACE POPULATED_PLACE_URI POPULATED_PLACE_TYPE DISTRICT_BOROUGH DISTRICT_BOROUGH_URI "
              "DISTRICT_BOROUGH_TYPE COUNTY_UNITARY COUNTY_UNITARY_URI COUNTY_UNITARY_TYPE REGION REGION_URI COUNTRY "
              "COUNTRY_URI RELATED_SPATIAL_OBJECT SAME_AS_DBPEDIA SAME_AS_GEONAMES").split()

# OpenStreetMap things people get picked up from or dropped at
WANT = {"amenity", "shop", "tourism", "leisure", "office", "healthcare", "craft", "club"}
SKIP_AMENITY = {"bench", "waste_basket", "parking_space", "parking_entrance", "bicycle_parking", "post_box", "telephone",
                "vending_machine", "atm", "recycling", "drinking_water", "toilets", "charging_station", "motorcycle_parking",
                "shelter", "grit_bin", "waste_disposal", "letter_box", "clock", "bbq", "fountain", "hunting_stand"}
STATION = {("railway", "station"), ("railway", "halt"), ("public_transport", "station"), ("aeroway", "terminal"),
           ("aeroway", "aerodrome"), ("amenity", "bus_station")}

to_ll = Transformer.from_crs("EPSG:27700", "EPSG:4326", always_xy=True)
to_bng = Transformer.from_crs("EPSG:4326", "EPSG:27700", always_xy=True)


def fail(msg):
    print(f"::error::{msg}")
    sys.exit(1)


def sql(query, tries=4):
    body = json.dumps({"query": query}).encode()
    for i in range(tries):
        req = urllib.request.Request(f"https://api.supabase.com/v1/projects/{PROJECT}/database/query", data=body, method="POST",
                                     headers={"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json", **UA})
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                return json.loads(r.read() or b"null")
        except urllib.error.HTTPError as e:
            msg = e.read().decode(errors="replace")[:500]
            if e.code < 500 and e.code != 429:
                fail(f"Database said {e.code}: {msg}")
        except Exception as e:  # network hiccup
            msg = str(e)
        time.sleep(5 * (i + 1))
    fail(f"Database didn't answer: {msg}")


def download(urls, path):
    for url in urls:
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=600) as r, open(path, "wb") as f:
                while chunk := r.read(1 << 20):
                    f.write(chunk)
            print(f"Downloaded {url} ({os.path.getsize(path) // (1 << 20)} MB)")
            return True
        except Exception as e:
            print(f"Couldn't download {url}: {e}")
    return False


def upsert(table, cols, rows):
    """Inserts rows in chunks, replacing any with the same id."""
    types = ", ".join(f"{c} {'double precision' if c in ('lat', 'lng') else 'text'}" for c in cols)
    sets = ", ".join(f"{c} = excluded.{c}" for c in cols if c != "id")
    for i in range(0, len(rows), 2000):
        data = json.dumps([dict(zip(cols, r)) for r in rows[i:i + 2000]]).replace("$j$", "")
        sql(f"insert into {table} ({', '.join(cols)}) select {', '.join(cols)} from jsonb_to_recordset($j${data}$j$::jsonb) "
            f"as x({types}) on conflict (id) do update set {sets};")
    print(f"{table}: {len(rows)} rows in")


# ---------- roads ----------
def roads():
    if not download([OS_URL], "names.zip"):
        fail("Couldn't download OS Open Names.")
    out = []
    with zipfile.ZipFile("names.zip") as z:
        header = next((n for n in z.namelist() if "header" in n.lower() and n.lower().endswith(".csv")), None)
        cols = OS_COLUMNS
        if header:
            first = z.read(header).decode("utf-8-sig").strip().splitlines()[0]
            cols = [c.strip() for c in first.split(",")]
        ix = {c: i for i, c in enumerate(cols)}
        for n in z.namelist():
            if not n.lower().endswith(".csv") or n == header or "/data/" not in f"/{n.lower()}":
                continue
            for row in csv.reader(io.TextIOWrapper(z.open(n), encoding="utf-8-sig")):
                if len(row) < len(cols) or row[ix["LOCAL_TYPE"]] != "Named Road" or row[ix["REGION"]] not in REGIONS:
                    continue
                try:
                    x, y = float(row[ix["GEOMETRY_X"]]), float(row[ix["GEOMETRY_Y"]])
                    box = [float(row[ix[k]]) for k in ("MBR_XMIN", "MBR_YMIN", "MBR_XMAX", "MBR_YMAX")]
                except ValueError:
                    continue
                lng, lat = to_ll.transform(x, y)
                out.append({"id": row[ix["ID"]], "name": row[ix["NAME1"]], "place": row[ix["POPULATED_PLACE"]],
                            "district": row[ix["DISTRICT_BOROUGH"]] or row[ix["COUNTY_UNITARY"]],
                            "county": row[ix["COUNTY_UNITARY"]], "region": row[ix["REGION"]],
                            "pc_district": row[ix["POSTCODE_DISTRICT"]], "lat": round(lat, 6), "lng": round(lng, 6), "box": box})
    print(f"OS Open Names: {len(out)} named roads in {', '.join(REGIONS)}")
    if len(out) < 1000:
        fail("Fewer than 1,000 roads found: not replacing anything.")
    return out


# ---------- places ----------
class Places(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.found = []

    def take(self, kind, oid, tags, pts):
        name = tags.get("name")
        if not name or not pts:
            return
        what = next((f"{k}={v}" for k, v in STATION if tags.get(k) == v), None)
        if not what:
            k = next((k for k in WANT if k in tags), None)
            if not k or (k == "amenity" and tags[k] in SKIP_AMENITY):
                return
            what = tags[k]
        lat = sum(p[0] for p in pts) / len(pts)
        lng = sum(p[1] for p in pts) / len(pts)
        self.found.append({"id": f"{kind}{oid}", "name": name[:160], "kind": what[:40],
                           "housenumber": tags.get("addr:housenumber", "")[:20], "street": tags.get("addr:street", "")[:120],
                           "town": (tags.get("addr:city") or tags.get("addr:town") or "")[:80],
                           "postcode": tags.get("addr:postcode", "")[:10], "lat": round(lat, 6), "lng": round(lng, 6)})

    def node(self, n):
        if n.location.valid() and "name" in n.tags:
            self.take("n", n.id, dict(n.tags), [(n.location.lat, n.location.lon)])

    def way(self, w):
        if "name" not in w.tags:
            return
        pts = [(nd.lat, nd.lon) for nd in w.nodes if nd.location.valid()]
        self.take("w", w.id, dict(w.tags), pts)


def nearest_road(grid, lat, lng):
    """The road whose box is nearest this point, within 150 m, or None."""
    x, y = to_bng.transform(lng, lat)
    best, bd = None, 150.0
    cx, cy = int(x // 500), int(y // 500)
    for gx in (cx - 1, cx, cx + 1):
        for gy in (cy - 1, cy, cy + 1):
            for r in grid.get((gx, gy), ()):
                x0, y0, x1, y1 = r["box"]
                d = math.hypot(max(x0 - x, 0, x - x1), max(y0 - y, 0, y - y1))
                if d < bd:
                    best, bd = r, d
    return best


def places(road_rows, extract):
    path = f"{extract}.osm.pbf"
    if not download([u.format(extract) for u in GEOFABRIK], path):
        print(f"::warning::Skipped OpenStreetMap extract {extract}: couldn't download it.")
        return None
    h = Places()
    h.apply_file(path, locations=True, idx="flex_mem")
    grid = {}
    for r in road_rows:
        x0, y0, x1, y1 = r["box"]
        for gx in range(int(x0 // 500), int(x1 // 500) + 1):
            for gy in range(int(y0 // 500), int(y1 // 500) + 1):
                grid.setdefault((gx, gy), []).append(r)
    rows, seen = [], set()
    for p in h.found:
        if p["id"] in seen:
            continue
        seen.add(p["id"])
        road = nearest_road(grid, p["lat"], p["lng"])
        if not p["street"] and road:
            p["street"], p["housenumber"] = road["name"], ""
        if not p["town"] and road:
            p["town"] = road["place"] or road["district"]
        p["district"] = road["district"] if road else ""
        if p["street"]:
            rows.append(p)
    print(f"OpenStreetMap {extract}: {len(h.found)} named places, {len(rows)} with a street")
    return rows


def main():
    if not TOKEN:
        fail("The SUPABASE_ACCESS_TOKEN secret is missing.")
    sql("select 1 from map_roads limit 1;")    # migration 053 is in

    road_rows = roads()
    rcols = ["id", "name", "place", "district", "county", "region", "pc_district", "lat", "lng", "batch"]
    upsert("map_roads", rcols, [[r[c] if c != "batch" else BATCH for c in rcols] for r in road_rows])
    regions = ", ".join("'" + r.replace("'", "''") + "'" for r in REGIONS)
    sql(f"delete from map_roads where region in ({regions}) and batch <> '{BATCH}';")

    pcols = ["id", "name", "kind", "housenumber", "street", "town", "district", "postcode", "area", "lat", "lng", "batch"]
    for ex in EXTRACTS:
        rows = places(road_rows, ex)
        if rows is None or len(rows) < 100:
            continue
        upsert("map_places", pcols, [[ex if c == "area" else BATCH if c == "batch" else p[c] for c in pcols] for p in rows])
        sql(f"delete from map_places where area = '{ex.replace(chr(39), '')}' and batch <> '{BATCH}';")

    print(json.dumps(sql("select (select count(*) from map_roads) roads, (select count(*) from map_places) places;")))


if __name__ == "__main__":
    main()
