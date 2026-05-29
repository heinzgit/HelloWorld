const MIN_QUERY_LENGTH = 1;
const SUGGESTION_LIMIT = 10;

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function createSuggestionBox(input) {
  const wrapper = document.createElement('div');
  wrapper.className = 'suggest-field';
  input.parentNode.insertBefore(wrapper, input);
  wrapper.appendChild(input);

  const list = document.createElement('div');
  list.className = 'suggest-list';
  list.hidden = true;
  list.setAttribute('role', 'listbox');
  wrapper.appendChild(list);

  return list;
}

export function attachSuggest(input, endpoint = '/api/school-suggestions') {
  if (!input) return;

  const list = createSuggestionBox(input);
  let suggestions = [];
  let activeIndex = -1;
  let requestId = 0;

  const close = () => {
    list.hidden = true;
    list.innerHTML = '';
    suggestions = [];
    activeIndex = -1;
  };

  const selectSuggestion = (name) => {
    requestId += 1;
    input.value = name;
    close();
  };

  const render = () => {
    if (!suggestions.length) {
      close();
      return;
    }

    list.hidden = false;
    list.innerHTML = suggestions
      .map(
        (name, index) => `
          <button
            class="suggest-item${index === activeIndex ? ' active' : ''}"
            type="button"
            role="option"
            aria-selected="${index === activeIndex ? 'true' : 'false'}"
            data-index="${index}"
          >${escapeHtml(name)}</button>
        `
      )
      .join('');
  };

  const loadSuggestions = async () => {
    const query = input.value.trim();
    const currentRequestId = ++requestId;

    if (query.length < MIN_QUERY_LENGTH) {
      suggestions = [];
      close();
      return;
    }

    try {
      const response = await fetch(`${endpoint}?q=${encodeURIComponent(query)}`);
      if (!response.ok) throw new Error('suggestion request failed');
      const result = await response.json();
      if (currentRequestId !== requestId) return;

      suggestions = (result.suggestions || []).slice(0, SUGGESTION_LIMIT);
      activeIndex = suggestions.length ? 0 : -1;
      render();
    } catch {
      suggestions = [];
      close();
    }
  };

  input.setAttribute('autocomplete', 'off');
  input.addEventListener('input', loadSuggestions);
  input.addEventListener('keydown', (event) => {
    if (list.hidden || !suggestions.length) {
      if (event.key === 'Escape') close();
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      activeIndex = (activeIndex + 1) % suggestions.length;
      render();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      activeIndex = (activeIndex - 1 + suggestions.length) % suggestions.length;
      render();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      selectSuggestion(suggestions[Math.max(activeIndex, 0)]);
    } else if (event.key === 'Escape') {
      close();
    }
  });

  list.addEventListener('mousedown', (event) => {
    event.preventDefault();
    const item = event.target.closest('.suggest-item');
    if (!item) return;

    const index = Number(item.dataset.index);
    if (Number.isInteger(index) && suggestions[index]) {
      selectSuggestion(suggestions[index]);
    }
  });

  document.addEventListener('click', (event) => {
    if (!list.parentElement.contains(event.target)) close();
  });
}

export function attachSchoolSuggest(input) {
  attachSuggest(input, '/api/school-suggestions');
}

export function attachJuniorHighSuggest(input) {
  attachSuggest(input, '/api/junior-high-suggestions');
}
