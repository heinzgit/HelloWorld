import { attachJuniorHighSuggest, attachSchoolSuggest } from './school-suggest.js';

const state = {
  page: 1,
  pageSize: 20,
  total: 0,
  loading: false,
  filtersLoaded: false,
  filtersLoading: false,
  hasSearched: false
};

const fields = [
  'year',
  'districtName',
  'batchType',
  'schoolName',
  'juniorHighName',
  'minScore',
  'maxScore'
];
const juniorHighIgnoredBatchTypes = new Set(['平行志愿', '名额分配到区']);

const elements = {
  rows: document.querySelector('#scoreRows'),
  resultHint: document.querySelector('#resultHint'),
  pageText: document.querySelector('#pageText'),
  pageSize: document.querySelector('#pageSize'),
  trendPanel: document.querySelector('.trend-panel'),
  trendChart: document.querySelector('#trendChart'),
  trendHint: document.querySelector('#trendHint'),
  searchBtn: document.querySelector('#searchBtn'),
  openMapBtn: document.querySelector('#openMapBtn'),
  resetBtn: document.querySelector('#resetBtn'),
  prevPage: document.querySelector('#prevPage'),
  nextPage: document.querySelector('#nextPage')
};

function field(id) {
  return document.querySelector(`#${id}`);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function buildParams() {
  const params = new URLSearchParams({
    page: String(state.page),
    pageSize: String(state.pageSize)
  });

  fields.forEach((id) => {
    const value = field(id).value.trim();
    if (value) params.set(id, value);
  });

  return params;
}

function buildTrendParams() {
  const params = new URLSearchParams();

  fields.forEach((id) => {
    const value = field(id).value.trim();
    if (value) params.set(id, value);
  });

  return params;
}

function hasJuniorHighMapCriteria() {
  return (
    field('batchType').value.trim() === '名额分配到校' &&
    field('year').value.trim() !== '' &&
    field('districtName').value.trim() !== ''
  );
}

function setLoading(isLoading) {
  state.loading = isLoading;
  elements.searchBtn.disabled = isLoading;
  updateOpenMapButton();
  elements.prevPage.disabled = !state.hasSearched || isLoading || state.page <= 1;
  elements.nextPage.disabled = !state.hasSearched || isLoading || state.page * state.pageSize >= state.total;
}

function renderTrendEmpty(message) {
  elements.trendPanel.hidden = true;
  elements.trendHint.textContent = message;
  elements.trendChart.innerHTML = `<div class="trend-empty">${escapeHtml(message)}</div>`;
}

function renderTrendChart(series) {
  const points = series.points
    .map((point) => ({
      year: Number(point.year),
      score: Number(point.score)
    }))
    .filter((point) => Number.isFinite(point.year) && Number.isFinite(point.score))
    .sort((a, b) => a.year - b.year);

  if (points.length < 2) {
    renderTrendEmpty('至少需要两个年份的数据才能绘制趋势图。');
    return;
  }

  const width = 900;
  const height = 300;
  const padding = { top: 26, right: 34, bottom: 46, left: 56 };
  const xEdgeInset = 24;
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const minYear = Math.min(...points.map((point) => point.year));
  const maxYear = Math.max(...points.map((point) => point.year));
  const minScore = Math.min(...points.map((point) => point.score));
  const maxScore = Math.max(...points.map((point) => point.score));
  const scorePadding = Math.max((maxScore - minScore) * 0.18, 5);
  const yMin = Math.floor((minScore - scorePadding) * 2) / 2;
  const yMax = Math.ceil((maxScore + scorePadding) * 2) / 2;

  const xFor = (year) => {
    const minX = padding.left + xEdgeInset;
    const maxX = padding.left + plotWidth - xEdgeInset;
    if (minYear === maxYear) return padding.left + plotWidth / 2;
    return minX + ((year - minYear) / (maxYear - minYear)) * (maxX - minX);
  };

  const yFor = (score) => {
    if (yMin === yMax) return padding.top + plotHeight / 2;
    return padding.top + ((yMax - score) / (yMax - yMin)) * plotHeight;
  };

  const path = points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${xFor(point.year)} ${yFor(point.score)}`).join(' ');
  const yTicks = Array.from({ length: 5 }, (_item, index) => yMin + ((yMax - yMin) / 4) * index);
  const title = [series.schoolName, series.districtName, series.batchType, series.juniorHighName]
    .filter(Boolean)
    .join(' / ');

  elements.trendPanel.hidden = false;
  elements.trendHint.textContent = title ? `${title} 的历年分数线变化` : '历年分数线变化';
  elements.trendChart.innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" class="trend-svg" aria-hidden="true">
      <line class="axis" x1="${padding.left}" y1="${padding.top}" x2="${padding.left}" y2="${padding.top + plotHeight}" />
      <line class="axis" x1="${padding.left}" y1="${padding.top + plotHeight}" x2="${padding.left + plotWidth}" y2="${padding.top + plotHeight}" />
      ${yTicks
        .map((tick) => {
          const y = yFor(tick);
          return `
            <line class="grid-line" x1="${padding.left}" y1="${y}" x2="${padding.left + plotWidth}" y2="${y}" />
            <text class="axis-label" x="${padding.left - 10}" y="${y + 4}" text-anchor="end">${tick.toFixed(1)}</text>
          `;
        })
        .join('')}
      <path class="trend-line" d="${path}" />
      ${points
        .map((point) => {
          const x = xFor(point.year);
          const y = yFor(point.score);
          return `
            <g>
              <circle class="trend-dot" cx="${x}" cy="${y}" r="5" />
              <text class="point-label" x="${x}" y="${y - 12}" text-anchor="middle">${point.score.toFixed(1)}</text>
              <text class="axis-label" x="${x}" y="${padding.top + plotHeight + 28}" text-anchor="middle">${point.year}</text>
            </g>
          `;
        })
        .join('')}
    </svg>
  `;
}

async function loadTrend() {
  elements.trendPanel.hidden = true;
  elements.trendChart.innerHTML = '';

  try {
    const response = await fetch(`/api/trend?${buildTrendParams().toString()}`);
    if (!response.ok) throw new Error('趋势数据加载失败');
    const result = await response.json();

    if (!result.available) {
      renderTrendEmpty(result.message);
      return;
    }

    renderTrendChart(result.series);
  } catch (error) {
    renderTrendEmpty(error.message);
  }
}

function renderRows(rows) {
  if (!rows.length) {
    elements.rows.innerHTML = '<tr><td colspan="6" class="empty-cell">没有找到匹配的分数线记录</td></tr>';
    return;
  }

  elements.rows.innerHTML = rows
    .map(
      (row) => `
        <tr>
          <td>${escapeHtml(row.year)}</td>
          <td>${escapeHtml(row.districtName)}</td>
          <td>${escapeHtml(row.batchType || '-')}</td>
          <td>${escapeHtml(row.schoolName)}</td>
          <td>${escapeHtml(row.juniorHighName || '-')}</td>
          <td class="score-col">${escapeHtml(row.score || '-')}</td>
        </tr>
      `
    )
    .join('');
}

function updatePagination() {
  const totalPages = Math.max(Math.ceil(state.total / state.pageSize), 1);
  elements.pageText.textContent = `第 ${state.page} / ${totalPages} 页`;
  elements.prevPage.disabled = !state.hasSearched || state.loading || state.page <= 1;
  elements.nextPage.disabled = !state.hasSearched || state.loading || state.page >= totalPages;
  updateOpenMapButton();
}

function updateOpenMapButton() {
  elements.openMapBtn.disabled = state.loading || !hasJuniorHighMapCriteria();
}

function openJuniorHighMapWindow() {
  if (!hasJuniorHighMapCriteria()) {
    elements.resultHint.textContent = '请选择“名额分配到校”、具体年份和具体录取区后打开地图。';
    return;
  }

  const params = buildTrendParams();
  const features = [
    'popup=yes',
    'resizable=yes',
    'scrollbars=yes',
    'width=1280',
    'height=860'
  ].join(',');

  window.open(`/junior-high-map.html?${params.toString()}`, 'juniorHighMap', features);
}

async function loadFilters() {
  if (state.filtersLoaded || state.filtersLoading) return;
  state.filtersLoading = true;

  const response = await fetch('/api/filters');
  if (!response.ok) throw new Error('筛选项加载失败');
  const filters = await response.json();

  fillSelect('year', filters.years, '全部年份');
  fillSelect('districtName', filters.districts, '全部区');
  fillSelect('batchType', filters.batches, '全部批次');
  state.filtersLoaded = true;
  state.filtersLoading = false;
}

function fillSelect(id, values, label) {
  const select = field(id);
  select.innerHTML = `<option value="">${label}</option>`;

  values.forEach((value) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = value;
    select.appendChild(option);
  });
}

function syncJuniorHighAvailability() {
  const juniorHighInput = field('juniorHighName');
  const shouldIgnore = juniorHighIgnoredBatchTypes.has(field('batchType').value);
  if (shouldIgnore) juniorHighInput.value = '';
  juniorHighInput.disabled = shouldIgnore;
  juniorHighInput.placeholder = shouldIgnore ? '该批次不按初中学校筛选' : '输入初中名称';
}

async function checkHealth() {
  try {
    const response = await fetch('/api/health');
    await response.json();
  } catch {
    // Health is checked before querying so connection errors surface through the query result.
  }
}

async function ensureFilters() {
  if (state.filtersLoaded || state.filtersLoading) return;

  try {
    await loadFilters();
  } catch (error) {
    state.filtersLoading = false;
    elements.resultHint.textContent = error.message;
  }
}

function renderInitialState() {
  state.total = 0;
  state.page = 1;
  state.hasSearched = false;
  elements.resultHint.textContent = '输入条件后点击查询，或直接查询全部记录。';
  elements.rows.innerHTML = '<tr><td colspan="6" class="empty-cell">输入条件后点击查询</td></tr>';
  renderTrendEmpty('查询后会根据结果自动绘制趋势图。');
  updatePagination();
}

async function search() {
  setLoading(true);
  elements.rows.innerHTML = '<tr><td colspan="6" class="empty-cell">正在查询...</td></tr>';

  try {
    await checkHealth();
    const response = await fetch(`/api/scores?${buildParams().toString()}`);
    if (!response.ok) throw new Error('查询失败');
    const result = await response.json();

    state.hasSearched = true;
    state.total = result.total;
    elements.resultHint.textContent = `共找到 ${result.total} 条记录，当前显示第 ${result.page} 页。`;
    renderRows(result.data);
    await loadTrend();
  } catch (error) {
    elements.rows.innerHTML = `<tr><td colspan="6" class="empty-cell error">${escapeHtml(error.message)}</td></tr>`;
    elements.resultHint.textContent = '查询失败，请检查服务端和数据库配置。';
  } finally {
    setLoading(false);
    updatePagination();
  }
}

function resetSearch() {
  fields.forEach((id) => {
    field(id).value = '';
  });
  state.page = 1;
  renderInitialState();
}

elements.searchBtn.addEventListener('click', () => {
  state.page = 1;
  search();
});

elements.resetBtn.addEventListener('click', resetSearch);
elements.openMapBtn.addEventListener('click', openJuniorHighMapWindow);

elements.pageSize.addEventListener('change', () => {
  state.pageSize = Number(elements.pageSize.value);
  state.page = 1;
  if (state.hasSearched) search();
  else updatePagination();
});

elements.prevPage.addEventListener('click', () => {
  if (state.page > 1) {
    state.page -= 1;
    search();
  }
});

elements.nextPage.addEventListener('click', () => {
  if (state.page * state.pageSize < state.total) {
    state.page += 1;
    search();
  }
});

fields.forEach((id) => {
  field(id).addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      state.page = 1;
      search();
    }
  });
});

['year', 'districtName', 'batchType'].forEach((id) => {
  const select = field(id);
  select.addEventListener('focus', ensureFilters);
  select.addEventListener('pointerdown', ensureFilters);
});

field('batchType').addEventListener('change', syncJuniorHighAvailability);
['year', 'districtName', 'batchType'].forEach((id) => {
  field(id).addEventListener('change', updateOpenMapButton);
});

attachSchoolSuggest(field('schoolName'));
attachJuniorHighSuggest(field('juniorHighName'));

syncJuniorHighAvailability();
renderInitialState();
updateOpenMapButton();
