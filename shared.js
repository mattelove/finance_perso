/* =========================================================
   Finances perso — socle commun aux pages de l'application
   Constantes, formatteurs et accès au stockage, partagés pour
   éviter toute divergence entre les pages.
   Chargé en script classique (pas de module). Le stockage passe par
   Supabase : voir store.js, chargé après ce fichier.
   ========================================================= */

'use strict';

/* ---------------------------------------------------------
   Configuration
   --------------------------------------------------------- */

/** Libellés lisibles des types (clé interne -> affichage). */
const TYPES = {
  depense:        'Dépense',
  revenu:         'Revenu',
  investissement: 'Investissement',
  transfert:      'Transfert',
};

/** Initiale affichée dans la pastille de chaque ligne. */
const TYPE_INITIALS = {
  depense:        'D',
  revenu:         'R',
  investissement: 'I',
  transfert:      'T',
};

/** Catégorie de secours, toujours présente et toujours en dernier. */
const FALLBACK_CATEGORY = 'Autre';

/**
 * Catégories livrées par défaut, utilisées tant que l'utilisateur n'a rien personnalisé.
 */
const DEFAULT_CATEGORIES = {
  revenu:         ['Salaire', 'Pension', 'Cadeau', 'Intérêts', 'Autre'],
  depense:        ['Loyer', 'Bar/Restaurant', 'Courses', 'Autre'],
  investissement: ['Actions', 'ETF', 'Crypto', 'Obligations', 'Autre'],
  transfert:      ['Interne', 'Externe', 'Autre'],
};

/** Libellés courts des 12 mois, dans l'ordre (index = numéro de mois, 0 = janvier). */
const MONTHS = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc'];

/** Signe appliqué au montant selon le type, pour le solde et l'affichage. */
const SIGNS = {
  revenu:          1,
  depense:        -1,
  investissement: -1,   // sortie du compte courant vers un support d'investissement
  transfert:       0,   // neutre : ni gain ni perte
};

/* ---------------------------------------------------------
   Raccourcis DOM
   --------------------------------------------------------- */

const $ = (selector, scope = document) => scope.querySelector(selector);

/** Crée un élément avec sa classe et son texte en une ligne. */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/* ---------------------------------------------------------
   Persistance (Supabase, via store.js)
   --------------------------------------------------------- */

/*
 * Les données sont chargées depuis Supabase avant le lancement du script de la
 * page : les load*() restent donc synchrones. Les save*() renvoient une promesse
 * (vrai si l'enregistrement a réussi) ; un échec affiche un bandeau d'erreur.
 */

/** Charge les transactions (copies : les modifier n'altère pas le cache). */
function loadTransactions() {
  return cloud.transactions.map((tx) => ({ ...tx }));
}

/** Sauvegarde la liste complète ; seules les différences partent vers Supabase. */
function saveTransactions(list) {
  return cloudSaveTransactions(list);
}

/* ---------------------------------------------------------
   Formatage
   --------------------------------------------------------- */

const currencyFormatter = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
});

/** Montants compacts pour les axes et les nœuds du Sankey (1 234 € -> 1,2 k€). */
const compactFormatter = new Intl.NumberFormat('fr-FR', {
  notation: 'compact',
  maximumFractionDigits: 1,
});

const dateFormatter = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

const monthTitleFormatter = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });

const shortDateFormatter = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });

/** Formate un montant en euros. */
function formatMoney(amount) {
  return currencyFormatter.format(amount);
}

/** Formate un montant en version courte, pour les espaces contraints. */
function formatCompact(amount) {
  return `${compactFormatter.format(amount)} €`;
}

/** Formate une date ISO (AAAA-MM-JJ) en date française complète. */
function formatDate(iso) {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : dateFormatter.format(d);
}

/** Formate une date ISO en jour + mois abrégé. */
function formatShort(iso) {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : shortDateFormatter.format(d);
}

/** Date du jour au format AAAA-MM-JJ, en heure locale (pas UTC). */
function todayISO() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

/** Convertit une date locale en chaîne AAAA-MM-JJ. */
function toISO(year, month, day) {
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Clé de mois AAAA-MM extraite d'une date ISO. */
function monthKey(iso) {
  return iso.slice(0, 7);
}

/** Dernier jour du mois, au format AAAA-MM-JJ. */
function endOfMonth(year, month) {
  return toISO(year, month, new Date(year, month + 1, 0).getDate());
}

/* ---------------------------------------------------------
   Catégories personnalisables
   --------------------------------------------------------- */

/**
 * Nettoie une liste de catégories : retire les vides et les doublons (insensible à
 * la casse), puis garantit que "Autre" est présente et placée en dernier.
 */
function normalizeCategoryList(list) {
  const seen = new Set();
  const out = [];

  for (const raw of Array.isArray(list) ? list : []) {
    const label = String(raw ?? '').trim();
    if (!label) continue;

    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    // "Autre" est réinsérée en dernier, quelle que soit sa place d'origine.
    if (key !== FALLBACK_CATEGORY.toLowerCase()) out.push(label);
  }

  out.push(FALLBACK_CATEGORY);
  return out;
}

/**
 * Catégories effectives par type : la version personnalisée si elle existe,
 * sinon les valeurs par défaut.
 */
function loadCategories() {
  const stored = cloud.categories;

  const out = {};
  for (const type of Object.keys(DEFAULT_CATEGORIES)) {
    // Une liste absente ou vide retombe sur les valeurs par défaut du type.
    const list = Array.isArray(stored[type]) && stored[type].length ? stored[type] : DEFAULT_CATEGORIES[type];
    out[type] = normalizeCategoryList(list);
  }
  return out;
}

/** Enregistre les catégories personnalisées. */
function saveCategories(map) {
  return cloudSaveCategories(map);
}

/* ---------------------------------------------------------
   Remboursements
   --------------------------------------------------------- */

/*
 * Un revenu peut porter un champ optionnel `linkedExpenseId` pointant vers une
 * dépense : il la rembourse au lieu de compter comme un revenu à part entière.
 * Un remboursement sans dépense connue réduit le total des dépenses de la période.
 * Le calcul est fait par netFlows() et totalsFor(), communes à Transactions et Dashboard.
 * Le champ est absent par défaut, donc les données antérieures restent valides.
 */

/** Vrai si la transaction est un remboursement effectivement rattaché à une dépense. */
function isRefund(tx, list) {
  if (tx.type !== 'revenu' || !tx.linkedExpenseId) return false;

  // Un lien orphelin (dépense supprimée, JSON importé incohérent) est ignoré.
  return list.some((item) => item.id === tx.linkedExpenseId && item.type === 'depense');
}

/** Somme des remboursements rattachés à une dépense, hors transaction exclue. */
function refundsFor(expenseId, list, exceptId = null) {
  return list.reduce((total, tx) => {
    if (tx.id === exceptId) return total;
    if (tx.type !== 'revenu' || tx.linkedExpenseId !== expenseId) return total;
    return total + tx.amount;
  }, 0);
}

/** Catégorie des revenus qui sont des remboursements, comparée sans casse ni espaces. */
const REFUND_CATEGORY = 'remboursement';

/** Vrai si un remboursement n'est relié à aucune dépense, ou à une dépense introuvable. */
function isUnlinkedRefund(tx, list) {
  return tx.type === 'revenu'
    && String(tx.category ?? '').trim().toLowerCase() === REFUND_CATEGORY
    && !isRefund(tx, list);
}

/** Arrondit au centime, pour qu'une soustraction ne laisse pas de résidu infime. */
function roundCents(value) {
  return Math.round(value * 100) / 100;
}

/**
 * Règle unique des remboursements : ce que chaque transaction compte réellement
 * comme dépense et comme revenu. Les montants d'origine ne sont pas modifiés.
 * - Une dépense compte pour son montant moins ses remboursements, à sa propre
 *   date et dans sa propre catégorie.
 * - Un remboursement relié compte pour 0, sauf l'excédent une fois la dépense
 *   épuisée : il devient un revenu à la date du remboursement. Les remboursements
 *   sont déduits par ordre de date, l'excédent revient donc aux derniers.
 * - Un remboursement non relié (ou dont la dépense est introuvable) n'est ni un
 *   revenu ni une dépense : son montant est mis à part dans `unlinkedRefund`, et
 *   totalsFor() le déduit du total de la période, sans toucher aux catégories.
 * @param {Array} all  TOUTES les transactions, pas seulement celles de la période :
 *                     un remboursement peut arriver un autre mois que sa dépense
 * @returns {Map<string, {income: number, expense: number, unlinkedRefund: number}>} par id de transaction
 */
function netFlows(all) {
  const flows = new Map();

  for (const tx of all) {
    const unlinked = isUnlinkedRefund(tx, all);
    flows.set(tx.id, {
      income: tx.type === 'revenu' && !unlinked ? tx.amount : 0,
      expense: tx.type === 'depense' ? tx.amount : 0,
      unlinkedRefund: unlinked ? tx.amount : 0,
    });
  }

  const refunds = all
    .filter((tx) => tx.linkedExpenseId && isRefund(tx, all))
    .sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      return (a.createdAt ?? 0) - (b.createdAt ?? 0);
    });

  for (const refund of refunds) {
    const target = flows.get(refund.linkedExpenseId);
    const deducted = Math.min(refund.amount, target.expense);
    target.expense = roundCents(target.expense - deducted);
    flows.get(refund.id).income = roundCents(refund.amount - deducted);
  }

  return flows;
}

/** Vrai si la dépense porte au moins un remboursement. */
function hasRefunds(tx, list) {
  return tx.type === 'depense' && refundsFor(tx.id, list) > 0;
}

/**
 * Totaux d'une période, remboursements appliqués. Les remboursements non reliés
 * réduisent les dépenses jusqu'à 0 ; le surplus éventuel compte comme un revenu.
 * @param {Array} rows  transactions de la période
 * @param {Map} flows   résultat de netFlows() sur l'ensemble des transactions
 */
function totalsFor(rows, flows) {
  let income = 0;
  let expense = 0;
  let invest = 0;
  let unlinked = 0;

  for (const tx of rows) {
    const flow = flows.get(tx.id);
    income += flow.income;
    expense += flow.expense;
    unlinked += flow.unlinkedRefund;
    if (tx.type === 'investissement') invest += tx.amount;
  }

  const deducted = Math.min(unlinked, expense);
  return {
    income: roundCents(income + unlinked - deducted),
    expense: roundCents(expense - deducted),
    invest,
  };
}

/* ---------------------------------------------------------
   Dépense moyenne par jour
   --------------------------------------------------------- */

/** Catégorie exclue de la dépense moyenne par jour, comparée sans casse ni espaces. */
const RENT_CATEGORY = 'loyer';

function isRentCategory(category) {
  return String(category ?? '').trim().toLowerCase() === RENT_CATEGORY;
}

/** Nombre de jours entre deux dates ISO, bornes comprises (0 si la fin précède le début). */
function daysBetween(start, end) {
  // En UTC, un changement d'heure ne fausse pas le compte.
  return Math.max(0, Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1);
}

/**
 * Nombre de jours de la période choisie, sans dépasser aujourd'hui.
 * Plusieurs mois : somme de leurs jours. Aucune période : depuis la première transaction.
 * @param {object} timeFilter  filtre de période de la page (time-filter.js)
 * @param {Array} all          toutes les transactions
 */
function elapsedDays(today, timeFilter, all) {
  const upToToday = (start, end) => daysBetween(start, end < today ? end : today);

  const range = timeFilter.rangeBounds();
  if (range) return upToToday(range.start, range.end);

  const { value: year, touched } = timeFilter.year();
  const months = timeFilter.months();
  if (months.length) {
    return months.reduce((total, month) => total + upToToday(toISO(year, month, 1), endOfMonth(year, month)), 0);
  }

  if (touched) return upToToday(toISO(year, 0, 1), toISO(year, 11, 31));

  const first = all.reduce((min, tx) => (tx.date < min ? tx.date : min), today);
  return all.length ? daysBetween(first, today) : 0;
}

/**
 * Dépense moyenne par jour écoulé, hors loyer ; null si aucun jour écoulé.
 * Remboursements déduits ; les non reliés le sont en entier de ces dépenses hors loyer.
 * @param {Array} rows  transactions de la période
 */
function dailyAverage(rows, flows, timeFilter, all) {
  const today = todayISO();
  const days = elapsedDays(today, timeFilter, all);
  if (!days) return null;

  const counted = rows.filter((tx) => tx.date <= today && !isRentCategory(tx.category));
  return totalsFor(counted, flows).expense / days;
}

/* ---------------------------------------------------------
   Comptes
   --------------------------------------------------------- */

/** Les deux comptes de l'application, fixes : ni ajoutables ni supprimables. */
const ACCOUNTS = {
  courant: 'Compte courant',
  epargne: 'Épargne',
};

/** Sens possibles d'un transfert entre les deux comptes. */
const TRANSFER_DIRECTIONS = {
  'vers-epargne': 'Vers Épargne',
  'depuis-epargne': 'Depuis Épargne',
};

/**
 * Sens d'un transfert. Les transactions antérieures à cette version n'ont pas de
 * champ `direction` : elles sont lues comme un versement vers l'épargne.
 */
function transferDirection(tx) {
  return tx.direction === 'depuis-epargne' ? 'depuis-epargne' : 'vers-epargne';
}

/** Soldes de départ déclarés par l'utilisateur. */
function loadAccounts() {
  const base = { courant: 0, epargne: 0 };

  // Un compte jamais enregistré garde son solde de départ à zéro.
  for (const key of Object.keys(base)) {
    const value = Number(cloud.accounts[key]);
    if (Number.isFinite(value)) base[key] = value;
  }

  return base;
}

/** Enregistre les soldes de départ. */
function saveAccounts(start) {
  return cloudSaveAccounts(start);
}

/**
 * Effet d'une transaction sur les deux comptes.
 * Dépense, revenu et investissement passent par le compte courant ; seul le
 * transfert touche l'épargne, dans le sens indiqué.
 * Montants d'origine, remboursements compris : un solde reflète l'argent
 * réellement reçu et dépensé, à sa vraie date.
 */
function accountDelta(tx) {
  if (tx.type === 'revenu') return { courant: tx.amount, epargne: 0 };
  if (tx.type === 'depense') return { courant: -tx.amount, epargne: 0 };

  // L'argent investi sort du compte courant vers un actif suivi à part.
  if (tx.type === 'investissement') return { courant: -tx.amount, epargne: 0 };

  return transferDirection(tx) === 'vers-epargne'
    ? { courant: -tx.amount, epargne: tx.amount }
    : { courant: tx.amount, epargne: -tx.amount };
}

/**
 * Soldes des comptes et patrimoine à une date donnée.
 * @param {Array}  list   toutes les transactions
 * @param {object} start  soldes de départ
 * @param {string|null} iso  date de fin incluse, ou null pour tout prendre
 */
function balancesAt(list, start, iso = null) {
  const scope = iso ? list.filter((tx) => tx.date <= iso) : list;

  let courant = start.courant;
  let epargne = start.epargne;
  let investments = 0;

  for (const tx of scope) {
    const delta = accountDelta(tx);
    courant += delta.courant;
    epargne += delta.epargne;
    if (tx.type === 'investissement') investments += tx.amount;
  }

  return { courant, epargne, investments, patrimoine: courant + epargne + investments };
}
