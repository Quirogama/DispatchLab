import { t } from './i18n.js?v=20270101-18';
import {
    availableDashboardViews,
    findDashboardResult,
    normalizeDashboardSnapshot
} from './dashboard-model.js?v=20261231-4';

const STORAGE_KEY = 'dispatchlab.latest-experiment';
const labels = {
    first_available: 'Naive: first available courier',
    independent: 'Independent acceptance',
    self_selection: 'Self-selection + bonus',
    traffic: 'Traffic-aware dispatch',
    nearest: 'Nearest courier'
};
const tones = ['teal', 'yellow', 'blue', 'coral'];
let currentView = 'individual';
let selectedAlgorithm = null;

function readSnapshot() {
    try {
        return normalizeDashboardSnapshot(JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'));
    } catch {
        return normalizeDashboardSnapshot(null);
    }
}

function labelFor(algorithm) {
    const key = String(algorithm).toLowerCase();
    if (key.includes('self-selection')) return t(labels.self_selection);
    if (key.includes('independent')) return t(labels.independent);
    if (key.includes('traffic')) return t(labels.traffic);
    if (key.includes('first available')) return t(labels.first_available);
    return t(labels[algorithm] || algorithm);
}

function metricHelp(label, description) {
    return `<button class="metric-help" type="button" aria-label="${escapeHtml(`${label}: ${description}`)}" data-tooltip="${escapeHtml(description)}">?</button>`;
}

function escapeHtml(value) {
    return String(value)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#039;');
}

function metric(value, digits = 0) {
    return Number(value).toFixed(digits);
}

function renderIndividual(snapshot, result) {
    const label = labelFor(result.algorithm);
    document.querySelector('#individualTitle').textContent = label;
    document.querySelector('#strategySelect').setAttribute('aria-label', t('Select strategy'));
    document.querySelector('#strategySelectWrap').hidden = snapshot.results.length < 2;
    document.querySelector('#strategySelect').innerHTML = snapshot.results.map(item => `
        <option value="${escapeHtml(item.algorithm)}">${escapeHtml(labelFor(item.algorithm))}</option>
    `).join('');
    document.querySelector('#strategySelect').value = result.algorithm;
    document.querySelector('#individualKpis').innerHTML = [
        [t('Delivered'), result.delivered, 'teal'],
        [t('Service level'), `${metric(result.serviceLevel)}%`, 'yellow'],
        [t('P95 delivery time'), `${metric(result.p95DeliveryTime / 60, 1)}m`, 'blue']
    ].map(([title, value, tone]) => `
        <article class="dashboard-kpi dashboard-kpi-${tone}">
            <span>${escapeHtml(title)}</span><strong>${value}</strong>
        </article>
    `).join('');
    const details = [
        [t('Waiting'), result.waiting],
        [t('Pending'), result.pending],
        [t('Assigned'), result.assigned],
        [t('Average distance'), `${metric(result.averageDistance, 1)} km`],
        [t('Average pickup time'), `${metric(result.averagePickupTime / 60, 1)} min`],
        [t('Fleet utilization'), `${metric(result.utilization)}%`],
        [t('Fleet throughput'), `${metric(result.fleetThroughput, 1)} ${t('orders/rider-hour')}`],
        [t('Rating'), metric(result.rating, 1)]
    ];
    document.querySelector('#individualDetails').innerHTML = details.map(([name, value]) => `
        <div><dt>${escapeHtml(name)}</dt><dd>${escapeHtml(value)}</dd></div>
    `).join('');
}

function renderCollective(snapshot) {
    const results = snapshot.results;
    document.querySelector('#collectiveTitle').innerHTML = `${escapeHtml(t('Compare strategies'))} ${metricHelp(t('Compare strategies'), t('Each strategy uses the same scenario and orders, so results are comparable.'))}`;
    document.querySelector('.chart-note').textContent = t('Bars show deliveries completed within 30 minutes.');
    document.querySelector('#collectiveResults').innerHTML = results.map((result, index) => {
        const serviceLevel = Math.max(0, Math.min(result.serviceLevel, 100));
        return `
            <article class="collective-row">
                <div class="collective-strategy">
                    <span class="strategy-dot strategy-dot-${index % tones.length}"></span>
                    <button class="collective-strategy-link" type="button" data-result-algorithm="${escapeHtml(result.algorithm)}">
                        <strong>${escapeHtml(labelFor(result.algorithm))}</strong>
                    </button>
                </div>
                <div class="collective-deliveries">
                    <div><strong>${result.delivered}</strong><span>${t('Delivered').toLowerCase()} ${metricHelp(t('Delivered'), t('Total completed deliveries.'))}</span></div>
                    <div><strong>${result.missedSla}</strong><span>${t('Missed SLA')} ${metricHelp(t('Missed SLA'), t('Late deliveries plus orders still waiting past 30 minutes.'))}</span></div>
                    <div><strong>${metric(serviceLevel)}%</strong><span>SLA ${metricHelp('SLA', t('Delivery target: 30 minutes or less. This shows how many orders meet it.'))}</span></div>
                    <div><strong>${metric(result.p95DeliveryTime / 60, 1)}m</strong><span>P95 ${metricHelp('P95', t('95% of completed deliveries took this long or less.'))}</span></div>
                </div>
                <div class="collective-bar" role="img" aria-label="${escapeHtml(t('On-time'))}: ${metric(serviceLevel)}%">
                    <span class="collective-bar-fill collective-bar-fill-${index % tones.length}" style="width:${serviceLevel}%"></span>
                </div>
            </article>
        `;
    }).join('');
}

function setView(view) {
    currentView = view;
    render(readSnapshot());
}

function render(snapshot) {
    const empty = document.querySelector('#dashboardEmpty');
    const content = document.querySelector('#dashboardContent');
    const views = availableDashboardViews(snapshot);
    document.querySelector('#exportDashboardButton').hidden = !views.individual;
    if (!views.individual) {
        empty.hidden = false;
        content.hidden = true;
        return;
    }

    if (!views.collective) currentView = 'individual';
    const collectiveAvailable = views.collective;
    document.querySelector('#collectiveModeButton').hidden = !collectiveAvailable;
    document.querySelector('.dashboard-mode-switch').setAttribute('aria-label', t('Results view'));
    document.querySelector('#individualKpis').setAttribute('aria-label', t('Selected run metrics'));
    document.querySelector('#individualModeButton').setAttribute('aria-selected', String(currentView === 'individual'));
    document.querySelector('#collectiveModeButton').setAttribute('aria-selected', String(currentView === 'collective'));
    document.querySelector('#individualView').hidden = currentView !== 'individual';
    document.querySelector('#collectiveView').hidden = currentView !== 'collective';
    document.querySelector('#individualModeButton').classList.toggle('active', currentView === 'individual');
    document.querySelector('#collectiveModeButton').classList.toggle('active', currentView === 'collective');

    const contextItems = [
        [t('Seed'), snapshot.seed],
        [t('City layout'), t({
            grid: 'Grid',
            radial: 'Radial + rings',
            river: 'River crossings',
            manhattan_midtown_bicycle: 'Manhattan · Midtown (bike network)'
        }[snapshot.cityLayout] ?? 'Grid')],
        [t('Fleet'), `${snapshot.courierCount} ${t('riders')}`],
        [t('Duration'), `${Math.round(snapshot.durationSeconds / 60)} ${t('minutes')}`],
        [t('Demand'), `${t(['', 'Low', 'Medium', 'High'][snapshot.demand] || 'Custom')} · ${[0, 10, 15, 30][snapshot.demand] || '?'} ${t('orders/hour')}`]
    ];
    document.querySelector('#dashboardContext').innerHTML = contextItems.map(([name, value]) => `
        <span><strong>${escapeHtml(name)}</strong> ${escapeHtml(value)}</span>
    `).join('');

    const result = findDashboardResult(snapshot, selectedAlgorithm);
    selectedAlgorithm = result.algorithm;
    renderIndividual(snapshot, result);
    if (collectiveAvailable) renderCollective(snapshot);
    empty.hidden = true;
    content.hidden = false;
}

document.querySelector('#individualModeButton').addEventListener('click', () => setView('individual'));
document.querySelector('#collectiveModeButton').addEventListener('click', () => setView('collective'));
document.querySelector('#strategySelect').addEventListener('change', event => {
    selectedAlgorithm = event.target.value;
    render(readSnapshot());
});
document.querySelector('#collectiveResults').addEventListener('click', event => {
    const button = event.target.closest('[data-result-algorithm]');
    if (!button) return;
    selectedAlgorithm = button.dataset.resultAlgorithm;
    setView('individual');
});

function csvCell(value) {
    return `"${String(value).replaceAll('"', '""')}"`;
}

function downloadDashboardCsv(snapshot) {
    const header = 'algorithm,cityLayout,seed,couriers,delivered,waiting,pending,assigned,averageDistanceKm,plannedAverageDistanceKm,averagePickupTimeSeconds,p95DeliveryTimeSeconds,serviceLevel,missedSla,slaEligibleOrders,utilization,fleetThroughput,rating';
    const rows = snapshot.results.map(result => [
        result.algorithm, result.cityLayout, result.seed, result.couriers, result.delivered, result.waiting,
        result.pending, result.assigned, result.averageDistance.toFixed(2),
        result.plannedAverageDistance.toFixed(2), result.averagePickupTime.toFixed(2),
        result.p95DeliveryTime.toFixed(2), result.serviceLevel.toFixed(2),
        result.missedSla, result.slaEligibleOrders, result.utilization.toFixed(2),
        result.fleetThroughput.toFixed(2), result.rating.toFixed(2)
    ].map(csvCell).join(','));
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = `dispatchlab-experiment-${snapshot.seed}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

document.querySelector('#exportDashboardButton').addEventListener('click', () => {
    const snapshot = readSnapshot();
    if (!snapshot.results.length) return;
    downloadDashboardCsv(snapshot);
});

currentView = readSnapshot().mode === 'collective' ? 'collective' : 'individual';
render(readSnapshot());
document.addEventListener('dispatchlab:language', () => render(readSnapshot()));
