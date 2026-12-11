import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionRateLimit } from 'claude-code'

import type { BigMessage, Budget } from '../types'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const WEEK = 7 * 24 * HOUR
/** Le temps pour renvoyer un message bloqué par le frein. */
const CONFIRM_MS = 2 * MINUTE
/** Combien de temps le frein reste levé après une confirmation. */
const PASS_MS = 30 * MINUTE

const DAY_NAMES = ['dim', 'lun', 'mar', 'mer', 'jeu', 'ven', 'sam']

const budget = atom({ plugin: 'budget-quotidien', key: 'budget' } as const, null)
const bigMessage = atom({ plugin: 'budget-quotidien', key: 'bigMessage' } as const, null)

type DayStart = { day: number; used: number }
type Warned = { day: number; level: number }
type HistoryEntry = { day: number; used: number; perDay: number; isRest: boolean }
type Pending = { text: string; at: number }
type Biggest = { day: number; cost: number }

/**
 * Un message est « gros » s'il coûte au moins 2 % de la semaine et au moins
 * 15 % du budget du jour. En dessous, rien ne s'affiche.
 */
function isBig(cost: number, perDay: number): boolean {
  return cost >= 2 && cost >= perDay * 0.15
}

// ─── Petits outils ────────────────────────────────────────────────────────────

/** 10,3 % */
function pct(n: number): string {
  return `${(Math.round(n * 10) / 10).toString().replace('.', ',')} %`
}

/** 2 j 5 h, 5 h 20, 40 min */
function duration(ms: number): string {
  const total = Math.max(0, Math.round(ms / MINUTE))
  const days = Math.floor(total / 1440)
  const hours = Math.floor((total % 1440) / 60)
  const minutes = total % 60
  if (days > 0) return hours > 0 ? `${days} j ${hours} h` : `${days} j`
  if (hours > 0) return minutes > 0 && hours < 10 ? `${hours} h ${String(minutes).padStart(2, '0')}` : `${hours} h`
  return `${minutes} min`
}

/** ▰▰▰▰▱▱▱▱▱▱▱▱▱▱ : `full` en couleur, `rest` en gris. */
function bar(used: number, total: number, cells = 14): { full: string; rest: string } {
  const ratio = total > 0 ? Math.min(1, Math.max(0, used / total)) : used > 0 ? 1 : 0
  const filled = Math.round(ratio * cells)
  return { full: '▰'.repeat(filled), rest: '▱'.repeat(cells - filled) }
}

function barText(used: number, total: number, cells?: number): string {
  const { full, rest } = bar(used, total, cells)
  return full + rest
}

/** Minuit (heure locale) du jour qui contient `ms`. */
function startOfDay(ms: number): number {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** Minuit du jour suivant (juste aussi aux changements d'heure). */
function nextDay(dayStart: number): number {
  const d = new Date(dayStart)
  d.setDate(d.getDate() + 1)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

function dayName(ms: number): string {
  return DAY_NAMES[new Date(ms).getDay()]
}

function clock(ms: number): string {
  const d = new Date(ms)
  return `${dayName(ms)}. ${d.getHours()} h ${String(d.getMinutes()).padStart(2, '0')}`
}

async function restDays($: EngineInterface): Promise<number[]> {
  const v = await $.store.get('restDays')
  return Array.isArray(v) ? (v as number[]) : []
}

async function isBrakeOn($: EngineInterface): Promise<boolean> {
  return (await $.store.get('frein')) !== false
}

/** Désactivées par défaut tant qu'elles sont en test : /budget gros on pour les activer. */
async function isBigAlertOn($: EngineInterface): Promise<boolean> {
  return (await $.store.get('grosMessages')) === true
}

// ─── Calcul du budget ─────────────────────────────────────────────────────────

/**
 * Budget d'aujourd'hui = ce qui restait à minuit × (poids d'aujourd'hui ÷ somme
 * des poids des jours restants). Un jour de travail pèse 1, un jour de repos 0,
 * et le jour de la remise à zéro la part du jour qui la précède.
 */
async function refresh($: EngineInterface, limits: SessionRateLimit[]): Promise<void> {
  const week = limits.find(l => l.kind === 'seven_day')
  if (!week?.resetsAt) return

  const resetAt = Date.parse(week.resetsAt)
  if (Number.isNaN(resetAt)) return

  const now = await $.clock.now()
  const today = startOfDay(now)
  const rest = await restDays($)

  let start = (await $.store.get('dayStart2')) as DayStart | undefined
  if (!start || start.day !== today || start.used > week.percentUsed) {
    start = { day: today, used: week.percentUsed }
    await $.store.set('dayStart2', start)
  }

  let total = 0
  let todayWeight = 0
  let daysLeft = 0
  for (let s = today; s < resetAt; s = nextDay(s)) {
    const e = nextDay(s)
    const isRestDay = rest.includes(new Date(s).getDay())
    const weight = isRestDay ? 0 : s === today ? 1 : Math.min(1, (resetAt - s) / (e - s))
    if (s === today) todayWeight = weight
    if (weight > 0) daysLeft += 1
    total += weight
  }

  const isRest = rest.includes(new Date(today).getDay())
  const remaining = Math.max(0, 100 - start.used)
  const b: Budget = {
    perDay: total > 0 ? (remaining * todayWeight) / total : isRest ? 0 : remaining,
    usedToday: Math.max(0, week.percentUsed - start.used),
    weekUsed: week.percentUsed,
    daysLeft,
    msToReset: Math.max(0, resetAt - now),
    isRest,
  }
  await update($, budget, () => b)
  await record($, today, b)
  await warn($, b, today)
}

/** Garde la consommation de chaque jour pour l'historique (14 jours au plus). */
async function record($: EngineInterface, today: number, b: Budget): Promise<void> {
  const v = await $.store.get('history')
  const history = Array.isArray(v) ? (v as HistoryEntry[]) : []
  const entry: HistoryEntry = { day: today, used: b.usedToday, perDay: b.perDay, isRest: b.isRest }
  const next = [...history.filter(h => h.day !== today), entry].sort((x, y) => x.day - y.day).slice(-14)
  await $.store.set('history', next)
}

function isOver(b: Budget): boolean {
  return b.isRest ? b.usedToday > 0 : b.usedToday >= b.perDay
}

/** Une alerte par jour à 80 %, puis une à 100 % du budget du jour. */
async function warn($: EngineInterface, b: Budget, today: number): Promise<void> {
  const level = isOver(b) ? 2 : !b.isRest && b.usedToday >= b.perDay * 0.8 ? 1 : 0
  const warned = (await $.store.get('warned2')) as Warned | undefined
  const already = warned?.day === today ? warned.level : 0
  if (level <= already) return

  await $.store.set('warned2', { day: today, level })
  if (b.isRest) {
    $.ui.toast(`Aujourd'hui est un jour de repos : tu as déjà utilisé ${pct(b.usedToday)} de ta semaine.`)
  } else if (level === 2) {
    $.ui.toast(`Budget du jour atteint (${pct(b.usedToday)} sur ${pct(b.perDay)}).`)
  } else {
    $.ui.toast(`80 % du budget du jour utilisé (${pct(b.usedToday)} sur ${pct(b.perDay)}).`)
  }
}

// ─── /budget ──────────────────────────────────────────────────────────────────

async function details($: EngineInterface, b: Budget): Promise<string> {
  const now = await $.clock.now()
  const elapsed = Math.max(HOUR, WEEK - b.msToReset)
  const perMs = b.weekUsed / elapsed
  const left = b.perDay - b.usedToday
  const rest = await restDays($)

  const lines: string[] = []
  if (b.isRest) {
    lines.push(`Aujourd'hui : jour de repos. Utilisé : ${pct(b.usedToday)}.`)
  } else {
    lines.push(`Aujourd'hui : ${pct(b.usedToday)} utilisés sur ${pct(b.perDay)}  ${barText(b.usedToday, b.perDay)}`)
    lines.push(left >= 0 ? `Il te reste ${pct(left)} pour aujourd'hui.` : `Tu as dépassé de ${pct(-left)} aujourd'hui.`)
  }
  const biggest = (await $.store.get('biggest')) as Biggest | undefined
  if (biggest && biggest.day === startOfDay(now)) {
    lines.push(`Plus gros message aujourd'hui : ${pct(biggest.cost)}.`)
  }
  lines.push('')
  lines.push(`Semaine : ${pct(b.weekUsed)} utilisés, ${pct(Math.max(0, 100 - b.weekUsed))} restants  ${barText(b.weekUsed, 100)}`)
  lines.push(`Remise à zéro dans ${duration(b.msToReset)} (${b.daysLeft} jour${b.daysLeft > 1 ? 's' : ''} de travail restant${b.daysLeft > 1 ? 's' : ''}).`)
  if (perMs > 0 && b.weekUsed < 100) {
    const msToFull = (100 - b.weekUsed) / perMs
    lines.push(
      msToFull < b.msToReset
        ? `À ton rythme actuel, tu atteins 100 % dans ${duration(msToFull)}, avant la remise à zéro.`
        : 'À ton rythme actuel, tu ne dépasses pas ta limite cette semaine.',
    )
  }

  const v = await $.store.get('history')
  const history = (Array.isArray(v) ? (v as HistoryEntry[]) : []).filter(h => h.day > now - WEEK)
  if (history.length > 0) {
    lines.push('')
    lines.push('Jour par jour :')
    for (const h of history) {
      const label = h.day === startOfDay(now) ? "aujourd'hui" : dayName(h.day)
      const mark = h.isRest ? (h.used > 0 ? '  repos, dépassé' : '  repos') : h.used > h.perDay ? '  dépassé' : ''
      const scale = h.isRest ? 0 : h.perDay
      lines.push(`  ${label.padEnd(11)} ${barText(h.used, scale, 10)}  ${pct(h.used)} / ${pct(h.perDay)}${mark}`)
    }
  }

  lines.push('')
  lines.push(`Jours de repos : ${rest.length > 0 ? rest.map(d => DAY_NAMES[d]).join(', ') : 'aucun'}  (/budget repos sam dim)`)
  lines.push(`Frein : ${(await isBrakeOn($)) ? 'activé' : 'désactivé'}  (/budget frein on|off)`)
  lines.push(`Alertes gros messages : ${(await isBigAlertOn($)) ? 'activées' : 'désactivées'}  (/budget gros on|off)`)
  lines.push(`Heure locale lue par le mod : ${clock(now)}`)

  return lines.join('\n')
}

/** lun, lundi, Lundi → 1 ; inconnu → -1 */
function parseDay(word: string): number {
  const w = word.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').slice(0, 3)
  return DAY_NAMES.indexOf(w)
}

async function setRest($: EngineInterface, words: string[]): Promise<string> {
  if (words.length === 0) {
    const rest = await restDays($)
    return `Jours de repos : ${rest.length > 0 ? rest.map(d => DAY_NAMES[d]).join(', ') : 'aucun'}.\nPour les changer : /budget repos sam dim   ·   pour les enlever : /budget repos aucun`
  }
  if (['aucun', 'aucune', 'rien', 'none', 'off'].includes(words[0].toLowerCase())) {
    await $.store.set('restDays', [])
    await refreshNow($)
    return 'Plus de jours de repos : ton budget est réparti sur tous les jours.'
  }
  const days = words.map(parseDay)
  const bad = words.filter((_, i) => days[i] < 0)
  if (bad.length > 0) return `Jour inconnu : ${bad.join(', ')}. Utilise lun, mar, mer, jeu, ven, sam, dim.`
  const unique = [...new Set(days)].sort((a, b) => a - b)
  if (unique.length === 7) return 'Il faut au moins un jour qui ne soit pas un jour de repos.'
  await $.store.set('restDays', unique)
  await refreshNow($)
  return `Jours de repos : ${unique.map(d => DAY_NAMES[d]).join(', ')}. Ton budget est maintenant réparti sur les autres jours.`
}

async function refreshNow($: EngineInterface): Promise<void> {
  try {
    const usage = await $.session.usage()
    await refresh($, usage.rateLimits)
  } catch {
    // Les chiffres arriveront avec la prochaine réponse.
  }
}

// ─── Hooks ────────────────────────────────────────────────────────────────────

const BRAKED_ORIGINS = ['composer', 'bridge', 'sdk', 'unclassified']

export const register: Register = on => {
  /** La semaine utilisée (en %) au début du message en cours. */
  let turnStartWeek: number | null = null

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      const b = await read($, budget)
      turnStartWeek = b ? b.weekUsed : null
    }

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId !== undefined || turnStartWeek === null) return result

    const startWeek = turnStartWeek
    turnStartWeek = null
    if (!(await isBigAlertOn($))) {
      await update($, bigMessage, () => null)
      return result
    }
    await refreshNow($)
    const b = await read($, budget)
    if (!b) return result

    const cost = b.weekUsed - startWeek
    if (cost > 0 && isBig(cost, b.perDay)) {
      const now = await $.clock.now()
      const share = b.perDay > 0 ? Math.round((cost / b.perDay) * 100) : 100
      await update($, bigMessage, () => ({ cost, share }))
      $.ui.toast(`Gros message : ${pct(cost)} de ta semaine, soit ${share} % de ton budget du jour.`)
      const today = startOfDay(now)
      const biggest = (await $.store.get('biggest')) as Biggest | undefined
      if (!biggest || biggest.day !== today || cost > biggest.cost) {
        await $.store.set('biggest', { day: today, cost })
      }
    } else {
      await update($, bigMessage, () => null)
    }

    return result
  })

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    // Efface l'ancienne ligne d'état de la version 0.2 (la barre suffit).
    $.ui.status(undefined)
    await $.command.register({
      name: 'budget',
      description: 'Budget du jour : détail, jours de repos (repos sam dim), frein (frein on|off), gros messages (gros on|off)',
    })
    await refreshNow($)

    return result
  })

  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('rateLimits')) {
      try {
        await refresh($, e.rateLimits)
      } catch {
        // On garde le dernier budget affiché.
      }
    }

    return next(e)
  })

  on('command.run', { command: 'budget' }, async ($, e) => {
    const words = e.args.trim().split(/\s+/).filter(Boolean)
    const sub = (words[0] ?? '').toLowerCase()

    if (sub === 'frein') {
      const arg = (words[1] ?? '').toLowerCase()
      if (arg === 'on' || arg === 'off') {
        await $.store.set('frein', arg === 'on')
        return {
          text: arg === 'on'
            ? 'Frein activé : une fois ton budget du jour dépassé, il faudra renvoyer un message pour confirmer.'
            : 'Frein désactivé : le mod affiche et prévient, sans rien bloquer.',
          isTextDisplayOnly: true,
        }
      }
      return { text: `Frein : ${(await isBrakeOn($)) ? 'activé' : 'désactivé'}. Pour changer : /budget frein on  ou  /budget frein off`, isTextDisplayOnly: true }
    }

    if (sub === 'gros') {
      const arg = (words[1] ?? '').toLowerCase()
      if (arg === 'on' || arg === 'off') {
        await $.store.set('grosMessages', arg === 'on')
        if (arg === 'off') await update($, bigMessage, () => null)
        return {
          text: arg === 'on'
            ? 'Alertes gros messages activées : un message qui coûte au moins 2 % de ta semaine sera signalé.'
            : 'Alertes gros messages désactivées : plus de notification ni de mention dans la barre.',
          isTextDisplayOnly: true,
        }
      }
      return {
        text: `Alertes gros messages : ${(await isBigAlertOn($)) ? 'activées' : 'désactivées'}. Pour changer : /budget gros on  ou  /budget gros off`,
        isTextDisplayOnly: true,
      }
    }

    if (sub === 'repos' || sub === 'repo' || sub === 'rest') {
      return { text: await setRest($, words.slice(1)), isTextDisplayOnly: true }
    }

    if (sub !== '') {
      return {
        text: `Commande inconnue : « ${words.join(' ')} ».\n  /budget                 le détail\n  /budget repos sam dim   les jours de repos (aucun pour les enlever)\n  /budget frein on|off    le frein\n  /budget gros on|off     les alertes de gros messages`,
        isTextDisplayOnly: true,
      }
    }

    const b = await read($, budget)
    if (!b) {
      return {
        text: "Pas encore de chiffres : envoie un message à Claude, puis relance /budget. (Il faut un abonnement Pro ou Max : la limite hebdo n'existe pas avec une clé d'API.)",
        isTextDisplayOnly: true,
      }
    }

    return { text: await details($, b), isTextDisplayOnly: true }
  })

  // Le frein : au-delà du budget du jour, un message n'est envoyé que s'il est
  // renvoyé dans les 2 minutes ; ensuite le frein reste levé 30 minutes.
  on('prompt.submit', async ($, e, next) => {
    if (e.command || e.isMeta || !BRAKED_ORIGINS.includes(e.origin.kind)) return next(e)

    const b = await read($, budget)
    if (!b || !isOver(b) || !(await isBrakeOn($))) return next(e)

    const now = await $.clock.now()
    const passUntil = Number((await $.store.get('passUntil')) ?? 0)
    if (now < passUntil) return next(e)

    const pending = (await $.store.get('pending')) as Pending | undefined
    if (pending && pending.text === e.text && now - pending.at < CONFIRM_MS) {
      await $.store.set('passUntil', now + PASS_MS)
      await $.store.delete('pending')
      return next(e)
    }

    await $.store.set('pending', { text: e.text, at: now })
    try {
      await $.prompt.suggest({ text: e.text })
    } catch {
      // Pas de suggestion sur cette surface : le message est dans l'historique du prompt.
    }

    const why = b.isRest
      ? `Aujourd'hui est un jour de repos (déjà ${pct(b.usedToday)} utilisés).`
      : `Budget du jour dépassé : ${pct(b.usedToday)} sur ${pct(b.perDay)}.`
    return {
      drop: `${why} Renvoie le même message dans les 2 minutes pour l'envoyer quand même (le frein se lève alors 30 min). Couper le frein : /budget frein off`,
    }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const b = await read($, budget)
    if (e.props.hasSurvey || !b) return next(e)

    const { Box, Text } = $.ui.resolve(e)

    if (b.isRest) {
      const color = b.usedToday > 0 ? 'error' : 'success'
      return (
        <Box>
          <Text color={color}>Jour de repos{b.usedToday > 0 ? ` (déjà ${pct(b.usedToday)} utilisés)` : ''}</Text>
          <Text dimColor>
            {' '}· semaine {pct(b.weekUsed)}
          </Text>
        </Box>
      )
    }

    const left = b.perDay - b.usedToday
    const color = left <= 0 ? 'error' : left < b.perDay * 0.2 ? 'warning' : 'success'
    const status =
      left < 0
        ? `Dépassé de ${pct(-left)} (budget ${pct(b.perDay)})`
        : b.usedToday === 0
          ? `${pct(b.perDay)} disponibles aujourd'hui`
          : `Reste ${pct(left)} sur ${pct(b.perDay)} aujourd'hui`
    const big = await read($, bigMessage)
    const statusText = `  ${status}`
    const bigText = big ? `  · dernier message : ${pct(big.cost)}` : ''
    const weekText = ` · semaine ${pct(b.weekUsed)}`
    let barTree
    if (e.surface === 'terminal') {
      // Terminal : un bloc par cellule, autant que la place laissée par le texte.
      const textLength = statusText.length + bigText.length + weekText.length
      const cells = Math.max(14, e.props.bodyColumns - textLength - 1)
      const { full, rest } = bar(b.usedToday, b.perDay, cells)
      barTree = (
        <Box flexShrink={0}>
          <Text color={color}>{full}</Text>
          <Text dimColor>{rest}</Text>
        </Box>
      )
    } else {
      // Ailleurs les blocs n'ont pas la largeur d'une cellule : les deux parts
      // prennent leur fraction de la place et coupent les blocs en trop.
      const ratio = b.perDay > 0 ? Math.min(1, Math.max(0, b.usedToday / b.perDay)) : b.usedToday > 0 ? 1 : 0
      barTree = (
        <Box flexGrow={1} flexShrink={1} minWidth={10} overflow="hidden" height={1}>
          <Box flexGrow={ratio} flexShrink={1} width={0} minWidth={0} overflow="hidden" height={1}>
            <Text color={color} wrap="clip">{'▰'.repeat(300)}</Text>
          </Box>
          <Box flexGrow={1 - ratio} flexShrink={1} width={0} minWidth={0} overflow="hidden" height={1}>
            <Text dimColor wrap="clip">{'▱'.repeat(300)}</Text>
          </Box>
        </Box>
      )
    }

    return (
      <Box>
        {barTree}
        <Box flexShrink={0}>
          <Text color={color}>{statusText}</Text>
          {bigText ? <Text color="warning">{bigText}</Text> : null}
          <Text dimColor>{weekText}</Text>
        </Box>
      </Box>
    )
  })
}
