import {
    buildRoadNetworkGraph,
    nearestNode,
    getEffectiveTraffic,
    getEdge,
    toNodeKey
} from './dispatch-logic.js?v=20270101-1';
import { calculateMetrics, summarizeRun } from './metrics.js?v=20261230-1';
import { t } from './i18n.js?v=20270102-3';
import {
    addSimulationRequest,
    advanceSimulation,
    createSimulationState,
    DEFAULT_DEMAND_DELAY_SECONDS,
    SIMULATION_STEP_MILLISECONDS,
    generateScenarioEvents,
} from './simulation-engine.js?v=20270102-1';

const canvas = document.querySelector('#board');
const context = canvas.getContext('2d');
const algorithmInput = document.querySelector('#algorithm');
const cityLayoutInput = document.querySelector('#cityLayout');
const demandInput = document.querySelector('#demand');
const courierInput = document.querySelector('#courierCount');
const playButton = document.querySelector('#playButton');
const resetButton = document.querySelector('#resetButton');
const exportJsonButton = document.querySelector('#exportJsonButton');
const exportCsvButton = document.querySelector('#exportCsvButton');
const reportButton = document.querySelector('#reportButton');
const runState = document.querySelector('#runState');
const statusLine = document.querySelector('#statusLine');
const resultsDialog = document.querySelector('#resultsDialog');
const resultsDialogEyebrow = document.querySelector('#resultsDialogEyebrow');
const resultsDialogTitle = document.querySelector('#resultsDialogTitle');
const resultsDialogMessage = document.querySelector('#resultsDialogMessage');
const closeResultsDialogButton = document.querySelector('#closeResultsDialogButton');
const viewDetailedResultsButton = document.querySelector('#viewDetailedResultsButton');
const compareDialog = document.querySelector('#compareDialog');
const compareDialogEyebrow = document.querySelector('#compareDialogEyebrow');
const compareDialogTitle = document.querySelector('#compareDialogTitle');
const compareDialogMessage = document.querySelector('#compareDialogMessage');
const compareDialogActions = document.querySelector('#compareDialogActions');
const cancelCompareButton = document.querySelector('#cancelCompareButton');
const continueSingleRunButton = document.querySelector('#continueSingleRunButton');
const compareDetailedResultsButton = document.querySelector('#compareDetailedResultsButton');
const confirmCompareButton = document.querySelector('#confirmCompareButton');
const compareButton = document.querySelector('#compareButton');
let showingScenarioRecommendation = false;
const singleRunControls = [
    algorithmInput,
    cityLayoutInput,
    demandInput,
    courierInput,
    document.querySelector('#seed')
];
const grid = { columns: 15, rows: 6 };
const SIMULATION_DURATION_SECONDS = 7200;
const SINGLE_RUN_DURATION_SECONDS = 2700;
const SINGLE_RUN_MAX_DURATION_SECONDS = SIMULATION_DURATION_SECONDS;
const MANHATTAN_LAYOUT = 'manhattan_midtown_bicycle';
const SINGLE_RUN_SPEED = 240;
const SINGLE_RUN_STEP_MILLISECONDS = 100;
const MANHATTAN_SINGLE_RUN_SPEED = 480;
const MANHATTAN_SINGLE_RUN_STEP_MILLISECONDS = 500;
const MAX_FRAME_DELTA_MS = 50;
const INDIVIDUAL_RUN_RETURN_KEY = 'dispatchlab.individual-run-return';
let activeDurationSeconds = SIMULATION_DURATION_SECONDS;
let singleRunAccumulator = 0;
let previousCourierPositions = null;
const syntheticCanvasRatio = 5.25 / grid.columns;
const depots = [{ x: 1, y: 1 }, { x: 13, y: 1 }, { x: 2, y: 4 }, { x: 12, y: 4 }];
const requestColors = ['#e5684c', '#f09b52', '#c94f59'];
const courierNames = ['Maya', 'Leo', 'Nora', 'Sam', 'Iris', 'Alex', 'Zoe', 'Noah', 'Lina', 'Kai'];
const algorithmLabels = {
    first_available: 'First available strategy',
    independent: 'Independent strategy',
    self_selection: 'Self-selection strategy',
    traffic: 'Traffic-aware strategy',
    nearest: 'Nearest courier'
};
let state;
let animationFrame;
const experimentResults = [];
const DASHBOARD_STORAGE_KEY = 'dispatchlab.latest-experiment';
let benchmarkMode = false;
let comparisonRunning = false;
let comparisonPaused = false;
let comparisonCancelled = false;
let singleRunActive = false;
let singleRunPaused = false;
let lastSingleRunFrame = null;
let singleRunAlgorithm;
let manhattanNetworkData;
let manhattanSpeedProfile;
let manhattanTrafficProfile;
let manhattanDataPromise;

function readSeed() {
    const raw = document.querySelector('#seed').value.trim();
    if (raw === '') return 58;
    const seed = Number(raw);
    return Number.isFinite(seed) ? seed : 58;
}

function themeColor(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function graphForSelectedLayout() {
      if (cityLayoutInput.value !== MANHATTAN_LAYOUT) return null;
      if (!manhattanNetworkData || !manhattanSpeedProfile || !manhattanTrafficProfile) {
          throw new Error('Manhattan bicycle data has not finished loading.');
      }
      return buildRoadNetworkGraph(
          manhattanNetworkData,
          manhattanSpeedProfile,
          manhattanTrafficProfile
      );
}

async function loadManhattanData() {
      if (!manhattanDataPromise) {
          manhattanDataPromise = Promise.all([
              fetch('/data/manhattan-midtown-bicycle-network.json'),
              fetch('/data/manhattan-citibike-speed-profile.json'),
              fetch('/data/manhattan-dot-traffic-profile.json')
          ]).then(async ([networkResponse, profileResponse, trafficResponse]) => {
              if (!networkResponse.ok || !profileResponse.ok || !trafficResponse.ok) {
                  throw new Error(
                      `Map data request failed (${networkResponse.status}, ` +
                      `${profileResponse.status}, ${trafficResponse.status}).`
                  );
              }
              const [network, profile, trafficProfile] = await Promise.all([
                  networkResponse.json(),
                  profileResponse.json(),
                  trafficResponse.json()
              ]);
              buildRoadNetworkGraph(network, profile, trafficProfile);
              manhattanNetworkData = network;
              manhattanSpeedProfile = profile;
              manhattanTrafficProfile = trafficProfile;
          }).catch(error => {
              manhattanDataPromise = null;
              throw error;
          });
      }
      return manhattanDataPromise;
}

function canvasRatio() {
    const bounds = state?.graph?.viewportBounds ?? state?.graph?.bounds;
    return bounds
        ? (bounds.maxY - bounds.minY) / (bounds.maxX - bounds.minX)
        : syntheticCanvasRatio;
}

function updateCityLayoutNote() {
    const manhattanSelected = cityLayoutInput.value === MANHATTAN_LAYOUT;
    const layoutSource = manhattanSelected ? 'osm' : 'simulated';
    cityLayoutInput.dataset.source = layoutSource;
    const layoutKind = document.querySelector('#cityLayoutKind');
    layoutKind.textContent = t(manhattanSelected ? 'OSM' : 'SIM');
    layoutKind.dataset.source = layoutSource;
    document.querySelector('#cityLayoutNote').textContent = t(manhattanSelected
        ? 'Manhattan’s OSM bike network, Citi Bike e-bike speed proxies and an NYC DOT vehicle-speed snapshot inform the map; order demand and minute-to-minute traffic variation are simulated.'
        : 'Synthetic city layouts use generic street and traffic assumptions.');
    document.querySelector('#mapAttribution').hidden = !manhattanSelected;
    document.querySelector('#bikeDataAttribution').hidden = !manhattanSelected;
}

function createState() {
    const courierCount = Number(courierInput.value);
    const seed = readSeed();
    const graph = graphForSelectedLayout();
    return createSimulationState({
        grid,
        graph,
        depots: graph?.depotNodes ?? depots,
        courierCount,
        courierNames,
        seed,
        layout: cityLayoutInput.value,
        algorithm: algorithmInput.value,
        demandDelay: demandDelay()
    });
}

function demandDelay() { return [360, DEFAULT_DEMAND_DELAY_SECONDS, 120][Number(demandInput.value) - 1]; }

function updateDemandValue() {
    const demandRate = Math.round(3600 / demandDelay());
    const intensity = t(['Low', 'Medium', 'High'][Number(demandInput.value) - 1]);
    document.querySelector('#demandValue').textContent = `${intensity} · ${demandRate} ${t('orders/hour')}`;
}

function addRequest(station, destination) {
    addSimulationRequest(state, station, destination);
    if (!benchmarkMode) statusLine.textContent = t('New delivery request added to the queue.');
    if (!benchmarkMode) draw();
}

function resizeCanvas() {
    const bounds = canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    canvas.width = bounds.width * ratio;
    canvas.height = bounds.width * canvasRatio() * ratio;
    canvas.style.height = `${bounds.width * canvasRatio()}px`;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    draw();
}

function point(station, width, height) {
    const bounds = state.graph.viewportBounds ?? state.graph.bounds;
    if (bounds) {
        const mapWidth = bounds.maxX - bounds.minX;
        const mapHeight = bounds.maxY - bounds.minY;
        const scale = Math.min((width - 32) / mapWidth, (height - 32) / mapHeight);
        return {
            x: (width - mapWidth * scale) / 2 + (station.x - bounds.minX) * scale,
            y: (height - mapHeight * scale) / 2 + (bounds.maxY - station.y) * scale
        };
    }
    return { x: (station.x + 0.5) * width / grid.columns, y: (station.y + 0.5) * height / grid.rows };
}

function edgeTrafficColor(congestion) {
    if (congestion >= 2.2) return '#d96c4d';
    if (congestion >= 1) return '#e7b75d';
    return '#8ab7b0';
}

function drawStreetNetwork(width, height) {
    context.fillStyle = themeColor('--map-surface');
    context.fillRect(0, 0, width, height);

    if (!state.graph.bounds && state.graph.layout === 'river') {
        const riverY = Math.floor(grid.rows / 2) * height / grid.rows;
        context.beginPath();
        context.moveTo(0, riverY);
        context.lineTo(width, riverY);
        context.strokeStyle = '#39788c';
        context.lineWidth = 16;
        context.globalAlpha = 0.6;
        context.stroke();
        context.globalAlpha = 1;
    }

    const seen = new Set();
    state.graph.nodes.forEach(node => {
        const key = toNodeKey(node);
        (state.graph.adjacency.get(key) ?? []).forEach(neighbor => {
            const targetKey = toNodeKey(neighbor);
            const edgeKey = neighbor.segmentKey ?? [key, targetKey].sort().join('|');
            if (seen.has(edgeKey)) return;
            seen.add(edgeKey);

            const start = point(node, width, height);
            const end = point(neighbor, width, height);
            const congestion = getEffectiveTraffic(neighbor);
            const specialRoadWidth = neighbor.bridge
                ? 2.6
                : neighbor.ring
                    ? 1.2
                    : neighbor.spoke
                        ? 0.6
                        : 0;

            context.beginPath();
            context.moveTo(start.x, start.y);
            context.lineTo(end.x, end.y);
            context.strokeStyle = neighbor.bridge ? '#eed08a' : edgeTrafficColor(congestion);
            context.lineWidth = state.graph.bounds
                ? 0.8 + Math.min(congestion, 2.5) * 0.45 +
                    (neighbor.highway === 'cycleway' ? 0.7 : 0)
                : 1.2 + Math.min(congestion, 2.5) * 1.2 + specialRoadWidth;
            context.globalAlpha = 0.8;
            context.stroke();
        });
    });

    context.globalAlpha = 1;
    if (state.graph.bounds) return;
    context.fillStyle = themeColor('--map-node');
    context.strokeStyle = themeColor('--map-border');
    context.lineWidth = 1.1;
    state.graph.nodes.forEach(node => {
        const pointOnMap = point(node, width, height);
        context.beginPath();
        context.arc(pointOnMap.x, pointOnMap.y, 4.2, 0, Math.PI * 2);
        context.fill();
        context.stroke();
    });
}

function draw(interpolation = 1) {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    context.clearRect(0, 0, width, height);
    context.lineCap = 'round';
    drawStreetNetwork(width, height);

    (state.graph.depotNodes?.length ? state.graph.depotNodes : depots).forEach(depot => {
        const depotPoint = point(depot, width, height);
        context.fillStyle = '#168b83';
        context.beginPath();
        context.moveTo(depotPoint.x, depotPoint.y - 12);
        context.lineTo(depotPoint.x + 12, depotPoint.y);
        context.lineTo(depotPoint.x, depotPoint.y + 12);
        context.lineTo(depotPoint.x - 12, depotPoint.y);
        context.closePath();
        context.fill();
        context.fillStyle = themeColor('--map-mark');
        context.beginPath();
        context.moveTo(depotPoint.x, depotPoint.y - 4);
        context.lineTo(depotPoint.x + 4, depotPoint.y);
        context.lineTo(depotPoint.x, depotPoint.y + 4);
        context.lineTo(depotPoint.x - 4, depotPoint.y);
        context.closePath();
        context.fill();
    });

    state.requests.forEach(request => {
        const pickup = point(request.pickup, width, height);
        const destination = point(request.destination, width, height);
        context.strokeStyle = request.color;
        context.globalAlpha = 0.7;
        context.setLineDash([5, 6]);
        context.lineWidth = 2.5;
        context.beginPath();
        context.moveTo(pickup.x, pickup.y);
        context.lineTo(destination.x, destination.y);
        context.stroke();
        context.setLineDash([]);
        context.globalAlpha = 1;

        context.fillStyle = request.color;
        context.beginPath();
        context.arc(pickup.x, pickup.y, 10, 0, Math.PI * 2);
        context.fill();

        context.fillStyle = themeColor('--map-mark');
        context.beginPath();
        context.moveTo(destination.x, destination.y - 8);
        context.lineTo(destination.x + 8, destination.y + 6);
        context.lineTo(destination.x - 8, destination.y + 6);
        context.closePath();
        context.fill();
        context.strokeStyle = request.color;
        context.lineWidth = 2;
        context.stroke();
    });

    state.couriers.forEach((courier, index) => {
        const previous = previousCourierPositions?.[index];
        const displayCourier = previous
            ? {
                x: previous.x + (courier.x - previous.x) * interpolation,
                y: previous.y + (courier.y - previous.y) * interpolation
            }
            : courier;
        const courierPoint = point(displayCourier, width, height);
        const size = 12;

        const currentNode = state.graph.bounds
            ? { key: courier.routeFromKey }
            : { x: Math.round(courier.x), y: Math.round(courier.y) };
        let nextNode = null;
        if (courier.route && courier.route.length > 0) nextNode = courier.route[0];
        const currentEdge = nextNode ? getEdge(state.graph, currentNode, nextNode) : null;
        const trafficLevel = currentEdge ? getEffectiveTraffic(currentEdge) : 0.2;
        const isInTraffic = trafficLevel > 1.3;
        const isCarryingOrder = courier.status === 'delivering' || courier.status === 'at-dropoff';
        const courierColor = isCarryingOrder ? '#f4c95d' : '#3c6ecf';

        context.fillStyle = courierColor;
        context.shadowColor = isInTraffic
            ? 'rgba(217, 108, 77, 0.5)'
            : isCarryingOrder
                ? 'rgba(244, 201, 93, 0.55)'
                : 'rgba(60, 110, 207, 0.35)';
        context.shadowBlur = isInTraffic ? 15 : 10;
        context.globalAlpha = isInTraffic ? 0.75 : 1;
        context.fillRect(courierPoint.x - size / 2, courierPoint.y - size / 2, size, size);
        context.shadowBlur = 0;
        context.globalAlpha = 1;
        context.strokeStyle = isInTraffic ? '#d96c4d' : '#fffdf8';
        context.lineWidth = isInTraffic ? 3 : 2;
        context.strokeRect(courierPoint.x - size / 2, courierPoint.y - size / 2, size, size);
    });
}

function updateMetrics() {
    const metrics = calculateMetrics(state);

    document.querySelector('#delivered').textContent = metrics.delivered;
    document.querySelector('#waiting').textContent = metrics.waiting;
    document.querySelector('#serviceLevel').textContent = `${metrics.serviceLevel.toFixed(0)}%`;
    document.querySelector('#p95Delivery').textContent = `${(metrics.p95DeliveryTime / 60).toFixed(1)}m`;
    const minutes = Math.floor(state.elapsed / 60).toString().padStart(2, '0');
    const seconds = Math.floor(state.elapsed % 60).toString().padStart(2, '0');
    document.querySelector('#clock').textContent = `${minutes}:${seconds}`;
    document.querySelector('#timelineFill').style.transform = `scaleX(${Math.min(state.elapsed / activeDurationSeconds, 1)})`;
}

function renderResults() {
    const resultsList = document.querySelector('#resultsList');
    resultsList.classList.toggle('single-result', experimentResults.length === 1);
    reportButton.hidden = experimentResults.length === 0;
    resultsList.hidden = experimentResults.length === 0;
    if (experimentResults.length === 0) {
        resultsList.innerHTML = '';
        return;
    }
    resultsList.innerHTML = experimentResults.map(result => `
        <div class="result-row">
            <strong>${escapeHtml(t(algorithmLabels[result.algorithm] ?? result.algorithm))}</strong>
            <span class="result-metric ${resultClass(result, 'delivered', true)}">${result.delivered} ${t('Delivered').toLowerCase()}</span>
            <span class="result-metric ${resultClass(result, 'serviceLevel', true)}">${result.serviceLevel.toFixed(0)}% SLA</span>
        </div>
    `).join('');
}

function showResultsDialog() {
    if (!resultsDialog.open) resultsDialog.showModal();
}

function showComparisonPrompt(recommendDetails = false) {
    compareDialogEyebrow.textContent = t(recommendDetails ? 'KEEP EXPLORING' : 'RUN COMPARISON');
    compareDialogTitle.textContent = t('Compare four strategies?');
    compareDialogMessage.textContent = t(recommendDetails
        ? 'Now that you have seen one strategy in action, compare all four with the same orders. Each strategy simulates 120 minutes at an accelerated pace.'
        : 'This replays 120 simulated minutes four times using the same requests. The visual replay is accelerated and can be paused.');
    compareDialogActions.classList.toggle('recommendation-actions', recommendDetails);
    cancelCompareButton.hidden = recommendDetails;
    continueSingleRunButton.hidden = !recommendDetails ||
        !state?.elapsed ||
        state.elapsed >= SINGLE_RUN_MAX_DURATION_SECONDS;
    compareDetailedResultsButton.hidden = !recommendDetails;
    continueSingleRunButton.textContent = t('Continue single simulation');
    compareDetailedResultsButton.textContent = t('Detailed results');
    confirmCompareButton.textContent = t(recommendDetails ? 'Compare four strategies' : 'Continue');
    if (!compareDialog.open) compareDialog.showModal();
}

function summarizeForDisplay(simulationState, algorithm) {
    const result = summarizeRun(simulationState, algorithm);
    return {
        ...result,
        cityLayout: simulationState.layout,
        fleetThroughput: calculateMetrics(simulationState).fleetThroughput
    };
}

function saveDashboardSnapshot(results, mode = 'individual', durationSeconds = activeDurationSeconds) {
    localStorage.setItem(DASHBOARD_STORAGE_KEY, JSON.stringify({
        mode,
        savedAt: new Date().toISOString(),
        seed: readSeed(),
        courierCount: Number(courierInput.value),
        demand: Number(demandInput.value),
        cityLayout: cityLayoutInput.value,
        durationSeconds,
        results
    }));
}

function updateSingleRunPreview() {
    const result = summarizeForDisplay(state, singleRunAlgorithm);
    experimentResults.splice(0, experimentResults.length, result);
    saveDashboardSnapshot([result], 'individual', state.elapsed);
    renderResults();
}

function openDashboard() {
    if (experimentResults.length === 0) {
        statusLine.textContent = t('Run or compare a scenario before opening the dashboard.');
        return;
    }
    const returnPrompt = experimentResults.length === 1 &&
        state.elapsed === SINGLE_RUN_DURATION_SECONDS
        ? 'individual-45'
        : 'other';
    sessionStorage.setItem(INDIVIDUAL_RUN_RETURN_KEY, returnPrompt);
    window.location.href = '/dashboard.html';
}

function escapeHtml(value) {
    return String(value)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#039;');
}

function resultClass(result, metric, higherIsBetter) {
    if (experimentResults.length < 2) return '';
    const values = experimentResults.map(item => item[metric]);
    const best = higherIsBetter ? Math.max(...values) : Math.min(...values);
    const worst = higherIsBetter ? Math.min(...values) : Math.max(...values);
    if (best === worst || result[metric] === best) return result[metric] === best ? 'result-best' : '';
    return result[metric] === worst ? 'result-worst' : 'result-middle';
}

async function saveExperimentResults(results, durationSeconds = activeDurationSeconds) {
    const seed = readSeed();
    const payload = {
        seed,
        durationSeconds,
        courierCount: Number(courierInput.value),
        results: results.map(({ fleetThroughput, missedSla, slaEligibleOrders, cityLayout, ...result }) => result)
    };

    const response = await fetch('/api/experiments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    });

    if (!response.ok) {
        const detail = await response.text();
        throw new Error(`Experiment API returned ${response.status}: ${detail}`);
    }

    return response.json();
}

function wait(milliseconds) {
    return new Promise(resolve => window.setTimeout(resolve, milliseconds));
}

async function waitForComparisonResume() {
    while (comparisonPaused && !comparisonCancelled) await wait(100);
}

function setComparisonProgress(strategyIndex, progress) {
    const progressBar = document.querySelector('#comparisonProgress');
    const progressLabel = document.querySelector('#comparisonProgressLabel');
    const progressWrap = document.querySelector('#comparisonProgressWrap');
    if (!progressBar || !progressLabel) return;
    progressWrap.classList.add('active');
    const totalStrategies = algorithmsForComparison().length;
    progressBar.value = ((strategyIndex + progress) / totalStrategies) * 100;
    progressLabel.textContent = `Comparison ${strategyIndex + 1} / ${totalStrategies} · ${Math.round(progress * 100)}%`;
    const activeStrategy = algorithmsForComparison()[strategyIndex];
    document.querySelectorAll('.strategy-progress').forEach(row => {
        const strategy = row.dataset.strategyProgress;
        const bar = row.querySelector('progress');
        const isComplete = strategyIndex > strategyIndexFor(strategy);
        bar.value = isComplete ? 100 : strategy === activeStrategy ? progress * 100 : 0;
        row.classList.toggle('active', strategy === activeStrategy);
        row.classList.toggle('complete', isComplete);
    });
}

function setSingleRunProgress(algorithm, progress) {
    const progressBar = document.querySelector('#comparisonProgress');
    const progressLabel = document.querySelector('#comparisonProgressLabel');
    const progressWrap = document.querySelector('#comparisonProgressWrap');
    progressWrap.classList.add('active');
    progressBar.value = progress * 100;
    progressLabel.textContent = `${t('Single run')} · ${Math.round(progress * 100)}%`;
    document.querySelectorAll('.strategy-progress').forEach(row => {
        const isSelected = row.dataset.strategyProgress === algorithm;
        const bar = row.querySelector('progress');
        bar.value = isSelected ? progress * 100 : 0;
        row.classList.toggle('active', isSelected && progress < 1);
        row.classList.toggle('complete', isSelected && progress >= 1);
    });
}

function algorithmsForComparison() {
    return ['first_available', 'independent', 'self_selection', 'traffic'];
}

function strategyIndexFor(strategy) {
    return algorithmsForComparison().indexOf(strategy);
}

function finishSingleSimulation(error) {
    if (!singleRunActive) return;

    singleRunActive = false;
    singleRunPaused = false;
    lastSingleRunFrame = null;
    benchmarkMode = false;
    singleRunControls.forEach(control => { control.disabled = false; });
    document.querySelector('#compareButton').disabled = false;
    playButton.innerHTML = `<span id="playIcon">></span> ${t('Start simulation')}`;

    if (error) {
        console.error('Individual simulation failed', error);
        runState.textContent = 'PAUSED';
        runState.style.color = 'var(--coral)';
        statusLine.textContent = `${t('Simulation failed')} (${error.message}).`;
        return;
    }

    const result = summarizeForDisplay(state, singleRunAlgorithm);
    experimentResults.splice(0, experimentResults.length, result);
    saveDashboardSnapshot([result], 'individual', activeDurationSeconds);
    renderResults();
    setSingleRunProgress(singleRunAlgorithm, 1);
    runState.textContent = 'COMPLETED';
    runState.style.color = 'var(--teal)';
    statusLine.textContent = t('Simulation complete. Saving experiment...');
    saveExperimentResults([result], activeDurationSeconds)
        .then(saved => {
            if (!singleRunActive && !comparisonRunning) {
                statusLine.textContent = `${t('Experiment')} ${saved.id.slice(0, 8)} ${t('saved.')}`;
            }
        })
        .catch(saveError => {
            console.error('Unable to save experiment results.', saveError);
            if (!singleRunActive && !comparisonRunning) {
                statusLine.textContent = t('Results saved locally; server sync failed.');
            }
        });
    if (activeDurationSeconds < SINGLE_RUN_MAX_DURATION_SECONDS) {
        showComparisonPrompt(true);
    }
}

function runSingleSimulation() {
    if (singleRunActive || comparisonRunning) return;

    singleRunAlgorithm = algorithmInput.value;
    singleRunAccumulator = 0;
    const seed = readSeed();
    const courierCount = Number(courierInput.value);
    const layout = cityLayoutInput.value;
    const graph = graphForSelectedLayout();
    const scenarioDepots = graph?.depotNodes ?? depots;
    activeDurationSeconds = SINGLE_RUN_DURATION_SECONDS;
    const scenarioEvents = generateScenarioEvents({
        grid,
        graph,
        seed,
        courierCount,
        demandDelay: demandDelay(),
        durationSeconds: SINGLE_RUN_MAX_DURATION_SECONDS
    });
    state = createSimulationState({
        grid,
        graph,
        depots: scenarioDepots,
        courierNames,
        seed,
        courierCount,
        layout,
        algorithm: singleRunAlgorithm,
        scenarioEvents,
        demandDelay: demandDelay()
    });
    previousCourierPositions = null;
    state.running = false;
    singleRunActive = true;
    singleRunPaused = false;
    lastSingleRunFrame = null;
    benchmarkMode = true;
    singleRunControls.forEach(control => { control.disabled = true; });
    document.querySelector('#compareButton').disabled = true;
    playButton.innerHTML = `<span id="playIcon">||</span> ${t('Pause simulation')}`;
    runState.textContent = 'RUNNING';
    runState.style.color = 'var(--teal)';
    statusLine.textContent = t('Running selected strategy.');
    setSingleRunProgress(singleRunAlgorithm, 0);
    updateMetrics();
    draw();
}

function continueSingleSimulation() {
    if (singleRunActive || comparisonRunning || !state.elapsed ||
        state.elapsed >= SINGLE_RUN_MAX_DURATION_SECONDS) return;

    activeDurationSeconds = SINGLE_RUN_MAX_DURATION_SECONDS;
    singleRunAccumulator = 0;
    previousCourierPositions = null;
    singleRunActive = true;
    singleRunPaused = false;
    lastSingleRunFrame = null;
    benchmarkMode = true;
    singleRunControls.forEach(control => { control.disabled = true; });
    document.querySelector('#compareButton').disabled = true;
    playButton.innerHTML = `<span id="playIcon">||</span> ${t('Pause simulation')}`;
    runState.textContent = 'RUNNING';
    runState.style.color = 'var(--teal)';
    statusLine.textContent = t('Simulation resumed.');
    setSingleRunProgress(
        singleRunAlgorithm,
        Math.min(state.elapsed / activeDurationSeconds, 1)
    );
    updateMetrics();
    draw();
}

async function runComparison() {
    if (comparisonRunning || singleRunActive) return;

    const liveState = state;
    const liveAlgorithm = algorithmInput.value;
    const liveRunning = state.running;
    const algorithms = algorithmsForComparison();
    const benchmarkResults = [];
    const seed = readSeed();
    const courierCount = Number(courierInput.value);
    const layout = cityLayoutInput.value;
    const scenarioGraph = graphForSelectedLayout();
    const durationSeconds = SIMULATION_DURATION_SECONDS;
    const liveDurationSeconds = activeDurationSeconds;
    activeDurationSeconds = durationSeconds;
    const stepMilliseconds = SIMULATION_STEP_MILLISECONDS;
    const replayStepsPerTick = layout === MANHATTAN_LAYOUT ? 12 : 4;
    const comparisonSpeed = 2.85;
    const replayDelay = 1;
    let comparisonCompleted = false;
    const scenarioEvents = generateScenarioEvents({
        grid,
        graph: scenarioGraph,
        seed,
        courierCount,
        demandDelay: demandDelay(),
        durationSeconds
    });

    benchmarkMode = true;
    comparisonRunning = true;
    comparisonPaused = false;
    comparisonCancelled = false;
    const compareButton = document.querySelector('#compareButton');
    const comparisonControls = [
        algorithmInput,
        cityLayoutInput,
        demandInput,
        courierInput,
        document.querySelector('#seed')
    ];
    compareButton.disabled = true;
    compareButton.textContent = t('Comparing...');
    playButton.innerHTML = `<span id="playIcon">||</span> ${t('Pause comparison')}`;
    comparisonControls.forEach(control => { control.disabled = true; });
    liveState.running = false;

    try {
        for (let index = 0; index < algorithms.length; index += 1) {
            if (comparisonCancelled) break;
            const algorithm = algorithms[index];
            const label = algorithmInput.querySelector(`[value="${algorithm}"]`).textContent;
            const graph = graphForSelectedLayout();
            state = createSimulationState({
                grid,
                graph,
                depots: graph?.depotNodes ?? depots,
                courierNames,
                seed,
                courierCount,
                layout,
                algorithm,
                scenarioEvents,
                demandDelay: demandDelay()
            });

            statusLine.textContent = `${t('Comparing')} ${label} (${index + 1}/${algorithms.length})...`;
            setComparisonProgress(index, 0);
            let elapsed = 0;
            while (elapsed < durationSeconds * 1000) {
                await waitForComparisonResume();
                if (comparisonCancelled) break;
                const targetElapsed = Math.min(
                    elapsed + (stepMilliseconds * replayStepsPerTick * comparisonSpeed),
                    durationSeconds * 1000
                );
                while (state.elapsed * 1000 < targetElapsed) {
                    advanceSimulation(state, stepMilliseconds);
                }
                elapsed = targetElapsed;
                if (!document.hidden) {
                    updateMetrics();
                    draw();
                    setComparisonProgress(
                        index,
                        Math.min(elapsed / (durationSeconds * 1000), 1)
                    );
                }
                await wait(replayDelay);
            }

            if (comparisonCancelled) break;
            benchmarkResults.push(summarizeForDisplay(state, algorithm));
            renderResults();
            await wait(350);
        }

        if (!comparisonCancelled) {
            document.addEventListener('visibilitychange', () => {
                if (!document.hidden && comparisonRunning) {
                    updateMetrics();
                    draw();
                }
            });

            experimentResults.splice(0, experimentResults.length, ...benchmarkResults);
            renderResults();
            saveDashboardSnapshot(benchmarkResults, 'collective');
            comparisonCompleted = true;
            statusLine.textContent = t('Comparison complete. Saving experiment...');
            saveExperimentResults(benchmarkResults)
                .then(saved => {
                    statusLine.textContent = `${t('Comparison saved as experiment')} ${saved.id.slice(0, 8)}.`;
                })
                .catch(error => {
                    console.error('Unable to save comparison results.', error);
                    statusLine.textContent = t('Results saved locally; server sync failed.');
                });
        }
    } finally {
        const wasCancelled = comparisonCancelled;
        if (!wasCancelled) {
            state = liveState;
            activeDurationSeconds = liveDurationSeconds;
        }
        algorithmInput.value = liveAlgorithm;
        if (!wasCancelled) state.running = liveRunning;
        benchmarkMode = false;
        comparisonRunning = false;
        comparisonPaused = false;
        comparisonCancelled = false;
        compareButton.disabled = false;
        compareButton.textContent = t('Compare strategies');
        comparisonControls.forEach(control => { control.disabled = false; });
        playButton.innerHTML = liveRunning
            ? `<span id="playIcon">||</span> ${t('Pause simulation')}`
            : `<span id="playIcon">></span> ${t('Start simulation')}`;
        document.querySelector('#comparisonProgressWrap').classList.remove('active');
        updateMetrics();
        draw();
    }
    if (comparisonCompleted) showResultsDialog();
}

function downloadExperimentResults(format) {
    if (experimentResults.length === 0) {
        statusLine.textContent = t('Run or record an experiment before exporting results.');
        return;
    }

    const content = format === 'json'
        ? JSON.stringify(experimentResults, null, 2)
        : [
            'algorithm,cityLayout,seed,couriers,delivered,waiting,pending,assigned,averageDistanceKm,plannedAverageDistanceKm,averagePickupTimeSeconds,p95DeliveryTimeSeconds,serviceLevel,missedSla,slaEligibleOrders,utilization,fleetThroughput,rating',
            ...experimentResults.map(result => [
                result.algorithm, result.cityLayout, result.seed, result.couriers, result.delivered, result.waiting,
                result.pending, result.assigned, result.averageDistance.toFixed(2),
                result.plannedAverageDistance.toFixed(2), result.averagePickupTime.toFixed(2),
                result.p95DeliveryTime.toFixed(2), result.serviceLevel.toFixed(2),
                result.missedSla, result.slaEligibleOrders,
                result.utilization.toFixed(2), result.fleetThroughput.toFixed(2), result.rating.toFixed(2)
            ].map(value => `"${String(value).replaceAll('"', '""')}"`).join(','))
        ].join('\n');
    const blob = new Blob([content], { type: format === 'json' ? 'application/json' : 'text/csv' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `dispatchlab-experiment.${format}`;
    link.click();
    URL.revokeObjectURL(link.href);
    statusLine.textContent = `${t('Experiment exported as')} ${format.toUpperCase()}.`;
}

function frame(timestamp) {
    if (singleRunActive) {
        if (singleRunPaused || lastSingleRunFrame === null) {
            lastSingleRunFrame = timestamp;
        } else {
            const wallDelta = Math.min(timestamp - lastSingleRunFrame, MAX_FRAME_DELTA_MS);
            lastSingleRunFrame = timestamp;
            const isManhattan = state.graph.kind === 'osm-bike';
            const simulationSpeed = isManhattan
                ? MANHATTAN_SINGLE_RUN_SPEED
                : SINGLE_RUN_SPEED;
            const stepMilliseconds = isManhattan
                ? MANHATTAN_SINGLE_RUN_STEP_MILLISECONDS
                : SINGLE_RUN_STEP_MILLISECONDS;
            singleRunAccumulator += wallDelta * simulationSpeed;
            try {
                while (singleRunAccumulator >= stepMilliseconds &&
                       state.elapsed * 1000 < activeDurationSeconds * 1000) {
                    previousCourierPositions = state.couriers.map(({ x, y }) => ({ x, y }));
                    advanceSimulation(state, stepMilliseconds);
                    singleRunAccumulator -= stepMilliseconds;
                    if (state.elapsed * 1000 >= activeDurationSeconds * 1000) {
                        singleRunAccumulator = 0;
                        break;
                    }
                }
                updateMetrics();
                setSingleRunProgress(
                    singleRunAlgorithm,
                    Math.min(state.elapsed / activeDurationSeconds, 1)
                );
                if (state.elapsed >= activeDurationSeconds) finishSingleSimulation();
            } catch (error) {
                finishSingleSimulation(error);
            }
        }
    } else {
        lastSingleRunFrame = null;
    }
    const interpolation = singleRunActive && previousCourierPositions
        ? Math.min(
            singleRunAccumulator /
                (state.graph.kind === 'osm-bike'
                    ? MANHATTAN_SINGLE_RUN_STEP_MILLISECONDS
                    : SINGLE_RUN_STEP_MILLISECONDS),
            1
        )
        : 1;
    draw(interpolation);
    animationFrame = requestAnimationFrame(frame);
}

function toggleRunning() {
    if (comparisonRunning) {
        if (comparisonCancelled) return;
        comparisonPaused = !comparisonPaused;
        playButton.innerHTML = comparisonPaused
            ? `<span id="playIcon">></span> ${t('Resume comparison')}`
            : `<span id="playIcon">||</span> ${t('Pause comparison')}`;
        statusLine.textContent = comparisonPaused ? t('Comparison paused.') : t('Comparison resumed.');
        return;
    }

    if (singleRunActive) {
        singleRunPaused = !singleRunPaused;
        lastSingleRunFrame = null;
        singleRunAccumulator = 0;
        previousCourierPositions = null;
        playButton.innerHTML = singleRunPaused
            ? `<span id="playIcon">></span> ${t('Resume simulation')}`
            : `<span id="playIcon">||</span> ${t('Pause simulation')}`;
        runState.textContent = singleRunPaused ? 'PAUSED' : 'RUNNING';
        runState.style.color = singleRunPaused ? 'var(--coral)' : 'var(--teal)';
        statusLine.textContent = t(singleRunPaused ? 'Simulation paused.' : 'Simulation resumed.');
        if (singleRunPaused) updateSingleRunPreview();
        return;
    }

    runSingleSimulation();
}

function reset() {
    singleRunAccumulator = 0;
    previousCourierPositions = null;
    activeDurationSeconds = SIMULATION_DURATION_SECONDS;
    if (comparisonRunning) {
        comparisonCancelled = true;
        comparisonPaused = false;
    }
    if (singleRunActive) {
        singleRunActive = false;
        singleRunPaused = false;
        lastSingleRunFrame = null;
        benchmarkMode = false;
        singleRunControls.forEach(control => { control.disabled = false; });
        document.querySelector('#compareButton').disabled = false;
    }
    cancelAnimationFrame(animationFrame);
    state = createState();
    updateCityLayoutNote();
    experimentResults.splice(0, experimentResults.length);
    document.querySelector('#comparisonProgressWrap').classList.remove('active');
    document.querySelector('#comparisonProgress').value = 0;
    document.querySelector('#comparisonProgressLabel').textContent = t('Comparison ready');
    document.querySelectorAll('.strategy-progress').forEach(row => {
        row.classList.remove('active', 'complete');
        row.querySelector('progress').value = 0;
    });
    runState.textContent = 'PAUSED';
    runState.style.color = 'var(--coral)';
    playButton.innerHTML = `<span id="playIcon">></span> ${t('Start simulation')}`;
    statusLine.textContent = t('New scenario ready. Start the simulation or place a request on the map.');
    updateMetrics();
    renderResults();
    draw();
    animationFrame = requestAnimationFrame(frame);
}

algorithmInput.addEventListener('change', () => {
    state.algorithm = algorithmInput.value;
    draw();
});
cityLayoutInput.addEventListener('change', async () => {
    if (cityLayoutInput.value === MANHATTAN_LAYOUT) {
        cityLayoutInput.disabled = true;
        playButton.disabled = true;
        document.querySelector('#compareButton').disabled = true;
        statusLine.textContent = t('Loading Manhattan bicycle data.');
        try {
            await loadManhattanData();
        } catch (error) {
            console.error('Unable to load Manhattan bicycle data.', error);
            cityLayoutInput.value = state.layout;
            statusLine.textContent = `${t('Could not load Manhattan bicycle data.')} ${error.message}`;
            return;
        } finally {
            cityLayoutInput.disabled = false;
            playButton.disabled = false;
            document.querySelector('#compareButton').disabled = false;
        }
    }
    if (cityLayoutInput.value === MANHATTAN_LAYOUT) {
        courierInput.value = '10';
        document.querySelector('#courierValue').textContent = `${courierInput.value} ${t('riders')}`;
    }
    reset();
    resizeCanvas();
});
demandInput.addEventListener('input', updateDemandValue);
document.querySelector('#seed').addEventListener('change', reset);
courierInput.addEventListener('input', () => {
    document.querySelector('#courierValue').textContent = `${courierInput.value} ${t('riders')}`;
    reset();
});
playButton.addEventListener('click', toggleRunning);
resetButton.addEventListener('click', reset);
compareButton.addEventListener('click', () => showComparisonPrompt());
document.querySelector('#confirmCompareButton').addEventListener('click', event => {
    event.preventDefault();
    compareDialog.close();
    runComparison();
});
compareDetailedResultsButton.addEventListener('click', () => {
    sessionStorage.setItem(INDIVIDUAL_RUN_RETURN_KEY, 'individual-45');
    compareDialog.close();
    window.location.href = '/dashboard.html';
});
continueSingleRunButton.addEventListener('click', () => {
    compareDialog.close();
    continueSingleSimulation();
});
viewDetailedResultsButton.addEventListener('click', () => {
    if (showingScenarioRecommendation) {
        resultsDialog.close();
        cityLayoutInput.focus();
        if (typeof cityLayoutInput.showPicker === 'function') {
            cityLayoutInput.showPicker();
        } else {
            cityLayoutInput.click();
        }
        return;
    }
    openDashboard();
});
closeResultsDialogButton.addEventListener('click', () => {
    resultsDialog.close();
});
resultsDialog.addEventListener('close', () => {
    if (!showingScenarioRecommendation) return;
    showingScenarioRecommendation = false;
    resultsDialogEyebrow.textContent = t('SIMULATION COMPLETE');
    resultsDialogTitle.textContent = t('See detailed results?');
    resultsDialogMessage.textContent = t('Review this run or compare strategies in the dashboard.');
    closeResultsDialogButton.textContent = t('Not now');
    viewDetailedResultsButton.textContent = t('View results');
});
exportJsonButton.addEventListener('click', () => downloadExperimentResults('json'));
exportCsvButton.addEventListener('click', () => downloadExperimentResults('csv'));
reportButton.addEventListener('click', openDashboard);
canvas.addEventListener('click', event => {
    const bounds = canvas.getBoundingClientRect();
    const pointer = {
        x: event.clientX - bounds.left,
        y: event.clientY - bounds.top
    };
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    let closestNode = null;
    let closestDistance = Number.POSITIVE_INFINITY;

    (state.graph.simulationNodes ?? state.graph.nodes).forEach(node => {
        const center = point(node, width, height);
        const dx = pointer.x - center.x;
        const dy = pointer.y - center.y;
        const distance = (dx * dx) + (dy * dy);

        if (distance < closestDistance) {
            closestDistance = distance;
            closestNode = node;
        }
    });

    const pickup = closestNode ?? nearestNode(state.graph, { x: 0, y: 0 });
    addRequest(pickup);
});
window.addEventListener('resize', resizeCanvas);
state = createState();
resizeCanvas();
updateMetrics();
renderResults();
document.addEventListener('dispatchlab:language', () => {
    updateDemandValue();
    document.querySelector('#courierValue').textContent = `${courierInput.value} ${t('riders')}`;
    updateCityLayoutNote();
    renderResults();
});
updateCityLayoutNote();
updateDemandValue();
animationFrame = requestAnimationFrame(frame);

const returningFromDashboard = new URLSearchParams(window.location.search).get('from') === 'dashboard';
const dashboardReturnPrompt = sessionStorage.getItem(INDIVIDUAL_RUN_RETURN_KEY);
if (returningFromDashboard) sessionStorage.removeItem(INDIVIDUAL_RUN_RETURN_KEY);

if (returningFromDashboard && dashboardReturnPrompt === 'individual-45') {
    showComparisonPrompt(true);
} else if (returningFromDashboard) {
    showingScenarioRecommendation = true;
    resultsDialogEyebrow.textContent = t('KEEP EXPLORING');
    resultsDialogTitle.textContent = t('Try another scenario');
    resultsDialogMessage.textContent = t('Changing the city, demand, or courier fleet can change which strategy works best. Run another comparison to see how dispatch decisions respond.');
    viewDetailedResultsButton.textContent = t('Explore another scenario');
    resultsDialog.showModal();
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.hash}`);
}
