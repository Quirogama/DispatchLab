export const GRID_EDGE_DISTANCE_KM = 0.5;

function calculateCongestion(from, to, columns, rows) {
  const midpointX = (from.x + to.x) / 2;
  const midpointY = (from.y + to.y) / 2;
  const centerX = (columns - 1) / 2;
  const centerY = (rows - 1) / 2;
  const radiusX = Math.max(1, columns * 0.32);
  const radiusY = Math.max(1, rows * 0.4);
  const distanceFromCenter = Math.hypot(
    (midpointX - centerX) / radiusX,
    (midpointY - centerY) / radiusY
  );
  const centrality = Math.max(0, 1 - distanceFromCenter);
  const centralArterial = (
    (from.x === to.x && Math.abs(midpointX - centerX) <= 0.5) ||
    (from.y === to.y && Math.abs(midpointY - centerY) <= 1)
  ) ? centrality * 0.2 : 0;
  return 0.25 + (1.53 * Math.pow(centrality, 1.2)) + centralArterial;
}

function isRadialSpoke(from, to, columns, rows) {
  const centerX = (columns - 1) / 2;
  const centerY = (rows - 1) / 2;
  const halfWidth = Math.max(1, (columns - 1) / 2);
  const halfHeight = Math.max(1, (rows - 1) / 2);
  const midpointX = (from.x + to.x) / 2;
  const midpointY = (from.y + to.y) / 2;
  const normalizedX = (midpointX - centerX) / halfWidth;
  const normalizedY = (midpointY - centerY) / halfHeight;
  return Math.abs(Math.abs(normalizedX) - Math.abs(normalizedY)) <= 0.12;
}

function isRingRoad(from, to, columns, rows) {
  const left = Math.round((columns - 1) * 0.28);
  const right = columns - 1 - left;
  const top = Math.max(1, Math.round((rows - 1) * 0.25));
  const bottom = rows - 1 - top;
  if (top >= bottom || left >= right) return false;

  const horizontal = from.y === to.y &&
    (from.y === top || from.y === bottom) &&
    Math.min(from.x, to.x) >= left &&
    Math.max(from.x, to.x) <= right;
  const vertical = from.x === to.x &&
    (from.x === left || from.x === right) &&
    Math.min(from.y, to.y) >= top &&
    Math.max(from.y, to.y) <= bottom;
  return horizontal || vertical;
}

export function buildGridGraph({ columns = 12, rows = 8, layout = 'grid' } = {}) {
  const supportedLayouts = ['grid', 'radial', 'river'];
  if (!supportedLayouts.includes(layout)) {
    throw new Error(`Unsupported city layout: ${layout}`);
  }

  const nodes = [];
  const adjacency = new Map();
  const riverRow = Math.floor(rows / 2) - 1;
  const bridgeColumns = new Set([
    Math.round((columns - 1) * 0.2),
    Math.floor((columns - 1) / 2),
    Math.round((columns - 1) * 0.8)
  ]);

  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < columns; x += 1) {
      const key = `${x},${y}`;
      nodes.push({ x, y, key });
      adjacency.set(key, []);
    }
  }

  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < columns; x += 1) {
      const key = `${x},${y}`;
      const current = { x, y };
      const neighbors = adjacency.get(key);

      const candidateNeighbors = [
        { x: x + 1, y },
        { x, y: y + 1 },
        { x: x - 1, y },
        { x, y: y - 1 }
      ];

      const addEdge = (neighbor, roadType = {}) => {
        if (neighbor.x < 0 || neighbor.y < 0 || neighbor.x >= columns || neighbor.y >= rows) return;
        const crossesRiver = (
          (current.y === riverRow && neighbor.y === riverRow + 1) ||
          (neighbor.y === riverRow && current.y === riverRow + 1)
        );
        const bridge = layout === 'river' && crossesRiver;
        if (bridge && !bridgeColumns.has(current.x)) return;
        const congestion = calculateCongestion(current, neighbor, columns, rows);
        const distanceKm = Math.hypot(neighbor.x - current.x, neighbor.y - current.y) *
          GRID_EDGE_DISTANCE_KM;
        neighbors.push({
          x: neighbor.x,
          y: neighbor.y,
          congestion,
          traffic: 0,
          baseSpeed: 1,
          distanceKm,
          bridge,
          ...roadType,
          weight: distanceKm * (1 + congestion * 1.8)
        });
      };

      candidateNeighbors.forEach(neighbor => {
        const crossesRiver = (
          (current.y === riverRow && neighbor.y === riverRow + 1) ||
          (neighbor.y === riverRow && current.y === riverRow + 1)
        );
        if (layout === 'river' && crossesRiver && !bridgeColumns.has(current.x)) return;
        addEdge(neighbor, {
          ring: layout === 'radial' && isRingRoad(current, neighbor, columns, rows)
        });
      });

      if (layout === 'radial') {
        [
          { x: x + 1, y: y + 1 },
          { x: x + 1, y: y - 1 },
          { x: x - 1, y: y + 1 },
          { x: x - 1, y: y - 1 }
        ].forEach(neighbor => {
          if (isRadialSpoke(current, neighbor, columns, rows)) {
            addEdge(neighbor, { spoke: true });
          }
        });
      }

      adjacency.set(key, neighbors);
    }
  }

  return {
    columns,
    rows,
    layout,
    nodes,
    adjacency,
    nodeByKey: new Map(nodes.map(node => [node.key, node]))
  };
}

export function buildRoadNetworkGraph(network, bikeSpeedProfile = null, trafficProfile = null) {
  if (!network || !Array.isArray(network.nodes) || network.nodes.length === 0 ||
    !Array.isArray(network.edges) || network.edges.length === 0 ||
    typeof network.layout !== 'string') {
    throw new Error('Road network data must include a layout, nodes and directed edges.');
  }
  const bounds = network.bounds;
  if (!bounds || !Number.isFinite(bounds.minX) || !Number.isFinite(bounds.maxX) ||
    !Number.isFinite(bounds.minY) || !Number.isFinite(bounds.maxY) ||
    bounds.maxX <= bounds.minX || bounds.maxY <= bounds.minY) {
    throw new Error('Road network data must include finite, non-empty map bounds.');
  }
  if (!Array.isArray(network.depotNodeKeys) || network.depotNodeKeys.length === 0) {
    throw new Error('Road network data must include at least one depot node.');
  }

  const nodes = network.nodes.map(node => {
    if (typeof node.key !== 'string' || !Number.isFinite(node.x) ||
      !Number.isFinite(node.y)) {
      throw new Error('Road network nodes require a string key and finite map coordinates.');
    }
    return { ...node };
  });
  const nodeByKey = new Map(nodes.map(node => [node.key, node]));
  if (nodeByKey.size !== nodes.length) {
    throw new Error('Road network node keys must be unique.');
  }

  let trafficBySegment = null;
  if (trafficProfile !== null) {
    if (trafficProfile?.version !== 1 || !Array.isArray(trafficProfile.segments)) {
      throw new Error('The traffic profile must include version 1 segment observations.');
    }
    trafficBySegment = new Map();
    trafficProfile.segments.forEach(segment => {
      if (typeof segment.key !== 'string' || !Number.isFinite(segment.congestion) ||
        segment.congestion < 0.08 || segment.congestion > 3.5 ||
        !['nyc_dot', 'road_network_prior'].includes(segment.source) ||
        trafficBySegment.has(segment.key)) {
        throw new Error('Traffic profile segments require unique keys, valid sources and congestion values.');
      }
      trafficBySegment.set(segment.key, segment);
    });
    const networkSegments = new Set(network.edges.map(edge =>
      [edge.from, edge.to].sort().join('|')
    ));
    if (trafficBySegment.size !== networkSegments.size ||
      [...networkSegments].some(key => !trafficBySegment.has(key))) {
      throw new Error('Traffic profile must cover every physical road segment exactly once.');
    }
  }

  const adjacency = new Map(nodes.map(node => [node.key, []]));
  network.edges.forEach(sourceEdge => {
    const from = nodeByKey.get(sourceEdge.from);
    const to = nodeByKey.get(sourceEdge.to);
    if (!from || !to || !Number.isFinite(sourceEdge.distanceKm) || sourceEdge.distanceKm <= 0) {
      throw new Error('Road network edges must connect known nodes with positive distances.');
    }

    const segmentKey = [from.key, to.key].sort().join('|');
    const profileSegment = trafficBySegment?.get(segmentKey);
    const congestion = profileSegment?.congestion ?? 0.2;
    adjacency.get(from.key).push({
      key: to.key,
      x: to.x,
      y: to.y,
      distanceKm: sourceEdge.distanceKm,
      highway: sourceEdge.highway,
      cycleway: sourceEdge.cycleway,
      congestion,
      traffic: 0,
      trafficSource: profileSegment?.source ?? 'default',
      segmentKey,
      weight: sourceEdge.distanceKm * (1 + congestion * 1.8)
    });
  });

  const simulationNodeKeys = network.simulationNodeKeys ?? nodes.map(node => node.key);
  const simulationNodes = simulationNodeKeys.map(key => {
    const node = nodeByKey.get(key);
    if (!node) throw new Error(`Road network simulation area references unknown node ${key}.`);
    return node;
  });
  if (simulationNodes.length === 0) {
    throw new Error('Road network simulation area must contain at least one node.');
  }
  const viewportBounds = simulationNodes.reduce((result, node) => ({
    minX: Math.min(result.minX, node.x),
    maxX: Math.max(result.maxX, node.x),
    minY: Math.min(result.minY, node.y),
    maxY: Math.max(result.maxY, node.y)
  }), { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity });
  const depotNodes = (network.depotNodeKeys ?? []).map(key => {
    const node = nodeByKey.get(key);
    if (!node) throw new Error(`Road network depot references unknown node ${key}.`);
    return node;
  });
  const requestLocations = (network.requestLocations ?? []).map(location => {
    const node = nodeByKey.get(location.key);
    if (!node || !Number.isFinite(location.weight) || location.weight <= 0) {
      throw new Error('Road network demand locations must reference known nodes with positive weights.');
    }
    return { node, kind: location.kind, weight: location.weight };
  });

  if (bikeSpeedProfile &&
    (!Number.isFinite(bikeSpeedProfile.overall?.medianKmh) ||
      bikeSpeedProfile.overall.medianKmh <= 0 ||
      !Array.isArray(bikeSpeedProfile.hourly) ||
      bikeSpeedProfile.hourly.length === 0)) {
    throw new Error('The bicycle speed profile must include an overall median and hourly observations.');
  }

  return {
    columns: 0,
    rows: 0,
    layout: network.layout,
    kind: 'osm-bike',
    nodes,
    nodeByKey,
    adjacency,
    bounds: network.bounds,
    viewportBounds,
    simulationNodes,
    depotNodes,
    requestLocations,
    bikeSpeedProfile
  };
}

export function toNodeKey(node) {
  return node?.key ?? `${node.x},${node.y}`;
}

export function getEdge(graph, from, to) {
  const fromKey = toNodeKey(from);
  const toKey = toNodeKey(to);
  return (graph.adjacency.get(fromKey) ?? []).find((edge) => toNodeKey(edge) === toKey) ?? null;
}

export function getEffectiveTraffic(edge) {
  if (!edge) return 0.2;
  const traffic = Number(edge.traffic ?? 0);
  const base = Number(edge.congestion ?? 0.2);
  return Math.min(3.5, Math.max(0.2, base + traffic));
}

export function recomputeEdgeWeights(graph) {
  graph.nodes.forEach((node) => {
    const key = toNodeKey(node);
    const neighbors = graph.adjacency.get(key) ?? [];
    neighbors.forEach((edge) => {
      const traffic = getEffectiveTraffic(edge);
      edge.weight = edge.distanceKm * (1 + traffic * 1.8);
    });
  });
}

export function nearestNode(graph, point) {
  let best = graph.nodes[0] ?? { x: 0, y: 0 };
  let bestDistance = Infinity;

  for (const node of graph.nodes) {
    const dx = node.x - point.x;
    const dy = node.y - point.y;
    const distance = (dx * dx) + (dy * dy);

    if (distance < bestDistance) {
      bestDistance = distance;
      best = graph.kind === 'osm-bike' ? node : { x: node.x, y: node.y };
    }
  }

  return best;
}

export function shortestPath(graph, start, end, edgeCost = edge => edge.weight ?? 1) {
  const startKey = toNodeKey(start);
  const endKey = toNodeKey(end);
  const costs = new Map([[startKey, 0]]);
  const previous = new Map();
  let sequence = 0;
  const queue = [{ key: startKey, cost: 0, sequence: sequence++ }];
  const compare = (left, right) => left.cost - right.cost || left.sequence - right.sequence;

  const push = (item) => {
    queue.push(item);
    let index = queue.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (compare(queue[parent], queue[index]) <= 0) break;
      [queue[parent], queue[index]] = [queue[index], queue[parent]];
      index = parent;
    }
  };

  const pop = () => {
    const first = queue[0];
    const last = queue.pop();
    if (queue.length > 0 && last) {
      queue[0] = last;
      let index = 0;
      while (true) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallest = index;
        if (left < queue.length && compare(queue[left], queue[smallest]) < 0) smallest = left;
        if (right < queue.length && compare(queue[right], queue[smallest]) < 0) smallest = right;
        if (smallest === index) break;
        [queue[index], queue[smallest]] = [queue[smallest], queue[index]];
        index = smallest;
      }
    }
    return first;
  };

  while (queue.length > 0) {
    const current = pop();
    const currentKey = current.key;
    if (current.cost > (costs.get(currentKey) ?? Infinity)) continue;
    if (currentKey === endKey) break;

    for (const neighbor of graph.adjacency.get(currentKey) ?? []) {
      const neighborKey = toNodeKey(neighbor);
      const edgeWeight = edgeCost(neighbor);
      const candidateCost = (costs.get(currentKey) ?? Infinity) + edgeWeight;

      if (candidateCost < (costs.get(neighborKey) ?? Infinity)) {
        costs.set(neighborKey, candidateCost);
        previous.set(neighborKey, currentKey);
        push({ key: neighborKey, cost: candidateCost, sequence: sequence++ });
      }
    }
  }

  if (!previous.has(endKey) && startKey !== endKey) {
    return [{ ...start }];
  }

  const route = [];
  let cursor = endKey;

  while (cursor) {
    const node = graph.nodeByKey?.get(cursor);
    if (node && graph.kind === 'osm-bike') {
      route.unshift({ ...node });
    } else if (node) {
      route.unshift({ x: node.x, y: node.y });
    } else {
      const [x, y] = cursor.split(',').map(Number);
      route.unshift({ x, y });
    }
    cursor = previous.get(cursor) ?? null;
  }

  return route.length > 0 ? route : [{ ...start }];
}

export function nodeDistance(graph, start, end) {
  const route = shortestPath(graph, start, end, edge => edge.distanceKm ?? GRID_EDGE_DISTANCE_KM);
  return route.slice(1).reduce((total, node, index) => {
    const previous = route[index];
    const edge = getEdge(graph, previous, node);
    return total + (edge?.distanceKm ??
      Math.hypot(node.x - previous.x, node.y - previous.y) * GRID_EDGE_DISTANCE_KM);
  }, 0);
}

export function orderRequests(requests, policy) {
  return [...requests].sort((a, b) => policy === 'priority'
    ? (b.priority - a.priority) || (a.createdAt - b.createdAt)
    : a.createdAt - b.createdAt);
}
