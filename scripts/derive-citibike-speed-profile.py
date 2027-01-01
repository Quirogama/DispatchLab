#!/usr/bin/env python3
"""Derive a small Midtown e-bike mobility profile from public Citi Bike trips."""

import argparse
import csv
import datetime
import heapq
import json
import math
import zipfile
from collections import defaultdict
from pathlib import Path


EARTH_RADIUS_KM = 6371.0088
MAX_STATION_SNAP_KM = 0.2
MAX_TRIP_DURATION_SECONDS = 3600
MAX_STRAIGHT_LINE_SPEED_KMH = 45


def distance_km(left, right):
    radians = math.pi / 180
    latitude_delta = (right[0] - left[0]) * radians
    longitude_delta = (right[1] - left[1]) * radians
    latitude1 = left[0] * radians
    latitude2 = right[0] * radians
    chord = (
        math.sin(latitude_delta / 2) ** 2
        + math.cos(latitude1) * math.cos(latitude2)
        * math.sin(longitude_delta / 2) ** 2
    )
    return 2 * EARTH_RADIUS_KM * math.asin(math.sqrt(chord))


def percentile(values, fraction):
    ordered = sorted(values)
    position = (len(ordered) - 1) * fraction
    lower = math.floor(position)
    upper = math.ceil(position)
    if lower == upper:
        return ordered[lower]
    return ordered[lower] + (ordered[upper] - ordered[lower]) * (position - lower)


def nearest_node(point, nodes):
    best_key = None
    best_distance = math.inf
    for node in nodes:
        distance = distance_km(point, (node["lat"], node["lon"]))
        if distance < best_distance:
            best_key = node["key"]
            best_distance = distance
    return best_key, best_distance


def shortest_distances(start, adjacency):
    distances = {start: 0.0}
    queue = [(0.0, start)]
    while queue:
        distance, current = heapq.heappop(queue)
        if distance != distances[current]:
            continue
        for target, edge_distance in adjacency.get(current, ()):
            candidate = distance + edge_distance
            if candidate < distances.get(target, math.inf):
                distances[target] = candidate
                heapq.heappush(queue, (candidate, target))
    return distances


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("trip_archive", type=Path, help="Citi Bike monthly ZIP file")
    parser.add_argument(
        "--network",
        type=Path,
        default=Path("src/main/resources/static/data/manhattan-midtown-bicycle-network.json"),
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("src/main/resources/static/data/manhattan-citibike-speed-profile.json"),
    )
    args = parser.parse_args()

    network = json.loads(args.network.read_text(encoding="utf-8"))
    bounds = network["source"]["bbox"]
    nodes = network["nodes"]
    adjacency = defaultdict(list)
    for edge in network["edges"]:
        adjacency[edge["from"]].append((edge["to"], edge["distanceKm"]))

    total_rows = 0
    electric_rows = 0
    trips = []
    station_nodes = {}
    station_distances = {}
    filtered_counts = defaultdict(int)

    with zipfile.ZipFile(args.trip_archive) as archive:
        csv_members = [member for member in archive.infolist()
                       if member.filename.lower().endswith(".csv")]
        if not csv_members:
            raise ValueError("The Citi Bike archive does not contain CSV trip files.")
        for member in csv_members:
            with archive.open(member) as raw_file:
                reader = csv.DictReader(
                    (line.decode("utf-8-sig") for line in raw_file)
                )
                required = {
                    "rideable_type", "started_at", "ended_at",
                    "start_lat", "start_lng", "end_lat", "end_lng",
                }
                if not required.issubset(reader.fieldnames or ()):
                    raise ValueError(
                        f"{member.filename} is missing required Citi Bike columns."
                    )
                for row in reader:
                    total_rows += 1
                    if row.get("rideable_type") != "electric_bike":
                        continue
                    electric_rows += 1
                    try:
                        start = (float(row["start_lat"]), float(row["start_lng"]))
                        end = (float(row["end_lat"]), float(row["end_lng"]))
                        started_at = datetime.datetime.fromisoformat(row["started_at"])
                        ended_at = datetime.datetime.fromisoformat(row["ended_at"])
                    except (TypeError, ValueError):
                        filtered_counts["invalid_coordinates_or_time"] += 1
                        continue

                    if not (
                        bounds["south"] <= start[0] <= bounds["north"]
                        and bounds["west"] <= start[1] <= bounds["east"]
                        and bounds["south"] <= end[0] <= bounds["north"]
                        and bounds["west"] <= end[1] <= bounds["east"]
                    ):
                        filtered_counts["endpoints_outside_midtown"] += 1
                        continue

                    duration = (ended_at - started_at).total_seconds()
                    if not 60 <= duration <= MAX_TRIP_DURATION_SECONDS:
                        filtered_counts["duration_outside_60_to_3600_seconds"] += 1
                        continue

                    straight_distance = distance_km(start, end)
                    if straight_distance < 0.1:
                        filtered_counts["straight_distance_below_100m"] += 1
                        continue
                    if straight_distance / duration * 3600 > MAX_STRAIGHT_LINE_SPEED_KMH:
                        filtered_counts["implausible_straight_line_speed"] += 1
                        continue

                    for endpoint in (start, end):
                        cache_key = (round(endpoint[0], 6), round(endpoint[1], 6))
                        if cache_key not in station_nodes:
                            key, snap_distance = nearest_node(endpoint, nodes)
                            station_nodes[cache_key] = key
                            station_distances[cache_key] = snap_distance
                    start_key = station_nodes[(round(start[0], 6), round(start[1], 6))]
                    end_key = station_nodes[(round(end[0], 6), round(end[1], 6))]
                    if (
                        station_distances[(round(start[0], 6), round(start[1], 6))]
                        > MAX_STATION_SNAP_KM
                        or station_distances[(round(end[0], 6), round(end[1], 6))]
                        > MAX_STATION_SNAP_KM
                    ):
                        filtered_counts["station_snap_over_200m"] += 1
                        continue

                    trips.append((start_key, end_key, duration, started_at.hour))

    distances_by_origin = {}
    for start_key, _, _, _ in trips:
        if start_key not in distances_by_origin:
            distances_by_origin[start_key] = shortest_distances(start_key, adjacency)

    speeds_by_hour = defaultdict(list)
    routeable_count = 0
    for start_key, end_key, duration, hour in trips:
        route_distance = distances_by_origin[start_key].get(end_key)
        if route_distance is None or route_distance <= 0:
            filtered_counts["unroutable_or_zero_network_distance"] += 1
            continue
        speed = route_distance / duration * 3600
        if not math.isfinite(speed) or speed > MAX_STRAIGHT_LINE_SPEED_KMH:
            filtered_counts["invalid_network_speed"] += 1
            continue
        speeds_by_hour[hour].append(speed)
        routeable_count += 1

    all_speeds = [speed for values in speeds_by_hour.values() for speed in values]
    if not all_speeds:
        raise ValueError("No Citi Bike trips matched the Midtown network.")

    def summarize(values):
        return {
            "count": len(values),
            "p10Kmh": round(percentile(values, 0.1), 2),
            "medianKmh": round(percentile(values, 0.5), 2),
            "p90Kmh": round(percentile(values, 0.9), 2),
        }

    result = {
        "source": {
            "provider": "Citi Bike System Data",
            "operator": "Lyft Bikes and Scooters, LLC",
            "tripDataUrl": "https://s3.amazonaws.com/tripdata/202611-citibike-tripdata.zip",
            "dataUsePolicy": "https://www.citibikenyc.com/data-sharing-policy",
            "window": "2026-11",
            "attribution": "Citi Bike System Data, November 2026",
            "unit": "kilometers per hour",
        },
        "method": {
            "rideType": "electric_bike",
            "area": network["city"],
            "endpointsMustBeInsideNetworkBounds": True,
            "durationSeconds": [60, MAX_TRIP_DURATION_SECONDS],
            "minimumStraightLineDistanceMeters": 100,
            "maximumStraightLineSpeedKmh": MAX_STRAIGHT_LINE_SPEED_KMH,
            "maximumStationSnapMeters": int(MAX_STATION_SNAP_KM * 1000),
            "networkDistance": "Shortest directed route over the bicycle-accessible OSM graph.",
            "interpretation": (
                "Network distance divided by station-to-station ride duration is an "
                "effective mobility-speed proxy, not a measured route speed, courier "
                "benchmark, or traffic-sensor reading. The OSM shortest path is no "
                "longer than the route ridden."
            ),
            "hourBasis": (
                "Hour taken from started_at as provided; timestamps are not "
                "timezone-converted."
            ),
        },
        "coverage": {
            "archiveRows": total_rows,
            "electricBikeRows": electric_rows,
            "candidateTrips": len(trips),
            "routeableTrips": routeable_count,
            "filtered": dict(sorted(filtered_counts.items())),
        },
        "overall": summarize(all_speeds),
        "hourly": [
            {"hour": hour, **summarize(values)}
            for hour, values in sorted(speeds_by_hour.items())
        ],
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        json.dumps(result, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    print(json.dumps({
        "output": str(args.output),
        "coverage": result["coverage"],
        "overall": result["overall"],
        "afternoonPeak": [
            entry for entry in result["hourly"] if entry["hour"] in (16, 17)
        ],
    }, indent=2))


if __name__ == "__main__":
    main()
