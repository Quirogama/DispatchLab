import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const [snapshotPath, networkPath, outputPath] = process.argv.slice(2);
const snapshotFile = resolve(snapshotPath ??
  'data/nyc-midtown/nyc-dot-traffic-20261231.json');
const networkFile = resolve(networkPath ??
  'src/main/resources/static/data/manhattan-midtown-bicycle-network.json');
const outputFile = resolve(outputPath ??
  'src/main/resources/static/data/manhattan-dot-traffic-profile.json');
const maximumSnapDistanceKm = 0.02;
const referenceSpeedMph = {
  primary: 30,
  secondary: 25,
  tertiary: 25,
  residential: 25,
  unclassified: 25,
  living_street: 20,
  service: 20
};
const roadTrafficPrior = {
  primary: 0.82,
  secondary: 0.66,
  tertiary: 0.48,
  residential: 0.34,
  unclassified: 0.3,
  living_street: 0.22,
  service: 0.16,
  cycleway: 0.1,
  path: 0.08
};

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function decodePolyline(encoded) {
  if (typeof encoded !== 'string' || encoded.length === 0) {
    throw new Error('NYC DOT traffic rows must include encoded polylines.');
  }

  let cursor = 0;
  let latitude = 0;
  let longitude = 0;
  const points = [];
  const nextCoordinate = () => {
    let result = 0;
    let shift = 0;
    let byte;
    do {
      if (cursor >= encoded.length) {
        throw new Error('NYC DOT traffic polyline ended unexpectedly.');
      }
      byte = encoded.charCodeAt(cursor++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return (result & 1) ? ~(result >> 1) : (result >> 1);
  };

  while (cursor < encoded.length) {
    latitude += nextCoordinate();
    longitude += nextCoordinate();
    points.push([latitude * 1e-5, longitude * 1e-5]);
  }
  if (points.length < 2) {
    throw new Error('NYC DOT traffic polylines must contain at least two points.');
  }
  return points;
}

function projectPoint([latitude, longitude], origin) {
  return {
    x: (longitude - origin.longitude) * 111.32 *
      Math.cos(origin.latitude * Math.PI / 180),
    y: (latitude - origin.latitude) * 110.574
  };
}

function distanceToSegment(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(point.x - start.x, point.y - start.y);
  const projection = clamp(
    ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared,
    0,
    1
  );
  return Math.hypot(
    point.x - (start.x + projection * dx),
    point.y - (start.y + projection * dy)
  );
}

function distanceToPolyline(point, polyline) {
  let minimum = Infinity;
  for (let index = 1; index < polyline.length; index += 1) {
    minimum = Math.min(
      minimum,
      distanceToSegment(point, polyline[index - 1], polyline[index])
    );
  }
  return minimum;
}

const [rows, network] = await Promise.all([
  readFile(snapshotFile, 'utf8').then(JSON.parse),
  readFile(networkFile, 'utf8').then(JSON.parse)
]);
if (!Array.isArray(rows) || rows.length === 0) {
  throw new Error('The NYC DOT snapshot must contain traffic observations.');
}
if (!Array.isArray(network.nodes) || !Array.isArray(network.edges)) {
  throw new Error('The Midtown road network must contain nodes and edges.');
}
const bbox = network.source?.bbox;
if (!bbox || !['south', 'north', 'west', 'east'].every(key =>
  Number.isFinite(bbox[key])
)) {
  throw new Error('The Midtown road network must include a valid geographic bounding box.');
}
const projectionOrigin = {
  latitude: (bbox.south + bbox.north) / 2,
  longitude: (bbox.west + bbox.east) / 2
};

const timestamps = new Set(rows.map(row => row.median_calculation_timestamp));
if (timestamps.size !== 1 || timestamps.has(undefined)) {
  throw new Error('The NYC DOT snapshot must represent one observation timestamp.');
}
const snapshotTimestamp = rows[0].median_calculation_timestamp;
const sourceLinks = rows.map(row => {
  const sampleCount = Number(row.n_samples);
  const speedFeetPerSecond = Number(row.median_speed_fps);
  if (!Number.isFinite(sampleCount) || sampleCount <= 0 ||
    !Number.isFinite(speedFeetPerSecond) || speedFeetPerSecond < 0) {
    throw new Error(`NYC DOT observation ${row.sid} has invalid speed or sample count.`);
  }
  return {
    sid: String(row.sid),
    linkName: row.link_name,
    sampleCount,
    speedMph: speedFeetPerSecond * 3600 / 5280,
    points: decodePolyline(row.polyline).map(point =>
      projectPoint(point, projectionOrigin))
  };
});

const nodeByKey = new Map(network.nodes.map(node => [node.key, node]));
const simulationNodes = network.simulationNodeKeys?.map(key => nodeByKey.get(key));
if (!simulationNodes?.length || simulationNodes.some(node => !node)) {
  throw new Error('The Midtown road network must identify its simulation-area nodes.');
}
const nodeBounds = simulationNodes.reduce((bounds, node) => ({
  minX: Math.min(bounds.minX, node.x),
  maxX: Math.max(bounds.maxX, node.x),
  minY: Math.min(bounds.minY, node.y),
  maxY: Math.max(bounds.maxY, node.y)
}), { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity });
const centerX = (nodeBounds.minX + nodeBounds.maxX) / 2;
const centerY = (nodeBounds.minY + nodeBounds.maxY) / 2;
const halfWidth = Math.max((nodeBounds.maxX - nodeBounds.minX) / 2, 1e-6);
const halfHeight = Math.max((nodeBounds.maxY - nodeBounds.minY) / 2, 1e-6);
const physicalEdges = new Map();
for (const edge of network.edges) {
  const from = nodeByKey.get(edge.from);
  const to = nodeByKey.get(edge.to);
  if (!from || !to) {
    throw new Error(`Road edge ${edge.from} -> ${edge.to} references an unknown node.`);
  }
  const key = [edge.from, edge.to].sort().join('|');
  if (!physicalEdges.has(key)) physicalEdges.set(key, { ...edge, key });
}

const degreeByNode = new Map(network.nodes.map(node => [node.key, 0]));
for (const edge of physicalEdges.values()) {
  degreeByNode.set(edge.from, degreeByNode.get(edge.from) + 1);
  degreeByNode.set(edge.to, degreeByNode.get(edge.to) + 1);
}

const segmentsBySource = { nyc_dot: 0, road_network_prior: 0 };
const segmentsByHighway = {};
const matchedSensorIds = new Set();
const segments = [];
for (const edge of physicalEdges.values()) {
  const from = nodeByKey.get(edge.from);
  const to = nodeByKey.get(edge.to);
  const midpoint = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const connection = clamp(
    (Math.max(degreeByNode.get(edge.from), degreeByNode.get(edge.to)) - 2) / 2,
    0,
    1
  );
  const centrality = clamp(
    1 - Math.max(
      Math.abs((midpoint.x - centerX) / halfWidth),
      Math.abs((midpoint.y - centerY) / halfHeight)
    ),
    0,
    1
  );
  const prior = (roadTrafficPrior[edge.highway] ?? 0.24) +
    connection * 0.18 + centrality * 0.18;
  let nearest;
  if (!['cycleway', 'path', 'service'].includes(edge.highway)) {
    for (const sensor of sourceLinks) {
      const distanceKm = distanceToPolyline(midpoint, sensor.points);
      if (!nearest || distanceKm < nearest.distanceKm) {
        nearest = { sensor, distanceKm };
      }
    }
  }

  if (nearest?.distanceKm <= maximumSnapDistanceKm) {
    const expectedSpeedMph = referenceSpeedMph[edge.highway] ?? 25;
    const speedRatio = clamp(nearest.sensor.speedMph / expectedSpeedMph, 0, 1);
    const observedTraffic = 0.2 + (1 - speedRatio) * 2.5;
    segments.push({
      key: edge.key,
      congestion: Number(observedTraffic.toFixed(3)),
      source: 'nyc_dot',
      sensorId: nearest.sensor.sid,
      observedSpeedMph: Number(nearest.sensor.speedMph.toFixed(2)),
      sensorSamples: nearest.sensor.sampleCount,
      snapDistanceMeters: Number((nearest.distanceKm * 1000).toFixed(1))
    });
    matchedSensorIds.add(nearest.sensor.sid);
    segmentsBySource.nyc_dot += 1;
  } else {
    segments.push({
      key: edge.key,
      congestion: Number(clamp(prior, 0.08, 1.3).toFixed(3)),
      source: 'road_network_prior'
    });
    segmentsBySource.road_network_prior += 1;
  }
  segmentsByHighway[edge.highway] = (segmentsByHighway[edge.highway] ?? 0) + 1;
}

segments.sort((left, right) => left.key.localeCompare(right.key));
const profile = {
  version: 1,
  source: {
    provider: 'New York City Department of Transportation',
    dataset: 'E-ZPass Readers 2026',
    datasetId: '6a2s-2t65',
    url: 'https://data.cityofnewyork.us/Transportation/EZ-Pass-Readers-2026/6a2s-2t65',
    snapshotTimestamp,
    aggregationPeriodSeconds: Number(rows[0].aggregation_period_sec),
    observedSpeedUnit: 'feet per second'
  },
  method: {
    spatialMatchRadiusMeters: maximumSnapDistanceKm * 1000,
    observedVehicleSpeedIsCongestionProxy: true,
    referenceSpeedMphByHighway: referenceSpeedMph,
    observedTrafficIndex: '0.2 + 2.5 * clamp(1 - observedSpeedMph / referenceSpeedMph, 0, 1)',
    unmatchedRoadPrior: 'OSM highway class, intersection degree, and distance from the simulation-area edge',
    interpretation: 'Motor-vehicle speed estimates spatial congestion; it is not an e-bike speed measurement.'
  },
  coverage: {
    sourceLinks: rows.length,
    activeSensorsMapped: matchedSensorIds.size,
    matchedRoadSegments: segmentsBySource.nyc_dot,
    unmatchedRoadSegments: segmentsBySource.road_network_prior,
    totalRoadSegments: segments.length,
    segmentsByHighway,
    segmentsBySource
  },
  segments
};

await mkdir(dirname(outputFile), { recursive: true });
await writeFile(outputFile, `${JSON.stringify(profile)}\n`, 'utf8');
console.log(JSON.stringify({ outputFile, coverage: profile.coverage }, null, 2));
