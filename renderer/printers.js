/* ── Printers Section ──────────────────────────────────────────────────────
   Toda la lógica de la sección Impresoras.
   Expone window.PrintersSection.init() que se llama desde app.js.
──────────────────────────────────────────────────────────────────────────── */
;(function () {
  'use strict'

  const PS = {
    printers: [],
    selectedId: null,
    catalogItems: [],
  }

  // ── Init ──────────────────────────────────────────────────────────────────

  async function init() {
    await loadPrinters()
    renderGrid()
    renderDetailEmpty()
    initTopbar()
  }

  async function loadPrinters() {
    try { PS.printers = await window.printari.printers.getAll() }
    catch (e) { console.error('loadPrinters', e); PS.printers = [] }
  }

  // ── Topbar ─────────────────────────────────────────────────────────────────

  function initTopbar() {
    document.getElementById('btn-add-printer')?.addEventListener('click', openAddModal)
  }

  function hideSidebarSubnav() {}

  // ── Grid ──────────────────────────────────────────────────────────────────

  function renderGrid() {
    const grid = document.getElementById('printers-grid')
    if (!grid) return

    const count = document.getElementById('printers-tab-count')
    if (count) count.textContent = PS.printers.length

    if (!PS.printers.length) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column:1/-1">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/></svg>
          <h3>Sin impresoras</h3>
          <p>Añade tu primera impresora desde el catálogo o manualmente.</p>
        </div>`
      return
    }

    grid.innerHTML = PS.printers.map(p => renderCard(p)).join('')
    grid.querySelectorAll('.printer-card').forEach(card => {
      const id = parseInt(card.dataset.id)
      card.addEventListener('click', e => {
        if (e.target.closest('.btn-printer-fav') || e.target.closest('.btn-printer-menu')) return
        selectPrinter(id)
      })
      card.querySelector('.btn-printer-fav')?.addEventListener('click', () => toggleFav(id))
      card.querySelector('.btn-printer-menu')?.addEventListener('click', e => {
        e.stopPropagation()
        openCtxMenu(id, e.currentTarget)
      })
    })
  }

  function renderCard(p) {
    const mats = _parseJson(p.compatible_materials, [])
    const vol = (p.volume_x && p.volume_y && p.volume_z)
      ? `${p.volume_x} × ${p.volume_y} × ${p.volume_z} mm` : '—'
    const isSelected = p.id === PS.selectedId

    return `<div class="printer-card ${isSelected ? 'selected' : ''}" data-id="${p.id}">
      <div class="printer-card-img-wrap">
        ${p.custom_image_path
          ? `<img class="printer-card-img" src="${fileUrl(p.custom_image_path)}" alt="">`
          : `<div class="printer-card-img-placeholder">
               <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/><line x1="12" y1="12" x2="12" y2="16"/><line x1="10" y1="14" x2="14" y2="14"/></svg>
             </div>`}
        <div class="printer-card-overlay">
          <div class="printer-card-overlay-left">
            <button class="btn-printer-fav ${p.is_favorite ? 'active' : ''}" title="Favorito">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="${p.is_favorite ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
            </button>
          </div>
          <div class="printer-card-overlay-right">
            <span class="printer-status-badge ${p.status === 'active' ? 'badge-active' : 'badge-list'}">
              ${p.status === 'active' ? '<span class="dot"></span>Activa' : 'Archivada'}
            </span>
            <button class="btn-printer-menu" title="Más opciones">⋯</button>
          </div>
        </div>
      </div>
      <div class="printer-card-body">
        <div class="printer-card-name-row">
          <span class="printer-card-name">${escHtml(p.name)}</span>
          ${p.is_principal ? '<span class="badge-principal">Principal</span>' : ''}
        </div>
        <div class="printer-card-specs">
          <div class="printer-spec-row">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="7" width="20" height="14" rx="2"/></svg>
            <span class="printer-spec-label">Volumen</span>
            <span>${escHtml(vol)}</span>
          </div>
          <div class="printer-spec-row">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8"/></svg>
            <span class="printer-spec-label">Boquilla</span>
            <span>${p.nozzle_diameter ? p.nozzle_diameter + ' mm' : '—'}</span>
          </div>
          <div class="printer-spec-row">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/></svg>
            <span class="printer-spec-label">Materiales</span>
            <span>${mats.slice(0,4).join(' / ')}</span>
          </div>
          ${p.default_slicer ? `
          <div class="printer-spec-row">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/></svg>
            <span class="printer-spec-label">Slicer</span>
            <span>${escHtml(p.default_slicer)}</span>
          </div>` : ''}
        </div>
        <div class="printer-card-stats">
          <div class="printer-stat">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/></svg>
            <strong>${p.print_count || 0}</strong> impresiones
          </div>
          <div class="printer-stat fail">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
            <strong>${p.fail_count || 0}</strong> fallos
          </div>
        </div>
      </div>
    </div>`
  }

  async function selectPrinter(id) {
    PS.selectedId = id
    // Actualizar selección visual en tarjetas
    document.querySelectorAll('.printer-card').forEach(c => {
      c.classList.toggle('selected', parseInt(c.dataset.id) === id)
    })
    // Cargar detalle
    const printer = await window.printari.printers.getById(id)
    const recent  = await window.printari.printers.getRecentPrints(id, 3)
    renderDetail(printer, recent)
  }

  // ── Detail panel ──────────────────────────────────────────────────────────

  function renderDetailEmpty() {
    const panel = document.getElementById('printer-detail-panel')
    if (!panel) return
    panel.innerHTML = `<div class="pd-empty">
      <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/></svg>
      <p>Selecciona una impresora para ver sus detalles.</p>
    </div>`
  }

  function renderDetail(p, recentPrints = []) {
    const panel = document.getElementById('printer-detail-panel')
    if (!panel) return

    const mats = _parseJson(p.compatible_materials, [])
    const nozzles = _parseJson(p.compatible_nozzles, [])
    const totalH = Math.round((p.total_minutes || 0) / 60)
    const totalKg = ((p.total_grams || 0) / 1000).toFixed(1)

    panel.innerHTML = `
    <!-- Header -->
    <div class="pd-header">
      <div class="pd-header-top">
        ${p.custom_image_path
          ? `<img class="pd-thumb" src="${fileUrl(p.custom_image_path)}" alt="">`
          : `<div class="pd-thumb-placeholder">
               <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/></svg>
             </div>`}
        <div class="pd-title">
          <h2 class="pd-name" id="pd-name" contenteditable="true" spellcheck="false" data-orig="${escHtml(p.name)}">${escHtml(p.name)}</h2>
          <div class="pd-id-row">
            <span class="pd-id-label">ID:</span>
            <input type="text" class="pd-id-input" id="pd-id-input" value="${escHtml(p.printer_id_code || '')}" placeholder="—" maxlength="100" autocomplete="off">
          </div>
          <div class="pd-badges">
            <span class="printer-status-badge ${p.status === 'active' ? 'badge-active' : 'badge-list'}">
              ${p.status === 'active' ? '<span class="dot"></span>Activa' : 'Archivada'}
            </span>
            ${p.is_principal ? '<span class="badge-principal">Principal</span>' : ''}
          </div>
        </div>
        <button class="pd-menu-btn" id="pd-menu-btn" title="Más opciones">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/></svg>
        </button>
      </div>
    </div>

    <!-- Stats strip -->
    <div class="pd-stats">
      <div class="pd-stat">
        <span class="pd-stat-val">${p.print_count || 0}</span>
        <span class="pd-stat-label">Impresiones</span>
      </div>
      <div class="pd-stat">
        <span class="pd-stat-val">${totalH}h</span>
        <span class="pd-stat-label">Tiempo total</span>
      </div>
      <div class="pd-stat">
        <span class="pd-stat-val">${totalKg}kg</span>
        <span class="pd-stat-label">Filamento</span>
      </div>
      <div class="pd-stat">
        <span class="pd-stat-val fail">${p.fail_count || 0}</span>
        <span class="pd-stat-label">Fallos</span>
      </div>
    </div>

    <!-- Especificaciones -->
    <div class="pd-section">
      <h3 class="pd-section-title">Especificaciones</h3>
      <div class="pd-specs-grid">
        ${_specRow('Volumen', (p.volume_x && p.volume_y && p.volume_z) ? `${p.volume_x} × ${p.volume_y} × ${p.volume_z} mm` : '—')}
        ${_specRow('Cámara cerrada', p.closed_chamber ? 'Sí' : 'No')}
        ${_specRow('Temp. boquilla', p.max_hotend_temp ? p.max_hotend_temp + ' ºC' : '—')}
        ${_specRow('Niv. de cama', p.auto_leveling ? 'Automática' : 'Manual')}
        ${_specRow('Temp. cama', p.max_bed_temp ? p.max_bed_temp + ' ºC' : '—')}
        ${_specRow('Conectividad', p.connectivity || '—')}
        ${p.multicolor_system ? _specRow('Sistema multicolor', p.multicolor_system) : ''}
        ${p.display ? _specRow('Pantalla', p.display) : ''}
        ${p.firmware ? _specRow('Firmware', p.firmware) : ''}
        ${nozzles.length ? _specRow('Boquillas compatibles', nozzles.join(' / ') + ' mm') : ''}
      </div>
    </div>

    <!-- Materiales -->
    <div class="pd-section">
      <h3 class="pd-section-title">Materiales</h3>
      <div class="pd-materials">
        ${mats.map(m => `<span class="pd-material-tag">${escHtml(m)}</span>`).join('')}
        <button class="pd-material-add">+</button>
      </div>
    </div>

    <!-- Slicer -->
    <div class="pd-section">
      <h3 class="pd-section-title">Slicer</h3>
      <div class="pd-slicer-row">
        <span class="pd-slicer-key">Slicer predeterminado</span>
        <span class="pd-slicer-val">${escHtml(p.default_slicer || '—')}</span>
      </div>
      ${p.default_profile ? `<div class="pd-slicer-row">
        <span class="pd-slicer-key">Perfil predeterminado</span>
        <span class="pd-slicer-val">${escHtml(p.default_profile)}</span>
      </div>` : ''}
    </div>

    <!-- Actividad reciente -->
    <div class="pd-section">
      <h3 class="pd-section-title">Actividad reciente</h3>
      <div class="pd-activity-list">
        ${recentPrints.length
          ? recentPrints.map(r => _renderActivityItem(r)).join('')
          : '<span class="pd-activity-empty">Sin impresiones registradas aún.</span>'}
      </div>
    </div>

    <!-- Imagen -->
    <div class="pd-section">
      <h3 class="pd-section-title">Imagen</h3>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${!p.custom_image_path ? `<button class="btn-primary" style="flex:1" id="pd-catalog-img">Obtener del catálogo</button>` : ''}
        <button class="btn-secondary" style="flex:1" id="pd-upload-img">${p.custom_image_path ? 'Subir otra' : 'Subir archivo'}</button>
        <button class="btn-secondary" style="flex:1" id="pd-img-url">Desde URL</button>
      </div>
    </div>
    `

    // Listeners del panel de detalle
    document.getElementById('pd-menu-btn')?.addEventListener('click', e => {
      openCtxMenu(p.id, e.currentTarget)
    })
    document.getElementById('pd-catalog-img')?.addEventListener('click', async () => {
      const btn = document.getElementById('pd-catalog-img')
      btn.textContent = 'Descargando…'; btn.disabled = true
      try {
        await window.printari.printers.downloadCatalogImage(p.id)
        await refresh()
      } catch (err) {
        btn.textContent = 'Obtener del catálogo'; btn.disabled = false
        alert('No se encontró imagen en el catálogo para este modelo.')
      }
    })
    document.getElementById('pd-upload-img')?.addEventListener('click', async () => {
      try {
        const imgPath = await window.printari.printers.uploadImage(p.id)
        if (imgPath) await refresh()
      } catch (err) { console.error(err) }
    })
    document.getElementById('pd-img-url')?.addEventListener('click', async () => {
      const url = prompt('URL de imagen (https://…):')
      if (!url) return
      try {
        await window.printari.printers.downloadImageFromUrl(p.id, url.trim())
        await refresh()
      } catch (err) { alert('No se pudo descargar la imagen: ' + (err.message || err)) }
    })

    // Nombre editable inline
    const nameEl = document.getElementById('pd-name')
    nameEl?.addEventListener('blur', async () => {
      const v = nameEl.textContent.trim()
      const orig = nameEl.dataset.orig
      if (!v || v === orig) { nameEl.textContent = orig; return }
      try {
        await window.printari.printers.update(p.id, { name: v })
        nameEl.dataset.orig = v
        await refresh()
      } catch (err) { console.error(err); nameEl.textContent = orig }
    })
    nameEl?.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); nameEl.blur() }
      if (e.key === 'Escape') { nameEl.textContent = nameEl.dataset.orig; nameEl.blur() }
    })

    // ID/código editable
    const idEl = document.getElementById('pd-id-input')
    idEl?.addEventListener('change', async () => {
      try {
        await window.printari.printers.update(p.id, { printer_id_code: idEl.value.trim() })
      } catch (err) { console.error(err) }
    })
  }

  function _specRow(label, value) {
    return `<div class="pd-spec">
      <span class="pd-spec-label">${escHtml(label)}</span>
      <span class="pd-spec-val">${escHtml(String(value))}</span>
    </div>`
  }

  function _renderActivityItem(r) {
    const ok = r.status === 'success'
    const icon = ok
      ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#4ade80" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>`
      : `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#f87171" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/></svg>`
    const name = r.filename ? r.filename.replace(/\.(stl|3mf)$/i, '') : 'Modelo eliminado'
    const meta = [
      r.material,
      r.duration_minutes ? _fmtMinutes(r.duration_minutes) : null,
      !ok && r.fail_at_percent ? `Falló al ${r.fail_at_percent}%` : null
    ].filter(Boolean).join(' · ')
    const date = r.date ? _fmtDate(r.date) : ''
    return `<div class="pd-activity-item">
      <div class="pd-activity-icon">${icon}</div>
      <div class="pd-activity-body">
        <div class="pd-activity-name">${escHtml(name)}</div>
        ${meta ? `<div class="pd-activity-meta">${escHtml(meta)}</div>` : ''}
      </div>
      <span class="pd-activity-date">${escHtml(date)}</span>
    </div>`
  }

  // ── Context menu ──────────────────────────────────────────────────────────

  function openCtxMenu(printerId, anchor) {
    closeCtxMenu()
    const p = PS.printers.find(x => x.id === printerId)
    const menu = document.createElement('div')
    menu.className = 'printer-ctx-menu'
    menu.id = 'printer-ctx-menu'
    menu.innerHTML = `
      <div class="printer-ctx-item" data-action="principal">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
        Establecer como principal
      </div>
      <div class="printer-ctx-item" data-action="archive">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/></svg>
        ${p?.status === 'archived' ? 'Restaurar' : 'Archivar'}
      </div>
      <div class="printer-ctx-sep"></div>
      <div class="printer-ctx-item danger" data-action="delete">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
        Eliminar impresora
      </div>`
    document.body.appendChild(menu)

    const rect = anchor.getBoundingClientRect()
    menu.style.top = `${rect.bottom + 4}px`
    menu.style.left = `${Math.min(rect.left, window.innerWidth - 200)}px`

    menu.querySelectorAll('.printer-ctx-item').forEach(item => {
      item.addEventListener('click', async () => {
        closeCtxMenu()
        const action = item.dataset.action
        if (action === 'principal') {
          await window.printari.printers.setPrincipal(printerId)
        } else if (action === 'archive') {
          const newStatus = p?.status === 'archived' ? 'active' : 'archived'
          await window.printari.printers.update(printerId, { status: newStatus })
        } else if (action === 'delete') {
          if (confirm(`¿Eliminar "${p?.name}"? Esta acción no se puede deshacer.`)) {
            await window.printari.printers.delete(printerId)
            PS.selectedId = null
            renderDetailEmpty()
          }
        }
        await refresh()
      })
    })

    setTimeout(() => document.addEventListener('click', closeCtxMenu, { once: true }), 0)
  }

  function closeCtxMenu() {
    document.getElementById('printer-ctx-menu')?.remove()
  }

  // ── Add modal ─────────────────────────────────────────────────────────────

  async function openAddModal() {
    const modal = document.getElementById('add-printer-modal')
    if (!modal) return
    modal.classList.remove('hidden')
    // Cargar catálogo
    PS.catalogItems = await window.printari.printers.searchCatalog('')
    renderCatalogList(PS.catalogItems)

    const search = modal.querySelector('#catalog-search')
    search?.addEventListener('input', async () => {
      const items = await window.printari.printers.searchCatalog(search.value)
      renderCatalogList(items)
    })
    modal.querySelector('#add-printer-cancel')?.addEventListener('click', () => {
      modal.classList.add('hidden')
    })
    modal.querySelector('.modal-overlay-bg')?.addEventListener('click', () => {
      modal.classList.add('hidden')
    })
  }

  function renderCatalogList(items) {
    const list = document.getElementById('catalog-list')
    if (!list) return
    // Cuántas unidades de cada modelo ya tiene el usuario
    const counts = {}
    PS.printers.forEach(p => {
      const k = `${p.brand}__${p.model}`
      counts[k] = (counts[k] || 0) + 1
    })
    list.innerHTML = items.map(item => {
      const c = counts[`${item.brand}__${item.model}`] || 0
      const mats = _parseJson(item.compatible_materials, [])
      const vol = (item.volume_x && item.volume_y && item.volume_z)
        ? `${item.volume_x}×${item.volume_y}×${item.volume_z} mm` : ''
      return `<div class="catalog-item">
        <div class="catalog-item-info">
          <div class="catalog-item-name">
            ${escHtml(item.brand)} ${escHtml(item.model)}
            ${c > 0 ? `<span class="catalog-item-count">· ${c} añadida${c > 1 ? 's' : ''}</span>` : ''}
          </div>
          <div class="catalog-item-meta">${[vol, mats.slice(0,3).join(', ')].filter(Boolean).join(' · ')}</div>
        </div>
        <button class="btn-catalog-add" data-catalog-id="${item.id}">+ Añadir</button>
      </div>`
    }).join('') || '<div style="padding:20px;text-align:center;color:var(--text-muted);font-size:13px">Sin resultados</div>'

    list.querySelectorAll('.btn-catalog-add').forEach(btn => {
      btn.addEventListener('click', async () => {
        const catalogId = parseInt(btn.dataset.catalogId)
        const item = items.find(i => i.id === catalogId)
        if (!item) return
        const overrides = await openImportForm(item, counts[`${item.brand}__${item.model}`] || 0)
        if (!overrides) return
        btn.disabled = true; btn.textContent = '…'
        try {
          await window.printari.printers.importFromCatalog(catalogId, overrides)
          document.getElementById('add-printer-modal')?.classList.add('hidden')
          await refresh()
        } catch (e) {
          btn.disabled = false; btn.textContent = '+ Añadir'
          console.error(e)
        }
      })
    })
  }

  // ── Formulario de importación (Nombre / ID / URL imagen) ──────────────────
  function openImportForm(item, existingCount) {
    return new Promise(resolve => {
      const defaultName = `${item.brand} ${item.model}` + (existingCount > 0 ? ` #${existingCount + 1}` : '')
      const defaultUrl  = item.image_url || ''
      const wrap = document.createElement('div')
      wrap.className = 'modal-overlay'
      wrap.innerHTML = `
        <div class="modal-overlay-bg" style="position:absolute;inset:0;background:var(--bg-overlay)"></div>
        <div class="modal-card" style="position:relative;z-index:1;width:440px;max-width:94vw;background:var(--bg-sidebar);border-radius:var(--radius-lg);box-shadow:var(--shadow-lg);overflow:hidden">
          <div class="modal-header">
            <h3>Añadir ${escHtml(item.brand)} ${escHtml(item.model)}</h3>
            <button class="modal-close" data-act="cancel">✕</button>
          </div>
          <div style="padding:16px 20px 20px;display:flex;flex-direction:column;gap:14px">
            <label class="pi-field">
              <span>Nombre</span>
              <input type="text" id="pi-name" value="${escHtml(defaultName)}" maxlength="200" autocomplete="off">
              <small>Para distinguir varias unidades del mismo modelo (ej. "A1 Cocina", "A1 Taller").</small>
            </label>
            <label class="pi-field">
              <span>ID / código (opcional)</span>
              <input type="text" id="pi-id" value="" maxlength="100" autocomplete="off" placeholder="Serie, alias o nº interno">
            </label>
            <div class="pi-field">
              <span>Imagen (opcional)</span>
              <input type="url" id="pi-url" value="${escHtml(defaultUrl)}" maxlength="500" autocomplete="off" placeholder="https://… (URL)">
              <div style="display:flex;align-items:center;gap:8px;margin-top:6px">
                <button type="button" class="btn-secondary" id="pi-upload" style="padding:6px 12px;font-size:var(--text-sm)">Subir archivo…</button>
                <span id="pi-upload-name" style="font-size:var(--text-xs);color:var(--text-muted)"></span>
              </div>
              <small>Pega una URL o sube una foto de tu propia impresora.</small>
            </div>
            <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:4px">
              <button class="btn-secondary" data-act="cancel">Cancelar</button>
              <button class="btn-primary"   data-act="ok">Añadir</button>
            </div>
          </div>
        </div>`
      document.body.appendChild(wrap)
      let pickedFile = null
      const cleanup = (val) => { wrap.remove(); resolve(val) }
      wrap.querySelectorAll('[data-act="cancel"]').forEach(b => b.addEventListener('click', () => cleanup(null)))
      wrap.querySelector('.modal-overlay-bg').addEventListener('click', () => cleanup(null))
      wrap.querySelector('#pi-upload').addEventListener('click', async () => {
        const p = await window.printari.printers.pickImageFile()
        if (p) {
          pickedFile = p
          wrap.querySelector('#pi-upload-name').textContent = p.split('/').pop()
          wrap.querySelector('#pi-url').value = ''   // archivo y URL son excluyentes
        }
      })
      wrap.querySelector('#pi-url').addEventListener('input', () => {
        if (wrap.querySelector('#pi-url').value.trim()) {
          pickedFile = null
          wrap.querySelector('#pi-upload-name').textContent = ''
        }
      })
      wrap.querySelector('[data-act="ok"]').addEventListener('click', () => {
        cleanup({
          name:              wrap.querySelector('#pi-name').value.trim() || defaultName,
          printer_id_code:   wrap.querySelector('#pi-id').value.trim() || null,
          image_url:         pickedFile ? null : (wrap.querySelector('#pi-url').value.trim() || null),
          image_local_path:  pickedFile || null,
        })
      })
      setTimeout(() => wrap.querySelector('#pi-name')?.focus(), 50)
    })
  }

  // ── Fav toggle ────────────────────────────────────────────────────────────

  async function toggleFav(id) {
    await window.printari.printers.toggleFavorite(id)
    await refresh()
  }

  // ── Refresh ───────────────────────────────────────────────────────────────

  async function refresh() {
    await loadPrinters()
    renderGrid()
    if (PS.selectedId) {
      const p = PS.printers.find(x => x.id === PS.selectedId)
      if (p) {
        const recent = await window.printari.printers.getRecentPrints(p.id, 3)
        renderDetail(p, recent)
      } else {
        PS.selectedId = null
        renderDetailEmpty()
      }
    }
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  function _parseJson(v, fallback) {
    try { return v ? JSON.parse(v) : fallback } catch (_) { return fallback }
  }

  function _fmtMinutes(min) {
    if (!min) return ''
    const h = Math.floor(min / 60), m = min % 60
    return h > 0 ? `${h}h ${m > 0 ? m + 'm' : ''}`.trim() : `${m}m`
  }

  function _fmtDate(unixTs) {
    const d = new Date(unixTs * 1000)
    const now = new Date()
    const diffD = Math.floor((now - d) / 86400000)
    if (diffD === 0) return `Hoy, ${d.getHours()}:${String(d.getMinutes()).padStart(2,'0')}`
    if (diffD === 1) return `Ayer, ${d.getHours()}:${String(d.getMinutes()).padStart(2,'0')}`
    return d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })
  }

  function escHtml(s) {
    return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')
  }

  // Cachebuster para file:// — Electron cachea la URL aunque el archivo cambie
  function fileUrl(p) {
    return `file://${escHtml(p)}?t=${Date.now()}`
  }

  // Exponer
  window.PrintersSection = { init, hideSidebarSubnav, refresh }
})()
