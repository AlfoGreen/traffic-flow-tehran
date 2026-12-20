/*
 * TrafficMapRenderer — نقشهٔ واقعی Leaflet + لایهٔ Canvas شبیه‌سازی
 * -----------------------------------------------------------------
 * - کاشی‌های پایه (CARTO Positron / OpenStreetMap) با Leaflet بارگذاری می‌شوند.
 * - مسیرها و خودروها روی یک <canvas> شفاف در overlayPane کشیده می‌شوند؛
 *   بنابراین با جابه‌جایی و بزرگ‌نمایی نقشه هم‌راستا می‌مانند.
 * - موتور شبیه‌سازی در مختصات محلی متری (x شرق، y جنوب) کار می‌کند؛
 *   اینجا با یک تبدیل خطی محلی به مختصات نقشه/صفحه نمایش تبدیل می‌شود.
 * - کلیک/هاور خیابان و چهارراه با hit-testing در فضای صفحه انجام می‌شود
 *   تا در همهٔ سطح‌های بزرگ‌نمایی راحت باشد.
 */
(function (global) {
  'use strict';

  const TS = global.TrafficSim;
  const L = global.L;
  if (!TS) throw new Error('TrafficSim باید قبل از map-renderer بارگذاری شود.');
  if (!L) throw new Error('Leaflet باید قبل از map-renderer بارگذاری شود.');

  const WALKABLE = ['primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street'];

  const COLORS = {
    free: '#2fa565',
    busy: '#f2b01f',
    jam: '#e44538',
    signal: { green: '#1b9c69', yellow: '#e5a300', red: '#df473b' },
    selected: 'rgba(26, 115, 232, ',
    closed: '#c5221f',
    roadCasing: '#ffffff',
  };

  function pointSegDist(px, py, a, b) {
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const len2 = vx * vx + vy * vy;
    let t = len2 > 1e-9 ? ((px - a.x) * vx + (py - a.y) * vy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const x = a.x + vx * t;
    const y = a.y + vy * t;
    return Math.hypot(px - x, py - y);
  }

  function unit(x, y) {
    const l = Math.hypot(x, y);
    return l > 1e-9 ? { x: x / l, y: y / l } : { x: 1, y: 0 };
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.arcTo(x + w, y, x + w, y + rr, rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
    ctx.lineTo(x + rr, y + h);
    ctx.arcTo(x, y + h, x, y + h - rr, rr);
    ctx.lineTo(x, y + rr);
    ctx.arcTo(x, y, x + rr, y, rr);
    ctx.closePath();
  }

  function fillRoundRect(ctx, x, y, w, h, r, fill, stroke) {
    roundRectPath(ctx, x, y, w, h, r);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  class TrafficMapRenderer {
    constructor(options) {
      const opts = options || {};
      this.container = opts.container;
      this.networkData = opts.network || TS.REAL_NETWORK;
      this.onTileError = opts.onTileError || null;
      this.tileErrorReported = false;
      this.districtMode = Boolean(this.networkData.meta.area);
      const city = global.TEHRAN_CITY;
      const [south, west, north, east] = city.meta.bounds;
      const cityBounds = L.latLngBounds([south, west], [north, east]);

      this.map = L.map(this.container, {
        zoomControl: false,
        attributionControl: false,
        minZoom: 10,
        maxZoom: 19,
        maxBounds: cityBounds.pad(0.04),
        zoomSnap: 0.25,
        zoomDelta: 0.5,
        wheelPxPerZoomLevel: 120,
        preferCanvas: true,
        zoomAnimation: !global.matchMedia('(prefers-reduced-motion: reduce)').matches,
        markerZoomAnimation: false,
      });

      this.tileLayer = L.tileLayer('tiles/google-tehran/{z}/{x}_{y}.png', {
        bounds: cityBounds,
        minZoom: 10,
        maxZoom: 19,
        maxNativeZoom: 14,
        zIndex: 1,
        attribution: '&copy; Google Maps',
      }).addTo(this.map);
      this.tileLayer.on('tileerror', () => {
        if (!this.tileErrorReported && this.onTileError) {
          this.tileErrorReported = true;
          this.onTileError();
        }
      });

      this.cityTrafficLayer = L.tileLayer('data/google-traffic-city/14/{x}_{y}.png', {
        bounds: cityBounds,
        minZoom: 10,
        maxZoom: 19,
        minNativeZoom: 14,
        maxNativeZoom: 14,
        zIndex: 3,
        attribution: 'Traffic &copy; Google Maps',
      });
      this.googleTrafficLayer = this.cityTrafficLayer;
      if (!this.districtMode) {
        const [minLat, minLon, maxLat, maxLon] = this.networkData.meta.selectionBBox;
        const detailBounds = L.latLngBounds([minLat, minLon], [maxLat, maxLon]);
        L.tileLayer('tiles/google-map/{z}/{x}_{y}.png', {
          bounds: detailBounds,
          minZoom: global.TRAFFIC_CAR_ZOOM,
          maxZoom: 19,
          zIndex: 2,
          attribution: '&copy; Google Maps',
        }).addTo(this.map);
        this.googleTrafficLayer = L.tileLayer('data/google-traffic/{z}/{x}_{y}.png', {
          bounds: detailBounds,
          minZoom: global.TRAFFIC_CAR_ZOOM,
          maxZoom: 19,
          minNativeZoom: 17,
          maxNativeZoom: 17,
          zIndex: 4,
          opacity: 0.95,
          attribution: 'Traffic &copy; Google Maps',
        });
      }
      this.googleTrafficVisible = false;

      const districtFeatures = city.districts.map(({ area, name, geometry }) => ({
        type: 'Feature', properties: { area, name }, geometry,
      }));
      this.districtContext = L.geoJSON(districtFeatures, {
        interactive: false,
        style: { color: '#334763', weight: 1.2, opacity: 0.62, fill: false, dashArray: '4 3' },
        onEachFeature: (feature, layer) => {
          layer.bindTooltip(feature.properties.name, {
            permanent: true,
            direction: 'center',
            className: 'city-district-label',
          });
        },
      });

      this.surface = new global.TrafficCanvas(this.map);
      this.canvas = this.surface.element;
      this.canvas.style.zIndex = '450';
      this.ctx = this.surface.ctx;
      this.links = null;
      this.nodes = null;
      this.actualNodes = null;
      this.linksByStreet = new Map();
      this.sim = null;
      this.screenOrigin = { x: 0, y: 0 };
      this.pxPerMeter = 1;

      // تنظیم قاب اولیهٔ نقشه
      this._fitToNetwork(false);
      this.map.on('zoomend', () => this._syncDistrictContext());
      this._syncDistrictContext();
    }

    setNetwork(sim) {
      if (this.links === sim.links) return;
      this.sim = sim;
      this.links = sim.links;
      this.nodes = sim.nodes;
      this.actualNodes = sim.network.actualNodes;
      this.signalNodes = this.actualNodes.filter((node) => node.hasSignal);
      this.linksByStreet = new Map();
      for (const link of this.links.values()) {
        if (!this.linksByStreet.has(link.streetId)) this.linksByStreet.set(link.streetId, []);
        this.linksByStreet.get(link.streetId).push(link);
        if (!link._bb) {
          let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
          for (const point of link.points) {
            if (point.x < minX) minX = point.x;
            if (point.x > maxX) maxX = point.x;
            if (point.y < minY) minY = point.y;
            if (point.y > maxY) maxY = point.y;
          }
          link._bb = { minX, minY, maxX, maxY };
        }
      }
    }

    fitNetwork() {
      this._fitToNetwork(true);
    }

    _fitToNetwork(animate) {
      const b = this.networkData.meta.networkBounds;
      const small = this.map.getSize().x < 600;
      const bounds = L.latLngBounds([b[0], b[1]], [b[2], b[3]]);
      if (this.districtMode) {
        const district = this.districtContext.getLayers().find((layer) =>
          layer.feature.properties.area === this.networkData.meta.area);
        if (district) bounds.extend(district.getBounds());
      }
      this.map.fitBounds(this.districtMode ? bounds.pad(0.3) : bounds, {
        paddingTopLeft: small ? [12, 88] : [22, 84],
        paddingBottomRight: small ? [12, 46] : [22, 22],
        animate: Boolean(animate),
      });
    }

    zoomIn() {
      this.map.zoomIn();
    }
    zoomOut() {
      this.map.zoomOut();
    }
    invalidateSize() {
      this.map.invalidateSize({ pan: false });
    }

    setGoogleTrafficVisible(visible) {
      this.googleTrafficVisible = Boolean(visible);
      this._syncTrafficTiles();
    }

    _syncTrafficTiles() {
      const show = this.showFlow || this.googleTrafficVisible;
      const showGoogle = this.googleTrafficVisible;
      const { map, cityTrafficLayer, googleTrafficLayer } = this;
      if (show !== map.hasLayer(cityTrafficLayer)) {
        if (show) cityTrafficLayer.addTo(map);
        else cityTrafficLayer.remove();
      }
      if (googleTrafficLayer !== cityTrafficLayer && showGoogle !== map.hasLayer(googleTrafficLayer)) {
        if (showGoogle) googleTrafficLayer.addTo(map);
        else googleTrafficLayer.remove();
      }
      if (show) {
        const opacity = this.districtMode && showGoogle ? 0.95 :
          Math.max(0.35, 0.93 - Math.max(0, map.getZoom() - 14) * 0.19);
        if (cityTrafficLayer.options.opacity !== opacity) cityTrafficLayer.setOpacity(opacity);
      }
    }

    _syncDistrictContext() {
      if (this.carsVisible()) this.districtContext.remove();
      else if (!this.map.hasLayer(this.districtContext)) this.districtContext.addTo(this.map);
    }

    /** چراغ‌ها فقط در نمای نزدیک (زوم ۱۵+) و در قاب دید رسم می‌شوند. */
    signalsVisible() {
      return this.map.getZoom() >= global.TRAFFIC_CAR_ZOOM;
    }

    carsVisible() {
      return this.map.getZoom() >= global.TRAFFIC_CAR_ZOOM;
    }

    /** به‌روزرسانی تبدیل محلی→صفحه و اندازهٔ canvas؛ در هر فریم صدا زده می‌شود. */
    _syncView() {
      this.surface.clear();
      this._syncProjection();
    }

    /**
     * تبدیل مختصات محلی به صفحه با تصویر وب‌مرکاتور.
     * - محور x خطی است.
     * - محور y در وب‌مرکاتور اندکی غیرخطی است؛ مشتق و جملهٔ دوم حول ORIGIN.
     *   (خطای این بسط در مقیاس محله کمتر از یک‌دهم پیکسل است.)
     */
    _syncProjection() {
      const zoom = this.map.getZoom();
      const latRad = (TS.ORIGIN[0] * Math.PI) / 180;
      const worldWidthPx = 256 * Math.pow(2, zoom);
      this.screenOrigin = this._originContainerPoint();
      // مختصات محلی x,y در build_network با ۱۱۱۳۲۰·cos(lat) و ۱۱۰۵۴۰ متر بر درجه ساخته شده‌اند.
      this.pxPerMeter = worldWidthPx / (360 * 111320 * Math.cos(latRad));
      this.pxPerMeterY = worldWidthPx / (360 * 110540 * Math.cos(latRad));
      this._latitudeCurve = 0.5 * Math.tan(latRad) * Math.PI / (180 * 110540);
    }

    /** مبدأ مختصات محلی در مختصات کانتینر (هماهنگ با pan/zoom لایهت). */
    _originContainerPoint() {
      const p = this.map.latLngToContainerPoint([TS.ORIGIN[0], TS.ORIGIN[1]]);
      return { x: p.x, y: p.y };
    }

    _screenPoint(pt) {
      // y در وب‌مرکاتور غیرخطی است: جملهٔ دوم مشتق، خطای حدود ۱٪ در لبه‌های منطقه را حذف می‌کند.
      const yScale = this.pxPerMeterY * (1 - this._latitudeCurve * pt.y);
      return {
        x: this.screenOrigin.x + pt.x * this.pxPerMeter,
        y: this.screenOrigin.y + pt.y * yScale,
      };
    }

    _screenPolyline(points) {
      return points.map((p) => this._screenPoint(p));
    }

    _strokeScreenPolyline(ctx, pts, lineWidth, color, alpha, dash) {
      if (!pts || pts.length < 2) return;
      ctx.save();
      ctx.globalAlpha = alpha === undefined ? 1 : alpha;
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (dash) ctx.setLineDash(dash);
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
      ctx.restore();
    }

    _drawSelectedStreet(ctx, options) {
      const selected = options.selectedStreetId;
      const hover = options.hoverStreetId;
      if (hover && hover !== selected) {
        const links = this.linksByStreet.get(hover);
        if (links) {
          for (const link of links) {
            const pts = this._screenPolyline(link.points);
            const w = Math.max(8, Math.min(22, link.roadWidth * this.pxPerMeter * 0.9 + 4));
            this._strokeScreenPolyline(ctx, pts, w, COLORS.selected + '0.10)', 1);
          }
        }
      }
      if (selected && this.linksByStreet.has(selected)) {
        for (const link of this.linksByStreet.get(selected)) {
          const pts = this._screenPolyline(link.points);
          const w = Math.max(8, Math.min(24, link.roadWidth * this.pxPerMeter * 0.9 + 4));
          this._strokeScreenPolyline(ctx, pts, w, COLORS.selected + '0.20)', 1);
        }
      }
    }

    _drawClosedCorridors(ctx, sim) {
      if (!sim.closedStreets.size) return;
      for (const link of this.links.values()) {
        if (!sim.isStreetClosed(link.streetId)) continue;
        const pts = this._screenPolyline(link.points);
        this._strokeScreenPolyline(ctx, pts, 2.3, COLORS.closed, 0.78, [5, 6]);
      }
    }

    _drawFlowRibbons(ctx, sim) {
      const W = this.map.getSize().x;
      const H = this.map.getSize().y;
      const paths = new Map();
      for (const link of this.links.values()) {
        if (!link.cars.length) continue;
        const bb = link._bb;
        if (bb) {
          const a = this._screenPoint({ x: bb.minX, y: bb.minY });
          const b = this._screenPoint({ x: bb.maxX, y: bb.maxY });
          if (Math.max(a.x, b.x) < -30 || Math.min(a.x, b.x) > W + 30 ||
              Math.max(a.y, b.y) < -30 || Math.min(a.y, b.y) > H + 30) continue;
        }
        const flow = sim.linkFlow(link);
        if (flow.level === 'empty') continue;
        const width = Math.max(2, Math.min(9, Math.round((link.roadWidth * this.pxPerMeter * 0.38 + 1.6) * 2) / 2));
        const key = flow.level + width;
        if (!paths.has(key)) paths.set(key, { path: new Path2D(), width, level: flow.level });
        const { path } = paths.get(key);
        const first = this._screenPoint(link.points[0]);
        path.moveTo(first.x, first.y);
        for (let i = 1; i < link.points.length; i += 1) {
          const point = this._screenPoint(link.points[i]);
          path.lineTo(point.x, point.y);
        }
      }
      ctx.save();
      ctx.globalAlpha = 0.95;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const { path, width, level } of paths.values()) {
        ctx.strokeStyle = COLORS[level];
        ctx.lineWidth = width;
        ctx.stroke(path);
      }
      ctx.restore();
    }

    _drawCars(ctx, sim, timeOffset) {
      const k = this.pxPerMeter;
      const W = this.map.getSize().x;
      const H = this.map.getSize().y;
      const simplified = this.map.getZoom() < 15.5;
      ctx.globalAlpha = Math.min(1, 0.55 + (this.map.getZoom() - global.TRAFFIC_CAR_ZOOM) * 0.65);
      for (const car of sim.cars) {
        const piece = sim.pieces.get(car.pieceId);
        const pose = TS.poseAt(piece, car.s + car.v * timeOffset - car.length / 2);
        const p = this._screenPoint(pose);
        if (p.x < -24 || p.x > W + 24 || p.y < -24 || p.y > H + 24) continue;
        const lengthPx = Math.max(simplified ? 5 : 8, Math.min(18, car.length * k * 1.7));
        const widthPx = Math.max(2.6, lengthPx * 0.42);
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(pose.angle);
        if (simplified) {
          ctx.fillStyle = car.crashed ? '#b83227' : car.color;
          ctx.fillRect(-lengthPx / 2, -widthPx / 2, lengthPx, widthPx);
          ctx.restore();
          continue;
        }
        fillRoundRect(ctx, -lengthPx / 2 + 1, -widthPx / 2 + 1.5, lengthPx, widthPx, 2.5, 'rgba(24,34,29,.26)');
        fillRoundRect(ctx, -lengthPx / 2, -widthPx / 2, lengthPx, widthPx, 2.4,
          car.crashed ? '#b83227' : car.color, car.crashed ? '#7d1f19' : 'rgba(38,48,42,.55)');
        fillRoundRect(ctx, -lengthPx * 0.2, -widthPx * 0.31, lengthPx * 0.4, widthPx * 0.62, 1.4, 'rgba(25,39,34,.62)');
        fillRoundRect(ctx, lengthPx * 0.1, -widthPx * 0.28, lengthPx * 0.11, widthPx * 0.56, 0.9, 'rgba(200,230,225,.62)');
        fillRoundRect(ctx, -lengthPx * 0.3, -widthPx * 0.25, lengthPx * 0.085, widthPx * 0.5, 0.8, 'rgba(200,230,225,.35)');
        ctx.fillStyle = '#ffe6a5';
        const hr = Math.max(0.8, widthPx * 0.12);
        ctx.beginPath();
        ctx.arc(lengthPx / 2 - 1.3, -widthPx * 0.26, hr, 0, Math.PI * 2);
        ctx.arc(lengthPx / 2 - 1.3, widthPx * 0.26, hr, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#e64334';
        ctx.beginPath();
        ctx.arc(-lengthPx / 2 + 1.2, -widthPx * 0.25, hr * 0.85, 0, Math.PI * 2);
        ctx.arc(-lengthPx / 2 + 1.2, widthPx * 0.25, hr * 0.85, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }

    _drawSignals(ctx, sim) {
      // در نمای کلی (زوم کمتر از ۱۵) فقط جریان نمایش داده می‌شود؛ چراغ‌ها
      // دادهٔ OSM را حفظ می‌کنند ولی فقط وقتی نزدیک شدیم و در قاب دیدند ظاهر می‌شوند.
      if (!this.signalsVisible()) return;
      const W = this.map.getSize().x;
      const H = this.map.getSize().y;
      for (const node of this.signalNodes) {
        const np = this._screenPoint(node);
        if (np.x < -24 || np.x > W + 24 || np.y < -24 || np.y > H + 24) continue;
        for (const inLink of node.incomingLinks) {
          const state = sim.linkSignalState(inLink, sim.time);
          const color = COLORS.signal[state];
          const pts = this._screenPolyline(inLink.points);
          const a = pts[pts.length - 2];
          const b = pts[pts.length - 1];
          const h = unit(b.x - a.x, b.y - a.y);
          const n = { x: -h.y, y: h.x };
          const x = b.x - h.x * 1.5 + n.x * 5.2;
          const y = b.y - h.y * 1.5 + n.y * 5.2;
          ctx.save();
          ctx.fillStyle = color;
          ctx.globalAlpha = 0.17;
          ctx.beginPath();
          ctx.arc(x, y, 7.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.fillStyle = 'rgba(255,255,255,.96)';
          ctx.beginPath();
          ctx.arc(x, y, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(x, y, 3.1, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,.55)';
          ctx.beginPath();
          ctx.arc(x - 0.9, y - 0.9, 0.9, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
    }

    _drawClosureIcons(ctx, sim) {
      if (!sim.closedStreets.size) return;
      for (const streetId of sim.closedStreets) {
        const links = (this.linksByStreet.get(streetId) || []).filter((link) => link.signalNode);
        const pool = links.length ? links : (this.linksByStreet.get(streetId) || []);
        if (!pool.length) continue;
        let anchor = pool[0];
        for (const link of pool) if (link.length > anchor.length) anchor = link;
        const pose = TS.poseAt(anchor, anchor.length * 0.5);
        const p = this._screenPoint(pose);
        ctx.save();
        ctx.fillStyle = 'rgba(24,22,18,.2)';
        ctx.beginPath();
        ctx.arc(p.x + 1, p.y + 2, 13, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 13, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = COLORS.closed;
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.fillStyle = COLORS.closed;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 9.5, 0, Math.PI * 2);
        ctx.fill();
        fillRoundRect(ctx, p.x - 5.3, p.y - 2, 10.6, 4, 1.2, '#ffffff');
        fillRoundRect(ctx, p.x - 19, p.y + 16, 38, 16, 8, COLORS.closed);
        ctx.fillStyle = '#ffffff';
        ctx.direction = 'rtl';
        ctx.font = '700 9.5px Vazirmatn, Tahoma, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('بسته', p.x, p.y + 24.2);
        ctx.restore();
      }
    }

    _drawHoverNode(ctx, sim, hoverNodeId) {
      if (!hoverNodeId) return;
      const node = sim.nodes.get(hoverNodeId);
      if (!node) return;
      const p = this._screenPoint(node);
      ctx.save();
      ctx.strokeStyle = COLORS.selected + '0.82)';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(15, node.radius * this.pxPerMeter + 12), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    _incidentAnchor(segmentId) {
      if (!this.links) return null;
      for (const link of this.links.values()) {
        if (link.segId !== segmentId) continue;
        const p = this._screenPoint(TS.poseAt(link, link.length * 0.5));
        return { x: p.x, y: p.y, link };
      }
      return null;
    }

    _drawSegmentIncidents(ctx, sim) {
      const factors = sim.segmentIncidentFactors;
      if (!factors || !factors.size) return;
      for (const segmentId of factors.keys()) {
        const anchor = this._incidentAnchor(segmentId);
        if (!anchor) continue;
        ctx.save();
        ctx.fillStyle = 'rgba(255,255,255,.96)';
        ctx.strokeStyle = '#c5221f';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(anchor.x, anchor.y, 13, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#c5221f';
        ctx.beginPath();
        ctx.moveTo(anchor.x, anchor.y - 8);
        ctx.lineTo(anchor.x + 8, anchor.y + 6);
        ctx.lineTo(anchor.x - 8, anchor.y + 6);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 11px Vazirmatn, Tahoma, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('!', anchor.x, anchor.y - 0.5);
        ctx.fillStyle = '#8c211c';
        ctx.font = '700 9px Vazirmatn, Tahoma, sans-serif';
        ctx.fillText('تصادف', anchor.x, anchor.y + 27);
        ctx.restore();
      }
    }

    _drawCrashes(ctx, sim) {
      if (!sim.collisions || !sim.collisions.length) return;
      for (const crash of sim.collisions) {
        const link = sim.links.get(crash.linkId);
        if (!link) continue;
        const p = this._screenPoint(TS.poseAt(link, Math.max(0, Math.min(link.length, crash.s))));
        const pulse = 0.5 + 0.5 * Math.sin(sim.time * 5);
        ctx.save();
        ctx.globalAlpha = 0.25 + pulse * 0.2;
        ctx.fillStyle = '#d93a2b';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 21 + pulse * 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#fff8e8';
        ctx.strokeStyle = '#b3291f';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 12, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#b3291f';
        ctx.font = '800 15px Vazirmatn, Tahoma, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('!', p.x, p.y - 1);
        ctx.font = '700 9px Vazirmatn, Tahoma, sans-serif';
        ctx.fillText('برخورد', p.x, p.y + 25);
        ctx.restore();
      }
    }

    /**
     * یک فریم از لایهٔ شبیه‌سازی را می‌کشد.
     * options: { selectedStreetId, hoverStreetId, hoverNodeId, showTraffic }
     */
    draw(sim, options) {
      if (!sim || this.surface.animating) return;
      this.setNetwork(sim);
      this._syncView();
      const ctx = this.ctx;
      const opt = options || {};
      this.showFlow = opt.showTraffic !== false;
      this._syncTrafficTiles();

      this._drawSelectedStreet(ctx, opt);
      this._drawClosedCorridors(ctx, sim);
      if (this.showFlow && this.carsVisible()) this._drawFlowRibbons(ctx, sim);
      if (this.carsVisible()) this._drawCars(ctx, sim, opt.timeOffset || 0);
      this._drawSignals(ctx, sim);
      this._drawClosureIcons(ctx, sim);
      this._drawSegmentIncidents(ctx, sim);
      this._drawCrashes(ctx, sim);
      this._drawHoverNode(ctx, sim, opt.hoverNodeId);
    }

    // ---------------------- برخورد نشانگر ----------------------
    /** نزدیک‌ترین چهارراه واقعی به نقطهٔ containerPoint (Leaflet) */
    nodeAtPoint(point) {
      if (!this.actualNodes) return null;
      if (!this.signalsVisible()) return null;
      this._syncHitView();
      let best = null;
      let bestD = Infinity;
      for (const node of this.actualNodes) {
        const p = this._screenPoint(node);
        const d = Math.hypot(point.x - p.x, point.y - p.y);
        if (d < bestD) {
          bestD = d;
          best = node;
        }
      }
      return best && bestD <= 12 ? best : null;
    }

    /** خیابان نزدیک به نقطهٔ containerPoint؛ خروجی streetId یا null */
    streetAtPoint(point) {
      if (!this.links) return null;
      this._syncHitView();
      let bestStreet = null;
      let bestD = Infinity;
      for (const link of this.links.values()) {
        const localBest = this._linkDistance(link, point);
        if (localBest < bestD) {
          bestD = localBest;
          bestStreet = link.streetId;
        }
      }
      return bestStreet;
    }

    /** نزدیک‌ترین لینک فعال به نقطهٔ کلیک؛ برای افزودن تصادف در همان قطعه */
    linkAtPoint(point) {
      if (!this.links) return null;
      this._syncHitView();
      let best = null;
      let bestD = Infinity;
      for (const link of this.links.values()) {
        if (!link.directionEnabled) continue;
        const localBest = this._linkDistance(link, point);
        if (localBest < bestD) {
          bestD = localBest;
          best = link;
        }
      }
      return best;
    }

    _linkDistance(link, point) {
      const { minX, minY, maxX, maxY } = link._bb;
      const a = this._screenPoint({ x: minX, y: minY });
      const b = this._screenPoint({ x: maxX, y: maxY });
      const threshold = Math.max(8, link.roadWidth * this.pxPerMeter * 0.5 + 4);
      if (point.x < a.x - threshold || point.x > b.x + threshold ||
          point.y < a.y - threshold || point.y > b.y + threshold) return Infinity;
      let distance = Infinity;
      let previous = this._screenPoint(link.points[0]);
      for (let i = 1; i < link.points.length; i += 1) {
        const next = this._screenPoint(link.points[i]);
        distance = Math.min(distance, pointSegDist(point.x, point.y, previous, next));
        previous = next;
      }
      return distance <= threshold ? distance : Infinity;
    }

    incidentMarkerAtPoint(point) {
      if (!this.sim || !this.sim.segmentIncidentFactors) return null;
      for (const segmentId of this.sim.segmentIncidentFactors.keys()) {
        const anchor = this._incidentAnchor(segmentId);
        if (anchor && Math.hypot(point.x - anchor.x, point.y - anchor.y) <= 18) return segmentId;
      }
      return null;
    }

    _syncHitView() {
      // hit-testing ممکن است پیش از اولین draw صدا زده شود.
      this._syncProjection();
    }
  }

  global.TrafficMapRenderer = TrafficMapRenderer;
  global.TrafficMapRendererClass = TrafficMapRenderer;
})(typeof window !== 'undefined' ? window : globalThis);
