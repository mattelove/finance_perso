# App de finances perso

App web personnelle de suivi des dépenses, avec un seul utilisateur. Réponds en français, simplement, sans jargon inutile.

## Technique

- HTML, CSS et JavaScript simples. Pas de framework ni d'étape de build.
- Données et connexion : Supabase.
- Mise en ligne : GitHub Pages, automatique à chaque envoi sur `main`. Tout ce qui arrive sur `main` est donc en production.

## Fichiers

| Fichier | Rôle |
|---|---|
| `login.html`, `login.js` | Connexion |
| `index.html`, `dashboard.js` | Dashboard, page d'accueil : chiffres, dépense moyenne par jour, Sankey, calendrier |
| `transactions.html`, `script.js` | Page Transactions |
| `dashboard.html` | Ancienne adresse du Dashboard : simple renvoi vers `index.html` |
| `comptes.html`, `comptes.js` | Comptes courant et épargne, investissements, patrimoine total |
| `store.js` | Chargement et enregistrement des données |
| `shared.js` | Types, catégories par défaut, formats, calculs communs |
| `time-filter.js` | Filtre de période |
| `supabase-client.js` | Connexion à Supabase |
| `style.css` | Apparence |
| `supabase/schema.sql` | Structure de la base |

## Dashboard

- C'est la page d'accueil : l'adresse du site, `index.html` et la connexion y mènent.
- Il partage le style de Transactions (classe `page-tx`) : fond blanc, aucun cadre, toute la largeur. La couleur sert aux données ; seul un solde négatif passe aussi en orange, comme sur Transactions.
- Colonne gauche (un tiers) : Revenus, Dépenses, Solde, Investissement, Patrimoine, puis la courbe. Colonne droite (deux tiers) : période, Sankey, calendrier. Les colonnes s'empilent sous 1100 px.
- Tout suit la période choisie, le mois en cours par défaut, sauf le patrimoine, qui est toujours celui du jour.
- Les chiffres doivent rester identiques à ceux de Transactions : les deux pages utilisent les mêmes calculs de `shared.js`.
- Courbe : un point par jour écoulé, dépense moyenne par jour depuis le début de la période, hors loyer. Le dernier point est égal à la « Dépense moyenne par jour » de Transactions.
- Calendrier : une ligne par semaine, loyer exclu de l'intensité, seuils de couleur calculés sur les 12 derniers mois. Jours à venir : numéro gris clair sans fond. Jours hors période : vides.

## Règles

- Travaille sur une branche séparée. N'envoie rien sur `main` sans mon accord explicite.
- Ne modifie ni la structure de la base, ni les règles de sécurité Supabase, ni la façon dont les données sont enregistrées, sauf si je le demande.
- Les données sont aussi écrites depuis l'extérieur de l'app, directement dans Supabase. Garde les noms de colonnes, les types et le format des valeurs.
- N'ajoute pas de framework, de dépendance ou d'outil sans me demander.
- Ce dépôt est public : aucun mot de passe, clé secrète, montant réel ou export de transactions dans le code, les exemples ou les messages de commit.
- Pour tes tests, utilise des données fictives. N'ajoute, ne modifie et ne supprime rien dans mes vraies données.

## Méthode

1. Pose tes questions si la demande n'est pas claire.
2. Propose un plan court et attends mon accord.
3. Change une page à la fois.
4. Vérifie le résultat sur ordinateur et au format téléphone, puis montre-le-moi.
5. Attends ma validation avant de passer sur `main`.
