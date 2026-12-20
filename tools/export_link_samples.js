/*
 * نمونه‌برداری از هندسهٔ لینک‌های شبیه‌سازی برای تطبیق با کاشی‌های ترافیک Google.
 * خروجی: data/google-traffic/link-samples.json
 *
 * هر لینک جهت‌دار، چند نقطهٔ میانی (بر حسب lat/lon) در امتداد خطِ همان جهت دارد.
 * این نقاط بعداً در tools/build_google_traffic.py با پیکسل‌های کاشی‌های زوم ۱۷
 * مقایسه می‌شوند.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const T = require('../js/simulation.js');

const sim = new T.TrafficSimulation({ seed: 1 });
const records = [];
for (const link of sim.links.values()) {
  const sampleCount = Math.max(5, Math.min(15, Math.round(link.length / 35)));
  const samples = [];
  for (let i = 1; i <= sampleCount; i += 1) {
    const fraction = i / (sampleCount + 1);
    const pose = T.poseAt(link, link.length * fraction);
    const geo = T.localToGeo(pose.x, pose.y);
    samples.push([Number(geo.lat.toFixed(7)), Number(geo.lon.toFixed(7))]);
  }
  records.push({
    id: link.id,
    streetId: link.streetId,
    streetName: T.STREET_BY_ID[link.streetId].name,
    roadClass: link.roadClass,
    lengthM: Number(link.length.toFixed(1)),
    samples,
  });
}

const outDir = path.join(__dirname, '..', 'data', 'google-traffic');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(
  path.join(outDir, 'link-samples.json'),
  JSON.stringify({ generatedBy: 'tools/export_link_samples.js', linkCount: records.length, links: records }, null, 2),
  'utf8'
);
console.log(`نمونه‌ها برای ${records.length} لینک نوشته شد: data/google-traffic/link-samples.json`);
