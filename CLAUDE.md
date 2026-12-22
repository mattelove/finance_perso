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
| `index.html`, `script.js` | Page Transactions |
| `dashboard.html`, `dashboard.js` | Dashboard : indicateurs, Sankey, calendrier, courbes, répartition du patrimoine |
| `comptes.html`, `comptes.js` | Comptes courant et épargne, investissements, patrimoine total |
| `store.js` | Chargement et enregistrement des données |
| `shared.js` | Types, catégories par défaut, formats, calculs communs |
| `time-filter.js` | Filtre de période |
| `supabase-client.js` | Connexion à Supabase |
| `style.css` | Apparence |
| `supabase/schema.sql` | Structure de la base |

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
