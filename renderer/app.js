'use strict'

/* ─── State ──────────────────────────────────────────────────────────────── */

// Expuesto para que viewer3d.js pueda actualizar thumbnail_path en memoria
window._printariState = null

const GRID_PAGE_SIZE = 48

const state = {
  tr: {},
  lang: 'es',
  theme: 'dark',
  config: {},
  models: [],
  selectedModel: null,
  collections: [],
  tags: [],
  filters: { search: '', filetype: '', tag: '', collection_id: null, status: '', sort: 'date_added', rating_min: 0 },
  viewMode: 'grid',
  activeCollectionId: null,
  activeTag: null,
  isScanning: false,
  tagEditing: false,
  currentPage: 'models',
  queueIds: new Set(),
  displayedCount: GRID_PAGE_SIZE,
  // Multi-selección
  selectedIds: new Set(),
  selectionAnchor: null
}

/* ─── i18n ───────────────────────────────────────────────────────────────── */

function t(key, vars = {}) {
  const keys = key.split('.')
  let val = state.tr
  for (const k of keys) {
    if (val && val[k] !== undefined) val = val[k]
    else return key
  }
  if (typeof val !== 'string') return key
  return val.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? '')
}

function applyTranslations() {
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n')
    const text = t(key)
    if (text !== key) {
      if (el.tagName === 'INPUT') el.placeholder = text
      else el.textContent = text
    }
  })
  const si = document.getElementById('search-input')
  if (si) si.placeholder = t('topbar.search')
  document.documentElement.lang = state.lang
}

/* ─── Theme ──────────────────────────────────────────────────────────────── */

function applyTheme(theme) {
  state.theme = theme
  let effective = theme
  if (theme === 'system') effective = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  document.documentElement.setAttribute('data-theme', effective)
  document.querySelectorAll('.theme-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.themeBtn === theme)
  })
  document.querySelectorAll('.theme-sel-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.themeSel === theme)
  })
}

/* ─── Dates ──────────────────────────────────────────────────────────────── */

function relativeDate(ts) {
  if (!ts) return ''
  const now = Date.now() / 1000
  const diff = now - ts
  if (diff < 86400) return t('grid.yesterday')
  const days = Math.floor(diff / 86400)
  if (days === 1) return t('grid.yesterday')
  if (days < 7) return t('grid.daysAgo', { n: days })
  const weeks = Math.floor(days / 7)
  if (weeks < 5) return t('grid.weeksAgo', { n: weeks })
  const months = Math.floor(days / 30)
  return t('grid.monthsAgo', { n: months })
}

function formatDate(ts) {
  if (!ts) return ''
  return new Date(ts * 1000).toLocaleDateString(state.lang === 'es' ? 'es-ES' : 'en-US', {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
  })
}

function formatSize(bytes) {
  if (!bytes) return '0 B'
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB'
  if (bytes < 1073741824) return (bytes / 1048576).toFixed(1) + ' MB'
  return (bytes / 1073741824).toFixed(2) + ' GB'
}

/* ─── Grid rendering ─────────────────────────────────────────────────────── */

function renderStars(rating, { interactive = false, modelId = 0 } = {}) {
  const r = rating || 0
  const stars = [1, 2, 3, 4, 5].map(i =>
    `<span class="star${r >= i ? ' filled' : ''}"${interactive ? ` data-star="${i}"` : ''}>${r >= i ? '★' : '☆'}</span>`
  ).join('')
  const clear = interactive && r > 0
    ? `<button class="rating-clear" id="btn-rating-clear" title="${t('detail.ratingClear')}">✕</button>`
    : ''
  return `<span class="star-rating${interactive ? ' interactive' : ''}"${interactive ? ` data-model-id="${modelId}"` : ''}>${stars}${clear}</span>`
}

function renderStatusBadge(status) {
  if (!status || status === 'new') return ''
  const label = t(`status.${status}`)
  if (!label) return ''
  const validCls = ['pending','printing','printed','failed','new','queued','repeat','discarded','archived']
  const cls = validCls.includes(status) ? status : 'pending'
  return `<span class="card-status ${cls}" data-status-filter="${status}" title="Filtrar por este estado">${escHtml(label)}</span>`
}

function renderGrid() {
  // Solo la vista Modelos usa este grid; evita que un file-added/rebuild lo reactive sobre Inicio u otras vistas
  if (state.currentPage && state.currentPage !== 'models') return
  const grid = document.getElementById('models-grid')
  grid.className = 'models-grid' + (state.viewMode === 'list' ? ' list-view' : '')
  _disconnectGridObserver()

  if (!state.models.length) {
    grid.innerHTML = `
      <div class="empty-state">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg>
        <h3>${t('grid.noModels')}</h3>
        <p>${t('grid.noModelsDesc')}</p>
      </div>`
    document.getElementById('model-count').textContent = t('grid.models', { count: 0 })
    return
  }

  state.displayedCount = GRID_PAGE_SIZE
  const visible = state.models.slice(0, state.displayedCount)
  grid.innerHTML = visible.map(m => renderCard(m)).join('')
  _attachCardListeners(grid.querySelectorAll('.model-card'))
  _updateGridCounter()
  _setupGridSentinel()

  window._printariState = state
  setTimeout(generateMissingThumbnails, 200)
}

// Attach event listeners to a NodeList of .model-card elements
function _attachCardListeners(cards) {
  cards.forEach(card => {
    const id = parseInt(card.dataset.id)
    card.addEventListener('click', (e) => {
      if (e.target.closest('.card-fav-btn') || e.target.closest('.card-menu-btn') || e.target.closest('.card-status') || e.target.closest('.card-queue-btn')) return

      // Checkbox dedicado: toggle siempre, no abre modelo
      if (e.target.closest('.card-check')) {
        e.stopPropagation()
        bulkToggle(id)
        return
      }

      // Cmd/Ctrl+click → toggle individual
      if (e.metaKey || e.ctrlKey) {
        e.preventDefault()
        bulkToggle(id)
        return
      }
      // Shift+click → rango desde anchor
      if (e.shiftKey && state.selectionAnchor != null) {
        e.preventDefault()
        bulkSelectRange(state.selectionAnchor, id)
        return
      }
      // Click normal en modo selección → toggle (sin abrir modelo)
      if (state.selectedIds.size > 0) {
        bulkToggle(id)
        return
      }
      selectModel(id)
    })
    card.addEventListener('dblclick', (e) => {
      if (e.target.closest('.card-fav-btn') || e.target.closest('.card-menu-btn') || e.target.closest('.card-status') || e.target.closest('.card-queue-btn') || e.target.closest('.card-check')) return
      if (state.selectedIds.size > 0) return
      openQuickLook(id)
    })
    const favBtn = card.querySelector('.card-fav-btn')
    if (favBtn) favBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      toggleFavorite(id)
    })
    const queueBtn = card.querySelector('.card-queue-btn')
    if (queueBtn) queueBtn.addEventListener('click', async (e) => {
      e.stopPropagation()
      if (state.queueIds.has(id)) return
      await addModelToQueue(id)
    })
    const menuBtn = card.querySelector('.card-menu-btn')
    if (menuBtn) menuBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      openCardContextMenu(id, menuBtn)
    })
    const badge = card.querySelector('.card-status[data-status-filter]')
    if (badge) badge.addEventListener('click', (e) => {
      e.stopPropagation()
      const status = badge.dataset.statusFilter
      state.filters.status = state.filters.status === status ? '' : status
      loadModels().then(renderGrid)
    })
  })
}

// Update the "N models" counter, showing "X de N" when not all are visible
function _updateGridCounter() {
  const total = state.models.length
  const shown = Math.min(state.displayedCount, total)
  const el = document.getElementById('model-count')
  if (shown < total) {
    el.textContent = `${shown} ${t('grid.of')} ${t('grid.models', { count: total })}`
  } else {
    el.textContent = t('grid.models', { count: total })
  }
}

// Append next batch of cards to the grid
function _appendMoreCards() {
  if (state.displayedCount >= state.models.length) return
  const grid = document.getElementById('models-grid')
  const prevCount = state.displayedCount
  state.displayedCount = Math.min(state.displayedCount + GRID_PAGE_SIZE, state.models.length)

  const newModels = state.models.slice(prevCount, state.displayedCount)
  const tmpl = document.createElement('template')
  tmpl.innerHTML = newModels.map(m => renderCard(m)).join('')
  _attachCardListeners(tmpl.content.querySelectorAll('.model-card'))
  grid.appendChild(tmpl.content)

  _updateGridCounter()
  _setupGridSentinel()
  setTimeout(generateMissingThumbnails, 200)
}

// IntersectionObserver sentinel at bottom of grid
let _gridObserver = null

function _setupGridSentinel() {
  _disconnectGridObserver()
  if (state.displayedCount >= state.models.length) return

  const grid = document.getElementById('models-grid')
  const sentinel = document.createElement('div')
  sentinel.id = 'grid-sentinel'
  sentinel.style.cssText = 'height:1px;grid-column:1/-1;pointer-events:none;'
  grid.appendChild(sentinel)

  _gridObserver = new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting) _appendMoreCards()
  }, { rootMargin: '300px' })
  _gridObserver.observe(sentinel)
}

function _disconnectGridObserver() {
  if (_gridObserver) { _gridObserver.disconnect(); _gridObserver = null }
  document.getElementById('grid-sentinel')?.remove()
}

function renderCard(m) {
  const tags = m.tag_names ? m.tag_names.split(',').filter(Boolean) : []
  const visibleTags = tags.slice(0, 3)
  const overflow = tags.length - visibleTags.length
  const isSelected = state.selectedModel?.id === m.id
  const isFav = m.collection_ids && m.collection_ids.split(',').some(id => {
    const col = state.collections.find(c => c.id === parseInt(id))
    return col && col.name === 'Favoritos'
  })

  let thumbHtml
  if (m.thumbnail_path) {
    thumbHtml = `<div class="card-thumb-wrap"><img class="card-thumb" src="file://${escHtml(m.thumbnail_path)}" alt="" loading="lazy" onerror="this.style.display='none'"></div>`
  } else {
    thumbHtml = `<div class="card-thumb-wrap"><div class="card-thumb-placeholder"><span class="thumb-type-label">${m.filetype.toUpperCase()}</span></div></div>`
  }

  const inQueue = state.queueIds.has(m.id)
  const queueBtn = `<button class="card-queue-btn ${inQueue ? 'in-queue' : ''}" data-id="${m.id}" title="${inQueue ? t('home.queue.inQueue') : t('home.queue.addToQueue')}">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>${inQueue ? '<svg class="queue-check" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg>' : ''}
      </button>`
  const isMultiSel = state.selectedIds.has(m.id)
  return `
    <div class="model-card ${isSelected ? 'selected' : ''} ${isMultiSel ? 'is-multi-selected' : ''}" data-id="${m.id}">
      ${thumbHtml}
      <button class="card-check" title="Seleccionar" aria-label="Seleccionar"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></button>
      <button class="card-fav-btn ${isFav ? 'is-fav' : ''}" title="Favorito">★</button>
      <button class="card-menu-btn" title="Más">⋯</button>
      <div class="card-body">
        <div class="card-title" title="${escHtml(m.filename)}">${escHtml(m.filename.replace(/\.(stl|3mf)$/i, ''))}</div>
        <div class="card-date">${relativeDate(m.date_added)}</div>
        ${m.rating ? `<div class="card-rating">${renderStars(m.rating)}</div>` : ''}
        <div class="card-tags">
          ${visibleTags.map(tag => `<span class="tag-pill">${escHtml(tag)}</span>`).join('')}
          ${overflow > 0 ? `<span class="tag-overflow">+${overflow}</span>` : ''}
        </div>
        <div class="card-list-meta">
          <div class="card-list-row"><span class="card-list-key">Archivo:</span><span class="card-list-val">${formatSize(m.filesize)}</span></div>
          <div class="card-list-row"><span class="card-list-key">Dimensiones:</span><span class="card-list-val">${(() => {
            try {
              const d = JSON.parse(m.metadata || '{}').dimensions
              return d ? `${parseFloat(d.x).toFixed(1)} × ${parseFloat(d.y).toFixed(1)} × ${parseFloat(d.z).toFixed(1)} mm` : '—'
            } catch { return '—' }
          })()}</span></div>
        </div>
        <div class="card-stats">
          ${renderStatusBadge(m.status || m.print_status)}
          ${queueBtn}
        </div>
      </div>
    </div>`
}

function formatNumber(n) {
  if (n >= 1000) return (n / 1000).toFixed(1) + 'k'
  return String(n)
}

/* ─── Model selection & detail panel ────────────────────────────────────── */

async function selectModel(id) {
  const model = state.models.find(m => m.id === id) || await window.printari.getModel(id)
  if (!model) return
  state.selectedModel = model

  // Update selected state in grid
  document.querySelectorAll('.model-card').forEach(el => {
    el.classList.toggle('selected', parseInt(el.dataset.id) === id)
  })

  const pathEl = document.getElementById('statusbar-path')
  if (pathEl) pathEl.textContent = model.filepath || ''

  renderDetailPanel(model)
}

function renderDetailPanel(model) {
  const empty = document.getElementById('detail-empty')
  const content = document.getElementById('detail-content')
  empty.style.display = 'none'
  content.classList.remove('hidden')
  content.classList.add('fade-in')
  setTimeout(() => content.classList.remove('fade-in'), 200)

  const tags = model.tag_names ? model.tag_names.split(',').filter(Boolean) : []
  const meta = (() => { try { return JSON.parse(model.metadata || '{}') } catch { return {} } })()

  const isFav = model.collection_ids && model.collection_ids.split(',').some(id => {
    const col = state.collections.find(c => c.id === parseInt(id))
    return col && col.name === 'Favoritos'
  })

  const folderPath = model.filepath ? model.filepath.replace(/[^/\\]+$/, '').replace(/[/\\]$/, '') : ''
  const shortFolder = folderPath.replace(/^.*[/\\](.*?)[/\\]([^/\\]+)$/, '~/$1/$2') || folderPath

  const dims = meta.dimensions ? `${meta.dimensions.x} × ${meta.dimensions.y} × ${meta.dimensions.z} mm` : '—'
  const vol = meta.volume ? `${meta.volume} cm³` : '—'
  const polys = meta.polygon_count ? meta.polygon_count.toLocaleString() : '—'
  const is3mf = model.filetype === '3mf'

  // Filament color swatches (3MF Bambu only)
  const colorSwatches = (meta.filamentColors && meta.filamentColors.length)
    ? meta.filamentColors.map(c => `<span class="filament-swatch" style="background:${cssColor(c)}" title="${escHtml(c)}"></span>`).join('')
    : ''

  // Helper to render a detail row, optionally hiding empty 3MF display-only rows
  const defRow = (label, value, { editable = false, field = '', hideIfEmpty3mf = false } = {}) => {
    if (hideIfEmpty3mf && is3mf && (value === '—' || !value)) return ''
    if (editable) return `<span class="def-label">${label}</span><span class="def-value editable" contenteditable="true" data-field="${field}">${escHtml(value || '')}</span>`
    return `<span class="def-label">${label}</span><span class="def-value">${value}</span>`
  }

  const statusKey = model.status || model.print_status || 'new'
  const statusDisplay = statusKey === 'new' ? 'pending' : statusKey

  content.innerHTML = `
    <div class="detail-actions">
      <button class="detail-action-btn ${isFav ? 'is-fav' : ''}" id="btn-detail-fav" title="Favorito">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="${isFav ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
      </button>
      <button class="detail-action-btn" id="btn-detail-edit" title="Editar">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
      </button>
      <button class="detail-action-btn" id="btn-detail-more" title="Más acciones">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/></svg>
      </button>
    </div>

    <div class="detail-thumb-wrap">
      ${model.thumbnail_path
        ? `<img class="detail-thumb" src="file://${escHtml(model.thumbnail_path)}" alt="" onerror="this.classList.add('hidden')">`
        : `<div class="detail-thumb-placeholder"><span style="font-size:36px;opacity:0.4">${model.filetype === '3mf' ? '📦' : '🔷'}</span></div>`
      }
    </div>

    <div class="detail-title-wrap">
      <div class="detail-title">${escHtml(model.filename.replace(/\.(stl|3mf)$/i, ''))}</div>
      <div class="detail-tags" id="detail-tags-wrap">
        ${tags.map(tag => `<span class="tag-pill-detail">${escHtml(tag)}</span>`).join('')}
        <button class="btn-add-tag" id="btn-edit-tags" title="${t('detail.addTag')}">+</button>
      </div>
    </div>

    <div class="detail-rating-section">
      <span class="detail-rating-label">${t('detail.rating')}</span>
      ${renderStars(model.rating, { interactive: true, modelId: model.id })}
    </div>

    <div class="detail-section">
      <div class="detail-section-header">${t('detail.description')}</div>
      <div class="detail-description" id="detail-desc" contenteditable="true"
           data-placeholder="${t('detail.descriptionPlaceholder')}">${escHtml(model.description || '')}</div>
    </div>

    <div class="detail-section">
      <div class="detail-section-header">${t('detail.details')}</div>
      <div class="detail-defs">
        <span class="def-label">${t('detail.file')}</span>
        <span class="def-value">${escHtml(model.filename)}</span>
        <span class="def-label">${t('detail.folder')}</span>
        <span class="def-value clickable" id="btn-show-folder" title="${escHtml(folderPath)}">${escHtml(shortFolder)}</span>
        <span class="def-label">${t('detail.addedOn')}</span>
        <span class="def-value">${formatDate(model.date_added)}</span>
        <span class="def-label">${t('detail.size')}</span>
        <span class="def-value">${formatSize(model.filesize)}</span>
        ${defRow(t('detail.polygons'), polys, { hideIfEmpty3mf: true })}
        ${defRow(t('detail.dimensions'), dims)}
        ${defRow(t('detail.volume'), vol, { hideIfEmpty3mf: true })}
        ${model.content_hash ? `
        <span class="def-label">&nbsp;</span>
        <span class="def-value" id="detail-dup-row" style="display:none">
          <span class="dup-badge">${t('duplicates.badge')}</span>
          <button class="dup-view-btn" id="btn-view-duplicates">${t('duplicates.viewDuplicates')}</button>
        </span>` : ''}
      </div>
    </div>

    <div class="detail-section">
      <div class="detail-section-header">${t('detail.printInfo')}</div>
      <div class="detail-defs">
        ${defRow(t('detail.printer'),         model.printer,       { editable: true, field: 'printer' })}
        ${defRow(t('detail.profile'),         model.print_profile, { editable: true, field: 'print_profile' })}
        ${colorSwatches ? `<span class="def-label">${t('detail.filamentColors')}</span><span class="def-value"><span class="filament-swatches">${colorSwatches}</span></span>` : ''}
        ${defRow(t('detail.filament'),        model.filament,      { editable: true, field: 'filament' })}
        ${defRow(t('detail.estimatedTime'),   model.print_time,    { editable: true, field: 'print_time' })}
        ${defRow(t('detail.estimatedWeight'), model.print_weight,  { editable: true, field: 'print_weight' })}
        <span class="def-label">${t('detail.status')}</span>
        <span class="def-value">
          <select id="detail-status-select">
            ${['pending','queued','printed','failed','repeat','discarded','archived'].map(s =>
              `<option value="${s}" ${statusDisplay === s ? 'selected' : ''}>${t('status.' + s) || s}</option>`
            ).join('')}
          </select>
        </span>
        <span class="def-label">${t('detail.printDate')}</span>
        <span class="def-value editable" contenteditable="true" data-field="print_date">${escHtml(model.print_date || '')}</span>
      </div>
    </div>

    <div class="detail-section detail-collections-section">
      <div class="detail-section-header">${t('detail.collections') || 'Colecciones'}</div>
      <div class="detail-collections-list" id="detail-collections-list"></div>
      <button class="btn-add-project" id="btn-detail-add-collection">+ Añadir a colección</button>
    </div>

    <div class="detail-section detail-projects-section">
      <div class="detail-section-header">${t('nav.projects')}</div>
      <div class="detail-projects-list" id="detail-projects-list"></div>
      <button class="btn-add-project" id="btn-detail-add-project">${t('projects.addToProject')}</button>
    </div>

    <div class="detail-section detail-history-section" id="detail-history-wrap">
      <div class="detail-section-header history-header">
        <span>${t('detail.history')}</span>
        <button class="btn-register-print" id="btn-register-print">+ ${t('detail.registerPrint')}</button>
      </div>
      <div id="detail-history-list" class="history-list">
        <span class="history-empty">${t('detail.historyEmpty')}</span>
      </div>
    </div>

    <div id="detail-3d-viewer" class="detail-3d-viewer"></div>

    <div class="detail-cta">
      <button class="btn-print-again" id="btn-open-bambu">
        <span>${t('detail.printAgain')}</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>
      </button>
      <button class="btn-add-queue ${state.queueIds.has(model.id) ? 'in-queue' : ''}" id="btn-add-to-queue" ${state.queueIds.has(model.id) ? 'disabled' : ''}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/>
          <line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>
        </svg>
        <span>${state.queueIds.has(model.id) ? t('home.queue.inQueue') : t('home.queue.addToQueue')}</span>
      </button>
    </div>
  `

  // Attach detail panel listeners
  attachDetailListeners(model)

  // Iniciar viewer 3D
  loadViewer3D(model)
}

function loadViewer3D(model) {
  const container = document.getElementById('detail-3d-viewer')
  if (!container) return
  if (window.Viewer3D) {
    window.Viewer3D.init(container, model)
  } else {
    // Module script is deferred — wait up to 3s for it to load
    const t0 = Date.now()
    const poll = setInterval(() => {
      if (window.Viewer3D) {
        clearInterval(poll)
        window.Viewer3D.init(container, model)
      } else if (Date.now() - t0 > 3000) {
        clearInterval(poll)
      }
    }, 50)
  }
}

function attachRatingListeners(model) {
  document.querySelectorAll('.detail-rating-section .star-rating.interactive .star').forEach(star => {
    star.addEventListener('click', async () => {
      const newRating = parseInt(star.dataset.star, 10)
      const current = model.rating
      const updated = await window.printari.updateRating(model.id, current === newRating ? null : newRating)
      if (updated) {
        model.rating = updated.rating
        const ratingWrap = document.querySelector('.detail-rating-section')
        if (ratingWrap) {
          const label = ratingWrap.querySelector('.detail-rating-label').outerHTML
          ratingWrap.innerHTML = label + renderStars(model.rating, { interactive: true, modelId: model.id })
          attachRatingListeners(model)
        }
        _syncCardRating(model.id, model.rating)
      }
    })
  })
  document.getElementById('btn-rating-clear')?.addEventListener('click', async () => {
    const updated = await window.printari.updateRating(model.id, null)
    if (updated) {
      model.rating = null
      const ratingWrap = document.querySelector('.detail-rating-section')
      if (ratingWrap) {
        const label = ratingWrap.querySelector('.detail-rating-label').outerHTML
        ratingWrap.innerHTML = label + renderStars(null, { interactive: true, modelId: model.id })
        attachRatingListeners(model)
      }
      _syncCardRating(model.id, null)
    }
  })
}

function _syncCardRating(modelId, rating) {
  const card = document.querySelector(`.model-card[data-id="${modelId}"]`)
  if (!card) return
  const existing = card.querySelector('.card-rating')
  if (rating) {
    const newHtml = `<div class="card-rating">${renderStars(rating)}</div>`
    if (existing) existing.outerHTML = newHtml
    else card.querySelector('.card-date')?.insertAdjacentHTML('afterend', newHtml)
  } else {
    existing?.remove()
  }
}

async function refreshDetailProjects(modelId) {
  const list = document.getElementById('detail-projects-list')
  if (!list) return
  try {
    const projects = await window.printari.projects.forModel(modelId)
    if (!projects.length) {
      list.innerHTML = `<span class="history-empty">${t('historyEmpty') || ''}</span>`
      list.style.display = 'none'
      return
    }
    list.style.display = ''
    list.innerHTML = projects.map(p => `
      <span class="detail-project-pill" data-project-id="${p.id}" role="button" tabindex="0" title="${escHtml(p.name)}" style="border-left:3px solid ${cssColor(p.color)};cursor:pointer">
        <span class="detail-project-pill-dot" style="background:${cssColor(p.color)}"></span>
        ${escHtml(p.name)}
        <span class="detail-project-pill-progress">${p.quantity_printed}/${p.quantity_needed}</span>
      </span>
    `).join('')
    list.querySelectorAll('.detail-project-pill[data-project-id]').forEach(pill => {
      pill.addEventListener('click', () => {
        const pid = parseInt(pill.dataset.projectId, 10)
        setNavActive('projects')
        window.ProjectsSection?.openProject?.(pid)
        showProjectsView()
      })
    })
  } catch (e) {
    console.error('refreshDetailProjects', e)
  }
}

function refreshDetailCollections(modelId) {
  const list = document.getElementById('detail-collections-list')
  if (!list) return
  const model = state.models.find(m => m.id === modelId)
  const ids = (model?.collection_ids || '').split(',').map(s => parseInt(s)).filter(Boolean)
  const cols = state.collections.filter(c => ids.includes(c.id))
  if (!cols.length) {
    list.innerHTML = ''
    list.style.display = 'none'
    return
  }
  list.style.display = ''
  list.innerHTML = cols.map(c => `
    <span class="detail-project-pill detail-col-pill" data-col-id="${c.id}" style="border-left:3px solid ${escHtml(c.color || '#7c6ef7')}">
      <span class="detail-project-pill-dot" style="background:${escHtml(c.color || '#7c6ef7')}"></span>
      ${escHtml(c.name)}
      <button class="detail-pill-remove" data-col-id="${c.id}" title="Quitar de la colección" aria-label="Quitar">×</button>
    </span>
  `).join('')

  list.querySelectorAll('.detail-pill-remove').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation()
      const cid = parseInt(btn.dataset.colId, 10)
      const m = state.models.find(x => x.id === modelId)
      const current = (m?.collection_ids || '').split(',').map(s => parseInt(s)).filter(Boolean)
      const next = current.filter(id => id !== cid)
      await window.printari.setModelCollections(modelId, next)
      if (m) m.collection_ids = next.join(',')
      refreshDetailCollections(modelId)
      await loadCollectionsSidebar()
      // Si el grid está filtrado por la colección que se acaba de quitar, recargar para que el modelo desaparezca
      if (state.filters.collection_id === cid) await loadModels()
      renderGrid()
    })
  })
}

async function addModelToCollection(modelId, collectionId) {
  const m = state.models.find(x => x.id === modelId)
  const current = (m?.collection_ids || '').split(',').map(s => parseInt(s)).filter(Boolean)
  if (current.includes(collectionId)) return
  const next = [...current, collectionId]
  await window.printari.setModelCollections(modelId, next)
  if (m) m.collection_ids = next.join(',')
  await loadCollectionsSidebar()
  refreshDetailCollections(modelId)
  renderGrid()
}

function openAddToCollectionModal(modelId) {
  const overlay = document.getElementById('add-to-collection-modal')
  if (!overlay) return
  const select = overlay.querySelector('#atc-select')
  const m = state.models.find(x => x.id === modelId)
  const currentIds = new Set((m?.collection_ids || '').split(',').map(s => parseInt(s)).filter(Boolean))
  const available = state.collections.filter(c => !currentIds.has(c.id))

  if (!available.length) {
    select.innerHTML = `<option value="" disabled selected>El modelo está en todas las colecciones</option>`
  } else {
    select.innerHTML = `<option value="" disabled selected>Selecciona una colección…</option>` +
      available.map(c => `<option value="${c.id}">${escHtml(c.name)}</option>`).join('')
  }

  function close() { overlay.classList.add('hidden') }
  overlay.classList.remove('hidden')

  overlay.querySelector('#atc-close')?.addEventListener('click', close, { once: true })
  overlay.querySelector('#atc-cancel')?.addEventListener('click', close, { once: true })

  overlay.querySelector('#atc-add')?.addEventListener('click', async () => {
    const cid = parseInt(select.value, 10)
    if (!Number.isInteger(cid)) return
    await addModelToCollection(modelId, cid)
    close()
    showToast('Añadido a la colección')
  }, { once: true })

  overlay.querySelector('#atc-create')?.addEventListener('click', () => {
    close()
    openNewCollectionModal({
      onCreated: async (newCol) => {
        if (newCol?.id) {
          await addModelToCollection(modelId, newCol.id)
          showToast('Colección creada y modelo añadido')
        }
      }
    })
  }, { once: true })
}

function attachDetailListeners(model) {
  // Rating stars
  attachRatingListeners(model)

  // Description save
  const desc = document.getElementById('detail-desc')
  desc?.addEventListener('blur', () => saveField(model.id, 'description', desc.textContent.trim()))

  // Editable fields save
  document.querySelectorAll('.def-value.editable[data-field]').forEach(el => {
    el.addEventListener('blur', () => saveField(model.id, el.dataset.field, el.textContent.trim()))
    el.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); el.blur() } })
  })

  // Status select — sync bidireccional con colección "Impreso"
  const statusSel = document.getElementById('detail-status-select')
  statusSel?.addEventListener('change', async () => {
    const newStatus = statusSel.value
    // Guardar en columna nueva + mantener print_status para compatibilidad
    const legacyMap = { new:'', pending:'pending', queued:'pending', printed:'printed', failed:'failed', repeat:'pending', discarded:'', archived:'' }
    await window.printari.updateModel(model.id, { status: newStatus, print_status: legacyMap[newStatus] ?? '' })
    await syncStatusToCollection(model.id, newStatus)
    await loadCollectionsSidebar()
    await loadModels()
    renderGrid()
    const updated = state.models.find(m => m.id === model.id)
    if (updated) renderDetailPanel(updated)
  })

  // Show in folder
  document.getElementById('btn-show-folder')?.addEventListener('click', () => {
    window.printari.showInFolder(model.id).catch(console.error)
  })

  // Abrir con la app predeterminada del sistema (laminador configurado)
  document.getElementById('btn-open-bambu')?.addEventListener('click', async () => {
    try {
      await window.printari.openWithDefaultApp(model.id)
    } catch (err) {
      showToast(err.message || t('actions.openFailed'), 'error')
    }
  })

  // Añadir a la cola
  document.getElementById('btn-add-to-queue')?.addEventListener('click', async () => {
    if (state.queueIds.has(model.id)) return
    await addModelToQueue(model.id)
    const btn = document.getElementById('btn-add-to-queue')
    if (btn) {
      btn.classList.add('in-queue')
      btn.disabled = true
      btn.querySelector('span').textContent = t('home.queue.inQueue')
    }
  })

  // Favorite toggle
  document.getElementById('btn-detail-fav')?.addEventListener('click', () => toggleFavorite(model.id))

  // Tag editing
  document.getElementById('btn-edit-tags')?.addEventListener('click', () => openTagEditor(model))

  // Colecciones: pills + botón "Añadir a colección"
  refreshDetailCollections(model.id)
  document.getElementById('btn-detail-add-collection')?.addEventListener('click', () => {
    openAddToCollectionModal(model.id)
  })

  // Delete (more menu simplified)
  document.getElementById('btn-detail-more')?.addEventListener('click', () => {
    confirmDelete(model.id)
  })

  // Projects: cargar lista y enchufar botón
  refreshDetailProjects(model.id)
  document.getElementById('btn-detail-add-project')?.addEventListener('click', () => {
    window.ProjectsSection?.openAddToProjectModal(model.id)
    // Refrescar la lista cuando se cierre el modal — escucha simple via mutationObserver
    const overlay = document.getElementById('project-add-to-modal')
    if (overlay) {
      const obs = new MutationObserver(() => {
        if (overlay.classList.contains('hidden')) {
          refreshDetailProjects(model.id)
          obs.disconnect()
        }
      })
      obs.observe(overlay, { attributes: true, attributeFilter: ['class'] })
    }
  })

  // Duplicate badge: check async if this model has known duplicates
  if (model.content_hash) {
    window.printari.duplicatesGroups().then(groups => {
      const myGroup = groups.find(g => g.some(m => m.id === model.id))
      if (myGroup) {
        const row = document.getElementById('detail-dup-row')
        if (row) row.style.display = ''
        document.getElementById('btn-view-duplicates')?.addEventListener('click', () => {
          openDuplicatesModal([myGroup])
        })
      }
    }).catch(() => {})
  }

  // Print history
  attachHistoryListeners(model)
}

// ── Historial de impresión ───────────────────────────────────────────────────

async function attachHistoryListeners(model) {
  // Cargar y mostrar el historial
  try {
    const entries = await window.printari.getPrintHistory(model.id)
    renderHistoryList(entries)
  } catch (e) {
    console.error('Error cargando historial:', e)
  }

  // Botón registrar impresión
  document.getElementById('btn-register-print')?.addEventListener('click', () => {
    openPrintHistoryModal(model)
  })
}

function renderHistoryList(entries) {
  const wrap = document.getElementById('detail-history-list')
  if (!wrap) return
  if (!entries || entries.length === 0) {
    wrap.innerHTML = `<span class="history-empty">${t('detail.historyEmpty')}</span>`
    return
  }
  wrap.innerHTML = entries.map(e => {
    const date = e.printed_at ? e.printed_at.slice(0, 10) : e.created_at.slice(0, 10)
    const resultKey = e.result === 'success' ? 'detail.resultSuccess'
                    : e.result === 'failed'  ? 'detail.resultFailed'
                    : 'detail.resultCancelled'
    const resultClass = e.result === 'success' ? 'history-success'
                      : e.result === 'failed'  ? 'history-failed'
                      : 'history-cancelled'
    const meta = [
      e.printer_name ? escHtml(e.printer_name) : null,
      e.duration_minutes ? `${e.duration_minutes}min` : null,
      e.material_grams ? `${e.material_grams}g` : null,
      e.filament_type ? escHtml(e.filament_type) : null
    ].filter(Boolean).join(' · ')
    return `<div class="history-entry">
      <div class="history-entry-top">
        <span class="history-date">${escHtml(date)}</span>
        <span class="history-result ${resultClass}">${t(resultKey)}</span>
      </div>
      ${meta ? `<div class="history-meta">${meta}</div>` : ''}
      ${e.failure_notes ? `<div class="history-notes">${escHtml(e.failure_notes)}</div>` : ''}
    </div>`
  }).join('')
}

function openPrintHistoryModal(model) {
  const modal = document.getElementById('print-history-modal')
  if (!modal) return
  modal.classList.remove('hidden')

  // Reset form
  const form = modal.querySelector('#phm-form')
  if (form) form.reset()

  // Mostrar/ocultar campos de fallo — clonar para limpiar listeners previos
  const oldSel = modal.querySelector('#phm-result')
  const resultSel = oldSel.cloneNode(true)
  oldSel.replaceWith(resultSel)
  const failWrap = modal.querySelector('#phm-fail-wrap')
  const failNotesWrap = modal.querySelector('#phm-fail-notes-wrap')
  function toggleFail() {
    const isFailed = resultSel.value === 'failed'
    if (failWrap) failWrap.hidden = !isFailed
    if (failNotesWrap) failNotesWrap.hidden = !isFailed
  }
  resultSel.addEventListener('change', toggleFail)
  toggleFail()

  // Cerrar
  function closeModal() { modal.classList.add('hidden') }
  modal.querySelector('#phm-cancel')?.addEventListener('click', closeModal, { once: true })
  modal.querySelector('#phm-cancel-footer')?.addEventListener('click', closeModal, { once: true })
  modal.querySelector('.modal-overlay')?.addEventListener('click', closeModal, { once: true })

  // Guardar
  modal.querySelector('#phm-save')?.addEventListener('click', async () => {
    const result = resultSel?.value || 'success'
    const data = {
      modelId:         model.id,
      result,
      printerName:     modal.querySelector('#phm-printer')?.value.trim() || null,
      filamentType:    modal.querySelector('#phm-filament')?.value.trim() || null,
      durationMinutes: parseInt(modal.querySelector('#phm-duration')?.value) || null,
      materialGrams:   parseFloat(modal.querySelector('#phm-weight')?.value) || null,
      failureType:     result === 'failed' ? (modal.querySelector('#phm-fail-type')?.value || null) : null,
      failureNotes:    result === 'failed' ? (modal.querySelector('#phm-fail-notes')?.value.trim() || null) : null,
      printedAt:       modal.querySelector('#phm-date')?.value || null
    }
    try {
      await window.printari.addPrintHistory(data)
      closeModal()
      // Recargar historial y status
      const entries = await window.printari.getPrintHistory(model.id)
      renderHistoryList(entries)
      await loadModels()
      renderGrid()
      const updated = state.models.find(m => m.id === model.id)
      if (updated) renderDetailPanel(updated)
      showToast(t('detail.historyAdded'))
    } catch (err) {
      showToast(err.message || t('actions.saveFailed'), 'error')
    }
  }, { once: true })
}

// Sincroniza status con la colección correspondiente
async function syncStatusToCollection(modelId, newStatus) {
  const statusColMap = { printed: 'Impreso', repeat: 'Impreso', pending: 'Pendientes', queued: 'Pendientes', new: 'Pendientes' }
  const allStatusCols = Object.values(statusColMap)

  // Obtener colecciones actuales del modelo
  const model = state.models.find(m => m.id === modelId)
  const currentColIds = model?.collection_ids
    ? model.collection_ids.split(',').map(Number).filter(Boolean)
    : []

  // Eliminar colecciones de status previas, añadir la nueva si aplica
  const nonStatusIds = currentColIds.filter(id => {
    const col = state.collections.find(c => c.id === id)
    return col && !allStatusCols.includes(col.name)
  })

  const targetColName = statusColMap[newStatus]
  const targetCol = targetColName ? state.collections.find(c => c.name === targetColName) : null
  const newIds = targetCol ? [...nonStatusIds, targetCol.id] : nonStatusIds

  await window.printari.setModelCollections(modelId, newIds)
  if (model) model.collection_ids = newIds.join(',')
}

async function saveField(id, field, value) {
  try {
    const updated = await window.printari.updateModel(id, { [field]: value })
    if (updated && state.selectedModel?.id === id) {
      state.selectedModel = updated
    }
    // Refresh model in state list
    const idx = state.models.findIndex(m => m.id === id)
    if (idx >= 0 && updated) state.models[idx] = { ...state.models[idx], ...updated }
  } catch (err) {
    console.error('saveField error:', err)
  }
}

/* ─── Card context menu (⋯) ─────────────────────────────────────────────── */

function openCardContextMenu(modelId, anchorEl) {
  // Cerrar cualquier menú anterior
  document.getElementById('card-ctx-menu')?.remove()

  const menu = document.createElement('div')
  menu.id = 'card-ctx-menu'
  menu.className = 'card-ctx-menu'
  menu.innerHTML = `
    <button class="card-ctx-item" data-action="add-collection">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
      Añadir a colección
    </button>
    <div class="card-ctx-sep"></div>
    <button class="card-ctx-item card-ctx-danger" data-action="delete">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>
      Eliminar
    </button>
  `
  document.body.appendChild(menu)

  // Posicionar bajo el botón
  const rect = anchorEl.getBoundingClientRect()
  const menuW = 180
  menu.style.top = `${rect.bottom + 4}px`
  menu.style.left = `${Math.min(rect.right - menuW, window.innerWidth - menuW - 8)}px`

  menu.querySelectorAll('.card-ctx-item').forEach(item => {
    item.addEventListener('click', (e) => {
      e.stopPropagation()
      const action = item.dataset.action
      closeCardContextMenu()
      if (action === 'add-collection') openAddToCollectionModal(modelId)
      else if (action === 'delete') confirmDelete(modelId)
    })
  })

  // Cerrar al clicar fuera (en el próximo tick para no captar el propio click de apertura)
  setTimeout(() => {
    document.addEventListener('click', closeCardContextMenu, { once: true })
  }, 0)
}

function closeCardContextMenu() {
  document.getElementById('card-ctx-menu')?.remove()
}

/* ─── Favorites ──────────────────────────────────────────────────────────── */

async function toggleFavorite(modelId) {
  const model = state.models.find(m => m.id === modelId) || state.selectedModel
  if (!model) return

  const favCollection = state.collections.find(c => c.name === 'Favoritos')
  if (!favCollection) return

  const currentIds = model.collection_ids
    ? model.collection_ids.split(',').map(Number).filter(Boolean)
    : []

  let newIds
  if (currentIds.includes(favCollection.id)) {
    newIds = currentIds.filter(id => id !== favCollection.id)
  } else {
    newIds = [...currentIds, favCollection.id]
  }

  await window.printari.setModelCollections(modelId, newIds)
  // Optimista: actualizar en memoria sin re-render completo
  if (model) model.collection_ids = newIds.join(',')
  // Actualizar solo la estrella de la card afectada (no re-renderizamos todo el grid)
  const favCard = document.querySelector(`.model-card[data-id="${modelId}"] .card-fav-btn`)
  if (favCard) favCard.classList.toggle('is-fav', newIds.includes(favCollection.id))
  await loadCollectionsSidebar()
  if (state.selectedModel?.id === modelId) {
    const updated = await window.printari.getModel(modelId)
    if (updated) renderDetailPanel(updated)
  }
}

/* ─── Tag editor ─────────────────────────────────────────────────────────── */

function openTagEditor(model) {
  const wrap = document.getElementById('detail-tags-wrap')
  if (!wrap) return

  const currentTags = model.tag_names ? model.tag_names.split(',').filter(Boolean) : []
  let editTags = [...currentTags]

  wrap.innerHTML = `
    <div class="tag-input-wrap" id="tag-input-wrap">
      ${editTags.map(tag => `
        <span class="tag-removable">
          ${escHtml(tag)}
          <button data-tag="${escHtml(tag)}">×</button>
        </span>`).join('')}
      <input type="text" class="tag-input" id="tag-input" placeholder="Añadir etiqueta..." maxlength="50">
    </div>`

  const input = document.getElementById('tag-input')
  wrap.querySelectorAll('.tag-removable button').forEach(btn => {
    btn.addEventListener('click', () => {
      editTags = editTags.filter(t => t !== btn.dataset.tag)
      openTagEditor({ ...model, tag_names: editTags.join(',') })
    })
  })

  input?.addEventListener('keydown', async (e) => {
    if ((e.key === 'Enter' || e.key === ',') && input.value.trim()) {
      e.preventDefault()
      const tag = input.value.trim().replace(',', '')
      if (tag && !editTags.includes(tag)) editTags.push(tag)
      input.value = ''
      openTagEditor({ ...model, tag_names: editTags.join(',') })
      document.getElementById('tag-input')?.focus()
    }
    if (e.key === 'Escape') {
      await window.printari.setModelTags(model.id, editTags)
      const updated = await window.printari.getModel(model.id)
      if (updated) {
        state.selectedModel = updated
        const idx = state.models.findIndex(m => m.id === model.id)
        if (idx >= 0) state.models[idx] = updated
      }
      await loadTagsSidebar()
      renderDetailPanel(updated || model)
      renderGrid()
    }
  })

  input?.addEventListener('blur', async () => {
    if (input.value.trim()) {
      const tag = input.value.trim()
      if (!editTags.includes(tag)) editTags.push(tag)
    }
    await window.printari.setModelTags(model.id, editTags)
    const updated = await window.printari.getModel(model.id)
    if (updated) {
      state.selectedModel = updated
      const idx = state.models.findIndex(m => m.id === model.id)
      if (idx >= 0) state.models[idx] = updated
    }
    await loadTagsSidebar()
    renderDetailPanel(updated || model)
    renderGrid()
  })

  input?.focus()
}

/* ─── Delete ─────────────────────────────────────────────────────────────── */

function confirmDelete(id) {
  const modal = document.getElementById('confirm-modal')
  modal.classList.remove('hidden')

  document.getElementById('btn-confirm-yes').onclick = async () => {
    await window.printari.deleteFromCatalog(id)
    modal.classList.add('hidden')
    state.selectedModel = null
    document.getElementById('detail-empty').style.display = ''
    document.getElementById('detail-content').classList.add('hidden')
    await loadModels()
    renderGrid()
  }

  document.getElementById('btn-confirm-no').onclick = () => {
    modal.classList.add('hidden')
  }

  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.classList.add('hidden')
  }, { once: true })
}

/* ─── Sidebar ────────────────────────────────────────────────────────────── */

async function loadCollectionsSidebar() {
  state.collections = await window.printari.getCollections()
  const list = document.getElementById('collections-list')

  list.innerHTML = state.collections.map(c => {
    const ckey = `collections.${c.name}`
    const ctr = t(ckey)
    const name = ctr === ckey ? c.name : ctr
    const isActive = state.activeCollectionId === c.id
    return `<div class="collection-item ${isActive ? 'active' : ''}" data-col-id="${c.id}">
      <span class="collection-dot" style="background:${escHtml(c.color)}"></span>
      <span class="collection-name">${escHtml(name)}</span>
      <span class="collection-count">${c.model_count || 0}</span>
    </div>`
  }).join('')

  list.querySelectorAll('.collection-item').forEach(item => {
    item.addEventListener('click', () => {
      const id = parseInt(item.dataset.colId)
      state.filters = { search: '', filetype: '', tag: '', collection_id: id, status: '', sort: state.filters.sort || 'date_added', rating_min: 0 }
      state.activeCollectionId = id
      state.activeTag = null
      setNavActive('models')
      showHomeStats(false)
      showModelsView()
    })
  })
}

async function loadTagsSidebar() {
  state.tags = await window.printari.getTags()
  const list = document.getElementById('tags-list')
  const showBtn = document.getElementById('btn-show-all-tags')

  const MAX_TAGS = 12
  const visible = state.tags.slice(0, MAX_TAGS)

  list.innerHTML = visible.map(tag => {
    const isActive = state.activeTag === tag.name
    return `<span class="tag-pill-sidebar ${isActive ? 'active' : ''}" data-tag="${escHtml(tag.name)}">${escHtml(tag.name)}</span>`
  }).join('')

  list.querySelectorAll('.tag-pill-sidebar').forEach(pill => {
    pill.addEventListener('click', () => {
      state.activeTag = pill.dataset.tag
      state.filters.tag = pill.dataset.tag
      setNavActive('tags')
      showHomeStats(false)
      showTagsView()
    })
  })

  if (state.tags.length > MAX_TAGS) {
    showBtn.classList.remove('hidden')
    showBtn.textContent = t('sidebar.showAllTags')
  } else {
    showBtn.classList.add('hidden')
  }

  // Also populate tag filter dropdown
  const dd = document.getElementById('dropdown-tags')
  dd.innerHTML = `<div class="dropdown-item" data-filter-tag="">— ${t('filters.allTags')} —</div>` +
    state.tags.map(tag => `<div class="dropdown-item" data-filter-tag="${escHtml(tag.name)}">${escHtml(tag.name)}</div>`).join('')
  dd.querySelectorAll('[data-filter-tag]').forEach(item => {
    item.addEventListener('click', () => {
      state.filters.tag = item.dataset.filterTag
      state.activeTag = item.dataset.filterTag || null
      closeDropdowns()
      updateFilterLabels()
      loadModels().then(renderGrid)
    })
  })
}

async function updateStats() {
  const stats = await window.printari.getStats()
  const badge = document.getElementById('badge-models')
  if (badge) badge.textContent = stats.total_models || 0

  // Storage bar (rough estimate)
  const fill = document.getElementById('storage-fill')
  const text = document.getElementById('storage-text')
  if (fill && stats.watch_folder_size) {
    const total = stats.watch_folder_total || 0
    const pct = total > 0 ? Math.min(100, (stats.watch_folder_size / total) * 100) : 0
    fill.style.width = pct + '%'
    if (text) text.textContent = t('sidebar.storageUsed', {
      used: formatSize(stats.watch_folder_size),
      total: total > 0 ? formatSize(total) : '—'
    })
  }

  // Home stats bar
  const el = (id, val) => { const e = document.getElementById(id); if (e) e.textContent = val }
  el('hstat-total-val', stats.total_models ?? '—')
  el('hstat-stl-val', stats.stl_count ?? '—')
  el('hstat-3mf-val', stats.mf3_count ?? '—')
  el('hstat-printed-val', stats.printed_count ?? '—')
  el('hstat-pending-val', stats.pending_count ?? '—')
  el('hstat-size-val', stats.total_size ? formatSize(stats.total_size) : '—')
}

function showHomeStats(visible) {
  document.getElementById('home-stats')?.classList.toggle('hidden', !visible)
}

/* ─── Filter bar ─────────────────────────────────────────────────────────── */

function updateFilterLabels() {
  const typeLabel = document.querySelector('#filter-type .filter-pill-label')
  if (typeLabel) typeLabel.textContent = state.filters.filetype
    ? state.filters.filetype.toUpperCase()
    : t('filters.allModels')

  const tagLabel = document.querySelector('#filter-tags-dd .filter-pill-label')
  if (tagLabel) tagLabel.textContent = state.filters.tag || t('filters.allTags')

  const colLabel = document.querySelector('#filter-collections-dd .filter-pill-label')
  if (colLabel) {
    const col = state.collections.find(c => c.id === state.filters.collection_id)
    colLabel.textContent = col ? (t(`collections.${col.name}`) || col.name) : t('filters.allCollections')
  }

  const sortMap = { date_added: 'filters.sortDate', name: 'filters.sortName', size: 'filters.sortSize', rating: 'filters.sortRating' }
  const sortLabel = document.querySelector('#filter-sort .filter-pill-label')
  if (sortLabel) sortLabel.textContent = t(sortMap[state.filters.sort] || 'filters.dateAdded')

  const ratingLabel = document.querySelector('#filter-rating .filter-pill-label')
  if (ratingLabel) {
    ratingLabel.textContent = state.filters.rating_min
      ? `★ ${state.filters.rating_min}+`
      : t('filters.filterRating')
  }
}

function closeDropdowns() {
  document.querySelectorAll('.filter-dropdown.open').forEach(d => d.classList.remove('open'))
}

function initFilterBar() {
  // Type dropdown
  document.querySelectorAll('[data-filter-type]').forEach(item => {
    item.addEventListener('click', () => {
      state.filters.filetype = item.dataset.filterType
      closeDropdowns()
      updateFilterLabels()
      loadModels().then(renderGrid)
    })
  })

  // Sort dropdown
  document.querySelectorAll('[data-sort]').forEach(item => {
    const key = item.dataset.sort
    item.textContent = t(`filters.sort${key.charAt(0).toUpperCase()}${key.slice(1).replace('_added', 'Date')}`) || item.textContent
    item.addEventListener('click', () => {
      state.filters.sort = key
      closeDropdowns()
      updateFilterLabels()
      loadModels().then(renderGrid)
    })
  })

  // Collections dropdown
  window.printari.getCollections().then(cols => {
    const dd = document.getElementById('dropdown-collections')
    dd.innerHTML = `<div class="dropdown-item" data-filter-col="">— ${t('filters.allCollections')} —</div>` +
      cols.map(c => `<div class="dropdown-item" data-filter-col="${c.id}">${escHtml(t(`collections.${c.name}`) || c.name)}</div>`).join('')
    dd.querySelectorAll('[data-filter-col]').forEach(item => {
      item.addEventListener('click', () => {
        state.filters.collection_id = item.dataset.filterCol ? parseInt(item.dataset.filterCol) : null
        state.activeCollectionId = state.filters.collection_id
        closeDropdowns()
        updateFilterLabels()
        loadCollectionsSidebar()
        loadModels().then(renderGrid)
      })
    })
  })

  // Rating filter dropdown
  document.querySelectorAll('[data-filter-rating]').forEach(item => {
    item.addEventListener('click', () => {
      state.filters.rating_min = parseInt(item.dataset.filterRating, 10) || 0
      closeDropdowns()
      updateFilterLabels()
      loadModels().then(renderGrid)
    })
  })

  // Dropdown toggles
  document.querySelectorAll('.filter-dropdown').forEach(dd => {
    dd.addEventListener('click', (e) => {
      if (e.target.closest('.dropdown-menu')) return
      const wasOpen = dd.classList.contains('open')
      closeDropdowns()
      if (!wasOpen) dd.classList.add('open')
    })
  })

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.filter-dropdown')) closeDropdowns()
  })
}

/* ─── Search ─────────────────────────────────────────────────────────────── */

function initSearch() {
  let searchTimer = null
  const input = document.getElementById('search-input')
  input.addEventListener('input', () => {
    clearTimeout(searchTimer)
    searchTimer = setTimeout(async () => {
      state.filters.search = input.value.trim()
      await loadModels()
      renderGrid()
    }, 250)
  })

  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
      e.preventDefault()
      input.focus()
      input.select()
      return
    }
    // Quick Look — Barra espaciadora
    if (e.key === ' ' && !_isTyping(e.target)) {
      e.preventDefault()
      const ql = document.getElementById('quicklook-modal')
      if (ql && !ql.classList.contains('hidden')) {
        closeQuickLook()
      } else if (state.selectedModel && state.currentPage !== 'home') {
        openQuickLook(state.selectedModel.id)
      }
      return
    }
    // Navegación con flechas dentro del Quick Look
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !_isTyping(e.target)) {
      const ql = document.getElementById('quicklook-modal')
      if (ql && !ql.classList.contains('hidden')) {
        e.preventDefault()
        _qlNavigate(e.key === 'ArrowLeft' ? -1 : 1)
      }
    }
    // Escape cierra Quick Look
    if (e.key === 'Escape') {
      const ql = document.getElementById('quicklook-modal')
      if (ql && !ql.classList.contains('hidden')) {
        closeQuickLook()
      }
    }
  })
}

// Devuelve true si el foco está en un campo editable (no queremos interceptar teclas ahí)
function _isTyping(el) {
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}

// ── Quick Look ───────────────────────────────────────────────────────────────

let _qlCurrentId = null

function openQuickLook(modelId) {
  const modal = document.getElementById('quicklook-modal')
  if (!modal) return
  const model = state.models.find(m => m.id === modelId)
  if (!model) return

  _qlCurrentId = modelId
  _qlPopulate(model)
  modal.classList.remove('hidden')
  modal.querySelector('#ql-close')?.focus()
}

function closeQuickLook() {
  const modal = document.getElementById('quicklook-modal')
  if (!modal) return
  modal.classList.add('hidden')
  _qlCurrentId = null
  // Destruir visor para liberar WebGL context
  const container = document.getElementById('ql-viewer')
  if (container && window.Viewer3D) window.Viewer3D.destroy(container)
}

function _qlNavigate(delta) {
  if (!_qlCurrentId) return
  const idx = state.models.findIndex(m => m.id === _qlCurrentId)
  if (idx < 0) return
  const next = idx + delta
  if (next < 0 || next >= state.models.length) return
  // Destruir visor antes de cambiar
  const container = document.getElementById('ql-viewer')
  if (container && window.Viewer3D) window.Viewer3D.destroy(container)
  const nextModel = state.models[next]
  _qlCurrentId = nextModel.id
  _qlPopulate(nextModel)
}

function _qlPopulate(model) {
  const modal = document.getElementById('quicklook-modal')
  if (!modal) return

  // Nombre
  modal.querySelector('#ql-name').textContent = model.filename.replace(/\.(stl|3mf)$/i, '')

  // Formato badge
  const fmtEl = modal.querySelector('#ql-format')
  const fmt = model.filetype?.toLowerCase() || 'stl'
  fmtEl.textContent = fmt.toUpperCase()
  fmtEl.className = `format-badge format-${fmt}`

  // Status badge
  const statusEl = modal.querySelector('#ql-status')
  const st = model.status || model.print_status || ''
  if (st && st !== 'new') {
    statusEl.textContent = t(`status.${st}`) || st
    statusEl.className = `status-badge ${st}`
    statusEl.hidden = false
  } else {
    statusEl.hidden = true
  }

  // Rating
  modal.querySelector('#ql-rating').innerHTML = model.rating
    ? renderStars(model.rating, { interactive: false })
    : ''

  // Meta
  const meta = modal.querySelector('#ql-meta')
  const rows = []
  if (model.filesize)    rows.push([t('detail.size'),     _fmtSize(model.filesize)])
  if (model.printer)     rows.push([t('detail.printer'),  escHtml(model.printer)])
  if (model.filament)    rows.push([t('detail.filament'), escHtml(model.filament)])
  if (model.print_time)  rows.push([t('detail.estimatedTime'),   escHtml(model.print_time)])
  if (model.print_weight)rows.push([t('detail.estimatedWeight'), escHtml(model.print_weight)])
  const meta_ = model.metadata ? safeParseJson(model.metadata) : null
  if (meta_?.dimensions) {
    const d = meta_.dimensions
    rows.push([t('detail.dimensions'), `${parseFloat(d.x).toFixed(1)} × ${parseFloat(d.y).toFixed(1)} × ${parseFloat(d.z).toFixed(1)} mm`])
  }
  meta.innerHTML = rows.map(([k, v]) =>
    `<div class="ql-row"><dt>${k}</dt><dd>${v}</dd></div>`
  ).join('')

  // Acciones
  const inQueue = state.queueIds.has(model.id)
  modal.querySelector('#ql-actions').innerHTML = `
    <button class="btn-ql-action btn-ql-open" data-model-id="${model.id}">${t('detail.printAgain')}</button>
    <button class="btn-ql-action btn-ql-queue ${inQueue ? 'in-queue' : ''}" data-model-id="${model.id}" ${inQueue ? 'disabled' : ''}>
      ${inQueue ? t('home.queue.inQueue') : t('home.queue.addToQueue')}
    </button>
    <button class="btn-ql-action btn-ql-folder" data-model-id="${model.id}">${t('detail.showInFolder')}</button>
  `

  // Contador
  const idx = state.models.findIndex(m => m.id === model.id)
  modal.querySelector('#ql-counter').textContent =
    `${idx + 1} ${t('grid.of') || 'de'} ${state.models.length}`

  // Botones prev/next
  modal.querySelector('#ql-prev').disabled = idx <= 0
  modal.querySelector('#ql-next').disabled = idx >= state.models.length - 1

  // Listeners de acciones (clonamos el contenedor para limpiar listeners previos)
  const actionsEl = modal.querySelector('#ql-actions')
  const freshActions = actionsEl.cloneNode(true)
  actionsEl.replaceWith(freshActions)
  freshActions.querySelector('.btn-ql-open')?.addEventListener('click', async () => {
    try { await window.printari.openWithDefaultApp(model.id) }
    catch (err) { showToast(err.message || t('actions.openFailed'), 'error') }
  })
  freshActions.querySelector('.btn-ql-queue')?.addEventListener('click', async () => {
    if (inQueue) return
    await addModelToQueue(model.id)
    freshActions.querySelector('.btn-ql-queue').textContent = t('home.queue.inQueue')
    freshActions.querySelector('.btn-ql-queue').classList.add('in-queue')
    freshActions.querySelector('.btn-ql-queue').disabled = true
  })
  freshActions.querySelector('.btn-ql-folder')?.addEventListener('click', () => {
    window.printari.showInFolder(model.id).catch(console.error)
  })

  // Prev/next
  modal.querySelector('#ql-prev').onclick = () => _qlNavigate(-1)
  modal.querySelector('#ql-next').onclick = () => _qlNavigate(1)
  modal.querySelector('#ql-close').onclick = closeQuickLook

  // Click en overlay cierra
  modal.onclick = (e) => { if (e.target === modal) closeQuickLook() }

  // Visor 3D
  const container = document.getElementById('ql-viewer')
  if (container && window.Viewer3D) {
    window.Viewer3D.init(container, model)
  }
}

function _fmtSize(bytes) {
  if (!bytes) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/* ─── Data loading ───────────────────────────────────────────────────────── */

async function loadModels() {
  try {
    state.models = await window.printari.getModels(state.filters)
  } catch (err) {
    console.error('loadModels error:', err)
    state.models = []
  }
}

/* ─── Bulk selection ─────────────────────────────────────────────────────── */

function bulkToggle(id) {
  if (state.selectedIds.has(id)) state.selectedIds.delete(id)
  else state.selectedIds.add(id)
  state.selectionAnchor = id
  bulkRefreshUI()
}

function bulkSelectRange(fromId, toId) {
  const ids = state.models.map(m => m.id)
  const i = ids.indexOf(fromId)
  const j = ids.indexOf(toId)
  if (i < 0 || j < 0) { bulkToggle(toId); return }
  const [a, b] = i < j ? [i, j] : [j, i]
  for (let k = a; k <= b; k++) state.selectedIds.add(ids[k])
  state.selectionAnchor = toId
  bulkRefreshUI()
}

function bulkSelectAll() {
  // Todos los del filtro actual, no solo los renderizados
  for (const m of state.models) state.selectedIds.add(m.id)
  bulkRefreshUI()
}

function bulkClear() {
  state.selectedIds.clear()
  state.selectionAnchor = null
  bulkRefreshUI()
}

function bulkRefreshUI() {
  const count = state.selectedIds.size
  const bar = document.getElementById('selection-bar')
  const countEl = document.getElementById('sel-count')
  document.body.classList.toggle('selection-mode', count > 0)
  if (bar) bar.classList.toggle('hidden', count === 0)
  if (countEl) countEl.textContent = count

  // Sincronizar visual sin rerenderizar todo el grid
  document.querySelectorAll('.model-card').forEach(card => {
    const id = parseInt(card.dataset.id)
    card.classList.toggle('is-multi-selected', state.selectedIds.has(id))
  })
}

function _bulkSelectedIdsArr() { return Array.from(state.selectedIds) }

async function bulkRunQueueAdd() {
  const ids = _bulkSelectedIdsArr()
  if (!ids.length) return
  const r = await window.printari.bulkQueueAdd(ids)
  await refreshQueueIds()
  bulkClear()
  await loadAll()
  renderGrid()
  toast(`${r.added}/${r.total} ${t('bulk.toastQueued')}`)
}

async function bulkRunSetStatus(status) {
  const ids = _bulkSelectedIdsArr()
  if (!ids.length || !status) return
  const r = await window.printari.bulkSetStatus(ids, status)
  bulkClear()
  await loadAll()
  renderGrid()
  toast(`${r.updated} ${t('bulk.toastStatus')}`)
}

async function bulkRunDelete() {
  const ids = _bulkSelectedIdsArr()
  if (!ids.length) return
  const msg = (t('bulk.confirmDelete') || '¿Eliminar {n} modelos del catálogo? Los archivos en disco no se borran.').replace('{n}', ids.length)
  if (!confirm(msg)) return
  const r = await window.printari.bulkDelete(ids)
  bulkClear()
  await loadAll()
  renderGrid()
  toast(`${r.deleted} ${t('bulk.toastDeleted')}`)
}

async function bulkRunAddTags(tagNames) {
  const ids = _bulkSelectedIdsArr()
  if (!ids.length || !tagNames.length) return
  await window.printari.bulkAddTags(ids, tagNames)
  bulkClear()
  await loadAll()
  renderGrid()
  toast(t('bulk.toastTagged'))
}

async function bulkRunAddCollections(collectionIds) {
  const ids = _bulkSelectedIdsArr()
  if (!ids.length || !collectionIds.length) return
  await window.printari.bulkAddCollections(ids, collectionIds)
  bulkClear()
  await loadAll()
  renderGrid()
  toast(t('bulk.toastCollected'))
}

// Helper toast simple (reusa lo que ya exista o crea inline)
function toast(msg) {
  // Si hay un sistema de toasts global, usarlo. Si no, fallback discreto.
  if (window._showToast) { window._showToast(msg); return }
  let el = document.getElementById('_inline-toast')
  if (!el) {
    el = document.createElement('div')
    el.id = '_inline-toast'
    el.style.cssText = 'position:fixed;bottom:80px;left:50%;transform:translateX(-50%);background:var(--bg-card);color:var(--text-1);padding:10px 16px;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,0.4);z-index:2000;font-size:13px;border:1px solid var(--border);'
    document.body.appendChild(el)
  }
  el.textContent = msg
  el.style.display = 'block'
  clearTimeout(el._t)
  el._t = setTimeout(() => { el.style.display = 'none' }, 2400)
}

/* Picker modal — reutilizable para tags y colecciones */
let _pickerCtx = null  // { kind: 'tags'|'collections', selected: Set }

function openBulkPicker(kind) {
  _pickerCtx = { kind, selected: new Set() }
  const modal = document.getElementById('bulk-picker-modal')
  const title = document.getElementById('bulk-picker-title')
  const desc = document.getElementById('bulk-picker-desc')
  const search = document.getElementById('bulk-picker-search')
  const newWrap = document.getElementById('bulk-picker-new')
  const newInput = document.getElementById('bulk-picker-newinput')
  const n = state.selectedIds.size

  if (kind === 'tags') {
    title.textContent = t('bulk.tagTitle') || 'Añadir etiquetas'
    desc.textContent = (t('bulk.tagDesc') || 'Se añadirán las etiquetas seleccionadas a {n} modelos. No se eliminan las que ya tienen.').replace('{n}', n)
    search.placeholder = t('bulk.searchTags') || 'Buscar etiquetas…'
    newInput.placeholder = t('bulk.newTagPh') || 'Nueva etiqueta'
    newWrap.classList.remove('hidden')
  } else {
    title.textContent = t('bulk.collectionTitle') || 'Añadir a colecciones'
    desc.textContent = (t('bulk.collectionDesc') || 'Se añadirán {n} modelos a las colecciones seleccionadas.').replace('{n}', n)
    search.placeholder = t('bulk.searchCollections') || 'Buscar colecciones…'
    newWrap.classList.add('hidden')
  }

  search.value = ''
  renderBulkPickerList('')
  modal.classList.remove('hidden')
  setTimeout(() => search.focus(), 50)
}

function closeBulkPicker() {
  document.getElementById('bulk-picker-modal').classList.add('hidden')
  _pickerCtx = null
}

function renderBulkPickerList(filter) {
  const list = document.getElementById('bulk-picker-list')
  const q = (filter || '').toLowerCase().trim()
  let items = []
  if (_pickerCtx.kind === 'tags') {
    items = state.tags.filter(t2 => !q || t2.name.toLowerCase().includes(q))
      .map(t2 => ({ key: t2.name, label: t2.name, count: t2.model_count }))
  } else {
    items = state.collections.filter(c => !q || c.name.toLowerCase().includes(q))
      .map(c => ({ key: c.id, label: c.name, color: c.color, count: c.model_count }))
  }

  if (!items.length) {
    list.innerHTML = `<div class="bulk-picker-empty">${escHtml(t('bulk.noneFound') || 'No hay coincidencias')}</div>`
    return
  }

  list.innerHTML = items.map(it => {
    const checked = _pickerCtx.selected.has(String(it.key))
    const dot = it.color ? `<span class="col-dot" style="background:${escHtml(it.color)}"></span>` : ''
    const cnt = it.count != null ? `<span class="pi-count">${it.count}</span>` : ''
    return `<label class="bulk-picker-item">
      <input type="checkbox" data-key="${escHtml(String(it.key))}" ${checked ? 'checked' : ''}>
      ${dot}<span>${escHtml(it.label)}</span>${cnt}
    </label>`
  }).join('')

  list.querySelectorAll('input[type="checkbox"]').forEach(cb => {
    cb.addEventListener('change', () => {
      const k = cb.dataset.key
      if (cb.checked) _pickerCtx.selected.add(k)
      else _pickerCtx.selected.delete(k)
    })
  })
}

function initBulkSelection() {
  // Cancelar
  document.getElementById('btn-sel-cancel')?.addEventListener('click', bulkClear)

  // Seleccionar todos los del filtro actual
  document.getElementById('btn-sel-all')?.addEventListener('click', bulkSelectAll)

  // Cola
  document.getElementById('btn-bulk-queue')?.addEventListener('click', bulkRunQueueAdd)

  // Eliminar
  document.getElementById('btn-bulk-delete')?.addEventListener('click', bulkRunDelete)

  // Status
  const statusSel = document.getElementById('bulk-status-select')
  statusSel?.addEventListener('change', () => {
    const v = statusSel.value
    if (!v) return
    bulkRunSetStatus(v)
    statusSel.value = ''
  })

  // Tag picker
  document.getElementById('btn-bulk-tag')?.addEventListener('click', () => openBulkPicker('tags'))

  // Collection picker
  document.getElementById('btn-bulk-collection')?.addEventListener('click', () => openBulkPicker('collections'))

  // Picker modal handlers
  document.getElementById('btn-bulk-picker-close')?.addEventListener('click', closeBulkPicker)
  document.getElementById('btn-bulk-picker-cancel')?.addEventListener('click', closeBulkPicker)
  document.getElementById('bulk-picker-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'bulk-picker-modal') closeBulkPicker()
  })

  document.getElementById('bulk-picker-search')?.addEventListener('input', (e) => {
    renderBulkPickerList(e.target.value)
  })

  document.getElementById('btn-bulk-picker-newadd')?.addEventListener('click', () => {
    const input = document.getElementById('bulk-picker-newinput')
    const v = (input.value || '').trim()
    if (!v) return
    _pickerCtx.selected.add(v)
    // Añadir al estado local de tags si no existe (para que se vea en la lista al rerenderizar)
    if (!state.tags.find(tg => tg.name.toLowerCase() === v.toLowerCase())) {
      state.tags.push({ id: -Date.now(), name: v, model_count: 0 })
    }
    input.value = ''
    renderBulkPickerList(document.getElementById('bulk-picker-search').value)
  })

  document.getElementById('btn-bulk-picker-apply')?.addEventListener('click', async () => {
    if (!_pickerCtx) return
    const arr = Array.from(_pickerCtx.selected)
    const kind = _pickerCtx.kind
    closeBulkPicker()
    if (kind === 'tags') await bulkRunAddTags(arr)
    else await bulkRunAddCollections(arr.map(x => parseInt(x)).filter(Boolean))
  })

  // Atajos: ESC limpia, Cmd/Ctrl+A selecciona todo (solo en grid)
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.selectedIds.size > 0) {
      // No interferir si hay otro modal abierto
      const anyModalOpen = document.querySelector('.modal-overlay:not(.hidden)')
      if (!anyModalOpen) { bulkClear(); e.preventDefault() }
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 'a') {
      const tag = (e.target.tagName || '').toLowerCase()
      if (tag === 'input' || tag === 'textarea' || e.target.isContentEditable) return
      if (state.currentPage !== 'models') return
      e.preventDefault()
      bulkSelectAll()
    }
  })
}

/* ─── Settings panel ─────────────────────────────────────────────────────── */

async function openSettings() {
  const modal = document.getElementById('settings-modal')
  modal.classList.remove('hidden')

  const config = await window.printari.getConfig()
  document.getElementById('settings-folder-path').textContent = config.watchFolder || '—'
  document.getElementById('app-version').textContent = config.version || '1.0.0'

  // Cache size
  const cacheSize = await window.printari.getThumbsCacheSize()
  document.getElementById('cache-size-text').textContent = formatSize(cacheSize)

  // Auto backup info
  refreshAutoBackupInfo()

  // Language buttons
  document.querySelectorAll('.lang-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.lang === state.lang)
    btn.onclick = async () => {
      const translations = await window.printari.setLanguage(btn.dataset.lang)
      state.lang = btn.dataset.lang
      state.tr = translations
      applyTranslations()
      updateFilterLabels()
      loadCollectionsSidebar()
      loadTagsSidebar()
      document.querySelectorAll('.lang-btn').forEach(b => b.classList.toggle('active', b.dataset.lang === state.lang))
    }
  })

  // Theme buttons
  document.querySelectorAll('.theme-sel-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.themeSel === state.theme)
    btn.onclick = async () => {
      await window.printari.setTheme(btn.dataset.themeSel)
      applyTheme(btn.dataset.themeSel)
    }
  })
}

async function refreshAutoBackupInfo() {
  const el = document.getElementById('backup-auto-info')
  if (!el) return
  try {
    const list = await window.printari.backupListAuto()
    if (!list.length) {
      el.textContent = t('settings.backupAutoNone') || 'Aún no se ha hecho ningún backup automático.'
      return
    }
    const latest = list[0]
    const date = new Date(latest.mtimeMs)
    const dateStr = date.toLocaleString(state.lang === 'en' ? 'en-GB' : 'es-ES', {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
    })
    const tpl = t('settings.backupAutoInfo') || 'Último backup: {date} · {count} copias guardadas (rotación 7 días)'
    el.textContent = tpl.replace('{date}', dateStr).replace('{count}', list.length)
  } catch (_) {
    el.textContent = '—'
  }
}

// ── Detección de duplicados ──────────────────────────────────────────────────

function openDuplicatesModal(groups) {
  const modal = document.getElementById('duplicates-modal')
  if (!modal) return
  renderDuplicateGroups(groups)
  modal.classList.remove('hidden')

  document.getElementById('dup-modal-close')?.addEventListener('click', closeDuplicatesModal)
  document.getElementById('dup-close-btn')?.addEventListener('click', closeDuplicatesModal)
  modal.addEventListener('click', e => { if (e.target === modal) closeDuplicatesModal() })

  document.getElementById('dup-delete-btn')?.addEventListener('click', async () => {
    const checked = [...document.querySelectorAll('#dup-groups-list .dup-item-check:checked')]
      .map(el => parseInt(el.dataset.id))
    if (!checked.length) return
    const btn = document.getElementById('dup-delete-btn')
    btn.disabled = true
    btn.textContent = t('duplicates.deleting')
    try {
      const result = await window.printari.duplicatesCleanup(checked)
      showToast(t('duplicates.deleted', { n: result.deleted }))
      await loadAll()
      renderGrid()
      closeDuplicatesModal()
    } catch (e) {
      console.error(e)
      btn.disabled = false
      btn.textContent = t('duplicates.deleteSelected')
    }
  })
}

function closeDuplicatesModal() {
  const modal = document.getElementById('duplicates-modal')
  modal?.classList.add('hidden')
}

function renderDuplicateGroups(groups) {
  const list = document.getElementById('dup-groups-list')
  if (!list) return
  list.innerHTML = groups.map((group, gi) => `
    <div class="dup-group">
      <div class="dup-group-label">${t('duplicates.groupLabel', { n: gi + 1 })} · ${group.length} ${t('grid.models', { count: '' }).trim()}</div>
      ${group.map((m, mi) => {
        const isOriginal = mi === 0
        const size = formatSize(m.filesize)
        const date = formatDate(m.date_added)
        return `<label class="dup-item ${isOriginal ? 'dup-item-original' : ''}">
          <input type="checkbox" class="dup-item-check" data-id="${m.id}" ${isOriginal ? '' : 'checked'}>
          ${m.thumbnail_path
            ? `<img class="dup-thumb" src="file://${escHtml(m.thumbnail_path)}" alt="">`
            : `<div class="dup-thumb dup-thumb-placeholder">${m.filetype === '3mf' ? '📦' : '🔷'}</div>`}
          <div class="dup-item-info">
            <div class="dup-item-name">${escHtml(m.filename)}</div>
            <div class="dup-item-meta">${escHtml(m.filepath)} · ${size} · ${date}</div>
          </div>
          <span class="dup-item-badge">${isOriginal ? t('duplicates.original') : t('duplicates.duplicate')}</span>
        </label>`
      }).join('')}
    </div>
  `).join('')
}

function initSettings() {
  const openBtn1 = document.getElementById('btn-open-settings')
  const openBtn2 = document.getElementById('btn-topbar-settings')
  const closeBtn = document.getElementById('btn-close-settings')
  const modal = document.getElementById('settings-modal')

  openBtn1?.addEventListener('click', openSettings)
  openBtn2?.addEventListener('click', openSettings)
  closeBtn?.addEventListener('click', () => modal.classList.add('hidden'))
  modal?.addEventListener('click', (e) => { if (e.target === modal) modal.classList.add('hidden') })

  document.getElementById('btn-change-folder')?.addEventListener('click', async () => {
    const folder = await window.printari.selectFolder()
    if (!folder) return
    await window.printari.setWatchFolder(folder)
    document.getElementById('settings-folder-path').textContent = folder
    document.getElementById('settings-modal').classList.add('hidden')
    startScanProgress()
    await window.printari.rescan()
    endScanProgress()
    await loadAll()
    renderGrid()
  })

  document.getElementById('btn-clear-cache')?.addEventListener('click', async () => {
    await window.printari.clearThumbsCache()
    document.getElementById('cache-size-text').textContent = '0 B'
    await loadAll()
    renderGrid()
    generateMissingThumbnails()
    window.printari.regenerateThumbnails?.()
  })

  document.getElementById('btn-rebuild-catalog')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-rebuild-catalog')
    btn.disabled = true
    btn.textContent = t('settings.rebuildStarted')
    startScanProgress()
    await window.printari.rebuildCatalog()
    btn.disabled = false
    btn.textContent = t('settings.rebuildCatalog')
    await loadAll()
    renderGrid()
    generateMissingThumbnails()
    window.printari.regenerateThumbnails?.()
  })

  document.getElementById('btn-backup-export')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-backup-export')
    const orig = btn.textContent
    btn.disabled = true
    btn.textContent = t('settings.backupExporting') || 'Exportando…'
    try {
      const r = await window.printari.backupExport()
      if (r.canceled) { btn.textContent = orig; btn.disabled = false; return }
      const c = r.counts
      btn.textContent = `${c.models} modelos · ${c.history} hist. · ${formatSize(r.size)}`
      setTimeout(() => { btn.textContent = orig; btn.disabled = false }, 4000)
    } catch (e) {
      console.error(e)
      btn.textContent = t('settings.backupError') || 'Error'
      setTimeout(() => { btn.textContent = orig; btn.disabled = false }, 3000)
    }
  })

  document.getElementById('btn-backup-import')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-backup-import')
    const orig = btn.textContent
    if (!confirm(t('settings.backupImportConfirm') || '¿Importar catálogo? Se rellenarán los campos vacíos de los modelos existentes (no se sobreescriben tus ediciones).')) return
    btn.disabled = true
    btn.textContent = t('settings.backupImporting') || 'Importando…'
    try {
      const r = await window.printari.backupImport({ mode: 'merge' })
      if (r.canceled) { btn.textContent = orig; btn.disabled = false; return }
      const s = r.stats
      btn.textContent = `✓ ${s.models_updated} actualizados · ${s.history_added} hist.`
      await loadAll()
      renderGrid()
      setTimeout(() => { btn.textContent = orig; btn.disabled = false }, 5000)
    } catch (e) {
      console.error(e)
      btn.textContent = (t('settings.backupError') || 'Error') + ': ' + e.message.slice(0, 40)
      setTimeout(() => { btn.textContent = orig; btn.disabled = false }, 5000)
    }
  })

  document.getElementById('btn-autotag-all')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-autotag-all')
    btn.disabled = true
    btn.textContent = 'Analizando…'
    try {
      const result = await window.printari.autotagRunAll()
      btn.textContent = `${result.tagged} modelos etiquetados`
      await loadAll()
      renderGrid()
      setTimeout(() => { btn.textContent = 'Etiquetar biblioteca'; btn.disabled = false }, 3000)
    } catch (e) {
      btn.textContent = 'Etiquetar biblioteca'
      btn.disabled = false
      console.error(e)
    }
  })

  document.getElementById('btn-find-duplicates')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-find-duplicates')
    const statusEl = document.getElementById('duplicates-scan-status')
    btn.disabled = true
    statusEl.style.display = ''

    const onProgress = ({ done, total }) => {
      statusEl.textContent = t('duplicates.scanning', { done, total })
    }
    window.printari.onDuplicatesScanProgress(onProgress)

    try {
      await window.printari.duplicatesScan()
      const groups = await window.printari.duplicatesGroups()
      statusEl.textContent = t('duplicates.scanDone')
      btn.disabled = false
      if (groups.length === 0) {
        setTimeout(() => { statusEl.textContent = t('duplicates.noDuplicates') }, 200)
      } else {
        statusEl.textContent = t('duplicates.found', { n: groups.length })
        setTimeout(() => openDuplicatesModal(groups), 300)
      }
    } catch (e) {
      console.error(e)
      btn.disabled = false
      statusEl.textContent = t('errors.generic')
    }
  })
}

/* ─── Nav ────────────────────────────────────────────────────────────────── */

/* ─── View switching ─────────────────────────────────────────────────────── */

function setNavActive(view) {
  document.querySelectorAll('.nav-item').forEach(i => {
    i.classList.toggle('active', i.dataset.view === view)
  })
}

function showHomeView() {
  state.currentPage = 'home'
  _hidePrintersView()
  _hideProjectsView()
  document.getElementById('home-stats')?.classList.add('hidden')
  document.querySelector('.filter-bar')?.classList.add('hidden')
  document.getElementById('models-grid')?.classList.add('hidden')
  document.querySelector('.grid-footer')?.classList.add('hidden')
  document.querySelector('.view-btns')?.classList.add('hidden')
  document.getElementById('detail-panel')?.classList.add('hidden')
  document.getElementById('page-inicio')?.classList.remove('hidden')
  initHomePage()
}

function _hideHomeDashboard() {
  document.getElementById('page-inicio')?.classList.add('hidden')
  document.querySelector('.grid-footer')?.classList.remove('hidden')
  document.querySelector('.view-btns')?.classList.remove('hidden')
  document.getElementById('detail-panel')?.classList.remove('hidden')
}

async function showModelsView() {
  state.currentPage = 'models'
  _hidePrintersView()
  _hideProjectsView()
  _hideHomeDashboard()
  document.querySelector('.filter-bar').classList.remove('hidden')
  document.getElementById('models-grid').classList.remove('hidden')
  await loadModels()
  renderGrid()
}

function showCollectionsView() {
  state.currentPage = 'collections'
  _hidePrintersView()
  _hideProjectsView()
  _hideHomeDashboard()
  document.querySelector('.filter-bar').classList.add('hidden')
  const grid = document.getElementById('models-grid')
  grid.classList.remove('hidden')
  grid.className = 'models-grid'  // reset list-view si estaba activo

  const cols = state.collections

  // Cabecera con botón "+ Nueva colección"
  const headerHtml = `
    <div class="col-view-header">
      <button class="btn-new-collection" id="btn-new-collection-view">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        Nueva colección
      </button>
    </div>`

  if (!cols.length) {
    grid.innerHTML = headerHtml + `<div class="empty-state"><h3>${t('nav.collections')}</h3><p>${t('grid.noModels')}</p></div>`
    document.getElementById('btn-new-collection-view')?.addEventListener('click', openNewCollectionModal)
    return
  }

  grid.innerHTML = headerHtml + `<div class="col-grid">` + cols.map(col => renderCollectionCard(col)).join('') + `</div>`

  document.getElementById('btn-new-collection-view')?.addEventListener('click', openNewCollectionModal)

  grid.querySelectorAll('.col-card').forEach(card => {
    card.addEventListener('click', () => {
      const id = parseInt(card.dataset.colId)
      state.filters = { search: '', filetype: '', tag: '', collection_id: id, status: '', sort: state.filters.sort || 'date_added', rating_min: 0 }
      state.activeCollectionId = id
      state.activeTag = null
      setNavActive('models')
      showModelsView()
    })
  })

  document.getElementById('model-count').textContent = `${cols.length} colecciones`
}

function renderCollectionCard(col) {
  const color = cssColor(col.color)
  const count = col.model_count ?? 0
  const preview = Array.isArray(col.preview) ? col.preview : []
  const extra = count - preview.length

  // 4 celdas siempre: con thumb si existe, con placeholder si no
  const cells = Array.from({ length: 4 }, (_, i) => {
    const item = preview[i]
    if (!item) {
      return `<div class="col-mosaic-cell col-mosaic-empty"></div>`
    }
    if (item.thumbnail_path) {
      return `<div class="col-mosaic-cell"><img src="file://${escHtml(item.thumbnail_path)}" alt="" loading="lazy" onerror="this.style.display='none'"></div>`
    }
    return `<div class="col-mosaic-cell col-mosaic-empty"><span class="col-mosaic-type">${escHtml((item.filetype || '').toUpperCase())}</span></div>`
  }).join('')

  // Overlay "+N" si hay más de 4 modelos, sobre la cuarta celda
  const overflowOverlay = extra > 0
    ? `<div class="col-mosaic-overflow">+${extra}</div>`
    : ''

  return `
    <div class="col-card" data-col-id="${col.id}" style="--col-color:${color}">
      <div class="col-mosaic">
        ${cells}
        ${overflowOverlay}
      </div>
      <div class="col-card-body">
        <div class="col-card-name-row">
          <span class="col-card-dot" style="background:${color}"></span>
          <span class="col-card-name">${escHtml(col.name)}</span>
        </div>
        <div class="col-card-count">${t('grid.models', { count })}</div>
      </div>
    </div>`
}

const COLLECTION_COLORS = ['#7c6ef7', '#f59e0b', '#3b82f6', '#14b8a6', '#f97316', '#ec4899', '#ef4444', '#22c55e', '#a855f7', '#06b6d4']

function openNewCollectionModal(opts = {}) {
  const modal = document.getElementById('new-collection-modal')
  if (!modal) return
  const input = modal.querySelector('#ncm-name')
  const colorsWrap = modal.querySelector('#ncm-colors')
  let selectedColor = COLLECTION_COLORS[0]

  if (input) input.value = ''
  colorsWrap.innerHTML = COLLECTION_COLORS.map((c, i) =>
    `<button type="button" class="ncm-swatch ${i === 0 ? 'is-selected' : ''}" data-color="${c}" style="background:${c}" aria-label="${c}"></button>`
  ).join('') +
    `<button type="button" class="ncm-swatch ncm-swatch-custom" id="ncm-color-btn" title="Color personalizado" aria-label="Color personalizado" style="position:relative;display:inline-flex;align-items:center;justify-content:center;background:var(--bg-card);border:1px dashed var(--border);color:var(--text-secondary)"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m2 22 1-1h3l9-9"/><path d="M3 21v-3l9-9"/><path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z"/></svg><span style="position:absolute;top:-3px;right:-3px;font-size:12px;font-weight:700;line-height:1;color:var(--accent)">+</span></button>` +
    `<input type="color" id="ncm-color-custom" value="${COLLECTION_COLORS[0]}" tabindex="-1" style="position:absolute;width:0;height:0;opacity:0;pointer-events:none">`

  const customInput = colorsWrap.querySelector('#ncm-color-custom')
  const customBtn = colorsWrap.querySelector('#ncm-color-btn')
  customBtn?.addEventListener('click', () => customInput?.click())
  colorsWrap.querySelectorAll('.ncm-swatch:not(.ncm-swatch-custom)').forEach(sw => {
    sw.addEventListener('click', () => {
      selectedColor = sw.dataset.color
      colorsWrap.querySelectorAll('.ncm-swatch').forEach(s => s.classList.toggle('is-selected', s === sw))
    })
  })
  customInput?.addEventListener('input', () => {
    selectedColor = customInput.value
    colorsWrap.querySelectorAll('.ncm-swatch').forEach(s => s.classList.remove('is-selected'))
    if (customBtn) {
      customBtn.style.background = customInput.value
      customBtn.style.borderStyle = 'solid'
      customBtn.classList.add('is-selected')
    }
  })

  function close() { modal.classList.add('hidden') }
  function submit() {
    const name = (input?.value || '').trim()
    if (!name) { input?.focus(); return }
    window.printari.createCollection(name, selectedColor).then(async (newCol) => {
      await loadAll()
      if (state.currentPage === 'collections') showCollectionsView()
      close()
      if (typeof opts.onCreated === 'function') opts.onCreated(newCol)
    }).catch(err => {
      console.error(err)
      showToast(err.message || t('actions.saveFailed'), 'error')
    })
  }

  modal.classList.remove('hidden')
  input?.focus()
  modal.querySelector('#ncm-close')?.addEventListener('click', close, { once: true })
  modal.querySelector('#ncm-cancel')?.addEventListener('click', close, { once: true })
  modal.querySelector('#ncm-create')?.addEventListener('click', submit, { once: true })
  input?.addEventListener('keydown', e => { if (e.key === 'Enter') submit() }, { once: true })
}

async function showTagsView() {
  state.currentPage = 'tags'
  _hidePrintersView()
  _hideProjectsView()
  _hideHomeDashboard()
  document.querySelector('.filter-bar').classList.add('hidden')
  const grid = document.getElementById('models-grid')
  grid.classList.remove('hidden')
  grid.className = 'models-grid tags-mode'

  const tags = state.tags
  if (!tags.length) {
    grid.innerHTML = `<div class="empty-state"><h3>${t('nav.tags')}</h3><p>${t('grid.noModels')}</p></div>`
    document.getElementById('model-count').textContent = ''
    return
  }

  const cloud = `<div class="tags-cloud">` +
    tags.map(tag => `<button class="tag-cloud-pill ${state.activeTag === tag.name ? 'active' : ''}" data-tag="${escHtml(tag.name)}">${escHtml(tag.name)}<span class="tag-cloud-count">${tag.model_count ?? ''}</span></button>`).join('') +
    `</div>`

  let body = ''
  if (state.activeTag) {
    const models = await window.printari.getModels({ tag: state.activeTag })
    body = models.length
      ? `<div class="tags-models">` + models.map(m => renderCard(m)).join('') + `</div>`
      : `<div class="empty-state"><p>${t('grid.noModels')}</p></div>`
    document.getElementById('model-count').textContent = `${models.length} · ${state.activeTag}`
  } else {
    document.getElementById('model-count').textContent = `${tags.length} etiquetas`
  }

  grid.innerHTML = cloud + body

  grid.querySelectorAll('.tag-cloud-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      const name = pill.dataset.tag
      state.activeTag = (state.activeTag === name) ? null : name
      state.filters.tag = state.activeTag || ''
      showTagsView()
    })
  })

  if (state.activeTag) _attachCardListeners(grid.querySelectorAll('.tags-models .model-card'))
}

function showPrintersView() {
  state.currentPage = 'printers'
  _hideHomeDashboard()
  _hideProjectsView()
  showHomeStats(false)
  document.querySelector('.filter-bar')?.classList.add('hidden')
  document.getElementById('models-grid')?.classList.add('hidden')
  document.querySelector('.grid-footer')?.classList.add('hidden')
  document.getElementById('detail-panel')?.classList.add('hidden')
  document.getElementById('page-printers')?.classList.remove('hidden')
  document.getElementById('printer-detail-panel')?.classList.remove('hidden')
  window.PrintersSection?.init()
}

function _hidePrintersView() {
  document.getElementById('page-printers')?.classList.add('hidden')
  document.getElementById('printer-detail-panel')?.classList.add('hidden')
  document.getElementById('detail-panel')?.classList.remove('hidden')
  document.querySelector('.grid-footer')?.classList.remove('hidden')
  window.PrintersSection?.hideSidebarSubnav()
}

function showProjectsView() {
  state.currentPage = 'projects'
  _hideHomeDashboard()
  _hidePrintersView()
  showHomeStats(false)
  document.querySelector('.filter-bar')?.classList.add('hidden')
  document.getElementById('models-grid')?.classList.add('hidden')
  document.querySelector('.grid-footer')?.classList.add('hidden')
  document.querySelector('.view-btns')?.classList.add('hidden')
  document.getElementById('detail-panel')?.classList.add('hidden')
  document.getElementById('page-projects')?.classList.remove('hidden')
  document.getElementById('project-detail-panel')?.classList.remove('hidden')
  window.ProjectsSection?.init()
}

function _hideProjectsView() {
  document.getElementById('page-projects')?.classList.add('hidden')
  document.getElementById('project-detail-panel')?.classList.add('hidden')
  document.getElementById('detail-panel')?.classList.remove('hidden')
  document.querySelector('.grid-footer')?.classList.remove('hidden')
  document.querySelector('.view-btns')?.classList.remove('hidden')
}

function showComingSoonView(view) {
  state.currentPage = view
  _hidePrintersView()
  _hideProjectsView()
  _hideHomeDashboard()
  showHomeStats(false)
  document.querySelector('.filter-bar').classList.add('hidden')
  const grid = document.getElementById('models-grid')
  grid.classList.remove('hidden')
  grid.className = 'models-grid'
  const label = t(`nav.${view}`) || view
  grid.innerHTML = `<div class="empty-state"><h3>${escHtml(label)}</h3><p>Próximamente</p></div>`
  document.getElementById('model-count').textContent = ''
}

function initNav() {
  document.querySelectorAll('.nav-item').forEach(item => {
    item.addEventListener('click', (e) => {
      e.preventDefault()
      setNavActive(item.dataset.view)
      switch (item.dataset.view) {
        case 'home':
          showHomeView()
          break
        case 'models':
          state.filters = { search: '', filetype: '', tag: '', collection_id: null, status: '', sort: 'date_added', rating_min: 0 }
          state.activeCollectionId = null
          state.activeTag = null
          document.querySelector('.filter-bar').classList.remove('hidden')
          showHomeStats(false)
          showModelsView()
          break
        case 'collections':
          showHomeStats(false)
          showCollectionsView()
          break
        case 'tags':
          showHomeStats(false)
          showTagsView()
          break
        case 'printers':
          showPrintersView()
          break
        case 'projects':
          showProjectsView()
          break
        case 'trash':
          showComingSoonView(item.dataset.view)
          break
      }
    })
  })

  document.getElementById('btn-view-grid')?.addEventListener('click', () => {
    state.viewMode = 'grid'
    document.getElementById('btn-view-grid').classList.add('active')
    document.getElementById('btn-view-list').classList.remove('active')
    renderGrid()
  })

  document.getElementById('btn-view-list')?.addEventListener('click', () => {
    state.viewMode = 'list'
    document.getElementById('btn-view-list').classList.add('active')
    document.getElementById('btn-view-grid').classList.remove('active')
    renderGrid()
  })

  document.getElementById('btn-add-model')?.addEventListener('click', async () => {
    const models = await window.printari.addModelFile()
    if (models.length) {
      await loadAll()
      setNavActive('models')
      showHomeStats(false)
      showModelsView()
    }
  })

  document.getElementById('btn-add-collection')?.addEventListener('click', () => openNewCollectionModal())

  // Abrir carpeta de modelos en Finder/Explorer
  document.getElementById('btn-open-watch-folder')?.addEventListener('click', () => {
    window.printari.openWatchFolder().catch(console.error)
  })

  // Theme toggles (sidebar footer)
  document.querySelectorAll('.theme-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      await window.printari.setTheme(btn.dataset.themeBtn)
      applyTheme(btn.dataset.themeBtn)
    })
  })
}

/* ─── Scan progress ──────────────────────────────────────────────────────── */

function startScanProgress() {
  const bar = document.getElementById('scan-progress-bar')
  bar.classList.remove('hidden')
  state.isScanning = true
}

function updateScanProgress(progress) {
  const text = document.getElementById('scan-progress-text')
  if (text) text.textContent = `${progress.processed} / ${progress.found}`
}

function endScanProgress() {
  const bar = document.getElementById('scan-progress-bar')
  setTimeout(() => bar.classList.add('hidden'), 1500)
  state.isScanning = false
}

/* ─── IPC events ─────────────────────────────────────────────────────────── */

function initIpcEvents() {
  window.printari.onFileAdded(async (model) => {
    const idx = state.models.findIndex(m => m.id === model.id)
    if (idx >= 0) state.models[idx] = model
    else state.models.unshift(model)
    renderGrid()
    updateStats()
    loadTagsSidebar()
    loadCollectionsSidebar()
  })

  window.printari.onFileRemoved(async (filepath) => {
    state.models = state.models.filter(m => m.filepath !== filepath)
    renderGrid()
    updateStats()
  })

  window.printari.onScanProgress((progress) => {
    startScanProgress()
    updateScanProgress(progress)
    if (progress.processed >= progress.found && progress.found > 0) {
      endScanProgress()
      loadAll().then(renderGrid)
    }
  })
}

/* ─── Wizard ─────────────────────────────────────────────────────────────── */

function showWizard() {
  document.getElementById('wizard').classList.remove('hidden')
  document.getElementById('main-layout').classList.add('hidden')
  applyTranslations()

  let selectedPath = null

  const selectBtn = document.getElementById('btn-select-folder')
  selectBtn.addEventListener('click', async () => {
    const folder = await window.printari.selectFolder()
    if (!folder) return
    selectedPath = folder
    const pathEl = document.getElementById('wizard-path')
    pathEl.textContent = folder
    pathEl.classList.remove('hidden')
    selectBtn.textContent = t('wizard.changeFolder')
    document.getElementById('btn-start-scan').classList.remove('hidden')
  })

  document.getElementById('btn-start-scan').addEventListener('click', async () => {
    if (!selectedPath) return
    const btn = document.getElementById('btn-start-scan')
    const statusEl = document.getElementById('wizard-status')
    btn.disabled = true
    btn.textContent = t('wizard.scanning')
    statusEl.classList.remove('hidden')

    await window.printari.setWatchFolder(selectedPath)
    const result = await window.printari.rescan()

    statusEl.textContent = t('wizard.scanComplete', { count: result.processed })
    await new Promise(r => setTimeout(r, 1000))

    showMainUI()
    await loadAll()
    renderGrid()
  })
}

function showMainUI() {
  document.getElementById('wizard').classList.add('hidden')
  document.getElementById('main-layout').classList.remove('hidden')
}

/* ─── Load all data ──────────────────────────────────────────────────────── */

async function refreshQueueIds() {
  try {
    const queue = await window.printari.queueGet()
    state.queueIds = new Set(queue.map(item => item.model_id))
  } catch (_) {
    state.queueIds = new Set()
  }
}

async function loadAll() {
  await Promise.all([
    loadModels(),
    loadCollectionsSidebar(),
    loadTagsSidebar(),
    updateStats(),
    refreshQueueIds()
  ])
  updateFilterLabels()
}

/* ─── Background thumbnail generation ───────────────────────────────────── */

let _thumbGenRunning = false

async function generateMissingThumbnails() {
  if (_thumbGenRunning || !window.Viewer3D?.generateThumbnail) return
  _thumbGenRunning = true
  try {
    const missing = state.models.slice(0, state.displayedCount).filter(m =>
      m.filetype === 'stl' && (!m.thumbnail_path || m.thumbnail_path.endsWith('.svg'))
    )
    for (const model of missing) {
      await window.Viewer3D.generateThumbnail(model)
    }
  } finally {
    _thumbGenRunning = false
  }
}

/* ─── Utils ──────────────────────────────────────────────────────────────── */

function showToast(msg, type = 'info') {
  const existing = document.getElementById('app-toast')
  if (existing) existing.remove()
  const el = document.createElement('div')
  el.id = 'app-toast'
  el.className = `app-toast app-toast--${type}`
  el.textContent = msg
  document.body.appendChild(el)
  requestAnimationFrame(() => el.classList.add('app-toast--visible'))
  setTimeout(() => {
    el.classList.remove('app-toast--visible')
    setTimeout(() => el.remove(), 300)
  }, 3500)
}

function escHtml(str) {
  if (!str) return ''
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// Devuelve un color CSS seguro (hex) o el default — para interpolar en style sin riesgo de inyección.
function cssColor(v) {
  const s = String(v || '').trim()
  return /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3}([0-9a-fA-F]{2})?)?$/.test(s) ? s : '#6c5ce7'
}

/* ─── HOME DASHBOARD ────────────────────────────────────────────────────── */

async function initHomePage() {
  await Promise.all([
    loadKPIs(),
    loadActividadChart(),
    loadDistribucionChart(),
    loadPendingList(),
    loadUnclassified(),
    loadQueueWidget(),
    loadRecentCarousel(),
    loadMonthSummary(),
  ])

  // Period selector
  document.getElementById('actividad-period')?.addEventListener('change', (e) => {
    loadActividadChart(parseInt(e.target.value))
  })
  // "Ver todos" pendientes → ir a modelos filtrado por pending
  document.getElementById('pendientes-ver-todos')?.addEventListener('click', () => {
    state.filters.status = 'pending'
    setNavActive('models')
    showModelsView()
  })
  // "Ver todos" recientes
  document.getElementById('recientes-ver-todos')?.addEventListener('click', () => {
    state.filters = { search: '', filetype: '', tag: '', collection_id: null, print_status: '', sort: 'date_added' }
    setNavActive('models')
    showModelsView()
  })
  // "Explorar sin clasificar"
  document.getElementById('btn-explorar-sin-clasificar')?.addEventListener('click', () => {
    setNavActive('models')
    showModelsView()
  })
}

async function loadKPIs() {
  const stats = await window.printari.getStats()
  document.getElementById('kpi-total').textContent      = (stats.total_models || 0).toLocaleString()
  document.getElementById('kpi-stl').textContent        = (stats.stl_count || 0).toLocaleString()
  document.getElementById('kpi-3mf').textContent        = (stats.mf3_count || 0).toLocaleString()
  document.getElementById('kpi-impresos').textContent   = (stats.printed_count || 0).toLocaleString()
  document.getElementById('kpi-pendientes').textContent = (stats.pending_count || 0).toLocaleString()
  document.getElementById('kpi-disco').textContent      = formatSize(stats.watch_folder_size || 0)
}

async function loadActividadChart(days = 7) {
  if (typeof Chart === 'undefined') return
  const data = await window.printari.getActivityByDay(days)
  const total = data.reduce((s, d) => s + d.count, 0)
  const prevData = await window.printari.getActivityByDay(days * 2)
  const prevTotal = prevData.slice(0, days).reduce((s, d) => s + d.count, 0)
  const pct = prevTotal > 0 ? Math.round(((total - prevTotal) / prevTotal) * 100) : 0

  const labelEl = document.getElementById('actividad-total-label')
  if (labelEl) labelEl.textContent = `${total} modelos añadidos`
  const trendEl = document.getElementById('actividad-trend')
  if (trendEl) {
    trendEl.textContent = `${pct >= 0 ? '+' : ''}${pct}% vs. período anterior`
    trendEl.className = 'trend-badge ' + (pct > 0 ? 'trend-up' : pct < 0 ? 'trend-down' : 'trend-flat')
  }

  const canvas = document.getElementById('chart-actividad')
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (window._actividadChart) window._actividadChart.destroy()
  const style = getComputedStyle(document.documentElement)
  window._actividadChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: data.map(d => d.label),
      datasets: [{
        data: data.map(d => d.count),
        backgroundColor: style.getPropertyValue('--accent').trim() + 'cc',
        borderRadius: 4,
        borderSkipped: false,
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => ` ${ctx.parsed.y} modelos` }}},
      scales: {
        x: { grid: { display: false }, ticks: { color: style.getPropertyValue('--text-muted').trim(), font: { size: 11 }}},
        y: { grid: { color: style.getPropertyValue('--border').trim() }, ticks: { color: style.getPropertyValue('--text-muted').trim(), font: { size: 11 }}, beginAtZero: true }
      }
    }
  })
}

async function loadDistribucionChart() {
  if (typeof Chart === 'undefined') return
  const stats = await window.printari.getStats()
  const canvas = document.getElementById('chart-distribucion')
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  const style = getComputedStyle(document.documentElement)
  const total = stats.total_models || 0
  const stl = stats.stl_count || 0
  const mf3 = stats.mf3_count || 0
  const printed = stats.printed_count || 0

  document.getElementById('donut-total').textContent    = total
  document.getElementById('legend-stl').textContent     = total > 0 ? `${stl} (${Math.round(stl/total*100)}%)` : '—'
  document.getElementById('legend-3mf').textContent     = total > 0 ? `${mf3} (${Math.round(mf3/total*100)}%)` : '—'
  document.getElementById('legend-impresos').textContent= total > 0 ? `${printed} (${Math.round(printed/total*100)}%)` : '—'

  if (window._distribucionChart) window._distribucionChart.destroy()
  window._distribucionChart = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: ['STL', '3MF', t('home.distribucion.printed')],
      datasets: [{
        data: [stl, mf3, printed],
        backgroundColor: [
          style.getPropertyValue('--chart-1').trim(),
          style.getPropertyValue('--chart-2').trim(),
          style.getPropertyValue('--chart-3').trim(),
        ],
        borderWidth: 0,
        hoverOffset: 4,
      }]
    },
    options: { responsive: false, cutout: '70%', plugins: { legend: { display: false }}}
  })
}

async function loadPendingList() {
  const models = await window.printari.getModels({ status: 'pending' })
  const countEl = document.getElementById('pendientes-count')
  if (countEl) countEl.textContent = `(${models.length})`
  const list = document.getElementById('pending-list')
  if (!list) return
  list.innerHTML = models.slice(0, 5).map(m => {
    const meta = safeParseJson(m.metadata)
    const dims = meta.dimensions ? `${meta.dimensions.x}×${meta.dimensions.y}×${meta.dimensions.z} mm` : ''
    return `
      <div class="pending-row" onclick="showModelPreview(${m.id})">
        ${m.thumbnail_path
          ? `<img class="pending-thumb" src="file://${escHtml(m.thumbnail_path)}" alt="" onerror="this.style.display='none'">`
          : `<div class="pending-thumb"></div>`}
        <div>
          <div class="pending-name">${escHtml(m.filename.replace(/\.(stl|3mf)$/i,''))}</div>
        </div>
        <span class="pending-dims">${dims}</span>
        <span class="pending-time">${meta.printTime || ''}</span>
        <span class="status-badge pending">${t('status.pending')}</span>
      </div>`
  }).join('')
}

async function loadUnclassified() {
  const data = await window.printari.getUnclassifiedCount()
  const total = (await window.printari.getStats()).total_models || 0
  const countEl = document.getElementById('unclassified-count')
  const pctEl = document.getElementById('unclassified-pct')
  if (countEl) countEl.textContent = data.count
  if (pctEl) pctEl.textContent = `${total > 0 ? Math.round(data.count / total * 100) : 0}% del total`
}

async function loadRecentCarousel() {
  const models = await window.printari.getModels({ sort: 'date_added' })
  const track = document.getElementById('recientes-track')
  if (!track) return
  track.innerHTML = models.slice(0, 12).map(m => `
    <div class="carousel-model-card" onclick="selectModel(${m.id}); setNavActive('models'); showModelsView()">
      ${m.thumbnail_path
        ? `<img src="file://${escHtml(m.thumbnail_path)}" alt="${escHtml(m.filename)}" loading="lazy" onerror="this.style.display='none'">`
        : `<div style="height:130px;background:var(--bg-tag)"></div>`}
      <div class="carousel-model-info">
        <div class="carousel-model-name">${escHtml(m.filename.replace(/\.(stl|3mf)$/i,''))}</div>
        <div class="carousel-model-date">${relativeDate(m.date_added)}</div>
      </div>
    </div>`).join('')

  const prev = document.getElementById('recientes-prev')
  const next = document.getElementById('recientes-next')
  prev?.addEventListener('click', () => track.scrollBy({ left: -220, behavior: 'smooth' }))
  next?.addEventListener('click', () => track.scrollBy({ left: 220, behavior: 'smooth' }))
}

async function loadMonthSummary(monthOffset = 0) {
  const [data, prev] = await Promise.all([
    window.printari.getMonthSummary(monthOffset),
    window.printari.getMonthSummary(monthOffset + 1),
  ])

  const trendHtml = (curr, prevVal) => {
    if (!prevVal || prevVal === 0) return ''
    const pct = Math.round(((curr - prevVal) / prevVal) * 100)
    const cls = pct > 0 ? 'trend-up' : pct < 0 ? 'trend-down' : 'trend-flat'
    return `<span class="trend-badge ${cls}">${pct >= 0 ? '+' : ''}${pct}% vs. mes anterior</span>`
  }

  const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val }
  const setHtml = (id, val) => { const el = document.getElementById(id); if (el) el.innerHTML = val }
  set('resumen-added', data.added ?? '—')
  set('resumen-hours', data.printHours || '—')
  set('resumen-filament', data.filamentKg ? `${data.filamentKg} kg` : '—')
  set('resumen-completed', data.completed ?? '—')
  setHtml('resumen-added-trend',    trendHtml(data.added, prev?.added))
  setHtml('resumen-hours-trend',    trendHtml(data.printHours, prev?.printHours))
  setHtml('resumen-filament-trend', trendHtml(data.filamentKg, prev?.filamentKg))
  setHtml('resumen-completed-trend',trendHtml(data.completed, prev?.completed))
}

/* ─── PRINT QUEUE WIDGET ─────────────────────────────────────────────────── */

let _queueDragSrcId = null

async function loadQueueWidget() {
  const [items, totalMinutes] = await Promise.all([
    window.printari.queueGet(),
    window.printari.queueTotalTime(),
  ])

  const badge = document.getElementById('queue-count-badge')
  if (badge) badge.textContent = items.length

  const totalEl = document.getElementById('queue-total-time')
  if (totalEl) totalEl.textContent = items.length > 0 && totalMinutes > 0 ? `≈ ${formatMinutes(totalMinutes)} en total` : ''

  const btnNext = document.getElementById('btn-open-next-bambu')
  if (btnNext) {
    btnNext.disabled = items.length === 0
    if (items.length > 0) {
      btnNext.onclick = () => window.printari.openWithDefaultApp(items[0].id).catch(console.error)
    }
  }

  const list  = document.getElementById('queue-list')
  const empty = document.getElementById('queue-empty')
  if (!list) return

  if (items.length === 0) {
    list.innerHTML = ''
    empty?.classList.remove('hidden')
    const btnBrowse = document.getElementById('btn-goto-models-queue')
    if (btnBrowse) btnBrowse.onclick = () => { setNavActive('models'); showModelsView() }
    return
  }
  empty?.classList.add('hidden')

  list.innerHTML = items.map(item => {
    const meta = safeParseJson(item.metadata)
    const escapedName = escHtml(item.filename.replace(/\.(stl|3mf)$/i, ''))
    const dims = meta.dimensions ? `${meta.dimensions.x}×${meta.dimensions.y}×${meta.dimensions.z} mm` : ''
    const timeStr = meta.printTimeMinutes ? `~${formatMinutes(meta.printTimeMinutes)}` : ''
    return `
    <li class="queue-row" data-queue-id="${item.queue_id}" data-model-id="${item.id}" draggable="true">
      <span class="queue-drag-handle" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" width="14" height="14">
          <circle cx="9" cy="5" r="1" fill="currentColor"/><circle cx="9" cy="12" r="1" fill="currentColor"/>
          <circle cx="9" cy="19" r="1" fill="currentColor"/><circle cx="15" cy="5" r="1" fill="currentColor"/>
          <circle cx="15" cy="12" r="1" fill="currentColor"/><circle cx="15" cy="19" r="1" fill="currentColor"/>
        </svg>
      </span>
      <span class="queue-pos">
        ${item.position === 0
          ? `<span class="queue-next-badge">SIGUIENTE</span>`
          : `<span class="queue-pos-number">${item.position + 1}</span>`}
      </span>
      ${item.thumbnail_path
        ? `<img class="queue-thumb" src="file://${escHtml(item.thumbnail_path)}" alt="${escapedName}" loading="lazy" onerror="this.style.opacity='0'">`
        : `<div class="queue-thumb"></div>`}
      <div class="queue-info">
        <div class="queue-name">${escapedName}</div>
        <div class="queue-meta">
          <span class="format-badge format-${item.filetype}">${item.filetype.toUpperCase()}</span>
          ${dims    ? `<span class="queue-dims">${dims}</span>` : ''}
          ${timeStr ? `<span class="queue-time">${timeStr}</span>` : ''}
        </div>
        <input class="queue-note-input" type="text" value="${escHtml(item.note || '')}"
               placeholder="Nota de impresión..." maxlength="200" data-queue-id="${item.queue_id}">
      </div>
      <div class="queue-actions">
        ${item.position !== 0
          ? `<button class="queue-btn queue-btn-promote" data-queue-id="${item.queue_id}" title="Marcar como siguiente" aria-label="Promover a siguiente">
               <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13"><polyline points="18 15 12 9 6 15"/></svg>
             </button>`
          : ''}
        <button class="queue-btn queue-btn-bambu" data-model-id="${item.id}" title="Abrir en Bambu Studio" aria-label="Abrir en Bambu Studio">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" width="13" height="13"><polygon points="5 3 19 12 5 21 5 3"/></svg>
        </button>
        <button class="queue-btn queue-btn-done" data-queue-id="${item.queue_id}" data-model-id="${item.id}" title="Marcar como impreso" aria-label="Marcar como impreso">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13"><polyline points="20 6 9 17 4 12"/></svg>
        </button>
        <button class="queue-btn queue-btn-remove" data-queue-id="${item.queue_id}" title="Quitar de la cola" aria-label="Quitar de la cola">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>
    </li>`
  }).join('')

  _bindQueueEvents(list)
}

function _bindQueueEvents(list) {
  list.querySelectorAll('.queue-row').forEach(row => {
    // Click on name/thumb opens preview popup
    row.querySelector('.queue-name')?.addEventListener('click', () => {
      showModelPreview(Number(row.dataset.modelId))
    })
    row.querySelector('.queue-thumb')?.addEventListener('click', () => {
      showModelPreview(Number(row.dataset.modelId))
    })

    row.addEventListener('dragstart', e => {
      _queueDragSrcId = row.dataset.queueId
      row.classList.add('dragging')
      e.dataTransfer.effectAllowed = 'move'
    })
    row.addEventListener('dragend', () => {
      row.classList.remove('dragging')
      list.querySelectorAll('.queue-row').forEach(r => r.classList.remove('drag-over'))
    })
    row.addEventListener('dragover', e => {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      list.querySelectorAll('.queue-row').forEach(r => r.classList.remove('drag-over'))
      row.classList.add('drag-over')
    })
    row.addEventListener('drop', async e => {
      e.preventDefault()
      if (_queueDragSrcId === row.dataset.queueId) return
      const rows = [...list.querySelectorAll('.queue-row')]
      const srcRow = rows.find(r => r.dataset.queueId === _queueDragSrcId)
      if (!srcRow) return
      row.parentNode.insertBefore(srcRow, row)
      const newOrder = [...list.querySelectorAll('.queue-row')].map((r, i) => ({ queueId: Number(r.dataset.queueId), position: i }))
      await window.printari.queueReorder(newOrder)
      await loadQueueWidget()
    })
  })

  list.querySelectorAll('.queue-btn-promote').forEach(btn => {
    btn.addEventListener('click', async () => {
      await window.printari.queuePromote(Number(btn.dataset.queueId))
      await loadQueueWidget()
    })
  })

  list.querySelectorAll('.queue-btn-bambu').forEach(btn => {
    btn.addEventListener('click', () => {
      window.printari.openWithDefaultApp(Number(btn.dataset.modelId)).catch(console.error)
    })
  })

  list.querySelectorAll('.queue-btn-done').forEach(btn => {
    btn.addEventListener('click', async () => {
      const row = btn.closest('.queue-row')
      row.classList.add('animating-done')
      await new Promise(r => setTimeout(r, 370))
      await window.printari.queueMarkPrinted(Number(btn.dataset.queueId), Number(btn.dataset.modelId))
      await loadQueueWidget()
      await loadKPIs()
    })
  })

  list.querySelectorAll('.queue-btn-remove').forEach(btn => {
    btn.addEventListener('click', async () => {
      const row = btn.closest('.queue-row')
      row.classList.add('animating-done')
      await new Promise(r => setTimeout(r, 370))
      await window.printari.queueRemove(Number(btn.dataset.queueId))
      await loadQueueWidget()
    })
  })

  list.querySelectorAll('.queue-note-input').forEach(input => {
    let _saved = input.value
    input.addEventListener('blur', async () => {
      if (input.value === _saved) return
      await window.printari.queueUpdateNote(Number(input.dataset.queueId), input.value)
      _saved = input.value
    })
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') input.blur()
      if (e.key === 'Escape') { input.value = _saved; input.blur() }
    })
  })
}

async function addModelToQueue(modelId) {
  await window.printari.queueAdd(modelId, '')
  state.queueIds.add(modelId)
  showToast(t('home.queue.added'), 'success')
  // Update card button state without full re-render
  const card = document.querySelector(`.model-card[data-id="${modelId}"] .card-queue-btn`)
  if (card) {
    card.classList.add('in-queue')
    card.title = t('home.queue.inQueue')
    card.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg><svg class="queue-check" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg>`
  }
  if (state.currentPage === 'home') await loadQueueWidget()
}

function formatMinutes(mins) {
  if (!mins || mins <= 0) return '—'
  const h = Math.floor(mins / 60)
  const m = mins % 60
  if (h === 0) return `${m}m`
  if (m === 0) return `${h}h`
  return `${h}h ${m}m`
}

function safeParseJson(str) {
  try { return JSON.parse(str || '{}') } catch { return {} }
}

/* ─── Model preview popup ────────────────────────────────────────────────── */

async function showModelPreview(modelId) {
  const model = state.models.find(m => m.id === modelId) || await window.printari.getModel(modelId)
  if (!model) return
  const meta = safeParseJson(model.metadata)
  const inQueue = state.queueIds.has(modelId)

  // Thumbnail
  const thumb = document.getElementById('preview-thumb')
  const placeholder = document.getElementById('preview-thumb-placeholder')
  if (model.thumbnail_path) {
    thumb.src = `file://${escHtml(model.thumbnail_path)}`
    thumb.style.display = ''
    placeholder?.classList.add('hidden')
  } else {
    thumb.style.display = 'none'
    if (placeholder) {
      placeholder.classList.remove('hidden')
      placeholder.textContent = model.filetype === '3mf' ? '📦' : '🔷'
    }
  }

  // Name
  document.getElementById('preview-name').textContent = model.filename.replace(/\.(stl|3mf)$/i, '')

  // Meta grid
  const rows = []
  const folder = model.filepath ? model.filepath.replace(/[/\\][^/\\]+$/, '').replace(/.*[/\\]/, '~/…/') : '—'
  rows.push([t('detail.folder'), model.filepath ? model.filepath.replace(/[/\\][^/\\]+$/, '') : '—'])
  rows.push([t('detail.size'), formatSize(model.filesize || 0)])
  if (model.filament) rows.push([t('detail.filament'), model.filament])
  if (model.print_weight) rows.push([t('detail.estimatedWeight'), model.print_weight])
  if (meta.dimensions) rows.push([t('detail.dimensions'), `${meta.dimensions.x}×${meta.dimensions.y}×${meta.dimensions.z} mm`])
  if (model.print_time) rows.push([t('detail.estimatedTime'), model.print_time])

  document.getElementById('preview-meta').innerHTML = rows.map(([label, value]) =>
    `<span class="pmeta-label">${escHtml(label)}</span><span class="pmeta-value" title="${escHtml(String(value))}">${escHtml(String(value))}</span>`
  ).join('')

  // Queue button
  const queueBtn = document.getElementById('btn-preview-queue')
  const queueLabel = document.getElementById('preview-queue-label')
  if (inQueue) {
    queueBtn.classList.add('in-queue')
    queueBtn.disabled = true
    queueLabel.textContent = t('home.queue.inQueue')
  } else {
    queueBtn.classList.remove('in-queue')
    queueBtn.disabled = false
    queueLabel.textContent = t('home.queue.addToQueue')
  }

  // Wire buttons (replace listeners)
  const printBtn = document.getElementById('btn-preview-print')
  const newPrintBtn = printBtn.cloneNode(true)
  printBtn.replaceWith(newPrintBtn)
  newPrintBtn.querySelector('span').textContent = t('detail.printAgain')
  newPrintBtn.addEventListener('click', async () => {
    try { await window.printari.openWithDefaultApp(modelId) }
    catch (err) { showToast(err.message || t('errors.generic'), 'error') }
  })

  const newQueueBtn = queueBtn.cloneNode(true)
  queueBtn.replaceWith(newQueueBtn)
  newQueueBtn.querySelector('#preview-queue-label').textContent = inQueue ? t('home.queue.inQueue') : t('home.queue.addToQueue')
  if (!inQueue) {
    newQueueBtn.addEventListener('click', async () => {
      await addModelToQueue(modelId)
      newQueueBtn.classList.add('in-queue')
      newQueueBtn.disabled = true
      newQueueBtn.querySelector('#preview-queue-label').textContent = t('home.queue.inQueue')
    })
  }

  // Show modal
  const modal = document.getElementById('model-preview-modal')
  modal.classList.remove('hidden')

  // Close handlers
  const closeBtn = document.getElementById('btn-preview-close')
  const closeModal = () => modal.classList.add('hidden')
  closeBtn.onclick = closeModal
  modal.onclick = (e) => { if (e.target === modal) closeModal() }
}

/* ─── Init ───────────────────────────────────────────────────────────────── */

async function init() {
  // Load translations
  const { translations, lang } = await window.printari.getTranslations()
  state.tr = translations
  state.lang = lang
  applyTranslations()

  // Load config
  state.config = await window.printari.getConfig()

  // Apply theme (por defecto sigue el SO)
  applyTheme(state.config.theme || 'system')

  // Seguir el tema del SO en vivo cuando el modo es "system"
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (state.theme === 'system') applyTheme('system')
  })

  // Sort dropdown i18n (after translations loaded)
  document.querySelectorAll('[data-sort]').forEach(item => {
    const map = { date_added: 'filters.sortDate', name: 'filters.sortName', size: 'filters.sortSize' }
    item.textContent = t(map[item.dataset.sort] || 'filters.dateAdded')
  })
  document.querySelectorAll('[data-filter-type]').forEach(item => {
    if (!item.dataset.filterType) item.textContent = `— ${t('filters.allModels')} —`
  })

  // Init UI components
  initNav()
  initSearch()
  initFilterBar()
  initSettings()
  initBulkSelection()
  initIpcEvents()

  // Show wizard or main UI
  if (!state.config.watchFolder) {
    showWizard()
  } else {
    showMainUI()
    await loadAll()
    renderGrid()
    window.printari.regenerateThumbnails?.()  // regenera thumbs 3MF que falten (background; onFileAdded refresca cada card)
  }
}

init().catch(console.error)
