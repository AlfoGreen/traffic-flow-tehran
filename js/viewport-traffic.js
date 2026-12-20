(function (root) {
  'use strict';

  const L = root.L;
  const CAR_ZOOM = 15;
  const FRAME_INTERVAL = 100;
  const VEHICLE_FIELDS = 4;

  class TrafficCanvas {
    constructor(map) {
      this.map = map;
      this.element = L.DomUtil.create('canvas', 'leaflet-traffic-overlay leaflet-zoom-animated');
      this.element.style.cssText = 'position:absolute;pointer-events:none';
      this.element.setAttribute('aria-hidden', 'true');
      map.getPane('overlayPane').appendChild(this.element);
      this.ctx = this.element.getContext('2d');
      this.dpr = Math.min(2, root.devicePixelRatio || 1);
      map.on('zoomanim', ({ zoom, center }) => {
        this.animating = true;
        if (!this.anchor) return;
        L.DomUtil.setTransform(this.element, map._latLngToNewLayerPoint(this.anchor, zoom, center),
          map.getZoomScale(zoom, this.zoom));
      });
      map.on('zoomend', () => { this.animating = false; });
    }

    clear() {
      const size = this.map.getSize();
      const width = Math.max(1, Math.round(size.x * this.dpr));
      const height = Math.max(1, Math.round(size.y * this.dpr));
      if (this.element.width !== width || this.element.height !== height) {
        this.element.width = width;
        this.element.height = height;
      }
      this.element.style.width = size.x + 'px';
      this.element.style.height = size.y + 'px';
      L.DomUtil.setPosition(this.element, this.map.containerPointToLayerPoint([0, 0]));
      this.anchor = this.map.containerPointToLatLng([0, 0]);
      this.zoom = this.map.getZoom();
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.ctx.clearRect(0, 0, size.x, size.y);
    }
  }

  class ViewportTraffic {
    constructor(map, districts, settings) {
      const { localBounds, ...simulation } = settings || {};
      this.map = map;
      this.localBounds = localBounds;
      this.surface = new TrafficCanvas(map);
      this.surface.element.style.zIndex = '449';
      this.districts = districts.map(({ area, geometry }) => ({
        area,
        bounds: L.geoJSON(geometry).getBounds(),
      }));
      this.frames = new Map();
      this.simulation = { area: 0, hour: 18, demand: 2, running: true, speed: 1, ...simulation };
      this.requestId = 0;
      this.requestedAreas = [];
      this.frameRequest = 0;
      this.refresh = this.refresh.bind(this);
      this.draw = this.draw.bind(this);
      map.on('moveend resize', this.refresh);
      map.on('move zoom', () => this.scheduleDraw());
      this.refresh();
    }

    setSimulation(settings) {
      if (settings.epoch !== undefined && settings.epoch !== this.simulation.epoch) this.frames.clear();
      Object.assign(this.simulation, settings);
      this.refresh();
    }

    refresh() {
      if (this.map.getZoom() < CAR_ZOOM || this.localBounds?.contains(this.map.getCenter())) {
        if (this.requestedAreas.length) {
          this.requestedAreas = [];
          this.worker?.postMessage({ requestId: ++this.requestId, areas: [] });
        }
        this.scheduleDraw();
        return;
      }
      const bounds = this.map.getBounds().pad(0.12);
      const areas = this.districts
        .filter((district) => district.area !== this.simulation.area && bounds.intersects(district.bounds))
        .map((district) => district.area);
      this.requestedAreas = areas;
      for (const area of this.frames.keys()) {
        if (!areas.includes(area)) this.frames.delete(area);
      }
      if (areas.length && !this.worker && !this.workerFailed && typeof root.Worker === 'function') {
        try {
          this.worker = new root.Worker('js/traffic-preview-worker.js');
          this.worker.onmessage = ({ data }) => this.receive(data);
          this.worker.onerror = () => {
            this.worker.terminate();
            this.worker = null;
            this.workerFailed = true;
          };
        } catch (error) {
          // The local tile overlay also works when workers are unavailable (for example file://).
          this.workerFailed = true;
        }
      }
      const nw = this.map.project(bounds.getNorthWest(), 0);
      const se = this.map.project(bounds.getSouthEast(), 0);
      if (this.worker) {
        this.worker.postMessage({
          requestId: ++this.requestId,
          areas,
          bounds: [nw.x, nw.y, se.x, se.y],
          ...this.simulation,
        });
      }
      this.scheduleDraw();
    }

    receive({ requestId, area, cars }) {
      if (requestId !== this.requestId) return;
      const from = this.frames.get(area)?.cars;
      const offsets = new Map();
      if (from) {
        for (let i = 0; i < from.length; i += VEHICLE_FIELDS) offsets.set(from[i], i);
      }
      this.frames.set(area, { cars, from, offsets, receivedAt: performance.now() });
      this.scheduleDraw();
    }

    scheduleDraw() {
      if (!this.frameRequest) this.frameRequest = root.requestAnimationFrame(this.draw);
    }

    draw(now) {
      this.frameRequest = 0;
      if (this.surface.animating) return;
      const zoom = this.map.getZoom();
      const visible = zoom >= CAR_ZOOM && this.requestedAreas.length > 0 && this.frames.size > 0;
      if (visible || this.painted) this.surface.clear();
      this.painted = visible;
      if (!visible) return;
      const ctx = this.surface.ctx;
      const { x: width, y: height } = this.map.getSize();
      const origin = this.map.getPixelBounds().min;
      const scale = this.map.getZoomScale(zoom, 0);
      const length = Math.min(15, 5 + (zoom - CAR_ZOOM) * 2.5);
      const halfWidth = Math.max(1.3, length * 0.21);
      ctx.globalAlpha = Math.min(1, 0.55 + (zoom - CAR_ZOOM) * 0.65);
      ctx.fillStyle = '#263950';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 0.8;
      let interpolating = false;
      for (const { cars, from, offsets, receivedAt } of this.frames.values()) {
        const fraction = Math.max(0, Math.min(1, (now - receivedAt) / FRAME_INTERVAL));
        interpolating ||= Boolean(from && fraction < 1);
        for (let i = 0; i < cars.length; i += VEHICLE_FIELDS) {
          let x = cars[i + 1], y = cars[i + 2], angle = cars[i + 3];
          const previous = offsets.get(cars[i]);
          if (previous !== undefined && fraction < 1) {
            x = from[previous + 1] + (x - from[previous + 1]) * fraction;
            y = from[previous + 2] + (y - from[previous + 2]) * fraction;
            const turn = angle - from[previous + 3];
            angle = from[previous + 3] + Math.atan2(Math.sin(turn), Math.cos(turn)) * fraction;
          }
          x = x * scale - origin.x;
          y = y * scale - origin.y;
          if (x < -length || x > width + length || y < -length || y > height + length) continue;
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(angle);
          ctx.fillRect(-length / 2, -halfWidth, length, halfWidth * 2);
          ctx.strokeRect(-length / 2, -halfWidth, length, halfWidth * 2);
          ctx.restore();
        }
      }
      ctx.globalAlpha = 1;
      if (interpolating) this.scheduleDraw();
    }
  }

  root.TrafficCanvas = TrafficCanvas;
  root.ViewportTraffic = ViewportTraffic;
  root.TRAFFIC_CAR_ZOOM = CAR_ZOOM;
})(window);
