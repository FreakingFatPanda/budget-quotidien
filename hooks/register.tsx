import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionRateLimit } from 'claude-code'

import type { Budget } from '../types'

const DAY = 86_400_000
const HOUR = 3_600_000
const WEEK = 7 * DAY

const budget = atom({ plugin: 'budget-quotidien', key: 'budget' } as const, null)

type DayStart = { sliceEnd: number; used: number }
type Warned = { sliceEnd: number; level: number }

/** 10,3 % */
function pct(n: number): string {
  return `${(Math.round(n * 10) / 10).toString().replace('.', ',')} %`
}

/** 2 j 5 h, 5 h, 40 min */
function duration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 60_000))
  const days = Math.floor(total / 1440)
  const hours = Math.floor((total % 1440) / 60)
  const minutes = total % 60
  if (days > 0) return hours > 0 ? `${days} j ${hours} h` : `${days} j`
  if (hours > 0) return `${hours} h`
  return `${minutes} min`
}

/**
 * Une barre en blocs : ▰▰▰▰▱▱▱▱▱▱▱▱▱▱
 * `full` est la partie remplie (colorée), `rest` la partie vide (grisée).
 */
function bar(used: number, total: number, cells = 14): { full: string; rest: string } {
  const ratio = total > 0 ? Math.min(1, Math.max(0, used / total)) : 1
  const filled = Math.round(ratio * cells)
  return { full: '▰'.repeat(filled), rest: '▱'.repeat(cells - filled) }
}

function barText(used: number, total: number): string {
  const { full, rest } = bar(used, total)
  return full + rest
}

/**
 * Les journées sont des tranches de 24 h qui finissent à l'heure de la remise
 * à zéro hebdo. Le budget du jour = ce qui reste au début de la journée ÷ les
 * journées restantes : ce qui n'est pas utilisé est réparti sur les suivantes.
 */
async function refresh($: EngineInterface, limits: SessionRateLimit[]): Promise<void> {
  const week = limits.find(l => l.kind === 'seven_day')
  if (!week?.resetsAt) return

  const resetAt = Date.parse(week.resetsAt)
  if (Number.isNaN(resetAt)) return

  const now = await $.clock.now()
  const msToReset = Math.max(0, resetAt - now)
  const daysLeft = Math.max(1, Math.ceil(msToReset / DAY))
  const sliceEnd = resetAt - (daysLeft - 1) * DAY

  let start = (await $.store.get('dayStart')) as DayStart | undefined
  if (!start || start.sliceEnd !== sliceEnd || start.used > week.percentUsed) {
    start = { sliceEnd, used: week.percentUsed }
    await $.store.set('dayStart', start)
  }

  const b: Budget = {
    perDay: Math.max(0, 100 - start.used) / daysLeft,
    usedToday: Math.max(0, week.percentUsed - start.used),
    weekUsed: week.percentUsed,
    daysLeft,
    msToNewDay: Math.max(0, sliceEnd - now),
    msToReset,
  }
  await update($, budget, () => b)
  await warn($, b, sliceEnd)
}

/** Une alerte par journée à 80 %, puis une à 100 % du budget du jour. */
async function warn($: EngineInterface, b: Budget, sliceEnd: number): Promise<void> {
  const level = b.usedToday >= b.perDay ? 2 : b.usedToday >= b.perDay * 0.8 ? 1 : 0
  const warned = (await $.store.get('warned')) as Warned | undefined
  const already = warned?.sliceEnd === sliceEnd ? warned.level : 0
  if (level <= already) return

  await $.store.set('warned', { sliceEnd, level })
  $.ui.toast(
    level === 2
      ? `Budget du jour atteint (${pct(b.usedToday)} sur ${pct(b.perDay)}). Nouvelle journée dans ${duration(b.msToNewDay)}.`
      : `80 % du budget du jour utilisé (${pct(b.usedToday)} sur ${pct(b.perDay)}).`,
  )
}

/** Le détail montré par /budget. */
function details(b: Budget): string {
  const elapsed = Math.max(HOUR, WEEK - b.msToReset)
  const perMs = b.weekUsed / elapsed
  const left = b.perDay - b.usedToday

  const lines = [
    `Aujourd'hui : ${pct(b.usedToday)} utilisés sur ${pct(b.perDay)}  ${barText(b.usedToday, b.perDay)}`,
    left >= 0 ? `Il te reste ${pct(left)} pour aujourd'hui.` : `Tu as dépassé de ${pct(-left)} aujourd'hui.`,
    `Nouvelle journée dans ${duration(b.msToNewDay)}.`,
    '',
    `Semaine : ${pct(b.weekUsed)} utilisés, ${pct(Math.max(0, 100 - b.weekUsed))} restants  ${barText(b.weekUsed, 100)}`,
    `Remise à zéro dans ${duration(b.msToReset)} (${b.daysLeft} journée${b.daysLeft > 1 ? 's' : ''} restante${b.daysLeft > 1 ? 's' : ''}).`,
  ]

  if (perMs > 0 && b.weekUsed < 100) {
    const msToFull = (100 - b.weekUsed) / perMs
    lines.push(
      msToFull < b.msToReset
        ? `À ton rythme actuel, tu atteins 100 % dans ${duration(msToFull)}, avant la remise à zéro.`
        : `À ton rythme actuel, tu ne dépasses pas ta limite cette semaine.`,
    )
  }

  return lines.join('\n')
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await $.command.register({
      name: 'budget',
      description: 'Affiche le détail de ton budget du jour et de ta semaine',
    })
    try {
      const usage = await $.session.usage()
      await refresh($, usage.rateLimits)
    } catch {
      // Pas encore de chiffres : la barre apparaîtra après la première réponse.
    }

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

  on('command.run', { command: 'budget' }, async $ => {
    const b = await read($, budget)
    if (!b) {
      return {
        text: "Pas encore de chiffres : envoie un message à Claude, puis relance /budget. (Il faut un abonnement Pro ou Max : la limite hebdo n'existe pas avec une clé d'API.)",
        isTextDisplayOnly: true,
      }
    }

    return { text: details(b), isTextDisplayOnly: true }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const b = await read($, budget)
    if (e.props.hasSurvey || !b) return next(e)

    const { Box, Text } = $.ui.resolve(e)
    const left = b.perDay - b.usedToday
    const color = left < 0 ? 'error' : left < b.perDay * 0.2 ? 'warning' : 'success'
    const status = left < 0 ? `dépassé de ${pct(-left)}` : `reste ${pct(left)}`
    const { full, rest } = bar(b.usedToday, b.perDay)

    return (
      <Box>
        <Text color={color}>{full}</Text>
        <Text dimColor>{rest}</Text>
        <Text color={color}>
          {'  '}Aujourd'hui {pct(b.usedToday)} / {pct(b.perDay)} ({status})
        </Text>
        <Text dimColor>
          {' '}· semaine {pct(b.weekUsed)} · nouvelle journée dans {duration(b.msToNewDay)}
        </Text>
      </Box>
    )
  })
}
