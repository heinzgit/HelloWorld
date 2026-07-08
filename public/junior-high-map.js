const state = {
  map: null,
  points: [],
  mapScriptLoading: null
};

const elements = {
  hint: document.querySelector('#mapWindowHint'),
  map: document.querySelector('#juniorHighMap')
};

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function getQueryParams() {
  return new URLSearchParams(window.location.search);
}

function hasRequiredCriteria(params) {
  return (
    params.get('batchType') === '名额分配到校' &&
    Boolean(params.get('year')) &&
    Boolean(params.get('districtName'))
  );
}

function renderEmpty(message) {
  elements.hint.textContent = message;
  elements.map.innerHTML = `<div class="map-empty">${escapeHtml(message)}</div>`;
}

async function loadMapConfig() {
  const response = await fetch('/api/map-config');
  if (!response.ok) throw new Error('地图配置加载失败');
  return response.json();
}

function loadBaiduMapScript(ak) {
  if (window.BMap) return Promise.resolve();
  if (state.mapScriptLoading) return state.mapScriptLoading;

  state.mapScriptLoading = new Promise((resolve, reject) => {
    const callbackName = `initBaiduMap_${Date.now()}`;
    const script = document.createElement('script');

    window[callbackName] = () => {
      delete window[callbackName];
      resolve();
    };

    script.src = `https://api.map.baidu.com/api?v=3.0&ak=${encodeURIComponent(ak)}&callback=${callbackName}`;
    script.async = true;
    script.onerror = () => {
      delete window[callbackName];
      reject(new Error('百度地图脚本加载失败'));
    };
    document.head.appendChild(script);
  });

  return state.mapScriptLoading;
}

function buildMapInfoHtml(point) {
  const admissions = point.admissions
    .slice(0, 16)
    .map(
      (item) => `
        <li>
          <span>${escapeHtml(item.schoolName)}</span>
          <strong>${escapeHtml(item.score || '-')}</strong>
        </li>
      `
    )
    .join('');
  const moreCount = Math.max(point.admissions.length - 16, 0);

  return `
    <div class="map-info-window">
      <h3>${escapeHtml(point.juniorHighName)}</h3>
      <p>${escapeHtml(point.address || point.districtName || '')}</p>
      <p>分数线：<strong>${escapeHtml(point.scoreSummary)}</strong></p>
      <ul>${admissions}</ul>
      ${moreCount ? `<p>还有 ${moreCount} 条记录未展开。</p>` : ''}
    </div>
  `;
}

function fitMapToPoints(points) {
  if (!state.map) return;
  const bounds = points.map((point) => new window.BMap.Point(point.longitude, point.latitude));

  if (bounds.length === 1) {
    state.map.centerAndZoom(bounds[0], 15);
  } else if (bounds.length > 1) {
    state.map.setViewport(bounds, { margins: [48, 48, 48, 48] });
  } else {
    state.map.centerAndZoom('上海市', 11);
  }
}

function renderMap(points, unresolved) {
  elements.map.innerHTML = '';

  const map = state.map || new window.BMap.Map(elements.map);
  state.map = map;
  state.points = points;
  map.clearOverlays();
  map.enableScrollWheelZoom(true);
  map.addControl(new window.BMap.NavigationControl());
  map.addControl(new window.BMap.ScaleControl());

  points.forEach((point) => {
    const baiduPoint = new window.BMap.Point(point.longitude, point.latitude);
    const marker = new window.BMap.Marker(baiduPoint);
    const label = new window.BMap.Label(`${escapeHtml(point.juniorHighName)} ${escapeHtml(point.scoreSummary)}`, {
      offset: new window.BMap.Size(18, -10)
    });
    const infoWindow = new window.BMap.InfoWindow(buildMapInfoHtml(point), {
      width: 340,
      title: escapeHtml(point.juniorHighName)
    });

    label.setStyle({
      border: '1px solid #dde3dc',
      borderRadius: '6px',
      padding: '4px 8px',
      color: '#155443',
      backgroundColor: '#ffffff',
      fontWeight: '700',
      boxShadow: '0 8px 20px rgba(30, 45, 38, 0.16)',
      whiteSpace: 'nowrap'
    });

    marker.setLabel(label);
    marker.addEventListener('click', () => {
      map.openInfoWindow(infoWindow, baiduPoint);
    });
    map.addOverlay(marker);
  });

  fitMapToPoints(points);

  const unresolvedText = unresolved.length ? `，${unresolved.length} 所暂未定位` : '';
  elements.hint.textContent = `已标注 ${points.length} 所初中学校${unresolvedText}。`;
}

async function init() {
  const params = getQueryParams();

  if (!hasRequiredCriteria(params)) {
    renderEmpty('请选择“名额分配到校”、具体年份和具体录取区后打开地图。');
    return;
  }

  try {
    const config = await loadMapConfig();
    if (!config.enabled || !config.baiduMapAk) {
      renderEmpty('未配置百度地图 AK，暂不能展示地图。');
      return;
    }

    await loadBaiduMapScript(config.baiduMapAk);

    const response = await fetch(`/api/junior-high-map-points?${params.toString()}`);
    if (!response.ok) throw new Error('初中学校地图数据加载失败');
    const result = await response.json();

    if (!result.available) {
      renderEmpty(result.message);
      return;
    }

    renderMap(result.points, result.unresolved || []);
  } catch (error) {
    renderEmpty(error.message);
  }
}

window.addEventListener('resize', () => {
  if (!state.map) return;
  window.setTimeout(() => fitMapToPoints(state.points), 80);
});

init();
