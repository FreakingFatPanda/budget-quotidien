export type Budget = {
  /** Part de la semaine (en %) prévue pour aujourd'hui ; 0 un jour de repos. */
  perDay: number
  /** Part de la semaine (en %) utilisée depuis minuit. */
  usedToday: number
  /** Part de la semaine (en %) utilisée au total. */
  weekUsed: number
  /** Jours de travail restants avant la remise à zéro, aujourd'hui compris. */
  daysLeft: number
  /** Millisecondes avant minuit. */
  msToNewDay: number
  /** Millisecondes avant la remise à zéro de la semaine. */
  msToReset: number
  /** Aujourd'hui est un jour de repos. */
  isRest: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'budget-quotidien': { budget: Budget | null }
  }
}
