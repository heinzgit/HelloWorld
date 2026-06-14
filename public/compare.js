import { attachJuniorHighSuggest, attachSchoolSuggest } from './school-suggest.js';

const fields = ['school', 'year', 'districtName', 'batchType', 'juniorHighName'];
const filterFields = ['year', 'districtName', 'batchType'];
const defaultCriteriaCount = 2;
const juniorHighIgnoredBatchTypes = new Set(['平行志愿', '名额分配到区']);
const selectLabels = {
  year: '全部年份',
  districtName: '全部区',
  batchType: '全部批次'
};
const seriesColors = ['#1f6f5b', '#b55b2d', '#3867b7', '#8a5a9f', '#c18a1d', '#2f7f86', '#a64242', '#5f6f38'];

const state = {
  filtersLoaded: false,
  filtersLoading: false,
  filters: {
    years: [],
    districts: [],
    batches: []
  },
  nextCriteriaId: 1
};

const elements = {
  form: document.querySelector('#compareForm'),
  list: document.querySelector('#compareCriteriaList'),
  addBtn: document.querySelector('#addCompareBtn'),
  compareBtn: document.querySelector('#compareBtn'),
  resetBtn: document.querySelector('#compareResetBtn'),
  chartPanel: document.querySelector('#compareChartPanel'),
  chart: document.querySelector('#compareChart'),
  chartHint: document.querySelector('#compareChartHint'),
  hint: document.querySelector('#compareHint'),
  headRow: document.querySelector('#compareHeadRow'),
  rows: document.querySelector('#compareRows')
};

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function formatScore(value) {
  return Number.isFinite(Number(value)) ? Number(value).toFixed(1) : '-';
}

function getCriteriaItems() {
  return [...elements.list.querySelectorAll('.compare-side')];
}

function field(item, name) {
  return item.querySelector(`[data-field="${name}"]`);
}

function buildSeriesLabel(series) {
  const firstPoint = series.points[0] || {};
  return [
    series.displaySchoolName,
    firstPoint.districtName,
    firstPoint.batchType,
    firstPoint.juniorHighName
  ]
    .filter(Boolean)
    .join(' - ');
}

function buildChartLegendLabel(series) {
  const firstPoint = series.points[0] || {};
  return [
    series.displaySchoolName || series.querySchoolName,
    firstPoint.districtName || '全部区',
    firstPoint.batchType || '全部批次',
    firstPoint.juniorHighName || '全部初中'
  ].join('-');
}

function truncateLegendLabel(label) {
  return label.length > 30 ? `${label.slice(0, 29)}...` : label;
}

function getSelectValues(name) {
  if (name === 'year') return state.filters.years;
  if (name === 'districtName') return state.filters.districts;
  if (name === 'batchType') return state.filters.batches;
  return [];
}

function fillSelect(select, values, label) {
  const selectedValue = select.value;
  select.innerHTML = `<option value="">${label}</option>`;

  values.forEach((value) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = value;
    select.appendChild(option);
  });

  if ([...select.options].some((option) => option.value === selectedValue)) {
    select.value = selectedValue;
  }
}

function fillAllSelects() {
  getCriteriaItems().forEach((item) => {
    filterFields.forEach((name) => {
      fillSelect(field(item, name), getSelectValues(name), selectLabels[name]);
    });
    syncJuniorHighAvailability(item);
  });
}

async function loadFilters() {
  if (state.filtersLoaded || state.filtersLoading) return;
  state.filtersLoading = true;

  try {
    const response = await fetch('/api/filters');
    if (!response.ok) throw new Error('筛选项加载失败');
    const filters = await response.json();

    state.filters = {
      years: filters.years || [],
      districts: filters.districts || [],
      batches: filters.batches || []
    };
    state.filtersLoaded = true;
    fillAllSelects();
  } catch (error) {
    elements.hint.textContent = error.message;
  } finally {
    state.filtersLoading = false;
  }
}

function updateCriteriaLabels() {
  const items = getCriteriaItems();
  items.forEach((item, index) => {
    item.querySelector('.compare-title').textContent = `条件 ${index + 1}`;
    item.querySelector('.remove-compare-btn').hidden = items.length <= 2;
  });
}

function createCriteriaItem(values = {}) {
  const id = state.nextCriteriaId;
  state.nextCriteriaId += 1;

  const fieldset = document.createElement('fieldset');
  fieldset.className = 'compare-side';
  fieldset.dataset.criteriaId = String(id);
  fieldset.innerHTML = `
    <legend>
      <span class="compare-title">条件 ${id}</span>
      <button class="remove-compare-btn" type="button" aria-label="删除此比较条件">删除</button>
    </legend>
    <label class="field">
      <span>高中学校</span>
      <input id="school${id}" data-field="school" name="school${id}" type="search" placeholder="输入高中名称" autocomplete="off" />
    </label>
    <label class="field">
      <span>年份</span>
      <select id="year${id}" data-field="year" name="year${id}">
        <option value="">全部年份</option>
      </select>
    </label>
    <label class="field">
      <span>录取区</span>
      <select id="districtName${id}" data-field="districtName" name="districtName${id}">
        <option value="">全部区</option>
      </select>
    </label>
    <label class="field">
      <span>录取批次</span>
      <select id="batchType${id}" data-field="batchType" name="batchType${id}">
        <option value="">全部批次</option>
      </select>
    </label>
    <label class="field">
      <span>初中学校</span>
      <input id="juniorHighName${id}" data-field="juniorHighName" name="juniorHighName${id}" type="search" placeholder="输入初中名称" autocomplete="off" />
    </label>
  `;

  elements.list.appendChild(fieldset);

  fields.forEach((name) => {
    const control = field(fieldset, name);
    if (values[name]) control.value = values[name];
  });

  filterFields.forEach((name) => {
    const select = field(fieldset, name);
    fillSelect(select, getSelectValues(name), selectLabels[name]);
    if (values[name]) select.value = String(values[name]);
    select.addEventListener('focus', loadFilters);
    select.addEventListener('pointerdown', loadFilters);
  });

  field(fieldset, 'batchType').addEventListener('change', () => {
    syncJuniorHighAvailability(fieldset);
  });

  fieldset.querySelector('.remove-compare-btn').addEventListener('click', () => {
    fieldset.remove();
    updateCriteriaLabels();
    renderInitialState();
  });

  attachSchoolSuggest(field(fieldset, 'school'));
  attachJuniorHighSuggest(field(fieldset, 'juniorHighName'));
  syncJuniorHighAvailability(fieldset);
  updateCriteriaLabels();

  return fieldset;
}

function syncJuniorHighAvailability(item) {
  const juniorHighInput = field(item, 'juniorHighName');
  const shouldIgnore = juniorHighIgnoredBatchTypes.has(field(item, 'batchType').value);
  if (shouldIgnore) juniorHighInput.value = '';
  juniorHighInput.disabled = shouldIgnore;
  juniorHighInput.placeholder = shouldIgnore ? '该批次不按初中学校筛选' : '输入初中名称';
}

function resetCriteriaItems() {
  elements.list.innerHTML = '';
  state.nextCriteriaId = 1;
  for (let index = 0; index < defaultCriteriaCount; index += 1) {
    createCriteriaItem();
  }
}

function getCriteriaValues() {
  return getCriteriaItems().map((item, index) => {
    const values = { index };
    fields.forEach((name) => {
      values[name] = field(item, name).value.trim();
    });
    return values;
  });
}

function buildParams(criteriaList) {
  const params = new URLSearchParams();

  criteriaList.forEach((criteria, index) => {
    fields.forEach((name) => {
      const value = criteria[name];
      if (value) params.set(`series[${index}][${name}]`, value);
    });
  });

  return params;
}

function setLoading(isLoading) {
  elements.compareBtn.disabled = isLoading;
  elements.resetBtn.disabled = isLoading;
  elements.addBtn.disabled = isLoading;
  elements.list.querySelectorAll('.remove-compare-btn').forEach((button) => {
    button.disabled = isLoading;
  });
}

function renderInitialState() {
  elements.chartPanel.hidden = true;
  elements.chart.innerHTML = '';
  elements.chartHint.textContent = '对比结果会展示多组条件的分数线变化。';
  elements.hint.textContent = '填写至少两组条件后点击开始对比。';
  elements.headRow.innerHTML = '<th>年份</th><th>比较项分数线</th>';
  elements.rows.innerHTML = '<tr><td colspan="2" class="empty-cell">填写条件后点击开始对比</td></tr>';
}

function renderError(messages) {
  elements.chartPanel.hidden = true;
  elements.chart.innerHTML = '';
  elements.hint.textContent = Array.isArray(messages) ? messages.join(' ') : messages;
  elements.headRow.innerHTML = '<th>年份</th><th>比较项分数线</th>';
  elements.rows.innerHTML = `<tr><td colspan="2" class="empty-cell error">${escapeHtml(elements.hint.textContent)}</td></tr>`;
}

function renderRows(result) {
  const labels = result.series.map(buildSeriesLabel);

  elements.headRow.innerHTML = `
    <th>年份</th>
    ${labels.map((label) => `<th>${escapeHtml(label)} 分数线</th>`).join('')}
  `;

  if (!result.rows.length) {
    elements.rows.innerHTML = `<tr><td colspan="${labels.length + 1}" class="empty-cell">没有找到可比较的分数线记录</td></tr>`;
    return;
  }

  elements.rows.innerHTML = result.rows
    .map(
      (row) => `
        <tr>
          <td>${escapeHtml(row.year)}</td>
          ${row.scores.map((score) => `<td class="score-col">${formatScore(score)}</td>`).join('')}
        </tr>
      `
    )
    .join('');
}

function renderChart(result) {
  const chartSeries = result.series
    .map((series, index) => ({
      label: buildChartLegendLabel(series),
      color: seriesColors[index % seriesColors.length],
      points: series.points
        .map((point) => ({ year: Number(point.year), score: Number(point.score) }))
        .filter((point) => Number.isFinite(point.year) && Number.isFinite(point.score))
    }))
    .filter((series) => series.points.length);
  const points = chartSeries.flatMap((series) => series.points);

  if (points.length < 2) {
    elements.chartPanel.hidden = true;
    elements.chart.innerHTML = '';
    return;
  }

  const legendWidth = 360;
  const legendRowHeight = 26;
  const width = 920;
  const height = Math.max(320, 74 + chartSeries.length * legendRowHeight);
  const padding = { top: 30, right: 36, bottom: 54, left: legendWidth + 58 };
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
  const years = [...new Set(points.map((point) => point.year))].sort((a, b) => a - b);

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

  const pathFor = (seriesPoints) =>
    [...seriesPoints]
      .sort((a, b) => a.year - b.year)
      .map((point, index) => `${index === 0 ? 'M' : 'L'} ${xFor(point.year)} ${yFor(point.score)}`)
      .join(' ');
  const yTicks = Array.from({ length: 5 }, (_item, index) => yMin + ((yMax - yMin) / 4) * index);

  elements.chartPanel.hidden = false;
  elements.chartHint.textContent = `已展示 ${chartSeries.length} 组条件的分数线趋势`;
  elements.chart.innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" class="trend-svg compare-svg" aria-hidden="true">
      <g class="chart-legend">
        ${chartSeries
          .map((series, index) => {
            const y = padding.top + 18 + index * legendRowHeight;
            const label = truncateLegendLabel(series.label);
            return `
              <line class="trend-line" style="stroke: ${series.color}" x1="22" y1="${y - 4}" x2="48" y2="${y - 4}" />
              <text class="axis-label chart-legend-label" x="58" y="${y}" text-anchor="start">
                <title>${escapeHtml(series.label)}</title>
                ${escapeHtml(label)}
              </text>
            `;
          })
          .join('')}
      </g>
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
      ${chartSeries
        .map(
          (series) => `
            <path class="trend-line" style="stroke: ${series.color}" d="${pathFor(series.points)}" />
            ${series.points
              .map((point) => {
                const x = xFor(point.year);
                const y = yFor(point.score);
                return `
                  <g>
                    <circle class="trend-dot" style="stroke: ${series.color}" cx="${x}" cy="${y}" r="5" />
                    <text class="point-label" x="${x}" y="${y - 12}" text-anchor="middle">${point.score.toFixed(1)}</text>
                  </g>
                `;
              })
              .join('')}
          `
        )
        .join('')}
      ${years
        .map((year) => `<text class="axis-label" x="${xFor(year)}" y="${padding.top + plotHeight + 30}" text-anchor="middle">${year}</text>`)
        .join('')}
    </svg>
  `;
}

async function compareSchools() {
  const criteriaList = getCriteriaValues();
  const filledCriteria = criteriaList.filter((criteria) => criteria.school);

  if (filledCriteria.length < 2) {
    renderError('请至少填写两组高中学校名。');
    return;
  }

  setLoading(true);
  elements.hint.textContent = '正在对比...';
  elements.headRow.innerHTML = '<th>年份</th><th>比较项分数线</th>';
  elements.rows.innerHTML = '<tr><td colspan="2" class="empty-cell">正在对比...</td></tr>';
  elements.chartPanel.hidden = true;

  try {
    const response = await fetch(`/api/compare?${buildParams(filledCriteria).toString()}`);
    const result = await response.json();

    if (!response.ok || !result.available) {
      renderError(result.messages || '对比失败，请继续缩小条件后重试。');
      return;
    }

    const labels = result.series.map(buildSeriesLabel);
    elements.hint.textContent = `已生成 ${labels.length} 组条件的对比结果。`;
    renderRows(result);
    renderChart(result);
  } catch {
    renderError('对比失败，请检查服务端和数据库配置。');
  } finally {
    setLoading(false);
  }
}

elements.form.addEventListener('submit', (event) => {
  event.preventDefault();
  compareSchools();
});

elements.addBtn.addEventListener('click', () => {
  createCriteriaItem();
});

elements.resetBtn.addEventListener('click', () => {
  resetCriteriaItems();
  renderInitialState();
});

resetCriteriaItems();
renderInitialState();
