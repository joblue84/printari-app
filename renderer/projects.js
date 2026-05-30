/* ── Projects Section ──────────────────────────────────────────────────────
   Toda la lógica de la sección Proyectos.
   Expone window.ProjectsSection.{init, refresh, openAddToProjectModal}
──────────────────────────────────────────────────────────────────────────── */
;(function () {
  'use strict'

  const PJ = {
    projects: [],
    selectedId: null,
    filter: 'all',  // all | active | completed | archived
    detailEditing: false
  }

  const STATUS_OPTIONS = ['planning', 'in_progress', 'paused', 'completed', 'archived']

  // ── helpers ──────────────────────────────────────────────────────────────

  function tt(key, vars) { return (window.t || (k => k))(key, vars) }
  function esc(s) { return (window.escHtml || (x => x))(s) }
  function showToast(msg, type = 'success') { (window.showToast || console.log)(msg, type) }

  function statusLabel(s) { return tt(`projects.status.${s}`) || s }

  function progressPct(p) {
    if (!p.qty_needed) return 0
    return Math.round((p.qty_printed / p.qty_needed) * 100)
  }

  function formatTargetDate(dateStr) {
    if (!dateStr) return ''
    try {
      const d = new Date(dateStr)
      const now = new Date()
      const diff = Math.round((d - now) / 86400000)
      const formatted = d.toLocaleDateString(document.documentElement.lang === 'en' ? 'en-US' : 'es-ES', { day: 'numeric', month: 'short', year: 'numeric' })
      if (diff < 0) return `<span class="pj-date-overdue">${formatted}</span>`
      if (diff === 0) return `<span class="pj-date-today">${formatted}</span>`
      if (diff <= 7) return `<span class="pj-date-soon">${formatted}</span>`
      return formatted
    } catch { return dateStr }
  }

  function formatTimeMin(mins) {
    if (!mins) return '—'
    const h = Math.floor(mins / 60)
    const m = mins % 60
    return h > 0 ? `${h}h ${m}m` : `${m}m`
  }

  function modelMeta(m) {
    try { return JSON.parse(m.metadata || '{}') } catch { return {} }
  }

  // ── Init ─────────────────────────────────────────────────────────────────

  async function init() {
    await loadProjects()
    renderTopbar()
    renderGrid()
    renderDetailEmpty()
    bindEvents()
  }

  async function refresh() {
    await loadProjects()
    renderGrid()
    if (PJ.selectedId) renderDetail(PJ.selectedId)
  }

  async function loadProjects() {
    try { PJ.projects = await window.printari.projects.getAll() }
    catch (e) { console.error('loadProjects', e); PJ.projects = [] }
  }

  // ── Topbar ───────────────────────────────────────────────────────────────

  function renderTopbar() {
    const tb = document.getElementById('projects-topbar')
    if (!tb) return
    tb.innerHTML = `
      <div class="pj-topbar-left">
        <h2 class="pj-page-title">${tt('projects.title')}</h2>
        <div class="pj-filter-tabs">
          <button class="pj-filter-tab ${PJ.filter === 'all' ? 'active' : ''}" data-filter="all">${tt('projects.filterAll')}</button>
          <button class="pj-filter-tab ${PJ.filter === 'active' ? 'active' : ''}" data-filter="active">${tt('projects.filterActive')}</button>
          <button class="pj-filter-tab ${PJ.filter === 'completed' ? 'active' : ''}" data-filter="completed">${tt('projects.filterCompleted')}</button>
          <button class="pj-filter-tab ${PJ.filter === 'archived' ? 'active' : ''}" data-filter="archived">${tt('projects.filterArchived')}</button>
        </div>
      </div>
      <button class="pj-btn-primary" id="pj-btn-new">${tt('projects.newProject')}</button>
    `
  }

  function bindEvents() {
    document.getElementById('projects-topbar')?.addEventListener('click', (e) => {
      const tab = e.target.closest('.pj-filter-tab')
      if (tab) {
        PJ.filter = tab.dataset.filter
        renderTopbar()
        bindEvents()
        renderGrid()
        return
      }
      if (e.target.id === 'pj-btn-new' || e.target.closest('#pj-btn-new')) openCreateModal()
    })
  }

  // ── Grid ────────────────────────────────────────────────────────────────

  function filteredProjects() {
    return PJ.projects.filter(p => {
      if (PJ.filter === 'all') return p.status !== 'archived'
      if (PJ.filter === 'active') return p.status === 'planning' || p.status === 'in_progress' || p.status === 'paused'
      if (PJ.filter === 'completed') return p.status === 'completed'
      if (PJ.filter === 'archived') return p.status === 'archived'
      return true
    })
  }

  function renderGrid() {
    const grid = document.getElementById('projects-grid')
    if (!grid) return
    const list = filteredProjects()

    if (!list.length) {
      grid.innerHTML = `
        <div class="pj-empty-state">
          <svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>
          <h3>${tt('projects.noProjects')}</h3>
          <p>${tt('projects.noProjectsHint')}</p>
          <button class="pj-btn-primary" id="pj-btn-new-empty">${tt('projects.createFirst')}</button>
        </div>
      `
      grid.querySelector('#pj-btn-new-empty')?.addEventListener('click', openCreateModal)
      return
    }

    grid.innerHTML = list.map(p => {
      const pct = progressPct(p)
      const isArchived = p.status === 'archived'
      return `
        <div class="pj-card ${isArchived ? 'is-archived' : ''}" data-id="${p.id}" style="--pj-color:${esc(p.color || '#7c3aed')}">
          <div class="pj-card-head">
            <span class="pj-card-status pj-status-${p.status}">${esc(statusLabel(p.status))}</span>
            ${p.target_date ? `<span class="pj-card-date">${formatTargetDate(p.target_date)}</span>` : ''}
          </div>
          <h3 class="pj-card-name">${esc(p.name)}</h3>
          ${p.description ? `<p class="pj-card-desc">${esc(p.description)}</p>` : ''}
          <div class="pj-card-progress">
            <div class="pj-progress-bar"><div class="pj-progress-fill" style="width:${pct}%"></div></div>
            <div class="pj-progress-meta">
              <span>${tt('projects.progress', { printed: p.qty_printed, needed: p.qty_needed })}</span>
              <span>${pct}%</span>
            </div>
          </div>
          <div class="pj-card-foot">
            <span>${tt('projects.modelsCount_' + (p.models_count === 1 ? 'one' : 'other'), { n: p.models_count })}</span>
          </div>
        </div>
      `
    }).join('')

    grid.querySelectorAll('.pj-card').forEach(c => {
      c.addEventListener('click', () => selectProject(parseInt(c.dataset.id, 10)))
    })

    if (PJ.selectedId) {
      const card = grid.querySelector(`.pj-card[data-id="${PJ.selectedId}"]`)
      card?.classList.add('is-selected')
    }
  }

  // ── Detail ─────────────────────────────────────────────────────────────

  async function selectProject(id) {
    PJ.selectedId = id
    document.querySelectorAll('#projects-grid .pj-card').forEach(c => {
      c.classList.toggle('is-selected', parseInt(c.dataset.id, 10) === id)
    })
    await renderDetail(id)
  }

  function renderDetailEmpty() {
    const panel = document.getElementById('project-detail-panel')
    if (!panel) return
    panel.innerHTML = `
      <div class="pj-detail-empty">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/></svg>
        <p>${tt('detail.empty')}</p>
      </div>
    `
  }

  async function renderDetail(id) {
    const panel = document.getElementById('project-detail-panel')
    if (!panel) return
    const project = await window.printari.projects.getById(id)
    if (!project) { renderDetailEmpty(); return }

    // calc totales del proyecto
    let totalMin = 0, totalGr = 0
    for (const m of project.models) {
      const meta = modelMeta(m)
      const remaining = Math.max(0, m.quantity_needed - m.quantity_printed)
      if (meta.printTimeMinutes) totalMin += meta.printTimeMinutes * remaining
      if (meta.totalWeightG) totalGr += meta.totalWeightG * remaining
    }
    const qtyNeeded  = project.models.reduce((a, m) => a + m.quantity_needed, 0)
    const qtyPrinted = project.models.reduce((a, m) => a + m.quantity_printed, 0)
    const pct = qtyNeeded ? Math.round((qtyPrinted / qtyNeeded) * 100) : 0

    panel.innerHTML = `
      <div class="pj-detail-head" style="--pj-color:${esc(project.color || '#7c3aed')}">
        <div class="pj-detail-status-row">
          <span class="pj-detail-color-dot"></span>
          <select id="pj-status-select" class="pj-status-select">
            ${STATUS_OPTIONS.map(s => `<option value="${s}" ${project.status === s ? 'selected' : ''}>${esc(statusLabel(s))}</option>`).join('')}
          </select>
          <div class="pj-detail-actions">
            <button class="pj-icon-btn" id="pj-btn-edit" title="${tt('projects.save')}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></button>
            <button class="pj-icon-btn pj-icon-btn-danger" id="pj-btn-delete" title="${tt('projects.delete')}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-2 14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg></button>
          </div>
        </div>
        <h2 class="pj-detail-name">${esc(project.name)}</h2>
        ${project.description ? `<p class="pj-detail-desc">${esc(project.description)}</p>` : ''}
        ${project.target_date ? `<div class="pj-detail-target">📅 ${formatTargetDate(project.target_date)}</div>` : ''}
      </div>

      <div class="pj-detail-stats">
        <div class="pj-stat">
          <span class="pj-stat-label">${tt('projects.qtyPrinted')} / ${tt('projects.qtyNeeded')}</span>
          <span class="pj-stat-value">${qtyPrinted} / ${qtyNeeded}</span>
        </div>
        <div class="pj-stat">
          <span class="pj-stat-label">${tt('projects.progressPct', { pct })}</span>
          <div class="pj-progress-bar pj-progress-bar-lg"><div class="pj-progress-fill" style="width:${pct}%"></div></div>
        </div>
        <div class="pj-stat">
          <span class="pj-stat-label">${tt('projects.totalTime')}</span>
          <span class="pj-stat-value">${formatTimeMin(totalMin)}</span>
        </div>
        <div class="pj-stat">
          <span class="pj-stat-label">${tt('projects.totalWeight')}</span>
          <span class="pj-stat-value">${totalGr ? totalGr.toFixed(0) + ' g' : '—'}</span>
        </div>
      </div>

      <div class="pj-detail-models-head">
        <h3>${tt('nav.models')}</h3>
        <div class="pj-detail-models-actions">
          <button class="pj-btn-secondary" id="pj-btn-queue-all">${tt('projects.addAllToQueue')}</button>
          <button class="pj-btn-primary" id="pj-btn-add-models">${tt('projects.addModels')}</button>
        </div>
      </div>

      <div class="pj-detail-models">
        ${project.models.length ? project.models.map(m => renderProjectModel(m, project.id)).join('') : `
          <div class="pj-empty-state pj-empty-state-sm"><p>${tt('projects.noModels')}</p></div>
        `}
      </div>
    `

    bindDetailEvents(project)
  }

  function renderProjectModel(m, projectId) {
    const remaining = Math.max(0, m.quantity_needed - m.quantity_printed)
    const done = m.quantity_printed >= m.quantity_needed
    return `
      <div class="pj-model-row ${done ? 'is-done' : ''}" data-model-id="${m.id}">
        ${m.thumbnail_path
          ? `<img class="pj-model-thumb" src="file://${esc(m.thumbnail_path)}" alt="">`
          : `<div class="pj-model-thumb pj-model-thumb-empty">${m.filetype === '3mf' ? '📦' : '🔷'}</div>`}
        <div class="pj-model-info">
          <div class="pj-model-name">${esc(m.filename)}</div>
          <div class="pj-model-meta">
            ${m.print_time ? `<span>⏱ ${esc(m.print_time)}</span>` : ''}
            ${m.print_weight ? `<span>⚖ ${esc(m.print_weight)}</span>` : ''}
          </div>
        </div>
        <div class="pj-model-qty">
          <button class="pj-qty-btn" data-action="dec" ${m.quantity_printed <= 0 ? 'disabled' : ''}>−</button>
          <div class="pj-qty-display">
            <span class="pj-qty-current">${m.quantity_printed}</span>
            <span class="pj-qty-sep">/</span>
            <span class="pj-qty-needed" contenteditable="true" data-orig="${m.quantity_needed}">${m.quantity_needed}</span>
          </div>
          <button class="pj-qty-btn pj-qty-btn-plus" data-action="inc" ${done ? 'disabled' : ''}>+</button>
        </div>
        <button class="pj-icon-btn pj-icon-btn-sm" data-action="remove" title="${tt('projects.removeFromProject')}">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>
    `
  }

  function bindDetailEvents(project) {
    const panel = document.getElementById('project-detail-panel')
    if (!panel) return

    panel.querySelector('#pj-status-select')?.addEventListener('change', async (e) => {
      const updated = await window.printari.projects.update(project.id, { status: e.target.value })
      await loadProjects()
      renderGrid()
      if (updated) renderDetail(project.id)
    })

    panel.querySelector('#pj-btn-edit')?.addEventListener('click', () => openEditModal(project))
    panel.querySelector('#pj-btn-delete')?.addEventListener('click', () => confirmDelete(project))
    panel.querySelector('#pj-btn-add-models')?.addEventListener('click', () => openAddModelsModal(project.id))
    panel.querySelector('#pj-btn-queue-all')?.addEventListener('click', () => queueAllPending(project))

    panel.querySelectorAll('.pj-model-row').forEach(row => {
      const modelId = parseInt(row.dataset.modelId, 10)

      row.querySelector('[data-action="inc"]')?.addEventListener('click', async () => {
        await window.printari.projects.incrementPrinted(project.id, modelId, 1)
        await refresh()
      })
      row.querySelector('[data-action="dec"]')?.addEventListener('click', async () => {
        await window.printari.projects.incrementPrinted(project.id, modelId, -1)
        await refresh()
      })
      row.querySelector('[data-action="remove"]')?.addEventListener('click', async () => {
        await window.printari.projects.removeModel(project.id, modelId)
        showToast(tt('projects.removed'))
        await refresh()
      })

      const qtyEl = row.querySelector('.pj-qty-needed')
      qtyEl?.addEventListener('blur', async () => {
        const n = parseInt(qtyEl.textContent.trim(), 10)
        const orig = parseInt(qtyEl.dataset.orig, 10)
        if (isNaN(n) || n < 1 || n === orig) { qtyEl.textContent = orig; return }
        await window.printari.projects.updateModel(project.id, modelId, { quantity_needed: n })
        await refresh()
      })
      qtyEl?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); qtyEl.blur() }
      })
    })
  }

  async function queueAllPending(project) {
    const pending = project.models.filter(m => m.quantity_printed < m.quantity_needed)
    if (!pending.length) return
    const ids = pending.map(m => m.id)
    try {
      await window.printari.bulkQueueAdd(ids)
      showToast(tt('projects.queuedAll'))
    } catch (e) { console.error(e) }
  }

  // ── Modals ─────────────────────────────────────────────────────────────

  function openCreateModal() {
    openProjectModal({ mode: 'create' })
  }

  function openEditModal(project) {
    openProjectModal({ mode: 'edit', project })
  }

  function openProjectModal({ mode, project = {}, onCreated = null }) {
    const overlay = document.getElementById('project-form-modal')
    if (!overlay) return
    const isEdit = mode === 'edit'
    overlay.innerHTML = `
      <div class="modal-card pj-form-card">
        <div class="modal-header">
          <h3>${isEdit ? esc(project.name) : tt('projects.newProject')}</h3>
          <button class="modal-close" data-close>✕</button>
        </div>
        <form id="pj-form" onsubmit="return false">
          <label class="pj-form-label">${tt('projects.name')}</label>
          <input type="text" id="pj-form-name" class="pj-form-input" value="${esc(project.name || '')}" placeholder="${tt('projects.namePh')}" required maxlength="120">
          <label class="pj-form-label">${tt('projects.description')}</label>
          <textarea id="pj-form-desc" class="pj-form-input" rows="2" placeholder="${tt('projects.descriptionPh')}" maxlength="1000">${esc(project.description || '')}</textarea>
          <div class="pj-form-row">
            <div class="pj-form-col">
              <label class="pj-form-label">${tt('detail.status')}</label>
              <select id="pj-form-status" class="pj-form-input">
                ${STATUS_OPTIONS.map(s => `<option value="${s}" ${(project.status || 'planning') === s ? 'selected' : ''}>${esc(statusLabel(s))}</option>`).join('')}
              </select>
            </div>
            <div class="pj-form-col">
              <label class="pj-form-label">${tt('projects.targetDate')}</label>
              <input type="date" id="pj-form-date" class="pj-form-input" value="${esc(project.target_date || '')}">
            </div>
          </div>
          <div class="pj-form-foot">
            <button type="button" class="pj-btn-secondary" data-close>${tt('projects.cancel')}</button>
            <button type="submit" class="pj-btn-primary" id="pj-form-submit">${isEdit ? tt('projects.save') : tt('projects.create')}</button>
          </div>
        </form>
      </div>
    `
    overlay.classList.remove('hidden')

    overlay.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => overlay.classList.add('hidden')))
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.classList.add('hidden') })

    overlay.querySelector('#pj-form').addEventListener('submit', async (e) => {
      e.preventDefault()
      const data = {
        name: overlay.querySelector('#pj-form-name').value.trim(),
        description: overlay.querySelector('#pj-form-desc').value.trim(),
        status: overlay.querySelector('#pj-form-status').value,
        target_date: overlay.querySelector('#pj-form-date').value || null
      }
      if (!data.name) return
      try {
        if (isEdit) {
          await window.printari.projects.update(project.id, data)
        } else {
          const created = await window.printari.projects.create(data)
          PJ.selectedId = created.id
          if (typeof onCreated === 'function') {
            overlay.classList.add('hidden')
            await onCreated(created)
            return
          }
        }
        overlay.classList.add('hidden')
        await refresh()
      } catch (err) {
        console.error(err)
        showToast(err.message, 'error')
      }
    })

    setTimeout(() => overlay.querySelector('#pj-form-name')?.focus(), 50)
  }

  async function confirmDelete(project) {
    if (!confirm(tt('projects.deleteConfirm'))) return
    await window.printari.projects.delete(project.id)
    PJ.selectedId = null
    await loadProjects()
    renderGrid()
    renderDetailEmpty()
  }

  function openAddModelsModal(projectId) {
    const overlay = document.getElementById('project-add-models-modal')
    if (!overlay) return
    const projectModelIds = new Set()
    let currentModels = []
    let searchToken = 0   // anti-race para fetches concurrentes

    overlay.innerHTML = `
      <div class="modal-card pj-add-models-card">
        <div class="modal-header">
          <h3>${tt('projects.addModelsTitle')}</h3>
          <button class="modal-close" data-close>✕</button>
        </div>
        <input type="text" class="pj-form-input pj-search-input" id="pj-add-search" placeholder="${tt('projects.addModelsSearch')}">
        <div class="pj-add-models-list" id="pj-add-models-list"></div>
        <div class="pj-form-foot">
          <button type="button" class="pj-btn-secondary" data-close>${tt('projects.cancel')}</button>
        </div>
      </div>
    `
    overlay.classList.remove('hidden')

    const list = overlay.querySelector('#pj-add-models-list')
    const searchInput = overlay.querySelector('#pj-add-search')

    // Carga inicial: modelos ya en proyecto + primer batch de modelos
    Promise.all([
      window.printari.projects.getById(projectId),
      window.printari.getModels({ sort: 'date_added' })
    ]).then(([p, models]) => {
      p.models.forEach(m => projectModelIds.add(m.id))
      currentModels = models || []
      renderList()
    })

    // Búsqueda con debounce → vuelve a pedir al backend (usa FTS5 si hay query)
    let debounceTimer = null
    searchInput.addEventListener('input', () => {
      clearTimeout(debounceTimer)
      debounceTimer = setTimeout(async () => {
        const q = searchInput.value.trim()
        const token = ++searchToken
        const filters = q ? { search: q } : { sort: 'date_added' }
        try {
          const models = await window.printari.getModels(filters)
          if (token !== searchToken) return  // llegó tarde: hay otro fetch más reciente
          currentModels = models || []
          renderList()
        } catch (_) {}
      }, 200)
    })

    function renderList() {
      if (!currentModels.length) {
        list.innerHTML = `<div class="pj-empty-state pj-empty-state-sm"><p>${tt('grid.noModels')}</p></div>`
        return
      }
      list.innerHTML = currentModels.slice(0, 200).map(m => {
        const inProject = projectModelIds.has(m.id)
        return `
          <div class="pj-add-row ${inProject ? 'is-in' : ''}" data-id="${m.id}">
            ${m.thumbnail_path
              ? `<img class="pj-add-thumb" src="file://${esc(m.thumbnail_path)}" alt="">`
              : `<div class="pj-add-thumb pj-add-thumb-empty">${m.filetype === '3mf' ? '📦' : '🔷'}</div>`}
            <div class="pj-add-info">
              <div class="pj-add-name">${esc(m.filename)}</div>
              ${m.print_time ? `<div class="pj-add-meta">${esc(m.print_time)}</div>` : ''}
            </div>
            <input type="number" min="1" max="999" value="1" class="pj-add-qty" ${inProject ? 'disabled' : ''}>
            <button class="pj-btn-secondary pj-add-btn" ${inProject ? 'disabled' : ''}>
              ${inProject ? tt('projects.alreadyInProject') : '+'}
            </button>
          </div>
        `
      }).join('')

      list.querySelectorAll('.pj-add-row').forEach(row => {
        const id = parseInt(row.dataset.id, 10)
        row.querySelector('.pj-add-btn')?.addEventListener('click', async () => {
          const qty = parseInt(row.querySelector('.pj-add-qty').value, 10) || 1
          await window.printari.projects.addModel(projectId, id, { quantity_needed: qty })
          projectModelIds.add(id)
          row.classList.add('is-in')
          row.querySelector('.pj-add-qty').disabled = true
          const btn = row.querySelector('.pj-add-btn')
          btn.disabled = true
          btn.textContent = tt('projects.alreadyInProject')
          showToast(tt('projects.added'))
          refresh()
        })
      })
    }

    searchInput.addEventListener('input', renderList)
    overlay.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => overlay.classList.add('hidden')))
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.classList.add('hidden') })
    setTimeout(() => searchInput?.focus(), 50)
  }

  // ── "Add to project" desde panel detalle de modelo ─────────────────────

  async function openAddToProjectModal(modelId) {
    const overlay = document.getElementById('project-add-to-modal')
    if (!overlay) return
    let projects = []
    try { projects = await window.printari.projects.getAll() } catch {}
    const active = projects.filter(p => p.status !== 'archived')
    let alreadyIn = []
    try { alreadyIn = await window.printari.projects.forModel(modelId) } catch {}
    const alreadyIds = new Set(alreadyIn.map(p => p.id))

    overlay.innerHTML = `
      <div class="modal-card pj-add-to-card">
        <div class="modal-header">
          <h3>${tt('projects.addToProjectTitle')}</h3>
          <button class="modal-close" data-close>✕</button>
        </div>
        ${active.length ? `
          <div class="pj-add-to-list">
            ${active.map(p => `
              <button class="pj-add-to-item ${alreadyIds.has(p.id) ? 'is-in' : ''}" data-id="${p.id}" ${alreadyIds.has(p.id) ? 'disabled' : ''}>
                <span class="pj-add-to-dot" style="background:${esc(p.color)}"></span>
                <span class="pj-add-to-name">${esc(p.name)}</span>
                <span class="pj-add-to-status">${alreadyIds.has(p.id) ? tt('projects.alreadyInProject') : esc(statusLabel(p.status))}</span>
              </button>
            `).join('')}
          </div>
        ` : `
          <div class="pj-empty-state pj-empty-state-sm"><p>${tt('projects.noProjectsAvailable')}</p></div>
        `}
        <div class="pj-form-foot">
          <button type="button" class="pj-btn-secondary" data-close>${tt('projects.cancel')}</button>
          <button type="button" class="pj-btn-primary" id="pj-add-to-new">${tt('projects.newProject')}</button>
        </div>
      </div>
    `
    overlay.classList.remove('hidden')

    overlay.querySelectorAll('.pj-add-to-item:not([disabled])').forEach(b => {
      b.addEventListener('click', async () => {
        const pid = parseInt(b.dataset.id, 10)
        await window.printari.projects.addModel(pid, modelId, { quantity_needed: 1 })
        showToast(tt('projects.added'))
        overlay.classList.add('hidden')
        window.refreshDetailProjects?.(modelId)
        // Si la sección está abierta, refrescar
        if (window.ProjectsSection && document.getElementById('page-projects')?.classList.contains('hidden') === false) {
          refresh()
        }
      })
    })

    overlay.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => overlay.classList.add('hidden')))
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.classList.add('hidden') })

    overlay.querySelector('#pj-add-to-new')?.addEventListener('click', () => {
      overlay.classList.add('hidden')
      openProjectModal({ mode: 'create', onCreated: async (proj) => {
        await window.printari.projects.addModel(proj.id, modelId, { quantity_needed: 1 })
        showToast(tt('projects.added'))
        window.refreshDetailProjects?.(modelId)
        if (document.getElementById('page-projects')?.classList.contains('hidden') === false) refresh()
      }})
    })
  }

  // Marca un proyecto como seleccionado; showProjectsView()→init() renderiza su detalle
  function openProject(id) { PJ.selectedId = id }

  window.ProjectsSection = { init, refresh, openAddToProjectModal, openProject }
})()
