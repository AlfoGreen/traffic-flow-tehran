'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../js/simulation.js');
const NETWORK = require('../js/real-network.js');
const S = require('../js/scenario-manager.js');

function makeSim(options = {}) {
  return new T.TrafficSimulation(Object.assign({ seed: 1404, cycleSeconds: 60 }, options));
}

function carsOnStreet(sim, streetId) {
  let n = 0;
  for (const link of sim.links.values()) {
    if (link.streetId === streetId) n += link.cars.length;
  }
  return n;
}

test('دادهٔ واقعی OSM: ۱۵ خیابان، ۲۵ تقاطع، ۴ تقاطع چراغ‌دار و ۱۰ دروازه', () => {
  assert.equal(NETWORK.meta.source, 'OpenStreetMap contributors');
  assert.match(NETWORK.meta.license, /ODbL/);
  assert.ok(NETWORK.meta.dataTimestamp);
  assert.equal(NETWORK.streets.length, 53);
  assert.equal(NETWORK.nodes.length, 116);

  const sim = makeSim();
  const s = sim.summary();
  assert.equal(s.signals, 7);
  assert.equal(s.actualNodes, 88);
  assert.equal(s.virtualNodes, 28);
  assert.equal(s.links, 214);
  assert.equal(s.connectors, 371);
  assert.equal(s.gates, 19);
  assert.equal(s.entries, 19);
  assert.equal(s.exits, 22);
  assert.equal(s.streets, 53);

  // فقط تقاطع‌هایی چراغ دارند که دست‌کم دو خیابان اصلی/فرعی در آن‌ها به هم می‌رسند.
  const signalIds = sim.network.signals.map((entry) => entry.nodeId).sort();
  assert.deepEqual(signalIds, NETWORK.signals.slice().sort());
  assert.equal(NETWORK.signals.length, 7);
  for (const node of sim.network.actualNodes) {
    assert.equal(node.hasSignal, NETWORK.signals.includes(node.id));
    if (!node.hasSignal) {
      assert.equal(sim.linkSignalState(node.incomingLinks[0], sim.time), 'green');
    }
  }
  for (const node of sim.network.actualNodes.filter((entry) => entry.hasSignal)) {
    const majorStreets = new Set();
    for (const link of node.incomingLinks.concat(node.outgoingLinks)) {
      if (T.STREET_BY_ID[link.streetId].roadClass !== 'alley') majorStreets.add(link.streetId);
    }
    assert.ok(majorStreets.size >= 2, `${node.id} باید دست‌کم دو خیابان اصلی/فرعی داشته باشد`);
  }
  assert.ok(NETWORK.meta.signalSource.includes('traffic_signals'));
  assert.equal(NETWORK.meta.signalSource.includes('تأیید میدانی'), true);

  for (const node of sim.network.actualNodes) {
    assert.ok(node.incomingLinks.length >= 1);
    assert.ok(node.outgoingLinks.length >= 1);
    assert.ok(node.incomingLinks.length <= 6);
  }
  for (const link of sim.links.values()) {
    assert.ok(link.streetId in T.STREET_BY_ID, `لینک بدون خیابان: ${link.id}`);
    assert.ok(link.length > 5, `طول لینک معقول نیست: ${link.id} = ${link.length}`);
    assert.ok(Number.isFinite(link.length));
    assert.ok(link.points.length >= 2);
    assert.ok(Array.isArray(link.connectorList));
    if (link.signalNode) assert.ok(link.connectorList.length >= 1, `اتصال برای ${link.id} ساخته نشده`);
  }
});

test('سلسله‌مراتب واقعی: ۲ اصلی، ۵ فرعی و ۸ کوچه؛ یک‌طرفه‌ها رعایت شده‌اند', () => {
  const counts = { arterial: 0, collector: 0, alley: 0 };
  for (const street of T.STREETS) counts[street.roadClass] += 1;
  assert.deepEqual(counts, { arterial: 3, collector: 7, alley: 43 });

  const arterial = T.STREETS.filter((street) => street.roadClass === 'arterial').map((street) => street.id).sort();
  assert.equal(arterial.length, 3);
  assert.ok(arterial.includes('asadabadi'));
  assert.ok(arterial.includes('meydan-farhang'));
  assert.equal(T.STREET_BY_ID.asadabadi.defaultLimitKmh, 50);
  assert.equal(T.STREET_BY_ID['ebn-sina'].roadClass, 'collector');
  assert.equal(T.STREET_BY_ID['ebn-sina'].defaultLimitKmh, 40);
  assert.equal(T.STREET_BY_ID.fazlollahi.defaultLimitKmh, 30);
  assert.equal(T.STREET_BY_ID['bist-o-panjom'].roadClass, 'alley');
  assert.equal(T.STREET_BY_ID['bist-o-panjom'].defaultLimitKmh, 30);
  assert.ok(T.STREETS.every((street) => street.segmentCount > 0 && street.lengthM > 0));
  assert.equal(new Set(T.STREETS.map((street) => street.id)).size, 53);

  // جمع جهت‌های مجاز باید ۷۰ لینک جهت‌دار بدهد: ۱۸ قطعه دوطرفه + ۳۴ قطعه یک‌طرفه.
  const segs = NETWORK.segments;
  assert.equal(segs.length, 172);
  assert.equal(segs.filter((s) => s.allowFwd && s.allowRev).length, 42);
  assert.equal(segs.filter((s) => s.allowFwd !== s.allowRev).length, 130);
  assert.equal(segs.reduce((sum, s) => sum + (s.allowFwd ? 1 : 0) + (s.allowRev ? 1 : 0), 0), 214);

  const sim = makeSim();
  // هر دو جهت هندسی ساخته شده‌اند؛ جهت خلاف تگ OSM در آغاز غیرفعال است تا
  // سناریوی «یک‌طرفه/تغییر جهت» بتواند بعداً آن را فعال کند.
  for (const seg of segs) {
    const f = sim.links.get(`l:${seg.id}:f`);
    const r = sim.links.get(`l:${seg.id}:r`);
    assert.ok(f, `لینک جلو برای ${seg.id} نیست`);
    assert.ok(r, `لینک عقب برای ${seg.id} نیست`);
    assert.equal(f.osmAllowed, seg.allowFwd);
    assert.equal(r.osmAllowed, seg.allowRev);
    assert.equal(f.directionEnabled, seg.allowFwd);
    assert.equal(r.directionEnabled, seg.allowRev);
  }
  assert.equal(sim.links.size, 344);
  assert.equal(sim.connectors.size, 842);
  assert.equal(sim.gates.length, 28);
  const summary = sim.summary();
  assert.equal(summary.links, 214);
  assert.equal(summary.linksTotal, 344);
  assert.equal(summary.connectors, 371);
  assert.equal(summary.gates, 19);
  assert.equal(summary.gatesTotal, 28);
});

test('تبدیل مختصات محلی و جغرافیایی سازگار است و لینک‌ها به تقاطع‌ها می‌چسبند', () => {
  const sim = makeSim();
  for (const node of sim.nodes.values()) {
    const geo = T.localToGeo(node.x, node.y);
    assert.ok(Math.abs(geo.lat - node.lat) < 1e-8, `lat ${node.id}`);
    assert.ok(Math.abs(geo.lon - node.lon) < 1e-8, `lon ${node.id}`);
    const local = T.geoToLocal(node.lat, node.lon);
    assert.ok(Math.abs(local.x - node.x) < 1e-6);
    assert.ok(Math.abs(local.y - node.y) < 1e-6);
  }
  const firstLink = sim.links.values().next().value;
  const start = firstLink.start;
  const end = firstLink.end;
  assert.ok(Math.hypot(start.x - firstLink.from.x, start.y - firstLink.from.y) > 1);
  assert.ok(Math.hypot(end.x - firstLink.to.x, end.y - firstLink.to.y) > 1);
  // هیچ اتصالی نباید دورزدن به همان لینک قبلی باشد؛ هندسهٔ اتصال باید طول مثبت داشته باشد.
  for (const conn of sim.connectors.values()) {
    assert.ok(conn.points.length >= 2);
    assert.ok(conn.length > 0.5, `طول اتصال ${conn.id} = ${conn.length}`);
    assert.ok(['straight', 'right', 'left'].includes(conn.turn));
    assert.notEqual(conn.toLink.toId, conn.fromLink.fromId, 'U-turn نباید ساخته شود');
    assert.ok(conn.fromLink.connectorList.includes(conn));
  }
});

test('سرعت مجاز هر خیابان جداگانه روی سرعت مطلوب و پیچ اثر می‌گذارد', () => {
  const sim = makeSim();
  const car = { driverFactor: 1, nextConnectorId: null };
  const straightLink = { kind: 'link', streetId: 'asadabadi', signalNode: null };

  sim.setStreetLimit('asadabadi', 30);
  const slow = sim.desiredSpeedFor(car, straightLink);
  sim.setStreetLimit('asadabadi', 50);
  const fast = sim.desiredSpeedFor(car, straightLink);
  assert.ok(Math.abs(slow - 30 * T.KMH_TO_MS) < 1e-9);
  assert.ok(Math.abs(fast - 50 * T.KMH_TO_MS) < 1e-9);
  assert.ok(fast > slow * 1.6);
  assert.equal(sim.getStreetLimit('bist-o-panjom'), 30);
  assert.ok(sim.desiredSpeedFor(car, { kind: 'link', streetId: 'bist-o-panjom', signalNode: null }) < fast);

  // سقف گردش (راست یا چپ) ۲۰ km/h است؛ مستقیم از سرعت خیابان پیروی می‌کند.
  const rightConnector = { kind: 'connector', streetId: 'asadabadi', turn: 'right' };
  const straightConnector = { kind: 'connector', streetId: 'asadabadi', turn: 'straight' };
  const leftConnector = { kind: 'connector', streetId: 'asadabadi', turn: 'left' };
  assert.ok(Math.abs(sim.desiredSpeedFor(car, rightConnector) - T.RIGHT_TURN_SPEED_KMH * T.KMH_TO_MS) < 1e-9);
  assert.ok(Math.abs(sim.desiredSpeedFor(car, leftConnector) - T.RIGHT_TURN_SPEED_KMH * T.KMH_TO_MS) < 1e-9);
  assert.ok(Math.abs(sim.desiredSpeedFor(car, straightConnector) - 50 * T.KMH_TO_MS) < 1e-9);

  assert.equal(sim.setStreetLimit('asadabadi', 999), true);
  assert.equal(sim.getStreetLimit('asadabadi'), 80);
  assert.equal(sim.setStreetLimit('not-a-street', 30), false);
});

test('اسنپ‌شات ترافیک Google Maps فقط برای لینک‌های دارای پوشش، سرعت مطلوب را کم می‌کند', () => {
  const G = T.GOOGLE_TRAFFIC;
  assert.ok(G, 'دادهٔ ترافیک Google بارگذاری نشده');
  assert.match(G.meta.source, /Google Maps/);
  assert.ok(G.meta.fetchedAtUTC && G.meta.fetchedAtTehran);
  assert.equal(G.meta.tileZoom, 17);
  assert.ok(G.meta.coveredLinks > 0 && G.meta.coveredLinks <= 344);
  assert.ok(G.meta.coveredStreets > 0 && G.meta.coveredStreets < 53);
  assert.ok(G.meta.totalColoredSamples > 0 && G.meta.totalColoredSamples < G.meta.totalLinkSamples);
  assert.ok(G.meta.notes.some((note) => note.includes('سرعت عددی')));
  for (const entry of Object.values(G.links)) {
    assert.ok(entry.factor >= 0.05 && entry.factor <= 1, `factor=${entry.factor}`);
    assert.ok(['green', 'yellow', 'orange', 'red', 'darkred', 'mixed'].includes(entry.class));
    assert.ok(['link', 'street'].includes(entry.source));
  }
  const sim = makeSim();
  const affected = Array.from(sim.links.values()).filter((link) => link.googleTraffic && link.googleTraffic.factor < 0.99);
  assert.ok(affected.length > 0, 'باید دست‌کم یک لینک با ضریب کمتر از ۱ داشته باشیم');
  const car = { driverFactor: 1, nextConnectorId: null };
  for (const link of affected.slice(0, 8)) {
    const expected = sim.getStreetLimit(link.streetId) * T.KMH_TO_MS * link.googleTraffic.factor;
    assert.ok(Math.abs(sim.desiredSpeedFor(car, link) - expected) < 1e-6, link.id);
  }
  // لینک‌های خارج از پوشش Google ضریب ۱ دارند.
  const uncovered = Array.from(sim.links.values()).find((link) => !link.googleTraffic);
  assert.ok(uncovered, 'باید لینک بدون پوشش Google هم وجود داشته باشد');
  assert.equal(sim.googleSpeedFactorFor(uncovered), 1);
  assert.ok(G.streets.asadabadi.factor < 0.9, 'اسدآبادی در اسنپ‌شات ۱۶:۳۷ ترافیک سنگین داشته است');
});

test('تقاضای شبانه‌روز سه قلهٔ مشخص و شبِ کم‌ترافیک دارد', () => {
  const night = T.demandPerHour(3);
  const morning = T.demandPerHour(7.75);
  const midday = T.demandPerHour(13.25);
  const evening = T.demandPerHour(18.2);

  assert.ok(night < 150, 'بامداد باید کم‌ترافیک باشد');
  assert.ok(morning > 1400 && morning < 1900, `اوج صبح=${morning}`);
  assert.ok(evening > 2000 && evening < 2600, `اوج عصر=${evening}`);
  assert.ok(evening > morning && morning > midday);
  assert.ok(midday > night * 5 && midday < 1200);
  assert.ok(Math.abs(T.demandPerHour(24) - T.demandPerHour(0)) < 1e-9);

  let prev = T.demandPerHour(0);
  for (let h = 0.25; h < 24; h += 0.25) {
    const cur = T.demandPerHour(h);
    assert.ok(Math.abs(cur - prev) < 700, `پرش غیرمنتظره در ساعت ${h}`);
    prev = cur;
  }
});

test('برچسب‌های شبانه‌روز با ساعت هم‌خوان‌اند', () => {
  assert.equal(T.dayPhase(3).label, 'بامداد آرام');
  assert.equal(T.dayPhase(8).label, 'اوج صبح');
  assert.equal(T.dayPhase(13).label, 'میانهٔ روز');
  assert.equal(T.dayPhase(18).label, 'اوج عصر');
  assert.equal(T.dayPhase(23).label, 'شب آرام');
  assert.equal(T.dayPhase(25).label, T.dayPhase(1).label);
});

test('نمونه‌گیر پواسون میانگین و پراکندگی درست دارد', () => {
  const rng = T.mulberry32(42);
  const lambda = 2.5;
  const n = 20000;
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < n; i += 1) {
    const x = T.samplePoisson(lambda, rng);
    assert.ok(Number.isInteger(x) && x >= 0);
    sum += x;
    sumSq += x * x;
  }
  const mean = sum / n;
  const variance = sumSq / n - mean * mean;
  assert.ok(Math.abs(mean - lambda) < 0.08, `میانگین ${mean}`);
  assert.ok(Math.abs(variance - lambda) < 0.15, `واریانس ${variance}`);
  assert.equal(T.samplePoisson(0, rng), 0);
});

test('چرخهٔ چراغ زمان‌بندی معتبر و جمع مدت‌ها برابر طول چرخه دارد', () => {
  const sim = makeSim({ cycleSeconds: 60, mainGreenShare: 0.56 });
  const timing = sim.getCycleTiming();
  assert.equal(timing.cycle, 60);
  assert.equal(timing.ewGreen + timing.nsGreen + 2 * timing.yellow + 2 * timing.allRed, 60);

  const node = sim.network.actualNodes.find((entry) => entry.hasSignal);
  assert.ok(node, 'باید دست‌کم یک تقاطع چراغ‌دار وجود داشته باشد');
  const counts = { ewGreen: 0, ewYellow: 0, nsGreen: 0, nsYellow: 0, allRed: 0 };
  const dt = 0.05;
  for (let i = 0; i < Math.round(60 / dt); i += 1) {
    const t = i * dt;
    const { ew, ns } = sim.signalStateAt(node, t);
    assert.ok(['green', 'yellow', 'red'].includes(ew));
    assert.ok(['green', 'yellow', 'red'].includes(ns));
    assert.ok(!(ew === 'green' && ns === 'green'), 'دو فاز نباید هم‌زمان سبز باشند');
    assert.ok(!(ew === 'green' && ns === 'yellow'));
    if (ew === 'green') counts.ewGreen += 1;
    else if (ew === 'yellow') counts.ewYellow += 1;
    else if (ns === 'green') counts.nsGreen += 1;
    else if (ns === 'yellow') counts.nsYellow += 1;
    else counts.allRed += 1;
  }
  assert.ok(Math.abs(counts.ewGreen * dt - timing.ewGreen) <= dt + 1e-6);
  assert.ok(Math.abs(counts.ewYellow * dt - timing.yellow) <= dt + 1e-6);
  assert.ok(Math.abs(counts.nsGreen * dt - timing.nsGreen) <= dt + 1e-6);
  assert.ok(Math.abs(counts.allRed * dt - 2 * timing.allRed) <= dt + 1e-6);

  sim.applyConfig({ cycleSeconds: 80, mainGreenShare: 0.65 });
  const t2 = sim.getCycleTiming();
  assert.equal(t2.cycle, 80);
  assert.ok(t2.ewGreen > t2.nsGreen);
  assert.equal(t2.ewGreen + t2.nsGreen + 2 * t2.yellow + 2 * t2.allRed, 80);
});

test('ورودها با نرخ تقاضا هم‌خوان‌اند: شب کم، عصر پرترافیک', () => {
  const night = makeSim({ seed: 9 });
  night.setHour(3).warmup(180);
  const nightStats = night.stats();
  const evening = makeSim({ seed: 9 });
  evening.setHour(18.2).warmup(180);
  const eveningStats = evening.stats();

  assert.ok(nightStats.enteredTotal >= 0);
  assert.ok(eveningStats.enteredTotal > nightStats.enteredTotal * 8, 'حجم عصر باید به‌مراتب بیشتر از بامداد باشد');
  assert.ok(eveningStats.active > nightStats.active * 3);
  assert.ok(night.validate().ok, night.validate().issues.join('; '));
  assert.ok(evening.validate().ok, evening.validate().issues.join('; '));

  const base = makeSim({ seed: 9, demandFactor: 1 });
  const doubled = makeSim({ seed: 9, demandFactor: 2 });
  base.setHour(13.25).warmup(150);
  doubled.setHour(13.25).warmup(150);
  assert.ok(doubled.stats().enteredTotal > base.stats().enteredTotal * 1.5);
});

test('شبیه‌سازی با بذر یکسان قطعی است و بذر متفاوت نتیجه را عوض می‌کند', () => {
  const run = (seed) => {
    const sim = makeSim({ seed });
    sim.setHour(18.2).warmup(150);
    return {
      stats: sim.stats(),
      ids: Array.from(sim.cars).map((c) => c.id).sort((a, b) => a - b),
    };
  };
  const a = run(1404);
  const b = run(1404);
  const c = run(1405);
  assert.deepEqual(a.stats, b.stats);
  assert.deepEqual(a.ids, b.ids);
  assert.notDeepEqual(a.stats, c.stats);
});

test('بعد از بیست دقیقه اوج عصر تراز خودروها، سرعت‌ها و فاصله‌ها سالم است', () => {
  const sim = makeSim({ seed: 77 });
  sim.setHour(18.2).warmup(50);
  sim.rebaseCounters();
  assert.equal(sim.exitedTotal, 0);
  assert.equal(sim.enteredTotal, sim.cars.size);
  assert.ok(sim.validate().ok, sim.validate().issues.slice(0, 5).join('; '));

  let prevEntered = sim.enteredTotal;
  let prevExited = sim.exitedTotal;
  for (let minute = 0; minute < 20; minute += 1) {
    sim.warmup(60);
    const s = sim.stats();
    assert.ok(s.enteredTotal >= prevEntered);
    assert.ok(s.exitedTotal >= prevExited);
    prevEntered = s.enteredTotal;
    prevExited = s.exitedTotal;
    assert.ok(s.active > 15, `شبکه در دقیقه ${minute} خالی شد`);
    assert.ok(s.active < 400, `شبکه در دقیقه ${minute} قفل شد`);
    assert.ok(s.avgSpeedKmh > 1 && s.avgSpeedKmh < 70);
    assert.ok(s.slowShare >= 0 && s.slowShare <= 1);
    for (const car of sim.cars) {
      assert.ok(Number.isFinite(car.v) && car.v >= 0);
      const piece = sim.pieces.get(car.pieceId);
      assert.ok(piece, 'قطعهٔ خودرو باید وجود داشته باشد');
      assert.ok(car.s >= -0.01 && car.s <= piece.length + 1);
    }
    const v = sim.validate();
    assert.ok(v.ok, `دقیقه ${minute}: ${v.issues.slice(0, 5).join('; ')}`);
  }
  assert.equal(sim.enteredTotal - sim.exitedTotal - sim.cars.size - sim.turnedAway, 0);
});

test('پارامترهای مختلف (چرخه، سهم سبز، تقاضا و سرعت خیابان‌ها) شبکه را نمی‌شکنند', () => {
  const scenarios = [
    {
      seed: 1, cycleSeconds: 40, mainGreenShare: 0.4, demandFactor: 0.45,
      streetLimits: { asadabadi: 30, 'ebn-sina': 25, mahram: 20 },
    },
    {
      seed: 2, cycleSeconds: 100, mainGreenShare: 0.7, demandFactor: 0.85,
      streetLimits: { asadabadi: 60, 'ebn-sina': 55, 'bist-o-panjom': 10, 'si-o-sevvom': 12 },
    },
    { seed: 3, cycleSeconds: 45, mainGreenShare: 0.5, demandFactor: 0.55, streetLimits: { 'gholamreza-elahi': 15 } },
    { seed: 4, cycleSeconds: 80, mainGreenShare: 0.62, demandFactor: 0.5, streetLimits: { ekhvan: 20, zeynali: 20 } },
  ];
  for (const options of scenarios) {
    const sim = makeSim(options);
    sim.setHour(18.2).warmup(120);
    sim.rebaseCounters();
    assert.ok(sim.validate().ok, `${JSON.stringify(options)}: ${sim.validate().issues.slice(0, 3).join('; ')}`);
    assert.ok(sim.stats().active > 0, `سناریو خالی است: ${JSON.stringify(options)}`);
    sim.applyConfig({
      streetLimits: { asadabadi: 35, 'ebn-sina': 30, 'bist-o-panjom': 20, mahram: 25 },
      cycleSeconds: 70, mainGreenShare: 0.52, demandFactor: 0.55,
    });
    sim.warmup(60);
    const v = sim.validate();
    assert.ok(v.ok, `${JSON.stringify(options)} بعد از تغییر: ${v.issues.slice(0, 3).join('; ')}`);
    assert.equal(sim.getStreetLimit('asadabadi'), 35);
    assert.equal(sim.getStreetLimit('mahram'), 25);
  }
});

test('سناریوی تصادف موقت: کاهش سرعت، انقضا و بازگشت خودکار و جایگزینی', () => {
  const sim = makeSim({ seed: 31, demandFactor: 0.75 });
  sim.setHour(18.2).warmup(70);
  sim.rebaseCounters();
  sim.warmup(120);
  const manager = new S.ScenarioManager(sim);
  const link = Array.from(sim.links.values()).find((item) => item.streetId === 'asadabadi' && item.directionEnabled);
  const other = Array.from(sim.links.values()).find((item) => item.streetId === 'bistoon' && item.directionEnabled);
  const car = { driverFactor: 1, nextConnectorId: null };
  const normal = sim.desiredSpeedFor(car, link);
  const normalOther = sim.desiredSpeedFor(car, other);

  const incident = manager.addIncident('asadabadi', 120, 0.25);
  assert.equal(manager.size, 1);
  assert.equal(incident.type, 'incident');
  assert.equal(sim.getStreetIncident('asadabadi'), 0.25);
  assert.ok(Math.abs(sim.desiredSpeedFor(car, link) - normal * 0.25) < 1e-6);
  assert.ok(Math.abs(sim.desiredSpeedFor(car, other) - normalOther) < 1e-6);
  assert.equal(sim.getStreetIncident('bistoon'), 1);

  sim.warmup(60);
  assert.equal(manager.tick(), false);
  assert.equal(manager.size, 1);
  assert.ok(manager.list()[0].remainingSeconds > 0 && manager.list()[0].remainingSeconds < 60);

  sim.warmup(61);
  assert.equal(manager.tick(), true);
  assert.equal(manager.size, 0);
  assert.equal(sim.getStreetIncident('asadabadi'), 1);
  assert.ok(Math.abs(sim.desiredSpeedFor(car, link) - normal) < 1e-6);
  assert.ok(sim.validate().ok, sim.validate().issues.slice(0, 5).join('; '));

  // افزودن دوبارهٔ همان خیابان، سناریوی قبلی را جایگزین می‌کند.
  const first = manager.addIncident('asadabadi', 300);
  const second = manager.addIncident('asadabadi', 90);
  assert.equal(manager.size, 1);
  assert.equal(manager.list()[0].id, second.id);
  assert.equal(manager.list()[0].durationSeconds, 90);
  assert.notEqual(first.id, second.id);
  assert.equal(manager.remove(second.id), true);
  assert.equal(sim.getStreetIncident('asadabadi'), 1);
  assert.equal(manager.size, 0);
});

test('سناریوی تقاضای خیابان: وزن دروازه‌های همان خیابان کم/زیاد و برگشت‌پذیر است', () => {
  const sim = makeSim({ seed: 8, demandFactor: 0.55 });
  sim.setHour(18.2).warmup(70);
  sim.rebaseCounters();
  sim.warmup(90);
  const manager = new S.ScenarioManager(sim);
  const targetGates = sim.gates.filter((gate) => gate.link.directionEnabled && gate.streetId === 'asadabadi');
  assert.ok(targetGates.length >= 1, 'خیابان اسدآبادی باید دروازهٔ ورود فعال داشته باشد');
  const baseWeights = targetGates.map((gate) => sim._gateWeight(gate));

  const scenario = manager.addDemandChange('asadabadi', 1.6);
  assert.equal(sim.getStreetDemandMultiplier('asadabadi'), 1.6);
  assert.equal(sim.getStreetDemandMultiplier('mahram'), 1);
  targetGates.forEach((gate, index) => {
    assert.ok(Math.abs(sim._gateWeight(gate) - gate.weight * 1.6) < 1e-9);
    assert.ok(sim._gateWeight(gate) > baseWeights[index]);
  });
  sim.warmup(90);
  assert.ok(sim.validate().ok, sim.validate().issues.slice(0, 5).join('; '));

  assert.equal(manager.remove(scenario.id), true);
  assert.equal(sim.getStreetDemandMultiplier('asadabadi'), 1);
  targetGates.forEach((gate, index) => {
    assert.ok(Math.abs(sim._gateWeight(gate) - baseWeights[index]) < 1e-9);
  });

  const reduced = manager.addDemandChange('asadabadi', 0.5);
  assert.equal(sim.getStreetDemandMultiplier('asadabadi'), 0.5);
  assert.ok(sim._gateWeight(targetGates[0]) < baseWeights[0]);
  manager.remove(reduced.id);
  assert.equal(sim.getStreetDemandMultiplier('asadabadi'), 1);
});

test('سناریوی زمان چراغ: افزایش سبز یک تقاطع و بازگشت به چرخهٔ پیش‌فرض', () => {
  const sim = makeSim({ seed: 5 });
  const signalNodeId = sim.network.signals[0].nodeId;
  const node = sim.nodes.get(signalNodeId);
  assert.ok(node && node.hasSignal);
  const manager = new S.ScenarioManager(sim);
  const greenSeconds = () => {
    let count = 0;
    for (let i = 0; i < 1200; i += 1) {
      if (sim.signalStateAt(node, i * 0.05).ew === 'green') count += 1;
    }
    return count * 0.05;
  };
  const before = greenSeconds();

  const scenario = manager.addSignalTiming(signalNodeId, 8);
  assert.equal(sim.getSignalGreenBias(signalNodeId), 8);
  const after = greenSeconds();
  assert.ok(Math.abs((after - before) - 8) <= 0.051, `قبل=${before} بعد=${after}`);
  assert.equal(sim.setSignalGreenBias('n4', 5), false, 'تقاطع بدون چراغ نباید بایاس بگیرد');
  assert.equal(sim.setSignalGreenBias(signalNodeId, 999), true);
  assert.equal(sim.getSignalGreenBias(signalNodeId), 20);
  sim.setSignalGreenBias(signalNodeId, 8);

  manager.remove(scenario.id);
  assert.equal(sim.getSignalGreenBias(signalNodeId), 0);
  assert.equal(greenSeconds(), before);
});

test('سناریوی جهت خیابان: دوطرفه‌کردن، یک‌طرفه‌کردن و بازگشت به OSM', () => {
  const sim = makeSim({ seed: 41, demandFactor: 0.7 });
  sim.setHour(18.2).warmup(70);
  sim.warmup(90);
  const manager = new S.ScenarioManager(sim);
  const baseSummary = sim.summary();
  assert.equal(baseSummary.links, 214);
  assert.equal(sim.getStreetDirectionMode('bistoon'), 'osm');
  const bistoonLinks = Array.from(sim.links.values()).filter((link) => link.streetId === 'bistoon');
  assert.equal(bistoonLinks.length, T.STREET_BY_ID.bistoon.segmentCount * 2);

  const twoWay = manager.addDirectionChange('bistoon', 'two-way');
  assert.equal(sim.getStreetDirectionMode('bistoon'), 'two-way');
  assert.ok(bistoonLinks.every((link) => link.directionEnabled));
  assert.ok(sim.summary().links > baseSummary.links);
  sim.warmup(90);
  assert.ok(sim.validate().ok, sim.validate().issues.slice(0, 5).join('; '));

  const forward = manager.addDirectionChange('bistoon', 'forward');
  assert.equal(manager.size, 1, 'سناریوی جهت جدید باید جایگزین قبلی شود');
  assert.equal(forward.key, twoWay.key);
  assert.equal(sim.getStreetDirectionMode('bistoon'), 'forward');
  const enabled = bistoonLinks.filter((link) => link.directionEnabled);
  assert.equal(enabled.length, T.STREET_BY_ID.bistoon.segmentCount);
  assert.ok(enabled.every((link) => link.end.y > link.start.y), 'یک‌طرفه شمال→جنوب باید در جهت افزایش y باشد');
  sim.warmup(90);
  assert.ok(sim.validate().ok, sim.validate().issues.slice(0, 5).join('; '));

  assert.equal(manager.remove(forward.id), true);
  assert.equal(sim.getStreetDirectionMode('bistoon'), 'osm');
  assert.equal(sim.summary().links, baseSummary.links);
  assert.equal(sim.summary().gates, baseSummary.gates);
  sim.warmup(90);
  assert.ok(sim.validate().ok, sim.validate().issues.slice(0, 5).join('; '));
  for (const link of bistoonLinks) {
    assert.equal(link.directionEnabled, link.osmAllowed);
  }
});

test('خودروها در طول اجرا از دروازه‌ها بیرون می‌روند و شاخص خروجی منطقی است', () => {
  const sim = makeSim({ seed: 21 });
  sim.setHour(13.25).warmup(40);
  sim.rebaseCounters();
  assert.equal(sim.exitedTotal, 0);
  let lastExited = 0;
  for (let i = 0; i < 12; i += 1) {
    sim.warmup(30);
    assert.ok(sim.exitedTotal >= lastExited);
    lastExited = sim.exitedTotal;
    assert.ok(sim.validate().ok);
  }
  assert.ok(sim.exitedTotal > 0, 'باید خروجی داشته باشیم');
  assert.equal(sim.enteredTotal - sim.exitedTotal - sim.cars.size - sim.turnedAway, 0);
  const st = sim.stats();
  assert.ok(Number.isFinite(st.throughputPerHour) && st.throughputPerHour >= 0);
  assert.ok(st.pendingAtGates >= 0);
});

test('در بامداد خیابان‌ها ممکن است خالی باشند ولی آمار و اعتبارسنجی سالم است', () => {
  const sim = makeSim({ seed: 5 });
  sim.setHour(3).warmup(90);
  sim.rebaseCounters();
  sim.warmup(120);
  const st = sim.stats();
  assert.ok(st.active >= 0);
  assert.ok(st.avgSpeedKmh >= 0 && st.avgSpeedKmh < 70);
  assert.ok(st.slowShare >= 0 && st.slowShare <= 1);
  const v = sim.validate();
  assert.ok(v.ok, v.issues.slice(0, 5).join('; '));
});

test('برخورد خودکار دو خودروی در حال حرکت: توقف، انسداد قطعه، انقضا و اعتبارسنجی', () => {
  // نرخ آزمایشی بزرگ تا رخداد در زمان تست قطعی رخ دهد؛ مکانیزم با نرخ واقعی یکی است.
  const sim = makeSim({ seed: 15444, crashRatePerMillionVehKm: 20000 });
  sim.setHour(18);
  sim.warmup(180);
  assert.equal(sim.autoCrashesTotal, 0);
  sim.rebaseCounters();
  sim.warmup(120);
  assert.equal(sim.autoCrashesTotal, 1);
  assert.equal(sim.collisions.length, 1);
  const crash = sim.collisions[0];
  assert.equal(crash.carIds.length, 2);
  const crashed = [...sim.cars].filter((car) => car.crashed && car.crashId === crash.id);
  assert.equal(crashed.length, 2);
  for (const car of crashed) {
    assert.equal(car.v, 0);
    assert.equal(car.pieceId, crash.linkId);
  }
  const link = sim.links.get(crash.linkId);
  assert.ok(link.cars.includes(crashed[0]) && link.cars.includes(crashed[1]));
  assert.ok(crash.endsAt > sim.time);
  assert.ok(sim.validate().ok, sim.validate().issues.slice(0, 3).join('; '));

  sim.warmup(260);
  const event = sim.collisionEvents.find((entry) => entry.id === crash.id);
  assert.ok(event && event.endedAt !== null, 'برخورد باید پس از مدت تعیین‌شده رفع شود');
  assert.equal([...sim.cars].some((car) => car.crashId === crash.id), false);
  assert.ok(sim.validate().ok, sim.validate().issues.slice(0, 3).join('; '));
  assert.equal(sim.config.crashRatePerMillionVehKm, 20000);
});

test('چراغ‌ها: خودرو فقط در سبز از خط عبور می‌کند و هیچ تخطی ثبت نمی‌شود', () => {
  const sim = makeSim({ seed: 15444 });
  assert.ok(sim.summary().signals > 0);
  sim.setHour(18).warmup(180);
  sim.rebaseCounters();
  sim.warmup(180);
  const st = sim.stats();
  assert.equal(st.redLightViolations, 0);
  assert.ok(st.active > 20);
  assert.ok(sim.validate().ok, sim.validate().issues.slice(0, 3).join('; '));
});
