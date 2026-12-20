/*
 * CityMacro — نمای ماکروی کل تهران (SRP: فقط نمایش/تعامل نقشهٔ شهر)
 * ----------------------------------------------------------------
 * ورودی‌ها تزریق می‌شوند: دادهٔ شهر (۲۲ منطقه + آمار سرعت)، دادهٔ ترافیک Google
 * (شاخص هر منطقه) و یک callback هنگام انتخاب منطقه. این کلاس نه شبیه‌ساز را
 * می‌شناسد و نه DOM بیرون از نقشه را؛ برای همین برای هر شهر/دادهٔ دیگری قابل
 * استفاده است (DIP). جزئیات نقشهٔ خرد در ماژول جداگانهٔ خرد باقی می‌ماند.
 */
(function (root) {
  'use strict';
  const L = root.L;
  if (!L) throw new Error('Leaflet باید قبل از city-macro بارگذاری شود.');

  function trafficColor(index) {
    if (index === null || index === undefined) return '#9aa3a8';
    const t = Math.max(0, Math.min(1, (index - 16) / 84));
    const hue = 6 + t * 126; // 16→قرمز، 100→سبز
    return `hsl(${hue.toFixed(0)} 62% 46%)`;
  }

  class CityMacro {
    constructor(options) {
      this.city = options.city;
      this.traffic = options.traffic || { districts: {} };
      this.onDistrictSelect = options.onDistrictSelect || null;
      this.selectedArea = null;
      this.speedVisible = false;
      this.map = L.map(options.container, {
        zoomControl: true,
        attributionControl: false,
        minZoom: 10,
        maxZoom: options.maxZoom || 14,
        zoomSnap: options.zoomSnap || 1,
        zoomDelta: options.zoomSnap || 1,
        preferCanvas: true,
      });
      const b = this.city.meta.bounds;
      this.bounds = L.latLngBounds([b[0], b[1]], [b[2], b[3]]);
      this.map.setMaxBounds(this.bounds.pad(0.04));
      L.tileLayer('tiles/google-tehran/{z}/{x}_{y}.png', {
        minZoom: 10,
        maxZoom: this.map.getMaxZoom(),
        maxNativeZoom: 14,
        detectRetina: false,
        attribution: '&copy; Google Maps',
      }).addTo(this.map);

      this.speedOverlay = L.imageOverlay('data/city/speed-overlay.png', this.bounds, {
        opacity: 0.74,
        interactive: false,
      });

      const features = this.city.districts.map((district) => ({
        type: 'Feature',
        properties: { area: district.area, name: district.name, id: district.id },
        geometry: district.geometry,
      }));
      if (options.maxZoom > 14) this.map.createPane('districtPane');
      this.districtLayer = L.geoJSON({ type: 'FeatureCollection', features }, {
        pane: options.maxZoom > 14 ? 'districtPane' : 'overlayPane',
        style: (feature) => this._style(feature),
        onEachFeature: (feature, layer) => {
          const area = feature.properties.area;
          layer.bindTooltip(feature.properties.name.replace('منطقه ', 'منطقهٔ '), {
            permanent: true,
            direction: 'center',
            className: 'city-district-label',
            interactive: false,
          });
          layer.on('click', () => this.selectArea(area));
          layer.on('mouseover', () => { if (area !== this.selectedArea) layer.setStyle({ weight: 2.2, fillOpacity: 0.58 }); });
          layer.on('mouseout', () => { if (area !== this.selectedArea) this.districtLayer.resetStyle(layer); });
        },
      }).addTo(this.map);
      this.map.fitBounds(this.bounds, { padding: [16, 16] });
    }

    _style(feature) {
      const area = feature.properties.area;
      const t = this.traffic.districts[String(area)];
      const index = t && t.index !== null ? t.index : null;
      return {
        color: '#ffffff',
        weight: 1.1,
        opacity: 0.9,
        fillColor: trafficColor(index),
        fillOpacity: 0.42,
      };
    }

    _highlight() {
      this.districtLayer.eachLayer((layer) => {
        const area = layer.feature.properties.area;
        if (area === this.selectedArea) layer.setStyle({ weight: 3.2, color: '#1a73e8', fillOpacity: 0.66 });
        else this.districtLayer.resetStyle(layer);
      });
    }

    selectArea(area) {
      this.selectedArea = area;
      this._highlight();
      if (this.onDistrictSelect) this.onDistrictSelect(area);
    }

    toggleSpeedOverlay() {
      this.speedVisible = !this.speedVisible;
      if (this.speedVisible) {
        this.speedOverlay.addTo(this.map);
        this.speedOverlay.bringToBack();
        this.districtLayer.bringToFront();
      } else {
        this.map.removeLayer(this.speedOverlay);
      }
      return this.speedVisible;
    }

    /** خاموش‌کردن ناحیه‌بندی: فقط نقشه و لایهٔ ترافیک یکپارچه می‌ماند. */
    setDistrictsVisible(visible) {
      const show = Boolean(visible);
      const has = this.map.hasLayer(this.districtLayer);
      if (show && !has) this.map.addLayer(this.districtLayer);
      if (!show && has) this.map.removeLayer(this.districtLayer);
      if (!show) this.selectedArea = null;
    }

    invalidateSize() {
      this.map.invalidateSize({ pan: false });
    }

    fitBounds() {
      this.map.fitBounds(this.bounds, { padding: [16, 16] });
    }
  }

  root.CityMacro = CityMacro;
  root.CityMacroColors = { trafficColor };
  root.cityTrafficColor = trafficColor;
})(typeof window !== 'undefined' ? window : globalThis);
