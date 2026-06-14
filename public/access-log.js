const state = {
  page: 1,
  pageSize: 20,
  total: 0,
  loading: false
};

const fields = ['startDate', 'endDate', 'timeFrom', 'timeTo', 'apiName'];

const elements = {
  rows: document.querySelector('#logRows'),
  dashboardRows: document.querySelector('#dashboardRows'),
  dashboardHint: document.querySelector('#dashboardHint'),
  hint: document.querySelector('#logHint'),
  pageText: document.querySelector('#logPageText'),
  pageSize: document.querySelector('#logPageSize'),
  uniqueIpCount: document.querySelector('#uniqueIpCount'),
  searchBtn: document.querySelector('#searchLogBtn'),
  resetBtn: document.querySelector('#resetLogBtn'),
  prevPage: document.querySelector('#prevLogPage'),
  nextPage: document.querySelector('#nextLogPage')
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

  const startDate = field('startDate').value.trim();
  const endDate = field('endDate').value.trim();
  const timeFrom = field('timeFrom').value.trim();
  const timeTo = field('timeTo').value.trim();
  const apiName = field('apiName').value.trim();

  if (startDate) params.set('startDate', startDate);
  if (endDate) params.set('endDate', endDate);
  if (timeFrom) params.set('timeFrom', timeFrom);
  if (timeTo) params.set('timeTo', timeTo);
  if (apiName) params.set('apiName', apiName);

  return params;
}

function setLoading(isLoading) {
  state.loading = isLoading;
  elements.searchBtn.disabled = isLoading;
  elements.prevPage.disabled = isLoading || state.page <= 1;
  elements.nextPage.disabled = isLoading || state.page * state.pageSize >= state.total;
}

function formatQueryParams(value) {
  if (!value || (typeof value === 'object' && Object.keys(value).length === 0)) return '-';
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

function renderStatusPills(statuses) {
  if (!statuses.length) return '-';

  return statuses
    .map((status) => {
      const statusClass = Number(status.statusCode) >= 400 ? 'status-bad' : 'status-good';
      return `<span class="status-pill ${statusClass}">${escapeHtml(status.statusCode)}: ${escapeHtml(status.count)}</span>`;
    })
    .join('');
}

function renderDashboard(rows) {
  if (!rows.length) {
    elements.dashboardRows.innerHTML = '<tr><td colspan="4" class="empty-cell">没有可统计的访问记录</td></tr>';
    return;
  }

  elements.dashboardRows.innerHTML = rows
    .map(
      (row) => `
        <tr>
          <td>
            <strong>${escapeHtml(row.feature)}</strong>
            <span class="muted-line">${escapeHtml(row.path)}</span>
          </td>
          <td class="metric-cell">${escapeHtml(row.total)}</td>
          <td class="metric-cell">${escapeHtml(row.uniqueIpCount)}</td>
          <td><div class="status-list">${renderStatusPills(row.statuses || [])}</div></td>
        </tr>
      `
    )
    .join('');
}

function renderRows(rows) {
  if (!rows.length) {
    elements.rows.innerHTML = '<tr><td colspan="8" class="empty-cell">没有找到匹配的访问记录</td></tr>';
    return;
  }

  elements.rows.innerHTML = rows
    .map((row) => {
      const statusClass = Number(row.statusCode) >= 400 ? 'status-bad' : 'status-good';

      return `
        <tr>
          <td class="nowrap">${escapeHtml(row.accessedAt)}</td>
          <td>
            <strong>${escapeHtml(row.feature)}</strong>
            <span class="muted-line">${escapeHtml(row.path)}</span>
          </td>
          <td>${escapeHtml(row.method)}</td>
          <td><span class="status-pill ${statusClass}">${escapeHtml(row.statusCode)}</span></td>
          <td class="nowrap">${escapeHtml(row.durationMs)} ms</td>
          <td>
            ${escapeHtml(row.ipAddress)}
            ${row.ipChain ? `<span class="muted-line">${escapeHtml(row.ipChain)}</span>` : ''}
          </td>
          <td><code class="log-code">${escapeHtml(formatQueryParams(row.queryParams))}</code></td>
          <td class="log-user-agent">${escapeHtml(row.userAgent || '-')}</td>
        </tr>
      `;
    })
    .join('');
}

function updatePagination() {
  const totalPages = Math.max(Math.ceil(state.total / state.pageSize), 1);
  elements.pageText.textContent = `第 ${state.page} / ${totalPages} 页`;
  elements.prevPage.disabled = state.loading || state.page <= 1;
  elements.nextPage.disabled = state.loading || state.page >= totalPages;
}

async function loadLogs() {
  setLoading(true);
  elements.rows.innerHTML = '<tr><td colspan="8" class="empty-cell">正在加载...</td></tr>';
  elements.dashboardRows.innerHTML = '<tr><td colspan="4" class="empty-cell">正在加载...</td></tr>';

  try {
    const response = await fetch(`/api/access-logs?${buildParams().toString()}`);
    if (!response.ok) throw new Error('Access Log 加载失败');

    const result = await response.json();
    state.total = result.total;
    state.page = result.page;
    elements.uniqueIpCount.textContent = result.uniqueIpCount ?? 0;
    elements.hint.textContent = `共找到 ${result.total} 条访问记录，当前显示第 ${result.page} 页。`;
    elements.dashboardHint.textContent = `按当前筛选条件统计 ${result.total} 次调用。`;
    renderDashboard(result.dashboard || []);
    renderRows(result.data);
  } catch (error) {
    elements.uniqueIpCount.textContent = '0';
    elements.dashboardRows.innerHTML = `<tr><td colspan="4" class="empty-cell error">${escapeHtml(error.message)}</td></tr>`;
    elements.dashboardHint.textContent = 'Dashboard 加载失败。';
    elements.rows.innerHTML = `<tr><td colspan="8" class="empty-cell error">${escapeHtml(error.message)}</td></tr>`;
    elements.hint.textContent = '加载失败，请检查服务端、数据库配置和 access log 表。';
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
  loadLogs();
}

elements.searchBtn.addEventListener('click', () => {
  state.page = 1;
  loadLogs();
});

elements.resetBtn.addEventListener('click', resetSearch);

elements.pageSize.addEventListener('change', () => {
  state.pageSize = Number(elements.pageSize.value);
  state.page = 1;
  loadLogs();
});

elements.prevPage.addEventListener('click', () => {
  if (state.page > 1) {
    state.page -= 1;
    loadLogs();
  }
});

elements.nextPage.addEventListener('click', () => {
  if (state.page * state.pageSize < state.total) {
    state.page += 1;
    loadLogs();
  }
});

fields.forEach((id) => {
  field(id).addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      state.page = 1;
      loadLogs();
    }
  });
});

loadLogs();
