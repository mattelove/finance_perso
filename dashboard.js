/* =========================================================
   Finances perso — Dashboard, page d'accueil
   Chiffres, courbe de dépense moyenne, Sankey et calendrier,
   tous construits à la main. Aucune dépendance.
   Lecture seule : rien n'est enregistré depuis cette page.
   ========================================================= */

'use strict';

/* ---------------------------------------------------------
   État
   --------------------------------------------------------- */

const transactions = loadTransactions();

/** Soldes de départ des deux comptes, saisis sur la page Comptes. */
const startBalances = loadAccounts();

/** Part réelle de chaque transaction, remboursements appliqués (voir shared.js). */
const flows = netFlows(transactions);

let timeFilter = null;

/** Points de la courbe : un par jour écoulé de la période. Relus au redimensionnement. */
let curve = [];

/* ---------------------------------------------------------
   Références DOM
   --------------------------------------------------------- */

const sankeySvg   = $('#sankey');
const sankeyBody  = $('#sankeyBody');
const sankeyTip   = $('#sankeyTip');
const sankeyEmpty = $('#sankeyEmpty');
const curveSvg    = $('#curve');
const curveBody   = $('#curveBody');
const curveTip    = $('#curveTip');
const curveEmpty  = $('#curveEmpty');
const heatGrid    = $('#heat');
const heatBody    = $('#heatBody');
const heatTip     = $('#heatTip');
const heatLegend  = $('#heatLegend');

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Crée un nœud SVG avec ses attributs. */
function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

/* ---------------------------------------------------------
   Période et dates
   --------------------------------------------------------- */

/** Transactions retenues par le filtre temporel courant. */
function filtered() {
  return transactions.filter((tx) => timeFilter.matches(tx.date));
}

/**
 * Formate une date avec le « 1er » d'usage : Intl rend « 1 mars », que le
 * français écrit « 1er mars ».
 */
function frenchDate(formatter, date) {
  const text = formatter.format(date);
  return date.getDate() === 1 ? text.replace(/^1(?!\d)/, '1er') : text;
}

/** Lundi de la semaine contenant la date ISO donnée. */
function mondayOf(iso) {
  const d = new Date(`${iso}T00:00:00`);
  const weekday = (d.getDay() + 6) % 7;   // 0 = lundi, 6 = dimanche
  d.setDate(d.getDate() - weekday);
  return toISO(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Date ISO décalée d'un nombre de jours, changements de mois et d'année compris. */
function shiftDays(iso, days) {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + days);
  return toISO(d.getFullYear(), d.getMonth(), d.getDate());
}

/**
 * Tous les jours de la période choisie, dans l'ordre, jours à venir compris.
 * Des mois séparés (janvier et mars) laissent un trou. Sans aucune période : de la
 * première transaction à aujourd'hui, comme elapsedDays() dans shared.js.
 */
function periodDays() {
  const { value: year, touched } = timeFilter.year();
  const months = timeFilter.months();
  let spans;

  if (timeFilter.rangeBounds()) {
    spans = [timeFilter.rangeBounds()];
  } else if (months.length) {
    spans = months.map((month) => ({ start: toISO(year, month, 1), end: endOfMonth(year, month) }));
  } else if (touched) {
    spans = [{ start: toISO(year, 0, 1), end: toISO(year, 11, 31) }];
  } else {
    const today = todayISO();
    const first = transactions.reduce((min, tx) => (tx.date < min ? tx.date : min), today);
    spans = [{ start: first, end: today }];
  }

  const days = [];
  for (const { start, end } of spans) {
    for (let iso = start; iso <= end; iso = shiftDays(iso, 1)) days.push(iso);
  }
  return days;
}

/* ---------------------------------------------------------
   Chiffres
   --------------------------------------------------------- */

/** Mêmes calculs que renderStats() sur la page Transactions, plus l'investissement. */
function renderFigures(rows) {
  const { income, expense, invest } = totalsFor(rows, flows);

  // Investissements et transferts n'entrent pas dans le solde. Le « || 0 » évite « -0,00 € ».
  const balance = roundCents(income - expense) || 0;

  // Toujours le patrimoine du jour, quelle que soit la période choisie.
  const { patrimoine } = balancesAt(transactions, startBalances, todayISO());

  $('#kpiIncome').textContent  = formatMoney(income);
  $('#kpiExpense').textContent = formatMoney(expense);
  $('#kpiBalance').textContent = formatMoney(balance);
  $('#kpiInvest').textContent  = formatMoney(invest);
  $('#kpiWealth').textContent  = formatMoney(patrimoine);

  // Accent chaud réservé au solde négatif, comme sur la page Transactions.
  $('#kpiBalance').classList.toggle('is-alert', balance < 0);
}

/* ---------------------------------------------------------
   Infobulles partagées
   --------------------------------------------------------- */

/**
 * Positionne une infobulle près du pointeur, en la gardant dans son conteneur.
 * @param {HTMLElement} tip   l'élément d'infobulle
 * @param {HTMLElement} host  le conteneur positionné en relatif
 * @param {number} below      décalage sous le pointeur quand la place manque au-dessus
 */
function placeTip(tip, host, event, below = 16) {
  const box = host.getBoundingClientRect();
  const x = event.clientX - box.left;
  const y = event.clientY - box.top;

  tip.hidden = false;

  // Mesure après affichage pour pouvoir recadrer.
  const width = tip.offsetWidth;
  const height = tip.offsetHeight;

  const left = Math.min(Math.max(x - width / 2, 4), Math.max(box.width - width - 4, 4));
  const top = y - height - 12 < 0 ? y + below : y - height - 12;

  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}

function hideTip(tip) {
  tip.hidden = true;
}

/* ---------------------------------------------------------
   Sankey
   --------------------------------------------------------- */

/**
 * Macro-catégorie d'une dépense. Le loyer forme sa propre branche, tout le reste
 * relève de la consommation courante.
 */
function macroForExpense(category) {
  return category === 'Loyer' ? 'loyer' : 'consommation';
}

/** Trie un dictionnaire catégorie -> montant, du plus gros au plus petit. */
function toSortedNodes(totals) {
  return [...totals.entries()]
    .filter(([, value]) => value > 0)
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value);
}

/**
 * Part du total en dessous de laquelle une catégorie de consommation est jugée
 * marginale, et le nombre à partir duquel les regrouper allège vraiment le
 * dessin : sous ce seuil, un flux « Autres » coûterait plus en lisibilité
 * (une ligne de moins, mais une information cachée) qu'il n'en ferait gagner.
 */
const MINOR_SHARE = 0.025;
const MIN_MINOR_COUNT = 3;

/**
 * Regroupe les catégories vraiment marginales sous un flux « Autres », placé en
 * dernier. Le détail complet reste servi par l'infobulle : on allège le dessin,
 * jamais l'information.
 */
function groupMinorNodes(nodes, reference) {
  const limit = reference * MINOR_SHARE;
  const minor = nodes.filter((node) => node.value < limit);

  // Regrouper une ou deux lignes ne gagne rien : autant les garder distinctes.
  if (minor.length < MIN_MINOR_COUNT) return nodes;

  const kept = nodes.filter((node) => node.value >= limit);
  const value = minor.reduce((total, node) => total + node.value, 0);

  // Le reliquat reste en bas de colonne même s'il pèse plus que la dernière
  // catégorie gardée : un fourre-tout se lit mieux en fin de liste.
  return [...kept, { label: `Autres (${minor.length})`, value, breakdown: minor }];
}

/** Entrée du Sankey qui réunit les remboursements sans dépense connue. */
const UNLINKED_LABEL = 'Remboursements non reliés';

/**
 * Construit le modèle du Sankey : revenus par catégorie, macro-catégories,
 * et détail sous chaque macro. Les dépenses sont prises nettes de leurs
 * remboursements reliés ; les non reliés forment une entrée à part, faute de
 * connaître la catégorie à réduire.
 */
function buildFlowModel(rows) {
  const incomeTotals = new Map();
  const expenseTotals = new Map();
  const investTotals = new Map();
  let unlinked = 0;

  for (const tx of rows) {
    if (tx.type === 'revenu') {
      // Un remboursement réduit sa dépense : seul un excédent rentre comme revenu.
      const { income, unlinkedRefund } = flows.get(tx.id);
      unlinked += unlinkedRefund;
      if (income > 0) incomeTotals.set(tx.category, (incomeTotals.get(tx.category) ?? 0) + income);
    } else if (tx.type === 'depense') {
      const net = flows.get(tx.id).expense;
      if (net > 0) expenseTotals.set(tx.category, (expenseTotals.get(tx.category) ?? 0) + net);
    } else if (tx.type === 'investissement') {
      investTotals.set(tx.category, (investTotals.get(tx.category) ?? 0) + tx.amount);
    }
  }

  // Toujours après les revenus, quel que soit son montant.
  const incomes = toSortedNodes(incomeTotals);
  if (unlinked > 0) incomes.push({ label: UNLINKED_LABEL, value: unlinked });

  const expenses = toSortedNodes(expenseTotals);
  const invests = toSortedNodes(investTotals);

  const totalIncome = incomes.reduce((t, n) => t + n.value, 0);
  const totalExpense = expenses.reduce((t, n) => t + n.value, 0);
  const totalInvest = invests.reduce((t, n) => t + n.value, 0);

  // Reliquat ni dépensé ni investi. Négatif = on a puisé dans ses réserves : borné à 0.
  const epargne = Math.max(0, totalIncome - totalExpense - totalInvest);
  const totalOut = totalExpense + totalInvest + epargne;

  // Colonne 3 : macro-catégories, chacune détaillée en colonne 4 (sauf l'épargne).
  const consommation = expenses.filter((node) => macroForExpense(node.label) === 'consommation');
  const loyer = expenses.filter((node) => macroForExpense(node.label) === 'loyer');

  const macros = [];
  const pushMacro = (label, details) => {
    const value = details.reduce((t, n) => t + n.value, 0);
    if (value > 0) macros.push({ label, value, details });
  };

  // Seule la consommation est regroupée : c'est la branche qui accumule les
  // petites lignes, les autres n'en comptent qu'une poignée.
  pushMacro('Consommation', groupMinorNodes(consommation, totalOut));
  pushMacro('Loyer', loyer);
  pushMacro('Investissement', invests);
  if (epargne > 0) macros.push({ label: 'Épargne', value: epargne, details: [] });

  return { incomes, macros, totalIncome, totalOut, hasUnlinked: unlinked > 0 };
}

function renderSankey() {
  const model = buildFlowModel(filtered());
  const { incomes, macros, totalIncome, totalOut, hasUnlinked } = model;

  // Rien à dessiner.
  if (totalIncome === 0 && totalOut === 0) {
    sankeySvg.replaceChildren();
    sankeySvg.setAttribute('height', '0');
    sankeyEmpty.hidden = false;
    return;
  }
  sankeyEmpty.hidden = true;

  /* -- Géométrie --
     Le diagramme tient toujours dans sa colonne, en largeur comme en hauteur : rien
     ne déborde et rien ne défile. Quand la place manque, ce sont les éléments qui
     rétrécissent (police, épaisseurs, espacements), pas la zone qui s'allonge. */
  const width = Math.max(sankeyBody.clientWidth || 520, 240);
  const compact = width < 640;

  /* Largeur à partir de laquelle le dessin respire à sa taille nominale. En
     dessous, tout est réduit du même facteur, pour que les quatre colonnes et
     leurs libellés continuent de tenir côte à côte. */
  const COMFORT_WIDTH = 640;
  const fit = Math.max(0.6, Math.min(1, width / COMFORT_WIDTH));

  // La police des libellés suit le même facteur, via une variable lue par la
  // feuille de style : un attribut serait écrasé par la règle `.flow-label`.
  sankeySvg.style.setProperty('--sankey-fit', fit.toFixed(3));

  const nodeW = Math.max(5, 8 * fit);
  const gap = 9 * fit;                 // espace vertical entre deux nœuds d'une colonne
  const topPad = 26 * fit;             // place pour le libellé du nœud central
  const bottomPad = 10 * fit;
  const LABEL_STEP = 31 * fit;         // écart minimal entre deux libellés (nom + montant)
  const AMOUNT_LINE = 17 * fit;        // hauteur de la 2e ligne d'un libellé (le montant)

  /* -- Lisibilité des flux fins --
     Un ruban dont l'épaisseur proportionnelle passe sous le plancher est dessiné
     à ce plancher : il redevient visible et survolable. Il est alors signalé
     (opacité rabaissée et liseré, cf. `.flow.is-boosted`) pour ne pas se lire
     comme un flux réellement épais, et l'espace autour de lui s'élargit. */
  // Le plancher suit la réduction générale, mais jamais en dessous de 4px :
  // en deçà, un ruban cesse d'être visible, ce que ce plancher existe justement
  // pour éviter.
  const MIN_FLOW_H = Math.max(4, (compact ? 5 : 6) * fit);
  const detailGap = (compact ? 12 : 14) * fit;   // colonne 4, plus aérée que les autres
  const thinGap = (compact ? 17 : 20) * fit;     // entre deux flux portés au plancher
  const macroGap = (compact ? 20 : 24) * fit;    // changement de branche dans la colonne 4
  const hitH = compact ? 24 : 18;                // cible de survol : jamais réduite, c'est le doigt qui vise

  // Quatre colonnes réparties sur toute la largeur ; les libellés se posent
  // par-dessus les rubans, avec un liseré de fond pour rester lisibles.
  const span = width - nodeW;
  const xIncome = 0;
  const xTotal = span * 0.30;
  const xMacro = span * 0.63;
  const xDetail = span;

  // Toutes les feuilles de la colonne 4, dans l'ordre de leur macro-catégorie.
  // Chaque branche est déjà triée du plus gros au plus petit par toSortedNodes.
  const details = macros.flatMap((macro) => macro.details.map((node) => ({ ...node, macro })));

  const rowsCount = Math.max(incomes.length, macros.length, details.length, 1);
  const labelsH = rowsCount * LABEL_STEP;   // hauteur qui évite tout chevauchement des libellés
  const baseH = Math.max(compact ? 190 : 230, rowsCount * (compact ? 26 : 30));

  // Les espacements de la colonne la plus aérée sont retirés de la hauteur de
  // référence : l'échelle se règle sur la place restant aux rubans eux-mêmes.
  const reserve = Math.max(details.length - 1, 0) * detailGap;
  const scale = Math.max(baseH - reserve, baseH * 0.45) / Math.max(totalIncome, totalOut, 1);

  /**
   * Prépare une colonne pour un facteur de compression `k` : plancher
   * d'épaisseur appliqué, espacements calculés et hauteur totale mesurée.
   * Épaisseurs, planchers et espacements varient tous avec `k`, donc la hauteur
   * de la colonne lui est exactement proportionnelle — c'est ce qui permet de la
   * ramener dans sa zone en une seule correction.
   * Le placement vertical vient ensuite, une fois connue la colonne la plus haute.
   */
  const measure = (list, x, gapFor, k) => {
    const boxes = list.map((node) => {
      const exact = node.value * scale * k;
      const h = Math.max(exact, MIN_FLOW_H * k);
      // `exact` reste la part proportionnelle : c'est elle qui pave les barres,
      // pour que l'échelle générale ne soit jamais faussée par le plancher.
      return { ...node, x, exact, h, boosted: h > exact + 0.01, y: 0 };
    });

    const gaps = boxes.slice(1).map((box, i) => gapFor(boxes[i], box) * k);
    const blockH = boxes.reduce((t, b) => t + b.h, 0) + gaps.reduce((t, g) => t + g, 0);

    return { boxes, gaps, blockH };
  };

  /** Pose une colonne mesurée, centrée verticalement dans le diagramme. */
  const place = (column, flowH) => {
    let y = topPad + (flowH - column.blockH) / 2;

    column.boxes.forEach((box, i) => {
      if (i) y += column.gaps[i - 1];
      box.y = y;
      y += box.h;
    });

    return column.boxes;
  };

  /** Colonnes 1 et 3 : espacement courant, élargi dès qu'un voisin est au plancher. */
  const plainGapFor = (a, b) => (a.boosted || b.boosted ? thinGap : gap);

  /** Colonne 4 : aérée, davantage encore entre deux flux fins ou deux branches. */
  const detailGapFor = (a, b) => {
    if (a.macro.label !== b.macro.label) return macroGap;
    return a.boosted || b.boosted ? thinGap : detailGap;
  };

  /** Mesure les trois colonnes d'un coup, pour un facteur de compression donné. */
  const measureAll = (k) => {
    const income = measure(incomes, xIncome, plainGapFor, k);
    const macro = measure(macros, xMacro, plainGapFor, k);
    const detail = measure(details, xDetail, detailGapFor, k);

    // Nœud central : hauteur du plus gros des deux côtés.
    const centerH = Math.max(totalIncome, totalOut) * scale * k;

    // Le diagramme prend la hauteur de sa colonne la plus haute.
    return { income, macro, detail, centerH,
      flowH: Math.max(income.blockH, macro.blockH, detail.blockH, centerH) };
  };

  /* Hauteur maximale tolérée dans sa zone. Le diagramme ne défile pas : s'il ne
     tient pas, c'est lui qui se resserre, jamais la zone qui s'allonge. */
  const maxH = Math.max(compact ? 320 : 430, labelsH + topPad + bottomPad);

  // Une première mesure à taille pleine donne la hauteur voulue ; comme tout est
  // proportionnel au facteur, une seule correction suffit à tomber juste.
  const full = measureAll(1);
  const room = Math.max(maxH - topPad - bottomPad, 60);
  const squeeze = Math.min(1, room / Math.max(full.flowH, 1));

  const layout = squeeze === 1 ? full : measureAll(squeeze);
  const { centerH } = layout;
  const flowH = Math.max(layout.flowH, labelsH);

  // Échelle réellement appliquée : c'est elle qui pave les barres.
  const s = scale * squeeze;

  const height = flowH + topPad + bottomPad;

  const incomeNodes = place(layout.income, flowH);
  const macroNodes = place(layout.macro, flowH);
  const detailNodes = place(layout.detail, flowH);
  const centerY = topPad + (flowH - centerH) / 2;

  sankeySvg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  sankeySvg.setAttribute('width', width);
  sankeySvg.setAttribute('height', height);
  sankeySvg.replaceChildren();

  /* -- Rubans -- */
  const allValues = [...incomes, ...macros, ...details].map((n) => n.value);
  const maxFlow = Math.max(...allValues, 1);

  /** Ruban de (x1,y1) vers (x2,y2), d'épaisseur h1 puis h2. */
  const ribbon = ({ x1, y1, h1, x2, y2, h2 }) => {
    const xm = (x1 + x2) / 2;
    return `M ${x1} ${y1} C ${xm} ${y1}, ${xm} ${y2}, ${x2} ${y2}`
      + ` L ${x2} ${y2 + h2} C ${xm} ${y2 + h2}, ${xm} ${y1 + h1}, ${x1} ${y1 + h1} Z`;
  };

  /** Ligne médiane du même ruban, support de la zone de survol élargie. */
  const centerLine = ({ x1, y1, h1, x2, y2, h2 }) => {
    const xm = (x1 + x2) / 2;
    const a = y1 + h1 / 2;
    const b = y2 + h2 / 2;
    return `M ${x1} ${a} C ${xm} ${a}, ${xm} ${b}, ${x2} ${b}`;
  };

  /**
   * Opacité selon le poids du flux. La plage est resserrée depuis l'arrivée de
   * la couleur : au-delà, les teintes claires deviennent indistinctes.
   * Un flux porté au plancher est rabaissé d'un cran : son épaisseur ne dit plus
   * sa taille, c'est à l'opacité de continuer à la dire.
   */
  const weight = (value, boosted) => {
    const base = 0.6 + 0.35 * (value / maxFlow);
    return (boosted ? base * 0.8 : base).toFixed(3);
  };

  /** Classe de couleur d'un flux, d'après sa macro-catégorie. */
  const flowClass = (label) => {
    const key = label.split(' → ')[0];
    if (key === 'Consommation') return 'is-consommation';
    if (key === 'Loyer') return 'is-loyer';
    if (key === 'Investissement') return 'is-investissement';
    if (key === 'Épargne') return 'is-epargne';
    return 'is-income';   // colonne 1 : les catégories de revenus
  };

  const linkLayer = svgEl('g');

  /**
   * Ajoute un ruban et, s'il est trop fin pour être visé confortablement, une
   * zone de survol invisible posée sur sa ligne médiane. Les deux vivent dans un
   * même groupe : viser l'une allume l'autre et sert la même infobulle.
   */
  const addLink = (geom, label, node, kind) => {
    const group = svgEl('g', { class: 'flow-group' });
    group.dataset.label = label;
    group.dataset.value = node.value;

    // Flux « Autres » : le détail regroupé voyage avec lui, pour l'infobulle.
    if (node.breakdown) {
      group.dataset.breakdown = JSON.stringify(node.breakdown.map((item) => [item.label, item.value]));
    }

    group.appendChild(svgEl('path', {
      d: ribbon(geom),
      class: `flow ${kind}${node.boosted ? ' is-boosted' : ''}`,
      'fill-opacity': weight(node.value, node.boosted),
    }));

    // L'extrémité la plus fine décide du confort de visée.
    const thin = Math.min(geom.h1, geom.h2);
    if (thin < hitH) {
      group.appendChild(svgEl('path', {
        d: centerLine(geom),
        class: 'flow-hit',
        // Jamais plus large que le flux et son espacement : la cible du voisin
        // reste atteignable.
        'stroke-width': Math.min(hitH, thin + detailGap),
      }));
    }

    linkLayer.appendChild(group);
  };

  // Colonne 1 → 2 : chaque catégorie de revenu vers le total. Le ruban part à
  // l'épaisseur du nœud et arrive à sa part exacte de la barre centrale, qu'il
  // faut paver sans trou : c'est `exact` qui fait avancer le curseur.
  let cursorIn = centerY + (centerH - totalIncome * s) / 2;
  for (const node of incomeNodes) {
    addLink(
      { x1: node.x + nodeW, y1: node.y, h1: node.h, x2: xTotal, y2: cursorIn, h2: node.exact },
      node.label, node, 'is-income',
    );
    cursorIn += node.exact;
  }

  // Colonne 2 → 3 : le total se répartit entre macro-catégories.
  let cursorOut = centerY + (centerH - totalOut * s) / 2;
  for (const node of macroNodes) {
    addLink(
      { x1: xTotal + nodeW, y1: cursorOut, h1: node.exact, x2: node.x, y2: node.y, h2: node.h },
      node.label, node, flowClass(node.label),
    );
    cursorOut += node.exact;
  }

  // Colonne 3 → 4 : chaque macro se détaille en catégories. Les détails pavent
  // la hauteur réelle de leur barre, plancher compris, pour qu'aucun filet de
  // fond ne reste visible entre deux départs.
  const macroCursor = new Map(macroNodes.map((node) => [node.label, node.y]));
  const macroShare = new Map(macroNodes.map((node) => {
    const exactTotal = node.details.reduce((t, n) => t + n.value * s, 0);
    return [node.label, exactTotal > 0 ? node.h / exactTotal : 0];
  }));

  for (const node of detailNodes) {
    const from = macroCursor.get(node.macro.label);
    const h = node.exact * macroShare.get(node.macro.label);

    addLink(
      { x1: xMacro + nodeW, y1: from, h1: h, x2: node.x, y2: node.y, h2: node.h },
      `${node.macro.label} → ${node.label}`, node, flowClass(node.macro.label),
    );
    macroCursor.set(node.macro.label, from + h);
  }

  sankeySvg.appendChild(linkLayer);

  /* -- Nœuds -- */
  const nodeLayer = svgEl('g');
  const bar = (x, y, h) => nodeLayer.appendChild(
    svgEl('rect', { x, y, width: nodeW, height: Math.max(h, 1.5), rx: 2, class: 'node' }),
  );

  for (const node of [...incomeNodes, ...macroNodes, ...detailNodes]) bar(node.x, node.y, node.h);
  bar(xTotal, centerY, centerH);

  sankeySvg.appendChild(nodeLayer);

  /* -- Libellés -- */
  const leaderLayer = svgEl('g');   // sous les textes : leur liseré masque le raccord
  const textLayer = svgEl('g');

  /**
   * Répartit les libellés verticalement sans chevauchement : on part du centre
   * de chaque nœud, on repousse vers le bas ce qui se superpose, puis une passe
   * retour remonte la pile si elle a débordé sous le diagramme.
   */
  const layoutLabels = (list) => {
    const minStep = LABEL_STEP;

    let previous = -Infinity;
    const placed = list.map((node) => {
      const y = Math.max(node.y + node.h / 2, previous + minStep);
      previous = y;
      return { node, y };
    });

    // Le libellé tient sur deux lignes : c'est la seconde, le montant, qui doit
    // rester dans le cadre.
    let limit = height - bottomPad - AMOUNT_LINE;
    for (let i = placed.length - 1; i >= 0; i -= 1) {
      placed[i].y = Math.min(placed[i].y, limit);
      limit = placed[i].y - minStep;
    }

    // Cas dégénéré (colonne plus chargée que haute) : mieux vaut resserrer en
    // haut que déborder du cadre.
    for (const item of placed) item.y = Math.max(item.y, topPad);

    return placed;
  };

  /**
   * Tronque un libellé qui déborderait de la gouttière qui lui est réservée.
   * Sur un écran étroit, mieux vaut « Investisse… » qu'un texte qui chevauche
   * la colonne voisine.
   */
  const clampLabel = (text, room) => {
    const perChar = 6.6 * fit;                    // largeur moyenne à cette taille
    const max = Math.max(5, Math.floor(room / perChar));
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
  };

  const addLabel = (node, y, anchor, x, room) => {
    const middle = node.y + node.h / 2;
    const edge = anchor === 'end' ? node.x : node.x + nodeW;

    // Libellé repoussé pour éviter un chevauchement : un trait fin le raccroche
    // à sa barre, sans quoi on ne saurait plus de quel flux il parle.
    if (Math.abs(y - middle) > 2) {
      const near = anchor === 'end' ? x + 2 : x - 2;
      leaderLayer.appendChild(svgEl('path', {
        d: `M ${near} ${y} L ${(near + edge) / 2} ${y} L ${edge} ${middle}`,
        class: 'flow-leader',
      }));
    }

    const text = svgEl('text', { x, y, 'text-anchor': anchor, class: 'flow-label' });
    text.appendChild(svgEl('tspan', { x, dy: '-0.1em' })).textContent = clampLabel(node.label, room);

    const amount = svgEl('tspan', { x, dy: '1.4em', class: 'flow-amount' });
    amount.textContent = formatCompact(node.value);
    text.appendChild(amount);

    textLayer.appendChild(text);
  };

  // Colonne 1 à droite de sa barre, colonnes 3 et 4 à gauche de la leur :
  // chaque gouttière ne reçoit ainsi qu'une seule série de libellés.
  // Chaque série dispose de la gouttière qui la sépare de la colonne voisine.
  const incomeX = xIncome + nodeW + 7;
  const macroX = xMacro - 7;
  const detailX = xDetail - 7;

  for (const { node, y } of layoutLabels(incomeNodes)) {
    addLabel(node, y, 'start', incomeX, xTotal - incomeX);
  }
  for (const { node, y } of layoutLabels(macroNodes)) {
    addLabel(node, y, 'end', macroX, macroX - (xTotal + nodeW));
  }
  for (const { node, y } of layoutLabels(detailNodes)) {
    addLabel(node, y, 'end', detailX, detailX - (xMacro + nodeW));
  }

  // Libellé du nœud central, posé au-dessus de la barre.
  const centerLabel = svgEl('text', {
    x: xTotal + nodeW / 2,
    y: 14,
    'text-anchor': 'middle',
    class: 'flow-label is-center',
  });
  centerLabel.textContent = `${hasUnlinked ? 'Entrées totales' : 'Revenus totaux'} · ${formatCompact(totalIncome)}`;
  textLayer.appendChild(centerLabel);

  sankeySvg.appendChild(leaderLayer);
  sankeySvg.appendChild(textLayer);
}

/* -- Infobulle du Sankey (souris et tactile) -- */
function handleSankeyPointer(event) {
  // Le groupe porte le ruban et sa zone de survol élargie : viser l'un ou
  // l'autre donne la même infobulle.
  const group = event.target.closest('.flow-group');
  if (!group) return hideTip(sankeyTip);

  sankeyTip.innerHTML = '';
  sankeyTip.append(
    el('strong', null, group.dataset.label),
    el('span', null, formatMoney(Number(group.dataset.value))),
  );

  // Flux « Autres » : les catégories regroupées sont listées sous le total.
  if (group.dataset.breakdown) {
    for (const [label, value] of JSON.parse(group.dataset.breakdown)) {
      sankeyTip.appendChild(el('span', 'tip-row', `${label} · ${formatMoney(value)}`));
    }
  }

  placeTip(sankeyTip, sankeyBody, event);
}
sankeySvg.addEventListener('pointermove', handleSankeyPointer);
sankeySvg.addEventListener('pointerdown', handleSankeyPointer);
sankeySvg.addEventListener('pointerleave', () => hideTip(sankeyTip));

/* ---------------------------------------------------------
   Dépenses par jour (courbe et calendrier)
   --------------------------------------------------------- */

/** Regroupe les transactions par jour : { total, rent, score, txs }. */
function groupByDay() {
  const days = new Map();

  for (const tx of transactions) {
    let day = days.get(tx.date);
    if (!day) {
      day = { total: 0, rent: 0, score: 0, txs: [] };
      days.set(tx.date, day);
    }

    day.txs.push(tx);
    if (tx.type === 'depense') {
      const net = flows.get(tx.id).expense;
      day.total += net;
      if (isRentCategory(tx.category)) day.rent += net;
    }
  }

  for (const day of days.values()) {
    day.score = roundCents(day.total - day.rent);   // dépense hors loyer, remboursements reliés déduits
    day.txs.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
  }
  return days;
}

const byDay = groupByDay();

/* ---------------------------------------------------------
   Courbe de dépense moyenne par jour
   --------------------------------------------------------- */

/**
 * Un point par jour écoulé : dépense hors loyer depuis le début de la période,
 * divisée par le nombre de jours. Chaque cumul passe par totalsFor(), comme
 * dailyAverage() : le dernier point est donc la moyenne affichée sur Transactions.
 */
function buildCurve(rows, days) {
  const today = todayISO();
  const counted = rows
    .filter((tx) => tx.date <= today && !isRentCategory(tx.category))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  let taken = 0;
  let total = 0;

  return days.filter((iso) => iso <= today).map((iso, i) => {
    const before = taken;
    while (taken < counted.length && counted[taken].date <= iso) taken += 1;
    if (taken > before) total = totalsFor(counted.slice(0, taken), flows).expense;

    return { iso, average: total / (i + 1), spent: byDay.get(iso)?.score ?? 0 };
  });
}

/** Arrondit un pas d'axe à 1, 2, 5 ou 10 × une puissance de 10. */
function niceStep(raw) {
  const exponent = Math.floor(Math.log10(Math.abs(raw) || 1));
  const magnitude = 10 ** exponent;
  const normalized = raw / magnitude;

  if (normalized <= 1) return magnitude;
  if (normalized <= 2) return 2 * magnitude;
  if (normalized <= 5) return 5 * magnitude;
  return 10 * magnitude;
}

/**
 * Tracé lisse passant par tous les points (interpolation cubique monotone).
 * Entre deux points, la courbe reste toujours comprise entre leurs deux valeurs :
 * elle ne peut donc ni dépasser un sommet ni descendre sous zéro.
 */
function smoothPath(points) {
  const slopes = points.slice(1).map((p, i) => (p.y - points[i].y) / (p.x - points[i].x));

  const tangents = points.map((unused, i) => {
    if (i === 0) return slopes[0];
    if (i === points.length - 1) return slopes[i - 1];

    const a = slopes[i - 1];
    const b = slopes[i];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);   // plat à un sommet ou à un creux
  });

  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length; i += 1) {
    const from = points[i - 1];
    const to = points[i];
    const third = (to.x - from.x) / 3;
    d += ` C ${from.x + third} ${from.y + tangents[i - 1] * third},`
      + ` ${to.x - third} ${to.y - tangents[i] * third}, ${to.x} ${to.y}`;
  }
  return d;
}

/** Repères du survol, renouvelés à chaque dessin : { points, guide, marker }. */
let curveHover = null;

function renderCurve() {
  hideCurveTip();
  curveSvg.replaceChildren();
  curveHover = null;

  const hasExpense = curve.some((point) => point.average > 0 || point.spent > 0);
  curveBody.hidden = !hasExpense;
  curveEmpty.hidden = hasExpense;
  curveEmpty.textContent = curve.length
    ? 'Aucune dépense hors loyer sur cette période.'
    : 'Cette période n’a pas encore commencé.';
  if (!hasExpense) return;

  /* -- Géométrie et échelles : l'axe des montants part toujours de zéro -- */
  const width = Math.max(curveBody.clientWidth, 240);
  const height = 230;
  const padT = 10;
  const padB = 26;
  const padL = 44;
  const padR = 8;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const highest = Math.max(...curve.map((point) => point.average));
  const tick = Math.max(niceStep(highest / 4), 0.5);
  const max = Math.max(Math.ceil(highest / tick), 1) * tick;

  const step = curve.length > 1 ? innerW / (curve.length - 1) : 0;
  const points = curve.map((point, i) => ({
    x: curve.length > 1 ? padL + i * step : padL + innerW / 2,
    y: padT + innerH * (1 - point.average / max),
  }));

  curveSvg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  curveSvg.setAttribute('height', height);

  /* -- Grille et montants -- */
  for (let value = 0; value <= max + tick / 2; value += tick) {
    const y = padT + innerH * (1 - value / max);
    curveSvg.appendChild(svgEl('line', { x1: padL, y1: y, x2: width - padR, y2: y, class: 'grid' }));

    const label = svgEl('text', { x: padL - 8, y: y + 3.5, 'text-anchor': 'end', class: 'axis-label' });
    label.textContent = formatCompact(value);
    curveSvg.appendChild(label);
  }

  /* -- Dates : le premier et le dernier jour, et d'autres entre eux si la place le permet -- */
  const last = curve.length - 1;
  const parts = Math.min(last, Math.max(1, Math.floor(innerW / 90)));
  const shown = new Set([0, last]);
  for (let i = 1; i < parts; i += 1) shown.add(Math.round((i * last) / parts));

  for (const i of shown) {
    const anchor = last === 0 ? 'middle' : i === 0 ? 'start' : i === last ? 'end' : 'middle';
    const label = svgEl('text', { x: points[i].x, y: height - 6, 'text-anchor': anchor, class: 'axis-label' });
    label.textContent = frenchDate(shortDateFormatter, new Date(`${curve[i].iso}T00:00:00`));
    curveSvg.appendChild(label);
  }

  /* -- Courbe ; les points ne sont marqués que s'ils ont la place d'être distincts -- */
  const guide = svgEl('line', { y1: padT, y2: padT + innerH, class: 'guide', visibility: 'hidden' });
  curveSvg.appendChild(guide);

  if (points.length > 1) curveSvg.appendChild(svgEl('path', { d: smoothPath(points), class: 'curve-line' }));

  if (points.length === 1 || step >= 8) {
    for (const { x, y } of points) curveSvg.appendChild(svgEl('circle', { cx: x, cy: y, r: 2.6, class: 'curve-dot' }));
  }

  const marker = svgEl('circle', { r: 5, class: 'curve-dot is-marker', visibility: 'hidden' });
  curveSvg.appendChild(marker);

  curveHover = { points, guide, marker, width };
}

/** Bulle du jour le plus proche du pointeur : date, moyenne, dépense du jour. */
function handleCurvePointer(event) {
  if (!curveHover) return;
  const { points, guide, marker, width } = curveHover;

  const box = curveSvg.getBoundingClientRect();
  const x = ((event.clientX - box.left) / box.width) * width;
  const span = points[points.length - 1].x - points[0].x;
  const ratio = span ? (x - points[0].x) / span : 0;
  const i = Math.round(Math.min(Math.max(ratio, 0), 1) * (points.length - 1));

  guide.setAttribute('x1', points[i].x);
  guide.setAttribute('x2', points[i].x);
  guide.setAttribute('visibility', 'visible');
  marker.setAttribute('cx', points[i].x);
  marker.setAttribute('cy', points[i].y);
  marker.setAttribute('visibility', 'visible');

  curveTip.replaceChildren(
    el('strong', null, frenchDate(dateFormatter, new Date(`${curve[i].iso}T00:00:00`))),
    el('span', 'tip-row', `Moyenne : ${formatMoney(curve[i].average)}`),
    el('span', 'tip-row', `Dépense du jour hors loyer : ${formatMoney(curve[i].spent)}`),
  );
  placeTip(curveTip, curveBody, event);
}

function hideCurveTip() {
  hideTip(curveTip);
  curveHover?.guide.setAttribute('visibility', 'hidden');
  curveHover?.marker.setAttribute('visibility', 'hidden');
}

curveSvg.addEventListener('pointermove', handleCurvePointer);
curveSvg.addEventListener('pointerdown', handleCurvePointer);
curveSvg.addEventListener('pointerleave', hideCurveTip);

/* ---------------------------------------------------------
   Calendrier des dépenses
   --------------------------------------------------------- */

/*
 * Une ligne par semaine, une colonne par jour, du lundi au dimanche, sur toute la
 * période choisie. L'intensité ne tient compte que des dépenses nettes, loyer exclu.
 * Les nuances suivent les quartiles des jours dépensiers des 12 derniers mois,
 * quelle que soit la période : une couleur garde le même sens d'un mois à l'autre.
 */

const heatDateFormatter = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

/** Percentile « au rang le plus proche » d'une liste triée par ordre croissant. */
function quantile(sorted, p) {
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}

/** Seuils entre les nuances 1|2, 2|3 et 3|4 ; vide s'il n'y a aucun jour dépensier. */
function buildHeatThresholds() {
  const end = todayISO();
  const d = new Date(`${end}T00:00:00`);
  d.setFullYear(d.getFullYear() - 1);
  d.setDate(d.getDate() + 1);
  const start = toISO(d.getFullYear(), d.getMonth(), d.getDate());

  const scores = [...byDay]
    .filter(([iso, day]) => iso >= start && iso <= end && day.score > 0.005)
    .map(([, day]) => day.score)
    .sort((a, b) => a - b);

  return scores.length ? [0.25, 0.5, 0.75].map((p) => quantile(scores, p)) : [];
}

const heatThresholds = buildHeatThresholds();

/** Case dont la bulle est affichée, pour éviter de la reconstruire à chaque mouvement. */
let heatActive = null;

/** Nuance d'une case : 0 (aucune dépense hors loyer) à 4 (quart le plus dépensier). */
function heatLevel(score) {
  if (!(score > 0.005) || !heatThresholds.length) return 0;
  const [q1, q2, q3] = heatThresholds;
  if (score <= q1) return 1;
  if (score <= q2) return 2;
  if (score <= q3) return 3;
  return 4;
}

/** Légende « Moins … Plus » ; chaque nuance rappelle sa fourchette au survol. */
function renderHeatLegend() {
  const [q1, q2, q3] = heatThresholds;
  const ranges = heatThresholds.length
    ? [
      'Aucune dépense (hors loyer)',
      `Jusqu’à ${formatMoney(q1)}`,
      `${formatMoney(q1)} – ${formatMoney(q2)}`,
      `${formatMoney(q2)} – ${formatMoney(q3)}`,
      `Plus de ${formatMoney(q3)}`,
    ]
    : ['Aucune dépense (hors loyer)', '', '', '', ''];

  const swatches = ranges.map((range, level) => {
    const swatch = el('span', 'heat-swatch');
    swatch.dataset.level = String(level);
    if (range) swatch.title = range;
    return swatch;
  });

  heatLegend.replaceChildren(
    el('span', 'heat-legend-label', 'Moins'),
    ...swatches,
    el('span', 'heat-legend-label', 'Plus'),
  );
}

function renderHeatmap(days) {
  hideHeatTip();

  const today = todayISO();
  const inPeriod = new Set(days);
  const weeks = [...new Set(days.map(mondayOf))];
  const manyYears = days.length > 0 && days[0].slice(0, 4) !== days[days.length - 1].slice(0, 4);

  const fragment = document.createDocumentFragment();
  let month = '';

  for (const monday of weeks) {
    const names = [];
    const cells = [];

    for (let i = 0; i < 7; i += 1) {
      const iso = shiftDays(monday, i);
      const cell = el('span', 'heat-cell');
      cells.push(cell);
      if (!inPeriod.has(iso)) continue;   // hors période : la case reste vide

      // Nom du mois en marge de la semaine où il commence.
      if (monthKey(iso) !== month) {
        month = monthKey(iso);
        const name = MONTHS[Number(iso.slice(5, 7)) - 1];
        names.push(manyYears ? `${name} ${iso.slice(2, 4)}` : name);
      }

      cell.textContent = String(Number(iso.slice(8)));
      if (iso > today) {
        cell.classList.add('is-future');
        continue;
      }
      cell.dataset.day = iso;
      cell.dataset.level = String(heatLevel(byDay.get(iso)?.score ?? 0));
      cell.classList.toggle('is-today', iso === today);
    }

    const label = el('span', 'heat-month');
    for (const name of names) label.appendChild(el('span', null, name));
    fragment.append(label, ...cells);
  }

  heatGrid.replaceChildren(fragment);
}

/* -- Bulle d'info du calendrier -- */

/** Date complète : « mardi 4 novembre 2026 », avec le « 1er » d'usage. */
function heatDateLabel(iso) {
  const date = new Date(`${iso}T00:00:00`);
  const text = heatDateFormatter.format(date);
  return date.getDate() === 1 ? text.replace(/ 1 /, ' 1er ') : text;
}

function fillHeatTip(iso) {
  const day = byDay.get(iso);
  const total = day?.total ?? 0;

  const totalText = day?.rent > 0
    ? `Dépensé : ${formatMoney(total)} (dont loyer ${formatMoney(day.rent)})`
    : `Dépensé : ${formatMoney(total)}`;

  heatTip.replaceChildren(
    el('strong', null, heatDateLabel(iso)),
    el('span', 'tip-row heat-tip-total', totalText),
  );

  if (!day || !day.txs.length) {
    heatTip.appendChild(el('span', 'tip-row', 'Aucune transaction'));
    return;
  }

  const list = el('ul', 'heat-tip-list');
  for (const tx of day.txs) {
    const sign = SIGNS[tx.type] > 0 ? '+' : SIGNS[tx.type] < 0 ? '−' : '';
    const item = el('li', 'heat-tx');
    item.dataset.type = tx.type;
    item.append(
      el('span', 'heat-tx-name', tx.name),
      el('span', 'heat-tx-amount', `${sign}${formatMoney(tx.amount)}`),
      el('span', 'heat-tx-type', `${TYPES[tx.type] ?? tx.type} · ${tx.category}`),
    );
    list.appendChild(item);
  }
  heatTip.appendChild(list);
}

/** Affiche la bulle au-dessus de la case (ou dessous, si la place manque). */
function showHeatTip(cell) {
  heatActive = cell;
  fillHeatTip(cell.dataset.day);

  const box = cell.getBoundingClientRect();
  placeTip(heatTip, heatBody, { clientX: box.left + box.width / 2, clientY: box.top }, box.height + 8);
}

function hideHeatTip() {
  heatActive = null;
  hideTip(heatTip);
}

// Souris : la bulle suit le survol et disparaît en quittant les cases.
heatGrid.addEventListener('pointermove', (event) => {
  if (event.pointerType === 'touch') return;
  const cell = event.target.closest('[data-day]');
  if (!cell) hideHeatTip();
  else if (cell !== heatActive) showHeatTip(cell);
});

heatGrid.addEventListener('pointerleave', (event) => {
  if (event.pointerType !== 'touch') hideHeatTip();
});

// Toucher (et clic) : ouvre la bulle de la case.
// « click » ne se déclenche pas après un glissement : faire défiler n'ouvre rien.
heatGrid.addEventListener('click', (event) => {
  const cell = event.target.closest('[data-day]');
  if (cell) showHeatTip(cell);
});

// Un toucher (ou clic) ailleurs que sur une case ferme la bulle.
document.addEventListener('pointerdown', (event) => {
  if (heatActive && !event.target.closest?.('#heat [data-day]')) hideHeatTip();
});

/* ---------------------------------------------------------
   Rendu global
   --------------------------------------------------------- */

/** Recalcule tout pour la période choisie. */
function render() {
  const rows = filtered();
  const days = periodDays();

  hideTip(sankeyTip);
  renderFigures(rows);

  const daily = dailyAverage(rows, flows, timeFilter, transactions);
  $('#kpiDaily').textContent = daily === null ? '—' : formatMoney(daily);

  curve = buildCurve(rows, days);
  renderCurve();
  renderSankey();
  renderHeatmap(days);
}

// Les deux SVG sont dimensionnés en pixels : on les redessine au redimensionnement.
let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    hideHeatTip();
    renderSankey();
    renderCurve();
  }, 150);
});

/* ---------------------------------------------------------
   Démarrage
   --------------------------------------------------------- */

timeFilter = createTimeFilter($('#timeBar'), {
  getTransactions: () => transactions,
  onChange: render,
  initial: 'month',
});

renderHeatLegend();
render();
