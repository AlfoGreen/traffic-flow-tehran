'use strict';

const districts = new Map();
const STEP = 0.1;
const WARMUP_STEP = 0.2;
const WARMUP_SECONDS = 32;
const FRAME_INTERVAL = 100;
let view = { areas: [] };
let timer = 0;
let lastFrameAt = 0;

function createDistrict(area) {
  importScripts('districts/area-' + area + '.js');
  if (!self.TrafficSim) importScripts('simulation.js');
  const engine = self.TrafficSim.createForNetwork(self.REAL_NETWORK);
  const sim = new engine.TrafficSimulation({ seed: 1404 + area, demandFactor: view.demand });
  sim.setStartSeconds(view.hour * 3600 - WARMUP_SECONDS);
  return { engine, sim, accumulator: 0 };
}

function sendCars(area, { engine, sim }) {
  const [west, north, east, south] = view.bounds;
  const cars = new Float64Array(sim.cars.size * 4);
  let length = 0;
  for (const car of sim.cars) {
    const piece = sim.pieces.get(car.pieceId);
    const pose = engine.poseAt(piece, car.s - car.length / 2);
    const { lat, lon } = engine.localToGeo(pose.x, pose.y);
    const x = (lon + 180) * 256 / 360;
    if (x < west || x > east) continue;
    const sin = Math.sin(lat * Math.PI / 180);
    const y = 128 - (64 / Math.PI) * Math.log((1 + sin) / (1 - sin));
    if (y < north || y > south) continue;
    cars[length++] = car.id;
    cars[length++] = x;
    cars[length++] = y;
    cars[length++] = pose.angle;
  }
  self.postMessage({ requestId: view.requestId, area, cars: cars.subarray(0, length) }, [cars.buffer]);
}

function update() {
  timer = 0;
  const now = performance.now();
  const elapsed = lastFrameAt ? Math.min(0.25, (now - lastFrameAt) / 1000) : 0;
  lastFrameAt = now;
  let warming = false;
  for (const area of view.areas) {
    if (!districts.has(area)) {
      try {
        districts.set(area, createDistrict(area));
      } catch (error) {
        districts.set(area, null);
      }
    }
    const district = districts.get(area);
    if (!district) continue;
    const { sim } = district;
    sim.config.demandFactor = view.demand;
    const warmupEnd = WARMUP_SECONDS - WARMUP_STEP / 2;
    if (sim.time < warmupEnd) {
      for (let i = 0; i < 16 && sim.time < warmupEnd; i += 1) sim.step(WARMUP_STEP);
      if (sim.time < warmupEnd) {
        warming = true;
        continue;
      }
    } else if (view.running) {
      district.accumulator += elapsed * view.speed;
      while (district.accumulator >= STEP) {
        sim.step(STEP);
        district.accumulator -= STEP;
      }
    }
    sendCars(area, district);
  }
  if (view.areas.length && (view.running || warming)) {
    timer = setTimeout(update, Math.max(0, FRAME_INTERVAL - (performance.now() - now)));
  }
}

self.onmessage = ({ data }) => {
  if (data.epoch !== undefined && data.epoch !== view.epoch && view.epoch !== undefined) districts.clear();
  view = { ...view, ...data };
  if (data.areas.length) {
    for (const area of districts.keys()) {
      if (!data.areas.includes(area)) districts.delete(area);
    }
  }
  clearTimeout(timer);
  lastFrameAt = 0;
  timer = data.areas.length ? setTimeout(update, 0) : 0;
};
