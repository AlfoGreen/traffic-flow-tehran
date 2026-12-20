/*
 * TrafficSim — موتور شبیه‌سازی ترافیک روی شبکهٔ واقعی محلهٔ یوسف‌آباد
 * -----------------------------------------------------------------
 * - شبکه از js/real-network.js می‌آید: زیرمجموعه‌ای منتخب از راه‌های واقعی
 *   OpenStreetMap در مرکز یوسف‌آباد تهران (۲۵ تقاطع واقعی، ۱۵ خیابان).
 * - سه ردهٔ خیابان: اصلی، فرعی و کوچه؛ سرعت مجاز هر خیابان مستقل است و
 *   از maxspeed واقعی OSM (یا پیش‌فرض همان رده) می‌آید.
 * - یک‌طرفه‌ها از تگ oneway پیروی می‌کنند.
 * - گردش‌ها بر اساس هندسهٔ واقعی تقاطع‌ها ساخته می‌شوند: مستقیم و راست
 *   ترجیح داده می‌شوند؛ فقط اگر هیچ خروجی مستقیم/راستی نبود، چپ‌گرد
 *   به‌عنوان آخرین گزینه ممکن است انتخاب شود. دورزدن (U-turn) مدل نمی‌شود.
 * - بستن هر خیابان: همهٔ قطعه‌های آن بسته می‌شوند، مسیرهای برنامه‌ریزی‌شده
 *   باطل می‌شوند، تقاضای دروازه‌های بسته بین دروازه‌های باز توزیع می‌شود
 *   و خودروهای داخل خیابانِ تازه‌بسته اجازه دارند از آن خارج شوند.
 * - حرکت: IDM در واحد متر و ثانیه؛ چراغ‌ها: چرخهٔ ثابت دو فازی؛ ورود:
 *   فرایند پواسون ناهمگن با سه قلهٔ گاوسی.
 *
 * این فایل هم در مرورگر (window.TrafficSim) و هم در Node قابل استفاده است.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      root,
      root.REAL_NETWORK || require('./real-network.js'),
      root.GOOGLE_TRAFFIC === undefined ? require('./google-traffic.js') : root.GOOGLE_TRAFFIC
    );
  } else {
    root.TrafficSim = factory(root, root.REAL_NETWORK, root.GOOGLE_TRAFFIC || null);
    root.TrafficSim.createForNetwork = (network) => factory(root, network, null);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, REAL_NETWORK, GOOGLE_TRAFFIC) {
  'use strict';

  if (!REAL_NETWORK) {
    throw new Error('دادهٔ شبکهٔ واقعی (js/real-network.js) بارگذاری نشده است.');
  }

  // ---------------------------------------------------------------
  // ثابت‌های فیزیکی (متر و ثانیه)
  // ---------------------------------------------------------------
  const KMH_TO_MS = 1 / 3.6;
  const RIGHT_TURN_SPEED_KMH = 20;
  const CAR_LENGTH_M = 4.6;
  const DECISION_DISTANCE = 60;
  const STOP_BUFFER = 0.8;
  const STRAIGHT_PROBABILITY = 0.6;
  const YELLOW_SECONDS = 3;
  const ALL_RED_SECONDS = 1;

  const IDM = {
    a: 1.4,
    b: 2.2,
    bMax: 7.5,
    bYellow: 2.6,
    T: 1.15,
    s0: 2.2,
    delta: 4,
  };

  // ---------------------------------------------------------------
  // رده‌ها، خیابان‌ها و تصویر جغرافیایی
  // ---------------------------------------------------------------
  const STREET_CLASSES = {};
  for (const key of Object.keys(REAL_NETWORK.roadClasses)) {
    const raw = REAL_NETWORK.roadClasses[key];
    STREET_CLASSES[key] = {
      key,
      label: raw.label,
      shortLabel: raw.shortLabel,
      rank: raw.rank,
      width: raw.widthM,
      laneOffset: raw.laneOffsetM,
      gateWeight: raw.gateWeight,
      nodeRadius: raw.nodeRadiusM,
      casing: raw.casingM,
      color: raw.color,
    };
  }

  const STREETS = REAL_NETWORK.streets.slice();
  const STREET_BY_ID = Object.fromEntries(STREETS.map((street) => [street.id, street]));
  const DEFAULT_STREET_LIMITS = Object.fromEntries(
    STREETS.map((street) => [street.id, street.defaultLimitKmh])
  );

  // تصویر استوانه‌ای محلی: x به سمت شرق و y به سمت جنوب، بر حسب متر
  const ORIGIN = REAL_NETWORK.meta.center.slice();
  const METERS_PER_DEG_LAT = 110540;
  let METERS_PER_DEG_LON = 111320 * Math.cos((ORIGIN[0] * Math.PI) / 180);

  function geoToLocal(lat, lon) {
    return {
      x: (lon - ORIGIN[1]) * METERS_PER_DEG_LON,
      y: (ORIGIN[0] - lat) * METERS_PER_DEG_LAT,
    };
  }
  function localToGeo(x, y) {
    return {
      lat: ORIGIN[0] - y / METERS_PER_DEG_LAT,
      lon: ORIGIN[1] + x / METERS_PER_DEG_LON,
    };
  }

  const DEFAULTS = {
    seed: 1404,
    cycleSeconds: 60,
    mainGreenShare: 0.56,
    demandFactor: 1,
    yellowSeconds: YELLOW_SECONDS,
    allRedSeconds: ALL_RED_SECONDS,
    straightProbability: STRAIGHT_PROBABILITY,
    dt: 0.05,
    // نرخ تقریبی برخوردهای گزارش‌شدهٔ شهری (خسارتی + جرحی)، بر حسب خودرو-کیلومتر.
    // این عدد کالیبراسیون تهران نیست؛ فقط مرتبهٔ بزرگی رایج در شهرهای پرترافیک است.
    crashRatePerMillionVehKm: 30,
    crashDurationSeconds: 240,
    // بزرگراه‌ها در واقعیت چند لاین و پرتقاضاترند؛ در شبکهٔ تک‌لاینهٔ ما وزن
    // دروازه‌های ورودی بزرگراه را بالا می‌بریم تا سهم خودروهایشان واقعی‌تر شود.
    highwayGateBoost: 15,
  };

  // پارامترهای تقریبی «روز کاری» — برای نمایش، نه کالیبراسیون واقعی.
  // شدت ورود = پایه + مجموع قله‌های گاوسی (خودرو در ساعت، برای کل شبکه).
  const DEMAND = {
    base: 135,
    peaks: [
      { id: 'morning', label: 'اوج صبح', amp: 1575, mu: 7.75, sigma: 1.05 },
      { id: 'midday', label: 'میانهٔ روز', amp: 780, mu: 13.25, sigma: 1.6 },
      { id: 'evening', label: 'اوج عصر', amp: 2100, mu: 18.2, sigma: 1.15 },
    ],
  };

  const CAR_COLORS = [
    '#f6f3ea', '#f2eee2', '#f7f4ed', '#e5ad45', '#d99d35',
    '#4f94a5', '#5876a1', '#d55a41', '#c34d37', '#354651', '#738174',
  ];

  // ---------------------------------------------------------------
  // ابزارهای ریاضی و آماری
  // ---------------------------------------------------------------
  function mod(n, m) {
    return ((n % m) + m) % m;
  }
  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }
  function hypot(x, y) {
    return Math.sqrt(x * x + y * y);
  }
  function unit(dx, dy) {
    const l = hypot(dx, dy);
    return l > 1e-9 ? { x: dx / l, y: dy / l } : { x: 1, y: 0 };
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function samplePoisson(lambda, rng) {
    if (!(lambda > 0)) return 0;
    if (lambda < 30) {
      const limit = Math.exp(-lambda);
      let k = 0;
      let p = 1;
      do {
        k += 1;
        p *= rng();
      } while (p > limit);
      return k - 1;
    }
    const u = Math.max(rng(), 1e-12);
    const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
    return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * z));
  }

  function demandPerHour(hour) {
    const h = mod(hour, 24);
    let total = DEMAND.base;
    for (const peak of DEMAND.peaks) {
      const z = (h - peak.mu) / peak.sigma;
      total += peak.amp * Math.exp(-0.5 * z * z);
    }
    return total;
  }

  function dayPhase(hour) {
    const h = mod(hour, 24);
    if (h < 5) return { label: 'بامداد آرام', tone: 'night' };
    if (h < 7) return { label: 'شروع صبح', tone: 'rise' };
    if (h < 9.75) return { label: 'اوج صبح', tone: 'peak' };
    if (h < 11.75) return { label: 'میان‌صبح', tone: 'day' };
    if (h < 15) return { label: 'میانهٔ روز', tone: 'midday' };
    if (h < 17) return { label: 'بعدازظهر', tone: 'day' };
    if (h < 20) return { label: 'اوج عصر', tone: 'peak' };
    if (h < 22.5) return { label: 'شب', tone: 'night' };
    return { label: 'شب آرام', tone: 'night' };
  }

  // ---------------------------------------------------------------
  // هندسهٔ مسیر
  // ---------------------------------------------------------------
  function polylineLength(points) {
    let total = 0;
    for (let i = 1; i < points.length; i += 1) {
      total += hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    }
    return total;
  }

  /**
   * جابه‌جایی خط به سمت راستِ جهت حرکت. در هر رأس از بردار میانگین دو یال
   * استفاده می‌شود؛ برای خیابان‌های واقعی OSM که بیشترشان قوس ملایم دارند کافی است.
   */
  function offsetPolyline(points, offset) {
    const n = points.length;
    if (n < 2 || !offset) return points.map((p) => ({ x: p.x, y: p.y }));
    const out = [];
    for (let i = 0; i < n; i += 1) {
      let dx = 0;
      let dy = 0;
      if (i === 0) {
        dx = points[1].x - points[0].x;
        dy = points[1].y - points[0].y;
      } else if (i === n - 1) {
        dx = points[n - 1].x - points[n - 2].x;
        dy = points[n - 1].y - points[n - 2].y;
      } else {
        const d1 = unit(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
        const d2 = unit(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
        dx = d1.x + d2.x;
        dy = d1.y + d2.y;
      }
      const h = unit(dx, dy);
      const nx = -h.y; // نرمالِ سمت راست در دستگاه y رو به پایین
      const ny = h.x;
      const miter = i === 0 || i === n - 1 ? 1 : 1 / Math.max(0.55, Math.abs(h.x * (-h.y) + h.y * h.x));
      // miter محافظه‌کارانه: ضریب ثابت کوچک برای قوس‌های تند
      const scale = offset / Math.max(0.72, Math.min(1, miter));
      out.push({ x: points[i].x + nx * scale, y: points[i].y + ny * scale });
    }
    return out;
  }

  /** برش چندضلعی خطی از فاصلهٔ startDist تا endDist (هر دو بر حسب متر) */
  function slicePolyline(points, startDist, endDist) {
    const total = polylineLength(points);
    const a = clamp(startDist, 0, total);
    const b = clamp(endDist, 0, total);
    if (b - a < 0.05) return [];
    const out = [];
    let acc = 0;
    for (let i = 1; i < points.length; i += 1) {
      const p0 = points[i - 1];
      const p1 = points[i];
      const segLen = hypot(p1.x - p0.x, p1.y - p0.y);
      const segStart = acc;
      const segEnd = acc + segLen;
      if (segEnd > a && segStart < b) {
        const t0 = clamp((a - segStart) / Math.max(segLen, 1e-9), 0, 1);
        const t1 = clamp((b - segStart) / Math.max(segLen, 1e-9), 0, 1);
        if (out.length === 0) out.push({ x: p0.x + (p1.x - p0.x) * t0, y: p0.y + (p1.y - p0.y) * t0 });
        out.push({ x: p0.x + (p1.x - p0.x) * t1, y: p0.y + (p1.y - p0.y) * t1 });
      }
      acc = segEnd;
      if (acc >= b) break;
    }
    return out;
  }

  function poseAt(piece, distance) {
    const points = piece.points;
    const total = piece.length || 1;
    let remaining = clamp(distance, 0, total);
    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1];
      const b = points[i];
      const seg = hypot(b.x - a.x, b.y - a.y);
      if (remaining <= seg || i === points.length - 1) {
        const t = seg > 0 ? clamp(remaining / seg, 0, 1) : 0;
        return {
          x: a.x + (b.x - a.x) * t,
          y: a.y + (b.y - a.y) * t,
          angle: Math.atan2(b.y - a.y, b.x - a.x),
        };
      }
      remaining -= seg;
    }
    const last = points[points.length - 1];
    const prev = points[points.length - 2] || last;
    return { x: last.x, y: last.y, angle: Math.atan2(last.y - prev.y, last.x - prev.x) };
  }

  function firstCarOn(piece) {
    return piece.cars.length ? piece.cars[0] : null;
  }

  function sampleCubic(p0, p1, p2, p3, steps) {
    const pts = [];
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const mt = 1 - t;
      const a = mt * mt * mt;
      const b = 3 * mt * mt * t;
      const c = 3 * mt * t * t;
      const d = t * t * t;
      pts.push({
        x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
        y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
      });
    }
    return pts;
  }

  // ---------------------------------------------------------------
  // ساخت شبکه از دادهٔ واقعی
  // ---------------------------------------------------------------
  function createNetwork() {
    const data = REAL_NETWORK;
    const nodes = new Map();
    const links = new Map();
    const connectors = new Map();
    const actualNodes = [];
    const virtualNodes = [];
    const streetsById = new Map();

    for (const street of STREETS) streetsById.set(street.id, street);

    for (const nd of data.nodes) {
      const pos = geoToLocal(nd.lat, nd.lon);
      const node = {
        id: nd.id,
        kind: nd.kind,
        lat: nd.lat,
        lon: nd.lon,
        x: pos.x,
        y: pos.y,
        radius: 0,
        roadRank: 0,
        offset: 0,
        hasSignal: nd.hasSignal === true,
        incomingLinks: [],
        outgoingLinks: [],
        streetIds: new Set(),
      };
      nodes.set(node.id, node);
      if (node.kind === 'actual') actualNodes.push(node);
      else virtualNodes.push(node);
    }

    for (const seg of data.segments) {
      const street = streetsById.get(seg.streetId);
      if (!street) continue;
      const rank = STREET_CLASSES[street.roadClass].rank;
      for (const nodeId of [seg.from, seg.to]) {
        const node = nodes.get(nodeId);
        if (!node) continue;
        node.roadRank = Math.max(node.roadRank, rank);
        node.streetIds.add(seg.streetId);
      }
    }

    for (const node of actualNodes) {
      const rankClass = node.roadRank === 3 ? 'arterial' : node.roadRank === 2 ? 'collector' : 'alley';
      node.radius = STREET_CLASSES[rankClass].nodeRadius;
      // آفست فاز پایدار بر اساس موقعیت جغرافیایی؛ همهٔ چراغ‌ها هم‌زمان نیستند.
      node.offset = mod(Math.round(node.x * 0.08 + node.y * 0.05 + 23), 60);
    }

    function addDirectedLink(seg, forward) {
      const street = streetsById.get(seg.streetId);
      if (!street) return;
      const cls = STREET_CLASSES[street.roadClass];
      const fromId = forward ? seg.from : seg.to;
      const toId = forward ? seg.to : seg.from;
      const fromNode = nodes.get(fromId);
      const toNode = nodes.get(toId);
      if (!fromNode || !toNode) return;

      const geoPoints = forward ? seg.points : seg.points.slice().reverse();
      const rawPoints = geoPoints.map(([lat, lon]) => geoToLocal(lat, lon));
      const total = polylineLength(rawPoints);
      if (total <= fromNode.radius + toNode.radius + 2) return;
      const shifted = offsetPolyline(rawPoints, cls.laneOffset);
      const trimmed = slicePolyline(shifted, fromNode.radius, total - toNode.radius);
      if (trimmed.length < 2) return;
      const length = polylineLength(trimmed);
      if (length < 2) return;

      const start = trimmed[0];
      const end = trimmed[trimmed.length - 1];
      const axis = Math.abs(end.x - start.x) >= Math.abs(end.y - start.y) ? 'ew' : 'ns';
      const link = {
        id: `l:${seg.id}:${forward ? 'f' : 'r'}`,
        kind: 'link',
        segId: seg.id,
        fromId,
        toId,
        from: fromNode,
        to: toNode,
        streetId: street.id,
        roadClass: street.roadClass,
        axis,
        roadWidth: cls.width,
        laneOffset: cls.laneOffset,
        start,
        end,
        points: trimmed,
        length,
        cars: [],
        connectorList: [],
        isEntry: fromNode.kind === 'virtual',
        isExit: toNode.kind === 'virtual',
        signalNode: toNode.kind === 'actual' ? toNode : null,
        // همهٔ جهت‌های هندسی ساخته می‌شوند تا سناریوی «یک‌طرفه/تغییر جهت» بتواند
        // بدون بازسازی شبکه آن‌ها را فعال/غیرفعال کند.
        osmAllowed: Boolean(forward ? seg.allowFwd : seg.allowRev),
        directionEnabled: Boolean(forward ? seg.allowFwd : seg.allowRev),
        googleTraffic: GOOGLE_TRAFFIC && GOOGLE_TRAFFIC.links
          ? (GOOGLE_TRAFFIC.links[`l:${seg.id}:${forward ? 'f' : 'r'}`] || null)
          : null,
      };
      links.set(link.id, link);
      toNode.incomingLinks.push(link);
      fromNode.outgoingLinks.push(link);
    }

    for (const seg of data.segments) {
      addDirectedLink(seg, true);
      addDirectedLink(seg, false);
    }

    // ---- اتصال‌های داخل تقاطع‌ها ----
    for (const node of actualNodes) {
      for (const inLink of node.incomingLinks) {
        const ip = inLink.points;
        const inLen = ip.length;
        const hIn = unit(ip[inLen - 1].x - ip[inLen - 2].x, ip[inLen - 1].y - ip[inLen - 2].y);
        for (const outLink of node.outgoingLinks) {
          if (outLink.toId === inLink.fromId) continue; // دورزدن به همان لینک قبلی
          const op = outLink.points;
          const hOut = unit(op[1].x - op[0].x, op[1].y - op[0].y);
          const dot = clamp(hIn.x * hOut.x + hIn.y * hOut.y, -1, 1);
          const cross = hIn.x * hOut.y - hIn.y * hOut.x;
          if (dot < -0.92) continue;
          let turn;
          if (dot > 0.8) turn = 'straight';
          else if (cross > 0) turn = 'right';
          else turn = 'left';
          let points;
          if (turn === 'straight') {
            points = [inLink.end, outLink.start];
          } else {
            const d = hypot(outLink.start.x - inLink.end.x, outLink.start.y - inLink.end.y);
            const k = Math.max(1.2, d * 0.4);
            const c1 = { x: inLink.end.x + hIn.x * k, y: inLink.end.y + hIn.y * k };
            const c2 = { x: outLink.start.x - hOut.x * k, y: outLink.start.y - hOut.y * k };
            points = sampleCubic(inLink.end, c1, c2, outLink.start, 10);
          }
          const connector = {
            id: `c:${inLink.id}>${outLink.id}`,
            kind: 'connector',
            fromLinkId: inLink.id,
            toLinkId: outLink.id,
            fromLink: inLink,
            toLink: outLink,
            turn,
            streetId: outLink.streetId,
            points,
            length: polylineLength(points),
            cars: [],
          };
          connectors.set(connector.id, connector);
          inLink.connectorList.push(connector);
        }
      }
    }

    // ---- دروازه‌های ورود و خروج (گره‌های مجازی مرزی/بن‌بست) ----
    const gates = [];
    for (const link of links.values()) {
      if (link.isEntry) {
        gates.push({
          id: link.id,
          link,
          streetId: link.streetId,
          roadClass: link.roadClass,
          weight: STREET_CLASSES[link.roadClass].gateWeight,
          pending: 0,
        });
      }
    }
    gates.sort((a, b) => a.id.localeCompare(b.id));
    const totalWeight = gates.reduce((sum, gate) => sum + gate.weight, 0);
    for (const gate of gates) gate.share = gate.weight / totalWeight;

    const pieces = new Map();
    for (const link of links.values()) pieces.set(link.id, link);
    for (const connector of connectors.values()) pieces.set(connector.id, connector);

    return {
      nodes,
      actualNodes,
      virtualNodes,
      links,
      connectors,
      pieces,
      gates,
      signals: actualNodes.filter((node) => node.hasSignal).map((node) => ({ nodeId: node.id })),
      totalGateWeight: totalWeight,
    };
  }

  // ---------------------------------------------------------------
  // چراغ‌ها
  // ---------------------------------------------------------------
  function splitGreen(config) {
    const cycle = Math.max(20, Number(config.cycleSeconds) || 60);
    const yellow = clamp(Number(config.yellowSeconds) || YELLOW_SECONDS, 1, 6);
    const allRed = clamp(Number(config.allRedSeconds) || ALL_RED_SECONDS, 0, 3);
    const greenTotal = Math.max(6, cycle - 2 * (yellow + allRed));
    const share = clamp(Number(config.mainGreenShare) || 0.56, 0.2, 0.8);
    const ewGreen = clamp(Math.round(greenTotal * share), 4, greenTotal - 4);
    return { cycle, yellow, allRed, greenTotal, ewGreen, nsGreen: greenTotal - ewGreen };
  }

  function signalForAxis(axis, cyclePosition, config, timingOverride) {
    const t = timingOverride || splitGreen(config);
    let p = mod(cyclePosition, t.cycle);
    if (p < t.ewGreen) return axis === 'ew' ? 'green' : 'red';
    p -= t.ewGreen;
    if (p < t.yellow) return axis === 'ew' ? 'yellow' : 'red';
    p -= t.yellow;
    if (p < t.allRed) return 'red';
    p -= t.allRed;
    if (p < t.nsGreen) return axis === 'ns' ? 'green' : 'red';
    p -= t.nsGreen;
    if (p < t.yellow) return axis === 'ns' ? 'yellow' : 'red';
    return 'red';
  }

  // ---------------------------------------------------------------
  // کلاس اصلی شبیه‌سازی
  // ---------------------------------------------------------------
  class TrafficSimulation {
    constructor(options) {
      const opts = options || {};
      this.config = Object.assign({}, DEFAULTS, opts);
      delete this.config.streetLimits;
      delete this.config.closedStreets;
      this.streetLimits = Object.assign({}, DEFAULT_STREET_LIMITS);
      if (opts.streetLimits) {
        for (const street of STREETS) {
          if (opts.streetLimits[street.id] !== undefined) this.setStreetLimit(street.id, opts.streetLimits[street.id]);
        }
      }
      this.closedStreets = new Set();
      if (opts.closedStreets) {
        for (const streetId of opts.closedStreets) {
          if (STREET_BY_ID[streetId]) this.closedStreets.add(streetId);
        }
      }
      // وضعیت‌های سناریو (Modifier) — از موتور جدا نگه داشته می‌شوند تا
      // ScenarioManager بتواند هر کدام را مستقل اعمال/برگرداند.
      this.streetIncidentFactors = new Map();
      this.segmentIncidentFactors = new Map();
      this.streetDemandMultipliers = new Map();
      this.signalBiases = new Map();
      this.streetDirections = new Map();
      this.rng = mulberry32(this.config.seed || 1);
      this.network = createNetwork();
      this.demandScale = Number(REAL_NETWORK.meta.demandScale) || 1;
      this.highwayStreetIds = new Set(
        STREETS.filter((street) => /بزرگراه|آزادراه|اتوبان/.test(street.name)).map((street) => street.id)
      );
      this.nodes = this.network.nodes;
      this.links = this.network.links;
      this.connectors = this.network.connectors;
      this.pieces = this.network.pieces;
      this.gates = this.network.gates;
      this.connectorsByTarget = new Map();
      for (const connector of this.connectors.values()) {
        const targetId = connector.toLink.id;
        if (!this.connectorsByTarget.has(targetId)) this.connectorsByTarget.set(targetId, []);
        this.connectorsByTarget.get(targetId).push(connector);
      }
      this.cars = new Set();
      this.time = 0;
      this.startSeconds = 0;
      this.nextCarId = 1;
      this.enteredTotal = 0;
      this.exitedTotal = 0;
      this.turnedAway = 0;
      this.exitTimes = [];
      this.countersStartTime = 0;
      this.vehicleKm = 0;
      this.autoCrashesTotal = 0;
      this.crashedRemovedTotal = 0;
      this.redLightViolations = 0;
      this.collisions = [];
      this.collisionEvents = [];
      this.nextCollisionId = 1;
      this._nextCrashAtKm = this._drawCrashGapKm();
    }

    get daySeconds() {
      return mod(this.startSeconds + this.time, 86400);
    }
    get hour() {
      return this.daySeconds / 3600;
    }
    setStartSeconds(seconds) {
      this.startSeconds = mod(seconds, 86400);
      return this;
    }
    setHour(hour) {
      this.setStartSeconds(mod(hour, 24) * 3600);
      return this;
    }

    applyConfig(patch) {
      if (!patch) return this;
        const allowed = [
        'cycleSeconds', 'mainGreenShare', 'demandFactor',
        'yellowSeconds', 'allRedSeconds', 'straightProbability',
        'crashRatePerMillionVehKm', 'crashDurationSeconds',
        'highwayGateBoost',
      ];
      for (const key of allowed) {
        if (patch[key] !== undefined && Number.isFinite(Number(patch[key]))) {
          this.config[key] = Number(patch[key]);
        }
      }
      if (patch.streetLimits) {
        for (const street of STREETS) {
          if (patch.streetLimits[street.id] !== undefined) {
            this.setStreetLimit(street.id, patch.streetLimits[street.id]);
          }
        }
      }
      if (Array.isArray(patch.closedStreets)) {
        for (const street of STREETS) {
          this.setStreetClosed(street.id, patch.closedStreets.includes(street.id));
        }
      }
      return this;
    }

    getDemandPerHour() {
      return demandPerHour(this.hour) * this.config.demandFactor * this.demandScale;
    }
    getCycleTiming() {
      return splitGreen(this.config);
    }
    getStreetLimit(streetId) {
      return this.streetLimits[streetId] !== undefined ? this.streetLimits[streetId] : 30;
    }
    setStreetLimit(streetId, kmh) {
      if (!STREET_BY_ID[streetId]) return false;
      const value = Number(kmh);
      if (!Number.isFinite(value)) return false;
      this.streetLimits[streetId] = Math.round(clamp(value, 8, 80));
      return true;
    }

    // ---------------- اصلاح‌کننده‌های سناریو ----------------

    setStreetIncident(streetId, factor) {
      if (!STREET_BY_ID[streetId]) return false;
      const value = Number(factor);
      if (!Number.isFinite(value)) return false;
      const normalized = clamp(value, 0.05, 1);
      if (normalized >= 0.999) this.streetIncidentFactors.delete(streetId);
      else this.streetIncidentFactors.set(streetId, normalized);
      return true;
    }
    getStreetIncident(streetId) {
      return this.streetIncidentFactors.get(streetId) || 1;
    }

    setSegmentIncident(segmentId, factor) {
      if (!segmentId) return false;
      const value = Number(factor);
      if (!Number.isFinite(value)) return false;
      const normalized = clamp(value, 0.05, 1);
      if (normalized >= 0.999) this.segmentIncidentFactors.delete(segmentId);
      else this.segmentIncidentFactors.set(segmentId, normalized);
      return true;
    }
    getSegmentIncident(segmentId) {
      return this.segmentIncidentFactors.get(segmentId) || 1;
    }

    setStreetDemandMultiplier(streetId, multiplier) {
      if (!STREET_BY_ID[streetId]) return false;
      const value = Number(multiplier);
      if (!Number.isFinite(value)) return false;
      const normalized = clamp(value, 0.05, 3);
      if (Math.abs(normalized - 1) < 1e-9) this.streetDemandMultipliers.delete(streetId);
      else this.streetDemandMultipliers.set(streetId, normalized);
      return true;
    }
    getStreetDemandMultiplier(streetId) {
      return this.streetDemandMultipliers.get(streetId) || 1;
    }

    setSignalGreenBias(nodeId, seconds) {
      const node = this.nodes.get(nodeId);
      if (!node || !node.hasSignal) return false;
      const value = clamp(Number(seconds) || 0, -20, 20);
      if (Math.abs(value) < 1e-6) this.signalBiases.delete(nodeId);
      else this.signalBiases.set(nodeId, value);
      return true;
    }
    getSignalGreenBias(nodeId) {
      return this.signalBiases.get(nodeId) || 0;
    }
    signalNodesForStreet(streetId) {
      return this.network.signals
        .map((entry) => this.nodes.get(entry.nodeId))
        .filter((node) => node.streetIds.has(streetId));
    }

    /**
     * تغییر جهت خیابان: 'osm' | 'two-way' | 'forward' | 'reverse'
     * forward/reverse نسبت به محور اصلی خیابان (street.axis) تعریف می‌شوند.
     * همهٔ لینک‌های هر دو جهت از ابتدا ساخته شده‌اند؛ اینجا فقط فعال/غیرفعال می‌شوند.
     */
    setStreetDirection(streetId, mode) {
      const street = STREET_BY_ID[streetId];
      if (!street || !['osm', 'two-way', 'forward', 'reverse'].includes(mode)) return false;
      const previous = this.streetDirections.get(streetId) || 'osm';
      if (previous === mode) return false;
      if (mode === 'osm') this.streetDirections.delete(streetId);
      else this.streetDirections.set(streetId, mode);
      const axis = street.axis === 'ns' ? { x: 0, y: 1 } : { x: 1, y: 0 };
      const sign = mode === 'reverse' ? -1 : 1;
      for (const link of this.links.values()) {
        if (link.streetId !== streetId) continue;
        if (mode === 'osm') link.directionEnabled = link.osmAllowed;
        else if (mode === 'two-way') link.directionEnabled = true;
        else {
          const dot = ((link.end.x - link.start.x) * axis.x + (link.end.y - link.start.y) * axis.y) * sign;
          link.directionEnabled = Math.abs(dot) > 1e-6 ? dot > 0 : link.osmAllowed;
        }
      }
      // مسیرهای ازپیش‌برنامه‌ریزی‌شده ممکن است به لینکِ غیرفعال بروند؛ پاک می‌شوند
      // و در نخستین فرصت با جهت‌های تازه دوباره انتخاب می‌شوند.
      for (const car of this.cars) {
        if (!car.nextConnectorId) continue;
        car.nextConnectorId = null;
        car.nextTurn = null;
      }
      this._redistributePendingFromInactiveGates();
      return true;
    }
    getStreetDirectionMode(streetId) {
      return this.streetDirections.get(streetId) || 'osm';
    }

    _isGateActive(gate) {
      return Boolean(gate.link.directionEnabled) && !this.isStreetClosed(gate.streetId);
    }
    _gateWeight(gate) {
      const highwayBoost = this.highwayStreetIds.has(gate.streetId)
        ? (Number(this.config.highwayGateBoost) || 1)
        : 1;
      return gate.weight * (this.streetDemandMultipliers.get(gate.streetId) || 1) * highwayBoost;
    }

    _redistributePendingFromInactiveGates() {
      let total = 0;
      for (const gate of this.gates) {
        if (gate.pending > 0 && !this._isGateActive(gate)) {
          total += gate.pending;
          gate.pending = 0;
        }
      }
      if (!total) return;
      const openGates = this.gates.filter((gate) => this._isGateActive(gate));
      if (!openGates.length) {
        this.turnedAway += total;
        return;
      }
      const totalWeight = openGates.reduce((sum, gate) => sum + this._gateWeight(gate), 0);
      let assigned = 0;
      openGates.forEach((gate, index) => {
        const add = index === openGates.length - 1
          ? total - assigned
          : Math.floor(total * (this._gateWeight(gate) / totalWeight));
        gate.pending += add;
        assigned += add;
      });
    }
    isStreetClosed(streetId) {
      return this.closedStreets.has(streetId);
    }

    /** بستن/بازکردن کامل یک خیابان (همهٔ قطعه‌های هم‌نام) */
    setStreetClosed(streetId, closed) {
      if (!STREET_BY_ID[streetId]) return false;
      const wantClosed = Boolean(closed);
      const has = this.closedStreets.has(streetId);
      if (wantClosed === has) return false;

      if (wantClosed) {
        this.closedStreets.add(streetId);
        for (const car of this.cars) {
          if (!car.nextConnectorId) continue;
          const conn = this.connectors.get(car.nextConnectorId);
          if (conn && conn.toLink.streetId === streetId && conn.fromLink.streetId !== streetId) {
            car.nextConnectorId = null;
            car.nextTurn = null;
          }
        }
        this._redistributePendingFromInactiveGates();
      } else {
        this.closedStreets.delete(streetId);
      }
      return true;
    }

    _redistributePendingFromClosedGates() {
      let total = 0;
      for (const gate of this.gates) {
        if (gate.pending > 0 && this.isStreetClosed(gate.streetId)) {
          total += gate.pending;
          gate.pending = 0;
        }
      }
      if (!total) return;
      const openGates = this.gates.filter((gate) => !this.isStreetClosed(gate.streetId));
      if (!openGates.length) {
        this.turnedAway += total;
        return;
      }
      const totalWeight = openGates.reduce((sum, gate) => sum + gate.weight, 0);
      let assigned = 0;
      openGates.forEach((gate, index) => {
        const add = index === openGates.length - 1
          ? total - assigned
          : Math.floor(total * (gate.weight / totalWeight));
        gate.pending += add;
        assigned += add;
      });
    }

    signalStateAt(node, t) {
      if (!node.hasSignal) return { ew: 'green', ns: 'green' };
      const p = t - node.offset;
      const base = splitGreen(this.config);
      const bias = this.signalBiases.get(node.id) || 0;
      const ewGreen = clamp(base.ewGreen + bias, 4, base.greenTotal - 4);
      const timing = Object.assign({}, base, { ewGreen, nsGreen: base.greenTotal - ewGreen });
      return {
        ew: signalForAxis('ew', p, this.config, timing),
        ns: signalForAxis('ns', p, this.config, timing),
      };
    }
    linkSignalState(link, t) {
      if (!link.signalNode || !link.signalNode.hasSignal) return 'green';
      const state = this.signalStateAt(link.signalNode, t === undefined ? this.time : t);
      return link.axis === 'ew' ? state.ew : state.ns;
    }
    getSignalSnapshot(t) {
      const time = t === undefined ? this.time : t;
      const out = new Map();
      for (const { nodeId } of this.network.signals) {
        out.set(nodeId, this.signalStateAt(this.nodes.get(nodeId), time));
      }
      return out;
    }

    desiredSpeedFor(car, piece) {
      const streetLimit = this.getStreetLimit(piece.streetId);
      const googleFactor = this.googleSpeedFactorFor(piece);
      const incidentFactor = this.incidentSpeedFactorFor(piece);
      if (piece.kind === 'connector') {
        const limit = piece.turn === 'straight' ? streetLimit : Math.min(streetLimit, RIGHT_TURN_SPEED_KMH);
        return Math.max(0.5, limit * KMH_TO_MS * car.driverFactor * googleFactor * incidentFactor);
      }
      let limit = streetLimit;
      if (piece.signalNode && car.nextConnectorId) {
        const conn = this.connectors.get(car.nextConnectorId);
        if (conn && conn.turn !== 'straight') {
          limit = Math.min(limit, RIGHT_TURN_SPEED_KMH, this.getStreetLimit(conn.toLink.streetId));
        }
      }
      return Math.max(0.5, limit * KMH_TO_MS * Math.max(0.5, car.driverFactor) * googleFactor * incidentFactor);
    }

    /**
     * ضریب سرعت مشاهده‌شده در اسنپ‌شات ترافیک Google Maps برای این لینک.
     * برای اتصال‌های داخل تقاطع از لینک مقصد استفاده می‌شود. لینک‌های بدون
     * پوشش Google، ضریب ۱ (رفتار عادی) دارند.
     */
    googleSpeedFactorFor(piece) {
      const link = piece.kind === 'link' ? piece : piece.toLink;
      const record = link && link.googleTraffic;
      const factor = record && Number(record.factor);
      return Number.isFinite(factor) && factor > 0 ? clamp(factor, 0.05, 1) : 1;
    }

    incidentSpeedFactorFor(piece) {
      const link = piece.kind === 'link' ? piece : piece.toLink;
      if (!link) return 1;
      return Math.min(
        this.streetIncidentFactors.get(link.streetId) || 1,
        link.segId ? (this.segmentIncidentFactors.get(link.segId) || 1) : 1
      );
    }

    _connectorIsUsable(conn) {
      return Boolean(conn) && conn.toLink.directionEnabled && !this.isStreetClosed(conn.toLink.streetId);
    }

    /**
     * برای خودرویی که در خیابانِ تازه‌بسته گیر افتاده، ادامه در همان خیابان
     * تا نزدیک‌ترین خروج مجاز است (جریان ورودی جدید به آن خیابان مسدود است).
     */
    _connectorIsUsableFor(conn, fromLink) {
      if (!conn) return false;
      if (this.isStreetClosed(conn.toLink.streetId)) {
        return this.isStreetClosed(fromLink.streetId) && conn.toLink.streetId === fromLink.streetId;
      }
      if (conn.toLink.directionEnabled) return true;
      // خودرویی که در اثر تغییر جهت/یک‌طرفه‌شدن داخل لینکِ حالا خلاف‌جهت افتاده
      // می‌تواند در همان خیابان تا خروج ادامه دهد؛ ورود تازه ممنوع است.
      return fromLink.directionEnabled === false && conn.toLink.streetId === fromLink.streetId;
    }

    _hasOpenExit(link) {
      for (const conn of link.connectorList) {
        if (this._connectorIsUsableFor(conn, link)) return true;
      }
      return false;
    }

    _chooseConnector(link, car) {
      if (!link.signalNode) return;
      if (car.nextConnectorId) {
        const current = this.connectors.get(car.nextConnectorId);
        if (this._connectorIsUsableFor(current, link)) return;
        car.nextConnectorId = null;
        car.nextTurn = null;
      }
      const usable = link.connectorList.filter((conn) => this._connectorIsUsableFor(conn, link));
      if (!usable.length) return;
      const straight = usable.filter((conn) => conn.turn === 'straight');
      const right = usable.filter((conn) => conn.turn === 'right');
      const left = usable.filter((conn) => conn.turn === 'left');
      // همهٔ خروج‌های مجاز (مستقیم، راست و چپ) جزو گزینه‌های راننده‌اند؛
      // هزینهٔ گردش فقط احتمال انتخاب را کم می‌کند، نه اینکه مسیری را ممنوع کند.
      const pool = usable;
      if (!pool || !pool.length) return;
      // انتخاب بر اساس هزینهٔ تقریبی مسیر: زمان سفر آزاد + تأثیر ازدحام/تصادف
      // + جریمهٔ گردش. به‌جای همیشه‌انتخابِ کم‌هزینه‌ترین گزینه، از توزیع نرم
      // (softmax) استفاده می‌شود تا خودروها در خیابان‌های محلی و فرعی هم پخش شوند.
      const costs = [];
      let minCost = Infinity;
      let maxCost = -Infinity;
      for (const candidate of pool) {
        const out = candidate.toLink;
        const freeSpeed = Math.max(
          1.2,
          this.getStreetLimit(out.streetId) * KMH_TO_MS *
            this.googleSpeedFactorFor(candidate) * this.incidentSpeedFactorFor(candidate)
        );
        const density = clamp(out.cars.length / Math.max(1, out.length / 12), 0, 1.5);
        const congestion = 1 + 2.5 * density * density;
        const turnPenalty = candidate.turn === 'straight' ? 0 : 4;
        const cost = (out.length / freeSpeed) * congestion + turnPenalty;
        costs.push(cost);
        if (cost < minCost) minCost = cost;
        if (cost > maxCost) maxCost = cost;
      }
      // دما = ۱۰۰ ثانیه: مسیرهای کمی کندتر هم شانس واقعی انتخاب دارند؛
      // تصادف یا صف طولانی همچنان وزن گزینه را به‌شدت کم می‌کند.
      const weights = costs.map((cost) => Math.exp(-(cost - minCost) / 100));
      const totalWeight = weights.reduce((sum, w) => sum + w, 0);
      let pick = this.rng() * totalWeight;
      let index = 0;
      while (index < weights.length - 1 && pick > weights[index]) {
        pick -= weights[index];
        index += 1;
      }
      const conn = pool[index];
      car.nextConnectorId = conn.id;
      car.nextTurn = conn.turn;
    }

    _createCar(link) {
      const driverFactor = 0.88 + this.rng() * 0.17;
      const lengthM = CAR_LENGTH_M * (0.96 + this.rng() * 0.1);
      const color = CAR_COLORS[Math.floor(this.rng() * CAR_COLORS.length)];
      const car = {
        id: this.nextCarId++,
        pieceId: link.id,
        s: 0,
        v: Math.min(5.5, 1.2 + this.rng() * 3.2),
        driverFactor,
        length: lengthM,
        width: 1.9,
        color,
        enteredAt: this.time,
        nextConnectorId: null,
        nextTurn: null,
        _acc: 0,
      };
      link.cars.unshift(car);
      this.cars.add(car);
      this.enteredTotal += 1;
      return car;
    }

    _canInsertIntoEntry(link) {
      if (!link.cars.length) return true;
      const first = link.cars[0];
      return first.s - first.length >= IDM.s0 + 1.5;
    }

    _generateArrivals(dt) {
      const rate = this.getDemandPerHour() / 3600;
      if (rate <= 0) return;
      const openGates = this.gates.filter((gate) => this._isGateActive(gate));
      if (!openGates.length) return;
      const totalWeight = openGates.reduce((sum, gate) => sum + this._gateWeight(gate), 0);
      for (const gate of openGates) {
        const lambda = rate * (this._gateWeight(gate) / totalWeight) * dt;
        if (lambda > 0) gate.pending += samplePoisson(lambda, this.rng);
        if (gate.pending > 80) {
          this.turnedAway += gate.pending - 80;
          gate.pending = 80;
        }
      }
    }

    _admitFromGates() {
      for (const gate of this.gates) {
        if (gate.pending <= 0 || !this._isGateActive(gate)) continue;
        if (this._canInsertIntoEntry(gate.link)) {
          this._createCar(gate.link);
          gate.pending -= 1;
        }
      }
    }

    _planRoutes() {
      for (const link of this.links.values()) {
        if (!link.signalNode) continue;
        for (const car of link.cars) {
          if (car.nextConnectorId) {
            const conn = this.connectors.get(car.nextConnectorId);
            if (!this._connectorIsUsableFor(conn, link)) {
              car.nextConnectorId = null;
              car.nextTurn = null;
            }
          }
          if (!car.nextConnectorId && car.s >= link.length - DECISION_DISTANCE) {
            this._chooseConnector(link, car);
          }
        }
      }
    }

    _idmAccel(car, v0, gap, leadV) {
      const g = Math.max(0.05, gap);
      const dv = car.v - leadV;
      const sStar = IDM.s0 + Math.max(0, car.v * IDM.T + (car.v * dv) / (2 * Math.sqrt(IDM.a * IDM.b)));
      const ratio = car.v / Math.max(0.5, v0);
      let acc = IDM.a * (1 - Math.pow(ratio, IDM.delta) - Math.pow(sStar / g, 2));
      if (g < 0.15 && car.v > 0.1) acc = Math.min(acc, -IDM.bMax);
      return clamp(acc, -IDM.bMax, IDM.a);
    }

    _freeAccel(car, v0) {
      const ratio = car.v / Math.max(0.5, v0);
      return clamp(IDM.a * (1 - Math.pow(ratio, IDM.delta)), -IDM.bMax, IDM.a);
    }

    _computeAccelerations() {
      for (const piece of this.pieces.values()) {
        const cars = piece.cars;
        for (let i = cars.length - 1; i >= 0; i -= 1) {
          const car = cars[i];
          if (car.crashed) {
            car._acc = 0;
            car.v = 0;
            continue;
          }
          const v0 = this.desiredSpeedFor(car, piece);
          const leader = i + 1 < cars.length ? cars[i + 1] : null;
          let acc;

          if (leader) {
            acc = this._idmAccel(car, v0, leader.s - leader.length - car.s, leader.v);
          } else if (piece.kind === 'connector') {
            // اگر لینک بعدی تازه بسته شده باشد، خودرو داخل اتصال تکمیل می‌کند.
            const out = piece.toLink;
            const nextLeader = firstCarOn(out);
            if (nextLeader) {
              const gap = (piece.length - car.s) + nextLeader.s - nextLeader.length;
              acc = this._idmAccel(car, v0, gap, nextLeader.v);
            } else {
              acc = this._freeAccel(car, v0);
            }
          } else if (!piece.signalNode) {
            acc = this._freeAccel(car, v0);
          } else {
            const state = this.linkSignalState(piece, this.time);
            const stopPos = piece.length - STOP_BUFFER;
            const gapLine = Math.max(0, stopPos - car.s);
            const committed = car.s >= stopPos;
            const hasOpenExit = this._hasOpenExit(piece);
            let allowed;
            if (!hasOpenExit) {
              allowed = false;
            } else if (committed) {
              allowed = true;
            } else if (state === 'green') {
              allowed = true;
            } else {
              // زرد هم «توقف» است: فقط ورود در سبز مجاز است و خودرویی که هنوز
              // پشت خط ایست است نباید در زرد/قرمز از خط بگذرد.
              allowed = false;
            }

            if (!allowed) {
              acc = this._idmAccel(car, v0, gapLine, 0);
            } else {
              if (!car.nextConnectorId && car.s >= stopPos - DECISION_DISTANCE) {
                this._chooseConnector(piece, car);
              }
              const conn = car.nextConnectorId ? this.connectors.get(car.nextConnectorId) : null;
              if (!conn || !this._connectorIsUsableFor(conn, piece)) {
                acc = this._idmAccel(car, v0, gapLine, 0);
              } else {
                const firstConn = firstCarOn(conn);
                if (firstConn) {
                  const gap = (piece.length - car.s) + firstConn.s - firstConn.length;
                  acc = this._idmAccel(car, v0, gap, firstConn.v);
                } else {
                  const out = conn.toLink;
                  const firstOut = firstCarOn(out);
                  // «داخل تقاطع را قفل نکن»: جا برای عبور کامل خودرو از تقاطع باشد.
                  const clearance = !firstOut ||
                    (firstOut.s - firstOut.length) >= car.length + IDM.s0 + 1.2;
                  if (!clearance) {
                    acc = this._idmAccel(car, v0, gapLine, 0);
                  } else if (firstOut) {
                    const gap = (piece.length - car.s) + conn.length + firstOut.s - firstOut.length;
                    acc = this._idmAccel(car, v0, gap, firstOut.v);
                  } else {
                    acc = this._freeAccel(car, v0);
                  }
                }
              }
            }
          }
          car._acc = acc;
        }
      }
    }

    _integrate(dt) {
      for (const piece of this.pieces.values()) {
        for (const car of piece.cars) {
          if (car.crashed) {
            car.v = 0;
            car._acc = 0;
            continue;
          }
          const oldS = car.s;
          let v = car.v + car._acc * dt;
          if (!(v > 0)) v = 0;
          car.v = v;
          car.s += v * dt;
          if (piece.kind === 'link' && piece.signalNode && piece.signalNode.hasSignal) {
            const stopPos = piece.length - STOP_BUFFER;
            if (oldS < stopPos && car.s >= stopPos && this.linkSignalState(piece, this.time) !== 'green') {
              // ترمز اضطراری در مرز توقف: ورود فقط در سبز مجاز است.
              car.s = Math.max(oldS, stopPos - 0.05);
              car.v = 0;
              car._acc = 0;
            }
          }
          if (!Number.isFinite(car.s) || !Number.isFinite(car.v)) {
            car.s = Math.min(car.s || 0, Math.max(0, piece.length - 0.5));
            car.v = 0;
            car._acc = 0;
          }
        }
      }
    }

    _transferFromLinkToConnector(link, car, conn) {
      const firstConn = firstCarOn(conn);
      const firstOut = firstCarOn(conn.toLink);
      let blocked = false;
      if (firstConn) {
        const gap = firstConn.s - firstConn.length;
        if (gap < IDM.s0 * 0.35) blocked = true;
      } else if (firstOut) {
        const clearance = (firstOut.s - firstOut.length) >= car.length + IDM.s0 + 1.2;
        if (!clearance) blocked = true;
      }
      // حق تقدم در محل ادغام: تا وقتی خودرویی از اتصال دیگر در راه همین
      // لینک مقصد است، خودروی تازه وارد اتصال نمی‌شود (جلوگیری از برخورد
      // خودروهای دو مسیر مختلف که به یک لینک می‌رسند).
      if (!blocked) {
        const rivals = this.connectorsByTarget.get(conn.toLink.id) || [];
        for (const other of rivals) {
          if (other !== conn && other.cars.length > 0) {
            blocked = true;
            break;
          }
        }
      }
      if (blocked) {
        car.s = Math.min(car.s, link.length - 0.02);
        car.v = 0;
        return false;
      }
      const remaining = car.s - link.length;
      link.cars.pop();
      car.pieceId = conn.id;
      car.s = Math.max(0, remaining);
      car.nextConnectorId = null;
      car.nextTurn = null;
      let idx = conn.cars.length;
      while (idx > 0 && conn.cars[idx - 1].s > car.s) idx -= 1;
      conn.cars.splice(idx, 0, car);
      return true;
    }

    _transferFromConnectorToLink(conn, car) {
      const out = conn.toLink;
      const firstOut = firstCarOn(out);
      const remaining = car.s - conn.length;
      if (firstOut) {
        const gap = firstOut.s - firstOut.length - remaining;
        // فاصلهٔ امنیتی کمی بزرگ‌تر از جابه‌جایی یک گام (dt×v) تا عبور از مرز
        // اتصال/لینک باعث تداخل لحظه‌ای نشود.
        if (gap < 1.0) {
          car.s = conn.length - 0.02;
          car.v = 0;
          return false;
        }
      }
      conn.cars.pop();
      car.pieceId = out.id;
      car.s = Math.max(0, remaining);
      let idx = out.cars.length;
      while (idx > 0 && out.cars[idx - 1].s > car.s) idx -= 1;
      out.cars.splice(idx, 0, car);
      return true;
    }

    _handleTransitions() {
      for (const link of this.links.values()) {
        while (link.cars.length) {
          const car = link.cars[link.cars.length - 1];
          if (car.s < link.length) break;
          if (link.isExit) {
            link.cars.pop();
            this.cars.delete(car);
            this.exitedTotal += 1;
            this.exitTimes.push(this.time);
            continue;
          }
          if (!car.nextConnectorId) this._chooseConnector(link, car);
          const conn = car.nextConnectorId ? this.connectors.get(car.nextConnectorId) : null;
          if (!conn || !this._connectorIsUsableFor(conn, link)) {
            car.s = Math.min(car.s, link.length - 0.02);
            car.v = 0;
            break;
          }
          if (!this._transferFromLinkToConnector(link, car, conn)) break;
        }
      }
      for (const conn of this.connectors.values()) {
        while (conn.cars.length) {
          const car = conn.cars[conn.cars.length - 1];
          if (car.s < conn.length) break;
          if (!this._transferFromConnectorToLink(conn, car)) break;
        }
      }
    }

    _sortPieces() {
      for (const piece of this.pieces.values()) {
        if (piece.cars.length > 1) piece.cars.sort((a, b) => a.s - b.s);
      }
    }

    // ---------------------------------------------------------------
    // برخورد خودکار بین دو خودروی در حال حرکت
    // ---------------------------------------------------------------
    _drawCrashGapKm() {
      const rate = Math.max(0, Number(this.config.crashRatePerMillionVehKm) || 0) * 1e-6;
      if (!(rate > 0)) return Infinity;
      return -Math.log(Math.max(1e-12, 1 - this.rng())) / rate;
    }

    _findCollisionCandidate() {
      const candidates = [];
      for (const link of this.links.values()) {
        if (!link.directionEnabled) continue;
        const cars = link.cars;
        for (let i = 0; i < cars.length - 1; i += 1) {
          const follower = cars[i];
          const leader = cars[i + 1];
          if (follower.crashed || leader.crashed) continue;
          const gap = leader.s - leader.length - follower.s;
          // برخورد فقط وقتی رخ می‌دهد که دو خودرو در حال حرکت و در فاصلهٔ
          // تعقیب نزدیک باشند؛ خودروهای پارک‌شده/متوقف جزو این رخداد نیستند.
          if (follower.v > 1.2 && leader.v > 0.8 && gap >= 0 && gap <= Math.max(2.2, follower.v * 1.4)) {
            candidates.push({ link, follower, leader, gap });
          }
        }
      }
      if (!candidates.length) return null;
      return candidates[Math.floor(this.rng() * candidates.length)];
    }

    _triggerCollision(candidate) {
      const { link, follower, leader, gap } = candidate;
      const crash = {
        id: this.nextCollisionId,
        time: this.time,
        endsAt: this.time + Math.max(30, Number(this.config.crashDurationSeconds) || 240),
        linkId: link.id,
        streetId: link.streetId,
        segmentId: link.segId,
        s: leader.s - leader.length / 2,
        gap,
        carIds: [follower.id, leader.id],
        carRefs: [follower, leader],
      };
      // فاصله را برای نمایش «برخورد» در حد صفر می‌گذاریم، ولی خودروها را از لینک
      // حذف نمی‌کنیم؛ همین دو خودرو قطعه را تا رسیدن امداد مسدود نگه می‌دارند.
      follower.s = Math.max(0, Math.min(follower.s, leader.s - leader.length - 0.05));
      for (const car of crash.carRefs) {
        car.crashed = true;
        car.crashId = crash.id;
        car.v = 0;
        car._acc = 0;
        car.nextConnectorId = null;
        car.nextTurn = null;
      }
      this.collisions.push(crash);
      this.collisionEvents.push({
        id: crash.id,
        time: crash.time,
        endedAt: null,
        linkId: crash.linkId,
        streetId: crash.streetId,
        carIds: crash.carIds.slice(),
        gap: Math.round(gap * 10) / 10,
      });
      if (this.collisionEvents.length > 200) this.collisionEvents.shift();
      this.autoCrashesTotal += 1;
      this.nextCollisionId += 1;
    }

    _updateCollisions(dt) {
      const now = this.time;
      if (this.collisions.length) {
        const remain = [];
        for (const crash of this.collisions) {
          if (now >= crash.endsAt) {
            const event = this.collisionEvents.find((entry) => entry.id === crash.id);
            if (event) event.endedAt = now;
            for (const car of crash.carRefs) {
              const piece = this.pieces.get(car.pieceId);
              if (piece) {
                const idx = piece.cars.indexOf(car);
                if (idx >= 0) piece.cars.splice(idx, 1);
              }
              this.cars.delete(car);
            }
            this.crashedRemovedTotal += crash.carRefs.length;
          } else {
            remain.push(crash);
          }
        }
        this.collisions = remain;
      }

      let km = 0;
      for (const car of this.cars) {
        if (!car.crashed) km += (car.v * dt) / 1000;
      }
      this.vehicleKm += km;
      if ((Number(this.config.crashRatePerMillionVehKm) || 0) > 0 && this.vehicleKm >= this._nextCrashAtKm) {
        const candidate = this._findCollisionCandidate();
        if (candidate) {
          this._triggerCollision(candidate);
          this._nextCrashAtKm = this.vehicleKm + this._drawCrashGapKm();
        }
      }
    }

    step(dt) {
      const h = dt === undefined ? (this.config.dt || 0.05) : dt;
      if (!(h > 0)) return;
      this._sortPieces();
      this.time += h;
      this._generateArrivals(h);
      this._admitFromGates();
      this._planRoutes();
      this._computeAccelerations();
      this._integrate(h);
      this._handleTransitions();
      this._sortPieces();
      this._updateCollisions(h);
    }

    warmup(seconds, dt) {
      const h = dt || 0.05;
      const n = Math.max(0, Math.round(seconds / h));
      for (let i = 0; i < n; i += 1) this.step(h);
      return this;
    }

    resetCounters() {
      this.enteredTotal = 0;
      this.exitedTotal = 0;
      this.turnedAway = 0;
      this.crashedRemovedTotal = 0;
      this.exitTimes = [];
      this.countersStartTime = this.time;
      return this;
    }

    rebaseCounters() {
      this.enteredTotal = this.cars.size;
      this.exitedTotal = 0;
      this.turnedAway = 0;
      this.crashedRemovedTotal = 0;
      // تاریخچهٔ خروجی‌های اخیر (warmup) را نگه می‌داریم تا شاخص «خروجی شبکه»
      // از همان ابتدای نمایش عددی واقع‌بینانه باشد؛ پنجرهٔ آن ۶۰ ثانیهٔ اخیر است.
      this.countersStartTime = Math.max(0, this.time - 60);
      this.nextCarId = Math.max(1, this.nextCarId);
      return this;
    }

    stats() {
      let sumSpeed = 0;
      let slow = 0;
      for (const car of this.cars) {
        const kmh = car.v * 3.6;
        sumSpeed += kmh;
        if (kmh < 5) slow += 1;
      }
      const active = this.cars.size;
      const avgSpeedKmh = active ? sumSpeed / active : 0;
      const cutoff = this.time - 60;
      while (this.exitTimes.length && this.exitTimes[0] < cutoff) this.exitTimes.shift();
      const windowSeconds = Math.max(1, Math.min(60, this.time - this.countersStartTime));
      const throughputPerHour = this.exitTimes.length * (3600 / windowSeconds);
      return {
        active,
        avgSpeedKmh,
        slowShare: active ? slow / active : 0,
        stoppedCount: slow,
        exitedTotal: this.exitedTotal,
        enteredTotal: this.enteredTotal,
        turnedAway: this.turnedAway,
        throughputPerHour,
        demandPerHour: this.getDemandPerHour(),
        hour: this.hour,
        daySeconds: this.daySeconds,
        time: this.time,
        pendingAtGates: this.gates.reduce((sum, gate) => sum + gate.pending, 0),
        closedStreets: this.closedStreets.size,
        carsOnClosedLinks: this._carsOnClosedLinks(),
        vehicleKm: this.vehicleKm,
        autoCrashesTotal: this.autoCrashesTotal,
        crashedRemovedTotal: this.crashedRemovedTotal,
        redLightViolations: this.redLightViolations,
        activeCollisions: this.collisions.length,
        crashRatePerMillionVehKm: Number(this.config.crashRatePerMillionVehKm) || 0,
      };
    }

    _carsOnClosedLinks() {
      if (!this.closedStreets.size) return 0;
      let n = 0;
      for (const car of this.cars) {
        const piece = this.pieces.get(car.pieceId);
        if (piece && piece.kind === 'link' && this.isStreetClosed(piece.streetId)) n += 1;
      }
      return n;
    }

    linkFlow(link) {
      const cars = link.cars;
      const count = cars.length;
      if (!count) return { count: 0, ratio: null, avgSpeedKmh: 0, level: 'empty' };
      let sumV = 0;
      let sumV0 = 0;
      for (const car of cars) {
        sumV += car.v;
        // مبنای رنگ جریان، سرعت بدون اثر تصادف است تا تصادف در نقشه هم قرمز/کند دیده شود.
        sumV0 += this.getStreetLimit(link.streetId) * KMH_TO_MS *
          this.googleSpeedFactorFor(link) * Math.max(0.5, car.driverFactor);
      }
      const ratio = sumV0 > 0 ? sumV / sumV0 : 0;
      let level;
      if (ratio >= 0.55) level = 'free';
      else if (count >= 2 && ratio < 0.28) level = 'jam';
      else level = 'busy';
      return {
        count,
        ratio,
        avgSpeedKmh: (sumV / count) * 3.6,
        level,
      };
    }

    validate() {
      const issues = [];
      const tol = 0.35;
      for (const piece of this.pieces.values()) {
        for (let i = 0; i < piece.cars.length; i += 1) {
          const car = piece.cars[i];
          if (!Number.isFinite(car.s) || !Number.isFinite(car.v)) {
            issues.push(`NaN در خودرو ${car.id}`);
            continue;
          }
          if (car.s < -0.3 || car.s > piece.length + tol) {
            issues.push(`موقعیت خارج از قطعه: ${car.id} (${car.s.toFixed(1)}/${piece.length.toFixed(1)})`);
          }
          if (car.v < -1e-6) issues.push(`سرعت منفی: ${car.id}`);
          if (i + 1 < piece.cars.length) {
            const leader = piece.cars[i + 1];
            const gap = leader.s - leader.length - car.s;
            if (gap < -tol) issues.push(`تداخل در ${piece.id}: ${car.id} -> ${leader.id} (${gap.toFixed(2)})`);
          }
        }
        if (piece.kind === 'connector' && piece.cars.length) {
          const front = piece.cars[piece.cars.length - 1];
          const next = firstCarOn(piece.toLink);
          if (next) {
            const gap = (piece.length - front.s) + next.s - next.length;
            if (gap < -tol) issues.push(`تداخل اتصال ${piece.id} -> ${next.id} (${gap.toFixed(2)})`);
          }
        }
      }
      // turnedAway دروازه‌هایی است که هرگز وارد شبکه نشده‌اند و در enteredTotal حساب نمی‌شوند.
      const conservation = this.enteredTotal - this.exitedTotal - this.crashedRemovedTotal - this.cars.size;
      if (conservation !== 0) issues.push(`عدم تراز تعداد خودروها: ${conservation}`);
      for (const link of this.links.values()) {
        for (const car of link.cars) {
          if (car.nextConnectorId) {
            const conn = this.connectors.get(car.nextConnectorId);
            if (conn && !this._connectorIsUsableFor(conn, link)) {
              issues.push(`مسیر برنامه‌ریزی‌شدهٔ نامعتبر (بسته یا خلاف جهت فعال): ${car.id}`);
            }
          }
        }
      }
      return { ok: issues.length === 0, issues };
    }

    summary() {
      const enabledLinks = Array.from(this.links.values()).filter((link) => link.directionEnabled);
      const activeConnectors = Array.from(this.connectors.values()).filter((conn) =>
        conn.fromLink.directionEnabled && conn.toLink.directionEnabled);
      const activeGates = this.gates.filter((gate) => gate.link.directionEnabled);
      return {
        signals: this.network.signals.length,
        links: enabledLinks.length,
        linksTotal: this.links.size,
        connectors: activeConnectors.length,
        connectorsTotal: this.connectors.size,
        gates: activeGates.length,
        gatesTotal: this.gates.length,
        entries: enabledLinks.filter((l) => l.isEntry).length,
        exits: enabledLinks.filter((l) => l.isExit).length,
        streets: STREETS.length,
        active: this.cars.size,
        closedStreets: this.closedStreets.size,
        actualNodes: this.network.actualNodes.length,
        virtualNodes: this.network.virtualNodes.length,
      };
    }
  }

  let API = null;
  /**
   * جابه‌جایی درجا بین شبکه‌های منطقه‌ای (بدون بارگذاری دوبارهٔ صفحه).
   * آرایه‌ها/‌نگاشت‌های صادرشده عمداً در جای خود تغییر می‌کنند تا ارجاع‌های
   * app.js و map-renderer.js همچنان معتبر بمانند.
   */
  function switchNetwork(networkData, googleData) {
    if (!networkData || !networkData.streets || !networkData.meta || !networkData.meta.center) return false;
    REAL_NETWORK = networkData;
    GOOGLE_TRAFFIC = googleData || null;
    STREETS.length = 0;
    for (const street of networkData.streets) STREETS.push(street);
    for (const key of Object.keys(STREET_BY_ID)) delete STREET_BY_ID[key];
    for (const street of networkData.streets) STREET_BY_ID[street.id] = street;
    for (const key of Object.keys(DEFAULT_STREET_LIMITS)) delete DEFAULT_STREET_LIMITS[key];
    for (const street of networkData.streets) DEFAULT_STREET_LIMITS[street.id] = street.defaultLimitKmh;
    ORIGIN.length = 0;
    ORIGIN.push(networkData.meta.center[0], networkData.meta.center[1]);
    METERS_PER_DEG_LON = 111320 * Math.cos((ORIGIN[0] * Math.PI) / 180);
    for (const key of Object.keys(STREET_CLASSES)) delete STREET_CLASSES[key];
    for (const key of Object.keys(networkData.roadClasses || {})) {
      const raw = networkData.roadClasses[key];
      STREET_CLASSES[key] = {
        key,
        label: raw.label,
        shortLabel: raw.shortLabel,
        rank: raw.rank,
        width: raw.widthM,
        laneOffset: raw.laneOffsetM,
        gateWeight: raw.gateWeight,
        nodeRadius: raw.nodeRadiusM,
        casing: raw.casingM,
        color: raw.color,
      };
    }
    if (API) {
      API.REAL_NETWORK = networkData;
      API.GOOGLE_TRAFFIC = GOOGLE_TRAFFIC;
    }
    return true;
  }

  API = {
    switchNetwork,
    TrafficSimulation,
    REAL_NETWORK,
    GOOGLE_TRAFFIC,
    STREETS,
    STREET_BY_ID,
    STREET_CLASSES,
    DEFAULT_STREET_LIMITS,
    DEMAND,
    DEFAULTS,
    IDM,
    KMH_TO_MS,
    CAR_LENGTH_M,
    STOP_BUFFER,
    DECISION_DISTANCE,
    RIGHT_TURN_SPEED_KMH,
    ORIGIN,
    geoToLocal,
    localToGeo,
    dayPhase,
    demandPerHour,
    samplePoisson,
    mulberry32,
    mod,
    clamp,
    poseAt,
    firstCarOn,
    splitGreen,
    signalForAxis,
  };
  return API;
});
