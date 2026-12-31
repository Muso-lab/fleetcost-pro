import * as XLSX from 'xlsx';
import { MONTH_NAMES, MONTH_SHORT_NAMES } from './cashFlowCalculations.js';
import { OVERHEAD_MACRO_CATEGORIES, OVERHEAD_PAYMENT_MODES } from '../data/initialData.js';

const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

/**
 * Costruisce la matrice Excel trasposta (Mesi in colonna, Dati in righe)
 * per Fatturato, Costi Operativi, Margine (M.O.L.), Costi Generali, EBITDA e Fabbisogno Finanziario.
 * Funzione pura riutilizzabile e testabile in Node.
 */
export const buildMonthlySummaryMatrix = ({
  year = 2026,
  scopeLabel = 'Tutto il Portfolio',
  budgetData = {},
  overheadsAnalysis = null
}) => {
  const monthlyCashFlow = Array.isArray(budgetData?.monthlyCashFlow) ? budgetData.monthlyCashFlow : [];
  const monthlySeries = Array.isArray(overheadsAnalysis?.monthlySeries) ? overheadsAnalysis.monthlySeries : [];

  const headers = [
    'Voce / Indicatore',
    ...MONTH_NAMES,
    'Totale / Fine Anno'
  ];

  const rows = [];
  const currencyRowIndices = [];
  const percentRowIndices = [];
  const integerRowIndices = [];
  const sectionRowIndices = [];

  const addSection = (title) => {
    sectionRowIndices.push(rows.length);
    rows.push([title, ...Array(13).fill('')]);
  };

  const addRow = (label, values12, totalValue, type = 'currency') => {
    const idx = rows.length;
    if (type === 'currency') currencyRowIndices.push(idx);
    else if (type === 'percent') percentRowIndices.push(idx);
    else if (type === 'integer') integerRowIndices.push(idx);

    const clean12 = Array.from({ length: 12 }, (_, m) => {
      const val = values12[m];
      if (val === '' || val === null || val === undefined) return '';
      if (type === 'integer') return Math.round(Number(val) || 0);
      return round2(val);
    });
    const cleanTotal = (totalValue === '' || totalValue === null || totalValue === undefined)
      ? ''
      : (type === 'integer' ? Math.round(Number(totalValue) || 0) : round2(totalValue));

    rows.push([label, ...clean12, cleanTotal]);
  };

  // Metadati intestazione
  rows.push(['FOUR SUSTAINABLE LOGISTICS — RIEPILOGO MENSILE ECONOMICO & FINANZIARIO']);
  rows.push([`Esercizio: ${year}`, `Perimetro: ${scopeLabel}`, `Estratto il: ${new Date().toLocaleDateString('it-IT')}`]);
  rows.push([]);

  // Header tabella (indice riga 3)
  const headerRowIndex = rows.length;
  rows.push(headers);

  // SEZIONE 1 — CONTO ECONOMICO OPERATIVO
  addSection('1. CONTO ECONOMICO OPERATIVO (COMMESSE)');

  const activeCounts = monthlyCashFlow.map(m => Number(m.activeProjectsCount) || 0);
  addRow('Commesse Attive (nr.)', activeCounts, Math.max(0, ...activeCounts), 'integer');

  const revenues = monthlyCashFlow.map(m => Number(m.revenue) || 0);
  const totalRevenue = revenues.reduce((a, b) => a + b, 0);
  addRow('Fatturato Operativo (€)', revenues, totalRevenue, 'currency');

  const opCosts = monthlyCashFlow.map(m => Number(m.cost) || 0);
  const totalOpCosts = opCosts.reduce((a, b) => a + b, 0);
  addRow('Costi Operativi Totali (€)', opCosts, totalOpCosts, 'currency');

  const sumOf = (fn) => {
    const vals = monthlyCashFlow.map(fn);
    return [vals, vals.reduce((a, b) => a + b, 0)];
  };

  const [driversV, driversT] = sumOf(m => Number(m.costBreakdown?.driver) || 0);
  addRow('  • Autisti (€)', driversV, driversT, 'currency');

  const [fuelV, fuelT] = sumOf(m => Number(m.costBreakdown?.fuelNet ?? m.costBreakdown?.fuel) || 0);
  addRow('  • Energia / Carburante (€)', fuelV, fuelT, 'currency');

  const [tollsV, tollsT] = sumOf(m => Number(m.costBreakdown?.tolls) || 0);
  addRow('  • Pedaggi (€)', tollsV, tollsT, 'currency');

  const [tiresV, tiresT] = sumOf(m => Number(m.costBreakdown?.tires) || 0);
  addRow('  • Pneumatici (€)', tiresV, tiresT, 'currency');

  const [vLeaseV, vLeaseT] = sumOf(m => Number(m.costBreakdown?.vehicleLease) || 0);
  addRow('  • Noleggi Mezzi (€)', vLeaseV, vLeaseT, 'currency');

  const [tLeaseV, tLeaseT] = sumOf(m => Number(m.costBreakdown?.trailerLease) || 0);
  addRow('  • Noleggi Semirimorchi (€)', tLeaseV, tLeaseT, 'currency');

  const [accV, accT] = sumOf(m =>
    (Number(m.costBreakdown?.refrigeration) || 0) +
    (Number(m.costBreakdown?.telematics) || 0) +
    (Number(m.costBreakdown?.washing) || 0) +
    (Number(m.costBreakdown?.extraCosts) || 0)
  );
  addRow('  • Frigo / Telematica / Lavaggi / Extra (€)', accV, accT, 'currency');

  const [thirdV, thirdT] = sumOf(m =>
    (Number(m.costBreakdown?.partnerMargin) || 0) +
    (Number(m.costBreakdown?.porterage) || 0) +
    (Number(m.costBreakdown?.otherCosts) || 0)
  );
  addRow('  • Vettori Terzi / Facchinaggio / Altri (€)', thirdV, thirdT, 'currency');

  const opMol = monthlyCashFlow.map(m => Number(m.mol) || 0);
  const totalOpMol = opMol.reduce((a, b) => a + b, 0);
  addRow('M.O.L. Operativo (Margine Lordo) (€)', opMol, totalOpMol, 'currency');

  const opMolPct = monthlyCashFlow.map((m, idx) => (revenues[idx] > 0 ? (opMol[idx] / revenues[idx]) * 100 : 0));
  const totalOpMolPct = totalRevenue > 0 ? (totalOpMol / totalRevenue) * 100 : 0;
  addRow('M.O.L. Operativo (%)', opMolPct, totalOpMolPct, 'percent');

  rows.push([]);

  // SEZIONE 2 — COSTI GENERALI, MARKETING & EBITDA AZIENDALE
  if (monthlySeries.length === 12) {
    addSection('2. COSTI GENERALI, MARKETING & EBITDA AZIENDALE');

    const fixedCompV = monthlySeries.map(r => Number(r.fixedComponentOverheads) || 0);
    const fixedCompT = fixedCompV.reduce((a, b) => a + b, 0);
    addRow('Costi Fissi & Struttura (quota fissa) (€)', fixedCompV, fixedCompT, 'currency');

    const mktFixedV = monthlySeries.map(r => Number(r.marketingFixedOverheads) || 0);
    const mktFixedT = mktFixedV.reduce((a, b) => a + b, 0);
    addRow('Spese di Marketing (quota fissa) (€)', mktFixedV, mktFixedT, 'currency');

    const varOvV = monthlySeries.map(r => Number(r.variableOverheads) || 0);
    const varOvT = varOvV.reduce((a, b) => a + b, 0);
    const varLabel = (overheadsAnalysis?.totalVariableRevenuePercent || 0) > 0
      ? `Costi Variabili su Fatturato (${overheadsAnalysis.totalVariableRevenuePercent}%) (€)`
      : 'Costi Variabili su Fatturato (€)';
    addRow(varLabel, varOvV, varOvT, 'currency');

    const totOvV = monthlySeries.map(r => Number(r.totalOverheads) || 0);
    const totOvT = totOvV.reduce((a, b) => a + b, 0);
    addRow('Totale Costi Generali & Marketing (€)', totOvV, totOvT, 'currency');

    const ebitdaV = monthlySeries.map(r => Number(r.companyEbitda) || 0);
    const ebitdaT = ebitdaV.reduce((a, b) => a + b, 0);
    addRow('EBITDA Aziendale Netto (€)', ebitdaV, ebitdaT, 'currency');

    const ebitdaPctV = monthlySeries.map((r, idx) => (revenues[idx] > 0 ? (ebitdaV[idx] / revenues[idx]) * 100 : 0));
    const ebitdaPctT = totalRevenue > 0 ? (ebitdaT / totalRevenue) * 100 : 0;
    addRow('EBITDA Aziendale Netto (%)', ebitdaPctV, ebitdaPctT, 'percent');

    rows.push([]);
  }

  // SEZIONE 3 — CASH FLOW & FABBISOGNO FINANZIARIO
  addSection('3. CASH FLOW & FABBISOGNO FINANZIARIO');

  const openingCashV = monthlyCashFlow.map(m => Number(m.openingCash) || 0);
  const initialCashYear = openingCashV.length > 0 ? openingCashV[0] : (Number(budgetData?.initialCashBalance) || 0);
  addRow('Saldo Cassa Iniziale (€)', openingCashV, initialCashYear, 'currency');

  const cashInV = monthlyCashFlow.map(m => Number(m.cashIn) || 0);
  addRow('Incassi / Entrate Totali (€)', cashInV, cashInV.reduce((a, b) => a + b, 0), 'currency');

  const cashOutV = monthlyCashFlow.map(m => Number(m.cashOut) || 0);
  addRow('Uscite Operative Totali (€)', cashOutV, cashOutV.reduce((a, b) => a + b, 0), 'currency');

  const netCashV = monthlyCashFlow.map(m => Number(m.netCashFlow) || 0);
  addRow('Flusso di Cassa Operativo Netto (€)', netCashV, netCashV.reduce((a, b) => a + b, 0), 'currency');

  const closingCashV = monthlyCashFlow.map(m => Number(m.closingCash) || 0);
  addRow('Saldo Cassa Operativo Finale (€)', closingCashV, closingCashV[11] ?? 0, 'currency');

  const opGapV = monthlyCashFlow.map(m => Number(m.workingCapitalGap) || 0);
  const maxOpGap = Math.max(0, ...opGapV);
  addRow('Fabbisogno Finanziario Operativo (Deficit) (€)', opGapV, maxOpGap, 'currency');

  if (monthlySeries.length === 12) {
    const ovCashOutV = monthlySeries.map(r => Number(r.overheadsCashOut ?? r.totalOverheads) || 0);
    const ovCashOutT = overheadsAnalysis?.overheadsCashOutAnnual ?? ovCashOutV.reduce((a, b) => a + b, 0);
    addRow('Uscite Cassa Costi Generali (per mod. pagamento) (€)', ovCashOutV, ovCashOutT, 'currency');

    const closeAfterOvV = monthlySeries.map(r => Number(r.closingCashAfterOverheads) || 0);
    addRow('Saldo Cassa Netto post Costi Generali (Stima) (€)', closeAfterOvV, closeAfterOvV[11] ?? 0, 'currency');

    const gapAfterOvV = monthlySeries.map(r => Number(r.workingCapitalGapAfterOverheads) || 0);
    const maxGapAfterOv = Math.max(0, ...gapAfterOvV);
    addRow('Fabbisogno Finanziario Complessivo post Costi Gen. (€)', gapAfterOvV, maxGapAfterOv, 'currency');
  }

  rows.push([]);
  addSection('4. RIEPILOGO BANCABILITÀ & BREAK-EVEN');
  addRow(
    'Fido Bancario Consigliato Operativo (+15% buffer) (€)',
    Array(12).fill(''),
    Number(budgetData?.suggestedCreditLine) || 0,
    'currency'
  );
  if (overheadsAnalysis) {
    addRow(
      'Fatturato di Break-Even Aziendale (€/anno)',
      Array(12).fill(''),
      overheadsAnalysis.breakEvenRevenue !== null ? overheadsAnalysis.breakEvenRevenue : '',
      overheadsAnalysis.breakEvenRevenue !== null ? 'currency' : 'text'
    );
    addRow(
      'Copertura Struttura (MOL / Costi Generali)',
      Array(12).fill(''),
      overheadsAnalysis.overheadCoverageRatio !== null ? overheadsAnalysis.overheadCoverageRatio : '',
      'text'
    );
  }

  return {
    headers,
    rows,
    headerRowIndex,
    currencyRowIndices,
    percentRowIndices,
    integerRowIndices,
    sectionRowIndices
  };
};

/**
 * Genera e scarica il file Excel multi-foglio FOUR con Foglio 1 mensilizzato (mesi in colonna, dati in righe)
 */
export const exportMonthlyFinancialExcel = ({
  year = 2026,
  portfolioScope = 'consolidated',
  budgetData = {},
  overheadsAnalysis = null,
  filePrefix = 'FOUR_Riepilogo_Mensilizzato'
}) => {
  const scopeLabel = portfolioScope === 'activeOnly'
    ? 'Solo Status Quo'
    : portfolioScope === 'potentialOnly'
      ? 'Solo Trattative'
      : 'Tutto il Portfolio';

  const wb = XLSX.utils.book_new();

  // FOGLIO 1: Riepilogo Mensilizzato (Mesi in colonna, Dati in righe)
  const matrix = buildMonthlySummaryMatrix({
    year,
    scopeLabel,
    budgetData,
    overheadsAnalysis
  });

  const wsSummary = XLSX.utils.aoa_to_sheet(matrix.rows);
  wsSummary['!cols'] = [
    { wch: 46 },
    ...MONTH_NAMES.map(() => ({ wch: 14 })),
    { wch: 19 }
  ];

  // Formattazione numerica celle
  const applyNumberFormat = (rowIndices, formatStr) => {
    rowIndices.forEach((rIdx) => {
      for (let c = 1; c <= 13; c++) {
        const ref = XLSX.utils.encode_cell({ r: rIdx, c });
        const cell = wsSummary[ref];
        if (cell && typeof cell.v === 'number') {
          cell.z = formatStr;
        }
      }
    });
  };

  applyNumberFormat(matrix.currencyRowIndices, '#,##0.00');
  applyNumberFormat(matrix.percentRowIndices, '0.0"%"');
  applyNumberFormat(matrix.integerRowIndices, '#,##0');

  XLSX.utils.book_append_sheet(wb, wsSummary, 'Riepilogo Mensilizzato');

  // FOGLIO 2: Cash Flow Mensile (dettaglio scadenze)
  const monthlyCashFlow = Array.isArray(budgetData?.monthlyCashFlow) ? budgetData.monthlyCashFlow : [];
  if (monthlyCashFlow.length > 0) {
    const cashFlowRows = monthlyCashFlow.map(m => ({
      Mese: m.monthName,
      'Saldo Iniziale (€)': round2(m.openingCash),
      'Incassi da Clienti (€)': round2(m.inflowBreakdown?.clientsRegular),
      'Anticipi Factoring (€)': round2(m.inflowBreakdown?.factoringAdvance),
      'Totale Entrate (€)': round2(m.cashIn),
      'Uscite Autisti (€)': round2(m.outflowBreakdown?.drivers),
      'Uscite Energia / Carburante (€)': round2(m.outflowBreakdown?.lngFuel),
      'Uscite Telepass (€)': round2(m.outflowBreakdown?.tollsTelepass),
      'Uscite Noleggi M1-D10 (€)': round2(m.outflowBreakdown?.leasesM1D10),
      'Uscite Noleggi M1-D30 (€)': round2(m.outflowBreakdown?.leasesM1D30),
      'Uscite Noleggi M2-D20 (€)': round2(m.outflowBreakdown?.leasesM2D20),
      'Uscite Fornitori Altri (€)': round2(m.outflowBreakdown?.suppliersOther),
      'Caparre Start-up (€)': round2(m.outflowBreakdown?.deposits),
      'Totale Uscite (€)': round2(m.cashOut),
      'Flusso Netto Mese (€)': round2(m.netCashFlow),
      'Saldo Cassa Finale (€)': round2(m.closingCash),
      'Fabbisogno / Deficit (€)': round2(m.workingCapitalGap)
    }));
    const wsCashFlow = XLSX.utils.json_to_sheet(cashFlowRows);
    XLSX.utils.book_append_sheet(wb, wsCashFlow, 'Cash Flow Mensile');
  }

  // FOGLIO 3: Cash Flow Quindicinale (24 periodi)
  const biweeklyCashFlow = Array.isArray(budgetData?.biweeklyCashFlow) ? budgetData.biweeklyCashFlow : [];
  if (biweeklyCashFlow.length > 0) {
    const biweeklyRows = biweeklyCashFlow.map(p => ({
      Quindicina: p.label,
      'Saldo Iniziale (€)': round2(p.openingCash),
      'Incassi Clienti (€)': round2(p.inflowBreakdown?.clients),
      'Anticipi Factoring (€)': round2(p.inflowBreakdown?.factoring),
      'Totale Entrate (€)': round2(p.cashIn),
      'Autisti Netti G.10 (€)': round2(p.outflowBreakdown?.driversNet),
      'Autisti INPS/F24 G.16 (€)': round2(p.outflowBreakdown?.driversInpsF24),
      'Energia / Carburante (€)': round2(p.outflowBreakdown?.lngFuel),
      'Telepass (€)': round2(p.outflowBreakdown?.tollsTelepass),
      'Noleggi (€)': round2(p.outflowBreakdown?.leases),
      'Altri Fornitori (€)': round2(p.outflowBreakdown?.otherSuppliers),
      'Caparre (€)': round2(p.outflowBreakdown?.deposits),
      'Totale Uscite (€)': round2(p.cashOut),
      'Flusso Netto (€)': round2(p.netCashFlow),
      'Saldo Finale (€)': round2(p.closingCash),
      'Fabbisogno (€)': round2(p.workingCapitalGap)
    }));
    const wsBiweekly = XLSX.utils.json_to_sheet(biweeklyRows);
    XLSX.utils.book_append_sheet(wb, wsBiweekly, 'Cash Flow Quindicinale');
  }

  // FOGLIO 4: Dettaglio Costi Generali & Variabili su Fatturato
  if (overheadsAnalysis?.items?.length > 0) {
    const catLabelMap = Object.fromEntries(OVERHEAD_MACRO_CATEGORIES.map(c => [c.id, c.label]));
    const payLabelMap = Object.fromEntries(OVERHEAD_PAYMENT_MODES.map(p => [p.id, p.label]));
    const detailRows = overheadsAnalysis.items.map((item) => ({
      Sezione: item.section === 'marketing' ? 'Marketing & Comm.' : 'Costi Fissi',
      Stato: item.enabled ? 'Attiva' : 'Disattivata',
      Descrizione: item.name,
      'Macro Categoria': catLabelMap[item.macroCategory] || item.macroCategory,
      'Modalità Pagamento': payLabelMap[item.paymentMode] || item.paymentMode || 'Bonifico 30 gg d.f.f.m. (M+1)',
      'Scala su Lavoratori': item.scaleByWorkers ? 'SÌ' : 'NO',
      'Unità Effettive': item.effectiveUnits,
      'Costo Unitario (€)': round2(item.unitCost),
      'Ricorrenze/Anno': item.occurrences,
      '% Fatturato': round2(item.revenuePercent || 0),
      'Quota Fissa Annua (€)': round2(item.fixedAmount),
      'Quota Variabile (% Fatt.) (€)': round2(item.variableAmount),
      'Totale Annuo (€)': round2(item.annualAmount),
      'Media Mensile (€)': round2(item.monthlyAvg),
      'Mese Avvio': MONTH_SHORT_NAMES[(item.startMonth || 1) - 1] || 'Gen',
      Note: item.notes || ''
    }));
    const wsDetail = XLSX.utils.json_to_sheet(detailRows);
    wsDetail['!cols'] = [
      { wch: 18 }, { wch: 12 }, { wch: 42 }, { wch: 34 }, { wch: 30 },
      { wch: 17 }, { wch: 14 }, { wch: 15 }, { wch: 14 },
      { wch: 12 }, { wch: 18 }, { wch: 22 }, { wch: 16 },
      { wch: 16 }, { wch: 12 }, { wch: 36 }
    ];
    XLSX.utils.book_append_sheet(wb, wsDetail, 'Dettaglio Costi Generali');
  }

  XLSX.writeFile(wb, `${filePrefix}_${year}_${portfolioScope}.xlsx`);
};
