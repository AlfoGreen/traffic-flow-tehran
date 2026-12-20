/*
 * app.js — اتصال موتور شبیه‌سازی، نقشه و کنترل‌های نقشه‌مانند
 */
(function () {
  'use strict';

  const TS = window.TrafficSim;
  const MR = window.TrafficMapRenderer;
  const SS = window.TrafficScenario;
  const CITY = window.TEHRAN_CITY;
  const CITY_TRAFFIC = window.TEHRAN_TRAFFIC;
  const CityMacro = window.CityMacro;
  const DISTRICT_NETWORKS = window.DISTRICT_NETWORKS || { areas: {} };
  let ACTIVE_DISTRICT = Number(window.ACTIVE_DISTRICT) || 0;
  if (!TS || !MR || !SS || !CITY || !CityMacro) throw new Error('فایل‌های داده یا موتور بارگذاری نشده‌اند.');

  const $ = (id) => document.getElementById(id);
  const numberFmt = new Intl.NumberFormat('fa-IR');
  const decimalFmt = new Intl.NumberFormat('fa-IR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const fa = (value) => numberFmt.format(Math.round(value));
  const fa1 = (value) => decimalFmt.format(value);
  const faDigit = (n) => '۰۱۲۳۴۵۶۷۸۹'[n];

  function pad2(value) {
    return String(value).padStart(2, '0').replace(/\d/g, (d) => faDigit(Number(d)));
  }
  function clockFromHour(hour) {
    const h = TS.mod(hour, 24);
    const totalMinutes = Math.floor(h * 60 + 1e-6) % 1440;
    return pad2(Math.floor(totalMinutes / 60)) + ':' + pad2(totalMinutes % 60);
  }
  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }
  function formatDuration(seconds) {
    const s = Math.max(0, Math.round(seconds));
    if (s < 60) return fa(s) + ' ثانیه';
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return fa(m) + ' دقیقه' + (rem ? ' و ' + fa(rem) + ' ثانیه' : '');
  }
  const PEAK_LABELS = { morning: 'صبح', midday: 'ظهر', evening: 'عصر' };
  const CLASS_ORDER = ['arterial', 'collector', 'alley'];
  const CLASS_UI_LABEL = { arterial: 'خیابان‌های اصلی', collector: 'خیابان‌های فرعی', alley: 'کوچه‌ها' };
  const CLASS_UNIT = { arterial: 'خیابان', collector: 'خیابان', alley: 'کوچه' };
  const SPEED_BOUNDS = { arterial: [10, 60], collector: [10, 45], alley: [10, 30] };
  const PHASE_STATES = { green: 'سبز', yellow: 'زرد', red: 'قرمز' };
  const IMPACT_METRICS = [
    { key: 'avgSpeedKmh', label: 'سرعت میانگین شبکه', unit: 'km/h', deltaUnit: 'km/h', digits: 1, better: 'up' },
    { key: 'active', label: 'خودروهای در شبکه', unit: 'خودرو', deltaUnit: 'خودرو', digits: 0, better: 'neutral' },
    { key: 'slowShare', label: 'کند یا متوقف', unit: '٪', deltaUnit: '٪', digits: 0, better: 'down', scale: 100 },
    { key: 'throughputPerHour', label: 'خروجی شبکه', unit: 'خودرو/ساعت', deltaUnit: 'در ساعت', digits: 0, better: 'up' },
  ];

  // ---------------------------------------------------------------
  // عناصر DOM
  // ---------------------------------------------------------------
  const el = {
    headerStatus: $('headerStatus'),
    headerStatusText: $('headerStatusText'),
    streetSearch: $('streetSearch'),
    aboutBtn: $('aboutBtn'),
    aboutDialog: $('aboutDialog'),
    aboutClose: $('aboutClose'),
    cityBtn: $('cityBtn'),
    cityDialog: $('cityDialog'),
    cityClose: $('cityClose'),
    cityMap: $('cityMap'),
    citySummary: $('citySummary'),
    cityDistrictEmpty: $('cityDistrictEmpty'),
    cityDistrictInfo: $('cityDistrictInfo'),
    cityDistrictName: $('cityDistrictName'),
    cityDistrictFacts: $('cityDistrictFacts'),
    cityEnterMicroBtn: $('cityEnterMicroBtn'),
    citySpeedBtn: $('citySpeedBtn'),
    cityStreetSearch: $('cityStreetSearch'),
    cityStreetResults: $('cityStreetResults'),
    cityStreetResultNote: $('cityStreetResultNote'),

    clockDisplay: $('clockDisplay'),
    phaseChip: $('phaseChip'),
    hourRange: $('hourRange'),
    simSpeedSelect: $('simSpeedSelect'),
    playBtn: $('playBtn'),
    iconPause: document.querySelector('.icon-pause'),
    iconPlay: document.querySelector('.icon-play'),
    pausedBadge: $('pausedBadge'),
    demandNowSmall: $('demandNowSmall'),

    tabButtons: Array.from(document.querySelectorAll('.tab-btn')),
    tabs: { streets: $('tab-streets'), sim: $('tab-sim'), scenario: $('tab-scenario'), impact: $('tab-impact') },
    streetCount: $('streetCount'),
    scenarioDot: $('scenarioDot'),
    impactDot: $('impactDot'),

    selectedStreetCard: $('selectedStreetCard'),
    selectedClass: $('selectedClass'),
    selectedName: $('selectedName'),
    selectedSub: $('selectedSub'),
    selectedSpeedValue: $('selectedSpeedValue'),
    selectedSpeedSource: $('selectedSpeedSource'),
    selectedNote: $('selectedNote'),
    streetList: $('streetList'),
    streetSearchEmpty: $('streetSearchEmpty'),

    scenarioStreetClass: $('scenarioStreetClass'),
    scenarioStreetName: $('scenarioStreetName'),
    scenarioStreetMeta: $('scenarioStreetMeta'),
    incidentDuration: $('incidentDuration'),
    incidentBtn: $('incidentBtn'),
    incidentStatus: $('incidentStatus'),
    scenarioDemandRange: $('scenarioDemandRange'),
    scenarioDemandOut: $('scenarioDemandOut'),
    demandStatus: $('demandStatus'),
    signalControls: $('signalControls'),
    signalStatus: $('signalStatus'),
    directionMode: $('directionMode'),
    directionStatus: $('directionStatus'),
    scenarioList: $('scenarioList'),
    scenarioEmpty: $('scenarioEmpty'),
    clearScenariosBtn: $('clearScenariosBtn'),

    demandChart: $('demandChart'),
    demandNow: $('demandNow'),
    demandPeakNote: $('demandPeakNote'),
    demandRange: $('demandRange'),
    demandOut: $('demandOut'),
    cycleRange: $('cycleRange'),
    cycleOut: $('cycleOut'),
    greenRange: $('greenRange'),
    greenOut: $('greenOut'),
    resetBtn: $('resetBtn'),

    impactEmpty: $('impactEmpty'),
    impactLive: $('impactLive'),
    impactGoStreets: $('impactGoStreets'),
    impactBackToStreets: $('impactBackToStreets'),
    impactTitle: $('impactTitle'),
    impactSub: $('impactSub'),
    impactRows: $('impactRows'),

    statActive: $('statActive'),
    statSpeed: $('statSpeed'),
    statSlow: $('statSlow'),
    statExited: $('statExited'),

    mapViewport: $('mapViewport'),
    realMap: $('realMap'),
    mapTooltip: $('mapTooltip'),
    mapToast: $('mapToast'),
    mapActionPopover: $('mapActionPopover'),
    mapActionClose: $('mapActionClose'),
    mapActionBody: $('mapActionBody'),
    zoomInBtn: $('zoomInBtn'),
    zoomOutBtn: $('zoomOutBtn'),
    fitViewBtn: $('fitViewBtn'),
    layersBtn: $('layersBtn'),
    googleTrafficBtn: $('googleTrafficBtn'),
    fullBtn: $('fullBtn'),
    legendCard: $('legendCard'),
    legendToggle: $('legendToggle'),
    legendBody: $('legendBody'),
    googleLegendNote: $('googleLegendNote'),
  };

  const presetButtons = Array.from(document.querySelectorAll('.preset-btn'));

  // ---------------------------------------------------------------
  // حالت
  // ---------------------------------------------------------------
  const state = {
    sim: null,
    running: true,
    speed: 4,
    previewHour: null,
    hoverNodeId: null,
    hoverStreetId: null,
    mapPopover: null,
    selectedStreetId: TS.STREET_BY_ID.asadabadi
      ? 'asadabadi'
      : ((TS.STREETS.slice().sort((a, b) => b.lengthM - a.lengthM)[0] || {}).id || null),
    streetLimits: Object.assign({}, TS.DEFAULT_STREET_LIMITS),
    scenarioManager: null,
    showTraffic: true,
    showGoogleTraffic: false,
    activeTab: 'streets',
    impact: null,
    impactRowRefs: [],
    rowEls: new Map(),
    groupEls: [],
    searchQuery: '',
    nonce: 0,
    chart: null,
    chartRefs: null,
    renderer: null,
    viewportTraffic: null,
    trafficEpoch: 0,
    accumulator: 0,
    lastTs: 0,
    lastUiTs: 0,
    lastDrawTs: 0,
    toastTimer: 0,
    initialized: false,
    cityMacro: null,
    cityDistrictArea: null,
    lastCollisionId: 0,
    autoSwitching: false,
  };

  const params = {
    demandFactor: 1,
    cycleSeconds: 60,
    mainGreenShare: 0.56,
  };

  // ---------------------------------------------------------------
  // ساخت سناریو
  // ---------------------------------------------------------------
  function scenarioSeed(hour) {
    const minutes = Math.round(TS.mod(hour, 24) * 60);
    return (1404 + minutes * 13 + state.nonce * 9973) >>> 0;
  }

  function createSimulation(engine, hour, warmup, streetLimits) {
    const sim = new engine.TrafficSimulation({
      seed: scenarioSeed(hour),
      cycleSeconds: params.cycleSeconds,
      mainGreenShare: params.mainGreenShare,
      demandFactor: params.demandFactor,
      streetLimits,
    });
    sim.setStartSeconds(hour * 3600 - warmup);
    return sim;
  }

  function buildSimAt(hour, warmup) {
    const sim = createSimulation(TS, hour, warmup, state.streetLimits);
    // گام درشت‌تر فقط برای warmup (شبیه‌ساز اصلی همان dt=0.05 را ادامه می‌دهد).
    sim.warmup(warmup, 0.1);
    sim.rebaseCounters();
    return sim;
  }

  function hideTooltip() {
    state.hoverNodeId = null;
    el.mapTooltip.classList.remove('is-visible');
    el.mapTooltip.setAttribute('aria-hidden', 'true');
  }

  function announce(hour) {
    let live = $('srSummary');
    if (!live) {
      live = document.createElement('p');
      live.id = 'srSummary';
      live.className = 'sr-only';
      live.setAttribute('aria-live', 'polite');
      document.body.appendChild(live);
    }
    const phase = TS.dayPhase(hour);
    live.textContent = 'ساعت شبیه‌سازی ' + clockFromHour(hour) + '، ' + phase.label +
      '. نرخ ورود حدود ' + fa(TS.demandPerHour(hour) * params.demandFactor) + ' خودرو در ساعت.';
  }

  function jumpToHour(hour, options) {
    const opts = options || {};
    const target = TS.mod(Number(hour) || 0, 24);
    state.previewHour = null;
    state.impact = null;
    state.sim = opts.preparedSim || buildSimAt(target, opts.warmup === undefined ? 180 : opts.warmup);
    if (state.viewportTraffic) {
      if (!opts.keepViewportTraffic) state.trafficEpoch += 1;
      state.viewportTraffic.setSimulation({ area: ACTIVE_DISTRICT, hour: target, epoch: state.trafficEpoch });
    }
    state.scenarioManager = new SS.ScenarioManager(state.sim);
    state.scenarioManager.subscribe(onScenarioManagerEvent);
    state.lastScenarioSecond = -1;
    state.lastCollisionId = state.sim.collisionEvents && state.sim.collisionEvents.length
      ? state.sim.collisionEvents[state.sim.collisionEvents.length - 1].id
      : 0;
    state.accumulator = 0;
    hideTooltip();
    state.hoverStreetId = null;
    if (state.renderer) state.renderer.setNetwork(state.sim);
    el.hourRange.value = String(Math.min(1435, Math.round(target * 60)));
    if (state.initialized) {
      updateAllStreetRows();
      updateSelectedPanel();
      drawNow();
      updateUi(true);
      updateImpactUi();
      refreshScenarioPanel();
      refreshScenarioStatus();
    }
    if (opts.announce) announce(target);
    return state.sim;
  }

  // ---------------------------------------------------------------
  // پارامترهای تقاضا و چراغ‌ها
  // ---------------------------------------------------------------
  function readParamsFromInputs() {
    params.demandFactor = clamp(Number(el.demandRange.value) / 100, 0.2, 4);
    params.cycleSeconds = clamp(Number(el.cycleRange.value), 40, 100);
    params.mainGreenShare = clamp(Number(el.greenRange.value) / 100, 0.4, 0.7);
  }

  function applyParamsToSim() {
    if (!state.sim) return;
    state.sim.applyConfig({
      cycleSeconds: params.cycleSeconds,
      mainGreenShare: params.mainGreenShare,
      demandFactor: params.demandFactor,
    });
    state.viewportTraffic?.setSimulation({ demand: params.demandFactor });
  }

  function setRangeFill(input) {
    if (!input) return;
    const min = Number(input.min);
    const max = Number(input.max);
    const value = Number(input.value);
    const ratio = max > min ? (value - min) / (max - min) : 0;
    input.style.setProperty('--fill', (ratio * 100).toFixed(2) + '%');
  }

  function updateOutputs() {
    el.demandOut.textContent = fa(params.demandFactor * 100);
    el.cycleOut.textContent = fa(params.cycleSeconds);
    el.greenOut.textContent = fa(params.mainGreenShare * 100);
    el.demandRange.setAttribute('aria-valuetext', fa(params.demandFactor * 100) + ' درصد');
    el.cycleRange.setAttribute('aria-valuetext', fa(params.cycleSeconds) + ' ثانیه');
    el.greenRange.setAttribute('aria-valuetext', fa(params.mainGreenShare * 100) + ' درصد زمان سبز برای جهت شرقی غربی');
    setRangeFill(el.demandRange);
    setRangeFill(el.cycleRange);
    setRangeFill(el.greenRange);
  }

  function onParamInput() {
    readParamsFromInputs();
    applyParamsToSim();
    updateOutputs();
    renderDemandChart();
    invalidateImpact();
    updateUi(true);
  }

  function onSimpleParamInput() {
    readParamsFromInputs();
    applyParamsToSim();
    updateOutputs();
    invalidateImpact();
    updateUi(false);
  }

  function invalidateImpact() {
    if (!state.impact) return;
    state.impact = null;
    updateImpactUi();
  }

  // ---------------------------------------------------------------
  // نمودار تقاضا
  // ---------------------------------------------------------------
  function renderDemandChart() {
    const W = 320;
    const H = 132;
    const L = 43;
    const R = 10;
    const T = 22;
    const B = 22;
    const plotW = W - L - R;
    const plotH = H - T - B;
    const factor = params.demandFactor;

    const samples = [];
    let maxValue = 0;
    for (let i = 0; i <= 96; i += 1) {
      const h = (i / 96) * 24;
      const v = TS.demandPerHour(h) * factor;
      samples.push({ h, v });
      if (v > maxValue) maxValue = v;
    }
    let yMax = Math.max(500, Math.ceil((maxValue * 1.08) / 500) * 500);
    if (yMax - maxValue < yMax * 0.05) yMax += 500;

    const x = (h) => L + (h / 24) * plotW;
    const y = (v) => T + (1 - v / yMax) * plotH;
    const linePath = samples.map((p, i) => (i === 0 ? 'M' : 'L') + x(p.h).toFixed(1) + ' ' + y(p.v).toFixed(1)).join(' ');
    const areaPath = linePath + ' L ' + x(24).toFixed(1) + ' ' + (T + plotH) + ' L ' + x(0).toFixed(1) + ' ' + (T + plotH) + ' Z';

    const yTicks = [0, yMax / 2, yMax];
    const xTicks = [0, 6, 12, 18, 24];
    const parts = [];
    parts.push('<defs><linearGradient id="demandAreaGrad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="#d95538" stop-opacity=".27"/>' +
      '<stop offset="1" stop-color="#d95538" stop-opacity=".015"/></linearGradient></defs>');

    for (const value of yTicks) {
      const yy = y(value).toFixed(1);
      parts.push('<line class="chart-grid' + (value === yMax / 2 ? ' chart-grid-dash' : '') + '" x1="' + L + '" y1="' + yy + '" x2="' + (W - R) + '" y2="' + yy + '"/>');
      parts.push('<text class="chart-tick" x="' + (L - 6) + '" y="' + (Number(yy) + 3).toFixed(1) + '" text-anchor="end" direction="ltr" unicode-bidi="isolate">' + fa(value) + '</text>');
    }
    for (const tick of xTicks) {
      parts.push('<text class="chart-tick" x="' + x(tick).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle" direction="ltr" unicode-bidi="isolate">' + fa(tick) + '</text>');
    }

    for (const peak of TS.DEMAND.peaks) {
      const px = x(peak.mu);
      const py = y(TS.demandPerHour(peak.mu) * factor);
      parts.push('<line class="chart-guide" x1="' + px.toFixed(1) + '" y1="' + (T - 2) + '" x2="' + px.toFixed(1) + '" y2="' + (py - 5).toFixed(1) + '"/>');
      parts.push('<text class="chart-peak-label" x="' + px.toFixed(1) + '" y="11" text-anchor="middle">' + (PEAK_LABELS[peak.id] || peak.label) + '</text>');
      parts.push('<circle class="chart-peak-dot" cx="' + px.toFixed(1) + '" cy="' + py.toFixed(1) + '" r="2.3"/>');
    }

    parts.push('<path class="chart-area" d="' + areaPath + '"/>');
    parts.push('<path class="chart-line" d="' + linePath + '"/>');
    parts.push('<line id="chartNowLine" class="chart-now-line" x1="0" y1="' + T + '" x2="0" y2="' + (T + plotH) + '"/>');
    parts.push('<circle id="chartNowHalo" class="chart-now-halo" cx="0" cy="0" r="8"/>');
    parts.push('<circle id="chartNowDot" class="chart-now-dot" cx="0" cy="0" r="3.2"/>');

    el.demandChart.innerHTML = parts.join('');
    el.demandChart.setAttribute('aria-label',
      'نمودار نرخ ورود مورد انتظار خودرو در شبانه‌روز؛ سه قلهٔ صبح، ظهر و عصر؛ بیشینه حدود ' +
      fa(maxValue) + ' خودرو در ساعت.');
    state.chart = { W, H, L, R, T, B, plotW, plotH, yMax };
    state.chartRefs = { line: $('chartNowLine'), halo: $('chartNowHalo'), dot: $('chartNowDot') };
    el.demandPeakNote.textContent = 'بیشینه ' + fa(maxValue);
    updateDemandMarker(state.previewHour === null ? (state.sim ? state.sim.hour : 18) : state.previewHour);
  }

  function updateDemandMarker(hour) {
    const c = state.chart;
    const refs = state.chartRefs;
    if (!c || !refs || !refs.line) return;
    const h = TS.mod(hour, 24);
    const xPos = c.L + (h / 24) * c.plotW;
    const value = TS.demandPerHour(h) * params.demandFactor;
    const yPos = c.T + (1 - Math.min(value, c.yMax) / c.yMax) * c.plotH;
    refs.line.setAttribute('x1', xPos.toFixed(1));
    refs.line.setAttribute('x2', xPos.toFixed(1));
    refs.halo.setAttribute('cx', xPos.toFixed(1));
    refs.halo.setAttribute('cy', yPos.toFixed(1));
    refs.dot.setAttribute('cx', xPos.toFixed(1));
    refs.dot.setAttribute('cy', yPos.toFixed(1));
  }

  function updateHourTrack() {
    const low = [212, 207, 195];
    const mid = [229, 184, 97];
    const high = [213, 89, 59];
    const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
    const values = [];
    let maxValue = 0;
    for (let i = 0; i <= 24; i += 1) {
      const v = TS.demandPerHour(i) * params.demandFactor;
      values.push(v);
      if (v > maxValue) maxValue = v;
    }
    const minValue = Math.min.apply(null, values);
    const span = Math.max(1, maxValue - minValue);
    const stops = values.map((v, i) => {
      const t = clamp((v - minValue) / span, 0, 1);
      const color = t < 0.5 ? mix(low, mid, t * 2) : mix(mid, high, (t - 0.5) * 2);
      return 'rgb(' + color.join(',') + ') ' + ((i / 24) * 100).toFixed(1) + '%';
    });
    el.hourRange.style.setProperty('--track-bg', 'linear-gradient(90deg, ' + stops.join(', ') + ')');
  }

  // ---------------------------------------------------------------
  // فهرست خیابان‌ها
  // ---------------------------------------------------------------
  function buildStreetList() {
    el.streetList.innerHTML = '';
    state.rowEls = new Map();
    state.groupEls = [];
    for (const classKey of CLASS_ORDER) {
      const streets = TS.STREETS.filter((street) => street.roadClass === classKey);
      const group = document.createElement('div');
      group.className = 'street-group';
      group.dataset.group = classKey;
      group.innerHTML = '<div class="street-group-head"><span class="street-group-name">' +
        CLASS_UI_LABEL[classKey] + '</span><span>' + fa(streets.length) + ' ' + CLASS_UNIT[classKey] + '</span></div>';

      for (const street of streets) {
        const row = document.createElement('div');
        row.className = 'street-row';
        row.dataset.street = street.id;
        row.innerHTML = '<button class="street-select" type="button" data-select-street="' + street.id + '">' +
          '<span class="road-sample sample-' + street.roadClass + '" aria-hidden="true"></span>' +
          '<span class="street-text"><span class="street-name">' + street.name + '</span>' +
          '<span class="street-meta" data-role="meta"></span></span></button>';
        group.appendChild(row);
        state.rowEls.set(street.id, row);
      }
      el.streetList.appendChild(group);
      state.groupEls.push(group);
    }
    el.streetCount.textContent = fa(TS.STREETS.length);
  }

  function updateStreetRow(streetId) {
    const street = TS.STREET_BY_ID[streetId];
    const row = state.rowEls.get(streetId);
    if (!street || !row) return;
    const selected = state.selectedStreetId === streetId;
    row.classList.toggle('is-selected', selected);

    const selectBtn = row.querySelector('.street-select');
    if (selected) selectBtn.setAttribute('aria-current', 'true');
    else selectBtn.removeAttribute('aria-current');

    const meta = row.querySelector('[data-role="meta"]');
    meta.textContent = fa(street.segmentCount) + ' قطعه · ' + fa(state.streetLimits[streetId]) + ' km/h';
  }

  function updateAllStreetRows() {
    for (const street of TS.STREETS) updateStreetRow(street.id);
  }

  function revealSelectedRow() {
    const row = state.rowEls.get(state.selectedStreetId);
    if (row) {
      const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      row.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
    }
  }

  function selectStreet(streetId, options) {
    const opts = options || {};
    if (!TS.STREET_BY_ID[streetId]) return;
    const changed = state.selectedStreetId !== streetId;
    state.selectedStreetId = streetId;
    if (opts.reveal) {
      if (state.activeTab !== 'streets') setTab('streets');
      const street = TS.STREET_BY_ID[streetId];
      if (el.streetSearch.value && !streetMatches(street, el.streetSearch.value.trim())) {
        el.streetSearch.value = '';
        state.searchQuery = '';
        applySearchFilter();
      }
    }
    if (changed) {
      updateAllStreetRows();
      updateSelectedPanel();
      if (opts.reveal) revealSelectedRow();
    }
  }

  function updateSelectedPanel() {
    const street = TS.STREET_BY_ID[state.selectedStreetId];
    if (!street) return;
    const cls = TS.STREET_CLASSES[street.roadClass];
    const limit = street.defaultLimitKmh;

    el.selectedClass.textContent = cls.shortLabel;
    el.selectedClass.className = 'class-badge class-' + street.roadClass;
    el.selectedName.textContent = street.name;
    el.selectedSub.textContent = cls.label + ' · ' + fa(street.segmentCount) + ' قطعه · سرعت پیش‌فرض ' + fa(street.defaultLimitKmh) + ' km/h';
    el.selectedSpeedValue.textContent = fa(limit);
    el.selectedSpeedSource.textContent = '· ' + (street.limitSource || 'maxspeed OSM');
    el.selectedNote.textContent = 'برای تصادف، تقاضا یا جهت، روی خود خیابان در نقشه کلیک کن؛ برای زمان چراغ، روی نقطهٔ چراغ کلیک کن.';
  }

  // ---------------------------------------------------------------
  // سناریوها (تصادف، تقاضا، چراغ، جهت)
  // ---------------------------------------------------------------
  function describeImpact(label) {
    if (!state.sim) return;
    state.impact = {
      label,
      before: snapshotStats(state.sim.stats()),
      time: state.sim.time,
    };
  }

  function onScenarioManagerEvent(eventType, scenario) {
    if (!state.sim) return;
    if (eventType === 'expire' && scenario) {
      const street = TS.STREET_BY_ID[scenario.streetId];
      showToast(street ? 'سناریوی موقتِ ' + street.name + ' پایان یافت و وضعیت عادی برگشت.' : 'یک سناریوی موقت پایان یافت.');
    }
    refreshScenarioPanel();
    updateAllStreetRows();
    updateSelectedPanel();
    updateStatusPill();
    updateUi(true);
  }

  function applyScenarioAction(label, action) {
    if (!state.sim || !state.scenarioManager) return null;
    describeImpact(label);
    try {
      const result = action(state.scenarioManager);
      refreshScenarioPanel();
      refreshScenarioStatus();
      updateAllStreetRows();
      updateSelectedPanel();
      updateStatusPill();
      updateUi(true);
      return result;
    } catch (error) {
      state.impact = null;
      updateImpactUi();
      showToast('اعمال سناریو ممکن نشد: ' + (error && error.message ? error.message : 'خطای نامشخص'));
      return null;
    }
  }

  function addIncident(streetId, durationSeconds, factor) {
    const street = TS.STREET_BY_ID[streetId];
    if (!street) return null;
    const duration = clamp(Number(durationSeconds) || 120, 10, 1800);
    const result = applyScenarioAction(
      'تصادف در ' + street.name + ' · ' + formatDuration(duration),
      (manager) => manager.addIncident(streetId, duration, factor === undefined ? 0.18 : factor)
    );
    if (result) showToast('تصادف در ' + street.name + ' ثبت شد؛ اثر آن را در تب «اثر سناریو» ببین.');
    return result;
  }

  function changeStreetDemand(streetId, multiplier) {
    const street = TS.STREET_BY_ID[streetId];
    if (!street) return null;
    const value = clamp(Number(multiplier) || 1, 0.4, 1.8);
    const label = Math.abs(value - 1) < 1e-9
      ? 'بازگشت تقاضای ' + street.name + ' به حالت عادی'
      : (value > 1 ? 'افزایش' : 'کاهش') + ' تقاضای ' + street.name + ' به ' + fa(Math.round(value * 100)) + '٪';
    return applyScenarioAction(label, (manager) => {
      const existing = manager.list().find((item) => item.type === 'demand' && item.streetId === streetId);
      if (Math.abs(value - 1) < 1e-9) {
        if (existing) manager.remove(existing.id);
        return null;
      }
      return manager.addDemandChange(streetId, value);
    });
  }

  function setSignalBias(nodeId, biasSeconds) {
    const node = state.sim && state.sim.nodes.get(nodeId);
    if (!node || !node.hasSignal) return null;
    const value = clamp(Number(biasSeconds) || 0, -20, 20);
    return applyScenarioAction('تنظیم زمان چراغ ' + signalNodeName(node), (manager) => {
      const existing = manager.list().find((item) => item.type === 'signalBias' && item.nodeId === nodeId);
      if (Math.abs(value) < 0.001) {
        if (existing) manager.remove(existing.id);
        return null;
      }
      return manager.addSignalTiming(nodeId, value);
    });
  }

  function changeStreetDirection(streetId, mode) {
    const street = TS.STREET_BY_ID[streetId];
    if (!street) return null;
    return applyScenarioAction('تغییر جهت ' + street.name + ' به ' + directionModeLabel(street, mode), (manager) => {
      const existing = manager.list().find((item) => item.type === 'direction' && item.streetId === streetId);
      if (mode === 'osm') {
        if (existing) manager.remove(existing.id);
        return null;
      }
      return manager.addDirectionChange(streetId, mode);
    });
  }

  function removeScenario(id) {
    if (!state.scenarioManager) return false;
    const scenario = state.scenarioManager.get(id);
    if (!scenario) return false;
    applyScenarioAction('حذف یک سناریو', (manager) => {
      manager.remove(id);
      return null;
    });
    return true;
  }

  function clearScenarios() {
    if (!state.scenarioManager || !state.scenarioManager.size) return;
    applyScenarioAction('پاک‌کردن همهٔ سناریوها', (manager) => {
      manager.clear();
      return null;
    });
  }

  function signalNodeName(node) {
    return Array.from(node.streetIds || [])
      .map((id) => TS.STREET_BY_ID[id] ? TS.STREET_BY_ID[id].shortName : id)
      .join(' × ');
  }

  function directionModeLabel(street, mode) {
    if (mode === 'two-way') return 'دوطرفه';
    if (mode === 'forward') return street.axis === 'ns' ? 'یک‌طرفه · شمال ← جنوب' : 'یک‌طرفه · شرق ← غرب';
    if (mode === 'reverse') return street.axis === 'ns' ? 'یک‌طرفه · جنوب ← شمال' : 'یک‌طرفه · غرب ← شرق';
    return 'طبق OSM';
  }

  function scenarioDescription(item) {
    const street = item.streetId ? TS.STREET_BY_ID[item.streetId] : null;
    const name = street ? street.name : '';
    if (item.type === 'incident') {
      return { title: 'تصادف · ' + name, detail: 'زمان باقی‌مانده: ' + formatDuration(item.remainingSeconds || 0) };
    }
    if (item.type === 'demand') {
      return { title: 'تقاضا ×' + fa1(item.multiplier) + ' · ' + name, detail: 'روی دروازه‌های همین خیابان' };
    }
    if (item.type === 'signalBias') {
      const node = state.sim.nodes.get(item.nodeId);
      return {
        title: 'زمان چراغ · ' + (node ? signalNodeName(node) : item.nodeId),
        detail: 'سبز فاز شرقی–غربی: ' + (item.biasSeconds > 0 ? '+' : '−') + fa(Math.abs(item.biasSeconds)) + ' ثانیه',
      };
    }
    return { title: 'جهت خیابان · ' + name, detail: directionModeLabel(street || { axis: 'ns' }, item.mode) };
  }

  function refreshScenarioPanel() {
    if (!state.sim || !state.scenarioManager) return;
    const street = TS.STREET_BY_ID[state.selectedStreetId];
    if (!street) return;
    const cls = TS.STREET_CLASSES[street.roadClass];
    el.scenarioStreetClass.textContent = cls.shortLabel;
    el.scenarioStreetClass.className = 'class-badge class-' + street.roadClass;
    el.scenarioStreetName.textContent = street.name;
    el.scenarioStreetMeta.textContent = cls.label + ' · ' + fa(street.segmentCount) + ' قطعه · ' +
      (street.axis === 'ns' ? 'محور شمالی–جنوبی' : 'محور شرقی–غربی');

    const multiplier = state.sim.getStreetDemandMultiplier(street.id);
    el.scenarioDemandRange.value = String(Math.round(multiplier * 100));
    el.scenarioDemandOut.textContent = fa(Math.round(multiplier * 100));
    setRangeFill(el.scenarioDemandRange);

    const forwardLabel = street.axis === 'ns' ? 'شمال ← جنوب' : 'شرق ← غرب';
    const reverseLabel = street.axis === 'ns' ? 'جنوب ← شمال' : 'غرب ← شرق';
    el.directionMode.innerHTML =
      '<option value="osm">طبق OSM (وضعیت اولیه)</option>' +
      '<option value="two-way">دوطرفه</option>' +
      '<option value="forward">یک‌طرفه · ' + forwardLabel + '</option>' +
      '<option value="reverse">یک‌طرفه · ' + reverseLabel + '</option>';
    el.directionMode.value = state.sim.getStreetDirectionMode(street.id);

    const nodes = state.sim.signalNodesForStreet(street.id);
    if (!nodes.length) {
      el.signalControls.innerHTML = '';
    } else {
      el.signalControls.innerHTML = nodes.map((node) => {
        const actual = state.sim.getSignalGreenBias(node.id);
        const forStreet = street.axis === 'ew' ? actual : -actual;
        return '<div class="signal-control" data-node="' + node.id + '">' +
          '<div class="signal-control-head"><span>' + signalNodeName(node) + '</span>' +
          '<b data-signal-bias-label>' + formatSignedSeconds(forStreet) + '</b></div>' +
          '<input type="range" class="range signal-range" data-signal-node="' + node.id + '" min="-20" max="20" step="2" value="' + forStreet + '" aria-label="تغییر زمان سبز خیابان در تقاطع ' + signalNodeName(node) + '">' +
          '<div class="signal-control-foot"><span>سبز کمتر برای این خیابان</span><span>سبز بیشتر</span></div></div>';
      }).join('');
      for (const input of el.signalControls.querySelectorAll('.signal-range')) setRangeFill(input);
    }
    refreshScenarioStatus();
  }

  function formatSignedSeconds(value) {
    if (!value) return 'بدون تغییر';
    return (value > 0 ? '+' : '−') + fa(Math.abs(value)) + ' ثانیه';
  }

  function refreshScenarioStatus() {
    if (!state.sim || !state.scenarioManager) return;
    const street = TS.STREET_BY_ID[state.selectedStreetId];
    if (!street) return;
    const items = state.scenarioManager.list();
    const incident = items.find((item) => item.type === 'incident' && item.streetId === street.id);
    el.incidentStatus.textContent = incident
      ? 'تصادف فعال · تا رفع: ' + formatDuration(incident.remainingSeconds)
      : '';
    const demand = items.find((item) => item.type === 'demand' && item.streetId === street.id);
    el.demandStatus.textContent = demand
      ? 'تقاضای دروازه‌های این خیابان: ' + fa(Math.round(demand.multiplier * 100)) + '٪ حالت عادی'
      : '';

    const signalNodes = state.sim.signalNodesForStreet(street.id);
    if (!signalNodes.length) {
      el.signalStatus.textContent = 'این خیابان از هیچ تقاطع چراغ‌داری عبور نمی‌کند.';
    } else {
      const activeSignals = items.filter((item) => item.type === 'signalBias' && signalNodes.some((node) => node.id === item.nodeId));
      el.signalStatus.textContent = activeSignals.length
        ? activeSignals.map((item) => {
          const node = state.sim.nodes.get(item.nodeId);
          const forStreet = street.axis === 'ew' ? item.biasSeconds : -item.biasSeconds;
          return (node ? signalNodeName(node) : item.nodeId) + ': ' + formatSignedSeconds(forStreet) + ' سبز برای این خیابان';
        }).join(' · ')
        : 'زمان چراغ‌ها فعلاً پیش‌فرض است.';
    }
    const direction = items.find((item) => item.type === 'direction' && item.streetId === street.id);
    el.directionStatus.textContent = direction ? 'سناریوی فعال: ' + directionModeLabel(street, direction.mode) : '';

    el.scenarioList.innerHTML = items.map((item) => {
      const text = scenarioDescription(item);
      return '<div class="scenario-item">' +
        '<div class="scenario-item-main"><strong class="scenario-item-title">' + text.title + '</strong>' +
        '<span class="scenario-item-detail">' + text.detail + '</span></div>' +
        '<button class="scenario-remove" type="button" data-remove-scenario="' + item.id + '" aria-label="حذف سناریو">حذف</button></div>';
    }).join('');
    el.scenarioEmpty.hidden = items.length > 0;
    el.clearScenariosBtn.hidden = items.length === 0;
    if (el.scenarioDot) el.scenarioDot.hidden = items.length === 0;
  }

  function showToast(message) {
    el.mapToast.textContent = message;
    el.mapToast.classList.add('is-visible');
    window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(() => el.mapToast.classList.remove('is-visible'), 4300);
  }

  function streetMatches(street, query) {
    if (!query) return true;
    const hay = [
      street.name, street.shortName,
      TS.STREET_CLASSES[street.roadClass].label, TS.STREET_CLASSES[street.roadClass].shortLabel,
    ].join(' ');
    return hay.indexOf(query) !== -1;
  }

  function applySearchFilter() {
    const query = (state.searchQuery || '').trim();
    let visible = 0;
    for (const [streetId, row] of state.rowEls) {
      const show = streetMatches(TS.STREET_BY_ID[streetId], query);
      row.hidden = !show;
      if (show) visible += 1;
    }
    for (const group of state.groupEls) {
      const any = Array.from(group.querySelectorAll('.street-row')).some((row) => !row.hidden);
      group.hidden = !any;
    }
    el.streetSearchEmpty.hidden = visible > 0;
  }

  // ---------------------------------------------------------------
  // تب‌ها
  // ---------------------------------------------------------------
  function setTab(tab, options) {
    if (!el.tabs[tab]) return;
    const opts = options || {};
    state.activeTab = tab;
    for (const button of el.tabButtons) {
      const active = button.dataset.tab === tab;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
      if (active && opts.focus) button.focus();
    }
    for (const key of Object.keys(el.tabs)) {
      el.tabs[key].hidden = key !== tab;
    }
    if (tab === 'scenario') {
      refreshScenarioPanel();
      refreshScenarioStatus();
    }
    if (tab === 'impact') updateImpactUi();
  }

  // ---------------------------------------------------------------
  // اثر بستن
  // ---------------------------------------------------------------
  function snapshotStats(stats) {
    return {
      active: stats.active,
      avgSpeedKmh: stats.avgSpeedKmh,
      slowShare: stats.slowShare,
      throughputPerHour: stats.throughputPerHour,
      time: stats.time,
    };
  }

  function buildImpactRows() {
    el.impactRows.innerHTML = '';
    state.impactRowRefs = [];
    for (const def of IMPACT_METRICS) {
      const row = document.createElement('div');
      row.className = 'impact-row';
      row.dataset.metric = def.key;
      row.innerHTML = '<div class="impact-main">' +
        '<div class="impact-label">' + def.label + '</div>' +
        '<div class="impact-compare"><span>قبل</span> <b data-role="before"></b>' +
        '<span class="impact-arrow" aria-hidden="true">←</span><span>الان</span> ' +
        '<b data-role="now" class="impact-now"></b> <small class="impact-unit">' + def.unit + '</small></div></div>' +
        '<div class="impact-delta-col"><span class="impact-delta" data-role="delta"></span>' +
        '<span class="delta-note" data-role="note"></span></div>';
      el.impactRows.appendChild(row);
      state.impactRowRefs.push({
        def,
        before: row.querySelector('[data-role="before"]'),
        now: row.querySelector('[data-role="now"]'),
        delta: row.querySelector('[data-role="delta"]'),
        note: row.querySelector('[data-role="note"]'),
      });
    }
  }

  function metricValue(def, stats) {
    return stats[def.key] * (def.scale || 1);
  }
  function formatMetricValue(def, value) {
    return def.digits === 1 ? fa1(value) : fa(value);
  }

  function updateImpactUi() {
    const impact = state.impact;
    if (!impact || !state.sim) {
      el.impactEmpty.hidden = false;
      el.impactLive.hidden = true;
      el.impactDot.hidden = true;
      return;
    }
    el.impactEmpty.hidden = true;
    el.impactLive.hidden = false;
    el.impactDot.hidden = false;

    const sim = state.sim;
    const now = snapshotStats(sim.stats());
    el.impactTitle.textContent = impact.label || 'اثر سناریو';
    el.impactSub.textContent = formatDuration(sim.time - impact.time) + ' از تغییر · مقایسه با لحظهٔ قبل';

    for (const ref of state.impactRowRefs) {
      const def = ref.def;
      const before = metricValue(def, impact.before);
      const current = metricValue(def, now);
      const delta = current - before;
      const epsilon = def.digits === 1 ? 0.05 : 0.5;
      ref.before.textContent = formatMetricValue(def, before);
      ref.now.textContent = formatMetricValue(def, current);
      ref.delta.classList.remove('delta-good', 'delta-bad', 'delta-neutral');
      if (Math.abs(delta) < epsilon) {
        ref.delta.classList.add('delta-neutral');
        ref.delta.textContent = 'بدون تغییر';
        ref.note.textContent = '';
        ref.delta.dir = 'rtl';
        continue;
      }
      const positive = delta > 0;
      let quality = 'neutral';
      if (def.better === 'up') quality = positive ? 'good' : 'bad';
      else if (def.better === 'down') quality = positive ? 'bad' : 'good';
      ref.delta.classList.add(quality === 'good' ? 'delta-good' : quality === 'bad' ? 'delta-bad' : 'delta-neutral');
      ref.delta.dir = 'ltr';
      const spacer = def.deltaUnit === '٪' ? '' : ' ';
      ref.delta.textContent = (positive ? '+' : '−') + formatMetricValue(def, Math.abs(delta)) + spacer + def.deltaUnit;
      ref.note.textContent = quality === 'good' ? 'بهتر' : quality === 'bad' ? 'بدتر' : 'تغییر';
    }
  }

  // ---------------------------------------------------------------
  // رندر و حلقهٔ انیمیشن
  // ---------------------------------------------------------------
  function drawNow() {
    if (!state.sim || !state.renderer) return;
    state.renderer.draw(state.sim, {
      hoverNodeId: state.hoverNodeId,
      hoverStreetId: state.hoverStreetId,
      selectedStreetId: state.selectedStreetId,
      showTraffic: state.showTraffic,
      timeOffset: state.running ? state.accumulator : 0,
    });
  }

  function updateStatusPill() {
    if (state.running) {
      el.headerStatus.classList.remove('is-paused');
      el.headerStatusText.textContent = state.scenarioManager && state.scenarioManager.size
        ? 'زنده · ' + fa(state.scenarioManager.size) + ' سناریو'
        : 'زنده';
      el.playBtn.setAttribute('aria-label', 'توقف شبیه‌سازی');
      el.playBtn.title = 'توقف شبیه‌سازی';
      el.playBtn.classList.remove('is-paused');
      el.iconPause.hidden = false;
      el.iconPlay.hidden = true;
      el.pausedBadge.hidden = true;
    } else {
      el.headerStatus.classList.add('is-paused');
      el.headerStatusText.textContent = state.scenarioManager && state.scenarioManager.size
        ? 'متوقف · ' + fa(state.scenarioManager.size) + ' سناریو'
        : 'متوقف';
      el.playBtn.setAttribute('aria-label', 'ادامهٔ شبیه‌سازی');
      el.playBtn.title = 'ادامهٔ شبیه‌سازی';
      el.playBtn.classList.add('is-paused');
      el.iconPause.hidden = true;
      el.iconPlay.hidden = false;
      el.pausedBadge.hidden = false;
    }
  }

  function updatePresetButtons(hour) {
    let activeIndex = -1;
    let bestDiff = 0.5 + 1e-9;
    for (let i = 0; i < presetButtons.length; i += 1) {
      const presetHour = Number(presetButtons[i].dataset.hour);
      let diff = Math.abs(TS.mod(hour, 24) - presetHour);
      diff = Math.min(diff, 24 - diff);
      if (diff < bestDiff) {
        bestDiff = diff;
        activeIndex = i;
      }
    }
    for (let i = 0; i < presetButtons.length; i += 1) {
      presetButtons[i].setAttribute('aria-pressed', i === activeIndex ? 'true' : 'false');
    }
  }

  function updateUi(force) {
    if (!state.sim) return;
    const sim = state.sim;
    const displayHour = state.previewHour === null ? sim.hour : state.previewHour;
    const phase = TS.dayPhase(displayHour);

    el.clockDisplay.textContent = clockFromHour(displayHour);
    el.phaseChip.textContent = phase.label;
    el.phaseChip.dataset.tone = phase.tone;
    el.hourRange.setAttribute('aria-valuetext', clockFromHour(displayHour));

    const roundedMinutes = clamp(Math.round(displayHour * 60), 0, 1435);
    if (state.previewHour === null && String(roundedMinutes) !== el.hourRange.value) {
      el.hourRange.value = String(roundedMinutes);
    }

    updateDemandMarker(displayHour);
    updatePresetButtons(displayHour);

    const s = sim.stats();
    el.statActive.textContent = fa(s.active);
    el.statSpeed.textContent = s.active ? fa1(s.avgSpeedKmh) : '—';
    el.statSlow.textContent = fa(s.slowShare * 100);
    el.statExited.textContent = fa(s.exitedTotal);

    const demandText = '≈ ' + fa(TS.demandPerHour(displayHour) * params.demandFactor);
    el.demandNow.textContent = demandText;
    el.demandNowSmall.textContent = demandText;

    if (state.hoverNodeId) refreshTooltip();
    updateImpactUi();
    if (state.scenarioManager && state.activeTab === 'scenario') {
      const scenarioSecond = Math.floor(sim.time);
      if (scenarioSecond !== state.lastScenarioSecond) {
        state.lastScenarioSecond = scenarioSecond;
        refreshScenarioStatus();
      }
    }
    if (force) updateStatusPill();
  }

  function tick(now) {
    if (!state.lastTs) state.lastTs = now;
    let realDt = (now - state.lastTs) / 1000;
    state.lastTs = now;
    if (!(realDt > 0)) realDt = 0;
    if (realDt > 0.12) realDt = 0.12;

    if (state.running && state.sim) {
      state.accumulator += realDt * state.speed;
      const dt = state.sim.config.dt || 0.05;
      let steps = 0;
      const maxSteps = Math.ceil((0.12 * 8) / dt) + 2;
      while (state.accumulator >= dt && steps < maxSteps) {
        state.sim.step(dt);
        state.accumulator -= dt;
        steps += 1;
      }
      if (steps >= maxSteps) state.accumulator = 0;
      if (state.scenarioManager) state.scenarioManager.tick();
      const collisionEvents = state.sim.collisionEvents;
      if (collisionEvents && collisionEvents.length) {
        const latest = collisionEvents[collisionEvents.length - 1];
        if (latest.id !== state.lastCollisionId) {
          state.lastCollisionId = latest.id;
          if (latest.endedAt === null) {
            const street = TS.STREET_BY_ID[latest.streetId];
            showToast('برخورد خودکار بین دو خودرو در ' + (street ? street.name : 'خیابان') + '؛ قطعه تا رسیدن امداد مسدود شد.');
          }
        }
      }
    }

    const drawInterval = state.renderer.carsVisible() ? 15 : 32;
    if (!state.lastDrawTs || now - state.lastDrawTs >= drawInterval) {
      state.lastDrawTs = now;
      drawNow();
    }

    if (state.running && now - state.lastUiTs >= 110) {
      state.lastUiTs = now;
      updateUi(false);
    }

    window.requestAnimationFrame(tick);
  }

  function setRunning(running) {
    state.running = Boolean(running);
    state.viewportTraffic?.setSimulation({ running: state.running });
    state.lastUiTs = 0;
    updateStatusPill();
  }

  function setSpeed(speed) {
    state.speed = Number(speed) || 1;
    state.viewportTraffic?.setSimulation({ speed: state.speed });
    el.simSpeedSelect.value = String(state.speed);
    state.lastUiTs = 0;
  }

  function resetScenario() {
    state.nonce += 1;
    const hour = state.previewHour === null ? state.sim.hour : state.previewHour;
    jumpToHour(hour);
    announce(hour);
  }

  // ---------------------------------------------------------------
  // Tooltip چهارراه‌ها و تعامل نقشه
  // ---------------------------------------------------------------
  function signalClass(value) {
    return value === 'green' ? 'tip-green' : value === 'yellow' ? 'tip-yellow' : 'tip-red';
  }

  // ---------------------------------------------------------------
  // پاپ‌اور عملیات روی خود نقشه (به‌جای منوی دائمی سناریو)
  // ---------------------------------------------------------------
  function closeMapPopover() {
    state.mapPopover = null;
    el.mapActionPopover.hidden = true;
  }

  function placeMapPopover(point) {
    el.mapActionPopover.hidden = false;
    const vw = el.mapViewport.clientWidth;
    const vh = el.mapViewport.clientHeight;
    const w = el.mapActionPopover.offsetWidth || 252;
    const h = el.mapActionPopover.offsetHeight || 150;
    let left = point.x + 18;
    let top = point.y + 12;
    if (left + w > vw - 8) left = point.x - w - 18;
    if (top + h > vh - 8) top = point.y - h - 12;
    el.mapActionPopover.style.left = Math.round(clamp(left, 8, Math.max(8, vw - w - 8))) + 'px';
    el.mapActionPopover.style.top = Math.round(clamp(top, 8, Math.max(8, vh - h - 8))) + 'px';
  }

  function directionSelectMarkup(street) {
    const options = [
      ['osm', 'طبق OSM'],
      ['two-way', 'دوطرفه'],
      ['forward', directionModeLabel(street, 'forward')],
      ['reverse', directionModeLabel(street, 'reverse')],
    ];
    const current = state.sim.getStreetDirectionMode(street.id);
    return '<select data-po-direction aria-label="جهت خیابان">' + options.map(([value, label]) =>
      '<option value="' + value + '"' + (value === current ? ' selected' : '') + '>' + label + '</option>').join('') + '</select>';
  }

  function openStreetPopover(link, point) {
    const street = TS.STREET_BY_ID[link.streetId];
    if (!street) return;
    state.mapPopover = { type: 'street', streetId: street.id, segmentId: link.segId, point };
    hideTooltip();
    const activeIncident = state.scenarioManager.list().find((item) =>
      item.type === 'segmentIncident' && item.segmentId === link.segId);
    const multiplier = state.sim.getStreetDemandMultiplier(street.id);
    el.mapActionBody.innerHTML =
      '<h4>' + escapeHtml(street.name) + '</h4>' +
      '<p>' + TS.STREET_CLASSES[street.roadClass].label + ' · حداکثر سرعت دادهٔ اصلی: <b>' +
      fa(street.defaultLimitKmh) + ' km/h</b></p>' +
      (activeIncident ? '<p>یک تصادف فعال در همین قطعه است.</p>' : '') +
      '<div class="map-action-row">' +
      '<button class="map-action-btn is-danger" type="button" data-po-action="incident">تصادف در این نقطه</button>' +
      '<button class="map-action-btn" type="button" data-po-action="demand-up">ترافیک +۲۰٪</button>' +
      '<button class="map-action-btn" type="button" data-po-action="demand-down">ترافیک −۲۰٪</button>' +
      '<button class="map-action-btn" type="button" data-po-action="demand-reset">تقاضای عادی</button>' +
      '</div>' +
      '<p>تقاضای این خیابان الان ' + fa(Math.round(multiplier * 100)) + '٪ حالت عادی است.</p>' +
      '<label class="scenario-select-label" for="streetPopDirection">جهت خیابان</label>' +
      directionSelectMarkup(street);
    placeMapPopover(point);
  }

  function openSignalPopover(node, point) {
    if (!node.hasSignal) return;
    state.mapPopover = { type: 'signal', nodeId: node.id, point };
    hideTooltip();
    const bias = state.sim.getSignalGreenBias(node.id);
    const base = state.sim.getCycleTiming();
    const ew = base.ewGreen + bias;
    el.mapActionBody.innerHTML =
      '<h4>' + escapeHtml(signalNodeName(node)) + '</h4>' +
      '<p>چراغ این تقاطع · طول چرخه ' + fa(base.cycle) + ' ثانیه</p>' +
      '<label for="popSignalBias">زمان سبز فاز افقی (شرقی–غربی): <b id="popEwSeconds">' + fa(ew) + '</b> ثانیه</label>' +
      '<input id="popSignalBias" class="range signal-pop-range" type="range" min="-20" max="20" step="2" value="' + bias + '" aria-label="تغییر زمان سبز فاز افقی">' +
      '<span class="signal-pop-value" id="popSignalValue">' + (bias === 0 ? 'بدون تغییر' : formatSignedSeconds(bias)) + '</span>' +
      '<p>با جابه‌جایی این اسلایدر، سبز فاز افقی بلندتر/کوتاه‌تر و سبز فاز عمودی برعکس می‌شود.</p>';
    placeMapPopover(point);
  }

  function openIncidentPopover(segmentId, point) {
    const items = state.scenarioManager.list().filter((item) => item.type === 'segmentIncident' && item.segmentId === segmentId);
    if (!items.length) return;
    const item = items[0];
    state.mapPopover = { type: 'incident', segmentId, point };
    el.mapActionBody.innerHTML =
      '<h4>تصادف موقت</h4>' +
      '<p>این تصادف روی همین قطعه از خیابان است؛ زمان باقی‌مانده: <b>' + formatDuration(item.remainingSeconds) + '</b></p>' +
      '<div class="map-action-row"><button class="map-action-btn is-danger" type="button" data-po-action="resolve-incident">رفع تصادف</button></div>';
    placeMapPopover(point);
  }

  function addSegmentIncidentAt(segmentId) {
    const street = Array.from(state.sim.links.values()).find((link) => link.segId === segmentId);
    const streetName = street ? TS.STREET_BY_ID[street.streetId].name : 'این قطعه';
    const result = applyScenarioAction('تصادف موقت در ' + streetName, (manager) =>
      manager.addSegmentIncident(segmentId, 120, 0.2));
    if (result) showToast('تصادف روی ' + streetName + ' افزوده شد؛ اثرش را در تب «اثر سناریو» ببین.');
    return result;
  }

  function onMapActionClick(event) {
    const button = event.target.closest('[data-po-action]');
    if (!button) return;
    const action = button.dataset.poAction;
    const pop = state.mapPopover;
    if (!pop) return;
    if (action === 'incident' && pop.type === 'street') {
      addSegmentIncidentAt(pop.segmentId);
      closeMapPopover();
      return;
    }
    if (pop.type === 'street' && (action === 'demand-up' || action === 'demand-down' || action === 'demand-reset')) {
      const street = TS.STREET_BY_ID[pop.streetId];
      const current = state.sim.getStreetDemandMultiplier(street.id);
      const next = action === 'demand-reset' ? 1 : clamp(current + (action === 'demand-up' ? 0.2 : -0.2), 0.4, 1.8);
      changeStreetDemand(street.id, next);
      openStreetPopover({ streetId: pop.streetId, segId: pop.segmentId }, pop.point);
      return;
    }
    if (action === 'resolve-incident' && pop.type === 'incident') {
      const item = state.scenarioManager.list().find((entry) => entry.type === 'segmentIncident' && entry.segmentId === pop.segmentId);
      if (item) removeScenario(item.id);
      closeMapPopover();
    }
  }

  function onMapActionChange(event) {
    const pop = state.mapPopover;
    if (!pop) return;
    if (event.target.matches('[data-po-direction]') && pop.type === 'street') {
      changeStreetDirection(pop.streetId, event.target.value);
      openStreetPopover({ streetId: pop.streetId, segId: pop.segmentId }, pop.point);
      return;
    }
    if (event.target.id === 'popSignalBias' && pop.type === 'signal') {
      setSignalBias(pop.nodeId, Number(event.target.value));
      const node = state.sim.nodes.get(pop.nodeId);
      if (node) openSignalPopover(node, pop.point);
    }
  }

  function onMapActionInput(event) {
    if (event.target.id !== 'popSignalBias') return;
    const pop = state.mapPopover;
    if (!pop || pop.type !== 'signal') return;
    const node = state.sim.nodes.get(pop.nodeId);
    const base = state.sim.getCycleTiming();
    const value = Number(event.target.value);
    const ew = document.getElementById('popEwSeconds');
    const label = document.getElementById('popSignalValue');
    if (ew) ew.textContent = fa(base.ewGreen + value);
    if (label) label.textContent = value === 0 ? 'بدون تغییر' : formatSignedSeconds(value);
    if (node) hideTooltip();
  }

  function onMapPointerMove(event) {
    if (state.mapPopover) return;
    const point = event.containerPoint;
    const node = state.renderer.nodeAtPoint(point);
    if (node) {
      state.hoverStreetId = null;
      if (state.hoverNodeId !== node.id) {
        state.hoverNodeId = node.id;
        el.mapTooltip.classList.add('is-visible');
        el.mapTooltip.setAttribute('aria-hidden', 'false');
      }
      refreshTooltip();
      placeTooltipAt(point);
      return;
    }
    if (state.hoverNodeId !== null) hideTooltip();
    const streetId = state.renderer.streetAtPoint(point);
    state.hoverStreetId = streetId;
  }

  function onMapClick(event) {
    const point = event.containerPoint;
    const segmentId = state.renderer.incidentMarkerAtPoint(point);
    if (segmentId) {
      openIncidentPopover(segmentId, point);
      return;
    }
    const node = state.renderer.nodeAtPoint(point);
    if (node && node.hasSignal) {
      openSignalPopover(node, point);
      return;
    }
    const link = state.renderer.linkAtPoint(point);
    if (link) {
      selectStreet(link.streetId, { reveal: false });
      openStreetPopover(link, point);
      return;
    }
    closeMapPopover();
  }

  function tooltipContent(node) {
    const sim = state.sim;
    const names = Array.from(node.streetIds || []).map((id) => TS.STREET_BY_ID[id]).filter(Boolean);
    const shortLabel = names.map((street) => street.shortName).join(' × ');
    const fullLabel = names.map((street) => street.name).join(' و ');
    if (!node.hasSignal) {
      return '<div class="tip-top"><strong>' + shortLabel + '</strong><span class="tip-tag">بدون چراغ</span></div>' +
        '<div class="tip-row"><span>کنترل تقاطع</span><span>بدون چراغ</span></div>' +
        '<div class="tip-foot">' + fullLabel + '</div>';
    }
    const sig = sim.signalStateAt(node, sim.time);
    return '<div class="tip-top"><strong>' + shortLabel + '</strong><span class="tip-tag">چهارراه</span></div>' +
      '<div class="tip-row"><span>شرقی–غربی</span><span class="tip-state ' + signalClass(sig.ew) + '"><i></i>' + PHASE_STATES[sig.ew] + '</span></div>' +
      '<div class="tip-row"><span>شمالی–جنوبی</span><span class="tip-state ' + signalClass(sig.ns) + '"><i></i>' + PHASE_STATES[sig.ns] + '</span></div>' +
      '<div class="tip-foot">' + fullLabel + '</div>';
  }

  function refreshTooltip() {
    if (!state.hoverNodeId) return;
    const node = state.sim.nodes.get(state.hoverNodeId);
    if (!node) return;
    el.mapTooltip.innerHTML = tooltipContent(node);
  }

  function placeTooltipAt(point) {
    const tooltipWidth = 224;
    const tooltipHeight = 132;
    const vw = el.mapViewport.clientWidth;
    const vh = el.mapViewport.clientHeight;
    let left = point.x + 16;
    let top = point.y + 14;
    if (left + tooltipWidth > vw - 8) left = point.x - tooltipWidth - 16;
    left = clamp(left, 8, Math.max(8, vw - tooltipWidth - 8));
    top = clamp(top, 8, Math.max(8, vh - tooltipHeight - 8));
    el.mapTooltip.style.left = Math.round(left) + 'px';
    el.mapTooltip.style.top = Math.round(top) + 'px';
  }

  // ---------------------------------------------------------------
  // چیدمان و تمام‌صفحه
  // ---------------------------------------------------------------
  function updateMapSize() {
    if (state.renderer) state.renderer.invalidateSize();
  }

  function setLegendCollapsed(collapsed) {
    el.legendCard.classList.toggle('is-collapsed', collapsed);
    el.legendToggle.setAttribute('aria-expanded', String(!collapsed));
  }

  function toggleFullscreen() {
    if (!el.mapViewport.requestFullscreen) return;
    if (document.fullscreenElement === el.mapViewport) {
      document.exitFullscreen().catch(() => {});
    } else {
      el.mapViewport.requestFullscreen().catch(() => {});
    }
  }

  function updateFullscreenButton() {
    const isFull = document.fullscreenElement === el.mapViewport;
    el.fullBtn.setAttribute('aria-label', isFull ? 'خروج از تمام‌صفحه' : 'نمایش تمام‌صفحهٔ نقشه');
    el.fullBtn.title = isFull ? 'خروج از تمام‌صفحه' : 'تمام‌صفحه';
  }

  function updateGoogleLegendNote() {
    if (!el.googleLegendNote || !TS.GOOGLE_TRAFFIC) return;
    const meta = TS.GOOGLE_TRAFFIC.meta || {};
    try {
      const date = new Date(meta.fetchedAtUTC);
      if (!Number.isNaN(date.getTime())) {
        const stamp = new Intl.DateTimeFormat('fa-IR', {
          timeZone: 'Asia/Tehran', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit',
        }).format(date);
        el.googleLegendNote.textContent = 'لایهٔ اصلی Google Maps · اسنپ‌شات ' + stamp;
      }
    } catch (error) {
      // اگر Intl این محیط را پشتیبانی نکرد، متن پیش‌فرض می‌ماند.
    }
    el.googleLegendNote.title = 'ترافیک لایهٔ Google Maps؛ ' +
      TS.GOOGLE_TRAFFIC.meta.coveredLinks + ' از ' + TS.GOOGLE_TRAFFIC.meta.totalLinks +
      ' لینک پوشش دارد؛ این داده زنده نیست و از رنگ‌ها به ضریب سرعت تقریبی تبدیل شده است.';
  }

  // ---------------------------------------------------------------
  // نمای ماکروی تهران
  // ---------------------------------------------------------------
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
  }

  function cityClassLabel(roadClass) {
    if (roadClass === 'motorway' || roadClass === 'trunk' || roadClass === 'motorway_link' || roadClass === 'trunk_link') return 'بزرگراه';
    if (roadClass === 'primary' || roadClass === 'primary_link') return 'اصلی';
    return 'فرعی';
  }

  function renderCitySummary() {
    if (!el.citySummary) return;
    const s = CITY.stats;
    el.citySummary.innerHTML = '<b>' + fa(CITY.districts.length) + ' منطقه</b> · ' +
      fa(s.ways) + ' قطعهٔ راه major · ' + fa1(s.totalLengthKm) + ' کیلومتر · ' +
      'پوشش <span dir="ltr">maxspeed</span>: ' + fa(Math.round(s.maxspeedCoverage * 100)) + '٪ · ' +
      'ترافیک: اسنپ‌شات ' + (CITY_TRAFFIC ? 'Google Maps' : '—');
  }

  function showCityDistrict(area) {
    state.cityDistrictArea = Number(area);
    const district = CITY.districts.find((item) => item.area === state.cityDistrictArea);
    if (!district) return;
    const traffic = CITY_TRAFFIC && CITY_TRAFFIC.districts ? CITY_TRAFFIC.districts[String(area)] : null;
    const st = district.stats;
    el.cityDistrictEmpty.hidden = true;
    el.cityDistrictInfo.hidden = false;
    el.cityDistrictName.textContent = district.name;
    const indexLabel = traffic && traffic.index !== null
      ? fa(traffic.index) + ' از ۱۰۰ (' + (traffic.index >= 70 ? 'روان‌تر' : traffic.index >= 55 ? 'متوسط' : 'سنگین‌تر') + ')'
      : 'داده ندارد';
    el.cityDistrictFacts.innerHTML =
      '<span><b>شاخص ترافیک Google:</b> ' + indexLabel + '</span>' +
      '<span><b>پوشش ترافیک:</b> ' + (traffic ? fa(Math.round(traffic.coverage * 100)) + '٪' : '—') + '</span>' +
      '<span><b>راه‌های major:</b> ' + fa(st.ways) + ' قطعه · ' + fa1(st.lengthKm) + ' کیلومتر</span>' +
      '<span><b>میانگین حداکثر سرعت:</b> ' + (st.avgMaxspeedKmh !== null ? fa1(st.avgMaxspeedKmh) + ' km/h' : '—') + '</span>' +
      '<span><b>پوشش <span dir="ltr">maxspeed</span>:</b> ' + fa(Math.round(st.maxspeedCoverage * 100)) + '٪</span>' +
      '<span><b>ردهٔ غالب:</b> ' + cityClassLabel(st.topClass) + '</span>';
    const micro = DISTRICT_NETWORKS.areas && DISTRICT_NETWORKS.areas[String(area)];
    if (micro) {
      el.cityDistrictFacts.innerHTML += '<span><b>شبکهٔ کامل منطقه:</b> ' + fa(micro.stats.streets) +
        ' خیابان/کوچه · ' + fa(micro.stats.actualNodes) + ' تقاطع · ' + fa(micro.stats.signals) +
        ' چراغ · ' + fa1(micro.stats.totalLengthM / 1000) + ' کیلومتر</span>';
      el.cityEnterMicroBtn.hidden = false;
      el.cityEnterMicroBtn.dataset.area = String(area);
      el.cityEnterMicroBtn.textContent = 'نمایش جریان ترافیک ' + district.name;
    } else {
      el.cityEnterMicroBtn.hidden = true;
    }
  }

  function renderCityStreetResults() {
    const query = (el.cityStreetSearch.value || '').trim();
    const all = CITY.streets || [];
    let rows = query
      ? all.filter((street) => street.name.includes(query)).slice(0, 14)
      : all.slice(0, 8);
    if (!query) rows = rows.sort((a, b) => b.lengthM - a.lengthM).slice(0, 8);
    el.cityStreetResultNote.textContent = query
      ? (rows.length ? fa(rows.length) + ' نتیجه از ' + fa(all.length) + ' خیابان دارای maxspeed' : 'خیابانی با این نام پیدا نشد.')
      : 'پرمسیرترین خیابان‌ها؛ نام دیگری را جست‌وجو کن.';
    el.cityStreetResults.innerHTML = rows.map((street) => '<div class="city-street-item"><b>' +
      escapeHtml(street.name) + '</b><small>' + cityClassLabel(street.roadClass) + ' · ' +
      fa(street.lengthM / 1000) + ' km</small><span class="city-street-speed">' +
      fa(street.speedKmh) + ' km/h</span></div>').join('');
  }

  function openCityDialog() {
    if (!el.cityDialog) return;
    if (typeof el.cityDialog.showModal === 'function') {
      if (!el.cityDialog.open) el.cityDialog.showModal();
    } else {
      el.cityDialog.setAttribute('open', '');
    }
    if (!state.cityMacro) {
      state.cityMacro = new CityMacro({
        container: el.cityMap,
        city: CITY,
        traffic: CITY_TRAFFIC,
        onDistrictSelect: showCityDistrict,
      });
    }
    if (ACTIVE_DISTRICT && !state.cityDistrictArea && state.cityMacro) {
      state.cityMacro.selectArea(ACTIVE_DISTRICT);
    }
    renderCitySummary();
    renderCityStreetResults();
    window.requestAnimationFrame(() => {
      if (!state.cityMacro) return;
      state.cityMacro.invalidateSize();
      state.cityMacro.fitBounds();
    });
  }

  function closeCityDialog() {
    if (el.cityDialog && el.cityDialog.open) el.cityDialog.close();
  }

  // ---------------------------------------------------------------
  // رویدادها
  // ---------------------------------------------------------------
  function bindEvents() {
    // نوار بالا و راهنما
    el.aboutBtn.addEventListener('click', () => {
      if (typeof el.aboutDialog.showModal === 'function') el.aboutDialog.showModal();
      else el.aboutDialog.setAttribute('open', '');
    });
    el.aboutClose.addEventListener('click', () => el.aboutDialog.close());
    el.aboutDialog.addEventListener('click', (event) => {
      if (event.target === el.aboutDialog) el.aboutDialog.close();
    });
    el.cityBtn.addEventListener('click', openCityDialog);
    el.cityClose.addEventListener('click', closeCityDialog);
    el.cityDialog.addEventListener('click', (event) => {
      if (event.target === el.cityDialog) closeCityDialog();
    });
    el.citySpeedBtn.addEventListener('click', () => {
      if (!state.cityMacro) return;
      const visible = state.cityMacro.toggleSpeedOverlay();
      el.citySpeedBtn.setAttribute('aria-pressed', String(visible));
      el.citySpeedBtn.textContent = visible ? 'بستن لایهٔ حداکثر سرعت' : 'لایهٔ حداکثر سرعت';
    });
    el.cityStreetSearch.addEventListener('input', renderCityStreetResults);
    el.cityEnterMicroBtn.addEventListener('click', () => {
      const area = Number(el.cityEnterMicroBtn.dataset.area || state.cityDistrictArea);
      if (!area) return;
      closeCityDialog();
      if (ACTIVE_DISTRICT) {
        switchDistrictInPlace(area);
        return;
      }
      const query = new URLSearchParams({ district: String(area) });
      if (ACTIVE_DISTRICT || params.demandFactor !== 1) query.set('dm', String(params.demandFactor));
      window.location.search = '?' + query.toString();
    });

    // جست‌وجو
    el.streetSearch.addEventListener('input', () => {
      if (state.activeTab !== 'streets') setTab('streets');
      state.searchQuery = el.streetSearch.value;
      applySearchFilter();
    });
    el.streetSearch.addEventListener('search', () => {
      state.searchQuery = el.streetSearch.value;
      applySearchFilter();
    });
    el.streetSearch.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        const firstVisible = Array.from(el.streetList.querySelectorAll('.street-select')).find((btn) => !btn.closest('.street-row').hidden);
        if (firstVisible) {
          event.preventDefault();
          selectStreet(firstVisible.dataset.selectStreet, { reveal: true });
          el.streetSearch.blur();
        }
      } else if (event.key === 'Escape' && el.streetSearch.value) {
        el.streetSearch.value = '';
        state.searchQuery = '';
        applySearchFilter();
      }
    });

    // زمان و پخش
    el.playBtn.addEventListener('click', () => setRunning(!state.running));
    el.simSpeedSelect.addEventListener('change', () => setSpeed(Number(el.simSpeedSelect.value) || 4));
    el.resetBtn.addEventListener('click', resetScenario);
    for (const btn of presetButtons) {
      btn.addEventListener('click', () => {
        const hour = Number(btn.dataset.hour);
        jumpToHour(hour, { announce: true });
      });
    }
    el.hourRange.addEventListener('input', () => {
      state.previewHour = Number(el.hourRange.value) / 60;
      updateUi(false);
    });
    el.hourRange.addEventListener('change', () => {
      jumpToHour(Number(el.hourRange.value) / 60, { announce: true });
    });
    el.hourRange.addEventListener('pointercancel', () => {
      state.previewHour = null;
      updateUi(true);
    });

    // تب‌ها
    for (const btn of el.tabButtons) {
      btn.addEventListener('click', () => setTab(btn.dataset.tab));
      btn.addEventListener('keydown', (event) => {
        const index = el.tabButtons.indexOf(btn);
        let nextIndex = null;
        if (event.key === 'ArrowLeft') nextIndex = (index + 1) % el.tabButtons.length;
        else if (event.key === 'ArrowRight') nextIndex = (index - 1 + el.tabButtons.length) % el.tabButtons.length;
        else if (event.key === 'Home') nextIndex = 0;
        else if (event.key === 'End') nextIndex = el.tabButtons.length - 1;
        if (nextIndex !== null) {
          event.preventDefault();
          const next = el.tabButtons[nextIndex];
          setTab(next.dataset.tab, { focus: true });
        }
      });
    }
    el.impactGoStreets.addEventListener('click', () => setTab('streets'));
    el.impactBackToStreets.addEventListener('click', () => setTab('streets'));

    // فهرست خیابان‌ها (delegation)
    el.streetList.addEventListener('click', (event) => {
      const selectBtn = event.target.closest('[data-select-street]');
      if (selectBtn) {
        selectStreet(selectBtn.dataset.selectStreet, { reveal: false });
        return;
      }
    });
    // سناریوهای خیابان
    el.incidentBtn.addEventListener('click', () => {
      addIncident(state.selectedStreetId, Number(el.incidentDuration.value));
    });
    el.scenarioDemandRange.addEventListener('input', () => {
      el.scenarioDemandOut.textContent = fa(Number(el.scenarioDemandRange.value));
      setRangeFill(el.scenarioDemandRange);
    });
    el.scenarioDemandRange.addEventListener('change', () => {
      changeStreetDemand(state.selectedStreetId, Number(el.scenarioDemandRange.value) / 100);
    });
    el.directionMode.addEventListener('change', () => {
      changeStreetDirection(state.selectedStreetId, el.directionMode.value);
    });
    el.signalControls.addEventListener('input', (event) => {
      const input = event.target.closest('[data-signal-node]');
      if (!input) return;
      const street = TS.STREET_BY_ID[state.selectedStreetId];
      const label = input.closest('.signal-control').querySelector('[data-signal-bias-label]');
      if (label) label.textContent = formatSignedSeconds(Number(input.value));
      setRangeFill(input);
      void street;
    });
    el.signalControls.addEventListener('change', (event) => {
      const input = event.target.closest('[data-signal-node]');
      if (!input) return;
      const street = TS.STREET_BY_ID[state.selectedStreetId];
      const actualBias = street.axis === 'ew' ? Number(input.value) : -Number(input.value);
      setSignalBias(input.dataset.signalNode, actualBias);
    });
    el.scenarioList.addEventListener('click', (event) => {
      const button = event.target.closest('[data-remove-scenario]');
      if (button) removeScenario(button.dataset.removeScenario);
    });
    el.clearScenariosBtn.addEventListener('click', clearScenarios);

    // تنظیمات
    el.demandRange.addEventListener('input', onParamInput);
    el.cycleRange.addEventListener('input', onSimpleParamInput);
    el.greenRange.addEventListener('input', onSimpleParamInput);

    // نقشهٔ Leaflet
    const map = state.renderer.map;
    map.on('move zoom', () => { state.lastDrawTs = 0; });
    map.on('mousemove', onMapPointerMove);
    map.on('mouseout', () => {
      hideTooltip();
      state.hoverStreetId = null;
    });
    map.on('click', onMapClick);
    map.on('movestart zoomstart', () => {
      if (state.hoverNodeId !== null) hideTooltip();
      closeMapPopover();
      state.hoverStreetId = null;
    });
    el.mapActionClose.addEventListener('click', closeMapPopover);
    el.mapActionPopover.addEventListener('click', onMapActionClick);
    el.mapActionPopover.addEventListener('change', onMapActionChange);
    el.mapActionPopover.addEventListener('input', onMapActionInput);
    el.zoomInBtn.addEventListener('click', () => state.renderer.zoomIn());
    el.zoomOutBtn.addEventListener('click', () => state.renderer.zoomOut());
    el.fitViewBtn.addEventListener('click', () => state.renderer.fitNetwork());

    el.layersBtn.addEventListener('click', () => {
      state.showTraffic = !state.showTraffic;
      el.layersBtn.setAttribute('aria-pressed', String(state.showTraffic));
      el.layersBtn.setAttribute('aria-label', state.showTraffic ? 'پنهان‌کردن لایهٔ ترافیک' : 'نمایش لایهٔ ترافیک');
      el.layersBtn.title = state.showTraffic ? 'لایهٔ ترافیک: روشن' : 'لایهٔ ترافیک: خاموش';
    });
    el.googleTrafficBtn.addEventListener('click', () => {
      state.showGoogleTraffic = !state.showGoogleTraffic;
      state.renderer.setGoogleTrafficVisible(state.showGoogleTraffic);
      el.googleTrafficBtn.setAttribute('aria-pressed', String(state.showGoogleTraffic));
      el.googleTrafficBtn.title = state.showGoogleTraffic
        ? 'لایهٔ اصلی ترافیک Google Maps (روشن)'
        : 'لایهٔ اصلی ترافیک Google Maps (اسنپ‌شات)';
    });
    el.fullBtn.addEventListener('click', toggleFullscreen);
    document.addEventListener('fullscreenchange', () => {
      updateFullscreenButton();
      window.requestAnimationFrame(updateMapSize);
    });
    el.legendToggle.addEventListener('click', () => {
      setLegendCollapsed(!el.legendCard.classList.contains('is-collapsed'));
    });

    // اندازه و نمایش
    window.addEventListener('resize', updateMapSize);
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => updateMapSize());
      ro.observe(el.mapViewport);
    }

    // میان‌برهای صفحه‌کلید
    document.addEventListener('keydown', (event) => {
      const target = event.target;
      const interactive = target && (target.closest('input, button, a, select, textarea, summary') || target.isContentEditable);
      if (interactive) return;
      if (event.code === 'Space') {
        event.preventDefault();
        setRunning(!state.running);
      } else if (event.key === 'r' || event.key === 'R') {
        resetScenario();
      }
    });
  }

  // ---------------------------------------------------------------
  // جریان پیوسته: با جابه‌جایی نقشه، منطقهٔ زیر مرکز دید خودکار بارگذاری می‌شود.
  // ---------------------------------------------------------------
  function pointInRing(lon, lat, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      const xi = ring[i][0], yi = ring[i][1];
      const xj = ring[j][0], yj = ring[j][1];
      if (((yi > lat) !== (yj > lat)) && (lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }

  function pointInDistrictGeometry(lon, lat, geometry) {
    if (!geometry) return false;
    if (geometry.type === 'Polygon') return pointInRing(lon, lat, geometry.coordinates[0]);
    if (geometry.type === 'MultiPolygon') return geometry.coordinates.some((poly) => pointInRing(lon, lat, poly[0]));
    return false;
  }

  function districtAtPoint(lat, lng) {
    const found = CITY.districts.find((district) => pointInDistrictGeometry(lng, lat, district.geometry));
    return found ? found.area : null;
  }

  const districtDataCache = new Map();
  if (ACTIVE_DISTRICT && window.REAL_NETWORK) districtDataCache.set(ACTIVE_DISTRICT, window.REAL_NETWORK);

  function loadDistrictNetwork(area) {
    if (districtDataCache.has(area)) return Promise.resolve(districtDataCache.get(area));
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'js/districts/area-' + area + '.js';
      script.async = true;
      script.onload = () => {
        script.remove();
        const data = window.REAL_NETWORK;
        if (data && data.meta && Number(data.meta.area) === area) {
          districtDataCache.set(area, data);
          resolve(data);
        } else {
          reject(new Error('دادهٔ شبکهٔ منطقهٔ ' + area + ' معتبر نیست.'));
        }
      };
      script.onerror = () => {
        script.remove();
        reject(new Error('بارگیری شبکهٔ منطقهٔ ' + area + ' ممکن نشد.'));
      };
      document.head.appendChild(script);
    });
  }

  function applyDistrictBranding() {
    if (!ACTIVE_DISTRICT) return;
    const activeInfo = CITY.districts.find((item) => item.area === ACTIVE_DISTRICT);
    if (!activeInfo) return;
    document.title = 'ترافیک ' + activeInfo.name + ' — شبیه‌سازی خرد تهران';
    const strong = document.querySelector('.brand-copy strong');
    const small = document.querySelector('.brand-copy small');
    if (strong) strong.textContent = 'ترافیک ' + activeInfo.name;
    if (small) small.textContent = 'در نمای دور، ترافیک مناطق اطراف هم دیده می‌شود';
    el.fitViewBtn.title = 'نمای منطقه و اطراف';
    el.fitViewBtn.setAttribute('aria-label', 'نمای منطقه و اطراف');
    const live = document.getElementById('headerStatusText');
    if (live) live.textContent = 'زنده · ' + activeInfo.name;
  }

  function defaultDistrictStreetId() {
    return TS.STREET_BY_ID.asadabadi
      ? 'asadabadi'
      : ((TS.STREETS.slice().sort((a, b) => b.lengthM - a.lengthM)[0] || {}).id || null);
  }

  async function switchDistrictInPlace(area, followMap = false) {
    if (!area || area === ACTIVE_DISTRICT || state.autoSwitching) return;
    if (!DISTRICT_NETWORKS.areas || !DISTRICT_NETWORKS.areas[String(area)]) return;
    state.autoSwitching = true;
    const activeInfo = CITY.districts.find((item) => item.area === area);
    showToast('در حال بارگذاری جریان ' + (activeInfo ? activeInfo.name : 'منطقهٔ جدید') + '…');
    const map = state.renderer.map;
    const currentArea = () => {
      if (map.getZoom() < window.TRAFFIC_CAR_ZOOM) return null;
      const center = map.getCenter();
      return districtAtPoint(center.lat, center.lng);
    };
    const warmupChannel = new MessageChannel();
    try {
      const data = await loadDistrictNetwork(area);
      if (followMap && currentArea() !== area) return;
      const hour = state.previewHour ?? state.sim.hour;
      const warmup = 45;
      const engine = TS.createForNetwork(data);
      const next = createSimulation(engine, hour, warmup, engine.DEFAULT_STREET_LIMITS);
      for (let steps = 0; steps < warmup * 10;) {
        await new Promise((resolve) => {
          warmupChannel.port1.onmessage = resolve;
          warmupChannel.port2.postMessage(null);
        });
        if (followMap && currentArea() !== area) return;
        const deadline = performance.now() + 8;
        do {
          next.step(0.1);
          steps += 1;
        } while (steps < warmup * 10 && performance.now() < deadline);
      }
      const targetHour = state.previewHour ?? state.sim.hour;
      next.setStartSeconds(targetHour * 3600 - next.time);
      next.applyConfig(params);
      next.rebaseCounters();
      TS.switchNetwork(data, null);
      window.REAL_NETWORK = data;
      ACTIVE_DISTRICT = area;
      window.ACTIVE_DISTRICT = area;
      state.cityDistrictArea = null;
      state.streetLimits = Object.assign({}, TS.DEFAULT_STREET_LIMITS);
      state.selectedStreetId = defaultDistrictStreetId();
      state.searchQuery = '';
      if (el.streetSearch) el.streetSearch.value = '';
      state.nonce += 1;
      buildStreetList();
      state.renderer.networkData = TS.REAL_NETWORK;
      applyDistrictBranding();
      state.lastUiTs = 0;
      jumpToHour(targetHour, { preparedSim: next, keepViewportTraffic: true });
      if (!followMap) map.panTo(data.meta.center, { animate: false });
      updateUi(true);
      const center = state.renderer.map.getCenter();
      const query = new URLSearchParams();
      query.set('district', String(area));
      query.set('lat', center.lat.toFixed(6));
      query.set('lng', center.lng.toFixed(6));
      query.set('z', state.renderer.map.getZoom().toFixed(2));
      query.set('dm', String(params.demandFactor));
      window.history.replaceState(null, '', '?' + query.toString());
      showToast('جریان ترافیک ' + (activeInfo ? activeInfo.name : 'منطقه') + ' بارگذاری شد.');
    } catch (error) {
      console.error(error);
      showToast('بارگیری جریان منطقه ممکن نشد؛ دوباره امتحان کن.');
    } finally {
      warmupChannel.port1.close();
      warmupChannel.port2.close();
      state.autoSwitching = false;
      if (followMap && currentArea() !== area) scheduleDistrictSwitch();
    }
  }

  let districtSwitchTimer = 0;
  function scheduleDistrictSwitch() {
    window.clearTimeout(districtSwitchTimer);
    districtSwitchTimer = window.setTimeout(() => {
      if (state.autoSwitching || state.renderer.map.getZoom() < window.TRAFFIC_CAR_ZOOM) return;
      const center = state.renderer.map.getCenter();
      const area = districtAtPoint(center.lat, center.lng);
      if (area && area !== ACTIVE_DISTRICT) switchDistrictInPlace(area, true);
    }, 350);
  }

  function initAutoDistrictSwitching() {
    if (!ACTIVE_DISTRICT || !state.renderer) return;
    const map = state.renderer.map;
    map.on('moveend', scheduleDistrictSwitch);
  }

  // ---------------------------------------------------------------
  // شروع
  // ---------------------------------------------------------------
  function init() {
    if (state.initialized) return;
    const queryParams = new URLSearchParams(window.location.search);
    const demandParam = Number(queryParams.get('dm'));
    if (queryParams.has('dm') && Number.isFinite(demandParam)) {
      el.demandRange.value = String(clamp(demandParam * 100, 20, 400));
    } else if (ACTIVE_DISTRICT) {
      // در نمای منطقه‌ای پیش‌فرض تراکم بیشتری نمایش داده می‌شود (اسلایدر تا ۴۰۰٪ باز است).
      el.demandRange.value = '200';
    }
    const viewZoom = Number(queryParams.get('z'));
    const hasInitialView = queryParams.has('lat') && queryParams.has('lng') &&
      Number.isFinite(Number(queryParams.get('lat'))) &&
      Number.isFinite(Number(queryParams.get('lng'))) &&
      Number.isFinite(viewZoom) && viewZoom >= 1 && viewZoom <= 19;
    const viewLat = hasInitialView ? Number(queryParams.get('lat')) : null;
    const viewLng = hasInitialView ? Number(queryParams.get('lng')) : null;
    readParamsFromInputs();
    updateOutputs();
    renderDemandChart();
    updateHourTrack();

    state.renderer = new MR({
      container: el.realMap,
      network: TS.REAL_NETWORK,
      onTileError: () => {
        if (state.tileErrorShown) return;
        state.tileErrorShown = true;
        showToast('بارگیری نقشهٔ پایه ممکن نشد؛ لایهٔ شبیه‌سازی فعال است.');
      },
    });
    const [south, west, north, east] = TS.REAL_NETWORK.meta.networkBounds;
    state.viewportTraffic = new window.ViewportTraffic(state.renderer.map, CITY.districts, {
      area: ACTIVE_DISTRICT,
      demand: params.demandFactor,
      speed: state.speed,
      localBounds: ACTIVE_DISTRICT ? null : window.L.latLngBounds([south, west], [north, east]),
    });
    buildStreetList();
    buildImpactRows();
    updateGoogleLegendNote();
    state.initialized = true;

    applyDistrictBranding();

    jumpToHour(18, { warmup: ACTIVE_DISTRICT ? 90 : 180 });
    setRunning(true);
    setSpeed(4);
    updateFullscreenButton();
    setLegendCollapsed(window.matchMedia && window.matchMedia('(max-width: 760px)').matches, false);
    if (!el.mapViewport.requestFullscreen) el.fullBtn.hidden = true;

    bindEvents();
    window.requestAnimationFrame(() => {
      state.renderer.invalidateSize();
      if (hasInitialView) state.renderer.map.setView([viewLat, viewLng], viewZoom, { animate: false });
      else state.renderer.fitNetwork();
    });
    window.requestAnimationFrame(tick);
    if (ACTIVE_DISTRICT) initAutoDistrictSwitching();

    // دسترسی برنامه‌ای برای تست/اشکال‌زدایی
    window.trafficDemo = {
      state,
      params,
      jumpToHour,
      setRunning,
      setSpeed,
      resetScenario,
      selectStreet,
      addIncident,
      changeStreetDemand,
      setSignalBias,
      changeStreetDirection,
      removeScenario,
      clearScenarios,
      openCityDialog,
      closeCityDialog,
      setTab,
      renderer: state.renderer,
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
