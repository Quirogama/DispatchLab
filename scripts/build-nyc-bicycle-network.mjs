import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const [osmPath, foodPath, outputPath] = process.argv.slice(2);
const inputOsm = resolve(osmPath ?? 'data/nyc-midtown/osm-midtown-raw.json');
const inputFood = resolve(foodPath ?? 'data/nyc-midtown/osm-midtown-food.json');
const output = resolve(outputPath ??
  'src/main/resources/static/data/manhattan-midtown-bicycle-network.json');
const bbox = { south: 40.748, west: -74.015, north: 40.765, east: -73.966 };
const acceptedHighways = new Set([
  'primary', 'secondary', 'tertiary', 'residential', 'unclassified',
  'living_street', 'service', 'cycleway', 'path'
]);
const excludedAccess = new Set(['no', 'private', 'permit', 'residents', 'customers']);
const excludedBicycle = new Set(['no', 'private', 'dismount', 'use_sidepath']);
const excludedServices = new Set(['driveway', 'parking_aisle', 'emergency_access']);
const earthRadiusKm = 6371.0088;

function haversineKm(left, right) {
  const toRadians = Math.PI / 180;
  const latitudeDelta = (right.lat - left.lat) * toRadians;
  const longitudeDelta = (right.lon - left.lon) * toRadians;
  const latitude1 = left.lat * toRadians;
  const latitude2 = right.lat * toRadians;
  const chord = Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(latitude1) * Math.cos(latitude2) *
    Math.sin(longitudeDelta / 2) ** 2;
  return 2 * earthRadiusKm * Math.asin(Math.sqrt(chord));
}

function isBicycleWay(tags) {
  if (!acceptedHighways.has(tags.highway) || tags.motorroad === 'yes') return false;
  if (excludedServices.has(tags.service)) return false;
  if (excludedBicycle.has(tags.bicycle)) return false;
  if (!tags.bicycle && excludedAccess.has(tags.access)) return false;
  if (tags.highway === 'path' &&
    !['yes', 'designated', 'permissive'].includes(tags.bicycle)) return false;
  return true;
}

function directedSegments(nodeIds, tags) {
  const segments = nodeIds.slice(1).map((to, index) => [nodeIds[index], to]);
  const reverse = segments.map(([from, to]) => [to, from]);
  const bikeOneway = tags['oneway:bicycle'] ?? tags['bicycle:oneway'];
  const hasContraflow = tags['bicycle:backward'] === 'yes' ||
    ['cycleway', 'cycleway:left', 'cycleway:right', 'cycleway:both']
      .some(key => /opposite/i.test(tags[key] ?? ''));

  if (bikeOneway === 'no' || hasContraflow) return [...segments, ...reverse];
  if (bikeOneway === '-1') return reverse;
  if (bikeOneway === 'yes') return segments;

  if (['yes', '1', 'true', '-1'].includes(tags.oneway) ||
    tags.junction === 'roundabout') {
    return tags.oneway === '-1' ? reverse : segments;
  }

  return [...segments, ...reverse];
}

function largestStrongComponent(nodeKeys, adjacency) {
  const reverse = new Map(nodeKeys.map(key => [key, []]));
  for (const [from, edges] of adjacency) {
    for (const edge of edges) reverse.get(edge.to).push(from);
  }

  const visited = new Set();
  const order = [];
  for (const start of nodeKeys) {
    if (visited.has(start)) continue;
    visited.add(start);
    const stack = [{ key: start, index: 0 }];
    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      const edges = adjacency.get(frame.key) ?? [];
      if (frame.index < edges.length) {
        const next = edges[frame.index++].to;
        if (!visited.has(next)) {
          visited.add(next);
          stack.push({ key: next, index: 0 });
        }
      } else {
        order.push(frame.key);
        stack.pop();
      }
    }
  }

  visited.clear();
  let largest = [];
  for (let index = order.length - 1; index >= 0; index -= 1) {
    const start = order[index];
    if (visited.has(start)) continue;
    const component = [];
    const stack = [start];
    visited.add(start);
    while (stack.length > 0) {
      const key = stack.pop();
      component.push(key);
      for (const previous of reverse.get(key) ?? []) {
        if (visited.has(previous)) continue;
        visited.add(previous);
        stack.push(previous);
      }
    }
    if (component.length > largest.length) largest = component;
  }

  return new Set(largest);
}

function project(node, origin) {
  const latitudeKm = 110.574;
  const longitudeKm = 111.32 * Math.cos(origin.lat * Math.PI / 180);
  return {
    x: (node.lon - origin.lon) * longitudeKm,
    y: (node.lat - origin.lat) * latitudeKm
  };
}

function isInsideBounds(point) {
  return point.lat >= bbox.south && point.lat <= bbox.north &&
    point.lon >= bbox.west && point.lon <= bbox.east;
}

const osm = JSON.parse(await readFile(inputOsm, 'utf8'));
const food = JSON.parse(await readFile(inputFood, 'utf8'));
const rawNodes = new Map(osm.elements
  .filter(element => element.type === 'node')
  .map(element => [element.id, { id: element.id, lat: element.lat, lon: element.lon }]));
const edgeMap = new Map();
let includedWayCount = 0;

for (const way of osm.elements.filter(element => element.type === 'way')) {
  const tags = way.tags ?? {};
  if (!isBicycleWay(tags)) continue;
  const nodeIds = way.nodes.filter(id => rawNodes.has(id));
  if (nodeIds.length < 2) continue;
  includedWayCount += 1;

  for (const [fromId, toId] of directedSegments(nodeIds, tags)) {
    const from = rawNodes.get(fromId);
    const to = rawNodes.get(toId);
    const distanceKm = haversineKm(from, to);
    if (distanceKm <= 0) continue;
    const fromKey = `osm:${fromId}`;
    const toKey = `osm:${toId}`;
    const pair = `${fromKey}>${toKey}`;
    const existing = edgeMap.get(pair);
    if (!existing || distanceKm < existing.distanceKm) {
      edgeMap.set(pair, {
        from: fromKey,
        to: toKey,
        distanceKm,
        highway: tags.highway,
        cycleway: tags.cycleway ?? null
      });
    }
  }
}

const adjacency = new Map();
for (const edge of edgeMap.values()) {
  if (!adjacency.has(edge.from)) adjacency.set(edge.from, []);
  adjacency.get(edge.from).push({ to: edge.to });
}
for (const edges of adjacency.values()) {
  edges.sort((left, right) => left.to.localeCompare(right.to));
}
const sourceNodeKeys = [...new Set([
  ...adjacency.keys(),
  ...[...edgeMap.values()].map(edge => edge.to)
])].sort();
const coreKeys = largestStrongComponent(sourceNodeKeys, adjacency);
const origin = {
  lat: (bbox.south + bbox.north) / 2,
  lon: (bbox.west + bbox.east) / 2
};
const nodes = [...coreKeys].map(key => {
  const id = Number(key.slice('osm:'.length));
  const raw = rawNodes.get(id);
  return { key, id, lat: raw.lat, lon: raw.lon, ...project(raw, origin) };
}).sort((left, right) => left.key.localeCompare(right.key));
const nodeByKey = new Map(nodes.map(node => [node.key, node]));
const edges = [...edgeMap.values()]
  .filter(edge => coreKeys.has(edge.from) && coreKeys.has(edge.to))
  .sort((left, right) => left.from.localeCompare(right.from) || left.to.localeCompare(right.to));

const minX = Math.min(...nodes.map(node => node.x));
const maxX = Math.max(...nodes.map(node => node.x));
const minY = Math.min(...nodes.map(node => node.y));
const maxY = Math.max(...nodes.map(node => node.y));
const bounds = { minX, maxX, minY, maxY };
const simulationNodeKeys = nodes
  .filter(isInsideBounds)
  .map(node => node.key);
const simulationNodes = simulationNodeKeys.map(key => nodeByKey.get(key));
if (simulationNodes.length === 0) {
  throw new Error('The bicycle network has no routeable nodes inside the study bounds.');
}
const projectedCorners = [
  project({ lat: bbox.south, lon: bbox.west }, origin),
  project({ lat: bbox.south, lon: bbox.east }, origin),
  project({ lat: bbox.north, lon: bbox.west }, origin),
  project({ lat: bbox.north, lon: bbox.east }, origin)
];
const studyBounds = {
  minX: Math.min(...projectedCorners.map(point => point.x)),
  maxX: Math.max(...projectedCorners.map(point => point.x)),
  minY: Math.min(...projectedCorners.map(point => point.y)),
  maxY: Math.max(...projectedCorners.map(point => point.y))
};
const depotTargets = [
  [0.15, 0.2], [0.85, 0.2], [0.15, 0.8], [0.85, 0.8]
];
const depotKeys = depotTargets.map(([xRatio, yRatio]) => {
  const x = studyBounds.minX + ((studyBounds.maxX - studyBounds.minX) * xRatio);
  const y = studyBounds.minY + ((studyBounds.maxY - studyBounds.minY) * yRatio);
  return simulationNodes.reduce((best, node) =>
    Math.hypot(node.x - x, node.y - y) < Math.hypot(best.x - x, best.y - y)
      ? node
      : best
  ).key;
});

const requestWeights = {
  restaurant: 1,
  fast_food: 1.1,
  food_court: 1,
  cafe: 0.5
};
const requestLocations = [];
let unsnappedLocations = 0;
for (const element of food.elements) {
  const kind = element.tags?.amenity;
  const weight = requestWeights[kind];
  if (!weight) continue;
  const point = element.type === 'node'
    ? { lat: element.lat, lon: element.lon }
    : element.center;
  if (!point || point.lat < bbox.south || point.lat > bbox.north ||
    point.lon < bbox.west || point.lon > bbox.east) continue;

  const projected = project(point, origin);
  let closest = null;
  let closestDistance = Infinity;
  for (const node of simulationNodes) {
    const distance = Math.hypot(node.x - projected.x, node.y - projected.y);
    if (distance < closestDistance) {
      closest = node;
      closestDistance = distance;
    }
  }
  if (!closest || closestDistance > 0.2) {
    unsnappedLocations += 1;
    continue;
  }
  requestLocations.push({ key: closest.key, kind, weight });
}

const outputData = {
  formatVersion: 1,
  layout: 'manhattan_midtown_bicycle',
  city: 'Manhattan, Midtown, New York City',
  source: {
    provider: 'OpenStreetMap contributors',
    attribution: '© OpenStreetMap contributors',
    license: 'Open Database License (ODbL) 1.0',
    timestamp: osm.osm3s?.timestamp_osm_base ?? null,
    bbox,
    bicycleAccessFilter: {
      includedHighways: [...acceptedHighways],
      excludedBicycleValues: [...excludedBicycle],
      excludedAccessValues: [...excludedAccess],
      excludedServices: [...excludedServices],
      directedOneWayHandling: 'oneway:bicycle, bicycle:oneway, opposite cycleways and bicycle:backward are honored'
    },
    requestLocationProxy: 'OSM food-service POIs; not observed delivery orders'
  },
  geometryBounds: {
    south: Math.min(...nodes.map(node => node.lat)),
    west: Math.min(...nodes.map(node => node.lon)),
    north: Math.max(...nodes.map(node => node.lat)),
    east: Math.max(...nodes.map(node => node.lon))
  },
  network: {
    sourceNodeCount: sourceNodeKeys.length,
    stronglyConnectedNodeCount: nodes.length,
    sourceDirectedEdgeCount: edgeMap.size,
    retainedDirectedEdgeCount: edges.length,
    includedWayCount,
    excludedFromStrongComponent: sourceNodeKeys.length - nodes.length
  },
  bounds,
  depotNodeKeys: depotKeys,
  simulationNodeKeys,
  nodes,
  edges,
  requestLocations
};

await mkdir(dirname(output), { recursive: true });
await writeFile(output, `${JSON.stringify(outputData)}\n`);
console.log(JSON.stringify({
  output,
  nodes: nodes.length,
  directedEdges: edges.length,
  includedWays: includedWayCount,
  simulationNodes: simulationNodes.length,
  foodLocations: requestLocations.length,
  unsnappedLocations
}, null, 2));
