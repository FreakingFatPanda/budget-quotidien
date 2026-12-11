# budget-quotidien

Un mod Claude Code qui t'empêche de brûler ta limite hebdo en 2 jours.

Il prend ce qu'il te reste de ta limite de la semaine, le divise par le nombre de jours avant la remise à zéro, et affiche ton **budget du jour** au-dessus du prompt :

```
▰▰▰▰▱▱▱▱▱▱▱▱▱▱  Reste 7,2 % sur 10,3 % aujourd'hui · semaine 31,1 % · nouvelle journée dans 20 h
```

## Ce qu'il fait

- **Budget du jour** = ce qui reste de la semaine à minuit ÷ jours de travail restants.
  Ce que tu n'utilises pas est réparti sur les jours suivants ; si tu dépasses, les jours suivants baissent un peu.
- **Couleur** : vert dans le budget, orange à 80 %, rouge si dépassé.
- **Alertes** : une notification à 80 %, puis une à 100 % du budget du jour.
- **Frein** (activé par défaut) : une fois le budget du jour dépassé, un message n'est envoyé que si tu le renvoies dans les 2 minutes ; le frein se lève alors 30 minutes.
- **Jours de repos** : les jours choisis ne reçoivent pas de budget, qui est réparti sur les autres jours.
- **Historique** : `/budget` montre ta consommation jour par jour sur la semaine.
- **Gros messages** (désactivé par défaut, en test : `/budget gros on`) : quand un message coûte au moins 2 % de la semaine et 15 % du budget du jour, une notification le dit et la barre affiche `· dernier message : 3 %`. Les petits messages ne montrent rien.

Les journées vont de minuit à minuit, à l'heure de ton ordinateur.

## Commandes

| Commande | Effet |
| --- | --- |
| `/budget` | Détail du jour et de la semaine, rythme, historique jour par jour |
| `/budget repos sam dim` | Choisit les jours de repos (`/budget repos aucun` pour les enlever) |
| `/budget frein off` | Coupe le frein (`/budget frein on` pour le remettre) |
| `/budget gros on` | Active les alertes de gros messages (`/budget gros off` pour les couper) |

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

A Claude Code mod that splits your remaining weekly usage limit across the days left until it resets, and shows today's budget above the prompt (green / orange at 80 % / red when over), with toasts at 80 % and 100 %, an optional brake that asks you to resend a prompt once you are over budget, rest days (`/budget repos sat sun` in French day names: `sam dim`), and a `/budget` command with a day-by-day history. Requires a Pro or Max subscription.

```
/plugin install budget-quotidien --marketplace FreakingFatPanda/budget-quotidien
```

## Licence

MIT
