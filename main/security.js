'use strict'

const path = require('path')

let watchFolder = null

function setWatchFolder(folder) {
  watchFolder = path.resolve(folder)
}

function getWatchFolder() {
  return watchFolder
}

function validatePathInWatchFolder(filePath) {
  if (!watchFolder) throw new Error('Watch folder not configured')
  const resolved = path.resolve(filePath)
  if (!resolved.startsWith(watchFolder + path.sep) && resolved !== watchFolder) {
    throw new Error(`Path traversal detected: ${filePath}`)
  }
  return resolved
}

function sanitizeString(val, maxLen = 1000) {
  if (typeof val !== 'string') return ''
  return val.slice(0, maxLen).replace(/\0/g, '')
}

function sanitizeInteger(val) {
  const n = parseInt(val, 10)
  if (isNaN(n)) throw new Error(`Invalid integer: ${val}`)
  return n
}

function sanitizeId(val) {
  const n = sanitizeInteger(val)
  if (n <= 0) throw new Error(`Invalid ID: ${val}`)
  return n
}

function sanitizeLang(val) {
  if (!['es', 'en'].includes(val)) throw new Error(`Invalid language: ${val}`)
  return val
}

function sanitizeTheme(val) {
  if (!['light', 'dark', 'system'].includes(val)) throw new Error(`Invalid theme: ${val}`)
  return val
}

function sanitizeCssColor(val) {
  if (typeof val !== 'string') return '#6c5ce7'
  const trimmed = val.trim()
  // Allow hex colors only (#rgb, #rrggbb, #rrggbbaa)
  if (/^#[0-9a-fA-F]{3}([0-9a-fA-F]{3}([0-9a-fA-F]{2})?)?$/.test(trimmed)) return trimmed
  return '#6c5ce7'
}

function sanitizeFiletype(val) {
  const ext = String(val).toLowerCase()
  if (!['stl', '3mf'].includes(ext)) throw new Error(`Invalid filetype: ${val}`)
  return ext
}

function isValidModelFile(filePath) {
  const ext = path.extname(filePath).toLowerCase()
  if (!['.stl', '.3mf'].includes(ext)) return false
  const base = path.basename(filePath)
  if (base.startsWith('.')) return false
  return true
}

module.exports = {
  setWatchFolder,
  getWatchFolder,
  validatePathInWatchFolder,
  sanitizeString,
  sanitizeInteger,
  sanitizeId,
  sanitizeLang,
  sanitizeTheme,
  sanitizeFiletype,
  sanitizeCssColor,
  isValidModelFile
}
