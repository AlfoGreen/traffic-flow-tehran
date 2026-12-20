/*
 * صفحهٔ اول ترافیک تهران — نمای کلی ۲۲ منطقه.
 * داده‌ها و رندر نقشه از ماژول‌های مستقل می‌آیند؛ این فایل فقط پل DOM است.
 */
(function () {
  'use strict';

  const CITY = window.TEHRAN_CITY;
  const TRAFFIC = window.TEHRAN_TRAFFIC;
  const NETWORKS = window.DISTRICT_NETWORKS || { areas: {} };
  const macroFactory = window.CityMacro;
  if (!CITY || !TRAFFIC || !macroFactory) {
    const live = document.getElementById('homeLive');
    if (live) live.textContent = 'دادهٔ نمای تهران بارگیری نشد.';
    return;
  }

  const $ = (id) => document.getElementById(id);
  const fa = (value) => Number(value).toLocaleString('fa-IR');
  const fa1 = (value) => Number(value).toLocaleString('fa-IR', { maximumFractionDigits: 1 });
  const num = (value) => (value === null || value === undefined ? '—' : (Number.isInteger(value) ? fa(value) : fa1(value)));

  const homeStats = $('homeStats');
  const hint = $('homeHint');
  const districtInfo = $('homeDistrictInfo');
  const districtName = $('homeDistrictName');
  const districtFacts = $('homeDistrictFacts');
  const enterBtn = $('homeEnterBtn');

  let macro = null;
  let trafficLayer = null;
  let zonesVisible = true;
  const defaultHintText = hint.textContent;

  function pointInRing(lon, lat, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      const xi = ring[i][0], yi = ring[i][1];
      const xj = ring[j][0], yj = ring[j][1];
      if (((yi > lat) !== (yj > lat)) && (lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }

  function pointInGeometry(lon, lat, geometry) {
    if (!geometry) return false;
    if (geometry.type === 'Polygon') return pointInRing(lon, lat, geometry.coordinates[0]);
    if (geometry.type === 'MultiPolygon') return geometry.coordinates.some((poly) => pointInRing(lon, lat, poly[0]));
    return false;
  }

  function districtAtPoint(lat, lng) {
    const district = CITY.districts.find((item) => pointInGeometry(lng, lat, item.geometry));
    return district ? district.area : null;
  }

  function simulatorLink(area) {
    const map = macro.map;
    const center = map.getCenter();
    const query = new URLSearchParams({ district: area });
    if (map.getZoom() >= 14 && districtAtPoint(center.lat, center.lng) === area) {
      query.set('lat', center.lat.toFixed(6));
      query.set('lng', center.lng.toFixed(6));
      query.set('z', map.getZoom());
    }
    return 'simulator.html?' + query;
  }

  function classLabel(roadClass) {
    if (roadClass === 'arterial') return 'اصلی';
    if (roadClass === 'collector') return 'فرعی';
    return 'کوچه';
  }

  function formatSnapshot(utc) {
    if (!utc) return '';
    const date = new Date(utc);
    if (Number.isNaN(date.getTime())) return '';
    try {
      const text = new Intl.DateTimeFormat('fa-IR', {
        timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit', month: 'long', day: 'numeric',
      }).format(date);
      return 'اسنپ‌شات ترافیک: ' + text;
    } catch (error) {
      return '';
    }
  }

  function fact(label, value, extraClass) {
    return '<div class="home-fact-pair' + (extraClass ? ' ' + extraClass : '') + '"><span>' + label +
      '</span><strong>' + value + '</strong></div>';
  }

  function showDistrict(area) {
    const district = CITY.districts.find((item) => item.area === Number(area));
    if (!district) return;
    const traffic = TRAFFIC.districts[String(area)] || null;
    const network = (NETWORKS.areas || {})[String(area)] || null;
    const st = district.stats;
    hint.hidden = true;
    districtInfo.hidden = false;
    districtName.textContent = district.name;
    const indexLabel = traffic && traffic.index !== null
      ? fa(traffic.index) + ' از ۱۰۰ (' + (traffic.index >= 70 ? 'روان‌تر' : traffic.index >= 55 ? 'متوسط' : 'سنگین‌تر') + ')'
      : 'داده ندارد';
    let html = '';
    html += fact('شاخص ترافیک Google', indexLabel);
    html += fact('پوشش ترافیک Google', traffic ? fa(Math.round(traffic.coverage * 100)) + '٪' : '—');
    html += fact('راه‌های major', fa(st.ways) + ' قطعه · ' + fa1(st.lengthKm) + ' کیلومتر');
    html += fact('میانگین حداکثر سرعت', st.avgMaxspeedKmh !== null ? fa1(st.avgMaxspeedKmh) + ' km/h' : '—');
    html += fact('پوشش maxspeed', fa(Math.round(st.maxspeedCoverage * 100)) + '٪');
    html += fact('ردهٔ غالب', classLabel(st.topClass));
    if (network) {
      html += fact('شبکهٔ خرد منطقه', fa(network.stats.streets) + ' خیابان/کوچه · ' + fa(network.stats.actualNodes) + ' تقاطع');
      html += fact('چراغ‌های OSM', fa(network.stats.signals) + ' تقاطع · ' + fa1(network.stats.totalLengthM / 1000) + ' کیلومتر');
    }
    districtFacts.innerHTML = html;
    enterBtn.href = simulatorLink(district.area);
    enterBtn.dataset.area = district.area;
    enterBtn.textContent = 'نمایش جریان خرد ' + district.name;
  }

  function renderStats() {
    const streetTotal = Object.values(NETWORKS.areas || {}).reduce((sum, item) => sum + (item.stats.streets || 0), 0);
    const signalTotal = Object.values(NETWORKS.areas || {}).reduce((sum, item) => sum + (item.stats.signals || 0), 0);
    const items = [
      [fa(CITY.districts.length), 'منطقهٔ شهرداری'],
      [fa(CITY.stats.ways), 'قطعه راه major (OSM)'],
      [fa1(CITY.stats.totalLengthKm), 'کیلومتر راه major'],
      [fa(signalTotal), 'تقاطع چراغ‌دار OSM'],
      [fa(streetTotal), 'خیابان/کوچه در شبکه‌های خرد'],
      [fa(CITY.streets.length), 'خیابان با maxspeed شهر'],
    ];
    homeStats.innerHTML = items.map(([value, label]) =>
      '<div class="home-stat"><b>' + value + '</b><span>' + label + '</span></div>').join('');
    const snap = formatSnapshot(TRAFFIC.meta && TRAFFIC.meta.fetchedAtUTC);
    const snapEl = $('homeSnapshotTime');
    if (snapEl) snapEl.textContent = snap;
  }

  function init() {
    if (!window.L) return;
    renderStats();

    macro = new macroFactory({
      container: $('homeMap'),
      city: CITY,
      traffic: TRAFFIC,
      maxZoom: 19,
      zoomSnap: 0.5,
      onDistrictSelect: showDistrict,
    });

    // لایهٔ ترافیک Google شهر (کاشی‌های زوم ۱۴، بدون API) مستقیم روی نقشهٔ کلی.
    const map = macro.map;
    map.createPane('homeTrafficPane');
    const pane = map.getPane('homeTrafficPane');
    pane.style.zIndex = '350';
    pane.style.pointerEvents = 'none';
    const cityBounds = window.L.latLngBounds(
      [CITY.meta.bounds[0], CITY.meta.bounds[1]],
      [CITY.meta.bounds[2], CITY.meta.bounds[3]]
    );
    trafficLayer = window.L.tileLayer('data/google-traffic-city/14/{x}_{y}.png', {
      pane: 'homeTrafficPane',
      minZoom: 10,
      maxZoom: map.getMaxZoom(),
      minNativeZoom: 14,
      maxNativeZoom: 14,
      bounds: cityBounds,
      opacity: 0.88,
      attribution: 'Traffic &copy; Google Maps',
    }).addTo(map);
    const viewportTraffic = new window.ViewportTraffic(map, CITY.districts);
    function updateDetail() {
      const zoom = map.getZoom();
      $('homeMap').classList.toggle('has-vehicle-detail', zoom >= window.TRAFFIC_CAR_ZOOM);
      trafficLayer.setOpacity(Math.max(0.35, 0.88 - Math.max(0, zoom - 14) * 0.15));
    }
    map.on('zoomend', updateDetail);
    map.on('moveend', () => {
      if (!districtInfo.hidden) enterBtn.href = simulatorLink(Number(enterBtn.dataset.area));
    });
    updateDetail();

    $('homeTrafficBtn').addEventListener('click', () => {
      if (!trafficLayer) return;
      const pressed = $('homeTrafficBtn').getAttribute('aria-pressed') === 'true';
      if (pressed) {
        map.removeLayer(trafficLayer);
        $('homeTrafficBtn').setAttribute('aria-pressed', 'false');
      } else {
        trafficLayer.addTo(map);
        $('homeTrafficBtn').setAttribute('aria-pressed', 'true');
      }
    });

    $('homeSpeedBtn').addEventListener('click', () => {
      const visible = macro.toggleSpeedOverlay();
      $('homeSpeedBtn').setAttribute('aria-pressed', String(visible));
    });

    $('homeFitBtn').addEventListener('click', () => macro.fitBounds());

    function setZonesVisible(visible) {
      zonesVisible = Boolean(visible);
      macro.setDistrictsVisible(zonesVisible);
      const btn = $('homeZonesBtn');
      btn.setAttribute('aria-pressed', String(zonesVisible));
      btn.textContent = zonesVisible ? 'ناحیه‌بندی' : 'ناحیه‌بندی خاموش';
      document.body.classList.toggle('is-unified-mode', !zonesVisible);
      if (!zonesVisible) {
        districtInfo.hidden = true;
        hint.hidden = false;
        hint.textContent = 'نمای یکپارچهٔ تهران. برای دیدن خودروهای شبیه‌سازی‌شده، روی نقشه زوم کن. برای اجرای سناریو از مرکز نقشه، «جریان پیوسته از این‌جا» را بزن.';
        if (trafficLayer && !map.hasLayer(trafficLayer)) {
          trafficLayer.addTo(map);
          $('homeTrafficBtn').setAttribute('aria-pressed', 'true');
        }
      } else {
        hint.hidden = false;
        hint.textContent = defaultHintText;
      }
    }
    $('homeZonesBtn').addEventListener('click', () => setZonesVisible(!zonesVisible));
    if (new URLSearchParams(window.location.search).get('unified') === '1') setZonesVisible(false);

    $('homeCenterFlowBtn').addEventListener('click', () => {
      const center = macro.map.getCenter();
      const area = districtAtPoint(center.lat, center.lng);
      if (!area) {
        hint.hidden = false;
        hint.textContent = 'مرکز فعلی نقشه داخل مرز هیچ منطقه‌ای نیست؛ روی یکی از مناطق کلیک کن.';
        return;
      }
      window.location.href = simulatorLink(area);
    });

    // نشانگرهای جاده‌ای (کلی) با نوار ابزار جابه‌جا نشوند.
    window.tehranHome = { macro, showDistrict, setZonesVisible, state: { map, trafficLayer, viewportTraffic } };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
