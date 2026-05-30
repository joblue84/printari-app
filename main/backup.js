'use strict'

const fs = require('fs')
const path = require('path')
const security = require('./security')

const BACKUP_FORMAT_VERSION = 1
const AUTO_BACKUP_DIR_NAME = 'backups/auto'
const AUTO_BACKUP_KEEP = 7
const AUTO_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000

// ─── Export ──────────────────────────────────────────────────────────────────

function exportCatalog(db, appVersion) {
  const data = {
    format_version: BACKUP_FORMAT_VERSION,
    app_version: appVersion || null,
    created_at: new Date().toISOString(),
    schema_migrations: db.prepare('SELECT name, applied_at FROM schema_migrations ORDER BY id').all(),
    models: db.prepare(`
      SELECT filepath, filename, filetype, filesize, mtime, date_added,
             notes, description, printer, print_profile, filament,
             print_time, print_weight, print_status, print_date, status,
             rating, likes_count, downloads_count, metadata
      FROM models ORDER BY id
    `).all(),
    model_tags: db.prepare(`
      SELECT m.filepath, t.name as tag_name
      FROM model_tags mt
      JOIN models m ON m.id = mt.model_id
      JOIN tags   t ON t.id = mt.tag_id
    `).all(),
    collections: db.prepare(`
      SELECT name, color, icon, created_at FROM collections ORDER BY id
    `).all(),
    model_collections: db.prepare(`
      SELECT m.filepath, c.name as collection_name
      FROM model_collections mc
      JOIN models m      ON m.id = mc.model_id
      JOIN collections c ON c.id = mc.collection_id
    `).all(),
    print_queue: db.prepare(`
      SELECT m.filepath, pq.position, pq.added_at, pq.note
      FROM print_queue pq
      JOIN models m ON m.id = pq.model_id
      ORDER BY pq.position
    `).all(),
    print_history: db.prepare(`
      SELECT m.filepath, ph.printer_name, ph.slicer_name, ph.profile_name,
             ph.printed_at, ph.result, ph.failure_type, ph.failure_notes,
             ph.duration_minutes, ph.material_grams, ph.filament_type,
             ph.filament_color_hex, ph.source_job_id, ph.created_at
      FROM print_history ph
      JOIN models m ON m.id = ph.model_id
      ORDER BY ph.id
    `).all(),
    printers: _safePrintersExport(db),
    printer_prints: _safePrinterPrintsExport(db)
  }
  return data
}

function _safePrintersExport(db) {
  try {
    return db.prepare(`
      SELECT name, brand, model, type, origin, status, is_principal, is_favorite,
             volume_x, volume_y, volume_z, nozzle_diameter, max_hotend_temp, max_bed_temp,
             closed_chamber, auto_leveling, connectivity, display, multicolor_system,
             firmware, compatible_nozzles, compatible_materials, default_slicer,
             default_profile, custom_image_path, printer_id_code, notes, date_added, last_used
      FROM printers ORDER BY id
    `).all()
  } catch (_) { return [] }
}

function _safePrinterPrintsExport(db) {
  try {
    return db.prepare(`
      SELECT p.name as printer_name, m.filepath as model_filepath,
             pp.status, pp.material, pp.duration_minutes, pp.filament_grams,
             pp.fail_at_percent, pp.date, pp.notes
      FROM printer_prints pp
      JOIN printers p   ON p.id = pp.printer_id
      LEFT JOIN models m ON m.id = pp.model_id
      ORDER BY pp.id
    `).all()
  } catch (_) { return [] }
}

// ─── Import ──────────────────────────────────────────────────────────────────

function importCatalog(db, json, opts = {}) {
  const mode = opts.mode || 'merge'
  if (!json || typeof json !== 'object') throw new Error('Invalid backup data')
  if (json.format_version !== BACKUP_FORMAT_VERSION) {
    throw new Error(`Backup format version ${json.format_version} not supported (expected ${BACKUP_FORMAT_VERSION})`)
  }

  const stats = {
    models_updated: 0, models_skipped_missing: 0,
    tags_linked: 0, collections_created: 0, collections_linked: 0,
    queue_added: 0, history_added: 0,
    printers_created: 0, printers_skipped: 0, printer_prints_added: 0
  }

  const tx = db.transaction(() => {
    _importModels(db, json.models || [], mode, stats)
    _importTags(db, json.model_tags || [], stats)
    _importCollections(db, json.collections || [], json.model_collections || [], stats)
    _importPrintQueue(db, json.print_queue || [], stats)
    _importPrintHistory(db, json.print_history || [], stats)
    _importPrinters(db, json.printers || [], stats)
    _importPrinterPrints(db, json.printer_prints || [], stats)
  })
  tx()

  return stats
}

function _importModels(db, models, mode, stats) {
  const getId = db.prepare('SELECT id FROM models WHERE filepath = ?')

  // Merge: rellena solo campos vacíos. Overwrite: pisa todo lo importable.
  const sqlMerge = `
    UPDATE models SET
      notes        = CASE WHEN IFNULL(notes,'')        = '' THEN @notes        ELSE notes        END,
      description  = CASE WHEN IFNULL(description,'')  = '' THEN @description  ELSE description  END,
      printer      = CASE WHEN IFNULL(printer,'')      = '' THEN @printer      ELSE printer      END,
      print_profile= CASE WHEN IFNULL(print_profile,'')= '' THEN @print_profile ELSE print_profile END,
      filament     = CASE WHEN IFNULL(filament,'')     = '' THEN @filament     ELSE filament     END,
      print_time   = CASE WHEN IFNULL(print_time,'')   = '' THEN @print_time   ELSE print_time   END,
      print_weight = CASE WHEN IFNULL(print_weight,'') = '' THEN @print_weight ELSE print_weight END,
      print_status = CASE WHEN IFNULL(print_status,'')='' OR print_status='pending' THEN @print_status ELSE print_status END,
      print_date   = CASE WHEN IFNULL(print_date,'')   = '' THEN @print_date   ELSE print_date   END,
      status       = CASE WHEN IFNULL(status,'new')    = 'new' THEN @status    ELSE status       END,
      rating       = CASE WHEN rating IS NULL THEN @rating ELSE rating END,
      metadata     = CASE WHEN IFNULL(metadata,'{}')   = '{}' THEN @metadata   ELSE metadata     END
    WHERE id = @id
  `
  const sqlOverwrite = `
    UPDATE models SET
      notes=@notes, description=@description, printer=@printer, print_profile=@print_profile,
      filament=@filament, print_time=@print_time, print_weight=@print_weight,
      print_status=@print_status, print_date=@print_date, status=@status,
      rating=@rating, likes_count=@likes_count, downloads_count=@downloads_count,
      metadata=@metadata
    WHERE id = @id
  `
  const upd = db.prepare(mode === 'overwrite' ? sqlOverwrite : sqlMerge)

  for (const m of models) {
    const row = getId.get(m.filepath)
    if (!row) { stats.models_skipped_missing++; continue }
    upd.run({
      id: row.id,
      notes: m.notes || '', description: m.description || '',
      printer: m.printer || '', print_profile: m.print_profile || '',
      filament: m.filament || '', print_time: m.print_time || '',
      print_weight: m.print_weight || '',
      print_status: m.print_status || 'pending',
      print_date: m.print_date || '',
      status: m.status || 'new',
      rating: m.rating ?? null,
      likes_count: m.likes_count || 0,
      downloads_count: m.downloads_count || 0,
      metadata: m.metadata || '{}'
    })
    // Resync FTS
    try {
      db.prepare('INSERT OR REPLACE INTO models_fts(rowid, filename, notes, description) VALUES (?, ?, ?, ?)')
        .run(row.id, m.filename || '', m.notes || '', m.description || '')
    } catch (_) {}
    stats.models_updated++
  }
}

function _importTags(db, links, stats) {
  const getModel = db.prepare('SELECT id FROM models WHERE filepath = ?')
  const insertTag  = db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)')
  const getTag     = db.prepare('SELECT id FROM tags WHERE name = ?')
  const insertLink = db.prepare('INSERT OR IGNORE INTO model_tags (model_id, tag_id) VALUES (?, ?)')

  for (const l of links) {
    const m = getModel.get(l.filepath)
    if (!m) continue
    insertTag.run(l.tag_name)
    const t = getTag.get(l.tag_name)
    if (!t) continue
    const r = insertLink.run(m.id, t.id)
    if (r.changes) stats.tags_linked++
  }
}

function _importCollections(db, collections, links, stats) {
  const getCol = db.prepare('SELECT id FROM collections WHERE name = ?')
  const insertCol = db.prepare('INSERT INTO collections (name, color, icon, created_at) VALUES (?, ?, ?, ?)')
  for (const c of collections) {
    if (!c.name) continue
    if (!getCol.get(c.name)) {
      insertCol.run(c.name, security.sanitizeCssColor(c.color), c.icon || 'star', c.created_at || Math.floor(Date.now()/1000))
      stats.collections_created++
    }
  }

  const getModel = db.prepare('SELECT id FROM models WHERE filepath = ?')
  const insertLink = db.prepare('INSERT OR IGNORE INTO model_collections (model_id, collection_id) VALUES (?, ?)')
  for (const l of links) {
    const m = getModel.get(l.filepath)
    const c = getCol.get(l.collection_name)
    if (!m || !c) continue
    const r = insertLink.run(m.id, c.id)
    if (r.changes) stats.collections_linked++
  }
}

function _importPrintQueue(db, queue, stats) {
  const getModel = db.prepare('SELECT id FROM models WHERE filepath = ?')
  const ins = db.prepare('INSERT OR IGNORE INTO print_queue (model_id, position, added_at, note) VALUES (?, ?, ?, ?)')
  let pos = db.prepare('SELECT COALESCE(MAX(position),-1) as m FROM print_queue').get().m
  for (const q of queue) {
    const m = getModel.get(q.filepath)
    if (!m) continue
    pos++
    const r = ins.run(m.id, pos, q.added_at || Math.floor(Date.now()/1000), q.note || '')
    if (r.changes) stats.queue_added++
  }
}

function _importPrintHistory(db, history, stats) {
  const getModel = db.prepare('SELECT id FROM models WHERE filepath = ?')
  // Detector de duplicados: mismo modelo + printed_at + result + duration
  const dup = db.prepare(`
    SELECT id FROM print_history
    WHERE model_id = ? AND IFNULL(printed_at,'') = IFNULL(?, '')
      AND result = ? AND IFNULL(duration_minutes, -1) = IFNULL(?, -1)
    LIMIT 1
  `)
  const ins = db.prepare(`
    INSERT INTO print_history
      (model_id, printer_name, slicer_name, profile_name, printed_at, result,
       failure_type, failure_notes, duration_minutes, material_grams,
       filament_type, filament_color_hex, source_job_id, created_at)
    VALUES
      (@model_id, @printer_name, @slicer_name, @profile_name, @printed_at, @result,
       @failure_type, @failure_notes, @duration_minutes, @material_grams,
       @filament_type, @filament_color_hex, @source_job_id, @created_at)
  `)

  for (const h of history) {
    const m = getModel.get(h.filepath)
    if (!m) continue
    if (dup.get(m.id, h.printed_at || null, h.result || 'success', h.duration_minutes ?? null)) continue
    ins.run({
      model_id: m.id,
      printer_name: h.printer_name || null,
      slicer_name: h.slicer_name || null,
      profile_name: h.profile_name || null,
      printed_at: h.printed_at || null,
      result: h.result || 'success',
      failure_type: h.failure_type || null,
      failure_notes: h.failure_notes || null,
      duration_minutes: h.duration_minutes ?? null,
      material_grams: h.material_grams ?? null,
      filament_type: h.filament_type || null,
      filament_color_hex: h.filament_color_hex ? security.sanitizeCssColor(h.filament_color_hex) : null,
      source_job_id: h.source_job_id || null,
      created_at: h.created_at || new Date().toISOString().replace('T',' ').slice(0,19)
    })
    stats.history_added++
  }
}

function _importPrinters(db, printers, stats) {
  let getOne, ins
  try {
    getOne = db.prepare('SELECT id FROM printers WHERE name = ? AND brand = ? AND model = ?')
    ins = db.prepare(`
      INSERT INTO printers
        (name, brand, model, type, origin, status, is_principal, is_favorite,
         volume_x, volume_y, volume_z, nozzle_diameter, max_hotend_temp, max_bed_temp,
         closed_chamber, auto_leveling, connectivity, display, multicolor_system,
         firmware, compatible_nozzles, compatible_materials, default_slicer,
         default_profile, custom_image_path, printer_id_code, notes, date_added, last_used)
      VALUES
        (@name, @brand, @model, @type, @origin, @status, @is_principal, @is_favorite,
         @volume_x, @volume_y, @volume_z, @nozzle_diameter, @max_hotend_temp, @max_bed_temp,
         @closed_chamber, @auto_leveling, @connectivity, @display, @multicolor_system,
         @firmware, @compatible_nozzles, @compatible_materials, @default_slicer,
         @default_profile, @custom_image_path, @printer_id_code, @notes, @date_added, @last_used)
    `)
  } catch (_) { return }

  for (const p of printers) {
    if (!p.name || !p.brand || !p.model) continue
    if (getOne.get(p.name, p.brand, p.model)) { stats.printers_skipped++; continue }
    try {
      ins.run({
        name: p.name, brand: p.brand, model: p.model,
        type: p.type || 'fdm', origin: p.origin || 'manual',
        status: p.status || 'active',
        is_principal: 0, // nunca importar como principal
        is_favorite: p.is_favorite ? 1 : 0,
        volume_x: p.volume_x ?? null, volume_y: p.volume_y ?? null, volume_z: p.volume_z ?? null,
        nozzle_diameter: p.nozzle_diameter ?? 0.4,
        max_hotend_temp: p.max_hotend_temp ?? null, max_bed_temp: p.max_bed_temp ?? null,
        closed_chamber: p.closed_chamber ? 1 : 0,
        auto_leveling: p.auto_leveling ? 1 : 0,
        connectivity: p.connectivity || null, display: p.display || null,
        multicolor_system: p.multicolor_system || null, firmware: p.firmware || null,
        compatible_nozzles: p.compatible_nozzles || null,
        compatible_materials: p.compatible_materials || null,
        default_slicer: p.default_slicer || null, default_profile: p.default_profile || null,
        custom_image_path: null, // las imágenes locales no se exportan
        printer_id_code: p.printer_id_code || null,
        notes: p.notes || '',
        date_added: p.date_added || Math.floor(Date.now()/1000),
        last_used: p.last_used ?? null
      })
      stats.printers_created++
    } catch (_) {}
  }
}

function _importPrinterPrints(db, prints, stats) {
  let getPrinter, getModel, ins
  try {
    getPrinter = db.prepare('SELECT id FROM printers WHERE name = ?')
    getModel = db.prepare('SELECT id FROM models WHERE filepath = ?')
    ins = db.prepare(`
      INSERT INTO printer_prints
        (printer_id, model_id, status, material, duration_minutes, filament_grams,
         fail_at_percent, date, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
  } catch (_) { return }

  for (const pr of prints) {
    const p = getPrinter.get(pr.printer_name)
    if (!p) continue
    const mid = pr.model_filepath ? (getModel.get(pr.model_filepath)?.id ?? null) : null
    try {
      ins.run(p.id, mid, pr.status || 'success', pr.material || null,
        pr.duration_minutes ?? null, pr.filament_grams ?? null,
        pr.fail_at_percent ?? null, pr.date || Math.floor(Date.now()/1000),
        pr.notes || null)
      stats.printer_prints_added++
    } catch (_) {}
  }
}

// ─── Backup automático del archivo .db ───────────────────────────────────────

function runDailyBackup(db, userDataPath) {
  try {
    const dir = path.join(userDataPath, AUTO_BACKUP_DIR_NAME)
    fs.mkdirSync(dir, { recursive: true })

    // ¿hace falta?
    const existing = _listAutoBackups(dir)
    if (existing.length) {
      const latestMs = existing[0].mtimeMs
      if (Date.now() - latestMs < AUTO_BACKUP_INTERVAL_MS) return { skipped: true }
    }

    const stamp = new Date().toISOString().slice(0,10) // YYYY-MM-DD
    const dest = path.join(dir, `printari-${stamp}.db`)
    // better-sqlite3 backup API: snapshot consistente (incluye WAL)
    const result = db.backup(dest)
    // db.backup devuelve una promesa en versiones recientes
    if (result && typeof result.then === 'function') {
      return result.then(() => {
        _rotateBackups(dir)
        return { ok: true, path: dest }
      })
    }
    _rotateBackups(dir)
    return { ok: true, path: dest }
  } catch (err) {
    console.error('[backup] runDailyBackup error:', err.message)
    return { error: err.message }
  }
}

function _listAutoBackups(dir) {
  try {
    return fs.readdirSync(dir)
      .filter(f => f.endsWith('.db'))
      .map(f => {
        const full = path.join(dir, f)
        return { name: f, full, mtimeMs: fs.statSync(full).mtimeMs }
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
  } catch (_) { return [] }
}

function _rotateBackups(dir) {
  const list = _listAutoBackups(dir)
  for (const item of list.slice(AUTO_BACKUP_KEEP)) {
    try { fs.unlinkSync(item.full) } catch (_) {}
  }
}

function listAutoBackups(userDataPath) {
  const dir = path.join(userDataPath, AUTO_BACKUP_DIR_NAME)
  return _listAutoBackups(dir).map(b => ({
    name: b.name, path: b.full, mtimeMs: b.mtimeMs,
    size: (() => { try { return fs.statSync(b.full).size } catch (_) { return 0 } })()
  }))
}

module.exports = {
  exportCatalog, importCatalog,
  runDailyBackup, listAutoBackups,
  BACKUP_FORMAT_VERSION
}
