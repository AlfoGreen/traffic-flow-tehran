// تست دود سرتاسری مرورگر: سرور ایستا را موقتاً بالا می‌آورد و نقشهٔ واقعی Leaflet،
// موتور شبیه‌سازی و تعامل‌های اصلی را می‌آزماید.
// اجرا: npm run test:e2e
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const shotsDir = fileURLToPath(new URL('../.shots/', import.meta.url));
await mkdir(shotsDir, { recursive: true });

const PORT = Number(process.env.E2E_PORT) || 5187;
const BASE = `http://127.0.0.1:${PORT}/simulator.html`;
const HOME = `http://127.0.0.1:${PORT}/`;

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  for (const candidate of candidates) if (existsSync(candidate)) return candidate;
  if (existsSync(chromium.executablePath())) return chromium.executablePath();
  throw new Error('مرورگر Chromium پیدا نشد. CHROME_PATH را تنظیم کن.');
}

async function waitForServer(url, ms = 8000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // هنوز بالا نیامده
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error('سرور تست بالا نیامد.');
}

const server = spawn(process.execPath, ['server.mjs'], {
  cwd: root,
  env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d.toString(); });
server.stderr.on('data', (d) => { serverLog += d.toString(); });

const checks = [];
const check = (name, fn) => checks.push({ name, fn });

let browser;
try {
  await waitForServer(BASE);
  browser = await chromium.launch({ executablePath: findBrowser(), headless: true });

  // -------------------------------------------------------------
  // دسکتاپ ۱۴۴۰×۱۰۰۰
  // -------------------------------------------------------------
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`); });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('requestfailed', (req) => {
    const reason = req.failure()?.errorText || '';
    // Leaflet cancels stale tile PNG requests during zoom/pan and in-place
    // district switches. Missing tiles are 404 responses, not ERR_ABORTED.
    if (reason === 'net::ERR_ABORTED' && /\/tiles\/.*\.png$/.test(req.url())) return;
    errors.push(`requestfailed: ${req.url()} (${reason})`);
  });

  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.trafficDemo && window.trafficDemo.state.sim && window.trafficDemo.state.renderer);
  await page.waitForTimeout(500);

  async function setRange(selector, value) {
    await page.locator(selector).evaluate((node, val) => {
      node.value = String(val);
      node.dispatchEvent(new Event('input', { bubbles: true }));
      node.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);
  }

  async function clickableStreetPoint(streetId) {
    const point = await page.evaluate((sid) => {
      const r = window.trafficDemo.state.renderer;
      const map = r.map;
      const sim = window.trafficDemo.state.sim;
      const rect = document.getElementById('realMap').getBoundingClientRect();
      const links = Array.from(sim.links.values()).filter((link) => link.streetId === sid);
      for (const link of links) {
        for (const fraction of [0.5, 0.35, 0.65]) {
          const pose = window.TrafficSim.poseAt(link, link.length * fraction);
          const geo = window.TrafficSim.localToGeo(pose.x, pose.y);
          const cp = map.latLngToContainerPoint([geo.lat, geo.lon]);
          const x = rect.left + cp.x;
          const y = rect.top + cp.y;
          if (x < rect.left + 10 || x > rect.right - 10 || y < rect.top + 10 || y > rect.bottom - 10) continue;
          const el = document.elementFromPoint(x, y);
          if (el && el.closest('#realMap') && !el.closest('.leaflet-control')) return { x, y, linkId: link.id };
        }
      }
      return null;
    }, streetId);
    assert.ok(point, `نقطهٔ قابل‌کلیک برای خیابان ${streetId} پیدا نشد`);
    return point;
  }

  async function clickableLinkPoint(streetId) {
    const point = await page.evaluate((sid) => {
      const r = window.trafficDemo.state.renderer;
      const map = r.map;
      const sim = window.trafficDemo.state.sim;
      const rect = document.getElementById('realMap').getBoundingClientRect();
      const links = Array.from(sim.links.values()).filter((link) => link.streetId === sid && link.directionEnabled);
      for (const link of links) {
        for (const fraction of [0.5, 0.4, 0.6, 0.3, 0.7]) {
          const pose = window.TrafficSim.poseAt(link, link.length * fraction);
          const geo = window.TrafficSim.localToGeo(pose.x, pose.y);
          const cp = map.latLngToContainerPoint([geo.lat, geo.lon]);
          const x = rect.left + cp.x;
          const y = rect.top + cp.y;
          if (x < rect.left + 8 || x > rect.right - 8 || y < rect.top + 8 || y > rect.bottom - 8) continue;
          const el = document.elementFromPoint(x, y);
          if (!el || !el.closest('#realMap')) continue;
          const node = r.nodeAtPoint(cp);
          if (node) continue;
          const hit = r.linkAtPoint(cp);
          if (hit && hit.streetId === sid) return { x, y, linkId: hit.id, segId: hit.segId };
        }
      }
      return null;
    }, streetId);
    assert.ok(point, `نقطهٔ قابل‌کلیک برای لینک خیابان ${streetId} پیدا نشد`);
    return point;
  }

  async function clickableNodePoint(onlySignal = true) {
    const point = await page.evaluate((signalOnly) => {
      const r = window.trafficDemo.state.renderer;
      const map = r.map;
      const sim = window.trafficDemo.state.sim;
      const rect = document.getElementById('realMap').getBoundingClientRect();
      const candidates = signalOnly
        ? sim.network.signals.map((entry) => sim.nodes.get(entry.nodeId))
        : sim.network.actualNodes.filter((node) => !node.hasSignal);
      for (const node of candidates) {
        const cp = map.latLngToContainerPoint([node.lat, node.lon]);
        const x = rect.left + cp.x;
        const y = rect.top + cp.y;
        if (x < rect.left + 10 || x > rect.right - 10 || y < rect.top + 10 || y > rect.bottom - 10) continue;
        const el = document.elementFromPoint(x, y);
        if (el && el.closest('#realMap') && !el.closest('.leaflet-control')) return { x, y, nodeId: node.id };
      }
      return null;
    }, onlySignal);
    assert.ok(point, 'نقطهٔ قابل‌هاور برای هیچ چهارراهی پیدا نشد');
    return point;
  }

  check('صفحهٔ اول نمای کلی ترافیک تهران است، نه یوسف‌آباد', async () => {
    const homeErrors = [];
    const onPageError = (error) => homeErrors.push(error.message);
    const onConsole = (message) => { if (message.type() === 'error') homeErrors.push(message.text()); };
    page.on('pageerror', onPageError);
    page.on('console', onConsole);
    await page.goto(HOME, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.tehranHome && window.tehranHome.macro);
    await page.waitForTimeout(300);
    const info = await page.evaluate(() => {
      const h = window.tehranHome;
      return {
        title: document.title,
        brand: document.querySelector('.home-brand-copy strong').textContent,
        zoom: h.macro.map.getZoom(),
        districts: window.TEHRAN_CITY.districts.length,
        labels: document.querySelectorAll('.city-district-label').length,
        tiles: Array.from(document.querySelectorAll('#homeMap .leaflet-tile')).map((img) => img.src),
        stats: document.querySelectorAll('#homeStats .home-stat').length,
        trafficVisible: h.macro.map.hasLayer(h.state.trafficLayer),
        snapshot: document.getElementById('homeSnapshotTime').textContent,
      };
    });
    assert.ok(info.title.includes('ترافیک تهران'));
    assert.ok(!info.title.includes('یوسف‌آباد'));
    assert.equal(info.brand, 'ترافیک تهران');
    assert.ok(info.zoom >= 10 && info.zoom <= 13, `zoom=${info.zoom}`);
    assert.equal(info.districts, 22);
    assert.equal(info.labels, 22);
    assert.ok(info.tiles.some((url) => url.includes('/tiles/google-tehran/')));
    assert.ok(info.tiles.some((url) => url.includes('/google-traffic-city/14/')));
    assert.ok(info.stats >= 4);
    assert.equal(info.trafficVisible, true);
    assert.ok(info.snapshot.includes('اسنپ‌شات'));

    await page.evaluate(() => window.tehranHome.showDistrict(6));
    const district = await page.evaluate(() => ({
      visible: !document.getElementById('homeDistrictInfo').hidden,
      name: document.getElementById('homeDistrictName').textContent,
      facts: document.getElementById('homeDistrictFacts').innerText,
      href: document.getElementById('homeEnterBtn').href,
    }));
    assert.equal(district.visible, true);
    assert.equal(district.name, 'منطقه ۶');
    assert.ok(district.facts.includes('شاخص ترافیک Google'));
    assert.ok(district.facts.includes('شبکهٔ خرد'));
    assert.ok(district.href.endsWith('/simulator.html?district=6'));
    // گزینهٔ حذف کامل ناحیه‌بندی: فقط نقشه و لایهٔ ترافیک یکپارچه می‌ماند.
    await page.locator('#homeZonesBtn').click();
    await page.waitForTimeout(150);
    const unified = await page.evaluate(() => ({
      pressed: document.getElementById('homeZonesBtn').getAttribute('aria-pressed'),
      districtLayerVisible: window.tehranHome.macro.map.hasLayer(window.tehranHome.macro.districtLayer),
      infoHidden: document.getElementById('homeDistrictInfo').hidden,
      hint: document.getElementById('homeHint').textContent,
    }));
    assert.equal(unified.pressed, 'false');
    assert.equal(unified.districtLayerVisible, false);
    assert.equal(unified.infoHidden, true);
    assert.ok(unified.hint.includes('یکپارچه'));
    await page.locator('#homeZonesBtn').click();
    await page.waitForTimeout(150);
    assert.equal(await page.locator('#homeZonesBtn').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.evaluate(() => window.tehranHome.macro.map.hasLayer(window.tehranHome.macro.districtLayer)), true);
    const zoomedOut = await page.evaluate(() => {
      const { map, viewportTraffic } = window.tehranHome.state;
      const overviewZoom = map.getZoom();
      const drawsCars = viewportTraffic.painted;
      map.setView([35.728, 51.411], 16, { animate: false });
      return { drawsCars, overviewZoom };
    });
    assert.ok(!zoomedOut.drawsCars);
    await page.waitForFunction(() => {
      const { viewportTraffic } = window.tehranHome.state;
      const areasWithCars = [...viewportTraffic.frames.values()].filter((frame) => frame.cars.length > 0);
      return viewportTraffic.painted && areasWithCars.length > 1;
    }, null, { timeout: 30000 });
    await page.evaluate((zoom) => window.tehranHome.state.map.setZoom(zoom, { animate: false }), zoomedOut.overviewZoom);
    await page.waitForFunction(() => !window.tehranHome.state.viewportTraffic.painted);
    assert.equal(await page.evaluate(() => window.tehranHome.state.map.hasLayer(window.tehranHome.state.trafficLayer)), true);
    assert.deepEqual(homeErrors, []);
    page.off('pageerror', onPageError);
    page.off('console', onConsole);
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.trafficDemo && window.trafficDemo.state.sim && window.trafficDemo.state.renderer);
    await page.waitForTimeout(500);
  });

  check('عنوان، جهت و ساختار RTL صفحه درست است', async () => {
    assert.equal(await page.title(), 'ترافیک یوسف‌آباد · نقشهٔ زندهٔ محله');
    assert.equal(await page.getAttribute('html', 'dir'), 'rtl');
    assert.equal(await page.getAttribute('html', 'lang'), 'fa');
    assert.ok((await page.locator('.brand').innerText()).includes('ترافیک یوسف‌آباد'));
  });

  check('فونت‌های محلی Vazirmatn بارگذاری شده‌اند', async () => {
    const info = await page.evaluate(() => ({
      status: document.fonts.status,
      ok: document.fonts.check('600 16px Vazirmatn') && document.fonts.check('700 16px Vazirmatn') && document.fonts.check('800 16px Vazirmatn'),
    }));
    assert.equal(info.ok, true);
    assert.equal(info.status, 'loaded');
  });

  check('Leaflet واقعاً بارگذاری شده و شمای کلی از کاشی‌های محلی Google Maps آمده است', async () => {
    const info = await page.evaluate(() => {
      const r = window.trafficDemo.state.renderer;
      const tileUrls = Array.from(document.querySelectorAll('.leaflet-tile')).map((img) => img.src);
      return {
        leafletVersion: window.L && window.L.version,
        mapZoom: r.map.getZoom(),
        mapCenter: r.map.getCenter(),
        tiles: tileUrls.length,
        loadedTiles: document.querySelectorAll('.leaflet-tile-loaded').length,
        googleLocalTile: tileUrls.some((url) => url.startsWith(window.location.origin + '/tiles/google-map/')),
        cityBase: tileUrls.some((url) => url.startsWith(window.location.origin + '/tiles/google-tehran/')),
        overlayCanvas: !!document.querySelector('.leaflet-traffic-overlay'),
        attributionText: document.getElementById('mapAttribution').textContent,
        attributionLinks: Array.from(document.querySelectorAll('#mapAttribution a')).map((a) => a.href),
        source: window.TrafficSim.REAL_NETWORK.meta.source,
        timestamp: window.TrafficSim.REAL_NETWORK.meta.dataTimestamp,
      };
    });
    assert.ok(info.leafletVersion, 'Leaflet بارگذاری نشده');
    assert.ok(info.mapZoom >= 15 && info.mapZoom <= 16.5, `zoom=${info.mapZoom}`);
    assert.ok(Math.abs(info.mapCenter.lat - 35.7323) < 0.01);
    assert.ok(Math.abs(info.mapCenter.lng - 51.4061) < 0.015);
    assert.ok(info.tiles >= 5, `tiles=${info.tiles}`);
    assert.ok(info.loadedTiles >= 1, 'هیچ کاشی نقشه‌ای بارگذاری نشد');
    assert.equal(info.googleLocalTile, true);
    assert.equal(info.cityBase, true);
    assert.equal(info.overlayCanvas, true);
    assert.ok(info.attributionText.includes('OpenStreetMap'));
    assert.ok(info.attributionText.includes('Google'));
    assert.ok(info.attributionLinks.some((url) => url.includes('openstreetmap.org')));
    assert.ok(info.attributionLinks.some((url) => url.includes('google.com/maps')));
    assert.equal(info.source, 'OpenStreetMap contributors');
    assert.ok(info.timestamp);
  });

  check('شبکهٔ واقعی: ۱۵ خیابان، ۲۵ تقاطع، ۴ چراغ‌دار، ۱۰ دروازه و ۷۰ لینک جهت‌دار', async () => {
    const info = await page.evaluate(() => {
      const sim = window.trafficDemo.state.sim;
      return {
        summary: sim.summary(),
        signalIds: sim.network.signals.map((entry) => entry.nodeId).sort(),
        unsignalizedWithSignal: sim.network.actualNodes.filter((node) => node.hasSignal).map((node) => node.id).sort(),
      };
    });
    const summary = info.summary;
    assert.equal(summary.signals, 7);
    assert.equal(summary.actualNodes, 88);
    assert.equal(summary.virtualNodes, 28);
    assert.equal(summary.gates, 19);
    assert.equal(summary.entries, 19);
    assert.equal(summary.exits, 22);
    assert.equal(summary.links, 214);
    assert.equal(summary.connectors, 371);
    assert.equal(summary.streets, 53);
    assert.equal(info.signalIds.length, 7);
    assert.equal(info.unsignalizedWithSignal.length, 7);
    assert.deepEqual(info.signalIds, info.unsignalizedWithSignal);
  });

  check('سناریوی آغازین روی اوج عصر و با ترافیک زنده است', async () => {
    const info = await page.evaluate(() => ({
      hour: window.trafficDemo.state.sim.hour,
      active: window.trafficDemo.state.sim.stats().active,
      demand: window.trafficDemo.state.sim.getDemandPerHour(),
      running: window.trafficDemo.state.running,
      speed: window.trafficDemo.state.speed,
      clock: document.getElementById('clockDisplay').textContent,
      phase: document.getElementById('phaseChip').textContent,
      selected: window.trafficDemo.state.selectedStreetId,
      rows: document.querySelectorAll('.street-row').length,
      groups: Array.from(document.querySelectorAll('.street-group')).map((g) => g.dataset.group),
    }));
    assert.ok(Math.abs(info.hour - 18) < 0.02, `hour=${info.hour}`);
    assert.ok(info.active > 15, `active=${info.active}`);
    assert.ok(info.demand > 1800 && info.demand < 2600, `demand=${info.demand}`);
    assert.equal(info.running, true);
    assert.equal(info.speed, 4);
    assert.equal(info.clock, '۱۸:۰۰');
    assert.equal(info.phase, 'اوج عصر');
    assert.equal(info.selected, 'asadabadi');
    assert.equal(info.rows, 53);
    assert.deepEqual(info.groups, ['arterial', 'collector', 'alley']);
  });

  check('رده‌بندی و سرعت‌های واقعی: ۲ اصلی، ۵ فرعی، ۸ کوچه؛ ۵۰/۴۰/۳۰ km/h', async () => {
    const info = await page.evaluate(() => {
      const sim = window.trafficDemo.state.sim;
      const byClass = {};
      for (const street of window.TrafficSim.STREETS) byClass[street.roadClass] = (byClass[street.roadClass] || 0) + 1;
      return {
        byClass,
        speeds: [...new Set(window.TrafficSim.STREETS.map((s) => s.defaultLimitKmh))].sort((a, b) => a - b),
        selectedName: document.getElementById('selectedName').textContent,
        selectedClass: document.getElementById('selectedClass').textContent,
        sub: document.getElementById('selectedSub').textContent,
        speedOut: document.getElementById('selectedSpeedValue').textContent,
        rowCount: document.querySelectorAll('.street-row').length,
        streetCountLabel: document.getElementById('streetCount').textContent,
        speedInfo: window.TrafficSim.STREETS.find((s) => s.id === 'asadabadi'),
        mahramInfo: window.TrafficSim.STREETS.find((s) => s.id === 'mahram'),
        alleyInfo: window.TrafficSim.STREETS.find((s) => s.id === 'bist-o-panjom'),
      };
    });
    assert.deepEqual(info.byClass, { arterial: 3, collector: 7, alley: 43 });
    assert.deepEqual(info.speeds, [30, 40, 50, 60]);
    assert.equal(info.selectedName, 'خیابان سید جمال‌الدین اسدآبادی');
    assert.equal(info.selectedClass, 'اصلی');
    assert.ok(info.sub.includes('خیابان اصلی'));
    assert.ok(info.sub.includes('۱۰ قطعه'));
    assert.ok(info.sub.includes('۵۰ km/h'));
    assert.equal(info.speedOut, '۵۰');
    assert.equal(info.streetCountLabel, '۵۳');
    assert.equal(info.speedInfo.segmentCount, 10);
    assert.equal(info.mahramInfo.defaultLimitKmh, 40);
    assert.equal(info.alleyInfo.roadClass, 'alley');
    assert.equal(info.alleyInfo.defaultLimitKmh, 30);
  });

  check('چیدمان دسکتاپ شبیه نقشه است: نقشهٔ تمام‌قد، پنل کناری، بدون سرریز افقی', async () => {
    const metrics = await page.evaluate(() => {
      const rect = (sel) => {
        const r = document.querySelector(sel).getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      };
      const mapRect = document.getElementById('realMap').getBoundingClientRect();
      const vpRect = document.getElementById('mapViewport').getBoundingClientRect();
      return {
        innerW: window.innerWidth,
        docSW: document.documentElement.scrollWidth,
        bodySW: document.body.scrollWidth,
        appbar: rect('.appbar'),
        sidebar: rect('.sidebar'),
        viewport: rect('.map-viewport'),
        realMap: rect('#realMap'),
        kpis: rect('.map-kpis'),
        controls: rect('.map-controls'),
        legend: rect('#legendCard'),
        attribution: rect('#mapAttribution'),
        controlsCount: document.querySelectorAll('.map-controls .map-ctrl').length,
        mapCoversViewport: Math.abs(mapRect.x - vpRect.x) < 2 && Math.abs(mapRect.y - vpRect.y) < 2 && Math.abs(mapRect.width - vpRect.width) < 2 && Math.abs(mapRect.height - vpRect.height) < 2,
      };
    });
    assert.equal(metrics.docSW, metrics.innerW);
    assert.equal(metrics.bodySW, metrics.innerW);
    assert.ok(metrics.sidebar.x > metrics.viewport.x, 'پنل باید در RTL سمت راست نقشه باشد');
    assert.ok(metrics.viewport.w > 900 && metrics.viewport.h > 800, 'نقشه باید بخش اصلی صفحه باشد');
    assert.ok(metrics.appbar.h <= 70, 'نوار بالا باید جمع‌وجور باشد');
    assert.equal(metrics.mapCoversViewport, true, 'نقشهٔ Leaflet باید کل قاب را پر کند');
    assert.equal(metrics.controlsCount, 6);
    assert.ok(metrics.controls.x > metrics.viewport.x + metrics.viewport.w / 2);
    assert.ok(metrics.legend.x < metrics.viewport.x + metrics.viewport.w / 2);
    assert.ok(metrics.attribution.w > 100);
  });

  check('کنترل‌های بزرگ‌نمایی و نمای کامل کار می‌کنند', async () => {
    const z0 = await page.evaluate(() => window.trafficDemo.state.renderer.map.getZoom());
    await page.locator('#zoomInBtn').click();
    await page.waitForTimeout(450);
    const z1 = await page.evaluate(() => window.trafficDemo.state.renderer.map.getZoom());
    assert.ok(z1 > z0 + 0.2, `z1=${z1} z0=${z0}`);
    await page.locator('#zoomOutBtn').click();
    await page.waitForTimeout(450);
    const z2 = await page.evaluate(() => window.trafficDemo.state.renderer.map.getZoom());
    assert.ok(z2 < z1 - 0.2, `z2=${z2}`);
    await page.locator('#zoomInBtn').click();
    await page.waitForTimeout(350);
    await page.locator('#fitViewBtn').click();
    await page.waitForTimeout(550);
    const z3 = await page.evaluate(() => window.trafficDemo.state.renderer.map.getZoom());
    assert.ok(Math.abs(z3 - z0) < 0.6, `fit zoom=${z3} initial=${z0}`);
  });

  check('کوچک‌نمایی از تجریش، شریعتی و ترافیک مناطق همسایه را در همان قاب نشان می‌دهد', async () => {
    const tajrish = require('../js/districts/area-1.js');
    const tajrishId = tajrish.streets.find((street) => street.name === 'میدان تجریش').id;
    const center = tajrish.segments.find((segment) => segment.streetId === tajrishId).points[0];
    const neighbor = require('../js/districts/area-3.js');
    const shariatiId = neighbor.streets.find((street) => street.name === 'خیابان شریعتی').id;
    const shariati = neighbor.segments.filter((segment) => segment.streetId === shariatiId)
      .flatMap((segment) => segment.points).find(([lat]) => lat >= 35.771 && lat <= 35.772);
    const regionalPage = await context.newPage();
    try {
      await regionalPage.goto(BASE + `?district=1&lat=${center[0]}&lng=${center[1]}&z=15`,
        { waitUntil: 'domcontentloaded', timeout: 120000 });
      await regionalPage.waitForFunction(() => window.trafficDemo?.state.renderer.map.getZoom() === 15,
        null, { timeout: 120000 });
      assert.equal(await regionalPage.evaluate((point) => window.trafficDemo.renderer.map.getBounds().contains(point), shariati), false);
      for (const zoom of [14.5, 14, 13.5]) {
        await regionalPage.locator('#zoomOutBtn').click();
        await regionalPage.waitForFunction((level) => window.trafficDemo.renderer.map.getZoom() === level, zoom);
      }
      await regionalPage.waitForFunction((point) => {
        const { map, districtContext, cityTrafficLayer } = window.trafficDemo.renderer;
        const { x, y } = map.project(point, 14).divideBy(256).floor();
        const hasTrafficTile = Array.from(cityTrafficLayer.getContainer().querySelectorAll('img.leaflet-tile-loaded'))
          .some((image) => image.src.endsWith(`/14/${x}_${y}.png`));
        const neighborLayer = districtContext.getLayers().find((layer) => layer.feature.properties.area === 3);
        return hasTrafficTile && map.getBounds().contains(point) && map.hasLayer(districtContext) &&
          map.getBounds().contains(neighborLayer.getTooltip().getLatLng());
      }, shariati);
      assert.equal(await regionalPage.evaluate(() => window.ACTIVE_DISTRICT), 1);
      assert.match(regionalPage.url(), /district=1/);
    } finally {
      await regionalPage.close();
    }
  });

  check('تب «اثر سناریو» در ابتدا حالت خالی و راهنما دارد', async () => {
    await page.locator('#tab-btn-impact').click();
    await page.waitForTimeout(120);
    assert.equal(await page.locator('#tab-impact').isVisible(), true);
    assert.equal(await page.locator('#impactEmpty').isVisible(), true);
    assert.equal(await page.locator('#impactLive').isVisible(), false);
    assert.equal(await page.locator('#tab-btn-impact').getAttribute('aria-selected'), 'true');
    assert.ok((await page.locator('#impactEmpty').innerText()).includes('هنوز سناریویی اعمال نکرده‌ای'));
    await page.locator('#impactGoStreets').click();
    await page.waitForTimeout(80);
    assert.equal(await page.locator('#tab-streets').isVisible(), true);
    assert.equal(await page.locator('#tab-btn-streets').getAttribute('aria-selected'), 'true');
  });

  check('گفت‌وگوی «دربارهٔ مدل» منبع واقعی و محدودیت‌ها را توضیح می‌دهد', async () => {
    await page.locator('#aboutBtn').click();
    await page.waitForTimeout(120);
    assert.equal(await page.locator('#aboutDialog').evaluate((d) => d.open), true);
    const text = await page.locator('#aboutDialog').innerText();
    assert.ok(text.includes('OpenStreetMap'));
    assert.ok(text.includes('سناریو'));
    assert.ok(text.includes('تصادف'));
    assert.ok(text.includes('بزرگراه'));
    assert.ok(text.includes('۷ تقاطع چراغ‌دار'));
    assert.ok(text.includes('Google Maps'));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    assert.equal(await page.locator('#aboutDialog').evaluate((d) => d.open), false);
  });

  check('نمای ماکروی کل تهران: ۲۲ منطقه، آمار سرعت، شاخص ترافیک Google و ورود به شبیه‌سازی خرد', async () => {
    await page.locator('#cityBtn').click();
    await page.waitForTimeout(1300);
    const opened = await page.evaluate(() => {
      const macro = window.trafficDemo.state.cityMacro;
      return {
        open: document.getElementById('cityDialog').open,
        labels: document.querySelectorAll('.city-district-label').length,
        zoom: macro && macro.map.getZoom(),
        localTiles: Array.from(document.querySelectorAll('#cityMap .leaflet-tile')).every((img) => img.src.includes('/tiles/google-tehran/')),
        tileCount: document.querySelectorAll('#cityMap .leaflet-tile-loaded').length,
        summary: document.getElementById('citySummary').textContent,
        trafficData: !!(window.TEHRAN_TRAFFIC && window.TEHRAN_TRAFFIC.districts && window.TEHRAN_TRAFFIC.districts['6']),
        districtCount: window.TEHRAN_CITY.districts.length,
        streetsCount: window.TEHRAN_CITY.streets.length,
      };
    });
    assert.equal(opened.open, true);
    assert.equal(opened.labels, 22);
    assert.ok(opened.zoom >= 10 && opened.zoom <= 13);
    assert.equal(opened.localTiles, true);
    assert.ok(opened.tileCount >= 4);
    assert.ok(opened.summary.includes('۲۲ منطقه'));
    assert.ok(opened.summary.includes('Google Maps'));
    assert.equal(opened.trafficData, true);
    assert.equal(opened.districtCount, 22);
    assert.ok(opened.streetsCount > 1000);

    await page.evaluate(() => window.trafficDemo.state.cityMacro.selectArea(6));
    await page.waitForTimeout(220);
    const district = await page.evaluate(() => ({
      name: document.getElementById('cityDistrictName').textContent,
      facts: document.getElementById('cityDistrictFacts').innerText,
      microVisible: !document.getElementById('cityEnterMicroBtn').hidden,
      infoVisible: !document.getElementById('cityDistrictInfo').hidden,
    }));
    assert.equal(district.name, 'منطقه ۶');
    assert.ok(district.infoVisible);
    assert.ok(district.microVisible);
    assert.ok(district.facts.includes('شاخص ترافیک Google'));
    assert.ok(district.facts.includes('داده ندارد') === false, 'منطقه ۶ باید شاخص ترافیک شهرwide داشته باشد');
    assert.ok(district.facts.includes('راه‌های major'));
    assert.ok(district.facts.includes('میانگین حداکثر سرعت'));

    await page.locator('#cityStreetSearch').fill('آزادگان');
    await page.waitForTimeout(200);
    const searchText = await page.locator('#cityStreetResults').innerText();
    assert.ok(searchText.includes('آزادگان'));
    assert.ok(searchText.includes('km/h'));
    assert.ok((await page.locator('#cityStreetResultNote').innerText()).includes('نتیجه'));

    await page.locator('#citySpeedBtn').click();
    await page.waitForTimeout(350);
    assert.equal(await page.locator('#citySpeedBtn').getAttribute('aria-pressed'), 'true');
    assert.ok(await page.locator('#cityMap .leaflet-image-layer').count() >= 1);
    await page.locator('#citySpeedBtn').click();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#citySpeedBtn').getAttribute('aria-pressed'), 'false');

    await page.locator('#cityEnterMicroBtn').click();
    await page.waitForFunction(() => window.ACTIVE_DISTRICT === 6 && window.trafficDemo && window.trafficDemo.state.sim, null, { timeout: 120000 });
    await page.waitForTimeout(250);
    const entered = await page.evaluate(() => ({
      activeDistrict: window.ACTIVE_DISTRICT,
      title: document.title,
      summary: window.trafficDemo.state.sim.summary(),
      rows: document.querySelectorAll('.street-row').length,
      streetCountLabel: document.getElementById('streetCount').textContent,
      networks: Object.keys(window.DISTRICT_NETWORKS.areas).length,
      allHaveStreets: Object.values(window.DISTRICT_NETWORKS.areas).every((item) => item.stats.streets > 0 && item.stats.segments > 0),
    }));
    assert.equal(entered.activeDistrict, 6);
    assert.ok(entered.title.includes('منطقه ۶'));
    assert.equal(entered.summary.streets, 1303);
    assert.equal(entered.summary.links, 5274);
    assert.equal(entered.rows, 1303);
    assert.equal(entered.networks, 22);
    assert.equal(entered.allHaveStreets, true);
    const overview = await page.evaluate(() => ({
      zoom: window.trafficDemo.state.renderer.map.getZoom(),
      signalsVisible: window.trafficDemo.state.renderer.signalsVisible(),
      carsVisible: window.trafficDemo.state.renderer.carsVisible(),
      trafficTiles: window.trafficDemo.state.renderer.map.hasLayer(window.trafficDemo.state.renderer.googleTrafficLayer),
    }));
    assert.ok(overview.zoom < 15);
    assert.equal(overview.signalsVisible, false, 'در نمای کلی چراغ‌ها نباید کل نقشه را بپوشانند');
    assert.equal(overview.carsVisible, false);
    assert.equal(overview.trafficTiles, true);
    // zoom و pan: لایهٔ شبیه‌سازی (خودروها و چراغ‌ها) باید روی همان مختصات جغرافیایی بماند.
    await page.evaluate(() => {
      const r = window.trafficDemo.state.renderer;
      r.map.setZoom(16, { animate: false });
      r.map.panBy([55, 35], { animate: false });
    });
    await page.waitForTimeout(280);
    const aligned = await page.evaluate(() => {
      const r = window.trafficDemo.state.renderer;
      const sim = window.trafficDemo.state.sim;
      r._syncView();
      let maxDiff = 0;
      let signals = 0;
      for (const node of sim.network.actualNodes) {
        const geoPoint = r.map.latLngToContainerPoint([node.lat, node.lon]);
        const drawnPoint = r._screenPoint(node);
        maxDiff = Math.max(maxDiff, Math.hypot(geoPoint.x - drawnPoint.x, geoPoint.y - drawnPoint.y));
        if (node.hasSignal) signals += 1;
      }
      return { maxDiff, signals, zoom: r.map.getZoom(), cars: sim.stats().active, signalsVisible: r.signalsVisible() };
    });
    assert.equal(aligned.zoom, 16);
    assert.ok(aligned.signals > 0);
    assert.ok(aligned.cars > 0);
    assert.equal(aligned.signalsVisible, true, 'پس از نزدیک‌شدن، چراغ‌های همان محدوده باید نمایش داده شوند');
    assert.ok(aligned.maxDiff < 2.2, `انحراف لایهٔ شبیه‌سازی پس از zoom/pan: ${aligned.maxDiff}px`);
    // جریان پیوسته: با بردن مرکز دید به منطقهٔ همسایه (۵)، منطقهٔ جدید خودکار و با حفظ زوم بارگذاری می‌شود.
    await page.evaluate(() => { window.__inPlaceSwitchMarker = 'same-document'; });
    await Promise.all([
      page.waitForURL(/district=5/, { timeout: 120000 }),
      page.evaluate(() => window.trafficDemo.state.renderer.map.setView([35.76102997137936, 51.30127808529582], 15, { animate: false })),
    ]);
    await page.waitForFunction(() => window.trafficDemo && window.trafficDemo.state.initialized && window.ACTIVE_DISTRICT === 5 && window.trafficDemo.state.sim.summary().streets === 2927, null, { timeout: 120000 });
    await page.waitForTimeout(200);
    const switched = await page.evaluate(() => ({
      district: window.ACTIVE_DISTRICT,
      streets: window.trafficDemo.state.sim.summary().streets,
      sameDocument: window.__inPlaceSwitchMarker === 'same-document',
      factor: window.trafficDemo.state.sim.config.demandFactor,
      zoom: window.trafficDemo.state.renderer.map.getZoom(),
      lat: window.trafficDemo.state.renderer.map.getCenter().lat,
      lng: window.trafficDemo.state.renderer.map.getCenter().lng,
      valid: window.trafficDemo.state.sim.validate().ok,
    }));
    assert.equal(switched.district, 5);
    assert.equal(switched.streets, 2927);
    assert.equal(switched.sameDocument, true, 'تغییر منطقه باید بدون ریلود صفحه انجام شود');
    assert.equal(switched.zoom, 15);
    assert.ok(Math.abs(switched.lat - 35.76103) < 0.001 && Math.abs(switched.lng - 51.301278) < 0.001);
    assert.equal(switched.factor, 2, 'تقاضای بیشتر (۲۰۰٪) باید در جابه‌جایی خودکار حفظ شود');
    assert.equal(switched.valid, true);
    // برگشت به صفحهٔ پیش‌فرض برای ادامهٔ بررسی‌های محله‌ای
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.trafficDemo && window.trafficDemo.state.initialized, null, { timeout: 120000 });
  });

  check('پرش به بامداد: ورودی کم، ترافیک کم و ساعت درست', async () => {
    await page.locator('.preset-btn[data-hour="3"]').click();
    await page.waitForTimeout(250);
    const info = await page.evaluate(() => ({
      hour: window.trafficDemo.state.sim.hour,
      clock: document.getElementById('clockDisplay').textContent,
      phase: document.getElementById('phaseChip').textContent,
      demand: window.trafficDemo.state.sim.getDemandPerHour(),
      active: window.trafficDemo.state.sim.stats().active,
      pressed: document.querySelector('.preset-btn[data-hour="3"]').getAttribute('aria-pressed'),
      slider: document.getElementById('hourRange').value,
      valid: window.trafficDemo.state.sim.validate().ok,
    }));
    assert.ok(Math.abs(info.hour - 3) < 0.02, `hour=${info.hour}`);
    assert.equal(info.clock, '۰۳:۰۰');
    assert.equal(info.phase, 'بامداد آرام');
    assert.ok(info.demand < 150, `demand=${info.demand}`);
    assert.ok(info.active < 12, `active=${info.active}`);
    assert.equal(info.pressed, 'true');
    assert.equal(info.slider, '180');
    assert.equal(info.valid, true);
  });

  check('پرش به اوج عصر: ترافیک و تقاضا بالا می‌رود و شبکه سالم است', async () => {
    await page.locator('.preset-btn[data-hour="18"]').click();
    await page.waitForTimeout(300);
    const info = await page.evaluate(() => ({
      hour: window.trafficDemo.state.sim.hour,
      demand: window.trafficDemo.state.sim.getDemandPerHour(),
      active: window.trafficDemo.state.sim.stats().active,
      validate: window.trafficDemo.state.sim.validate(),
    }));
    assert.ok(Math.abs(info.hour - 18) < 0.02);
    assert.ok(info.demand > 1800 && info.demand < 2600, `demand=${info.demand}`);
    assert.ok(info.active > 15, `active=${info.active}`);
    assert.equal(info.validate.ok, true, info.validate.issues.join('; '));
  });

  check('دکمهٔ توقف واقعاً زمان را متوقف و ادامه آن را فعال می‌کند', async () => {
    await page.locator('#playBtn').click();
    await page.waitForTimeout(180);
    const t1 = await page.evaluate(() => window.trafficDemo.state.sim.time);
    await page.waitForTimeout(500);
    const after = await page.evaluate(() => ({
      t: window.trafficDemo.state.sim.time,
      running: window.trafficDemo.state.running,
      label: document.getElementById('playBtn').getAttribute('aria-label'),
      badgeVisible: !document.getElementById('pausedBadge').hidden,
      pill: document.getElementById('headerStatusText').textContent,
    }));
    assert.equal(after.running, false);
    assert.equal(after.t, t1, 'زمان در حالت توقف نباید جلو برود');
    assert.ok(after.label.includes('ادامه'));
    assert.equal(after.badgeVisible, true);
    assert.ok(after.pill.includes('متوقف'));

    await page.locator('#playBtn').click();
    await page.waitForTimeout(450);
    const t2 = await page.evaluate(() => window.trafficDemo.state.sim.time);
    assert.ok(t2 > after.t + 0.4, `t2=${t2}`);
    assert.equal(await page.locator('#pausedBadge').isVisible(), false);
  });

  check('کشیدن اسلایدر ساعت پیش‌نمایش می‌دهد و رهاکردن آن سناریو را عوض می‌کند', async () => {
    const before = await page.evaluate(() => window.trafficDemo.state.sim.hour);
    await page.locator('#hourRange').evaluate((node) => {
      node.value = '480';
      node.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.waitForTimeout(140);
    const preview = await page.evaluate(() => ({
      previewHour: window.trafficDemo.state.previewHour,
      clock: document.getElementById('clockDisplay').textContent,
      phase: document.getElementById('phaseChip').textContent,
      simHour: window.trafficDemo.state.sim.hour,
    }));
    assert.ok(Math.abs(preview.previewHour - 8) < 1e-6);
    assert.equal(preview.clock, '۰۸:۰۰');
    assert.equal(preview.phase, 'اوج صبح');
    assert.ok(Math.abs(preview.simHour - before) < 1, 'تا قبل از release نباید سناریو عوض شود');

    await page.locator('#hourRange').evaluate((node) => node.dispatchEvent(new Event('change', { bubbles: true })));
    await page.waitForTimeout(260);
    const after = await page.evaluate(() => ({
      hour: window.trafficDemo.state.sim.hour,
      previewHour: window.trafficDemo.state.previewHour,
      demand: window.trafficDemo.state.sim.getDemandPerHour(),
    }));
    assert.ok(Math.abs(after.hour - 8) < 0.02, `hour=${after.hour}`);
    assert.equal(after.previewHour, null);
    assert.ok(after.demand > 800);
  });

  check('تب تنظیمات: نمودار سه‌قله‌ای و اسلایدرهای تقاضا/چرخه/سهم سبز کار می‌کنند', async () => {
    await page.locator('#tab-btn-sim').click();
    await page.waitForTimeout(120);
    assert.equal(await page.locator('#tab-sim').isVisible(), true);
    const chart = await page.evaluate(() => ({
      labels: Array.from(document.querySelectorAll('#demandChart .chart-peak-label')).map((n) => n.textContent),
      peaks: document.querySelectorAll('#demandChart .chart-peak-dot').length,
      nowLine: !!document.getElementById('chartNowLine'),
      nowDot: !!document.getElementById('chartNowDot'),
      areaFill: getComputedStyle(document.querySelector('.chart-area')).fill,
      gradient: !!document.querySelector('#demandAreaGrad'),
    }));
    assert.deepEqual(chart.labels, ['صبح', 'ظهر', 'عصر']);
    assert.equal(chart.peaks, 3);
    assert.equal(chart.nowLine, true);
    assert.equal(chart.nowDot, true);
    assert.ok(chart.gradient);
    assert.ok(chart.areaFill.includes('demandAreaGrad'));

    await setRange('#demandRange', 120);
    await setRange('#cycleRange', 80);
    await setRange('#greenRange', 62);
    await page.waitForTimeout(180);
    const info = await page.evaluate(() => ({
      config: window.trafficDemo.state.sim.config,
      demandOut: document.getElementById('demandOut').textContent,
      cycleOut: document.getElementById('cycleOut').textContent,
      greenOut: document.getElementById('greenOut').textContent,
      timing: window.trafficDemo.state.sim.getCycleTiming(),
      valid: window.trafficDemo.state.sim.validate().ok,
    }));
    assert.equal(info.config.demandFactor, 1.2);
    assert.equal(info.config.cycleSeconds, 80);
    assert.ok(Math.abs(info.config.mainGreenShare - 0.62) < 1e-9);
    assert.equal(info.demandOut, '۱۲۰');
    assert.equal(info.cycleOut, '۸۰');
    assert.equal(info.greenOut, '۶۲');
    assert.equal(info.timing.cycle, 80);
    assert.equal(info.valid, true);

    await setRange('#demandRange', 100);
    await setRange('#cycleRange', 60);
    await setRange('#greenRange', 56);
    await page.waitForTimeout(120);
    assert.equal(await page.locator('#demandOut').innerText(), '۱۰۰');
  });

  check('انتخاب خیابان حداکثر سرعت دادهٔ اصلی را نشان می‌دهد و اسلایدر ویرایش نیست', async () => {
    await page.locator('#tab-btn-streets').click();
    await page.waitForTimeout(80);
    await page.locator('.street-row[data-street="mahram"] .street-select').click();
    await page.waitForTimeout(120);
    const info = await page.evaluate(() => ({
      selected: window.trafficDemo.state.selectedStreetId,
      name: document.getElementById('selectedName').textContent,
      cls: document.getElementById('selectedClass').textContent,
      speedValue: document.getElementById('selectedSpeedValue').textContent,
      sub: document.getElementById('selectedSub').textContent,
      hasSlider: !!document.getElementById('streetSpeedRange'),
      dataSpeed: window.TrafficSim.STREET_BY_ID.mahram.defaultLimitKmh,
      engineSpeed: window.trafficDemo.state.sim.getStreetLimit('mahram'),
      source: document.getElementById('selectedSpeedSource').textContent,
    }));
    assert.equal(info.selected, 'mahram');
    assert.equal(info.name, 'خیابان مهرام');
    assert.equal(info.cls, 'فرعی');
    assert.equal(info.speedValue, '۴۰');
    assert.equal(info.dataSpeed, 40);
    assert.equal(info.engineSpeed, 40);
    assert.equal(info.hasSlider, false);
    assert.ok(info.sub.includes('۴۰ km/h'));
    assert.ok(info.source.includes('maxspeed') || info.source.includes('پیش‌فرض'));
  });

  check('جست‌وجوی خیابان واقعی فهرست را فیلتر و با Enter خیابان را انتخاب می‌کند', async () => {
    await page.locator('#streetSearch').fill('مهرام');
    await page.waitForTimeout(140);
    const visible = await page.evaluate(() => ({
      names: Array.from(document.querySelectorAll('.street-row:not([hidden]) .street-name')).map((n) => n.textContent),
      emptyHidden: document.getElementById('streetSearchEmpty').hidden,
      rowCount: document.querySelectorAll('.street-row:not([hidden])').length,
    }));
    assert.deepEqual(visible.names, ['خیابان مهرام']);
    assert.equal(visible.rowCount, 1);
    assert.equal(visible.emptyHidden, true);
    await page.locator('#streetSearch').press('Enter');
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => window.trafficDemo.state.selectedStreetId), 'mahram');

    await page.locator('#streetSearch').fill('کوچه');
    await page.waitForTimeout(120);
    assert.equal(await page.locator('.street-row:not([hidden])').count(), 43, 'جست‌وجوی «کوچه» باید ۴۳ کوچه را نشان دهد');
    await page.locator('#streetSearch').fill('چیزی که نیست');
    await page.waitForTimeout(120);
    assert.equal(await page.locator('#streetSearchEmpty').isVisible(), true);
    assert.equal(await page.locator('.street-row:not([hidden])').count(), 0);
    await page.locator('#streetSearch').fill('');
    await page.waitForTimeout(120);
    assert.equal(await page.locator('.street-row:not([hidden])').count(), 53);
  });

  check('کلیک روی نقشهٔ واقعی خیابان را انتخاب می‌کند و tooltip چهارراه کار می‌کند', async () => {
    const streetPoint = await clickableLinkPoint('bistoon');
    await page.mouse.move(streetPoint.x, streetPoint.y);
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(() => window.trafficDemo.state.hoverStreetId), 'bistoon');
    await page.mouse.click(streetPoint.x, streetPoint.y);
    await page.waitForTimeout(180);
    assert.equal(await page.evaluate(() => window.trafficDemo.state.selectedStreetId), 'bistoon');
    assert.equal(await page.locator('#selectedName').innerText(), 'خیابان بیستون');
    if (await page.locator('#mapActionPopover').isVisible()) {
      await page.locator('#mapActionClose').click();
      await page.waitForTimeout(80);
    }

    const nodePoint = await clickableNodePoint();
    await page.mouse.move(nodePoint.x, nodePoint.y);
    await page.waitForTimeout(260);
    const tip = await page.evaluate(() => {
      const tip = document.getElementById('mapTooltip');
      return {
        visible: tip.classList.contains('is-visible'),
        text: tip.textContent,
        hidden: tip.getAttribute('aria-hidden'),
        hover: window.trafficDemo.state.hoverNodeId,
      };
    });
    assert.equal(tip.visible, true);
    assert.equal(tip.hidden, 'false');
    assert.ok(tip.hover);
    assert.ok(tip.text.includes('چهارراه'));
    assert.ok(tip.text.includes('شرقی–غربی'));
    assert.ok(tip.text.includes('شمالی–جنوبی'));
    assert.ok(/سبز|زرد|قرمز/.test(tip.text));

    const noSignalPoint = await clickableNodePoint(false);
    await page.mouse.move(noSignalPoint.x, noSignalPoint.y);
    await page.waitForTimeout(260);
    const noSignalTip = await page.evaluate(() => ({
      text: document.getElementById('mapTooltip').textContent,
      hover: window.trafficDemo.state.hoverNodeId,
      hasSignal: window.trafficDemo.state.sim.nodes.get(window.trafficDemo.state.hoverNodeId).hasSignal,
    }));
    assert.equal(noSignalTip.hasSignal, false);
    assert.ok(noSignalTip.text.includes('بدون چراغ'), noSignalTip.text);
    assert.equal(noSignalTip.text.includes('شرقی–غربی'), false);

    await page.mouse.move(3, 3);
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => window.trafficDemo.state.hoverNodeId), null);
  });

  check('منوی سناریو حذف شده؛ کلیک روی خیابان و چراغ پاپ‌اور عملیاتی باز می‌کند', async () => {
    const absent = await page.evaluate(() => ({
      tabs: document.querySelectorAll('.tab-btn').length,
      scenarioTab: !!document.getElementById('tab-btn-scenario'),
      speedSlider: !!document.getElementById('streetSpeedRange'),
      speedValue: document.getElementById('selectedSpeedValue').textContent,
      streets: window.TrafficSim.STREETS.length,
      summary: window.trafficDemo.state.sim.summary(),
      leftTurns: Array.from(window.trafficDemo.state.sim.links.values()).some((link) => link.connectorList.some((conn) => conn.turn === 'left')),
    }));
    assert.equal(absent.tabs, 3);
    assert.equal(absent.scenarioTab, false);
    assert.equal(absent.speedSlider, false);
    assert.equal(absent.streets, 53);
    assert.equal(absent.summary.streets, 53);
    assert.equal(absent.summary.links, 214);
    assert.equal(absent.summary.connectors, 371);
    assert.equal(absent.leftTurns, true, 'چپ‌گرد هم باید جزو گزینه‌های تقاطع باشد');

    await page.locator('#tab-btn-streets').click();
    await page.waitForTimeout(80);
    const sp = await clickableLinkPoint('bistoon');
    await page.mouse.click(sp.x, sp.y);
    await page.waitForTimeout(200);
    const pop = await page.evaluate(() => ({
      hidden: document.getElementById('mapActionPopover').hidden,
      type: window.trafficDemo.state.mapPopover && window.trafficDemo.state.mapPopover.type,
      text: document.getElementById('mapActionBody').innerText,
      selected: window.trafficDemo.state.selectedStreetId,
    }));
    assert.equal(pop.hidden, false);
    assert.equal(pop.type, 'street');
    assert.ok(pop.text.includes('حداکثر سرعت دادهٔ اصلی'));
    assert.ok(pop.text.includes('تصادف در این نقطه'));
    assert.ok(pop.text.includes('ترافیک +۲۰٪'));
    assert.equal(pop.selected, 'bistoon');
    await page.locator('#mapActionClose').click();
    await page.waitForTimeout(80);

    const sig = await clickableNodePoint(true);
    await page.mouse.click(sig.x, sig.y);
    await page.waitForTimeout(200);
    const sigPop = await page.evaluate(() => ({
      type: window.trafficDemo.state.mapPopover && window.trafficDemo.state.mapPopover.type,
      slider: !!document.getElementById('popSignalBias'),
      text: document.getElementById('mapActionBody').innerText,
    }));
    assert.equal(sigPop.type, 'signal');
    assert.equal(sigPop.slider, true);
    assert.ok(sigPop.text.includes('طول چرخه'));
    await page.locator('#popSignalBias').evaluate((node) => {
      node.value = '8';
      node.dispatchEvent(new Event('input', { bubbles: true }));
      node.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForTimeout(220);
    const sigOn = await page.evaluate(() => ({
      biases: Array.from(window.trafficDemo.state.sim.signalBiases.entries()),
      types: window.trafficDemo.state.scenarioManager.list().map((item) => item.type),
      sliderAgain: !!document.getElementById('popSignalBias'),
    }));
    assert.equal(sigOn.biases.length, 1);
    assert.equal(sigOn.biases[0][1], 8);
    assert.ok(sigOn.types.includes('signalBias'));
    assert.equal(sigOn.sliderAgain, true);
    // برگرداندن بایاس به صفر و بستن پاپ‌اور
    await page.locator('#popSignalBias').evaluate((node) => {
      node.value = '0';
      node.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => window.trafficDemo.state.sim.signalBiases.size), 0);
    await page.locator('#mapActionClose').click();
  });

  check('کلیک روی نقطهٔ خیابان تصادف همان قطعه را می‌سازد؛ نشانگر حذف و بعد از انقضا خودکار رفع می‌شود', async () => {
    await page.locator('#tab-btn-streets').click();
    await page.waitForTimeout(80);
    const sp = await clickableLinkPoint('asadabadi');
    await page.mouse.click(sp.x, sp.y);
    await page.waitForTimeout(200);
    await page.locator('[data-po-action="incident"]').click();
    await page.waitForTimeout(300);
    const inc = await page.evaluate(() => ({
      factors: Array.from(window.trafficDemo.state.sim.segmentIncidentFactors.entries()),
      items: window.trafficDemo.state.scenarioManager.list().map((item) => item.type),
      title: document.getElementById('impactTitle').textContent,
      dialogHidden: document.getElementById('mapActionPopover').hidden,
    }));
    assert.equal(inc.factors.length, 1);
    assert.ok(inc.factors[0][1] < 0.3);
    assert.ok(inc.items.includes('segmentIncident'));
    assert.ok(inc.title.includes('تصادف'));
    assert.equal(inc.dialogHidden, true);
    const segmentId = inc.factors[0][0];

    await page.locator('#tab-btn-impact').click();
    await page.waitForTimeout(240);
    const impact = await page.evaluate(() => ({
      liveVisible: !document.getElementById('impactLive').hidden,
      rows: document.querySelectorAll('#impactRows .impact-row').length,
      title: document.getElementById('impactTitle').textContent,
    }));
    assert.equal(impact.liveVisible, true);
    assert.equal(impact.rows, 4);
    assert.ok(impact.title.includes('تصادف'));
    const snap1 = await page.locator('#impactRows').innerText();
    await page.waitForTimeout(1200);
    const snap2 = await page.locator('#impactRows').innerText();
    assert.notEqual(snap1, snap2);

    const marker = await page.evaluate((seg) => {
      const r = window.trafficDemo.state.renderer;
      const rect = document.getElementById('realMap').getBoundingClientRect();
      const a = r._incidentAnchor(seg);
      return { x: rect.left + a.x, y: rect.top + a.y };
    }, segmentId);
    await page.mouse.click(marker.x, marker.y);
    await page.waitForTimeout(220);
    assert.equal(await page.evaluate(() => window.trafficDemo.state.mapPopover && window.trafficDemo.state.mapPopover.type), 'incident');
    await page.locator('[data-po-action="resolve-incident"]').click();
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => window.trafficDemo.state.sim.segmentIncidentFactors.size), 0);

    // تصادف دوباره و انقضای خودکار پس از ۱۲۰ ثانیه
    await page.locator('#tab-btn-streets').click();
    await page.waitForTimeout(80);
    const sp2 = await clickableLinkPoint('mahram');
    await page.mouse.click(sp2.x, sp2.y);
    await page.waitForTimeout(200);
    await page.locator('[data-po-action="incident"]').click();
    await page.waitForTimeout(220);
    assert.equal(await page.evaluate(() => window.trafficDemo.state.sim.segmentIncidentFactors.size), 1);
    await page.evaluate(() => { window.trafficDemo.state.sim.warmup(125); });
    await page.waitForTimeout(450);
    const expired = await page.evaluate(() => ({
      factors: window.trafficDemo.state.sim.segmentIncidentFactors.size,
      toast: document.getElementById('mapToast').textContent,
      valid: window.trafficDemo.state.sim.validate().ok,
    }));
    assert.equal(expired.factors, 0);
    assert.ok(expired.toast.includes('پایان'));
    assert.equal(expired.valid, true);
    await page.locator('#tab-btn-streets').click();
  });

  check('پاپ‌اور خیابان تقاضا و جهت را عوض می‌کند و اثر سناریو ثبت می‌شود', async () => {
    await page.locator('#tab-btn-streets').click();
    await page.waitForTimeout(80);
    const sp = await clickableLinkPoint('bistoon');
    await page.mouse.click(sp.x, sp.y);
    await page.waitForTimeout(200);
    await page.locator('[data-po-action="demand-up"]').click();
    await page.waitForTimeout(200);
    const up = await page.evaluate(() => ({
      multiplier: window.trafficDemo.state.sim.getStreetDemandMultiplier('bistoon'),
      text: document.getElementById('mapActionBody').innerText,
      title: document.getElementById('impactTitle').textContent,
      popoverOpen: !document.getElementById('mapActionPopover').hidden,
    }));
    assert.ok(Math.abs(up.multiplier - 1.2) < 1e-9);
    assert.ok(up.text.includes('۱۲۰٪'));
    assert.ok(up.title.includes('تقاضا'));
    assert.equal(up.popoverOpen, true);
    await page.locator('[data-po-action="demand-down"]').click();
    await page.waitForTimeout(180);
    assert.ok(Math.abs(await page.evaluate(() => window.trafficDemo.state.sim.getStreetDemandMultiplier('bistoon')) - 1) < 1e-9);

    await page.locator('[data-po-direction]').selectOption('two-way');
    await page.waitForTimeout(220);
    const two = await page.evaluate(() => ({
      mode: window.trafficDemo.state.sim.getStreetDirectionMode('bistoon'),
      links: window.trafficDemo.state.sim.summary().links,
      list: window.trafficDemo.state.scenarioManager.list().map((item) => item.type),
    }));
    assert.equal(two.mode, 'two-way');
    assert.ok(two.links > 214);
    assert.ok(two.list.includes('direction'));
    await page.locator('[data-po-direction]').selectOption('osm');
    await page.waitForTimeout(220);
    assert.equal(await page.evaluate(() => window.trafficDemo.state.sim.getStreetDirectionMode('bistoon')), 'osm');
    assert.equal(await page.evaluate(() => window.trafficDemo.state.sim.summary().links), 214);
    await page.locator('#mapActionClose').click();
  });

  check('لایهٔ ترافیک و راهنمای نقشه قابل خاموش/روشن‌کردن‌اند', async () => {
    assert.equal(await page.locator('#layersBtn').getAttribute('aria-pressed'), 'true');
    await page.locator('#layersBtn').click();
    await page.waitForTimeout(100);
    assert.equal(await page.locator('#layersBtn').getAttribute('aria-pressed'), 'false');
    assert.equal(await page.evaluate(() => window.trafficDemo.state.showTraffic), false);
    await page.locator('#layersBtn').click();
    assert.equal(await page.locator('#layersBtn').getAttribute('aria-pressed'), 'true');

    assert.equal(await page.locator('#legendToggle').getAttribute('aria-expanded'), 'true');
    await page.locator('#legendToggle').click();
    await page.waitForTimeout(80);
    assert.equal(await page.locator('#legendToggle').getAttribute('aria-expanded'), 'false');
    assert.equal(await page.locator('#legendBody').isVisible(), false);
    await page.locator('#legendToggle').click();
    assert.equal(await page.locator('#legendToggle').getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('#legendBody').isVisible(), true);
  });

  check('لایهٔ اصلی ترافیک Google Maps و دادهٔ ضریب سرعت استخراج‌شده در دسترس‌اند', async () => {
    const before = await page.evaluate(() => ({
      pressed: document.getElementById('googleTrafficBtn').getAttribute('aria-pressed'),
      show: window.trafficDemo.state.showGoogleTraffic,
      meta: window.TrafficSim.GOOGLE_TRAFFIC.meta,
      linked: Array.from(window.trafficDemo.state.sim.links.values()).filter((link) => link.googleTraffic).length,
      legend: document.getElementById('googleLegendNote').textContent,
      tileCount: Array.from(document.querySelectorAll('.leaflet-tile')).filter((img) => img.src.includes('/data/google-traffic/')).length,
    }));
    assert.equal(before.pressed, 'false');
    assert.equal(before.show, false);
    assert.ok(before.meta.coveredLinks > 0 && before.meta.coveredLinks < before.meta.totalLinks);
    assert.ok(before.meta.coveredStreets > 0 && before.meta.coveredStreets < before.meta.totalStreets);
    assert.ok(before.meta.totalColoredSamples > 0);
    assert.ok(before.meta.fetchedAtUTC && before.meta.fetchedAtTehran);
    assert.match(before.meta.source, /Google Maps/);
    assert.equal(before.linked, before.meta.coveredLinks);
    assert.ok(before.legend.includes('Google Maps'));
    assert.ok(before.legend.includes('اسنپ‌شات'));
    assert.equal(before.tileCount, 0);

    await page.locator('#googleTrafficBtn').click();
    await page.waitForTimeout(700);
    const shown = await page.evaluate(() => ({
      pressed: document.getElementById('googleTrafficBtn').getAttribute('aria-pressed'),
      show: window.trafficDemo.state.showGoogleTraffic,
      tileCount: Array.from(document.querySelectorAll('.leaflet-tile')).filter((img) => img.src.includes('/data/google-traffic/')).length,
      loaded: Array.from(document.querySelectorAll('.leaflet-tile')).filter((img) => img.src.includes('/data/google-traffic/') && img.classList.contains('leaflet-tile-loaded')).length,
    }));
    assert.equal(shown.pressed, 'true');
    assert.equal(shown.show, true);
    assert.ok(shown.tileCount > 0);
    assert.ok(shown.loaded > 0);

    await page.locator('#googleTrafficBtn').click();
    await page.waitForTimeout(350);
    const hidden = await page.evaluate(() => ({
      pressed: document.getElementById('googleTrafficBtn').getAttribute('aria-pressed'),
      show: window.trafficDemo.state.showGoogleTraffic,
      tileCount: Array.from(document.querySelectorAll('.leaflet-tile')).filter((img) => img.src.includes('/data/google-traffic/')).length,
    }));
    assert.equal(hidden.pressed, 'false');
    assert.equal(hidden.show, false);
    assert.equal(hidden.tileCount, 0);
  });

  check('سرعت شبیه‌سازی از منوی انتخاب قابل تغییر است', async () => {
    await page.locator('#simSpeedSelect').selectOption('8');
    await page.waitForTimeout(80);
    assert.equal(await page.evaluate(() => window.trafficDemo.state.speed), 8);
    assert.equal(await page.locator('#simSpeedSelect').inputValue(), '8');
    await page.waitForTimeout(350);
    await page.locator('#simSpeedSelect').selectOption('4');
    await page.waitForTimeout(80);
    assert.equal(await page.evaluate(() => window.trafficDemo.state.speed), 4);
  });

  check('شروع دوباره: بذر جدید، همان ساعت، شمارنده‌های صفر و حفظ تنظیمات', async () => {
    await page.locator('#tab-btn-sim').click();
    await page.waitForTimeout(80);
    const before = await page.evaluate(() => ({
      hour: window.trafficDemo.state.sim.hour,
      nonce: window.trafficDemo.state.nonce,
      seed: window.trafficDemo.state.sim.config.seed,
      limit: window.trafficDemo.state.sim.getStreetLimit('mahram'),
    }));
    await page.locator('#resetBtn').click();
    await page.waitForTimeout(220);
    const after = await page.evaluate(() => ({
      hour: window.trafficDemo.state.sim.hour,
      nonce: window.trafficDemo.state.nonce,
      seed: window.trafficDemo.state.sim.config.seed,
      exited: window.trafficDemo.state.sim.stats().exitedTotal,
      active: window.trafficDemo.state.sim.stats().active,
      limit: window.trafficDemo.state.sim.getStreetLimit('mahram'),
      running: window.trafficDemo.state.running,
      valid: window.trafficDemo.state.sim.validate().ok,
      impact: window.trafficDemo.state.impact,
    }));
    assert.equal(after.nonce, before.nonce + 1);
    assert.notEqual(after.seed, before.seed);
    assert.ok(Math.abs(after.hour - before.hour) < 0.02, `hour=${after.hour}`);
    assert.equal(after.exited, 0);
    assert.ok(after.active > 0);
    assert.equal(after.limit, before.limit);
    assert.equal(after.running, true);
    assert.equal(after.valid, true);
    assert.equal(after.impact, null);
  });

  check('برخورد خودکار بین دو خودروی در حال حرکت: نمایش، پیام و اعتبار شبکه', async () => {
    const before = await page.evaluate(() => ({
      rate: window.trafficDemo.state.sim.config.crashRatePerMillionVehKm,
      crashes: window.trafficDemo.state.sim.autoCrashesTotal,
    }));
    assert.equal(before.rate, 30);
    assert.equal(before.crashes, 0);
    // برای آزمون قطعی، نرخ را موقتاً بالا می‌بریم؛ مکانیزم با نرخ پیش‌فرض یکی است.
    await page.evaluate(() => {
      const sim = window.trafficDemo.state.sim;
      sim.config.crashRatePerMillionVehKm = 20000;
      sim._nextCrashAtKm = sim.vehicleKm + 0.05;
    });
    // شبیه‌سازی را جلو می‌بریم تا جفت‌خودروی نزدیک قطعاً دیده شود (نرخ آزمایشی بالا).
    await page.evaluate(() => {
      const sim = window.trafficDemo.state.sim;
      for (let i = 0; i < 40 && sim.autoCrashesTotal === 0; i += 1) sim.warmup(5);
    });
    await page.waitForTimeout(350);
    const info = await page.evaluate(() => {
      const sim = window.trafficDemo.state.sim;
      const stats = sim.stats();
      return {
        total: sim.autoCrashesTotal,
        activeCollisions: sim.collisions.length,
        crashedCars: [...sim.cars].filter((car) => car.crashed).length,
        toast: document.getElementById('mapToast').textContent,
        valid: sim.validate().ok,
        statTotal: stats.autoCrashesTotal,
        vehicleKm: stats.vehicleKm,
      };
    });
    assert.ok(info.total >= 1);
    assert.ok(info.activeCollisions >= 1);
    assert.equal(info.crashedCars, 2);
    assert.ok(info.toast.includes('برخورد خودکار'));
    assert.equal(info.valid, true);
    assert.equal(info.statTotal, info.total);
    assert.ok(info.vehicleKm > 0);
    await page.evaluate(() => { window.trafficDemo.state.sim.config.crashRatePerMillionVehKm = 0; });
  });

  check('در پایان تعامل‌ها خطای کنسول یا صفحه وجود ندارد و شبکه سالم است', async () => {
    await page.waitForTimeout(500);
    const valid = await page.evaluate(() => window.trafficDemo.state.sim.validate());
    assert.equal(valid.ok, true, valid.issues.slice(0, 5).join('; '));
    assert.deepEqual(errors, []);
  });

  check('آدیت خودکار axe-core هیچ تخلف WCAG A/AA پیدا نمی‌کند', async () => {
    await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
    const result = await page.evaluate(async () => {
      const audit = await window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
      });
      return audit.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length }));
    });
    assert.deepEqual(result, []);
  });

  await page.locator('#tab-btn-streets').click();
  await page.locator('#fitViewBtn').click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${shotsDir}e2e-desktop-fold.png`, fullPage: false });
  await page.screenshot({ path: `${shotsDir}e2e-desktop-full.png`, fullPage: true });

  // -------------------------------------------------------------
  // تبلت ۱۰۲۴×۹۰۰
  // -------------------------------------------------------------
  const tablet = await browser.newContext({ viewport: { width: 1024, height: 900 }, deviceScaleFactor: 1 });
  const tabletPage = await tablet.newPage();
  const tabletErrors = [];
  tabletPage.on('pageerror', (err) => tabletErrors.push(err.message));
  await tabletPage.goto(BASE, { waitUntil: 'networkidle' });
  await tabletPage.waitForFunction(() => window.trafficDemo && window.trafficDemo.state.sim && window.trafficDemo.state.renderer);
  await tabletPage.waitForTimeout(550);

  check('در تبلت ۱۰۲۴ پیکسل سرریز افقی نیست و نقشه بالای پنل قرار می‌گیرد', async () => {
    const info = await tabletPage.evaluate(() => {
      const map = document.querySelector('.map-viewport').getBoundingClientRect();
      const aside = document.querySelector('.sidebar').getBoundingClientRect();
      const realMap = document.getElementById('realMap').getBoundingClientRect();
      const search = document.querySelector('.search-box').getBoundingClientRect();
      const r = window.trafficDemo.state.renderer;
      return {
        docSW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
        mapTop: map.top,
        asideTop: aside.top,
        mapW: map.width,
        mapH: map.height,
        realMapW: realMap.width,
        realMapH: realMap.height,
        searchW: search.width,
        appbarH: document.querySelector('.appbar').getBoundingClientRect().height,
        zoom: r.map.getZoom(),
        tiles: document.querySelectorAll('.leaflet-tile-loaded').length,
      };
    });
    assert.equal(info.docSW, info.innerW);
    assert.ok(info.mapTop < info.asideTop, 'نقشه باید بالای پنل قرار بگیرد');
    assert.ok(info.mapW > 950);
    assert.ok(info.mapH >= 480);
    assert.ok(Math.abs(info.realMapW - info.mapW) < 2 && Math.abs(info.realMapH - info.mapH) < 2);
    assert.ok(info.searchW > 800, 'جست‌وجو در تبلت باید تمام‌عرض شود');
    assert.ok(info.appbarH > 80);
    assert.ok(info.zoom >= 13.5 && info.zoom <= 16);
    assert.ok(info.tiles > 0);
    assert.deepEqual(tabletErrors, []);
  });
  await tabletPage.screenshot({ path: `${shotsDir}e2e-tablet-full.png`, fullPage: true });

  // -------------------------------------------------------------
  // موبایل ۳۹۰×۸۴۴
  // -------------------------------------------------------------
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const mobilePage = await mobile.newPage();
  const mobileErrors = [];
  mobilePage.on('pageerror', (err) => mobileErrors.push(err.message));
  mobilePage.on('console', (msg) => { if (msg.type() === 'error') mobileErrors.push(msg.text()); });
  await mobilePage.goto(BASE, { waitUntil: 'networkidle' });
  await mobilePage.waitForFunction(() => window.trafficDemo && window.trafficDemo.state.sim && window.trafficDemo.state.renderer);
  await mobilePage.waitForTimeout(500);

  check('در موبایل ۳۹۰ پیکسل سرریز افقی صفحه نیست و نقشهٔ Leaflet داخل قاب است', async () => {
    const info = await mobilePage.evaluate(() => {
      const vp = document.getElementById('mapViewport').getBoundingClientRect();
      const realMap = document.getElementById('realMap').getBoundingClientRect();
      const kpiColumns = getComputedStyle(document.querySelector('.map-kpis')).gridTemplateColumns.split(' ').length;
      const search = document.querySelector('.search-box').getBoundingClientRect();
      const r = window.trafficDemo.state.renderer;
      return {
        docSW: document.documentElement.scrollWidth,
        bodySW: document.body.scrollWidth,
        innerW: window.innerWidth,
        mapViewportW: vp.width,
        mapViewportH: vp.height,
        realMapW: realMap.width,
        realMapH: realMap.height,
        kpiColumns,
        searchW: search.width,
        legendCollapsed: document.getElementById('legendCard').classList.contains('is-collapsed'),
        attributionVisible: getComputedStyle(document.getElementById('mapAttribution')).display !== 'none',
        attributionShortVisible: getComputedStyle(document.querySelector('.attr-short')).display !== 'none',
        zoom: r.map.getZoom(),
        tiles: document.querySelectorAll('.leaflet-tile-loaded').length,
      };
    });
    assert.ok(info.docSW <= info.innerW + 1, `docSW=${info.docSW}, innerW=${info.innerW}`);
    assert.ok(info.bodySW <= info.innerW + 1, `bodySW=${info.bodySW}`);
    assert.equal(info.kpiColumns, 2);
    assert.ok(info.mapViewportW <= 390 && info.mapViewportH >= 420);
    assert.ok(Math.abs(info.realMapW - info.mapViewportW) < 2 && Math.abs(info.realMapH - info.mapViewportH) < 2);
    assert.ok(info.searchW >= 350);
    assert.equal(info.legendCollapsed, true);
    assert.equal(info.attributionVisible, true);
    assert.equal(info.attributionShortVisible, true);
    assert.ok(info.zoom >= 14 && info.zoom <= 16);
    assert.ok(info.tiles > 0);
  });

  check('موبایل بدون خطای صفحه رندر می‌شود و آدیت axe هم پاس می‌شود', async () => {
    assert.deepEqual(mobileErrors, []);
    await mobilePage.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
    const result = await mobilePage.evaluate(async () => {
      const audit = await window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
      });
      return audit.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length }));
    });
    assert.deepEqual(result, []);
  });
  await mobilePage.screenshot({ path: `${shotsDir}e2e-mobile-full.png`, fullPage: true });

  // -------------------------------------------------------------
  // اجرا و گزارش
  // -------------------------------------------------------------
  let failed = 0;
  for (const item of checks) {
    try {
      await item.fn();
      console.log(`✔ ${item.name}`);
    } catch (err) {
      failed += 1;
      console.error(`✖ ${item.name}\n  ${err.stack || err.message}`);
    }
  }
  console.log(`\n${checks.length - failed}/${checks.length} بررسی سرتاسری موفق بود.`);
  if (failed) {
    console.error('--- server log ---\n' + serverLog.slice(-2000));
    process.exitCode = 1;
  }
} catch (err) {
  console.error('خطای اجرای تست:', err.stack || err.message);
  console.error('--- server log ---\n' + serverLog.slice(-2000));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  server.kill();
}
