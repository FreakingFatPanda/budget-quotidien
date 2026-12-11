# budget-quotidien

Un mod Claude Code qui t'empêche de brûler ta limite hebdo en 2 jours.

Il prend ce qu'il te reste de ta limite de la semaine, le divise par le nombre de jours avant la remise à zéro, et affiche ton **budget du jour** au-dessus du prompt :

```
▰▰▰▰▱▱▱▱▱▱▱▱▱▱  Aujourd'hui 3,1 % / 10,3 % (reste 7,2 %) · semaine 31,1 % · nouvelle journée dans 20 h
```

## Ce qu'il fait

- **Budget du jour** = ce qui reste de la semaine au début de la journée ÷ journées restantes.
  Ce que tu n'utilises pas est réparti sur les jours suivants ; si tu dépasses, les jours suivants baissent un peu.
- **Couleur** : vert dans le budget, orange à 80 %, rouge si dépassé.
- **Alertes** : une notification à 80 %, puis une à 100 % du budget du jour (une seule fois chacune par journée).
- **`/budget`** : affiche le détail (jour, semaine, temps avant la remise à zéro, et si ton rythme actuel te fait atteindre 100 % avant la fin de la semaine).

Une « journée » dure 24 h et finit à l'heure de la remise à zéro hebdo de ton compte (pas à minuit).

Le mod n'empêche rien : il affiche et prévient.

## Prérequis

- Claude Code avec les mods (plugins à modules de hooks).
- Un abonnement **Pro ou Max** : la limite hebdo n'existe pas avec une clé d'API, Bedrock ou Vertex.
- La barre apparaît après la première réponse de Claude dans une session (c'est là que les chiffres arrivent).

## Installer

À l'invite d'une session Claude Code dans un terminal :

```
/plugin install budget-quotidien --marketplace FreakingFatPanda/budget-quotidien
```

Réponds `y` pour ajouter le marketplace, puis choisis la portée (utilisateur en premier).

Depuis un shell :

```
claude plugin install budget-quotidien --marketplace FreakingFatPanda/budget-quotidien
```

Dans l'application de bureau (où `/plugin` ne marche pas) : clique **+** à côté de la zone du prompt, puis **Plugins**, **Add marketplace** avec `FreakingFatPanda/budget-quotidien`, puis **Add plugin**.

---

## English

A Claude Code mod that splits your remaining weekly usage limit across the days left until it resets, and shows today's budget above the prompt (green / orange at 80 % / red when over), with toasts at 80 % and 100 % and a `/budget` command for details. Requires a Pro or Max subscription.

```
/plugin install budget-quotidien --marketplace FreakingFatPanda/budget-quotidien
```

## Licence

MIT
