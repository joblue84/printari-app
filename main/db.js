'use strict'

const path = require('path')
const { app } = require('electron')
const { runMigrations } = require('./migrations')
let db = null

const COLLECTIONS_SEED = [
  { name: 'Favoritos',   color: '#f59e0b', icon: 'star' },
  { name: 'Funcionales', color: '#3b82f6', icon: 'star' },
  { name: 'Decoración',  color: '#14b8a6', icon: 'star' },
  { name: 'Prototipos',  color: '#f97316', icon: 'star' },
  { name: 'Regalos',     color: '#ec4899', icon: 'star' },
  { name: 'Pendientes',  color: '#ef4444', icon: 'star' },
  { name: 'Impreso',     color: '#22c55e', icon: 'star' }
]

function init() {
  const Database = require('better-sqlite3')
  const dbPath = path.join(app.getPath('userData'), 'printari.db')
  db = new Database(dbPath)

  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')

  db.exec(`
    CREATE TABLE IF NOT EXISTS models (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL,
      filepath TEXT NOT NULL UNIQUE,
      filetype TEXT CHECK(filetype IN ('stl','3mf')) NOT NULL,
      filesize INTEGER,
      mtime INTEGER,
      date_added INTEGER DEFAULT (unixepoch()),
      thumbnail_path TEXT,
      notes TEXT DEFAULT '',
      description TEXT DEFAULT '',
      printer TEXT DEFAULT '',
      print_profile TEXT DEFAULT '',
      filament TEXT DEFAULT '',
      print_time TEXT DEFAULT '',
      print_weight TEXT DEFAULT '',
      print_status TEXT DEFAULT 'pending'
        CHECK(print_status IN ('pending','printing','printed','failed','')),
      print_date TEXT DEFAULT '',
      likes_count INTEGER DEFAULT 0,
      downloads_count INTEGER DEFAULT 0,
      metadata TEXT DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE
    );

    CREATE TABLE IF NOT EXISTS model_tags (
      model_id INTEGER REFERENCES models(id) ON DELETE CASCADE,
      tag_id INTEGER REFERENCES tags(id) ON DELETE CASCADE,
      PRIMARY KEY (model_id, tag_id)
    );

    CREATE TABLE IF NOT EXISTS collections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      color TEXT DEFAULT '#6c5ce7',
      icon TEXT DEFAULT 'star',
      created_at INTEGER DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS model_collections (
      model_id INTEGER REFERENCES models(id) ON DELETE CASCADE,
      collection_id INTEGER REFERENCES collections(id) ON DELETE CASCADE,
      PRIMARY KEY (model_id, collection_id)
    );

    CREATE INDEX IF NOT EXISTS idx_models_filepath ON models(filepath);
    CREATE INDEX IF NOT EXISTS idx_models_filetype ON models(filetype);

    CREATE TABLE IF NOT EXISTS print_queue (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      model_id   INTEGER NOT NULL REFERENCES models(id) ON DELETE CASCADE,
      position   INTEGER NOT NULL DEFAULT 0,
      added_at   INTEGER DEFAULT (unixepoch()),
      note       TEXT DEFAULT '',
      UNIQUE(model_id)
    );
    CREATE INDEX IF NOT EXISTS idx_queue_position ON print_queue(position);
  `)

  try {
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS models_fts USING fts5(
        filename, notes, description,
        content=models, content_rowid=id
      );
    `)
  } catch (_) {}

  seedCollections()
  runMigrations(db)
  return db
}

function seedCollections() {
  const count = db.prepare('SELECT COUNT(*) as c FROM collections').get().c
  if (count === 0) {
    const insert = db.prepare('INSERT INTO collections (name, color, icon) VALUES (?, ?, ?)')
    for (const c of COLLECTIONS_SEED) {
      insert.run(c.name, c.color, c.icon)
    }
  }
}

function getDb() {
  return db
}

// Models
function upsertModel(data, { force = false } = {}) {
  const row = { printer: '', print_profile: '', filament: '', print_time: '', print_weight: '', content_hash: null, ...data }
  if (force) {
    // Rebuild: always overwrite auto-extracted fields
    return db.prepare(`
      INSERT INTO models (filename, filepath, filetype, filesize, mtime, thumbnail_path, metadata,
                          printer, print_profile, filament, print_time, print_weight, content_hash)
      VALUES (@filename, @filepath, @filetype, @filesize, @mtime, @thumbnail_path, @metadata,
              @printer, @print_profile, @filament, @print_time, @print_weight, @content_hash)
      ON CONFLICT(filepath) DO UPDATE SET
        filename  = excluded.filename,
        filesize  = excluded.filesize,
        mtime     = excluded.mtime,
        thumbnail_path = COALESCE(excluded.thumbnail_path, models.thumbnail_path),
        metadata  = excluded.metadata,
        printer       = excluded.printer,
        print_profile = excluded.print_profile,
        filament      = excluded.filament,
        print_time    = excluded.print_time,
        print_weight  = excluded.print_weight,
        content_hash  = COALESCE(excluded.content_hash, models.content_hash)
    `).run(row)
  }
  // Normal scan: only write auto fields if currently empty (preserves manual edits)
  return db.prepare(`
    INSERT INTO models (filename, filepath, filetype, filesize, mtime, thumbnail_path, metadata,
                        printer, print_profile, filament, print_time, print_weight, content_hash)
    VALUES (@filename, @filepath, @filetype, @filesize, @mtime, @thumbnail_path, @metadata,
            @printer, @print_profile, @filament, @print_time, @print_weight, @content_hash)
    ON CONFLICT(filepath) DO UPDATE SET
      filename  = excluded.filename,
      filesize  = excluded.filesize,
      mtime     = excluded.mtime,
      thumbnail_path = COALESCE(excluded.thumbnail_path, models.thumbnail_path),
      metadata  = excluded.metadata,
      printer      = CASE WHEN IFNULL(models.printer,'')      = '' THEN excluded.printer      ELSE models.printer      END,
      print_profile= CASE WHEN IFNULL(models.print_profile,'')= '' THEN excluded.print_profile ELSE models.print_profile END,
      filament     = CASE WHEN IFNULL(models.filament,'')     = '' THEN excluded.filament      ELSE models.filament     END,
      print_time   = CASE WHEN IFNULL(models.print_time,'')   = '' THEN excluded.print_time    ELSE models.print_time   END,
      print_weight = CASE WHEN IFNULL(models.print_weight,'') = '' THEN excluded.print_weight  ELSE models.print_weight END,
      content_hash = COALESCE(excluded.content_hash, models.content_hash)
  `).run(row)
}

function updateModelThumbnail(id, thumbPath) {
  db.prepare('UPDATE models SET thumbnail_path = ? WHERE id = ?').run(thumbPath, id)
}

function clearAllThumbnails() {
  db.prepare('UPDATE models SET thumbnail_path = NULL').run()
}

function get3mfModelsWithoutThumbnail() {
  return db.prepare("SELECT id, filepath FROM models WHERE thumbnail_path IS NULL AND filetype = '3mf'").all()
}

function getModels(filters = {}) {
  let sql = `
    SELECT m.*, GROUP_CONCAT(DISTINCT t.name) as tag_names,
           GROUP_CONCAT(DISTINCT mc.collection_id) as collection_ids
    FROM models m
    LEFT JOIN model_tags mt ON mt.model_id = m.id
    LEFT JOIN tags t ON t.id = mt.tag_id
    LEFT JOIN model_collections mc ON mc.model_id = m.id
  `
  const where = []
  const params = []

  if (filters.search) {
    where.push(`m.id IN (SELECT rowid FROM models_fts WHERE models_fts MATCH ?)`)
    // FTS5 quoting: wrap in double quotes to treat as literal phrase, escape internal quotes
    params.push('"' + filters.search.replace(/"/g, '""') + '"*')
  }
  if (filters.filetype) {
    where.push('m.filetype = ?')
    params.push(filters.filetype)
  }
  if (filters.tag) {
    where.push('m.id IN (SELECT mt2.model_id FROM model_tags mt2 JOIN tags t2 ON t2.id = mt2.tag_id WHERE t2.name = ?)')
    params.push(filters.tag)
  }
  if (filters.collection_id) {
    where.push('m.id IN (SELECT mc2.model_id FROM model_collections mc2 WHERE mc2.collection_id = ?)')
    params.push(filters.collection_id)
  }
  if (filters.print_status) {
    where.push('m.print_status = ?')
    params.push(filters.print_status)
  }
  if (filters.status) {
    where.push('m.status = ?')
    params.push(filters.status)
  }
  if (filters.rating_min) {
    where.push('m.rating >= ?')
    params.push(filters.rating_min)
  }

  if (where.length) sql += ' WHERE ' + where.join(' AND ')
  sql += ' GROUP BY m.id'

  const sortMap = {
    date_added: 'm.date_added DESC',
    name: 'm.filename ASC',
    size: 'm.filesize DESC',
    rating: 'COALESCE(m.rating, 0) DESC, m.date_added DESC'
  }
  sql += ' ORDER BY ' + (sortMap[filters.sort] || 'm.date_added DESC')

  return db.prepare(sql).all(...params)
}

function getModel(id) {
  const model = db.prepare(`
    SELECT m.*, GROUP_CONCAT(DISTINCT t.name) as tag_names,
           GROUP_CONCAT(DISTINCT mc.collection_id) as collection_ids
    FROM models m
    LEFT JOIN model_tags mt ON mt.model_id = m.id
    LEFT JOIN tags t ON t.id = mt.tag_id
    LEFT JOIN model_collections mc ON mc.model_id = m.id
    WHERE m.id = ?
    GROUP BY m.id
  `).get(id)
  return model
}

function updateModel(id, fields) {
  const allowed = ['notes', 'description', 'printer', 'print_profile', 'filament',
    'print_time', 'print_weight', 'print_status', 'print_date', 'likes_count', 'downloads_count',
    'status']
  const sets = []
  const vals = []
  for (const [k, v] of Object.entries(fields)) {
    if (allowed.includes(k)) {
      sets.push(`${k} = ?`)
      vals.push(v)
    }
  }
  if (!sets.length) return
  vals.push(id)
  db.prepare(`UPDATE models SET ${sets.join(', ')} WHERE id = ?`).run(...vals)
}

function updateRating(id, rating) {
  if (rating !== null && rating !== undefined) {
    const r = parseInt(rating, 10)
    if (isNaN(r) || r < 1 || r > 5) throw new Error('Invalid rating: must be 1-5 or null')
    db.prepare('UPDATE models SET rating = ? WHERE id = ?').run(r, id)
  } else {
    db.prepare('UPDATE models SET rating = NULL WHERE id = ?').run(id)
  }
}

function deleteModel(id) {
  db.prepare('DELETE FROM models WHERE id = ?').run(id)
}

function getModelByPath(filepath) {
  return db.prepare('SELECT * FROM models WHERE filepath = ?').get(filepath)
}

// Tags
function getAllTags() {
  return db.prepare(`
    SELECT t.*, COUNT(mt.model_id) as model_count
    FROM tags t
    LEFT JOIN model_tags mt ON mt.tag_id = t.id
    GROUP BY t.id
    HAVING model_count > 0
    ORDER BY model_count DESC
  `).all()
}

function getModelTags(modelId) {
  return db.prepare(`
    SELECT t.name FROM tags t
    JOIN model_tags mt ON mt.tag_id = t.id
    WHERE mt.model_id = ?
  `).all(modelId).map(r => r.name)
}

// Añade tags SIN borrar los existentes (para auto-etiquetado)
function addModelTags(modelId, tagNames) {
  const insertTag  = db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)')
  const getTag     = db.prepare('SELECT id FROM tags WHERE name = ?')
  const insertLink = db.prepare('INSERT OR IGNORE INTO model_tags (model_id, tag_id) VALUES (?, ?)')
  db.transaction(() => {
    for (const name of tagNames) {
      insertTag.run(name)
      const tag = getTag.get(name)
      insertLink.run(modelId, tag.id)
    }
  })()
}

function setModelTags(modelId, tagNames) {
  const insertTag = db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)')
  const getTag = db.prepare('SELECT id FROM tags WHERE name = ?')
  const deleteLinks = db.prepare('DELETE FROM model_tags WHERE model_id = ?')
  const insertLink = db.prepare('INSERT OR IGNORE INTO model_tags (model_id, tag_id) VALUES (?, ?)')
  const pruneOrphanTags = db.prepare('DELETE FROM tags WHERE id NOT IN (SELECT DISTINCT tag_id FROM model_tags)')

  db.transaction(() => {
    deleteLinks.run(modelId)
    for (const name of tagNames) {
      insertTag.run(name)
      const tag = getTag.get(name)
      insertLink.run(modelId, tag.id)
    }
    pruneOrphanTags.run()
  })()
}

// Collections
function getAllCollections() {
  const cols = db.prepare(`
    SELECT c.*, COUNT(mc.model_id) as model_count
    FROM collections c
    LEFT JOIN model_collections mc ON mc.collection_id = c.id
    GROUP BY c.id
    ORDER BY c.created_at ASC
  `).all()

  // Adjuntar thumbnails de los 4 modelos más recientes en cada colección
  const previewStmt = db.prepare(`
    SELECT m.thumbnail_path, m.filetype
    FROM model_collections mc
    JOIN models m ON m.id = mc.model_id
    WHERE mc.collection_id = ?
    ORDER BY m.date_added DESC
    LIMIT 4
  `)
  for (const c of cols) {
    c.preview = previewStmt.all(c.id)
  }
  return cols
}

function setModelCollections(modelId, collectionIds) {
  const deleteLinks = db.prepare('DELETE FROM model_collections WHERE model_id = ?')
  const insertLink = db.prepare('INSERT OR IGNORE INTO model_collections (model_id, collection_id) VALUES (?, ?)')

  db.transaction(() => {
    deleteLinks.run(modelId)
    for (const cid of collectionIds) {
      insertLink.run(modelId, cid)
    }
  })()
}

function createCollection(name, color) {
  const result = db.prepare('INSERT INTO collections (name, color) VALUES (?, ?)').run(name, color)
  return db.prepare('SELECT * FROM collections WHERE id = ?').get(result.lastInsertRowid)
}

// Stats
function getStats() {
  const base = db.prepare(`
    SELECT
      COUNT(*) as total_models,
      COALESCE(SUM(filesize), 0) as total_size,
      COUNT(CASE WHEN filetype = 'stl' THEN 1 END) as stl_count,
      COUNT(CASE WHEN filetype = '3mf' THEN 1 END) as mf3_count,
      COUNT(CASE WHEN COALESCE(status, print_status) = 'printed' THEN 1 END) as printed_count,
      COUNT(CASE WHEN COALESCE(status, print_status) IN ('pending','new','queued','repeat') THEN 1 END) as pending_count,
      COUNT(CASE WHEN id NOT IN (SELECT DISTINCT model_id FROM model_tags) THEN 1 END) as untagged
    FROM models
  `).get()
  return base
}

// Activity by day
function getActivityByDay(days) {
  days = Math.min(Math.max(parseInt(days) || 7, 1), 365)
  const rows = db.prepare(`
    SELECT date(date_added, 'unixepoch', 'localtime') as day, COUNT(*) as count
    FROM models
    WHERE date_added >= unixepoch('now', '-' || ? || ' days')
    GROUP BY day
    ORDER BY day ASC
  `).all(days)

  // Fill in missing days with 0
  const map = new Map(rows.map(r => [r.day, r.count]))
  const result = []
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date()
    d.setDate(d.getDate() - i)
    const key = d.toISOString().slice(0, 10)
    result.push({ label: d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }), count: map.get(key) || 0 })
  }
  return result
}

// Unclassified count (no tags AND no collections)
function getUnclassifiedCount() {
  const row = db.prepare(`
    SELECT COUNT(*) as count FROM models
    WHERE id NOT IN (SELECT DISTINCT model_id FROM model_tags)
      AND id NOT IN (SELECT DISTINCT model_id FROM model_collections)
  `).get()
  return row
}

// Month summary
function getMonthSummary(monthOffset = 0) {
  monthOffset = Math.max(0, parseInt(monthOffset) || 0)
  const row = db.prepare(`
    SELECT
      COUNT(*) as added,
      COUNT(CASE WHEN COALESCE(status, print_status) = 'printed' THEN 1 END) as completed,
      SUM(CASE WHEN COALESCE(status, print_status) = 'printed' AND print_weight != '' THEN CAST(print_weight AS REAL) END) as totalWeight
    FROM models
    WHERE strftime('%Y-%m', date_added, 'unixepoch', 'localtime')
        = strftime('%Y-%m', 'now', '-' || ? || ' months')
  `).get(monthOffset)
  return {
    added:      row.added || 0,
    completed:  row.completed || 0,
    printHours: null,
    filamentKg: row.totalWeight ? Math.round(row.totalWeight / 1000 * 100) / 100 : null
  }
}

// Print queue
function getQueue() {
  return db.prepare(`
    SELECT pq.id as queue_id, pq.position, pq.note, pq.added_at,
           m.id, m.filename, m.filepath, m.filetype, m.thumbnail_path, m.metadata, m.filesize
    FROM print_queue pq
    JOIN models m ON m.id = pq.model_id
    ORDER BY pq.position ASC
  `).all()
}

function addToQueue(modelId, note = '') {
  const max = db.prepare('SELECT COALESCE(MAX(position),-1) as m FROM print_queue').get().m
  return db.prepare('INSERT OR IGNORE INTO print_queue (model_id, position, note) VALUES (?,?,?)').run(modelId, max + 1, note)
}

function removeFromQueue(queueId) {
  db.prepare('DELETE FROM print_queue WHERE id = ?').run(queueId)
  _reindexQueue()
}

function markQueueItemPrinted(queueId, modelId) {
  db.transaction(() => {
    db.prepare("UPDATE models SET print_status = 'printed', status = 'printed' WHERE id = ?").run(modelId)
    db.prepare('DELETE FROM print_queue WHERE id = ?').run(queueId)
    db.prepare(`INSERT INTO print_history (model_id, result, printed_at)
                VALUES (?, 'success', datetime('now','localtime'))`).run(modelId)
  })()
  _reindexQueue()
}

function reorderQueue(items) {
  const stmt = db.prepare('UPDATE print_queue SET position = ? WHERE id = ?')
  db.transaction(() => items.forEach(i => stmt.run(i.position, i.queueId)))()
}

function promoteToNext(queueId) {
  const items = getQueue()
  const idx = items.findIndex(i => i.queue_id === queueId)
  if (idx <= 0) return
  const reordered = [items[idx], ...items.slice(0, idx), ...items.slice(idx + 1)]
    .map((item, pos) => ({ queueId: item.queue_id, position: pos }))
  reorderQueue(reordered)
}

function updateQueueNote(queueId, note) {
  const safe = String(note || '').replace(/<[^>]*>/g, '').slice(0, 200)
  db.prepare('UPDATE print_queue SET note = ? WHERE id = ?').run(safe, queueId)
}

function getQueueTotalTime() {
  const rows = db.prepare('SELECT m.metadata FROM print_queue pq JOIN models m ON m.id = pq.model_id').all()
  let totalMinutes = 0
  rows.forEach(r => {
    try { const m = JSON.parse(r.metadata || '{}'); if (m.printTimeMinutes) totalMinutes += m.printTimeMinutes } catch (_) {}
  })
  return totalMinutes
}

// Print history
function addPrintHistory(data) {
  const VALID_RESULTS = ['success', 'failed', 'cancelled', 'partial', 'unknown']
  const VALID_FAILURES = ['adhesion','warping','stringing','layer_shift','clog',
    'underextrusion','overextrusion','supports','bad_orientation',
    'filament_issue','power_loss','user_cancelled','other']

  const result = VALID_RESULTS.includes(data.result) ? data.result : 'unknown'
  const failureType = (data.failure_type && VALID_FAILURES.includes(data.failure_type))
    ? data.failure_type : null

  const row = db.prepare(`
    INSERT INTO print_history
      (model_id, printer_name, slicer_name, profile_name, printed_at, result,
       failure_type, failure_notes, duration_minutes, material_grams,
       filament_type, filament_color_hex, source_job_id)
    VALUES
      (@model_id, @printer_name, @slicer_name, @profile_name, @printed_at, @result,
       @failure_type, @failure_notes, @duration_minutes, @material_grams,
       @filament_type, @filament_color_hex, @source_job_id)
  `).run({
    model_id:         data.model_id,
    printer_name:     data.printer_name     || null,
    slicer_name:      data.slicer_name      || null,
    profile_name:     data.profile_name     || null,
    printed_at:       data.printed_at       || null,
    result,
    failure_type:     failureType,
    failure_notes:    data.failure_notes    || null,
    duration_minutes: data.duration_minutes ? parseInt(data.duration_minutes, 10) : null,
    material_grams:   data.material_grams   ? parseFloat(data.material_grams)     : null,
    filament_type:    data.filament_type    || null,
    filament_color_hex: data.filament_color_hex || null,
    source_job_id:    data.source_job_id    || null
  })
  return db.prepare('SELECT * FROM print_history WHERE id = ?').get(row.lastInsertRowid)
}

function getPrintHistory(modelId) {
  return db.prepare(`
    SELECT * FROM print_history
    WHERE model_id = ?
    ORDER BY created_at DESC
  `).all(modelId)
}

function _reindexQueue() {
  const items = db.prepare('SELECT id FROM print_queue ORDER BY position ASC').all()
  const stmt = db.prepare('UPDATE print_queue SET position = ? WHERE id = ?')
  db.transaction(() => items.forEach((item, i) => stmt.run(i, item.id)))()
}

// FTS sync
function syncFts(id) {
  try {
    const m = db.prepare('SELECT filename, notes, description FROM models WHERE id = ?').get(id)
    if (!m) return
    db.prepare('INSERT OR REPLACE INTO models_fts(rowid, filename, notes, description) VALUES (?, ?, ?, ?)').run(id, m.filename, m.notes || '', m.description || '')
  } catch (_) {}
}

// ── Printers ─────────────────────────────────────────────────────────────────

const PRINTER_STATS_SQL = `
  (SELECT COUNT(*) FROM printer_prints pp WHERE pp.printer_id = p.id) as print_count,
  (SELECT COUNT(*) FROM printer_prints pp WHERE pp.printer_id = p.id AND pp.status='failed') as fail_count,
  (SELECT COALESCE(SUM(pp.duration_minutes),0) FROM printer_prints pp WHERE pp.printer_id=p.id AND pp.status='success') as total_minutes,
  (SELECT COALESCE(SUM(pp.filament_grams),0) FROM printer_prints pp WHERE pp.printer_id=p.id AND pp.status='success') as total_grams
`

function getPrinters() {
  return db.prepare(`SELECT p.*, ${PRINTER_STATS_SQL} FROM printers p
    WHERE p.status != 'archived'
    ORDER BY p.is_principal DESC, p.is_favorite DESC, p.date_added DESC`).all()
}

function getPrinterById(id) {
  return db.prepare(`SELECT p.*, ${PRINTER_STATS_SQL} FROM printers p WHERE p.id = ?`).get(id)
}

function createPrinter(data) {
  const COLS = ['name','brand','model','type','origin','status','is_principal','is_favorite',
    'volume_x','volume_y','volume_z','nozzle_diameter','max_hotend_temp','max_bed_temp',
    'closed_chamber','auto_leveling','connectivity','display','multicolor_system','firmware',
    'compatible_nozzles','compatible_materials','default_slicer','default_profile',
    'printer_id_code','notes']
  const safe = {}
  for (const k of COLS) safe[k] = data[k] ?? null
  const cols = COLS.join(', ')
  const vals = COLS.map(k => `@${k}`).join(', ')
  const r = db.prepare(`INSERT INTO printers (${cols}) VALUES (${vals})`).run(safe)
  return getPrinterById(r.lastInsertRowid)
}

function updatePrinter(id, data) {
  const ALLOWED = ['name','status','is_favorite','volume_x','volume_y','volume_z',
    'nozzle_diameter','max_hotend_temp','max_bed_temp','closed_chamber','auto_leveling',
    'connectivity','display','multicolor_system','firmware','compatible_nozzles',
    'compatible_materials','default_slicer','default_profile','printer_id_code',
    'notes','custom_image_path']
  const fields = Object.keys(data).filter(k => ALLOWED.includes(k))
  if (!fields.length) return getPrinterById(id)
  const set = fields.map(f => `${f} = @${f}`).join(', ')
  db.prepare(`UPDATE printers SET ${set} WHERE id = @_id`).run({ ...data, _id: id })
  return getPrinterById(id)
}

function deletePrinter(id) {
  db.prepare('DELETE FROM printers WHERE id = ?').run(id)
}

function setPrincipalPrinter(id) {
  db.transaction(() => {
    db.prepare('UPDATE printers SET is_principal = 0').run()
    db.prepare('UPDATE printers SET is_principal = 1 WHERE id = ?').run(id)
  })()
  return getPrinterById(id)
}

function getPrinterRecentPrints(printerId, limit = 5) {
  return db.prepare(`
    SELECT pp.*, m.filename
    FROM printer_prints pp
    LEFT JOIN models m ON pp.model_id = m.id
    WHERE pp.printer_id = ?
    ORDER BY pp.date DESC LIMIT ?
  `).all(printerId, limit)
}

function getPrinterCatalog(query = '') {
  if (query && query.trim()) {
    const t = `%${query.trim()}%`
    return db.prepare(`SELECT * FROM printer_catalog WHERE brand LIKE ? OR model LIKE ? ORDER BY brand, model`).all(t, t)
  }
  return db.prepare('SELECT * FROM printer_catalog ORDER BY brand, model').all()
}

function importPrinterFromCatalog(catalogId, overrides = {}) {
  const cat = db.prepare('SELECT * FROM printer_catalog WHERE id = ?').get(catalogId)
  if (!cat) throw new Error('Not found in catalog')
  // Si ya existen unidades del mismo modelo y no hay name override, sufijar #N
  let defaultName = `${cat.brand} ${cat.model}`
  const existing = db.prepare('SELECT COUNT(*) as c FROM printers WHERE brand = ? AND model = ?').get(cat.brand, cat.model).c
  if (existing > 0) defaultName += ` #${existing + 1}`
  return createPrinter({
    name: overrides.name || defaultName,
    brand: cat.brand, model: cat.model,
    type: cat.type, origin: 'catalog', status: 'active', is_principal: 0, is_favorite: 0,
    volume_x: cat.volume_x, volume_y: cat.volume_y, volume_z: cat.volume_z,
    nozzle_diameter: cat.nozzle_diameter, max_hotend_temp: cat.max_hotend_temp,
    max_bed_temp: cat.max_bed_temp, closed_chamber: cat.closed_chamber,
    auto_leveling: cat.auto_leveling, connectivity: cat.connectivity,
    display: cat.display, multicolor_system: cat.multicolor_system,
    firmware: cat.firmware, compatible_nozzles: cat.compatible_nozzles,
    compatible_materials: cat.compatible_materials, default_slicer: cat.default_slicer,
    printer_id_code: overrides.printer_id_code || null,
    notes: ''
  })
}

function checkModelCompat(printerId, modelId) {
  const printer = db.prepare('SELECT * FROM printers WHERE id = ?').get(printerId)
  const model = db.prepare('SELECT metadata, filament FROM models WHERE id = ?').get(modelId)
  if (!printer || !model) return { fits: null, materialOk: null, compatible: null }
  let fits = null, materialOk = null
  try {
    const meta = JSON.parse(model.metadata || '{}')
    const d = meta.dimensions
    if (d && printer.volume_x) {
      fits = parseFloat(d.x) <= printer.volume_x &&
             parseFloat(d.y) <= printer.volume_y &&
             parseFloat(d.z) <= printer.volume_z
    }
    const mats = JSON.parse(printer.compatible_materials || '[]')
    const fil = (model.filament || '').split(/[\s,(/]/)[0].trim().toUpperCase()
    if (mats.length && fil) {
      materialOk = mats.map(m => m.toUpperCase()).includes(fil)
    }
  } catch (_) {}
  return { fits, materialOk, compatible: fits === true && materialOk !== false }
}

// ─── Projects ──────────────────────────────────────────────────────────────

function getProjects({ status = null } = {}) {
  let sql = `
    SELECT p.*,
           COUNT(DISTINCT pm.model_id)        AS models_count,
           COALESCE(SUM(pm.quantity_needed),  0) AS qty_needed,
           COALESCE(SUM(pm.quantity_printed), 0) AS qty_printed
    FROM projects p
    LEFT JOIN project_models pm ON pm.project_id = p.id
  `
  const params = []
  if (status) { sql += ' WHERE p.status = ?'; params.push(status) }
  sql += " GROUP BY p.id ORDER BY (p.status = 'archived') ASC, p.created_at DESC"
  return db.prepare(sql).all(...params)
}

function getProjectById(id) {
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(id)
  if (!project) return null
  const models = db.prepare(`
    SELECT pm.quantity_needed, pm.quantity_printed, pm.notes, pm.added_at,
           m.id, m.filename, m.filepath, m.filetype, m.filesize, m.thumbnail_path,
           m.print_time, m.print_weight, m.metadata
    FROM project_models pm
    JOIN models m ON m.id = pm.model_id
    WHERE pm.project_id = ?
    ORDER BY pm.added_at ASC
  `).all(id)
  return { ...project, models }
}

function createProject({ name, description = '', status = 'planning', target_date = null, color = '#7c3aed' }) {
  const result = db.prepare(`
    INSERT INTO projects (name, description, status, target_date, color)
    VALUES (?, ?, ?, ?, ?)
  `).run(name, description, status, target_date, color)
  return db.prepare('SELECT * FROM projects WHERE id = ?').get(result.lastInsertRowid)
}

function updateProject(id, fields) {
  const allowed = ['name', 'description', 'status', 'target_date', 'color']
  const sets = [], params = []
  for (const k of allowed) {
    if (k in fields) { sets.push(`${k} = ?`); params.push(fields[k]) }
  }
  if (!sets.length) return getProjectById(id)
  if ('status' in fields && fields.status === 'archived') {
    sets.push('archived_at = CURRENT_TIMESTAMP')
  } else if ('status' in fields && fields.status !== 'archived') {
    sets.push('archived_at = NULL')
  }
  params.push(id)
  db.prepare(`UPDATE projects SET ${sets.join(', ')} WHERE id = ?`).run(...params)
  return getProjectById(id)
}

function deleteProject(id) {
  db.prepare('DELETE FROM projects WHERE id = ?').run(id)
}

function addModelToProject(projectId, modelId, { quantity_needed = 1, notes = '' } = {}) {
  return db.prepare(`
    INSERT OR IGNORE INTO project_models (project_id, model_id, quantity_needed, notes)
    VALUES (?, ?, ?, ?)
  `).run(projectId, modelId, quantity_needed, notes)
}

function removeModelFromProject(projectId, modelId) {
  db.prepare('DELETE FROM project_models WHERE project_id = ? AND model_id = ?').run(projectId, modelId)
}

function updateProjectModel(projectId, modelId, fields) {
  const allowed = ['quantity_needed', 'quantity_printed', 'notes']
  const sets = [], params = []
  for (const k of allowed) {
    if (k in fields) { sets.push(`${k} = ?`); params.push(fields[k]) }
  }
  if (!sets.length) return
  params.push(projectId, modelId)
  db.prepare(`UPDATE project_models SET ${sets.join(', ')} WHERE project_id = ? AND model_id = ?`).run(...params)
}

function incrementProjectModelPrinted(projectId, modelId, delta = 1) {
  db.prepare(`
    UPDATE project_models
    SET quantity_printed = MAX(0, MIN(quantity_needed, quantity_printed + ?))
    WHERE project_id = ? AND model_id = ?
  `).run(delta, projectId, modelId)
}

function getProjectsForModel(modelId) {
  return db.prepare(`
    SELECT p.id, p.name, p.status, p.color,
           pm.quantity_needed, pm.quantity_printed
    FROM project_models pm
    JOIN projects p ON p.id = pm.project_id
    WHERE pm.model_id = ?
    ORDER BY (p.status = 'archived') ASC, p.name
  `).all(modelId)
}

function updateModelHash(id, hash) {
  db.prepare('UPDATE models SET content_hash = ? WHERE id = ?').run(hash, id)
}

function getModelsWithoutHash() {
  return db.prepare('SELECT id, filepath FROM models WHERE content_hash IS NULL ORDER BY id').all()
}

function getDuplicateGroups() {
  // Returns groups of models that share the same non-null hash, sorted oldest first within each group
  const rows = db.prepare(`
    SELECT m.id, m.filename, m.filepath, m.filetype, m.filesize, m.date_added,
           m.thumbnail_path, m.content_hash
    FROM models m
    WHERE m.content_hash IS NOT NULL
      AND m.content_hash IN (
        SELECT content_hash FROM models WHERE content_hash IS NOT NULL GROUP BY content_hash HAVING COUNT(*) > 1
      )
    ORDER BY m.content_hash, m.date_added ASC, m.id ASC
  `).all()

  const groups = {}
  for (const row of rows) {
    if (!groups[row.content_hash]) groups[row.content_hash] = []
    groups[row.content_hash].push(row)
  }
  return Object.values(groups)
}

module.exports = {
  init, getDb,
  upsertModel, updateModelThumbnail, clearAllThumbnails, get3mfModelsWithoutThumbnail, getModels, getModel, updateModel, updateRating, deleteModel, getModelByPath,
  getModelTags, addModelTags,
  addPrintHistory, getPrintHistory,
  getAllTags, setModelTags,
  getAllCollections, setModelCollections, createCollection,
  getStats, syncFts,
  getActivityByDay, getUnclassifiedCount, getMonthSummary,
  getQueue, addToQueue, removeFromQueue, markQueueItemPrinted,
  reorderQueue, promoteToNext, updateQueueNote, getQueueTotalTime,
  getPrinters, getPrinterById, createPrinter, updatePrinter, deletePrinter,
  setPrincipalPrinter, getPrinterRecentPrints, getPrinterCatalog,
  importPrinterFromCatalog, checkModelCompat,
  updateModelHash, getModelsWithoutHash, getDuplicateGroups,
  getProjects, getProjectById, createProject, updateProject, deleteProject,
  addModelToProject, removeModelFromProject, updateProjectModel,
  incrementProjectModelPrinted, getProjectsForModel
}
