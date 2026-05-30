'use strict'

const fs = require('fs')
const path = require('path')

// ─── STL ─────────────────────────────────────────────────────────────────────

function parseSTL(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r')
    const header = Buffer.alloc(84)
    fs.readSync(fd, header, 0, 84, 0)
    fs.closeSync(fd)

    const triangleCount = header.readUInt32LE(80)
    if (!triangleCount || triangleCount > 50_000_000) {
      return { polygon_count: 0, dimensions: null, volume: null }
    }

    const stat = fs.statSync(filePath)
    const expectedSize = 84 + triangleCount * 50
    if (stat.size < expectedSize) {
      return { polygon_count: triangleCount, dimensions: null, volume: null }
    }

    const triBuffer = Buffer.alloc(triangleCount * 50)
    const fd2 = fs.openSync(filePath, 'r')
    fs.readSync(fd2, triBuffer, 0, triangleCount * 50, 84)
    fs.closeSync(fd2)

    let minX = Infinity, minY = Infinity, minZ = Infinity
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
    let volume = 0

    for (let i = 0; i < triangleCount; i++) {
      const offset = i * 50
      const v = []
      for (let j = 0; j < 3; j++) {
        const x = triBuffer.readFloatLE(offset + 12 + j * 12)
        const y = triBuffer.readFloatLE(offset + 12 + j * 12 + 4)
        const z = triBuffer.readFloatLE(offset + 12 + j * 12 + 8)
        v.push({ x, y, z })
        if (x < minX) minX = x; if (y < minY) minY = y; if (z < minZ) minZ = z
        if (x > maxX) maxX = x; if (y > maxY) maxY = y; if (z > maxZ) maxZ = z
      }
      volume += (v[0].x * (v[1].y * v[2].z - v[1].z * v[2].y)) / 6
    }

    return {
      polygon_count: triangleCount,
      dimensions: {
        x: Math.abs(maxX - minX).toFixed(1),
        y: Math.abs(maxY - minY).toFixed(1),
        z: Math.abs(maxZ - minZ).toFixed(1)
      },
      volume: (Math.abs(volume) / 1000).toFixed(1)
    }
  } catch (_) {
    return { polygon_count: 0, dimensions: null, volume: null }
  }
}

// ─── 3MF ─────────────────────────────────────────────────────────────────────

function parse3MF(filePath) {
  const result = {
    model_name: null,
    author: null,
    object_count: 0,
    polygon_count: 0,
    dimensions: null,
    volume: null,
    // Bambu-specific (populated if sliced)
    printProfile: null,
    printTimeMinutes: null,
    filamentColors: null,
    filamentTypes: null,
    totalWeightG: null,
    printerModel: null,
    nozzleDiameter: null
  }

  try {
    const AdmZip = require('adm-zip')
    const zip = new AdmZip(filePath)
    const entries = zip.getEntries()
    const byName = {}
    for (const e of entries) byName[e.entryName.toLowerCase()] = e

    // ── Geometry + basic metadata ──────────────────────────────────────────
    const geoEntries = entries
      .filter(e =>
        (e.entryName.startsWith('3D/Objects/') && e.entryName.endsWith('.model')) ||
        e.entryName === '3D/3dmodel.model'
      )
      .sort((a, b) => a.entryName.localeCompare(b.entryName))
      .slice(0, 8) // safety limit

    let minX = Infinity, minY = Infinity, minZ = Infinity
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
    let totalPolygons = 0
    let hasGeometry = false

    const GEO_LIMIT = 40 * 1024 * 1024 // 40 MB uncompressed

    for (const entry of geoEntries) {
      try {
        const uncompressedSize = entry.header.size

        // For small files, read once and extract everything
        if (uncompressedSize <= GEO_LIMIT) {
          const content = zip.readAsText(entry)

          // Basic metadata (first file wins)
          if (!result.model_name) {
            const nm = content.match(/<metadata[^>]+name=["']Title["'][^>]*>([^<]+)<\/metadata>/i)
            const au = content.match(/<metadata[^>]+name=["']Designer["'][^>]*>([^<]+)<\/metadata>/i)
            if (nm) result.model_name = nm[1].trim()
            if (au) result.author = au[1].trim()
          }
          const objs = content.match(/<object\s/gi)
          if (objs) result.object_count += objs.length

          const tris = content.match(/<triangle\s/gi)
          if (tris) totalPolygons += tris.length

          const vRe = /<vertex\s+x="([^"]+)"\s+y="([^"]+)"\s+z="([^"]+)"/g
          let m
          while ((m = vRe.exec(content)) !== null) {
            const x = parseFloat(m[1]), y = parseFloat(m[2]), z = parseFloat(m[3])
            if (isNaN(x) || isNaN(y) || isNaN(z)) continue
            if (x < minX) minX = x; if (y < minY) minY = y; if (z < minZ) minZ = z
            if (x > maxX) maxX = x; if (y > maxY) maxY = y; if (z > maxZ) maxZ = z
            hasGeometry = true
          }
        } else {
          // Large geometry file: skip entirely to avoid blocking
          // (metadata like Title/Designer is in 3D/3dmodel.model which is always small)
        }
      } catch (_) {}
    }

    if (totalPolygons > 0) result.polygon_count = totalPolygons
    if (hasGeometry && minX !== Infinity) {
      result.dimensions = {
        x: Math.abs(maxX - minX).toFixed(1),
        y: Math.abs(maxY - minY).toFixed(1),
        z: Math.abs(maxZ - minZ).toFixed(1)
      }
    }

    // ── Bambu plate JSON ───────────────────────────────────────────────────
    const plateEntries = entries
      .filter(e => /metadata\/plate_\d+\.json$/i.test(e.entryName))
      .sort((a, b) => a.entryName.localeCompare(b.entryName))

    if (plateEntries.length > 0) {
      try {
        const plate = JSON.parse(zip.readAsText(plateEntries[0]))

        if (plate.print_settings_id) result.printProfile = plate.print_settings_id
        if (plate.nozzle_diameter) {
          const nd = parseFloat(plate.nozzle_diameter)
          if (!isNaN(nd) && nd > 0) result.nozzleDiameter = String(Math.round(nd * 100) / 100)
        }

        const secs = Number(plate.prediction ?? plate.print_time ?? 0)
        if (secs > 0) result.printTimeMinutes = Math.round(secs / 60)

        if (Array.isArray(plate.filament_colors) && plate.filament_colors.length)
          result.filamentColors = plate.filament_colors

        if (Array.isArray(plate.filament_types) && plate.filament_types.length)
          result.filamentTypes = plate.filament_types

        // Weight: try multiple field names Bambu uses across versions
        const weights = plate.filament_used_g ?? plate.filament_weight ?? plate.weight_g
        if (Array.isArray(weights))
          result.totalWeightG = Math.round(weights.reduce((s, v) => s + Number(v || 0), 0) * 10) / 10
        else if (weights != null)
          result.totalWeightG = Math.round(Number(weights) * 10) / 10
      } catch (_) {}
    }

    // ── Printer model (slice_info.config or model_settings.config) ─────────
    const configCandidates = ['metadata/slice_info.config', 'metadata/model_settings.config']
    for (const key of configCandidates) {
      if (result.printerModel) break
      const entry = byName[key]
      if (!entry) continue
      try {
        const content = zip.readAsText(entry)
        const m = content.match(/key=["']printer_model["'][^>]*value=["']([^"']+)["']/i)
               ?? content.match(/key=["']printer_model_id["'][^>]*value=["']([^"']+)["']/i)
               ?? content.match(/<printer_model[^>]*>([^<]+)<\/printer_model>/i)
        if (m) result.printerModel = m[1].trim()
      } catch (_) {}
    }

    // ── project_settings.config — printer, nozzle, filament types, print profile ──
    const psEntry = byName['metadata/project_settings.config']
    if (psEntry) {
      try {
        const ps = JSON.parse(zip.readAsText(psEntry))

        // Printer model — direct field (e.g. "Bambu Lab A1")
        if (!result.printerModel && ps.printer_model)
          result.printerModel = String(ps.printer_model).trim()

        // Print profile — direct field (fallback if not in plate JSON)
        if (!result.printProfile && ps.print_settings_id)
          result.printProfile = String(ps.print_settings_id).trim()

        // Nozzle diameter — cleaner value than the plate JSON float
        if (!result.nozzleDiameter && Array.isArray(ps.nozzle_diameter) && ps.nozzle_diameter.length) {
          const nd = parseFloat(ps.nozzle_diameter[0])
          if (!isNaN(nd) && nd > 0) result.nozzleDiameter = String(nd)
        }

        // Filament types from project settings (fallback if not in plate JSON)
        if (!result.filamentTypes && Array.isArray(ps.filament_type) && ps.filament_type.some(v => v)) {
          const types = ps.filament_type.filter(v => v && v.trim())
          if (types.length) result.filamentTypes = types
        }
      } catch (_) {}
    }

    // ── filament_settings_N.config — filament type from inherits (last resort) ──
    if (!result.filamentTypes) {
      const filamentConfigs = entries
        .filter(e => /metadata\/filament_settings_\d+\.config$/i.test(e.entryName))
        .sort((a, b) => a.entryName.localeCompare(b.entryName))

      const types = []
      for (const fc of filamentConfigs) {
        try {
          const fc_data = JSON.parse(zip.readAsText(fc))
          // "inherits": "Generic PLA" → extract "PLA"
          const inherits = fc_data.inherits || fc_data.filament_settings_id?.[0] || ''
          const typeMatch = inherits.match(/\b(PLA\+?|PETG|ABS|ASA|TPU|PA|PC|PVA|HIPS|CF|Nylon)\b/i)
          if (typeMatch) types.push(typeMatch[1].toUpperCase())
          else if (inherits) {
            // Use the last word of inherits as type
            const words = inherits.trim().split(/\s+/)
            types.push(words[words.length - 1])
          }
        } catch (_) {}
      }
      if (types.length) result.filamentTypes = types
    }

    // Filament colors from plate JSON may have been populated already;
    // also try project_settings.config filament_colour (Bambu stores it there)
    if (!result.filamentColors && psEntry) {
      try {
        const ps = JSON.parse(zip.readAsText(psEntry))
        const colors = ps.filament_colour ?? ps.filament_color
        if (Array.isArray(colors) && colors.some(c => c && c !== '#00000000')) {
          result.filamentColors = colors
            .map(c => c && c.length === 9 ? c.slice(0, 7) : c) // strip alpha
            .filter(c => c && /^#[0-9a-f]{6}$/i.test(c))
          if (!result.filamentColors.length) result.filamentColors = null
        }
      } catch (_) {}
    }
  } catch (_) {}

  return result
}

// ─── Public ──────────────────────────────────────────────────────────────────

function extract(filePath) {
  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.stl') return parseSTL(filePath)
  if (ext === '.3mf') return parse3MF(filePath)
  return {}
}

module.exports = { extract, parseSTL, parse3MF }
