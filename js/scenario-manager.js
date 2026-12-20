/*
 * ScenarioManager — لایهٔ سناریوها روی موتور شبیه‌سازی
 * -----------------------------------------------------------------
 * مسئولیت‌ها (SRP):
 *   - هر سناریو یک کلاس مستقل با apply/revert/expire است (OCP: افزودن نوع جدید
 *     فقط با ثبت کلاس جدید در registry، بدون تغییر مدیر).
 *   - مدیر، فقط چرخهٔ عمر (ساخت، جایگزینی، انقضا، حذف، اعلان تغییر) را اداره
 *     می‌کند و به DOM یا رندر وابسته نیست (DIP: موتور به‌صورت تزریق ورودی است).
 *
 * نوع‌ها:
 *   incident       کاهش موقت سرعت/ظرفیت یک خیابان تا زمان بهبودی
 *   demand         ضریب تقاضای دروازه‌های یک خیابان (کاهش/افزایش ترافیک محلی)
 *   signalBias     تغییر ثانیه‌های سبز یک تقاطع چراغ‌دار
 *   direction      osm | two-way | forward | reverse برای کل یک خیابان
 *
 * زمان همهٔ سناریوها از sim.time (ثانیه‌های شبیه‌سازی) می‌آید؛ پس توقف
 * زمان، تایمر تصادف را هم متوقف می‌کند.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TrafficScenario = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function ensureSim(sim) {
    if (!sim || !sim.links || typeof sim.setStreetIncident !== 'function') {
      throw new Error('ScenarioManager به یک TrafficSimulation معتبر نیاز دارد.');
    }
  }

  class Scenario {
    constructor(sim, params) {
      this.sim = sim;
      this.params = params || {};
      this.id = null;
      this.startedAt = sim.time;
      this.endsAt = null;
    }
    isExpired(now) {
      return this.endsAt !== null && now >= this.endsAt;
    }
  }

  class IncidentScenario extends Scenario {
    static type = 'incident';
    constructor(sim, params) {
      super(sim, params);
      this.type = 'incident';
      this.streetId = params.streetId;
      this.factor = params.factor === undefined ? 0.18 : Number(params.factor);
      this.durationSeconds = Math.max(5, Number(params.durationSeconds) || 180);
      this.previous = 1;
      this.endsAt = sim.time + this.durationSeconds;
    }
    apply() {
      if (!this.sim.getStreetIncident) return false;
      this.previous = this.sim.getStreetIncident(this.streetId);
      this.sim.setStreetIncident(this.streetId, this.factor);
      return this.sim.getStreetIncident(this.streetId) === Math.max(0.05, Math.min(1, this.factor));
    }
    revert() {
      this.sim.setStreetIncident(this.streetId, this.previous === 0 ? 1 : this.previous);
    }
    static key(params) {
      return `incident:${params.streetId}`;
    }
  }

  class DemandScenario extends Scenario {
    static type = 'demand';
    constructor(sim, params) {
      super(sim, params);
      this.type = 'demand';
      this.streetId = params.streetId;
      this.multiplier = Math.max(0.05, Math.min(3, Number(params.multiplier) || 1));
      this.previous = 1;
    }
    apply() {
      this.previous = this.sim.getStreetDemandMultiplier(this.streetId);
      this.sim.setStreetDemandMultiplier(this.streetId, this.multiplier);
      return true;
    }
    revert() {
      this.sim.setStreetDemandMultiplier(this.streetId, this.previous);
    }
    static key(params) {
      return `demand:${params.streetId}`;
    }
  }

  class SegmentIncidentScenario extends Scenario {
    static type = 'segmentIncident';
    constructor(sim, params) {
      super(sim, params);
      this.type = 'segmentIncident';
      this.segmentId = params.segmentId;
      this.factor = params.factor === undefined ? 0.2 : Number(params.factor);
      this.durationSeconds = Math.max(5, Number(params.durationSeconds) || 120);
      this.previous = 1;
      this.endsAt = sim.time + this.durationSeconds;
    }
    apply() {
      if (typeof this.sim.setSegmentIncident !== 'function') return false;
      this.previous = this.sim.getSegmentIncident(this.segmentId);
      return this.sim.setSegmentIncident(this.segmentId, this.factor);
    }
    revert() {
      this.sim.setSegmentIncident(this.segmentId, this.previous === 0 ? 1 : this.previous);
    }
    static key(params) {
      return `segmentIncident:${params.segmentId}`;
    }
  }

  class SignalBiasScenario extends Scenario {
    static type = 'signalBias';
    constructor(sim, params) {
      super(sim, params);
      this.type = 'signalBias';
      this.nodeId = params.nodeId;
      this.biasSeconds = Math.max(-20, Math.min(20, Number(params.biasSeconds) || 0));
      this.previous = 0;
    }
    apply() {
      this.previous = this.sim.getSignalGreenBias(this.nodeId);
      return this.sim.setSignalGreenBias(this.nodeId, this.biasSeconds);
    }
    revert() {
      this.sim.setSignalGreenBias(this.nodeId, this.previous);
    }
    static key(params) {
      return `signalBias:${params.nodeId}`;
    }
  }

  class DirectionScenario extends Scenario {
    static type = 'direction';
    constructor(sim, params) {
      super(sim, params);
      this.type = 'direction';
      this.streetId = params.streetId;
      this.mode = params.mode;
      this.previous = 'osm';
    }
    apply() {
      this.previous = this.sim.getStreetDirectionMode(this.streetId);
      this.sim.setStreetDirection(this.streetId, this.mode);
      return this.sim.getStreetDirectionMode(this.streetId) === this.mode;
    }
    revert() {
      this.sim.setStreetDirection(this.streetId, this.previous || 'osm');
    }
    static key(params) {
      return `direction:${params.streetId}`;
    }
  }

  const DEFAULT_TYPES = [IncidentScenario, DemandScenario, SegmentIncidentScenario, SignalBiasScenario, DirectionScenario];

  class ScenarioManager {
    constructor(sim, options) {
      ensureSim(sim);
      this.sim = sim;
      this.types = new Map();
      for (const type of (options && options.types) || DEFAULT_TYPES) this.register(type);
      this.items = new Map();
      this.nextId = 1;
      this.listeners = new Set();
    }

    register(ScenarioClass) {
      if (!ScenarioClass || !ScenarioClass.type || typeof ScenarioClass.key !== 'function') {
        throw new Error('کلاس سناریو باید type و static key داشته باشد.');
      }
      this.types.set(ScenarioClass.type, ScenarioClass);
    }

    subscribe(listener) {
      if (typeof listener !== 'function') return () => {};
      this.listeners.add(listener);
      return () => this.listeners.delete(listener);
    }
    _emit(type, payload) {
      for (const listener of this.listeners) {
        try { listener(type, payload); } catch (error) { /* یک listener نباید بقیه را بشکند */ }
      }
    }

    /** افزودن/جایگزینی سناریو. خروجی: رکورد سناریوی جدید */
    add(type, params) {
      const ScenarioClass = this.types.get(type);
      if (!ScenarioClass) throw new Error(`نوع سناریوی ناشناخته: ${type}`);
      const p = params || {};
      if (!ScenarioClass.key) throw new Error(`کلید سناریوی ${type} تعریف نشده`);
      const key = ScenarioClass.key(p);
      const existing = Array.from(this.items.values()).find((item) => item.key === key);
      if (existing) this._remove(existing, false);
      const scenario = new ScenarioClass(this.sim, p);
      scenario.key = key;
      if (!scenario.apply()) throw new Error(`اعمال سناریوی ${type} ممکن نشد.`);
      scenario.id = `sc${this.nextId++}`;
      this.items.set(scenario.id, scenario);
      this._emit('add', scenario);
      return scenario;
    }

    addIncident(streetId, durationSeconds, factor) {
      return this.add('incident', { streetId, durationSeconds, factor });
    }
    addDemandChange(streetId, multiplier) {
      return this.add('demand', { streetId, multiplier });
    }
    addSegmentIncident(segmentId, durationSeconds, factor) {
      return this.add('segmentIncident', { segmentId, durationSeconds, factor });
    }
    addSignalTiming(nodeId, biasSeconds) {
      return this.add('signalBias', { nodeId, biasSeconds });
    }
    addDirectionChange(streetId, mode) {
      return this.add('direction', { streetId, mode });
    }

    _remove(scenario, emit) {
      if (!scenario) return false;
      try { scenario.revert(); } catch (error) { /* برگرداندن تا جای ممکن */ }
      this.items.delete(scenario.id);
      if (emit) this._emit('remove', scenario);
      return true;
    }

    remove(id) {
      const scenario = this.items.get(id);
      if (!scenario) return false;
      return this._remove(scenario, true);
    }

    clear(emit) {
      const items = Array.from(this.items.values());
      for (const scenario of items) this._remove(scenario, false);
      if (emit) this._emit('clear', null);
      return items.length;
    }

    /** انقضای سناریوهای زمان‌دار؛ در حلقهٔ شبیه‌سازی صدا زده می‌شود. */
    tick() {
      const now = this.sim.time;
      let changed = false;
      for (const scenario of Array.from(this.items.values())) {
        if (scenario.isExpired(now)) {
          this._remove(scenario, false);
          this._emit('expire', scenario);
          changed = true;
        }
      }
      return changed;
    }

    list() {
      const now = this.sim.time;
      return Array.from(this.items.values()).map((scenario) => ({
        id: scenario.id,
        type: scenario.type,
        key: scenario.key,
        streetId: scenario.streetId || null,
        segmentId: scenario.segmentId || null,
        nodeId: scenario.nodeId || null,
        factor: scenario.factor === undefined ? null : scenario.factor,
        multiplier: scenario.multiplier === undefined ? null : scenario.multiplier,
        biasSeconds: scenario.biasSeconds === undefined ? null : scenario.biasSeconds,
        mode: scenario.mode || null,
        durationSeconds: scenario.durationSeconds === undefined ? null : scenario.durationSeconds,
        startedAt: scenario.startedAt,
        endsAt: scenario.endsAt,
        remainingSeconds: scenario.endsAt === null ? null : Math.max(0, scenario.endsAt - now),
      }));
    }

    get(id) {
      return this.items.get(id) || null;
    }
    get size() {
      return this.items.size;
    }
  }

  return {
    ScenarioManager,
    IncidentScenario,
    DemandScenario,
    SegmentIncidentScenario,
    SignalBiasScenario,
    DirectionScenario,
    DEFAULT_SCENARIO_TYPES: DEFAULT_TYPES,
  };
});
