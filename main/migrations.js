'use strict'

// Each migration runs once and is recorded in schema_migrations.
// Add new entries at the END of the array — never reorder or delete.
const MIGRATIONS = [
  {
    name: '001_rating',
    up(db) {
      db.exec('ALTER TABLE models ADD COLUMN rating INTEGER DEFAULT NULL')
    }
  },
  {
    name: '002_status',
    up(db) {
      db.exec("ALTER TABLE models ADD COLUMN status TEXT DEFAULT 'new'")
      // Migrate existing print_status values to the new column
      db.exec(`UPDATE models SET status = print_status
               WHERE print_status IN ('pending','printing','printed','failed')`)
      db.exec(`UPDATE models SET status = 'new'
               WHERE print_status = '' OR print_status IS NULL`)
    }
  },
  {
    name: '003_print_history',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS print_history (
          id               INTEGER PRIMARY KEY AUTOINCREMENT,
          model_id         INTEGER NOT NULL,
          printer_name     TEXT,
          slicer_name      TEXT,
          profile_name     TEXT,
          printed_at       TEXT,
          result           TEXT NOT NULL DEFAULT 'success',
          failure_type     TEXT,
          failure_notes    TEXT,
          duration_minutes INTEGER,
          material_grams   REAL,
          filament_type    TEXT,
          filament_color_hex TEXT,
          source_job_id    TEXT,
          created_at       TEXT DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY(model_id) REFERENCES models(id) ON DELETE CASCADE
        )
      `)
      db.exec('CREATE INDEX IF NOT EXISTS idx_history_model ON print_history(model_id)')
    }
  },
  {
    name: '004_printers',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS printer_catalog (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          brand TEXT NOT NULL, model TEXT NOT NULL, type TEXT DEFAULT 'fdm',
          volume_x REAL, volume_y REAL, volume_z REAL,
          nozzle_diameter REAL DEFAULT 0.4,
          max_hotend_temp INTEGER, max_bed_temp INTEGER,
          closed_chamber INTEGER DEFAULT 0, auto_leveling INTEGER DEFAULT 1,
          connectivity TEXT, display TEXT, multicolor_system TEXT, firmware TEXT,
          compatible_nozzles TEXT, compatible_materials TEXT, default_slicer TEXT
        )
      `)
      db.exec(`
        CREATE TABLE IF NOT EXISTS printers (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL, brand TEXT NOT NULL, model TEXT NOT NULL,
          type TEXT DEFAULT 'fdm', origin TEXT DEFAULT 'catalog',
          status TEXT DEFAULT 'active',
          is_principal INTEGER DEFAULT 0, is_favorite INTEGER DEFAULT 0,
          volume_x REAL, volume_y REAL, volume_z REAL,
          nozzle_diameter REAL DEFAULT 0.4,
          max_hotend_temp INTEGER, max_bed_temp INTEGER,
          closed_chamber INTEGER DEFAULT 0, auto_leveling INTEGER DEFAULT 0,
          connectivity TEXT, display TEXT, multicolor_system TEXT, firmware TEXT,
          compatible_nozzles TEXT, compatible_materials TEXT,
          default_slicer TEXT, default_profile TEXT,
          custom_image_path TEXT, printer_id_code TEXT,
          notes TEXT DEFAULT '',
          date_added INTEGER DEFAULT (unixepoch()),
          last_used INTEGER
        )
      `)
      db.exec(`
        CREATE TABLE IF NOT EXISTS printer_prints (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          printer_id INTEGER REFERENCES printers(id) ON DELETE CASCADE,
          model_id INTEGER REFERENCES models(id) ON DELETE SET NULL,
          status TEXT DEFAULT 'success',
          material TEXT, duration_minutes INTEGER, filament_grams REAL,
          fail_at_percent INTEGER, date INTEGER DEFAULT (unixepoch()), notes TEXT
        )
      `)
      db.exec('CREATE INDEX IF NOT EXISTS idx_pp_printer ON printer_prints(printer_id)')

      // Seed printer catalog
      const ins = db.prepare(`
        INSERT INTO printer_catalog
          (brand, model, type, volume_x, volume_y, volume_z, nozzle_diameter,
           max_hotend_temp, max_bed_temp, closed_chamber, auto_leveling,
           connectivity, display, multicolor_system, firmware,
           compatible_nozzles, compatible_materials, default_slicer)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      `)
      const N = '["0.2","0.4","0.6","0.8"]'
      const catalog = [
        ['Bambu Lab','A1','fdm',256,256,256,0.4,300,100,0,1,'Wi-Fi, LAN','Táctil 2.4"','AMS Lite','Bambu OS',N,'["PLA","PETG","TPU","ABS","ASA"]','Bambu Studio'],
        ['Bambu Lab','A1 Combo','fdm',256,256,256,0.4,300,100,0,1,'Wi-Fi, LAN','Táctil 2.4"','AMS','Bambu OS',N,'["PLA","PETG","TPU","ABS","ASA"]','Bambu Studio'],
        ['Bambu Lab','P1P','fdm',256,256,256,0.4,300,100,0,1,'Wi-Fi, LAN','Sin pantalla','AMS','Bambu OS',N,'["PLA","PETG","TPU","ABS","ASA"]','Bambu Studio'],
        ['Bambu Lab','P1S','fdm',256,256,256,0.4,300,100,1,1,'Wi-Fi, LAN, Ethernet','Sin pantalla','AMS','Bambu OS',N,'["PLA","PETG","TPU","ABS","ASA","PA","PC"]','Bambu Studio'],
        ['Bambu Lab','X1C','fdm',256,256,256,0.4,300,110,1,1,'Wi-Fi, LAN, Ethernet','Táctil 5"','AMS','Bambu OS',N,'["PLA","PETG","TPU","ABS","ASA","PA","PC","PVA"]','Bambu Studio'],
        ['Bambu Lab','X1E','fdm',256,256,256,0.4,320,120,1,1,'Wi-Fi, LAN, Ethernet','Táctil 5"','AMS','Bambu OS',N,'["PLA","PETG","TPU","ABS","ASA","PA","PC","PVA"]','Bambu Studio'],
        ['Prusa Research','MK4S','fdm',250,210,220,0.4,290,100,0,1,'Wi-Fi, Ethernet','LCD','—','Prusa Firmware',N,'["PLA","PETG","ASA","ABS","Flex","Nylon"]','PrusaSlicer'],
        ['Prusa Research','XL','fdm',360,360,360,0.4,290,115,0,1,'Wi-Fi, Ethernet','LCD','Multitool','Prusa Firmware',N,'["PLA","PETG","ASA","ABS","Flex","Nylon","PC"]','PrusaSlicer'],
        ['Prusa Research','MINI+','fdm',180,180,180,0.4,280,100,0,0,'Wi-Fi, Ethernet','LCD','—','Prusa Firmware',N,'["PLA","PETG","ASA","ABS","Flex"]','PrusaSlicer'],
        ['Creality','Ender 3 V3 KE','fdm',220,220,250,0.4,300,100,0,1,'Wi-Fi','LCD','—','Creality OS',N,'["PLA","PETG","TPU","ABS"]','Creality Print'],
        ['Creality','K1','fdm',220,220,250,0.4,300,100,1,1,'Wi-Fi','Táctil 4.3"','—','Creality OS',N,'["PLA","PETG","TPU","ABS","ASA"]','Creality Print'],
        ['Creality','K1 Max','fdm',300,300,300,0.4,300,100,1,1,'Wi-Fi','Táctil 4.3"','—','Creality OS',N,'["PLA","PETG","TPU","ABS","ASA"]','Creality Print'],
        ['Elegoo','Neptune 4 Pro','fdm',225,225,265,0.4,300,110,0,1,'Wi-Fi','LCD','—','—',N,'["PLA","PETG","TPU","ABS","ASA"]','Elegoo Cura'],
        ['Voron','2.4','fdm',350,350,350,0.4,300,110,1,0,'Wi-Fi (Klipper)','—','—','Klipper + Fluidd',N,'["PLA","PETG","ABS","ASA","PC","Nylon"]','Klipper + Fluidd'],
        ['Voron','Trident','fdm',250,250,250,0.4,300,110,1,1,'Wi-Fi (Klipper)','—','—','Klipper + Fluidd',N,'["PLA","PETG","ABS","ASA","PC","Nylon"]','Klipper + Fluidd'],
        ['AnkerMake','M5C','fdm',220,220,250,0.4,260,100,0,1,'Wi-Fi','LCD','—','AnkerMake OS',N,'["PLA","PETG","TPU","ABS"]','AnkerMake Slicer'],
        ['Bambu Lab','A1 Mini','fdm',180,180,180,0.4,300,85,0,1,'Wi-Fi, LAN','Táctil 2.4"','AMS Lite','Bambu OS','["0.4"]','["PLA","PETG","TPU"]','Bambu Studio'],
        ['Bambu Lab','A1 Mini Combo','fdm',180,180,180,0.4,300,85,0,1,'Wi-Fi, LAN','Táctil 2.4"','AMS Lite','Bambu OS','["0.4"]','["PLA","PETG","TPU"]','Bambu Studio'],
      ]
      for (const row of catalog) ins.run(...row)
    }
  },
  {
    name: '005_printer_images',
    up(db) {
      // image_url en el catálogo — poblable vía manifest externo
      try { db.exec("ALTER TABLE printer_catalog ADD COLUMN image_url TEXT") } catch (_) {}
    }
  },
  {
    name: '006_content_hash',
    up(db) {
      try { db.exec("ALTER TABLE models ADD COLUMN content_hash TEXT DEFAULT NULL") } catch (_) {}
      db.exec("CREATE INDEX IF NOT EXISTS idx_models_hash ON models(content_hash) WHERE content_hash IS NOT NULL")
    }
  },
  {
    name: '007_projects',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS projects (
          id          INTEGER PRIMARY KEY AUTOINCREMENT,
          name        TEXT NOT NULL,
          description TEXT DEFAULT '',
          status      TEXT NOT NULL DEFAULT 'planning',
          target_date TEXT,
          color       TEXT DEFAULT '#7c3aed',
          created_at  TEXT DEFAULT CURRENT_TIMESTAMP,
          archived_at TEXT
        )
      `)
      db.exec(`
        CREATE TABLE IF NOT EXISTS project_models (
          project_id       INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          model_id         INTEGER NOT NULL REFERENCES models(id) ON DELETE CASCADE,
          quantity_needed  INTEGER NOT NULL DEFAULT 1,
          quantity_printed INTEGER NOT NULL DEFAULT 0,
          notes            TEXT DEFAULT '',
          added_at         TEXT DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (project_id, model_id)
        )
      `)
      db.exec('CREATE INDEX IF NOT EXISTS idx_project_models_model ON project_models(model_id)')
      db.exec('CREATE INDEX IF NOT EXISTS idx_projects_status ON projects(status)')
    }
  }
]

function runMigrations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT NOT NULL UNIQUE,
      applied_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `)

  const applied = new Set(
    db.prepare('SELECT name FROM schema_migrations').all().map(r => r.name)
  )

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.name)) continue
    migration.up(db)
    db.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(migration.name)
  }
}

module.exports = { runMigrations }
