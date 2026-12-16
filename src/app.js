(function () {
  'use strict';

  const files = {
    districts: 'data/processed/batas_kecamatan_jakarta_selatan.geojson',
    roads: 'data/processed/jaringan_jalan_jakarta_selatan.geojson',
    venues: 'data/processed/nightlife_venues.geojson'
  };
  const categoryMeta = [
    { key: 'nightclub', label: 'Nightclub', color: '#bd7bff', icon: 'disc' },
    { key: 'bar & pub', label: 'Bar & pub', color: '#59e7ed', icon: 'glass' },
    { key: 'lounge', label: 'Lounge', color: '#ff75b5', icon: 'sofa' },
    { key: 'karaoke', label: 'Karaoke', color: '#f7bd64', icon: 'mic' },
    { key: 'live music', label: 'Live music', color: '#a5ec7b', icon: 'music' }
  ];
  const state = {
    map: null, data: {}, layers: {}, markerGroup: null, markerLookup: new Map(),
    selectedCategories: new Set(categoryMeta.map(function (item) { return item.key; })),
    measureMode: null, measurePoints: [], measureLayer: null, locationLayer: null,
    searchIndex: [], searchTimer: null
  };
  const byId = function (id) { return document.getElementById(id); };
  const escapeHtml = function (value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (char) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char];
    });
  };
  const formatNumber = function (value) {
    return new Intl.NumberFormat('id-ID').format(value);
  };
  function categoryIconSvg(icon) {
    const paths = {
      disc: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="2.3"/><path d="M12 3.5v6.2M20.5 12h-6.2M12 20.5v-6.2M3.5 12h6.2"/>',
      glass: '<path d="M5 4h14l-1.4 6.2a5.7 5.7 0 0 1-11.2 0L5 4Z"/><path d="M12 15.5V21m-4 0h8"/>',
      sofa: '<path d="M5 12V9.5a2 2 0 0 1 4 0V12h6V9.5a2 2 0 0 1 4 0V12a2.5 2.5 0 0 1 2 2.5V19H3v-4.5A2.5 2.5 0 0 1 5 12Z"/><path d="M5 19v2m14-2v2"/>',
      mic: '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M6 11v1a6 6 0 0 0 12 0v-1m-6 7v3m-4 0h8"/>',
      music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>'
    };
    return '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + (paths[icon] || paths.music) + '</svg>';
  }

  function makeMap() {
    if (!window.L) throw new Error('Leaflet belum termuat. Periksa koneksi untuk library peta.');
    state.map = L.map('map', {
      zoomControl: false,
      preferCanvas: true,
      minZoom: 9,
      maxZoom: 19,
      zoomSnap: 0.5,
      doubleClickZoom: true
    });
    L.control.zoom({ position: 'bottomright' }).addTo(state.map);
    L.control.scale({ position: 'bottomleft', metric: true, imperial: false, maxWidth: 110 }).addTo(state.map);
    state.layers.basemap = {
      dark: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 16, attribution: 'Tiles &copy; Esri — Sources: Esri, HERE, Garmin, USGS, Intermap, increment P Corp.'
      }),
      light: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 19, attribution: 'Tiles &copy; Esri and its data partners'
      })
    };
    state.layers.basemap.dark.addTo(state.map);
    state.layers.measure = L.layerGroup().addTo(state.map);
    state.layers.location = L.layerGroup().addTo(state.map);
    state.map.setView([-6.27, 106.81], 12);
    state.map.on('zoomend', updateZoom);
    state.map.on('mousemove', updateCoordinates);
    state.map.on('click', addMeasurePoint);
    state.map.on('dblclick', finishMeasure);
    state.map.on('locationfound', onLocationFound);
    state.map.on('locationerror', onLocationError);
    updateZoom();
  }

  async function loadData() {
    const entries = window.NIGHTLIFE_DATA ? Object.entries(window.NIGHTLIFE_DATA) : await Promise.all(Object.entries(files).map(async function (entry) {
      const response = await fetch(entry[1]);
      if (!response.ok) throw new Error('File ' + entry[1] + ' tidak dapat dibaca (' + response.status + ').');
      return [entry[0], await response.json()];
    }));
    entries.forEach(function (entry) { state.data[entry[0]] = entry[1]; });
    validateCollections();
    buildLayers();
    renderCategories();
    renderCategoryStats();
    renderDistrictStats();
    buildSearchIndex();
    renderVenues();
    wireControls();
    fitCoverage();
    byId('mapLoading').hidden = true;
    if (byId('topStatus')) byId('topStatus').textContent = 'DATA SIAP';
    byId('venueLayerCount').textContent = formatNumber(state.data.venues.features.length) + ' titik OSM';
    byId('visibleCount').textContent = formatNumber(state.data.venues.features.length);
    byId('mapError').hidden = true;
  }

  function validateCollections() {
    const expected = { districts: 'Polygon', roads: null, venues: 'Point' };
    Object.keys(expected).forEach(function (key) {
      const collection = state.data[key];
      if (!collection || collection.type !== 'FeatureCollection' || !Array.isArray(collection.features)) {
        throw new Error('Format GeoJSON ' + key + ' tidak valid.');
      }
      if (key !== 'roads' && collection.features.some(function (feature) { return !feature.geometry || feature.geometry.type !== expected[key]; })) {
        throw new Error('Tipe geometri ' + key + ' tidak sesuai.');
      }
    });
    if (state.data.venues.features.length !== 43) {
      console.warn('Jumlah titik hiburan malam saat ini:', state.data.venues.features.length, '(nilai terakhir yang didokumentasikan: 43).');
    }
  }

  function buildLayers() {
    const districts = state.data.districts.features;
    state.layers.districts = L.geoJSON(state.data.districts, {
      style: function () {
        return { color: '#b778ff', weight: 1.15, opacity: 0.72, fillColor: '#9e60e0', fillOpacity: 0.055 };
      },
      onEachFeature: function (feature, layer) {
        layer.bindPopup(popupForDistrict(feature.properties || {}), { maxWidth: 280 });
        layer.on({
          mouseover: function (event) {
            event.target.setStyle({ color: '#ddaaff', weight: 2.5, fillOpacity: 0.13 });
            event.target.bringToFront();
          },
          mouseout: function (event) { state.layers.districts.resetStyle(event.target); }
        });
      }
    }).addTo(state.map);

    state.layers.roads = L.geoJSON(state.data.roads, {
      renderer: L.canvas({ padding: 0.35 }),
      style: function () { return { color: '#5cced8', weight: 1.05, opacity: 0.37, lineCap: 'round', lineJoin: 'round' }; },
      onEachFeature: function (feature, layer) {
        layer.bindPopup(popupForRoad(feature.properties || {}), { maxWidth: 280 });
        layer.on({
          mouseover: function (event) { event.target.setStyle({ color: '#8bf6f4', weight: 2.2, opacity: 0.9 }); },
          mouseout: function (event) { state.layers.roads.resetStyle(event.target); }
        });
      }
    }).addTo(state.map);
  }

  function popupShell(kicker, title, rows, link) {
    const rowHtml = rows.map(function (row) {
      return '<div class="popup-row"><span>' + escapeHtml(row[0]) + '</span><b>' + escapeHtml(row[1] || 'Tidak tersedia') + '</b></div>';
    }).join('');
    return '<div class="popup-kicker">' + escapeHtml(kicker) + '</div><div class="popup-title">' + escapeHtml(title) + '</div>' + rowHtml + (link ? '<a class="popup-link" href="' + escapeHtml(link.url) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(link.label) + ' ↗</a>' : '');
  }

  function popupForVenue(properties) {
    const categories = Array.isArray(properties.categories) ? properties.categories.join(', ') : properties.category;
    const rows = [
      ['Kategori', categories],
      ['Alamat', properties.address],
      ['Kecamatan', properties.district_name],
      ['Sumber', properties.source || 'OpenStreetMap']
    ];
    return popupShell('VENUE HIBURAN MALAM', properties.name || 'Nama tidak tercatat di OSM', rows,
      properties.source_url ? { url: properties.source_url, label: 'Lihat objek OSM' } : null);
  }

  function popupForDistrict(properties) {
    return popupShell('BATAS ADMINISTRASI', properties.wadmkc || 'Nama kecamatan tidak tersedia', [
      ['Kota', properties.wadmkk],
      ['Kode kecamatan', properties.kdcpum],
      ['Luas sumber (ha)', properties.luaswh == null ? null : formatNumber(properties.luaswh)]
    ]);
  }

  function popupForRoad(properties) {
    return popupShell('JARINGAN JALAN', properties.namobj || 'Nama jalan tidak tercatat', [
      ['Kode fitur', properties.fcode],
      ['Kecamatan', properties.wadmkc],
      ['Kelurahan', properties.wadmkd],
      ['Kota', properties.wadmkk]
    ]);
  }

  function getVenueFeatures() {
    const hasFilter = state.selectedCategories.size > 0;
    return state.data.venues.features.filter(function (feature) {
      const categories = feature.properties && Array.isArray(feature.properties.categories) ? feature.properties.categories : [];
      return hasFilter && categories.some(function (category) { return state.selectedCategories.has(category); });
    });
  }

  function makeVenueMarker(feature) {
    const point = feature.geometry.coordinates;
    const properties = feature.properties || {};
    const primaryCategory = (properties.categories || [])[0] || properties.category || 'live music';
    const category = categoryMeta.find(function (item) { return item.key === primaryCategory; }) || categoryMeta[0];
    const marker = L.marker([point[1], point[0]], {
      icon: L.divIcon({
        className: 'venue-marker venue-marker--' + category.icon,
        html: '<span class="venue-marker-shell" style="--venue-color:' + category.color + '">' + categoryIconSvg(category.icon) + '</span>',
        iconSize: [30, 30], iconAnchor: [15, 15]
      }),
      title: properties.name || 'Nama tidak tercatat',
      riseOnHover: true
    });
    marker.bindPopup(popupForVenue(feature.properties), { maxWidth: 290 });
    const type = (properties.categories || [])[0] || properties.category || 'venue';
    marker.bindTooltip(escapeHtml(properties.name || 'Nama tidak tercatat') + ' · ' + escapeHtml(type), { direction: 'top', offset: [0, -12] });
    marker.on('mouseover', function () { marker.setZIndexOffset(500); });
    marker.featureData = feature;
    return marker;
  }

  function renderVenues() {
    if (state.markerGroup) state.map.removeLayer(state.markerGroup);
    state.markerLookup.clear();
    const groupOptions = {
      showCoverageOnHover: false, zoomToBoundsOnClick: true, spiderfyOnMaxZoom: true,
      disableClusteringAtZoom: 16, maxClusterRadius: 46
    };
    if (L.markerClusterGroup) {
      state.markerGroup = L.markerClusterGroup(Object.assign(groupOptions, {
        iconCreateFunction: function (cluster) {
          const count = cluster.getChildCount();
          const size = count < 10 ? 'small' : count < 25 ? 'medium' : 'large';
          return L.divIcon({ html: '<div>' + count + '</div>', className: 'marker-cluster marker-cluster-' + size, iconSize: [40, 40] });
        }
      }));
    } else {
      state.markerGroup = L.layerGroup();
    }
    getVenueFeatures().forEach(function (feature) {
      const marker = makeVenueMarker(feature);
      state.markerLookup.set(feature.properties.osm_type + '/' + feature.properties.osm_id, marker);
      state.markerGroup.addLayer(marker);
    });
    if (byId('toggleVenues').checked) state.markerGroup.addTo(state.map);
    updateVisibleCount();
  }

  function renderCategories() {
    const features = state.data.venues.features;
    const host = byId('categoryList');
    host.innerHTML = categoryMeta.map(function (item) {
      const count = features.filter(function (feature) {
        return (feature.properties.categories || []).includes(item.key);
      }).length;
      const checked = state.selectedCategories.has(item.key) ? ' checked' : '';
      return '<label class="category-row"><input type="checkbox" data-category="' + escapeHtml(item.key) + '"' + checked + (count === 0 ? ' disabled' : '') + '><span class="category-symbol" style="--category-color:' + item.color + '">' + categoryIconSvg(item.icon) + '</span><span class="category-label">' + escapeHtml(item.label) + '</span><span class="category-count' + (count === 0 ? ' zero' : '') + '">' + count + '</span></label>';
    }).join('');
  }

  function renderCategoryStats() {
    const features = state.data.venues.features;
    const counts = categoryMeta.map(function (item) {
      return { item: item, count: features.filter(function (feature) { return (feature.properties.categories || []).includes(item.key); }).length };
    });
    const max = Math.max.apply(null, counts.map(function (entry) { return entry.count; }).concat([1]));
    byId('categoryStats').innerHTML = counts.map(function (entry) {
      const width = entry.count ? Math.max(2, (entry.count / max) * 100) : 0;
      return '<div class="stat-line" style="--stat-color:' + entry.item.color + '"><span class="category-color" style="color:' + entry.item.color + ';background:' + entry.item.color + '"></span><span>' + escapeHtml(entry.item.label) + '</span><b>' + entry.count + '</b><div class="bar-track"><div class="bar-fill" style="width:' + width + '%"></div></div></div>';
    }).join('');
  }

  function pointInRing(point, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[j], b = ring[i];
      if (((a[1] > point[1]) !== (b[1] > point[1])) && point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
  }

  function pointInPolygon(point, rings) {
    let inside = false;
    rings.forEach(function (ring) { if (pointInRing(point, ring)) inside = !inside; });
    return inside;
  }

  function districtFor(point) {
    for (const feature of state.data.districts.features) {
      const geometry = feature.geometry;
      const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
      if (polygons.some(function (rings) { return pointInPolygon(point, rings); })) return feature.properties.wadmkc || null;
    }
    return null;
  }

  function renderDistrictStats() {
    const counts = new Map();
    state.data.districts.features.forEach(function (feature) { counts.set(feature.properties.wadmkc || 'Tidak diketahui', 0); });
    state.data.venues.features.forEach(function (feature) {
      const district = districtFor(feature.geometry.coordinates);
      if (district) counts.set(district, (counts.get(district) || 0) + 1);
      feature.properties.district_name = district;
    });
    const sorted = Array.from(counts.entries()).sort(function (a, b) { return b[1] - a[1] || a[0].localeCompare(b[0]); }).slice(0, 5);
    const max = Math.max.apply(null, sorted.map(function (entry) { return entry[1]; }).concat([1]));
    byId('districtStats').innerHTML = sorted.map(function (entry, index) {
      return '<div class="district-row"><span class="district-rank">0' + (index + 1) + '</span><span class="district-name">' + escapeHtml(entry[0]) + '<i style="width:' + Math.round((entry[1] / max) * 100) + '%"></i></span><span class="district-count">' + entry[1] + '</span></div>';
    }).join('');
  }

  function updateVisibleCount() {
    const visible = byId('toggleVenues') && byId('toggleVenues').checked ? getVenueFeatures().length : 0;
    byId('visibleCount').textContent = formatNumber(visible);
  }

  function buildSearchIndex() {
    const index = [];
    state.data.venues.features.forEach(function (feature) {
      const properties = feature.properties || {};
      index.push({ type: 'venue', name: properties.name || 'Nama tidak tercatat', detail: (properties.categories || []).join(' · ') || 'Lokasi OSM', text: [properties.name, properties.address, properties.category, (properties.categories || []).join(' '), properties.district_name].join(' ').toLocaleLowerCase('id'), feature: feature });
    });
    state.data.districts.features.forEach(function (feature) {
      const properties = feature.properties || {};
      index.push({ type: 'district', name: properties.wadmkc || 'Kecamatan', detail: 'Kecamatan · Jakarta Selatan', text: [properties.wadmkc, properties.wadmkk, properties.kdcpum].join(' ').toLocaleLowerCase('id'), feature: feature });
    });
    state.data.roads.features.forEach(function (feature) {
      const properties = feature.properties || {};
      if (properties.namobj) index.push({ type: 'road', name: properties.namobj, detail: 'Jaringan jalan', text: String(properties.namobj).toLocaleLowerCase('id'), feature: feature });
    });
    state.searchIndex = index;
  }

  function fitCoverage() {
    const bounds = state.layers.districts.getBounds();
    if (bounds.isValid()) state.map.fitBounds(bounds, { padding: [48, 45], maxZoom: 13 });
  }

  function updateZoom() {
    if (state.map) byId('zoomReadout').textContent = 'ZOOM ' + state.map.getZoom().toFixed(0);
  }

  function updateCoordinates(event) {
    const lat = event.latlng.lat.toFixed(4);
    const lng = event.latlng.lng.toFixed(4);
    byId('mapCoordinates').innerHTML = '<span class="coord-dot"></span><span>' + lat + '° / ' + lng + '°</span><i></i><span id="zoomReadout">ZOOM ' + state.map.getZoom().toFixed(0) + '</span>';
  }

  function renderSearchResults(query) {
    const normalized = query.trim().toLocaleLowerCase('id');
    const host = byId('searchResults');
    if (normalized.length < 2) { host.hidden = true; host.innerHTML = ''; return; }
    const limited = [];
    for (const item of state.searchIndex) {
      if (item.text.includes(normalized)) limited.push(item);
      if (limited.length === 8) break;
    }
    if (!limited.length) {
      host.innerHTML = '<div class="search-empty">Tidak ada kecocokan pada data yang tersedia.</div>';
      host.hidden = false;
      return;
    }
    host.innerHTML = limited.map(function (item, index) {
      return '<button class="search-result" type="button" data-result="' + index + '"><span><b>' + escapeHtml(item.name) + '</b><small>' + escapeHtml(item.detail) + '</small></span><span class="result-tag">' + (item.type === 'venue' ? 'VENUE' : item.type === 'district' ? 'WILAYAH' : 'JALAN') + '</span></button>';
    }).join('');
    host.hidden = false;
    Array.from(host.querySelectorAll('[data-result]')).forEach(function (button) {
      button.addEventListener('click', function () {
        const item = limited[Number(button.dataset.result)];
        selectSearchResult(item);
        host.hidden = true;
        byId('searchInput').value = item.name;
      });
    });
    host._matches = limited;
  }

  function selectSearchResult(item) {
    if (item.type === 'venue') {
      const properties = item.feature.properties;
      if (!state.selectedCategories.size || !(properties.categories || []).some(function (category) { return state.selectedCategories.has(category); })) {
        state.selectedCategories = new Set(properties.categories || []);
        renderCategories();
        renderVenues();
      }
      if (!byId('toggleVenues').checked) {
        byId('toggleVenues').checked = true;
        state.markerGroup.addTo(state.map);
      }
      const key = properties.osm_type + '/' + properties.osm_id;
      const marker = state.markerLookup.get(key);
      if (marker) {
        if (state.markerGroup.zoomToShowLayer) state.markerGroup.zoomToShowLayer(marker, function () { marker.openPopup(); });
        else { state.map.setView(marker.getLatLng(), 16); marker.openPopup(); }
      }
    } else {
      const layer = item.type === 'district' ? state.layers.districts.getLayers().find(function (candidate) { return candidate.feature === item.feature; }) : state.layers.roads.getLayers().find(function (candidate) { return candidate.feature === item.feature; });
      if (layer) {
        if (item.type === 'district') state.map.fitBounds(layer.getBounds(), { padding: [40, 40], maxZoom: 15 });
        else state.map.fitBounds(layer.getBounds(), { padding: [55, 55], maxZoom: 16 });
        layer.openPopup();
      }
    }
    if (window.innerWidth <= 680) {
      byId('sidebar').classList.remove('mobile-open');
      byId('mobileMenu').setAttribute('aria-expanded', 'false');
    }
  }

  function wireControls() {
    byId('resetFilters').addEventListener('click', function () {
      state.selectedCategories = new Set(categoryMeta.map(function (item) { return item.key; }));
      renderCategories();
      wireCategoryControls();
      renderVenues();
    });
    wireCategoryControls();

    byId('toggleVenues').addEventListener('change', function (event) {
      if (event.target.checked) state.markerGroup.addTo(state.map); else state.map.removeLayer(state.markerGroup);
      updateVisibleCount();
    });
    byId('toggleRoads').addEventListener('change', function (event) {
      if (event.target.checked) state.layers.roads.addTo(state.map); else state.map.removeLayer(state.layers.roads);
    });
    byId('toggleDistricts').addEventListener('change', function (event) {
      if (event.target.checked) state.layers.districts.addTo(state.map); else state.map.removeLayer(state.layers.districts);
    });
    byId('searchInput').addEventListener('input', function (event) {
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(function () { renderSearchResults(event.target.value); }, 120);
    });
    byId('searchInput').addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        const first = byId('searchResults').querySelector('[data-result="0"]');
        if (first) { event.preventDefault(); first.click(); }
      }
      if (event.key === 'Escape') { byId('searchResults').hidden = true; event.target.blur(); }
    });
    document.addEventListener('click', function (event) {
      if (!event.target.closest('.search-section')) byId('searchResults').hidden = true;
    });
    byId('basemapSelect').addEventListener('change', function (event) {
      Object.values(state.layers.basemap).forEach(function (layer) { state.map.removeLayer(layer); });
      state.layers.basemap[event.target.value].addTo(state.map);
    });
    byId('resetView').addEventListener('click', fitCoverage);
    byId('locateButton').addEventListener('click', function () {
      if (!navigator.geolocation) { showStatus('Geolokasi tidak tersedia di browser ini.'); return; }
      showStatus('Meminta izin lokasi…');
      state.map.locate({ setView: true, maxZoom: 16, enableHighAccuracy: true, timeout: 9000 });
    });
    byId('measureDistance').addEventListener('click', function () { toggleMeasure('distance'); });
    byId('measureArea').addEventListener('click', function () { toggleMeasure('area'); });
    byId('finishMeasure').addEventListener('click', finishMeasure);
    byId('clearMeasure').addEventListener('click', clearMeasure);
    byId('mobileMenu').addEventListener('click', function () {
      const open = byId('sidebar').classList.toggle('mobile-open');
      byId('mobileMenu').setAttribute('aria-expanded', String(open));
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) {
        event.preventDefault(); byId('searchInput').focus();
      }
    });
  }

  function wireCategoryControls() {
    document.querySelectorAll('[data-category]').forEach(function (input) {
      input.addEventListener('change', function () {
        if (input.checked) state.selectedCategories.add(input.dataset.category);
        else state.selectedCategories.delete(input.dataset.category);
        renderVenues();
      });
    });
  }

  function showStatus(message) {
    if (byId('topStatus')) byId('topStatus').textContent = message.toUpperCase();
    clearTimeout(showStatus.timer);
    showStatus.timer = setTimeout(function () { if (byId('topStatus')) byId('topStatus').textContent = 'DATA SIAP'; }, 3800);
  }

  function onLocationFound(event) {
    state.layers.location.clearLayers();
    L.circle(event.latlng, { radius: event.accuracy / 2, color: '#4fe5ed', weight: 1, fillColor: '#4fe5ed', fillOpacity: 0.08 }).addTo(state.layers.location);
    L.circleMarker(event.latlng, { radius: 5, color: '#fff', weight: 2, fillColor: '#4fe5ed', fillOpacity: 1 }).bindPopup('Lokasi perangkat').addTo(state.layers.location);
    showStatus('Lokasi perangkat ditampilkan');
  }

  function onLocationError() { showStatus('Izin/lokasi perangkat tidak tersedia'); }

  function toggleMeasure(mode) {
    if (state.measureMode === mode) { stopMeasure(); return; }
    state.measureMode = mode;
    state.measurePoints = [];
    state.layers.measure.clearLayers();
    state.map.doubleClickZoom.disable();
    byId('measureDistance').classList.toggle('active', mode === 'distance');
    byId('measureArea').classList.toggle('active', mode === 'area');
    byId('measureDistance').setAttribute('aria-pressed', String(mode === 'distance'));
    byId('measureArea').setAttribute('aria-pressed', String(mode === 'area'));
    byId('measureReadout').hidden = false;
    byId('measureLabel').textContent = mode === 'distance' ? 'Jarak garis terbuka' : 'Luas poligon tertutup';
    byId('measureValue').textContent = mode === 'distance' ? 'Klik peta untuk menambah titik' : 'Butuh minimal 3 titik';
    state.map.getContainer().style.cursor = 'crosshair';
  }

  function addMeasurePoint(event) {
    if (!state.measureMode) return;
    state.measurePoints.push(event.latlng);
    renderMeasurement();
  }

  function renderMeasurement() {
    state.layers.measure.clearLayers();
    const points = state.measurePoints;
    points.forEach(function (point) {
      L.circleMarker(point, { radius: 4, color: '#fff', weight: 1.5, fillColor: '#b778ff', fillOpacity: 1 }).addTo(state.layers.measure);
    });
    if (points.length > 1 && state.measureMode === 'distance') {
      L.polyline(points, { color: '#4fe5ed', weight: 2.5, dashArray: '7 5' }).addTo(state.layers.measure);
      const meters = points.slice(1).reduce(function (total, point, index) { return total + points[index].distanceTo(point); }, 0);
      byId('measureValue').textContent = meters >= 1000 ? (meters / 1000).toFixed(2) + ' km' : Math.round(meters) + ' m';
      L.tooltip({ permanent: true, direction: 'top', className: 'measurement-label' }).setLatLng(points[points.length - 1]).setContent(byId('measureValue').textContent).addTo(state.layers.measure);
    } else if (points.length > 2 && state.measureMode === 'area') {
      L.polygon(points, { color: '#bd7bff', weight: 2, fillColor: '#bd7bff', fillOpacity: 0.12, dashArray: '6 4' }).addTo(state.layers.measure);
      const area = sphericalArea(points);
      byId('measureValue').textContent = area >= 1000000 ? (area / 1000000).toFixed(3) + ' km²' : Math.round(area) + ' m²';
      L.tooltip({ permanent: true, direction: 'top', className: 'measurement-label' }).setLatLng(points[points.length - 1]).setContent(byId('measureValue').textContent).addTo(state.layers.measure);
    } else {
      byId('measureValue').textContent = state.measureMode === 'area' ? points.length + ' titik · butuh 3' : points.length + ' titik';
    }
  }

  function sphericalArea(points) {
    if (points.length < 3) return 0;
    const radius = 6371008.8;
    let sum = 0;
    for (let i = 0; i < points.length; i++) {
      const current = points[i], next = points[(i + 1) % points.length];
      const lon1 = current.lng * Math.PI / 180, lon2 = next.lng * Math.PI / 180;
      const lat1 = current.lat * Math.PI / 180, lat2 = next.lat * Math.PI / 180;
      sum += (lon2 - lon1) * (2 + Math.sin(lat1) + Math.sin(lat2));
    }
    return Math.abs(sum * radius * radius / 2);
  }

  function finishMeasure() {
    if (!state.measureMode) return;
    if (state.measureMode === 'area' && state.measurePoints.length < 3) {
      byId('measureLabel').textContent = 'Tambahkan minimal 3 titik untuk luas';
      return;
    }
    stopMeasure();
  }

  function stopMeasure() {
    state.measureMode = null;
    state.map.doubleClickZoom.enable();
    state.map.getContainer().style.cursor = '';
    byId('measureDistance').classList.remove('active');
    byId('measureArea').classList.remove('active');
    byId('measureDistance').setAttribute('aria-pressed', 'false');
    byId('measureArea').setAttribute('aria-pressed', 'false');
    if (!state.measurePoints.length) byId('measureReadout').hidden = true;
  }

  function clearMeasure() {
    state.measurePoints = [];
    state.layers.measure.clearLayers();
    byId('measureReadout').hidden = true;
    if (state.measureMode) stopMeasure();
  }

  function showError(error) {
    console.error(error);
    byId('mapLoading').hidden = true;
    byId('mapError').hidden = false;
    byId('mapError').textContent = 'Data peta belum berhasil dimuat: ' + (error.message || 'Kesalahan tidak diketahui') + '. Coba muat ulang halaman dan pastikan library Leaflet dapat diakses.';
    byId('topStatus').textContent = 'PERIKSA SUMBER DATA';
  }

  document.addEventListener('DOMContentLoaded', function () {
    try {
      makeMap();
      loadData().catch(showError);
    } catch (error) { showError(error); }
  });
}());
