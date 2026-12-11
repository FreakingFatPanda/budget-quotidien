export type Budget = {
  /** Part de la semaine (en %) prévue pour la journée en cours. */
  perDay: number
  /** Part de la semaine (en %) déjà utilisée depuis le début de la journée. */
  usedToday: number
  /** Part de la semaine (en %) utilisée au total. */
  weekUsed: number
  /** Journées restantes avant la remise à zéro, la journée en cours comprise. */
  daysLeft: number
  /** Millisecondes avant la prochaine journée. */
  msToNewDay: number
  /** Millisecondes avant la remise à zéro de la semaine. */
  msToReset: number
}

declare module 'claude-code' {
  interface PluginState {
    'budget-quotidien': { budget: Budget | null }
  }
}
