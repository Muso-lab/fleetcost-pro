import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Link } from 'react-router-dom';
import * as XLSX from 'xlsx';
import storageService from '../services/storageService';
import { OVERHEAD_MACRO_CATEGORIES } from '../data/initialData';
import {
  MONTH_SHORT_NAMES,
  calculateAnnualBudgetAndCashFlow,
  calculateCompanyOverheadsAndEbitda,
  isPotentialProject,
  isFrozenProject,
  formatEUR,
  formatPercent
} from '../utils/cashFlowCalculations';
import {
  Building2,
  TrendingUp,
  TrendingDown,
  DollarSign,
  Plus,
  Trash2,
  RotateCcw,
  Download,
  Sliders,
  Users,
  Sparkles,
  Search,
  Filter,
  Calendar,
  Target,
  ShieldCheck,
  AlertTriangle,
  Wallet,
  Megaphone,
  Layers,
  CheckCircle2,
  ArrowRight,
  PieChart as PieIcon,
  BarChart3
} from 'lucide-react';
import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Line,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine
} from 'recharts';

const EMPTY_WHAT_IF = {
  presetId: 'base',
  headcountDelta: 0,
  fixedPctDelta: 0,
  marketingPctDelta: 0,
  revenuePctDelta: 0
};

const WHAT_IF_PRESETS = [
  {
    id: 'base',
    label: 'Base (Dati Attuali)',
    desc: 'Nessuna variazione rispetto al piano inserito',
    values: { headcountDelta: 0, fixedPctDelta: 0, marketingPctDelta: 0, revenuePctDelta: 0 }
  },
  {
    id: 'lean',
    label: 'Snello (-25% Mkt / -10% Fissi)',
    desc: 'Contenimento costi di struttura e marketing',
    values: { headcountDelta: 0, fixedPctDelta: -10, marketingPctDelta: -25, revenuePctDelta: 0 }
  },
  {
    id: 'growth',
    label: 'Crescita (+6 Lav. / +15% Ricavi)',
    desc: 'Espansione flotta con adeguamento organico',
    values: { headcountDelta: 6, fixedPctDelta: 0, marketingPctDelta: 10, revenuePctDelta: 15 }
  },
  {
    id: 'stress',
    label: 'Stress (-15% Ricavi / +10% Fissi)',
    desc: 'Test di tenuta margine e Break-Even',
    values: { headcountDelta: 0, fixedPctDelta: 10, marketingPctDelta: 0, revenuePctDelta: -15 }
  }
];

const formatCompactEUR = (value) => {
  const num = Number(value) || 0;
  if (Math.abs(num) >= 1000000) return `${(num / 1000000).toFixed(2)}M €`;
  if (Math.abs(num) >= 1000) return `${(num / 1000).toFixed(0)}k €`;
  return `${num.toFixed(0)} €`;
};

const OverheadsPage = () => {
  const [fleet, setFleet] = useState([]);
  const [trailers, setTrailers] = useState([]);
  const [projects, setProjects] = useState([]);
  const [settings, setSettings] = useState(null);
  const [overheadsConfig, setOverheadsConfig] = useState(() => storageService.getOverheads());

  const [selectedYear, setSelectedYear] = useState(2027);
  const [portfolioScope, setPortfolioScope] = useState('consolidated');
  const [whatIf, setWhatIf] = useState(EMPTY_WHAT_IF);
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [saveFeedback, setSaveFeedback] = useState('');

  const saveTimerRef = useRef(null);
  const pendingConfigRef = useRef(null);
  const feedbackTimerRef = useRef(null);

  const flashSaved = useCallback((msg = 'Salvato in Cloud') => {
    setSaveFeedback(msg);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => setSaveFeedback(''), 2200);
  }, []);

  const flushSave = useCallback((overrideConfig = null) => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const target = overrideConfig || pendingConfigRef.current;
    if (!target) return;
    pendingConfigRef.current = null;
    storageService.saveOverheads(target);
    flashSaved('Salvato in Cloud');
  }, [flashSaved]);

  const scheduleSave = useCallback((nextConfig, immediate = false) => {
    setOverheadsConfig(nextConfig);
    pendingConfigRef.current = nextConfig;
    if (immediate) {
      flushSave(nextConfig);
      return;
    }
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      flushSave();
    }, 450);
  }, [flushSave]);

  useEffect(() => {
    const refreshOperationalData = () => {
      setFleet(storageService.getFleet());
      setTrailers(storageService.getTrailers());
      setProjects(storageService.getProjects());
      setSettings(storageService.getSettings());
    };
    refreshOperationalData();

    const unsubscribe = storageService.subscribe((event) => {
      if (event.type === 'data') {
        refreshOperationalData();
        if (event.source === 'cloud' && !pendingConfigRef.current) {
          setOverheadsConfig(storageService.getOverheads());
        }
      }
    });

    return () => {
      unsubscribe();
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
      if (pendingConfigRef.current) {
        storageService.saveOverheads(pendingConfigRef.current);
        pendingConfigRef.current = null;
      }
    };
  }, []);

  // Commesse filtrate escludendo sempre le congelate/rinviate
  const activePortfolioProjects = useMemo(() => projects.filter(p => !isFrozenProject(p)), [projects]);
  const frozenProjectsCount = projects.length - activePortfolioProjects.length;
  const statusQuoProjects = useMemo(() => activePortfolioProjects.filter(p => !isPotentialProject(p)), [activePortfolioProjects]);
  const potentialProjects = useMemo(() => activePortfolioProjects.filter(p => isPotentialProject(p)), [activePortfolioProjects]);

  const effectiveProjects = useMemo(() => {
    if (portfolioScope === 'activeOnly') return statusQuoProjects;
    if (portfolioScope === 'potentialOnly') return potentialProjects;
    return activePortfolioProjects;
  }, [portfolioScope, activePortfolioProjects, statusQuoProjects, potentialProjects]);

  const budgetData = useMemo(() => {
    return calculateAnnualBudgetAndCashFlow(effectiveProjects, {
      year: selectedYear,
      initialCashBalance: Number(settings?.financialDefaults?.initialCashBalance ?? 50000),
      acciseRecoveryEnabled: Boolean(settings?.treasuryRules?.acciseRecovery?.enabled),
      fleet,
      trailers
    });
  }, [effectiveProjects, selectedYear, settings, fleet, trailers]);

  const isWhatIfActive = useMemo(() => {
    return (
      whatIf.headcountDelta !== 0 ||
      whatIf.fixedPctDelta !== 0 ||
      whatIf.marketingPctDelta !== 0 ||
      whatIf.revenuePctDelta !== 0
    );
  }, [whatIf]);

  const analysis = useMemo(() => {
    return calculateCompanyOverheadsAndEbitda(effectiveProjects, overheadsConfig, {
      year: selectedYear,
      settings: settings || {},
      fleet,
      trailers,
      budgetData,
      whatIf: isWhatIfActive ? whatIf : null
    });
  }, [effectiveProjects, overheadsConfig, selectedYear, settings, fleet, trailers, budgetData, whatIf, isWhatIfActive]);

  // Baseline senza What-If per confronto delta
  const baselineAnalysis = useMemo(() => {
    if (!isWhatIfActive) return analysis;
    return calculateCompanyOverheadsAndEbitda(effectiveProjects, overheadsConfig, {
      year: selectedYear,
      settings: settings || {},
      fleet,
      trailers,
      budgetData,
      whatIf: null
    });
  }, [isWhatIfActive, analysis, effectiveProjects, overheadsConfig, selectedYear, settings, fleet, trailers, budgetData]);

  // --- HANDLERS MODIFICA PARAMETRI & VOCI ---
  const handleConfigField = (field, value, immediate = false) => {
    const next = { ...overheadsConfig, [field]: value };
    scheduleSave(next, immediate);
  };

  const handleUpdateItem = (itemId, patch, immediate = false) => {
    const nextItems = (overheadsConfig.items || []).map((item) => {
      if (item.id !== itemId) return item;
      const updated = { ...item, ...patch };
      if (patch.scaleByWorkers === true) {
        updated.units = overheadsConfig.headcount ?? 23;
      }
      return updated;
    });
    scheduleSave({ ...overheadsConfig, items: nextItems }, immediate);
  };

  const handleAddItem = (section) => {
    const newId = `ov_custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newItem = {
      id: newId,
      name: section === 'marketing' ? 'Nuova spesa marketing' : 'Nuovo costo fisso',
      section,
      macroCategory: section === 'marketing' ? 'marketing' : 'structure',
      units: 1,
      scaleByWorkers: false,
      unitCost: 0,
      occurrences: 12,
      startMonth: 1,
      enabled: true,
      notes: ''
    };
    scheduleSave({
      ...overheadsConfig,
      items: [...(overheadsConfig.items || []), newItem]
    }, true);
  };

  const handleDeleteItem = (itemId) => {
    const target = (overheadsConfig.items || []).find(i => i.id === itemId);
    if (!target) return;
    if (!confirm(`Eliminare la voce "${target.name}"?\nPer disattivarla temporaneamente senza perderla puoi usare la casella di spunta.`)) {
      return;
    }
    const nextItems = (overheadsConfig.items || []).filter(i => i.id !== itemId);
    scheduleSave({ ...overheadsConfig, items: nextItems }, true);
  };

  const handleResetToExcel = () => {
    if (!confirm('Ripristinare tutte le voci dei Costi Generali e Marketing al modello Excel iniziale (405.240,00 €/anno)?\nLe commesse, la flotta e le altre impostazioni non saranno modificate.')) {
      return;
    }
    const clean = storageService.resetOverheadsToDefault();
    pendingConfigRef.current = null;
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    setOverheadsConfig(clean);
    setWhatIf(EMPTY_WHAT_IF);
    flashSaved('Modello Excel ripristinato');
  };

  const handleSyncHeadcount = () => {
    const suggested = analysis.suggestedHeadcount;
    const next = { ...overheadsConfig, headcount: suggested };
    scheduleSave(next, true);
    flashSaved(`Organico allineato a ${suggested} lavoratori`);
  };

  const handleApplyPreset = (preset) => {
    setWhatIf({
      presetId: preset.id,
      ...preset.values
    });
  };

  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();

    const scopeLabel = portfolioScope === 'activeOnly'
      ? 'Solo Status Quo'
      : portfolioScope === 'potentialOnly'
        ? 'Solo Trattative'
        : 'Tutto il Portfolio';

    const pnlRows = [
      ['ANALISI COSTI GENERALI & EBITDA AZIENDALE - FOUR SUSTAINABLE LOGISTICS'],
      ['Esercizio', selectedYear, 'Perimetro', scopeLabel],
      ['Distribuzione mensile', analysis.distributionMode === 'linear' ? 'Lineare (/12)' : 'Per scadenza / competenza'],
      ['Nr. Lavoratori applicato', analysis.effectiveHeadcount, 'Scenario What-If attivo', isWhatIfActive ? 'SÌ' : 'NO'],
      [],
      ['VOCE CONTO ECONOMICO', 'ANNUO (€)', 'MEDIA MENSILE (€)', '% SU FATTURATO'],
      ['Fatturato Operativo', +analysis.annualRevenue.toFixed(2), +(analysis.annualRevenue / 12).toFixed(2), 100],
      ['Costi Operativi Commesse', +analysis.annualOperationalCost.toFixed(2), +(analysis.annualOperationalCost / 12).toFixed(2), +(analysis.annualRevenue > 0 ? (analysis.annualOperationalCost / analysis.annualRevenue) * 100 : 0).toFixed(2)],
      ['M.O.L. Operativo Commesse', +analysis.operationalMol.toFixed(2), +(analysis.operationalMol / 12).toFixed(2), +analysis.operationalMolPercent.toFixed(2)],
      ['Costi Fissi & Struttura', +analysis.fixedAnnual.toFixed(2), +(analysis.fixedAnnual / 12).toFixed(2), +(analysis.annualRevenue > 0 ? (analysis.fixedAnnual / analysis.annualRevenue) * 100 : 0).toFixed(2)],
      ['Spese di Marketing', +analysis.marketingAnnual.toFixed(2), +(analysis.marketingAnnual / 12).toFixed(2), +(analysis.annualRevenue > 0 ? (analysis.marketingAnnual / analysis.annualRevenue) * 100 : 0).toFixed(2)],
      ['Totale Costi Generali & Marketing', +analysis.totalOverheadsAnnual.toFixed(2), +analysis.totalOverheadsMonthlyAvg.toFixed(2), +analysis.overheadsIncidencePercent.toFixed(2)],
      ['EBITDA Aziendale Netto', +analysis.companyEbitda.toFixed(2), +(analysis.companyEbitda / 12).toFixed(2), +analysis.companyEbitdaPercent.toFixed(2)],
      ['Ammortamenti / Oneri Extra', +analysis.amortizationAnnual.toFixed(2), +(analysis.amortizationAnnual / 12).toFixed(2), ''],
      ['EBIT (Risultato Operativo Netto)', +analysis.ebit.toFixed(2), +(analysis.ebit / 12).toFixed(2), ''],
      [`Imposte Stimate (${analysis.taxRatePercent}%)`, +analysis.estimatedTaxes.toFixed(2), +(analysis.estimatedTaxes / 12).toFixed(2), ''],
      ['Utile Netto Stimato', +analysis.estimatedNetIncome.toFixed(2), +(analysis.estimatedNetIncome / 12).toFixed(2), +analysis.netIncomePercent.toFixed(2)],
      [],
      ['INDICI DI SOSTENIBILITÀ & RIBALTAMENTO'],
      ['Fatturato di Break-Even (€/anno)', analysis.breakEvenRevenue !== null ? +analysis.breakEvenRevenue.toFixed(2) : 'N/A'],
      ['Margine di Sicurezza (€/anno)', analysis.safetyMarginEuro !== null ? +analysis.safetyMarginEuro.toFixed(2) : 'N/A'],
      ['Margine di Sicurezza (%)', analysis.safetyMarginPercent !== null ? +analysis.safetyMarginPercent.toFixed(2) : 'N/A'],
      ['Copertura Struttura (MOL / Costi Gen.)', analysis.overheadCoverageRatio !== null ? +analysis.overheadCoverageRatio.toFixed(2) : 'N/A'],
      ['Costo Generali per Commessa Attiva (€/mese)', +analysis.overheadPerProjectMonthly.toFixed(2)],
      ['Costo Generali per Mezzo Impegnato (€/mese)', +analysis.overheadPerVehicleMonthly.toFixed(2)],
      ['Costo Generali per Km (€/km)', +analysis.overheadPerKm.toFixed(4)]
    ];

    const wsPnl = XLSX.utils.aoa_to_sheet(pnlRows);
    wsPnl['!cols'] = [{ wch: 42 }, { wch: 18 }, { wch: 20 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(wb, wsPnl, 'Conto Economico & KPI');

    const catLabelMap = Object.fromEntries(OVERHEAD_MACRO_CATEGORIES.map(c => [c.id, c.label]));
    const detailRows = analysis.items.map((item) => ({
      Sezione: item.section === 'marketing' ? 'Marketing' : 'Costi Fissi',
      Stato: item.enabled ? 'Attiva' : 'Disattivata',
      Descrizione: item.name,
      'Macro Categoria': catLabelMap[item.macroCategory] || item.macroCategory,
      'Scala su Lavoratori': item.scaleByWorkers ? 'SÌ' : 'NO',
      'Unità Effettive': item.effectiveUnits,
      'Costo Unitario (€)': +item.unitCost.toFixed(2),
      'Ricorrenze/Anno': item.occurrences,
      'Mese Avvio': MONTH_SHORT_NAMES[item.startMonth - 1] || 'Gen',
      'Totale Annuo (€)': +item.annualAmount.toFixed(2),
      'Media Mensile (€)': +item.monthlyAvg.toFixed(2),
      Note: item.notes || ''
    }));
    const wsDetail = XLSX.utils.json_to_sheet(detailRows);
    wsDetail['!cols'] = [
      { wch: 12 }, { wch: 12 }, { wch: 44 }, { wch: 36 },
      { wch: 18 }, { wch: 14 }, { wch: 16 }, { wch: 15 },
      { wch: 12 }, { wch: 16 }, { wch: 16 }, { wch: 36 }
    ];
    XLSX.utils.book_append_sheet(wb, wsDetail, 'Dettaglio Costi Generali');

    XLSX.writeFile(wb, `FOUR_Costi_Generali_EBITDA_${selectedYear}.xlsx`);
  };

  // --- FILTRO TABELLE ---
  const filterItems = (section) => {
    const q = searchTerm.trim().toLowerCase();
    return analysis.items.filter((item) => {
      if (item.section !== section) return false;
      if (categoryFilter !== 'all' && item.macroCategory !== categoryFilter) return false;
      if (q && !(item.name || '').toLowerCase().includes(q) && !(item.notes || '').toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  };

  const fixedItems = filterItems('fixed');
  const marketingItems = filterItems('marketing');

  const ebitdaDelta = isWhatIfActive ? analysis.companyEbitda - baselineAnalysis.companyEbitda : 0;
  const overheadsDelta = isWhatIfActive ? analysis.totalOverheadsAnnual - baselineAnalysis.totalOverheadsAnnual : 0;

  const coverageRatio = analysis.overheadCoverageRatio;
  const coverageBadgeClass = coverageRatio === null
    ? 'bg-slate-100 text-slate-600'
    : coverageRatio >= 1.5
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : coverageRatio >= 1
        ? 'bg-amber-50 text-amber-700 border-amber-200'
        : 'bg-rose-50 text-rose-700 border-rose-200';

  const renderSectionTable = (section, itemsList, subtotalValue, accentClass, IconComp, title, subtitle) => (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/70">
        <div className="flex items-center gap-3">
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${accentClass}`}>
            <IconComp className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-extrabold text-slate-900">{title}</h3>
            <p className="text-xs text-slate-500">{subtitle}</p>
          </div>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <div className="text-right">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Subtotale Annuo</div>
            <div className="text-lg font-extrabold text-slate-900">
              {formatEUR(subtotalValue)}
              <span className="text-xs font-semibold text-slate-500 ml-1.5">({formatEUR(subtotalValue / 12)}/m)</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => handleAddItem(section)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#0b2440] hover:bg-[#164e87] text-white text-xs font-bold transition shadow-sm"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{section === 'marketing' ? 'Nuova Voce Marketing' : 'Nuova Voce Fissa'}</span>
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse min-w-[940px]">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-500">
              <th className="py-2.5 px-3 w-10 text-center">On</th>
              <th className="py-2.5 px-2 min-w-[240px]">Voce di Costo &amp; Note</th>
              <th className="py-2.5 px-2 w-[180px]">Macro-Categoria</th>
              <th className="py-2.5 px-2 w-[112px] text-center">Unità / Lav.</th>
              <th className="py-2.5 px-2 w-[118px] text-right">Costo Unit. (€)</th>
              <th className="py-2.5 px-2 w-[82px] text-center">Ricorr.</th>
              <th className="py-2.5 px-2 w-[86px] text-center">Avvio</th>
              <th className="py-2.5 px-2 w-[122px] text-right">Annuo (€)</th>
              <th className="py-2.5 px-2 w-[108px] text-right">Media/m (€)</th>
              <th className="py-2.5 px-3 w-10 text-center"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {itemsList.length === 0 ? (
              <tr>
                <td colSpan={10} className="py-8 text-center text-slate-400">
                  Nessuna voce trovata con i filtri correnti.
                </td>
              </tr>
            ) : (
              itemsList.map((item) => {
                const rawItem = (overheadsConfig.items || []).find(r => r.id === item.id) || item;
                return (
                  <tr
                    key={item.id}
                    className={`transition ${item.enabled ? 'hover:bg-slate-50/90' : 'bg-slate-50/60 opacity-60 hover:opacity-85'}`}
                  >
                    <td className="py-2 px-3 text-center">
                      <input
                        type="checkbox"
                        checked={item.enabled}
                        onChange={(e) => handleUpdateItem(item.id, { enabled: e.target.checked }, true)}
                        className="w-4 h-4 rounded border-slate-300 text-[#164e87] focus:ring-[#164e87] cursor-pointer"
                        title={item.enabled ? 'Disattiva voce (non eliminata)' : 'Riattiva voce'}
                      />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="text"
                        value={rawItem.name}
                        onChange={(e) => handleUpdateItem(item.id, { name: e.target.value })}
                        onBlur={() => flushSave()}
                        className="w-full px-2 py-1 rounded-lg border border-transparent hover:border-slate-200 focus:border-[#164e87] focus:bg-white bg-transparent font-semibold text-slate-800 outline-none"
                      />
                      <input
                        type="text"
                        value={rawItem.notes || ''}
                        placeholder="Aggiungi nota opzionale..."
                        onChange={(e) => handleUpdateItem(item.id, { notes: e.target.value })}
                        onBlur={() => flushSave()}
                        className="w-full px-2 py-0.5 text-[10px] text-slate-500 bg-transparent border border-transparent hover:border-slate-200 focus:border-slate-300 focus:bg-white rounded outline-none"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <select
                        value={rawItem.macroCategory}
                        onChange={(e) => handleUpdateItem(item.id, { macroCategory: e.target.value }, true)}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-medium text-slate-700 focus:border-[#164e87] outline-none"
                      >
                        {OVERHEAD_MACRO_CATEGORIES.map((cat) => (
                          <option key={cat.id} value={cat.id}>{cat.label}</option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2 px-2">
                      <div className="flex items-center justify-center gap-1">
                        {item.scaleByWorkers ? (
                          <span
                            className="px-2 py-1 rounded-lg bg-sky-50 border border-sky-200 text-sky-700 font-bold text-[11px] whitespace-nowrap"
                            title="Scala automaticamente sul numero lavoratori"
                          >
                            ×{item.effectiveUnits} lav.
                          </span>
                        ) : (
                          <input
                            type="number"
                            min="0"
                            step="1"
                            value={rawItem.units}
                            onChange={(e) => handleUpdateItem(item.id, { units: Number(e.target.value) })}
                            onBlur={() => flushSave()}
                            className="w-14 px-1.5 py-1 rounded-lg border border-slate-200 text-center font-semibold text-slate-800 focus:border-[#164e87] outline-none"
                          />
                        )}
                        <button
                          type="button"
                          onClick={() => handleUpdateItem(item.id, { scaleByWorkers: !item.scaleByWorkers }, true)}
                          title={item.scaleByWorkers ? 'Scollega dal nr. lavoratori' : 'Scala automaticamente sul nr. lavoratori'}
                          className={`p-1 rounded-md border transition ${
                            item.scaleByWorkers
                              ? 'bg-sky-600 text-white border-sky-600'
                              : 'bg-white text-slate-400 border-slate-200 hover:text-sky-600 hover:border-sky-300'
                          }`}
                        >
                          <Users className="w-3 h-3" />
                        </button>
                      </div>
                    </td>
                    <td className="py-2 px-2 text-right">
                      <input
                        type="number"
                        min="0"
                        step="10"
                        value={rawItem.unitCost}
                        onChange={(e) => handleUpdateItem(item.id, { unitCost: Number(e.target.value) })}
                        onBlur={() => flushSave()}
                        className="w-24 px-2 py-1 rounded-lg border border-slate-200 text-right font-semibold text-slate-800 focus:border-[#164e87] outline-none"
                      />
                    </td>
                    <td className="py-2 px-2 text-center">
                      <input
                        type="number"
                        min="0"
                        max="12"
                        step="1"
                        value={rawItem.occurrences}
                        onChange={(e) => {
                          const v = Math.min(12, Math.max(0, parseInt(e.target.value, 10) || 0));
                          handleUpdateItem(item.id, { occurrences: v });
                        }}
                        onBlur={() => flushSave()}
                        className="w-14 px-1.5 py-1 rounded-lg border border-slate-200 text-center font-semibold text-slate-800 focus:border-[#164e87] outline-none"
                        title="Numero di ricorrenze nell'anno (1 = una tantum, 4 = trimestrale, 12 = mensile)"
                      />
                    </td>
                    <td className="py-2 px-2 text-center">
                      <select
                        value={rawItem.startMonth || 1}
                        onChange={(e) => handleUpdateItem(item.id, { startMonth: parseInt(e.target.value, 10) }, true)}
                        className={`w-16 px-1 py-1 rounded-lg border text-[11px] font-semibold outline-none ${
                          analysis.distributionMode === 'scheduled'
                            ? 'border-indigo-300 bg-indigo-50/60 text-indigo-800'
                            : 'border-slate-200 bg-white text-slate-500'
                        }`}
                        title="Mese di partenza / scadenza (usato in modalità Per Scadenza/Competenza)"
                      >
                        {MONTH_SHORT_NAMES.map((mName, idx) => (
                          <option key={mName} value={idx + 1}>{mName}</option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2 px-2 text-right font-extrabold text-slate-900 whitespace-nowrap">
                      {item.enabled ? formatEUR(item.annualAmount) : (
                        <span className="text-slate-400 line-through font-medium">{formatEUR(item.rawAnnual)}</span>
                      )}
                    </td>
                    <td className="py-2 px-2 text-right font-semibold text-slate-500 whitespace-nowrap">
                      {formatEUR(item.monthlyAvg)}
                    </td>
                    <td className="py-2 px-3 text-center">
                      <button
                        type="button"
                        onClick={() => handleDeleteItem(item.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                        title="Elimina voce"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
          <tfoot>
            <tr className="bg-slate-100/80 border-t-2 border-slate-200 text-xs font-extrabold text-slate-900">
              <td colSpan={7} className="py-2.5 px-3 text-right uppercase tracking-wider text-[11px] text-slate-600">
                Subtotale {title} ({itemsList.filter(i => i.enabled).length} voci attive)
              </td>
              <td className="py-2.5 px-2 text-right whitespace-nowrap">
                {formatEUR(itemsList.reduce((acc, i) => acc + i.annualAmount, 0))}
              </td>
              <td className="py-2.5 px-2 text-right text-slate-600 whitespace-nowrap">
                {formatEUR(itemsList.reduce((acc, i) => acc + i.monthlyAvg, 0))}
              </td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Hero Header */}
      <div className="bg-gradient-to-r from-[#0b2440] via-[#103358] to-[#1e1b4b] rounded-3xl p-6 text-white shadow-xl border border-[#164e87]/50">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/15 text-[11px] font-bold text-cyan-200">
              <Building2 className="w-3.5 h-3.5" />
              <span>Conto Economico Completo • Struttura &amp; EBITDA Aziendale</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              Costi Generali &amp; Sostenibilità Aziendale
            </h1>
            <p className="text-sm text-slate-200/90 max-w-3xl">
              Integra il <strong className="text-emerald-300">M.O.L. Operativo delle commesse</strong> con i costi fissi di sede, personale indiretto, certificazioni e marketing per determinare l&apos;<strong className="text-white">EBITDA Aziendale Netto</strong>, il <strong className="text-amber-300">Break-Even Point</strong> e il ribaltamento per mezzo e commessa.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 flex-shrink-0">
            {saveFeedback && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-xs font-bold">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {saveFeedback}
              </span>
            )}
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold transition shadow-lg"
            >
              <Download className="w-4 h-4" />
              <span>Esporta Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              onClick={handleResetToExcel}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-bold transition"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Ripristina Modello Excel</span>
            </button>
          </div>
        </div>
      </div>

      {/* Filtro Perimetro & Esercizio (coerente con Dashboard) */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-600 uppercase tracking-wider">
            <Filter className="w-3.5 h-3.5 text-[#164e87]" />
            <span>Perimetro Commesse:</span>
          </div>
          <div className="inline-flex flex-wrap bg-slate-100 p-1 rounded-xl gap-1">
            {[
              { id: 'consolidated', label: 'Tutto il Portfolio', count: activePortfolioProjects.length },
              { id: 'activeOnly', label: 'Solo Status Quo', count: statusQuoProjects.length },
              { id: 'potentialOnly', label: 'Solo Trattative', count: potentialProjects.length }
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPortfolioScope(opt.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
                  portfolioScope === opt.id
                    ? 'bg-[#0b2440] text-white shadow-sm'
                    : 'text-slate-600 hover:bg-white'
                }`}
              >
                <span>{opt.label}</span>
                <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${
                  portfolioScope === opt.id ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                }`}>
                  {opt.count}
                </span>
              </button>
            ))}
          </div>
          {frozenProjectsCount > 0 && (
            <span className="text-[11px] font-semibold text-sky-700 bg-sky-50 border border-sky-200 px-2.5 py-1 rounded-full">
              {frozenProjectsCount} congelate escluse
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Calendar className="w-4 h-4 text-slate-500" />
          <span className="text-xs font-bold text-slate-600">Esercizio:</span>
          {[2026, 2027].map((y) => (
            <button
              key={y}
              type="button"
              onClick={() => setSelectedYear(y)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                selectedYear === y
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {y === 2026 ? '2026 Corrente' : '2027 Proiezione'}
            </button>
          ))}
        </div>
      </div>

      {/* Executive P&L KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Fatturato Operativo ({selectedYear})
            </span>
            <DollarSign className="w-4 h-4 text-[#164e87]" />
          </div>
          <div className="mt-2 text-2xl font-extrabold text-[#164e87]">
            {formatEUR(analysis.annualRevenue)}
          </div>
          <div className="mt-2 flex items-center justify-between text-xs text-slate-500">
            <span>Media mensile: <strong className="text-slate-700">{formatEUR(analysis.annualRevenue / 12)}/m</strong></span>
            <span>{analysis.activeProjectsInYear} comm.</span>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              M.O.L. Operativo Commesse
            </span>
            <TrendingUp className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-extrabold text-emerald-700">
            {formatEUR(analysis.operationalMol)}
          </div>
          <div className="mt-2 flex items-center justify-between text-xs text-slate-500">
            <span>Margine: <strong className="text-emerald-700">{formatPercent(analysis.operationalMolPercent)}</strong></span>
            <span>{formatEUR(analysis.operationalMol / 12)}/m</span>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-indigo-200 shadow-sm p-5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-700">
              Costi Generali &amp; Marketing
            </span>
            <Building2 className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="mt-2 text-2xl font-extrabold text-indigo-700">
            {formatEUR(analysis.totalOverheadsAnnual)}
          </div>
          <div className="mt-2 text-[11px] text-slate-600 flex items-center justify-between">
            <span>Fissi: <strong>{formatCompactEUR(analysis.fixedAnnual)}</strong> • Mkt: <strong>{formatCompactEUR(analysis.marketingAnnual)}</strong></span>
            <span className="font-bold text-indigo-700">{formatPercent(analysis.overheadsIncidencePercent)} ric.</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 flex items-center justify-between">
            <span>Media mensile: <strong>{formatEUR(analysis.totalOverheadsMonthlyAvg)}/m</strong></span>
            {isWhatIfActive && overheadsDelta !== 0 && (
              <span className={`font-bold ${overheadsDelta > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                {overheadsDelta > 0 ? '+' : ''}{formatCompactEUR(overheadsDelta)}
              </span>
            )}
          </div>
        </div>

        <div className={`bg-white rounded-2xl border shadow-sm p-5 ${
          analysis.companyEbitda >= 0 ? 'border-emerald-200' : 'border-rose-200'
        }`}>
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              EBITDA Aziendale Netto
            </span>
            {analysis.companyEbitda >= 0
              ? <ShieldCheck className="w-4 h-4 text-emerald-600" />
              : <TrendingDown className="w-4 h-4 text-rose-600" />}
          </div>
          <div className={`mt-2 text-2xl font-extrabold ${
            analysis.companyEbitda >= 0 ? 'text-emerald-600' : 'text-rose-600'
          }`}>
            {formatEUR(analysis.companyEbitda)}
          </div>
          <div className="mt-2 flex items-center justify-between text-xs">
            <span className={`font-bold ${analysis.companyEbitda >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
              {formatPercent(analysis.companyEbitdaPercent)} su fatturato
            </span>
            {isWhatIfActive && ebitdaDelta !== 0 && (
              <span className={`text-[11px] font-bold ${ebitdaDelta >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                Δ {ebitdaDelta >= 0 ? '+' : ''}{formatCompactEUR(ebitdaDelta)}
              </span>
            )}
          </div>
          <div className="mt-1.5 pt-1.5 border-t border-slate-100 text-[11px] text-slate-600 flex items-center justify-between">
            <span>EBIT: <strong>{formatCompactEUR(analysis.ebit)}</strong></span>
            <span>Utile Netto: <strong className={analysis.estimatedNetIncome >= 0 ? 'text-emerald-700' : 'text-rose-600'}>{formatCompactEUR(analysis.estimatedNetIncome)}</strong></span>
          </div>
        </div>
      </div>

      {/* Strip Indici Break-Even, Copertura, Ribaltamento & Cassa */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-amber-50 text-amber-600 flex-shrink-0">
            <Target className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Fatturato di Break-Even</div>
            <div className="text-lg font-extrabold text-slate-900">
              {analysis.breakEvenRevenue !== null ? formatEUR(analysis.breakEvenRevenue) : 'N/A'}
            </div>
            {analysis.safetyMarginEuro !== null ? (
              <div className={`text-[11px] font-semibold mt-0.5 ${analysis.safetyMarginEuro >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                {analysis.safetyMarginEuro >= 0
                  ? `Margine sicurezza: +${formatPercent(analysis.safetyMarginPercent)} (+${formatCompactEUR(analysis.safetyMarginEuro)})`
                  : `Gap da colmare: ${formatEUR(Math.abs(analysis.safetyMarginEuro))}`}
              </div>
            ) : (
              <div className="text-[11px] text-rose-600 font-semibold mt-0.5">M.O.L. operativo non positivo</div>
            )}
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-indigo-50 text-indigo-600 flex-shrink-0">
            <Layers className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Copertura Struttura</div>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${coverageBadgeClass}`}>
                {coverageRatio === null ? 'N/A' : coverageRatio >= 1.5 ? 'Solida' : coverageRatio >= 1 ? 'In Equilibrio' : 'In Deficit'}
              </span>
            </div>
            <div className="text-lg font-extrabold text-slate-900">
              {coverageRatio !== null ? `${coverageRatio.toFixed(2)}x` : 'N/A'}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Rapporto M.O.L. Operativo / Costi Generali
            </div>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-sky-50 text-[#164e87] flex-shrink-0">
            <Building2 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Ribaltamento Struttura</div>
            <div className="text-lg font-extrabold text-slate-900">
              {formatEUR(analysis.overheadPerVehicleMonthly)} <span className="text-xs font-semibold text-slate-500">/mezzo/m</span>
            </div>
            <div className="text-[11px] text-slate-600 mt-0.5">
              {formatEUR(analysis.overheadPerProjectMonthly)}/comm/m • {analysis.overheadPerKm.toFixed(3)} €/km
            </div>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-emerald-50 text-emerald-600 flex-shrink-0">
            <Wallet className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Impatto Cassa Stimato</div>
            <div className={`text-lg font-extrabold ${analysis.netFinalCashAfterOverheads >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
              {formatEUR(analysis.netFinalCashAfterOverheads)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1">
              <span>Operativa: {formatCompactEUR(analysis.operationalFinalCash)}</span>
              <Link to="/cashflow" className="text-[#164e87] font-bold hover:underline inline-flex items-center">
                <ArrowRight className="w-3 h-3" />
              </Link>
            </div>
          </div>
        </div>
      </div>

      {/* Pannello Ipotesi Strutturali & Laboratorio What-If */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Parametri Salvati */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-[#164e87]" />
              <h2 className="text-sm font-extrabold text-slate-900">Ipotesi Strutturali (Salvate in Cloud)</h2>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-600 block">Nr. Lavoratori</label>
              <input
                type="number"
                min="0"
                max="500"
                value={overheadsConfig.headcount ?? 23}
                onChange={(e) => handleConfigField('headcount', Math.max(0, parseInt(e.target.value, 10) || 0))}
                onBlur={() => flushSave()}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-extrabold text-slate-900 focus:border-[#164e87] outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-600 block">IRES+IRAP (%)</label>
              <input
                type="number"
                min="0"
                max="60"
                step="0.1"
                value={overheadsConfig.taxRatePercent ?? 27.9}
                onChange={(e) => handleConfigField('taxRatePercent', Math.max(0, Number(e.target.value) || 0))}
                onBlur={() => flushSave()}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-extrabold text-slate-900 focus:border-[#164e87] outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-600 block">Ammort. Extra (€/a)</label>
              <input
                type="number"
                min="0"
                step="1000"
                value={overheadsConfig.amortizationAnnual ?? 0}
                onChange={(e) => handleConfigField('amortizationAnnual', Math.max(0, Number(e.target.value) || 0))}
                onBlur={() => flushSave()}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-extrabold text-slate-900 focus:border-[#164e87] outline-none"
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <div className="text-[11px] text-slate-600">
              Stima auto: <strong>{analysis.estimatedDriversCount} autisti</strong> (commesse dirette) + <strong>{analysis.activeStaffItemsCount} staff</strong> = <strong>{analysis.suggestedHeadcount} lav.</strong>
            </div>
            <button
              type="button"
              onClick={handleSyncHeadcount}
              className="px-3 py-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-700 text-[11px] font-bold transition whitespace-nowrap"
            >
              Allinea a {analysis.suggestedHeadcount} Lav.
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <span className="text-[11px] font-bold text-slate-600">Distribuzione nel Grafico Mensile:</span>
            <div className="inline-flex bg-slate-100 p-1 rounded-xl gap-1">
              {[
                { id: 'linear', label: 'Lineare (/12)' },
                { id: 'scheduled', label: 'Per Scadenza' }
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => handleConfigField('distributionMode', m.id, true)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                    analysis.distributionMode === m.id
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Laboratorio What-If (Non distruttivo) */}
        <div className={`lg:col-span-7 rounded-2xl border shadow-sm p-5 space-y-4 transition ${
          isWhatIfActive ? 'bg-amber-50/40 border-amber-300' : 'bg-white border-slate-200'
        }`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sliders className={`w-4 h-4 ${isWhatIfActive ? 'text-amber-600' : 'text-indigo-600'}`} />
              <h2 className="text-sm font-extrabold text-slate-900">Simulatore What-If Rapido (Non Distruttivo)</h2>
              {isWhatIfActive && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-amber-800 text-[10px] font-bold">
                  <Sparkles className="w-3 h-3" /> Simulazione Attiva
                </span>
              )}
            </div>
            {isWhatIfActive && (
              <button
                type="button"
                onClick={() => setWhatIf(EMPTY_WHAT_IF)}
                className="text-xs font-bold text-amber-700 hover:underline flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Azzera What-If
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {WHAT_IF_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleApplyPreset(preset)}
                title={preset.desc}
                className={`px-2.5 py-2 rounded-xl border text-[11px] font-bold transition text-left ${
                  whatIf.presetId === preset.id
                    ? 'bg-[#0b2440] text-white border-[#0b2440] shadow-sm'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
            <div>
              <div className="flex justify-between text-[11px] font-bold text-slate-600 mb-1">
                <span>Ricavi Commesse</span>
                <span className={whatIf.revenuePctDelta > 0 ? 'text-emerald-600' : whatIf.revenuePctDelta < 0 ? 'text-rose-600' : 'text-slate-500'}>
                  {whatIf.revenuePctDelta > 0 ? '+' : ''}{whatIf.revenuePctDelta}%
                </span>
              </div>
              <input
                type="range"
                min="-30"
                max="40"
                step="1"
                value={whatIf.revenuePctDelta}
                onChange={(e) => setWhatIf(prev => ({ ...prev, presetId: 'custom', revenuePctDelta: Number(e.target.value) }))}
                className="w-full accent-[#164e87]"
              />
              <div className="text-[10px] text-slate-400">a parità di costi diretti</div>
            </div>

            <div>
              <div className="flex justify-between text-[11px] font-bold text-slate-600 mb-1">
                <span>Costi Fissi &amp; Struttura</span>
                <span className={whatIf.fixedPctDelta < 0 ? 'text-emerald-600' : whatIf.fixedPctDelta > 0 ? 'text-rose-600' : 'text-slate-500'}>
                  {whatIf.fixedPctDelta > 0 ? '+' : ''}{whatIf.fixedPctDelta}%
                </span>
              </div>
              <input
                type="range"
                min="-30"
                max="30"
                step="1"
                value={whatIf.fixedPctDelta}
                onChange={(e) => setWhatIf(prev => ({ ...prev, presetId: 'custom', fixedPctDelta: Number(e.target.value) }))}
                className="w-full accent-indigo-600"
              />
              <div className="text-[10px] text-slate-400">Δ organico sim.: {whatIf.headcountDelta > 0 ? '+' : ''}{whatIf.headcountDelta} lav.</div>
            </div>

            <div>
              <div className="flex justify-between text-[11px] font-bold text-slate-600 mb-1">
                <span>Budget Marketing</span>
                <span className={whatIf.marketingPctDelta < 0 ? 'text-emerald-600' : whatIf.marketingPctDelta > 0 ? 'text-amber-600' : 'text-slate-500'}>
                  {whatIf.marketingPctDelta > 0 ? '+' : ''}{whatIf.marketingPctDelta}%
                </span>
              </div>
              <input
                type="range"
                min="-50"
                max="50"
                step="5"
                value={whatIf.marketingPctDelta}
                onChange={(e) => setWhatIf(prev => ({ ...prev, presetId: 'custom', marketingPctDelta: Number(e.target.value) }))}
                className="w-full accent-amber-500"
              />
              <div className="text-[10px] text-slate-400">non modifica i dati salvati</div>
            </div>
          </div>

          {analysis.companyEbitda < 0 && (
            <div className="flex items-center gap-2 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 font-semibold">
              <AlertTriangle className="w-4 h-4 flex-shrink-0" />
              <span>Attenzione: in questo scenario il M.O.L. Operativo non copre integralmente i Costi Generali (deficit di {formatEUR(Math.abs(analysis.companyEbitda))}/anno).</span>
            </div>
          )}
        </div>
      </div>

      {/* Grafici Recharts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-[#164e87]" />
              <h3 className="text-sm font-extrabold text-slate-900">
                Conto Economico Mensile Integrato ({selectedYear})
              </h3>
            </div>
            <span className="text-[11px] font-semibold text-slate-500">
              Modalità: {analysis.distributionMode === 'linear' ? 'Lineare (/12 mesi)' : 'Per Scadenza / Competenza'}
            </span>
          </div>
          <div className="h-[310px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={analysis.monthlySeries} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="shortName" tick={{ fontSize: 11, fill: '#475569' }} />
                <YAxis tickFormatter={formatCompactEUR} tick={{ fontSize: 11, fill: '#475569' }} width={58} />
                <Tooltip
                  formatter={(value, name) => [formatEUR(value), name]}
                  contentStyle={{ borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px' }}
                />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <ReferenceLine y={0} stroke="#64748b" strokeWidth={1} />
                <Bar dataKey="operationalMol" name="M.O.L. Operativo" fill="#10b981" radius={[4, 4, 0, 0]} />
                <Bar dataKey="totalOverheads" name="Costi Generali & Mkt" fill="#6366f1" radius={[4, 4, 0, 0]} />
                <Line
                  type="monotone"
                  dataKey="companyEbitda"
                  name="EBITDA Aziendale Netto"
                  stroke="#0b2440"
                  strokeWidth={2.5}
                  dot={{ r: 3.5, fill: '#0b2440' }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200 shadow-sm p-5 flex flex-col">
          <div className="flex items-center gap-2 mb-3">
            <PieIcon className="w-4 h-4 text-indigo-600" />
            <h3 className="text-sm font-extrabold text-slate-900">Ripartizione Macro-Categorie</h3>
          </div>
          <div className="h-[190px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={analysis.byMacroCategory}
                  dataKey="amount"
                  nameKey="label"
                  cx="50%"
                  cy="50%"
                  innerRadius={48}
                  outerRadius={78}
                  paddingAngle={2}
                >
                  {analysis.byMacroCategory.map((entry) => (
                    <Cell key={entry.id} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value) => formatEUR(value)}
                  contentStyle={{ borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px' }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 space-y-1.5 flex-1">
            {analysis.byMacroCategory.map((cat) => (
              <div key={cat.id} className="flex items-center justify-between text-[11px] gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: cat.color }} />
                  <span className="truncate text-slate-700 font-semibold">{cat.label}</span>
                </div>
                <div className="flex items-center gap-1.5 whitespace-nowrap">
                  <span className="font-bold text-slate-900">{formatCompactEUR(cat.amount)}</span>
                  <span className="text-slate-400">({cat.sharePercent.toFixed(1)}%)</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Barra Filtro Voci */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-1 max-w-md relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Cerca voce di costo o nota (es. ISO, affitto, adv...)"
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-800 focus:border-[#164e87] outline-none"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 focus:border-[#164e87] outline-none"
          >
            <option value="all">Tutte le macro-categorie</option>
            {OVERHEAD_MACRO_CATEGORIES.map((cat) => (
              <option key={cat.id} value={cat.id}>{cat.label}</option>
            ))}
          </select>
          <span className="text-xs text-slate-500 font-semibold px-2">
            {analysis.activeItemsCount} attive • {analysis.disabledItemsCount} disattivate
          </span>
        </div>
      </div>

      {/* Tabella A: Costi Fissi & Struttura */}
      {renderSectionTable(
        'fixed',
        fixedItems,
        analysis.fixedAnnual,
        'bg-indigo-100 text-indigo-700',
        Building2,
        'Costi Fissi & Struttura',
        'Sede, amministrazione, personale indiretto, consulenze, licenze e certificazioni'
      )}

      {/* Tabella B: Spese di Marketing */}
      {renderSectionTable(
        'marketing',
        marketingItems,
        analysis.marketingAnnual,
        'bg-amber-100 text-amber-700',
        Megaphone,
        'Spese di Marketing & Comunicazione',
        'Agenzia grafica, sito web, promozione, advertising, fiere e materiali'
      )}

      {/* Riepilogo Finale Consolidato */}
      <div className="bg-gradient-to-r from-[#0b2440] to-[#164e87] rounded-2xl p-5 text-white shadow-lg flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-wider text-cyan-200">
            Totale Generale Struttura &amp; Marketing ({selectedYear})
          </div>
          <div className="text-xs text-slate-200 mt-1">
            Costi Fissi <strong>{formatEUR(analysis.fixedAnnual)}</strong> + Marketing <strong>{formatEUR(analysis.marketingAnnual)}</strong>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-6">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-cyan-200 font-bold">Totale Annuo</div>
            <div className="text-2xl font-extrabold">{formatEUR(analysis.totalOverheadsAnnual)}</div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-cyan-200 font-bold">Media Mensile</div>
            <div className="text-2xl font-extrabold text-cyan-300">{formatEUR(analysis.totalOverheadsMonthlyAvg)}</div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-cyan-200 font-bold">EBITDA Netto</div>
            <div className={`text-2xl font-extrabold ${analysis.companyEbitda >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
              {formatEUR(analysis.companyEbitda)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default OverheadsPage;
