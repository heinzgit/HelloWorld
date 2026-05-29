import { attachJuniorHighSuggest, attachSchoolSuggest } from './school-suggest.js';

const suffixes = ['A', 'B'];
const fields = ['school', 'year', 'districtName', 'batchType', 'juniorHighName'];
const filterFields = ['year', 'districtName', 'batchType'];

const state = {
  filtersLoaded: false,
  filtersLoading: false
};

const elements = {
  form: document.querySelector('#compareForm'),
  compareBtn: document.querySelector('#compareBtn'),
  resetBtn: document.querySelector('#compareResetBtn'),
  chartPanel: document.querySelector('#compareChartPanel'),
  chart: document.querySelector('#compareChart'),
  chartHint: document.querySelector('#compareChartHint'),
  hint: document.querySelector('#compareHint'),
  rows: document.querySelector('#compareRows'),
  scoreAHead: document.querySelector('#scoreAHead'),
  scoreBHead: document.querySelector('#scoreBHead')
};

function field(name, suffix) {
  return document.querySelector(`#${name}${suffix}`);
}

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

function buildSeriesLabel(series) {
  const firstPoint = series.points[0] || {};
  return [
    series.displaySchoolName,
    firstPoint.batchType,
    firstPoint.juniorHighName
  ]
    .filter(Boolean)
    .join(' - ');
}

function buildParams() {
  const params = new URLSearchParams();

  suffixes.forEach((suffix) => {
    fields.forEach((name) => {
      const value = field(name, suffix).value.trim();
      if (value) params.set(`${name}${suffix}`, value);
    });
  });

  return params;
}

function setLoading(isLoading) {
  elements.compareBtn.disabled = isLoading;
  elements.resetBtn.disabled = isLoading;
}

function fillSelect(id, values, label) {
  suffixes.forEach((suffix) => {
    const select = field(id, suffix);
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
  });
}

async function loadFilters() {
  if (state.filtersLoaded || state.filtersLoading) return;
  state.filtersLoading = true;

  try {
    const response = await fetch('/api/filters');
    if (!response.ok) throw new Error('筛选项加载失败');
    const filters = await response.json();

    fillSelect('year', filters.years, '全部年份');
    fillSelect('districtName', filters.districts, '全部区');
    fillSelect('batchType', filters.batches, '全部批次');
    state.filtersLoaded = true;
  } catch (error) {
    elements.hint.textContent = error.message;
  } finally {
    state.filtersLoading = false;
  }
}

function renderInitialState() {
  elements.chartPanel.hidden = true;
  elements.chart.innerHTML = '';
  elements.chartHint.textContent = '对比结果会展示两所学校的分数线变化。';
  elements.hint.textContent = '填写两侧条件后点击开始对比。';
  elements.scoreAHead.textContent = '学校 A 分数线';
  elements.scoreBHead.textContent = '学校 B 分数线';
  elements.rows.innerHTML = '<tr><td colspan="4" class="empty-cell">填写条件后点击开始对比</td></tr>';
}

function renderError(messages) {
  elements.chartPanel.hidden = true;
  elements.chart.innerHTML = '';
  elements.hint.textContent = Array.isArray(messages) ? messages.join(' ') : messages;
  elements.rows.innerHTML = `<tr><td colspan="4" class="empty-cell error">${escapeHtml(elements.hint.textContent)}</td></tr>`;
}

function renderRows(result) {
  const nameA = buildSeriesLabel(result.seriesA);
  const nameB = buildSeriesLabel(result.seriesB);
  elements.scoreAHead.textContent = `${nameA} 分数线`;
  elements.scoreBHead.textContent = `${nameB} 分数线`;

  if (!result.rows.length) {
    elements.rows.innerHTML = '<tr><td colspan="4" class="empty-cell">没有找到可比较的分数线记录</td></tr>';
    return;
  }

  elements.rows.innerHTML = result.rows
    .map(
      (row) => `
        <tr>
          <td>${escapeHtml(row.year)}</td>
          <td class="score-col">${formatScore(row.scoreA)}</td>
          <td class="score-col">${formatScore(row.scoreB)}</td>
          <td class="score-col">${row.diff === null ? '-' : formatScore(row.diff)}</td>
        </tr>
      `
    )
    .join('');
}

function renderChart(result) {
  const pointsA = result.seriesA.points
    .map((point) => ({ year: Number(point.year), score: Number(point.score) }))
    .filter((point) => Number.isFinite(point.year) && Number.isFinite(point.score));
  const pointsB = result.seriesB.points
    .map((point) => ({ year: Number(point.year), score: Number(point.score) }))
    .filter((point) => Number.isFinite(point.year) && Number.isFinite(point.score));
  const points = [...pointsA, ...pointsB];

  if (points.length < 2) {
    elements.chartPanel.hidden = true;
    elements.chart.innerHTML = '';
    return;
  }

  const width = 900;
  const height = 320;
  const padding = { top: 30, right: 40, bottom: 58, left: 58 };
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
    seriesPoints
      .sort((a, b) => a.year - b.year)
      .map((point, index) => `${index === 0 ? 'M' : 'L'} ${xFor(point.year)} ${yFor(point.score)}`)
      .join(' ');
  const yTicks = Array.from({ length: 5 }, (_item, index) => yMin + ((yMax - yMin) / 4) * index);
  const labelA = buildSeriesLabel(result.seriesA);
  const labelB = buildSeriesLabel(result.seriesB);

  elements.chartPanel.hidden = false;
  elements.chartHint.textContent = `${labelA} 与 ${labelB} 的分数线趋势`;
  elements.chart.innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" class="trend-svg compare-svg" aria-hidden="true">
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
      <path class="trend-line compare-line-a" d="${pathFor(pointsA)}" />
      <path class="trend-line compare-line-b" d="${pathFor(pointsB)}" />
      ${[
        { points: pointsA, className: 'compare-dot-a' },
        { points: pointsB, className: 'compare-dot-b' }
      ]
        .map(({ points: seriesPoints, className }) =>
          seriesPoints
            .map((point) => {
              const x = xFor(point.year);
              const y = yFor(point.score);
              return `
                <g>
                  <circle class="trend-dot ${className}" cx="${x}" cy="${y}" r="5" />
                  <text class="point-label" x="${x}" y="${y - 12}" text-anchor="middle">${point.score.toFixed(1)}</text>
                </g>
              `;
            })
            .join('')
        )
        .join('')}
      ${years
        .map((year) => `<text class="axis-label" x="${xFor(year)}" y="${padding.top + plotHeight + 30}" text-anchor="middle">${year}</text>`)
        .join('')}
      <g class="chart-legend">
        <line class="trend-line compare-line-a" x1="${padding.left}" y1="${height - 18}" x2="${padding.left + 34}" y2="${height - 18}" />
        <text class="axis-label" x="${padding.left + 44}" y="${height - 14}">${escapeHtml(labelA)}</text>
        <line class="trend-line compare-line-b" x1="${padding.left + 220}" y1="${height - 18}" x2="${padding.left + 254}" y2="${height - 18}" />
        <text class="axis-label" x="${padding.left + 264}" y="${height - 14}">${escapeHtml(labelB)}</text>
      </g>
    </svg>
  `;
}

async function compareSchools() {
  const schoolA = field('school', 'A').value.trim();
  const schoolB = field('school', 'B').value.trim();

  if (!schoolA || !schoolB) {
    renderError('请填写学校 A 和学校 B 的高中学校名。');
    return;
  }

  setLoading(true);
  elements.hint.textContent = '正在对比...';
  elements.rows.innerHTML = '<tr><td colspan="4" class="empty-cell">正在对比...</td></tr>';
  elements.chartPanel.hidden = true;

  try {
    const response = await fetch(`/api/compare?${buildParams().toString()}`);
    const result = await response.json();

    if (!response.ok || !result.available) {
      renderError(result.messages || '对比失败，请继续缩小条件后重试。');
      return;
    }

    elements.hint.textContent = `已生成 ${buildSeriesLabel(result.seriesA)} 与 ${buildSeriesLabel(result.seriesB)} 的对比结果。`;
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

elements.resetBtn.addEventListener('click', () => {
  elements.form.reset();
  renderInitialState();
});

filterFields.forEach((name) => {
  suffixes.forEach((suffix) => {
    const select = field(name, suffix);
    select.addEventListener('focus', loadFilters);
    select.addEventListener('pointerdown', loadFilters);
  });
});

attachSchoolSuggest(field('school', 'A'));
attachSchoolSuggest(field('school', 'B'));
attachJuniorHighSuggest(field('juniorHighName', 'A'));
attachJuniorHighSuggest(field('juniorHighName', 'B'));

renderInitialState();
