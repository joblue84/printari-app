'use strict'

// Cada regla: tag a asignar + keywords (substring en el nombre/ruta en minúsculas)
// y opcionalmente patterns (regex sobre el nombre sin extensión).
const RULES = [
  {
    tag: 'funcional',
    keywords: [
      'soporte','holder','mount','bracket','clip','hook','gancho','stand','base',
      'organizer','organizador','cable','usb','fix','repair','adaptor','adaptador',
      'jig','fixture','hinge','bisagra','latch','pestillo','spacer','separator',
      'separador','wall','pared','shelf','estante','handle','mango','knob','perilla',
    ],
  },
  {
    tag: 'herramienta',
    keywords: [
      'tool','herramienta','wrench','llave','gauge','caliber','calibrador',
      'clamp','abrazadera','drill','taladradora','screwdriver','destornillador',
      'hammer','martillo','pliers','alicate','cutter','spatula','espatula',
    ],
  },
  {
    tag: 'decoración',
    keywords: [
      'vase','vaso','jarrón','jarron','sculpture','escultura','art','arte',
      'decor','decoracion','decoración','ornament','adorno','bust','busto',
      'statue','estatua','flower','flor','pot','maceta','lamp','lampara','lámpara',
      'candle','vela','trophy','trofeo','figurine','planter','plantador',
    ],
  },
  {
    tag: 'miniatura',
    keywords: [
      'miniature','miniatura','dungeon','monster','monstruo','knight','caballero',
      'wizard','warrior','guerrero','goblin','elf','elfo','orc','orco','undead',
      'dnd','warhammer','pathfinder','terrain','terreno','tabletop','wargame',
      'rpg','npc','hero','heroe','villain','villano','mage','mago','paladin',
    ],
    patterns: [/dragon/i],
  },
  {
    tag: 'prototipo',
    keywords: [
      'prototype','prototipo','draft','borrador','concept','experimento',
      'iteration','revision','wip',
    ],
    patterns: [/_?v\d+$/i, /^test[_\s]/, /[_\s]test$/, /^wip[_\s]/, /[_\s]wip$/],
  },
  {
    tag: 'electrónica',
    keywords: [
      'raspberry','arduino','pcb','gpio','electronics','electronica','electrónica',
      'enclosure','casing','esp32','esp8266','rpi','pi zero','nano','uno','mega',
      'case pi','pi case','relay','relay','sensor','connector','connector',
    ],
  },
  {
    tag: 'cosplay',
    keywords: [
      'cosplay','costume','disfraz','armor','armadura','helmet','casco',
      'sword','espada','shield','escudo','prop','pauldron','bracer','gauntlet',
      'gorget','spaulder','greave','cuisse','vambrace',
    ],
  },
  {
    tag: 'juguete',
    keywords: [
      'toy','juguete','kids','niños','baby','bebe','bebé','lego','brick',
      'fidget','spinner','puzzle','jigsaw','train','tren','car','coche',
      'rocket','cohete','plane','avion','avión','boat','barco',
    ],
  },
  {
    tag: 'cocina',
    keywords: [
      'kitchen','cocina','utensil','utensilio','spoon','cuchara','fork',
      'tenedor','cup','taza','glass','vaso','dispenser','dispensador',
      'cookie','cutter','cortador','spatula','espatula','grater','rallador',
    ],
  },
  {
    tag: 'joyería',
    keywords: [
      'ring','anillo','pendant','colgante','bracelet','pulsera','necklace',
      'collar','earring','pendiente','jewelry','joya','charm','brooch','broche',
    ],
  },
  {
    tag: 'animal',
    keywords: [
      'dog','perro','cat','gato','bird','pajaro','pájaro','fish','pez',
      'rabbit','conejo','horse','caballo','dinosaur','dinosaurio','animal',
      'wolf','lobo','bear','oso','fox','zorro','owl','buho','búho',
      'turtle','tortuga','frog','rana','snake','serpiente','lion','leon','león',
      'tiger','tigre','elephant','elefante','whale','ballena',
    ],
  },
  {
    tag: 'juego',
    keywords: [
      'chess','ajedrez','dice','dado','meeple','token','board','tablero',
      'checkers','damas','backgammon','domino','poker','card holder',
    ],
  },
]

// Palabras que identifican la categoría en segmentos de carpeta
const FOLDER_RULES = [
  { tag: 'miniatura',   keywords: ['miniatures','minis','miniaturas','wargame','tabletop','dnd','rpg'] },
  { tag: 'cosplay',     keywords: ['cosplay','props','armors','costumes'] },
  { tag: 'funcional',   keywords: ['functional','funcional','household','casa','hogar','tools'] },
  { tag: 'decoración',  keywords: ['decor','decoration','decoracion','art','arte','vases'] },
  { tag: 'electrónica', keywords: ['electronics','electronica','arduino','raspberry','cases'] },
  { tag: 'juguete',     keywords: ['toys','juguetes','kids','niños','games'] },
]

/**
 * Devuelve un array de nombres de tag sugeridos para un archivo.
 * @param {string} filename  - nombre del archivo sin ruta
 * @param {string} filepath  - ruta absoluta completa
 */
function suggestTags(filename, filepath) {
  const tags = new Set()

  // Nombre sin extensión, normalizado
  const stem = filename.replace(/\.(stl|3mf)$/i, '')
    .toLowerCase()
    .replace(/[-_.+]/g, ' ')

  // Últimos 4 segmentos de la ruta (excluido el archivo)
  const segments = filepath.split(/[/\\]/).slice(0, -1).slice(-4)
    .map(s => s.toLowerCase().replace(/[-_.+]/g, ' '))
    .join(' ')

  for (const rule of RULES) {
    const hit = rule.keywords.some(kw => stem.includes(kw)) ||
                (rule.patterns || []).some(p => p.test(stem))
    if (hit) tags.add(rule.tag)
  }

  for (const rule of FOLDER_RULES) {
    const hit = rule.keywords.some(kw => segments.includes(kw))
    if (hit) tags.add(rule.tag)
  }

  return [...tags]
}

module.exports = { suggestTags }
