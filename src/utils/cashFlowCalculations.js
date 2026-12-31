// Motore di calcolo per Forecast, Budget e Cash Flow con Termini di Pagamento Reali (DSO & DPO)
// Progettato specificamente per le esigenze di FOUR Trasporti Ecologici
// Include regole di tesoreria reali:
// 1. Noleggi: Giorno 10 M1 (Anticipato), Giorno 30 M1 (Fine mese), Giorno 20 M2 (Mese succ.)
// 2. LNG: Fatturazione quindicinale a 30 gg (100% esce a M2: 50% al 15 M2, 50% al 30 M2)
// 3. Telepass: Fatturazione quindicinale a 15 gg (50% esce a fine M1, 50% al 15 M2)
// 4. Recupero Accise: credito d'imposta trimestrale (Q+1) in compensazione F24 (Maggio, Agosto, Novembre, Febbraio)
// 5. Vista Cash Flow Doppia: Mensile (12 Mesi) + Dettaglio Quindicinale (24 Periodi)
// 6. Indici di Bancabilità: DSCR (Debt Service Coverage Ratio) & Fido Castelletto Consigliato

export const MONTH_NAMES = [
  'Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno',
  'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'
];

export const MONTH_SHORT_NAMES = [
  'Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'
];

export const LEASE_PAYMENT_TIMINGS = {
  M1_D10: {
    id: 'M1_D10',
    name: 'Giorno 10 Mese 1 (Anticipato / Inizio Mese)',
    shortName: '10 M1 (Anticipato)',
    monthOffset: 0,
    quindicina: 1, // 1ª quindicina (1-15)
    day: 10,
    description: 'Addebito SDD il giorno 10 dello stesso mese di noleggio'
  },
  M1_D30: {
    id: 'M1_D30',
    name: 'Giorno 30 Mese 1 (Fine Mese)',
    shortName: '30 M1 (Fine Mese)',
    monthOffset: 0,
    quindicina: 2, // 2ª quindicina (16-31)
    day: 30,
    description: 'Addebito SDD il giorno 30 a fine mese del noleggio'
  },
  M2_D20: {
    id: 'M2_D20',
    name: 'Giorno 20 Mese 2 (Mese Successivo / +20 gg d.f.f.m.)',
    shortName: '20 M2 (Posticipato)',
    monthOffset: 1,
    quindicina: 2, // 2ª quindicina (16-31) del mese successivo
    day: 20,
    description: 'Addebito SDD il giorno 20 del mese successivo a quello di noleggio'
  }
};

/**
 * Normalizza il timing di pagamento noleggio per retro-compatibilità
 */
export const normalizeLeaseTiming = (projectOrVehicle) => {
  if (!projectOrVehicle) return 'M1_D10';
  if (projectOrVehicle.leasePaymentTiming && LEASE_PAYMENT_TIMINGS[projectOrVehicle.leasePaymentTiming]) {
    return projectOrVehicle.leasePaymentTiming;
  }
  const terms = Number(projectOrVehicle.leasePaymentTerms ?? projectOrVehicle.paymentTermsLease);
  if (terms === 0 || terms === 10) return 'M1_D10';
  if (terms === 60 || terms === 20) return 'M2_D20';
  return 'M1_D30'; // default 30 gg fine mese
};

/**
 * Normalizza il timing di pagamento del noleggio semirimorchio
 */
export const normalizeTrailerLeaseTiming = (project, trailer = null) => {
  if (project?.trailerLeasePaymentTiming && LEASE_PAYMENT_TIMINGS[project.trailerLeasePaymentTiming]) {
    return project.trailerLeasePaymentTiming;
  }
  if (trailer) {
    return normalizeLeaseTiming(trailer);
  }
  return normalizeLeaseTiming(project);
};

/**
 * Restituisce l'anno di avvio di una commessa dal campo `startDate`
 */
export const getProjectStartYear = (p) => {
  if (!p?.startDate) return 2026;
  const parsed = parseInt(String(p.startDate).split('-')[0], 10);
  return Number.isFinite(parsed) && parsed > 1900 ? parsed : 2026;
};

/**
 * Identifica univocamente se una commessa è congelata o rinviata (esclusa da stand-by e conteggi)
 */
export const isFrozenProject = (p) => {
  if (!p) return false;
  return p.contractStatus === 'frozen' || p.contractStatus === 'postponed' || Boolean(p.isFrozen);
};

/**
 * Identifica univocamente se una commessa è una trattativa / potenziale (What-If) o consolidata
 */
export const isPotentialProject = (p) => {
  if (!p) return false;
  if (isFrozenProject(p)) return false;
  if (p.contractStatus === 'potential') return true;
  if (p.contractStatus === 'active') return false;
  return Boolean(p.isPipelineFuture);
};

/**
 * Calcola se un progetto è attivo in un determinato mese dell'anno
 */
export const isProjectActiveInMonth = (project, monthIndex, targetYear = 2026, options = {}) => {
  if (!project?.startDate) return false;
  if (isFrozenProject(project)) return false;
  const parts = String(project.startDate).split('-');
  const startYear = parseInt(parts[0], 10) || 2026;
  const startMonth = (parseInt(parts[1], 10) || 1) - 1; // 0..11

  const currentMonthDate = new Date(targetYear, monthIndex, 1);
  const projectStartDate = new Date(startYear, startMonth, 1);

  const diffMonths = (currentMonthDate.getFullYear() - projectStartDate.getFullYear()) * 12 +
    (currentMonthDate.getMonth() - projectStartDate.getMonth());

  const opMonths = project.operatingMonths || 12;

  // 1. Periodo contrattuale naturale
  if (diffMonths >= 0 && diffMonths < opMonths) {
    return true;
  }

  // 2. Rollover automatico / Proiezione anno successivo dando per buoni i dati dell'anno precedente
  const isRolloverEnabled = options.rolloverPreviousYearBudget !== undefined
    ? options.rolloverPreviousYearBudget
    : targetYear > 2026;

  if (isRolloverEnabled && targetYear > startYear) {
    const prevYear = targetYear - 1;
    const endMonthIndex = startMonth + opMonths;
    const endYear = startYear + Math.floor((endMonthIndex - 1) / 12);
    // Se era attivo durante o fino alla fine dell'anno precedente, proietta la continuità a regime
    if (endYear >= prevYear) {
      return true;
    }
  }

  return false;
};

/**
 * Calcola validità, data di scadenza e stato contrattuale di un progetto
 */
export const getContractValidity = (project, referenceDate = new Date()) => {
  const startStr = project?.startDate || '2026-01-01';
  const months = Number(project?.operatingMonths) || 12;
  const parts = startStr.split('-');
  const startYear = parseInt(parts[0], 10) || 2026;
  const startMonth = (parseInt(parts[1], 10) || 1) - 1; // 0..11
  const startDay = parseInt(parts[2], 10) || 1;

  const startDate = new Date(startYear, startMonth, startDay);
  const endDate = new Date(startYear, startMonth + months, 0);

  const MONTH_SHORT = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];
  const formattedStart = `${startDate.getDate().toString().padStart(2, '0')} ${MONTH_SHORT[startDate.getMonth()]} ${startDate.getFullYear()}`;
  const formattedEnd = `${endDate.getDate().toString().padStart(2, '0')} ${MONTH_SHORT[endDate.getMonth()]} ${endDate.getFullYear()}`;
  const endStr = `${endDate.getFullYear()}-${String(endDate.getMonth() + 1).padStart(2, '0')}-${String(endDate.getDate()).padStart(2, '0')}`;

  const isExpired = endDate < referenceDate;
  const diffDays = Math.ceil((endDate - referenceDate) / (1000 * 60 * 60 * 24));
  const isExpiringSoon = !isExpired && diffDays <= 60;
  const isActive = !isExpired;

  return {
    startDate,
    endDate,
    startStr,
    endStr,
    formattedStart,
    formattedEnd,
    months,
    diffDays,
    isExpired,
    isExpiringSoon,
    isActive,
    endYear: endDate.getFullYear()
  };
};

/**
 * Motore Principale: Calcola Piano Economico (P&L), Cash Flow Mensile,
 * Cash Flow Quindicinale (24 periodi), Recupero Accise e Indici di Bancabilità (DSCR & Fido)
 */
export const calculateAnnualBudgetAndCashFlow = (projects, options = {}) => {
  const {
    year = 2026,
    initialCashBalance = 50000,
    stressTestClientDays = 0, // es. +30 giorni ritardo clienti
    factoringEnabled = false,
    factoringAdvanceRate = 80, // % anticipata
    factoringFeePercent = 1.5,
    acciseRecoveryEnabled = true, // Toggle Recupero Accise Carburante
    acciseRatePerLiter = 0.21418, // Rimborso accise gasolio commerciale art. 24-ter TUA (€/L)
    taxRatePercent = 25, // Stima IRES/IRAP per calcolo DSCR
    fleet = [],
    trailers = [],
    rolloverPreviousYearBudget = options.rolloverPreviousYearBudget !== undefined ? options.rolloverPreviousYearBudget : (year > 2026)
  } = options;

  // 1. Matrice P&L Competenza (12 Mesi)
  const monthlyPnl = Array(12).fill(0).map(() => ({
    revenue: 0,
    cost: 0,
    mol: 0,
    acciseCredit: 0,
    molNetOfAccise: 0,
    costBreakdown: {
      driver: 0,
      fuel: 0,
      fuelGross: 0,
      fuelNet: 0,
      acciseCredit: 0,
      tolls: 0,
      tires: 0,
      vehicleLease: 0,
      trailerLease: 0,
      refrigeration: 0,
      telematics: 0,
      washing: 0,
      extraCosts: 0,
      partnerMargin: 0,
      porterage: 0,
      otherCosts: 0
    },
    activeProjectsCount: 0
  }));

  // Orizzonte cassa: 12 mesi correnti + 6 mesi di coda per tracciare code DSO (totale 18 mesi)
  const totalMonthsHorizon = 18;
  const cashInflows = Array(totalMonthsHorizon).fill(0);
  const cashOutflows = Array(totalMonthsHorizon).fill(0);
  const cashOutflowBreakdown = Array(totalMonthsHorizon).fill(0).map(() => ({
    drivers: 0,
    lngFuel: 0,
    tollsTelepass: 0,
    leasesM1D10: 0,
    leasesM1D30: 0,
    leasesM2D20: 0,
    leasesTotal: 0,
    suppliersOther: 0,
    deposits: 0
  }));
  const cashInflowBreakdown = Array(totalMonthsHorizon).fill(0).map(() => ({
    clientsRegular: 0,
    factoringAdvance: 0,
    acciseRefunds: 0
  }));

  // 2. Matrice Quindicinale (24 periodi nell'anno corrente + 12 periodi di coda = 36 quindicine)
  // Indice periodo: p = m * 2 + q (q = 0: 1ª quindicina 1-15; q = 1: 2ª quindicina 16-31)
  const totalBiweeklyHorizon = totalMonthsHorizon * 2;
  const biweeklyCashInflows = Array(totalBiweeklyHorizon).fill(0);
  const biweeklyCashOutflows = Array(totalBiweeklyHorizon).fill(0);
  const biweeklyOutflowBreakdown = Array(totalBiweeklyHorizon).fill(0).map(() => ({
    driversNet: 0, // Giorno 10 (1ª quindicina)
    driversInpsF24: 0, // Giorno 16 (2ª quindicina)
    lngFuel: 0,
    tollsTelepass: 0,
    leases: 0,
    otherSuppliers: 0,
    deposits: 0
  }));
  const biweeklyInflowBreakdown = Array(totalBiweeklyHorizon).fill(0).map(() => ({
    clients: 0,
    factoring: 0,
    accise: 0
  }));

  // Calcolo trimestrale accumulo credito accise (Q1: m 0..2, Q2: m 3..5, Q3: m 6..8, Q4: m 9..11)
  const quarterlyAcciseAccrued = [0, 0, 0, 0];
  let activeKmInYear = 0;
  let co2SavedKg = 0;

  // Elaborazione progetti
  projects.forEach(project => {
    const assignedVeh = Array.isArray(fleet) ? fleet.find(v => v.id === project.vehicleId) : null;
    const assignedTrailer = Array.isArray(trailers) ? trailers.find(t => t.id === project.trailerId) : null;
    let co2FactorPerKm = 0;
    if (!(project.managementType === 'T' && !assignedVeh)) {
      const fuelId = assignedVeh?.fuelTypeId || project.fuelTypeId || '';
      if (fuelId === 'elettrico') {
        const plt = Number(assignedVeh?.capacityPlt) || 33;
        if (plt <= 10) co2FactorPerKm = 0.38;
        else if (assignedVeh?.category === 'motrice') co2FactorPerKm = 0.62;
        else co2FactorPerKm = 0.85;
      } else if (fuelId === 'biolng') {
        co2FactorPerKm = 0.72;
      } else if (fuelId === 'hvo') {
        co2FactorPerKm = 0.76;
      }
    }
    const pTermsClient = (project.paymentTermsClient !== undefined ? Number(project.paymentTermsClient) : 60) + stressTestClientDays;
    const pTermsSuppliers = project.paymentTermsSuppliers !== undefined ? Number(project.paymentTermsSuppliers) : 30;
    const pTermsDriver = project.paymentTermsDriver !== undefined ? Number(project.paymentTermsDriver) : 16;
    const pTermsFuel = project.paymentTermsFuel !== undefined ? Number(project.paymentTermsFuel) : 30;
    const pTermsTolls = project.paymentTermsTolls !== undefined ? Number(project.paymentTermsTolls) : 15;
    const pTermsTires = project.paymentTermsTires !== undefined ? Number(project.paymentTermsTires) : 30;
    const pTermsFridge = project.paymentTermsRefrigeration !== undefined ? Number(project.paymentTermsRefrigeration) : 30;
    const pTermsTelematics = project.paymentTermsTelematics !== undefined ? Number(project.paymentTermsTelematics) : 30;
    const pTermsWashing = project.paymentTermsWashing !== undefined ? Number(project.paymentTermsWashing) : 30;
    const pTermsExtra = project.paymentTermsExtra !== undefined ? Number(project.paymentTermsExtra) : 30;

    const leaseTimingKey = normalizeLeaseTiming(project);
    const leaseTiming = LEASE_PAYMENT_TIMINGS[leaseTimingKey];
    const trailerLeaseTimingKey = normalizeTrailerLeaseTiming(project, assignedTrailer);
    const trailerLeaseTiming = LEASE_PAYMENT_TIMINGS[trailerLeaseTimingKey];

    // DSO mesi clienti (es. 0 gg -> 0, 60 gg -> m + 2)
    const clientDelayMonths = pTermsClient <= 0 ? 0 : Math.max(1, Math.round(pTermsClient / 30));
    // DPO ritardi in mesi per singola componente
    const driverDelayMonths = pTermsDriver <= 0 ? 0 : Math.max(1, Math.round(pTermsDriver / 30));
    const fuelDelayMonths = Math.max(0, Math.round(pTermsFuel / 30));
    const supplierDelayMonths = Math.max(0, Math.round(pTermsSuppliers / 30));
    const tiresDelayMonths = Math.max(0, Math.round(pTermsTires / 30));
    const fridgeDelayMonths = Math.max(0, Math.round(pTermsFridge / 30));
    const telematicsDelayMonths = Math.max(0, Math.round(pTermsTelematics / 30));
    const washingDelayMonths = Math.max(0, Math.round(pTermsWashing / 30));
    const extraDelayMonths = Math.max(0, Math.round(pTermsExtra / 30));

    const startParts = project.startDate ? String(project.startDate).split('-') : [];
    const projStartYear = startParts.length >= 2 ? (parseInt(startParts[0], 10) || 2026) : null;
    const projStartMonth = startParts.length >= 2 ? ((parseInt(startParts[1], 10) || 1) - 1) : null;

    // Caparra iniziale start-up
    if (project.depositAmount && project.depositAmount > 0 && projStartYear === year) {
      const startM = projStartMonth;
      if (startM >= 0 && startM < 12) {
        cashOutflows[startM] += project.depositAmount;
        cashOutflowBreakdown[startM].deposits += project.depositAmount;

        const startBiweekly = startM * 2; // 1ª quindicina
        biweeklyCashOutflows[startBiweekly] += project.depositAmount;
        biweeklyOutflowBreakdown[startBiweekly].deposits += project.depositAmount;
      }
    }

    // Eventuale costo extra Una Tantum in uscita nell'anno di avvio
    const extraOneTimeAmount = (project.extraCostFrequency === 'one_time' && Number(project.extraCostAmount) > 0)
      ? Number(project.extraCostAmount)
      : 0;
    if (extraOneTimeAmount > 0 && projStartYear === year) {
      const payM = projStartMonth + extraDelayMonths;
      if (payM >= 0 && payM < totalMonthsHorizon) {
        cashOutflows[payM] += extraOneTimeAmount;
        cashOutflowBreakdown[payM].suppliersOther += extraOneTimeAmount;
        const bw = payM * 2 + 1;
        if (bw < totalBiweeklyHorizon) {
          biweeklyCashOutflows[bw] += extraOneTimeAmount;
          biweeklyOutflowBreakdown[bw].otherSuppliers += extraOneTimeAmount;
        }
      }
    }

    // Helper locale per imputare un'uscita con proprio ritardo
    const pushSupplierOutflow = (monthIdx, delayM, amount) => {
      if (!amount || amount <= 0) return;
      const targetM = monthIdx + delayM;
      if (targetM < totalMonthsHorizon) {
        cashOutflows[targetM] += amount;
        cashOutflowBreakdown[targetM].suppliersOther += amount;
      }
      const targetBw = targetM * 2 + 1;
      if (targetBw < totalBiweeklyHorizon) {
        biweeklyCashOutflows[targetBw] += amount;
        biweeklyOutflowBreakdown[targetBw].otherSuppliers += amount;
      }
    };

    // Itera sui 12 mesi dell'anno corrente (risolvendo eventuali variazioni prezzi/noli a partire da una data di decorrenza)
    for (let m = 0; m < 12; m++) {
      if (isProjectActiveInMonth(project, m, year, { rolloverPreviousYearBudget })) {
        const workingDays = project.workingDaysMonth || 22;
        const monthKm = (Number(project.kmDaily) || 0) * workingDays;
        if (co2FactorPerKm > 0 && monthKm > 0) {
          activeKmInYear += monthKm;
          co2SavedKg += monthKm * co2FactorPerKm;
        }
        const mRates = getProjectEffectiveRatesForMonth(project, year, m);
        const rev = mRates.monthlyRevenue;

        const driverC = mRates.driverCostDaily * workingDays;
        const fuelGrossC = project.energyPayer === 'client' ? 0 : mRates.fuelCostDaily * workingDays;
        const tollsC = mRates.tollsDaily * workingDays;
        const tiresC = mRates.tiresDaily * workingDays;
        const vLeaseC = mRates.vehicleLeaseDaily * workingDays;
        const tLeaseC = mRates.trailerLeaseDaily * workingDays;
        const totalLeaseC = vLeaseC + tLeaseC;
        const fridgeC = (Number(project.refrigerationCostDaily) || 0) * workingDays;
        const telematicsC = (Number(project.telematicsCostDaily) || 0) * workingDays;
        const washingC = (Number(project.washingCostDaily) || 0) * workingDays;
        const extraC = (Number(project.extraCostDaily) || 0) * workingDays;
        const partC = mRates.partnerMarginDaily * workingDays;
        const porterageC = (Number(project.porterageDaily) || 0) * workingDays;
        const otherC = mRates.otherCostsDaily * workingDays;

        // Calcolo carburante sempre ALLA POMPA (senza recupero accise)
        const acciseCreditMonthly = 0;
        const fuelNetC = fuelGrossC;
        const costPnl = driverC + fuelGrossC + tollsC + tiresC +
          totalLeaseC + fridgeC + telematicsC + washingC + extraC + partC + porterageC + otherC;
        const molPnl = rev - costPnl;

        // 1. P&L Competenza Mensile
        monthlyPnl[m].revenue += rev;
        monthlyPnl[m].cost += costPnl;
        monthlyPnl[m].mol += molPnl;
        monthlyPnl[m].acciseCredit += 0;
        monthlyPnl[m].molNetOfAccise += molPnl;
        monthlyPnl[m].activeProjectsCount += 1;

        monthlyPnl[m].costBreakdown.driver += driverC;
        monthlyPnl[m].costBreakdown.fuelGross += fuelGrossC;
        monthlyPnl[m].costBreakdown.fuelNet += fuelNetC;
        monthlyPnl[m].costBreakdown.fuel += fuelNetC;
        monthlyPnl[m].costBreakdown.acciseCredit += acciseCreditMonthly;
        monthlyPnl[m].costBreakdown.tolls += tollsC;
        monthlyPnl[m].costBreakdown.tires += tiresC;
        monthlyPnl[m].costBreakdown.vehicleLease += vLeaseC;
        monthlyPnl[m].costBreakdown.trailerLease += tLeaseC;
        monthlyPnl[m].costBreakdown.refrigeration += fridgeC;
        monthlyPnl[m].costBreakdown.telematics += telematicsC;
        monthlyPnl[m].costBreakdown.washing += washingC;
        monthlyPnl[m].costBreakdown.extraCosts += extraC;
        monthlyPnl[m].costBreakdown.partnerMargin += partC;
        monthlyPnl[m].costBreakdown.porterage += porterageC;
        monthlyPnl[m].costBreakdown.otherCosts += otherC;

        // Accumulo per trimestre per recupero accise F24 (Q1=m0..2, Q2=m3..5, Q3=m6..8, Q4=m9..11)
        const qIndex = Math.floor(m / 3);
        quarterlyAcciseAccrued[qIndex] += acciseCreditMonthly;

        // 2. CASH FLOW ENTRATE (Incassi Clienti - supporta Multi-Commessa con scadenze DSO per singola entità di fatturazione)
        const billingSlices = (project.isMultiClient && mRates.multiAllocation?.entities?.length > 1)
          ? mRates.multiAllocation.entities.map((ent, idx) => {
              const origBe = project.billingEntities?.[idx];
              const beTermsRaw = origBe?.paymentTermsClient !== undefined
                ? Number(origBe.paymentTermsClient)
                : (ent.paymentTermsClient !== undefined ? Number(ent.paymentTermsClient) : (project.paymentTermsClient ?? 60));
              const totalDaysTerms = beTermsRaw + stressTestClientDays;
              return {
                revMonth: (Number(ent.revenueDaily) || 0) * workingDays,
                delayMonths: totalDaysTerms <= 0 ? 0 : Math.max(1, Math.round(totalDaysTerms / 30))
              };
            })
          : [{ revMonth: rev, delayMonths: clientDelayMonths }];

        billingSlices.forEach(({ revMonth, delayMonths }) => {
          if (revMonth <= 0) return;
          if (factoringEnabled) {
            const advanceAmount = revMonth * (factoringAdvanceRate / 100);
            const fee = revMonth * (factoringFeePercent / 100);
            const netAdvance = Math.max(0, advanceAmount - fee);
            const remainingAmount = Math.max(0, revMonth - advanceAmount);

            // Mensile
            cashInflows[m] += netAdvance;
            cashInflowBreakdown[m].factoringAdvance += netAdvance;
            const collMonth = m + delayMonths;
            if (collMonth < totalMonthsHorizon) {
              cashInflows[collMonth] += remainingAmount;
              cashInflowBreakdown[collMonth].clientsRegular += remainingAmount;
            }

            // Quindicinale
            const biweeklyCurrent = m * 2 + 1; // Fine mese m
            biweeklyCashInflows[biweeklyCurrent] += netAdvance;
            biweeklyInflowBreakdown[biweeklyCurrent].factoring += netAdvance;
            const biweeklyColl = (m + delayMonths) * 2 + 1; // Fine mese di saldo
            if (biweeklyColl < totalBiweeklyHorizon) {
              biweeklyCashInflows[biweeklyColl] += remainingAmount;
              biweeklyInflowBreakdown[biweeklyColl].clients += remainingAmount;
            }
          } else {
            // Senza factoring: incasso a scadenza naturale della singola entità di fatturazione
            const collMonth = m + delayMonths;
            if (collMonth < totalMonthsHorizon) {
              cashInflows[collMonth] += revMonth;
              cashInflowBreakdown[collMonth].clientsRegular += revMonth;
            }
            const biweeklyColl = (m + delayMonths) * 2 + 1;
            if (biweeklyColl < totalBiweeklyHorizon) {
              biweeklyCashInflows[biweeklyColl] += revMonth;
              biweeklyInflowBreakdown[biweeklyColl].clients += revMonth;
            }
          }
        });

        // 3. CASH FLOW USCITE - REGOLE DI TESORERIA REALI FOUR

        // A. PERSONALE (Autisti + Facchinaggio): Pagato il giorno 16 del Mese Successivo (T1)
        const personnelCashC = driverC + porterageC;
        const driverMonth = m + driverDelayMonths;
        if (driverMonth < totalMonthsHorizon) {
          cashOutflows[driverMonth] += driverC;
          cashOutflowBreakdown[driverMonth].drivers += driverC;
          if (porterageC > 0) {
            cashOutflows[driverMonth] += porterageC;
            cashOutflowBreakdown[driverMonth].suppliersOther += porterageC;
          }
        }
        // Quindicinale:
        // - Stipendio Netto (~65%) pagato il 10 del mese (1ª Quindicina 1-15)
        // - Contributi INPS / F24 (~35%) pagati il 16 del mese (2ª Quindicina 16-31)
        const driverNetSalary = driverC * 0.65;
        const driverInpsF24 = driverC * 0.35;
        const biweeklyDriverNet = driverMonth * 2 + 0;
        const biweeklyDriverF24 = driverMonth * 2 + 1;
        if (biweeklyDriverNet < totalBiweeklyHorizon) {
          biweeklyCashOutflows[biweeklyDriverNet] += driverNetSalary;
          biweeklyOutflowBreakdown[biweeklyDriverNet].driversNet += driverNetSalary;
        }
        if (biweeklyDriverF24 < totalBiweeklyHorizon) {
          biweeklyCashOutflows[biweeklyDriverF24] += driverInpsF24;
          biweeklyOutflowBreakdown[biweeklyDriverF24].driversInpsF24 += driverInpsF24;
          if (porterageC > 0) {
            biweeklyCashOutflows[biweeklyDriverF24] += porterageC;
            biweeklyOutflowBreakdown[biweeklyDriverF24].otherSuppliers += porterageC;
          }
        }

        // B. CARBURANTE / ENERGIA / LNG: Pagamento secondo termine energia (default 30 gg, quindicinale M+1)
        const fuelPayMonth = m + fuelDelayMonths;
        if (fuelPayMonth < totalMonthsHorizon) {
          cashOutflows[fuelPayMonth] += fuelGrossC;
          cashOutflowBreakdown[fuelPayMonth].lngFuel += fuelGrossC;
        }
        const halfFuel = fuelGrossC / 2;
        const biweeklyFuelQ1 = fuelPayMonth * 2 + 0;
        const biweeklyFuelQ2 = fuelPayMonth * 2 + 1;
        if (biweeklyFuelQ1 < totalBiweeklyHorizon) {
          biweeklyCashOutflows[biweeklyFuelQ1] += halfFuel;
          biweeklyOutflowBreakdown[biweeklyFuelQ1].lngFuel += halfFuel;
        }
        if (biweeklyFuelQ2 < totalBiweeklyHorizon) {
          biweeklyCashOutflows[biweeklyFuelQ2] += halfFuel;
          biweeklyOutflowBreakdown[biweeklyFuelQ2].lngFuel += halfFuel;
        }

        // C. TELEPASS / PEDAGGI: Se <= 15 gg fatturazione quindicinale a 15 gg (50% M1, 50% M2); altrimenti a termine personalizzato
        if (pTermsTolls <= 15) {
          const halfTolls = tollsC / 2;
          if (m < totalMonthsHorizon) {
            cashOutflows[m] += halfTolls;
            cashOutflowBreakdown[m].tollsTelepass += halfTolls;
          }
          if (m + 1 < totalMonthsHorizon) {
            cashOutflows[m + 1] += halfTolls;
            cashOutflowBreakdown[m + 1].tollsTelepass += halfTolls;
          }
          const biweeklyTollsM1Q2 = m * 2 + 1;
          const biweeklyTollsM2Q1 = (m + 1) * 2 + 0;
          if (biweeklyTollsM1Q2 < totalBiweeklyHorizon) {
            biweeklyCashOutflows[biweeklyTollsM1Q2] += halfTolls;
            biweeklyOutflowBreakdown[biweeklyTollsM1Q2].tollsTelepass += halfTolls;
          }
          if (biweeklyTollsM2Q1 < totalBiweeklyHorizon) {
            biweeklyCashOutflows[biweeklyTollsM2Q1] += halfTolls;
            biweeklyOutflowBreakdown[biweeklyTollsM2Q1].tollsTelepass += halfTolls;
          }
        } else {
          const tollsPayM = m + Math.max(0, Math.round(pTermsTolls / 30));
          if (tollsPayM < totalMonthsHorizon) {
            cashOutflows[tollsPayM] += tollsC;
            cashOutflowBreakdown[tollsPayM].tollsTelepass += tollsC;
          }
          const biweeklyTollsP = tollsPayM * 2 + 1;
          if (biweeklyTollsP < totalBiweeklyHorizon) {
            biweeklyCashOutflows[biweeklyTollsP] += tollsC;
            biweeklyOutflowBreakdown[biweeklyTollsP].tollsTelepass += tollsC;
          }
        }

        // D. NOLEGGI MEZZI & RIMORCHI: 3 Opzioni contrattuali differenziate (Mezzo Motore vs Semirimorchio)
        const pushLeaseOutflow = (amount, timingObj, timingId) => {
          if (!amount || amount <= 0) return;
          const targetMonth = m + timingObj.monthOffset;
          if (targetMonth < totalMonthsHorizon) {
            cashOutflows[targetMonth] += amount;
            cashOutflowBreakdown[targetMonth].leasesTotal += amount;
            if (timingId === 'M1_D10') cashOutflowBreakdown[targetMonth].leasesM1D10 += amount;
            else if (timingId === 'M1_D30') cashOutflowBreakdown[targetMonth].leasesM1D30 += amount;
            else cashOutflowBreakdown[targetMonth].leasesM2D20 += amount;
          }
          const targetBiweekly = targetMonth * 2 + (timingObj.quindicina - 1);
          if (targetBiweekly < totalBiweeklyHorizon) {
            biweeklyCashOutflows[targetBiweekly] += amount;
            biweeklyOutflowBreakdown[targetBiweekly].leases += amount;
          }
        };
        pushLeaseOutflow(vLeaseC, leaseTiming, leaseTimingKey);
        pushLeaseOutflow(tLeaseC, trailerLeaseTiming, trailerLeaseTimingKey);
        void totalLeaseC;

        // E. VOCI SPECIFICHE CON SCADENZA PROPRIA (default 30 gg, modificabile per voce)
        pushSupplierOutflow(m, tiresDelayMonths, tiresC);
        pushSupplierOutflow(m, fridgeDelayMonths, fridgeC);
        pushSupplierOutflow(m, telematicsDelayMonths, telematicsC);
        pushSupplierOutflow(m, washingDelayMonths, washingC);
        if (project.extraCostFrequency !== 'one_time') {
          pushSupplierOutflow(m, extraDelayMonths, extraC);
        }
        pushSupplierOutflow(m, supplierDelayMonths, partC + otherC);
        void personnelCashC;
      }
    }

    // 3B. CODE DI CASSA DA ANNO PRECEDENTE (solo per commesse effettivamente attive in Ott-Dic dell'anno year - 1)
    if (rolloverPreviousYearBudget && year > 2026) {
      const prevYear = year - 1;
      for (let prevM = 9; prevM <= 11; prevM++) {
        if (!isProjectActiveInMonth(project, prevM, prevYear, { rolloverPreviousYearBudget: false })) {
          continue;
        }
        const workingDays = project.workingDaysMonth || 22;
        const prevRates = getProjectEffectiveRatesForMonth(project, prevYear, prevM);
        const prevRev = prevRates.monthlyRevenue;

        const prevBillingSlices = (project.isMultiClient && prevRates.multiAllocation?.entities?.length > 1)
          ? prevRates.multiAllocation.entities.map((ent, idx) => {
              const origBe = project.billingEntities?.[idx];
              const beTermsRaw = origBe?.paymentTermsClient !== undefined
                ? Number(origBe.paymentTermsClient)
                : (ent.paymentTermsClient !== undefined ? Number(ent.paymentTermsClient) : (project.paymentTermsClient ?? 60));
              const totalDaysTerms = beTermsRaw + stressTestClientDays;
              return {
                revMonth: (Number(ent.revenueDaily) || 0) * workingDays,
                delayMonths: totalDaysTerms <= 0 ? 0 : Math.max(1, Math.round(totalDaysTerms / 30))
              };
            })
          : [{ revMonth: prevRev, delayMonths: clientDelayMonths }];

        prevBillingSlices.forEach(({ revMonth, delayMonths }) => {
          if (revMonth <= 0) return;
          const targetM = prevM + delayMonths - 12;
          if (targetM >= 0 && targetM < 12) {
            const tailInflow = factoringEnabled
              ? Math.max(0, revMonth - revMonth * (factoringAdvanceRate / 100))
              : revMonth;
            if (tailInflow > 0) {
              cashInflows[targetM] += tailInflow;
              cashInflowBreakdown[targetM].clientsRegular += tailInflow;
              const bw = targetM * 2 + 1;
              biweeklyCashInflows[bw] += tailInflow;
              biweeklyInflowBreakdown[bw].clients += tailInflow;
            }
          }
        });

        // Uscite differite generate in Ott-Dic prevYear che scadono nell'anno corrente
        const pDriverC = prevRates.driverCostDaily * workingDays;
        const pFuelGrossC = project.energyPayer === 'client' ? 0 : prevRates.fuelCostDaily * workingDays;
        const pTollsC = prevRates.tollsDaily * workingDays;
        const pTiresC = prevRates.tiresDaily * workingDays;
        const pVLeaseC = prevRates.vehicleLeaseDaily * workingDays;
        const pTLeaseC = prevRates.trailerLeaseDaily * workingDays;
        const pFridgeC = (Number(project.refrigerationCostDaily) || 0) * workingDays;
        const pTelematicsC = (Number(project.telematicsCostDaily) || 0) * workingDays;
        const pWashingC = (Number(project.washingCostDaily) || 0) * workingDays;
        const pExtraC = (Number(project.extraCostDaily) || 0) * workingDays;
        const pPartC = prevRates.partnerMarginDaily * workingDays;
        const pPorterageC = (Number(project.porterageDaily) || 0) * workingDays;
        const pOtherC = prevRates.otherCostsDaily * workingDays;

        const targetDrvM = prevM + driverDelayMonths - 12;
        if (targetDrvM >= 0 && targetDrvM < 12) {
          cashOutflows[targetDrvM] += pDriverC;
          cashOutflowBreakdown[targetDrvM].drivers += pDriverC;
          const netSal = pDriverC * 0.65;
          const inpsF24 = pDriverC * 0.35;
          biweeklyCashOutflows[targetDrvM * 2] += netSal;
          biweeklyOutflowBreakdown[targetDrvM * 2].driversNet += netSal;
          biweeklyCashOutflows[targetDrvM * 2 + 1] += inpsF24;
          biweeklyOutflowBreakdown[targetDrvM * 2 + 1].driversInpsF24 += inpsF24;
          if (pPorterageC > 0) {
            cashOutflows[targetDrvM] += pPorterageC;
            cashOutflowBreakdown[targetDrvM].suppliersOther += pPorterageC;
            biweeklyCashOutflows[targetDrvM * 2 + 1] += pPorterageC;
            biweeklyOutflowBreakdown[targetDrvM * 2 + 1].otherSuppliers += pPorterageC;
          }
        }

        const targetFuelM = prevM + fuelDelayMonths - 12;
        if (targetFuelM >= 0 && targetFuelM < 12 && pFuelGrossC > 0) {
          cashOutflows[targetFuelM] += pFuelGrossC;
          cashOutflowBreakdown[targetFuelM].lngFuel += pFuelGrossC;
          const halfF = pFuelGrossC / 2;
          biweeklyCashOutflows[targetFuelM * 2] += halfF;
          biweeklyOutflowBreakdown[targetFuelM * 2].lngFuel += halfF;
          biweeklyCashOutflows[targetFuelM * 2 + 1] += halfF;
          biweeklyOutflowBreakdown[targetFuelM * 2 + 1].lngFuel += halfF;
        }

        if (pTollsC > 0) {
          if (pTermsTolls <= 15) {
            const targetTollsM = prevM + 1 - 12;
            if (targetTollsM >= 0 && targetTollsM < 12) {
              const halfT = pTollsC / 2;
              cashOutflows[targetTollsM] += halfT;
              cashOutflowBreakdown[targetTollsM].tollsTelepass += halfT;
              biweeklyCashOutflows[targetTollsM * 2] += halfT;
              biweeklyOutflowBreakdown[targetTollsM * 2].tollsTelepass += halfT;
            }
          } else {
            const targetTollsM = prevM + Math.max(0, Math.round(pTermsTolls / 30)) - 12;
            if (targetTollsM >= 0 && targetTollsM < 12) {
              cashOutflows[targetTollsM] += pTollsC;
              cashOutflowBreakdown[targetTollsM].tollsTelepass += pTollsC;
              biweeklyCashOutflows[targetTollsM * 2 + 1] += pTollsC;
              biweeklyOutflowBreakdown[targetTollsM * 2 + 1].tollsTelepass += pTollsC;
            }
          }
        }

        const pushLeaseTail = (amount, timingObj, timingId) => {
          if (!amount || amount <= 0) return;
          const tM = prevM + timingObj.monthOffset - 12;
          if (tM >= 0 && tM < 12) {
            cashOutflows[tM] += amount;
            cashOutflowBreakdown[tM].leasesTotal += amount;
            if (timingId === 'M1_D10') cashOutflowBreakdown[tM].leasesM1D10 += amount;
            else if (timingId === 'M1_D30') cashOutflowBreakdown[tM].leasesM1D30 += amount;
            else cashOutflowBreakdown[tM].leasesM2D20 += amount;
            const tBw = tM * 2 + (timingObj.quindicina - 1);
            biweeklyCashOutflows[tBw] += amount;
            biweeklyOutflowBreakdown[tBw].leases += amount;
          }
        };
        pushLeaseTail(pVLeaseC, leaseTiming, leaseTimingKey);
        pushLeaseTail(pTLeaseC, trailerLeaseTiming, trailerLeaseTimingKey);

        const pushSupplierTail = (delayM, amount) => {
          if (!amount || amount <= 0) return;
          const tM = prevM + delayM - 12;
          if (tM >= 0 && tM < 12) {
            cashOutflows[tM] += amount;
            cashOutflowBreakdown[tM].suppliersOther += amount;
            biweeklyCashOutflows[tM * 2 + 1] += amount;
            biweeklyOutflowBreakdown[tM * 2 + 1].otherSuppliers += amount;
          }
        };
        pushSupplierTail(tiresDelayMonths, pTiresC);
        pushSupplierTail(fridgeDelayMonths, pFridgeC);
        pushSupplierTail(telematicsDelayMonths, pTelematicsC);
        pushSupplierTail(washingDelayMonths, pWashingC);
        if (project.extraCostFrequency !== 'one_time') {
          pushSupplierTail(extraDelayMonths, pExtraC);
        }
        pushSupplierTail(supplierDelayMonths, pPartC + pOtherC);
      }
    }
  });

  // 4. ACCREDITO RECUPERO ACCISE TRIMESTRALE (Q+1 in compensazione F24)
  // Q1 (Gen-Feb-Mar) -> Maggio (Mese index 4 / periodo quindicinale 8)
  // Q2 (Apr-Mag-Giu) -> Agosto (Mese index 7 / periodo quindicinale 14)
  // Q3 (Lug-Ago-Set) -> Novembre (Mese index 10 / periodo quindicinale 20)
  // Q4 (Ott-Nov-Dic) -> Febbraio anno succ. (Mese index 13 / periodo quindicinale 26)
  if (acciseRecoveryEnabled) {
    const acciseQuarterMonths = [4, 7, 10, 13];
    quarterlyAcciseAccrued.forEach((acciseCredit, qIdx) => {
      if (acciseCredit > 0) {
        const creditMonth = acciseQuarterMonths[qIdx];
        if (creditMonth < totalMonthsHorizon) {
          cashInflows[creditMonth] += acciseCredit;
          cashInflowBreakdown[creditMonth].acciseRefunds += acciseCredit;
        }
        // In quindicinale entra al giorno 16 (in compensazione F24 con contributi autisti!)
        const biweeklyPeriod = creditMonth * 2 + 1; // 2ª quindicina
        if (biweeklyPeriod < totalBiweeklyHorizon) {
          biweeklyCashInflows[biweeklyPeriod] += acciseCredit;
          biweeklyInflowBreakdown[biweeklyPeriod].accise += acciseCredit;
        }
      }
    });
  }

  // 5. CALCOLO SALDI DI CASSA MENSILI (12 Mesi)
  let runningCash = initialCashBalance;
  let minCashBalance = initialCashBalance;
  let peakDeficitMonthIndex = 0;
  const monthlyCashFlow = [];

  for (let m = 0; m < 12; m++) {
    const pnl = monthlyPnl[m];
    const inFlow = cashInflows[m];
    const outFlow = cashOutflows[m];
    const netCash = inFlow - outFlow;

    const openingCash = runningCash;
    runningCash += netCash;

    if (runningCash < minCashBalance) {
      minCashBalance = runningCash;
      peakDeficitMonthIndex = m;
    }

    monthlyCashFlow.push({
      monthIndex: m,
      monthName: MONTH_NAMES[m],
      shortName: MONTH_SHORT_NAMES[m],
      // P&L
      revenue: pnl.revenue,
      cost: pnl.cost,
      mol: pnl.mol,
      molPercent: pnl.revenue > 0 ? (pnl.mol / pnl.revenue) * 100 : 0,
      acciseCredit: pnl.acciseCredit,
      activeProjectsCount: pnl.activeProjectsCount,
      costBreakdown: pnl.costBreakdown,
      // Cassa
      openingCash,
      cashIn: inFlow,
      cashOut: outFlow,
      netCashFlow: netCash,
      closingCash: runningCash,
      workingCapitalGap: runningCash < 0 ? Math.abs(runningCash) : 0,
      outflowBreakdown: cashOutflowBreakdown[m],
      inflowBreakdown: cashInflowBreakdown[m]
    });
  }

  // 6. CALCOLO SALDI DI CASSA QUINDICINALI (24 Periodi)
  let biweeklyRunningCash = initialCashBalance;
  let biweeklyMinCashBalance = initialCashBalance;
  let peakDeficitBiweeklyIndex = 0;
  const biweeklyCashFlow = [];

  for (let p = 0; p < 24; p++) {
    const monthIdx = Math.floor(p / 2);
    const quindicinaNum = (p % 2) + 1;
    const label = `${MONTH_SHORT_NAMES[monthIdx]} Q${quindicinaNum} (${quindicinaNum === 1 ? '1-15' : '16-31'})`;
    const shortLabel = `${MONTH_SHORT_NAMES[monthIdx]}-${quindicinaNum}`;

    const inFlow = biweeklyCashInflows[p];
    const outFlow = biweeklyCashOutflows[p];
    const netCash = inFlow - outFlow;

    const openingCash = biweeklyRunningCash;
    biweeklyRunningCash += netCash;

    if (biweeklyRunningCash < biweeklyMinCashBalance) {
      biweeklyMinCashBalance = biweeklyRunningCash;
      peakDeficitBiweeklyIndex = p;
    }

    biweeklyCashFlow.push({
      periodIndex: p,
      monthIndex: monthIdx,
      quindicina: quindicinaNum,
      label,
      shortLabel,
      openingCash,
      cashIn: inFlow,
      cashOut: outFlow,
      netCashFlow: netCash,
      closingCash: biweeklyRunningCash,
      workingCapitalGap: biweeklyRunningCash < 0 ? Math.abs(biweeklyRunningCash) : 0,
      outflowBreakdown: biweeklyOutflowBreakdown[p],
      inflowBreakdown: biweeklyInflowBreakdown[p]
    });
  }

  // 7. TOTALI ANNUALI
  const annualRevenue = monthlyPnl.reduce((sum, m) => sum + m.revenue, 0);
  const annualCost = monthlyPnl.reduce((sum, m) => sum + m.cost, 0);
  const annualMol = monthlyPnl.reduce((sum, m) => sum + m.mol, 0);
  const annualMolPercent = annualRevenue > 0 ? (annualMol / annualRevenue) * 100 : 0;
  const annualAcciseCredit = monthlyPnl.reduce((sum, m) => sum + m.acciseCredit, 0);

  const totalCashIn = monthlyCashFlow.reduce((sum, m) => sum + m.cashIn, 0);
  const totalCashOut = monthlyCashFlow.reduce((sum, m) => sum + m.cashOut, 0);
  const netAnnualCash = totalCashIn - totalCashOut;
  const finalCashBalance = runningCash;

  // 8. INDICI DI BANCABILITÀ & SOSTENIBILITÀ DEL DEBITO (BANK-GRADE METRICS)
  // Canoni di noleggio e leasing totali annui
  const totalAnnualLeases = monthlyPnl.reduce((sum, m) =>
    sum + m.costBreakdown.vehicleLease + m.costBreakdown.trailerLease, 0);

  // Stima imposte (IRES/IRAP ~25% su MOL)
  const estimatedTaxes = annualMol > 0 ? annualMol * (taxRatePercent / 100) : 0;
  // annualMol è già al netto dei canoni di noleggio: per ottenere il CFADS ante-servizio canoni li sommiamo di nuovo
  const operatingCashFlowPreDebt = Math.max(0, annualMol + totalAnnualLeases - estimatedTaxes);

  // DSCR (Debt Service Coverage Ratio): CFADS Ante-Canoni / Canoni NLT
  const dscr = totalAnnualLeases > 0 ? (operatingCashFlowPreDebt / totalAnnualLeases) : null;
  let dscrRating = 'Ottimo (Bancabile)';
  let dscrColor = 'emerald';
  if (dscr === null) {
    if (annualRevenue <= 0) {
      dscrRating = 'N/D';
      dscrColor = 'slate';
    } else if (annualMol > 0) {
      dscrRating = 'Nessun Canone';
      dscrColor = 'emerald';
    } else {
      dscrRating = 'Negativo';
      dscrColor = 'rose';
    }
  } else if (dscr < 1.05) {
    dscrRating = 'Critico (Tensione Debito)';
    dscrColor = 'rose';
  } else if (dscr < 1.25) {
    dscrRating = 'Adeguato (Monitorare)';
    dscrColor = 'amber';
  }

  // Fabbisogno finanziario di picco (Max tra mensile e quindicinale per cogliere i picchi infrasettimanali!)
  const monthlyPeakDeficit = minCashBalance < 0 ? Math.abs(minCashBalance) : 0;
  const biweeklyPeakDeficit = biweeklyMinCashBalance < 0 ? Math.abs(biweeklyMinCashBalance) : 0;
  const peakFinancingRequired = Math.max(monthlyPeakDeficit, biweeklyPeakDeficit);
  const peakDeficitIsBiweekly = biweeklyPeakDeficit > monthlyPeakDeficit;
  const peakDeficitPeriod = peakFinancingRequired > 0
    ? (peakDeficitIsBiweekly
        ? (biweeklyCashFlow[peakDeficitBiweeklyIndex]?.label || '')
        : MONTH_NAMES[peakDeficitMonthIndex])
    : null;

  // Fido Bancario / Castelletto SBF Minimo Consigliato (con buffer prudenziale 15% arrotondato a € 5.000; 0 se nessun deficit)
  const suggestedCreditLine = peakFinancingRequired > 0
    ? Math.ceil((peakFinancingRequired * 1.15) / 5000) * 5000
    : 0;

  // CO2 Risparmiata nell'esercizio selezionato in base a km attivi nell'anno e alimentazione reale del mezzo
  const roundedCo2SavedKg = Math.round(co2SavedKg);
  const roundedActiveKmInYear = Math.round(activeKmInYear);

  // Template Calendario Scadenze Mensili di Cassa (Cash Schedule)
  const cashScheduleDeadlines = [
    {
      day: 10,
      title: 'Giorno 10: Noleggi M1_D10 & Stipendi Netti Autisti',
      type: 'outflow',
      description: 'Addebito SDD canoni anticipati (Volvo/Scania) e bonifico stipendi netti dipendenti CCNL.'
    },
    {
      day: 15,
      title: 'Giorno 15: 1ª Quindicina Energia/LNG & 2ª Quindicina Telepass',
      type: 'outflow',
      description: 'Saldo prima metà rifornimenti Energia/LNG mese precedente + saldo seconda metà Telepass mese precedente.'
    },
    {
      day: 16,
      title: 'Giorno 16: Oneri F24 INPS / IRPEF Dipendenti',
      type: 'outflow',
      description: 'Versamento contributi previdenziali e ritenute fiscali dipendenti CCNL tramite modello F24.'
    },
    {
      day: 20,
      title: 'Giorno 20: Noleggi M2_D20 (Mese Successivo)',
      type: 'outflow',
      description: 'Addebito SDD noleggi a lungo termine posticipati a 20 gg d.f.f.m. (Iveco/Lessor terzi).'
    },
    {
      day: 30,
      title: 'Giorno 30/31: 1ª Quindicina Telepass, 2ª Quindicina Energia/LNG & Incassi Clienti',
      type: 'mixed',
      description: 'Saldo prima metà pedaggi mese corrente, saldo seconda metà Energia/LNG mese precedente e incasso fatture clienti a 60/90 gg.'
    }
  ];

  return {
    year,
    monthlyCashFlow,
    biweeklyCashFlow,
    annualRevenue,
    annualCost,
    annualMol,
    annualMolPercent,
    annualAcciseCredit,
    quarterlyAcciseAccrued,
    totalCashIn,
    totalCashOut,
    netAnnualCash,
    initialCashBalance,
    finalCashBalance,
    peakFinancingRequired,
    suggestedCreditLine,
    peakDeficitMonth: MONTH_NAMES[peakDeficitMonthIndex],
    peakDeficitBiweekly: biweeklyCashFlow[peakDeficitBiweeklyIndex]?.label || '',
    peakDeficitPeriod,
    peakDeficitIsBiweekly,
    monthlyPeakDeficit,
    biweeklyPeakDeficit,
    minCashBalance,
    biweeklyMinCashBalance,
    dscr,
    dscrRating,
    dscrColor,
    totalAnnualLeases,
    co2SavedKg: roundedCo2SavedKg,
    activeKmInYear: roundedActiveKmInYear,
    totalActiveKm: roundedActiveKmInYear,
    cashScheduleDeadlines
  };
};

/**
 * Verifica se un semirimorchio dispone di gruppo frigorifero
 */
export const isRefrigeratedTrailer = (trailer) => {
  if (!trailer) return false;
  const cat = (trailer.category || '').toLowerCase();
  const label = (trailer.categoryLabel || '').toLowerCase();
  const name = (trailer.name || '').toLowerCase();
  return cat === 'refrigerato' || cat.startsWith('refrigerato') || cat.includes('frigo') || label.includes('frigo') || name.includes('frigo');
};

/**
 * Calcola il costo giornaliero autista in base alla categoria del mezzo (Patente CE / C / B)
 * e alla configurazione del turno (1_diurno, 1_notturno, 2_turni).
 * NOTA 3.2.D: Nel doppio autista (2_turni), uno viaggia di giorno e uno di notte -> somma diurno + notturno.
 */
export const calculateDriverDailyCost = (vehicle, driverShiftType = '1_diurno', settings = {}) => {
  const licenseTypes = settings?.licenseTypes || [];
  const getLicCost = (id, fallback) => {
    const found = licenseTypes.find(l => l.id === id);
    return found ? Number(found.dailyCost) : fallback;
  };

  const name = (vehicle?.name || '').toLowerCase();
  const model = (vehicle?.model || '').toLowerCase();
  const explicitLicense = (vehicle?.licenseTypeId || '').toLowerCase();
  // Il Daily 72 (7.2 tonnellate) è un autocarro che richiede obbligatoriamente Patente C (o C1)
  const isDaily72 = name.includes('72') || model.includes('72') || name.includes('daily 72');

  const hasExplicitCE = explicitLicense.startsWith('ce');
  const hasExplicitC = !hasExplicitCE && (explicitLicense.startsWith('c_') || explicitLicense === 'c');
  const hasExplicitB = explicitLicense.startsWith('b_') || explicitLicense === 'b';

  const category = isDaily72 ? 'motrice' : ((vehicle?.category || '').toLowerCase() || (
    hasExplicitCE ? 'trattore' :
    hasExplicitC ? 'motrice' :
    hasExplicitB ? 'furgone' : 'trattore'
  ));

  let dayCost = getLicCost('ce_diurno', 220);
  let nightCost = getLicCost('ce_notturno', 260);

  if (hasExplicitCE) {
    dayCost = getLicCost('ce_diurno', 220);
    nightCost = getLicCost('ce_notturno', 260);
  } else if (isDaily72 || hasExplicitC || category === 'motrice') {
    dayCost = getLicCost('c_diurno', 180);
    nightCost = getLicCost('c_notturno', 220);
  } else if (hasExplicitB || (category === 'furgone' && !isDaily72)) {
    dayCost = getLicCost('b', 140);
    nightCost = getLicCost('b_notturno', 170);
  }

  if (driverShiftType === '2_turni') {
    return +(dayCost + nightCost).toFixed(2);
  }
  if (driverShiftType === '1_notturno') {
    return +nightCost.toFixed(2);
  }
  return +dayCost.toFixed(2);
};

/**
 * Calcola il costo giornaliero del gruppo frigorifero (Azoto Liquido vs Gasolio vs Elettrico)
 */
export const calculateRefrigerationDailyCost = (project = {}, trailer = null, settings = {}) => {
  const refParams = settings?.refrigerationParams || {};
  const azotoDef = refParams.azoto || { unitCost: 0.13, hourlyConsumption: 30 };
  const gasolioDef = refParams.gasolio || { unitCost: 1.80, hourlyConsumption: 3.0 };
  const elettricoDef = refParams.elettrico || { unitCost: 0.35, hourlyConsumption: 8.0 };

  const trailerHasNoFridge = trailer?.fridgeTech === 'nessuno' || trailer?.fuelTypeId === 'nessuno';
  const isFrigoTrailer = !trailerHasNoFridge && isRefrigeratedTrailer(trailer);
  const enabled = project.refrigerationEnabled !== undefined
    ? Boolean(project.refrigerationEnabled)
    : isFrigoTrailer;

  const trailerLabel = (trailer?.categoryLabel || '').toLowerCase();
  const trailerTraction = (trailer?.tractionType || '').toLowerCase();
  let defaultTech = 'gasolio';
  if (trailer?.fridgeTech && trailer.fridgeTech !== 'nessuno') {
    defaultTech = trailer.fridgeTech;
  } else if (trailer?.category === 'refrigerato_azoto' || trailer?.fuelTypeId === 'azoto' || trailerTraction.includes('azoto')) {
    defaultTech = 'azoto';
  } else if (
    (trailer?.category === 'refrigerato' && (trailer?.fuelTypeId === 'elettrico' || trailerLabel.includes('elettric'))) ||
    trailer?.fuelTypeId === 'elettrico'
  ) {
    defaultTech = 'elettrico';
  }

  const tech = project.refrigerationTech || defaultTech;
  const techDefaults = tech === 'azoto' ? azotoDef : tech === 'elettrico' ? elettricoDef : gasolioDef;
  const trailerConsumptionMatchesTech = tech === defaultTech && Number.isFinite(Number(trailer?.fridgeHourlyConsumption)) && Number(trailer?.fridgeHourlyConsumption) > 0;
  const defaultHourlyCons = trailerConsumptionMatchesTech
    ? Number(trailer.fridgeHourlyConsumption)
    : (Number.isFinite(Number(techDefaults.hourlyConsumption)) ? Number(techDefaults.hourlyConsumption) : 3.0);
  const defaultUnitCost = Number.isFinite(Number(techDefaults.unitCost)) ? Number(techDefaults.unitCost) : 1.80;

  if (!enabled) {
    const rawOffHours = Number(project.refrigerationHoursDaily);
    return {
      enabled: false,
      tech,
      unitCost: defaultUnitCost,
      hourlyConsumption: defaultHourlyCons,
      hourlyCost: +(defaultUnitCost * defaultHourlyCons).toFixed(2),
      hoursPerDay: Number.isFinite(rawOffHours) && rawOffHours >= 0 ? rawOffHours : 0,
      dailyCost: 0
    };
  }

  const parsedUnit = Number(project.refrigerationUnitCost);
  const unitCost = project.refrigerationUnitCost !== undefined && project.refrigerationUnitCost !== '' && Number.isFinite(parsedUnit) && parsedUnit >= 0
    ? parsedUnit
    : defaultUnitCost;

  const parsedCons = Number(project.refrigerationHourlyConsumption);
  const hourlyConsumption = project.refrigerationHourlyConsumption !== undefined && project.refrigerationHourlyConsumption !== '' && Number.isFinite(parsedCons) && parsedCons >= 0
    ? parsedCons
    : defaultHourlyCons;

  const parsedHours = Number(project.refrigerationHoursDaily);
  const hoursPerDay = project.refrigerationHoursDaily !== undefined && project.refrigerationHoursDaily !== '' && Number.isFinite(parsedHours) && parsedHours >= 0
    ? parsedHours
    : 8;

  const hourlyCost = +(unitCost * hourlyConsumption).toFixed(2);
  const dailyCost = +(hourlyCost * hoursPerDay).toFixed(2);

  return {
    enabled: true,
    tech,
    unitCost,
    hourlyConsumption,
    hourlyCost,
    hoursPerDay,
    dailyCost
  };
};

/**
 * Calcola i costi accessori (Telematica, Lavaggio, Costi Extra) e la loro ripartizione giornaliera/mensile
 */
export const calculateAccessoriesDailyCost = (project = {}, vehicle = null, trailer = null, settings = {}) => {
  const workingDays = Number(project.workingDaysMonth) || 22;
  const operatingMonths = Number(project.operatingMonths) || 12;
  const mgmt = project.managementType || 'D';
  const accParams = settings?.accessoryParams || {};
  const telDef = accParams.telematics || { tractorMonthly: 14, trailerMonthly: 13, rigidMonthly: 12, vanMonthly: 12 };
  const washDef = accParams.washing || { costPerWash: 80, washesPerMonth: 2 };

  // A. Telematica: Trattore 14 €/m, Semirimorchio 13 €/m, Motrice 12 €/m
  const telematicsEnabled = project.telematicsEnabled !== undefined ? Boolean(project.telematicsEnabled) : true;
  let autoTelematicsMonthly = 0;
  if (telematicsEnabled) {
    if (mgmt === 'D' && vehicle) {
      const cat = (vehicle.category || '').toLowerCase();
      if (cat === 'trattore') autoTelematicsMonthly += Number(telDef.tractorMonthly ?? 14);
      else if (cat === 'motrice') autoTelematicsMonthly += Number(telDef.rigidMonthly ?? 12);
      else autoTelematicsMonthly += Number(telDef.vanMonthly ?? 12);
    }
    if (trailer) {
      autoTelematicsMonthly += Number(telDef.trailerMonthly ?? 13);
    }
  }

  const telematicsMonthly = telematicsEnabled
    ? (project.telematicsAuto === false && project.telematicsMonthly !== undefined && project.telematicsMonthly !== ''
        ? Number(project.telematicsMonthly)
        : +autoTelematicsMonthly.toFixed(2))
    : 0;
  const telematicsDaily = workingDays > 0 ? +(telematicsMonthly / workingDays).toFixed(2) : 0;

  // B. Lavaggio: es. 80 € x 2 lavaggi/mese = 160 €/mese
  const washingEnabled = project.washingEnabled !== undefined
    ? Boolean(project.washingEnabled)
    : (mgmt === 'D');
  const washUnitCost = project.washingUnitCost !== undefined && project.washingUnitCost !== ''
    ? Number(project.washingUnitCost)
    : Number(washDef.costPerWash ?? 80);
  const washesPerMonth = project.washingCountPerMonth !== undefined && project.washingCountPerMonth !== ''
    ? Number(project.washingCountPerMonth)
    : Number(washDef.washesPerMonth ?? 2);
  const washingMonthly = washingEnabled ? +(washUnitCost * washesPerMonth).toFixed(2) : 0;
  const washingDaily = (washingEnabled && workingDays > 0) ? +(washingMonthly / workingDays).toFixed(2) : 0;

  // C. Costi Extra (Descrizione, Importo, Frequenza: daily | monthly | one_time)
  const extraAmount = Number(project.extraCostAmount) || 0;
  const extraFreq = project.extraCostFrequency || 'monthly';
  let extraDaily = 0;
  let extraMonthly = 0;
  let extraOneTimeCash = 0;
  if (extraAmount > 0) {
    if (extraFreq === 'daily') {
      extraDaily = +extraAmount.toFixed(2);
      extraMonthly = +(extraDaily * workingDays).toFixed(2);
    } else if (extraFreq === 'one_time') {
      const totalDays = workingDays * operatingMonths;
      extraDaily = totalDays > 0 ? +(extraAmount / totalDays).toFixed(2) : 0;
      extraMonthly = operatingMonths > 0 ? +(extraAmount / operatingMonths).toFixed(2) : 0;
      extraOneTimeCash = extraAmount;
    } else {
      extraMonthly = +extraAmount.toFixed(2);
      extraDaily = workingDays > 0 ? +(extraAmount / workingDays).toFixed(2) : 0;
    }
  }

  return {
    telematicsEnabled,
    telematicsAutoMonthly: +autoTelematicsMonthly.toFixed(2),
    telematicsMonthly,
    telematicsDaily,
    washingEnabled,
    washUnitCost,
    washesPerMonth,
    washingMonthly,
    washingDaily,
    extraAmount,
    extraFreq,
    extraDaily,
    extraMonthly,
    extraOneTimeCash
  };
};

/**
 * Modelli di ribaltamento costi per sistema Multi-Commessa (da 1 a 4 Clienti con costi a fattor comune)
 */
export const COST_ALLOCATION_MODES = {
  equal: {
    id: 'equal',
    label: 'Automatico • Equo (Parti Uguali)',
    shortLabel: 'Parti Uguali',
    description: 'Suddivide i costi comuni in quote identiche tra i clienti attivi (es. 50%/50% per 2 clienti)'
  },
  proportional_metric: {
    id: 'proportional_metric',
    label: 'Automatico • Proporzionale a Km / Pallets / Volumi',
    shortLabel: 'Proporzionale Km/Volumi',
    description: 'Ribalta i costi comuni in proporzione automatica ai Km, Pallets o Ore assegnati a ciascun cliente'
  },
  proportional_revenue: {
    id: 'proportional_revenue',
    label: 'Automatico • Proporzionale al Fatturato (Tariffa Attiva)',
    shortLabel: 'Proporzionale Ricavi',
    description: 'Ribalta i costi comuni in base al peso percentuale della tariffa attiva di ciascun cliente'
  },
  manual_percent: {
    id: 'manual_percent',
    label: 'Manuale • Quote % o Importi Personalizzati',
    shortLabel: 'Manuale %',
    description: 'Consente di impostare liberamente la percentuale o quota di costo ribaltata su ogni singolo cliente'
  }
};

/**
 * Ribilancia automaticamente le percentuali di ribaltamento costi (somma sempre 100%)
 * quando l'utente modifica manualmente la quota di una delle entità di fatturazione (2..4 clienti).
 */
export const rebalanceManualCostShares = (entities = [], activeCount, changedIdx, rawPercent) => {
  if (!Array.isArray(entities) || entities.length === 0) return [];
  const count = Math.min(Math.max(1, Number(activeCount) || entities.length), entities.length);
  const safeChangedIdx = changedIdx >= 0 && changedIdx < count ? changedIdx : 0;
  const clamped = +Math.min(100, Math.max(0, Number(rawPercent) || 0)).toFixed(2);
  const remaining = +(100 - clamped).toFixed(2);

  if (count <= 1) {
    return entities.map((item, i) => (i === 0 ? { ...item, costSharePercent: 100 } : item));
  }

  if (count === 2) {
    return entities.map((item, i) => {
      if (i >= count) return item;
      return {
        ...item,
        costSharePercent: i === safeChangedIdx ? clamped : remaining
      };
    });
  }

  const otherIndices = [];
  let othersPrevSum = 0;
  for (let i = 0; i < count; i++) {
    if (i !== safeChangedIdx) {
      otherIndices.push(i);
      othersPrevSum += Math.max(0, Number(entities[i]?.costSharePercent) || 0);
    }
  }

  const newShares = new Map();
  newShares.set(safeChangedIdx, clamped);
  let runningOthers = 0;

  otherIndices.forEach((origIdx, pos) => {
    if (pos === otherIndices.length - 1) {
      newShares.set(origIdx, +Math.max(0, remaining - runningOthers).toFixed(2));
    } else {
      const rawShare = othersPrevSum > 0
        ? +(((Math.max(0, Number(entities[origIdx]?.costSharePercent) || 0)) / othersPrevSum) * remaining).toFixed(2)
        : +(remaining / otherIndices.length).toFixed(2);
      const maxAllowable = +Math.max(0, remaining - runningOthers).toFixed(2);
      const share = Math.min(rawShare, maxAllowable);
      runningOthers = +(runningOthers + share).toFixed(2);
      newShares.set(origIdx, share);
    }
  });

  return entities.map((item, i) => {
    if (i >= count) return item;
    return {
      ...item,
      costSharePercent: newShares.get(i) ?? 0
    };
  });
};

/**
 * Calcola il ribaltamento dei costi comuni e le singole marginalità per 1..4 entità di fatturazione
 */
export const computeMultiClientAllocation = (
  totalCostDaily = 0,
  workingDaysMonth = 22,
  billingEntities = [],
  allocationMode = 'equal'
) => {
  const safeCost = Number(totalCostDaily) || 0;
  const safeDays = Number(workingDaysMonth) || 22;
  const rawList = Array.isArray(billingEntities) && billingEntities.length > 0
    ? billingEntities.slice(0, 4)
    : [{ id: 'c1', clientName: '', route: '', driverMetric: 100, costSharePercent: 100, targetMarginPercent: 21, revenueDaily: 0, paymentTermsClient: 60 }];

  const count = rawList.length;

  // 1. Determina le percentuali di ribaltamento costi (costSharePercent) in base al modello scelto
  let shares = [];
  if (count === 1) {
    shares = [100];
  } else if (allocationMode === 'equal') {
    const base = +(100 / count).toFixed(2);
    shares = rawList.map((_, i) => (i === count - 1 ? +(100 - base * (count - 1)).toFixed(2) : base));
  } else if (allocationMode === 'proportional_metric') {
    const metrics = rawList.map(item => Math.max(0, Number(item.driverMetric) || 0));
    const sumMetrics = metrics.reduce((a, b) => a + b, 0);
    if (sumMetrics > 0) {
      let running = 0;
      shares = metrics.map((m, i) => {
        if (i === count - 1) return +Math.max(0, 100 - running).toFixed(2);
        const s = +((m / sumMetrics) * 100).toFixed(2);
        running += s;
        return s;
      });
    } else {
      const base = +(100 / count).toFixed(2);
      shares = rawList.map((_, i) => (i === count - 1 ? +(100 - base * (count - 1)).toFixed(2) : base));
    }
  } else if (allocationMode === 'proportional_revenue') {
    const revs = rawList.map(item => Math.max(0, Number(item.revenueDaily) || 0));
    const sumRevs = revs.reduce((a, b) => a + b, 0);
    if (sumRevs > 0) {
      let running = 0;
      shares = revs.map((r, i) => {
        if (i === count - 1) return +Math.max(0, 100 - running).toFixed(2);
        const s = +((r / sumRevs) * 100).toFixed(2);
        running += s;
        return s;
      });
    } else {
      const base = +(100 / count).toFixed(2);
      shares = rawList.map((_, i) => (i === count - 1 ? +(100 - base * (count - 1)).toFixed(2) : base));
    }
  } else {
    // manual_percent
    shares = rawList.map(item => +(Number(item.costSharePercent) || 0).toFixed(2));
  }

  // 2. Calcola per ciascuna entità di fatturazione: costo ribaltato, tariffa attiva, MOL e marginalità %
  let runningAllocatedCost = 0;
  const totalSharePercent = +shares.reduce((a, b) => a + b, 0).toFixed(2);

  const entities = rawList.map((item, idx) => {
    const sharePct = shares[idx];
    // Se la somma delle quote è ~100%, l'ultimo assorbe eventuali centesimi di arrotondamento
    let allocatedCostDaily = +(safeCost * (sharePct / 100)).toFixed(2);
    if (idx === count - 1 && Math.abs(totalSharePercent - 100) < 0.05) {
      allocatedCostDaily = +Math.max(0, safeCost - runningAllocatedCost).toFixed(2);
    }
    runningAllocatedCost += allocatedCostDaily;

    const pricingLockedBy = item.pricingMode || 'revenue'; // 'revenue' | 'margin'
    const targetMargin = item.targetMarginPercent !== undefined && item.targetMarginPercent !== ''
      ? Number(item.targetMarginPercent)
      : 21;

    let revenueDaily = Number(item.revenueDaily) || 0;
    if (pricingLockedBy === 'margin' || (revenueDaily === 0 && allocatedCostDaily > 0 && item.revenueDaily === undefined)) {
      revenueDaily = targetMargin < 100
        ? +(allocatedCostDaily / (1 - (targetMargin / 100))).toFixed(2)
        : +(allocatedCostDaily * 1.25).toFixed(2);
    }

    const molDaily = +(revenueDaily - allocatedCostDaily).toFixed(2);
    const molPercent = revenueDaily > 0
      ? +((molDaily / revenueDaily) * 100).toFixed(2)
      : (allocatedCostDaily > 0 ? -100 : 0);

    const allocatedCostMonthly = +(allocatedCostDaily * safeDays).toFixed(2);
    const revenueMonthly = +(revenueDaily * safeDays).toFixed(2);
    const molMonthly = +(revenueMonthly - allocatedCostMonthly).toFixed(2);
    const paymentTermsClient = item.paymentTermsClient !== undefined ? Number(item.paymentTermsClient) : 60;

    return {
      ...item,
      id: item.id || `c${idx + 1}`,
      clientName: item.clientName ?? '',
      route: item.route ?? '',
      driverMetric: Number(item.driverMetric) || 0,
      costSharePercent: sharePct,
      allocatedCostDaily,
      allocatedCostMonthly,
      revenueDaily,
      revenueMonthly,
      molDaily,
      molMonthly,
      molPercent,
      targetMarginPercent: pricingLockedBy === 'margin' ? targetMargin : molPercent,
      pricingMode: pricingLockedBy,
      paymentTermsClient
    };
  });

  const totalRevenueDaily = +entities.reduce((s, e) => s + e.revenueDaily, 0).toFixed(2);
  const totalRevenueMonthly = +entities.reduce((s, e) => s + e.revenueMonthly, 0).toFixed(2);
  const totalAllocatedCostDaily = +entities.reduce((s, e) => s + e.allocatedCostDaily, 0).toFixed(2);
  const totalMolDaily = +(totalRevenueDaily - safeCost).toFixed(2);
  const totalMolMonthly = +(totalRevenueMonthly - +(safeCost * safeDays).toFixed(2)).toFixed(2);
  const totalMolPercent = totalRevenueDaily > 0
    ? +((totalMolDaily / totalRevenueDaily) * 100).toFixed(2)
    : (safeCost > 0 ? -100 : 0);

  const weightedClientDso = totalRevenueDaily > 0
    ? Math.round(entities.reduce((s, e) => s + (e.revenueDaily * e.paymentTermsClient), 0) / totalRevenueDaily)
    : Math.round(entities.reduce((s, e) => s + e.paymentTermsClient, 0) / count);

  const validNames = entities.map((e, i) => (e.clientName || '').trim() || `Cliente ${i + 1}`);
  const combinedClientLabel = validNames.join(' + ');

  return {
    entities,
    count,
    allocationMode,
    totalSharePercent,
    totalCostDaily: safeCost,
    totalAllocatedCostDaily,
    totalRevenueDaily,
    totalRevenueMonthly,
    totalMolDaily,
    totalMolMonthly,
    totalMolPercent,
    weightedClientDso,
    combinedClientLabel
  };
};

/**
 * Voci supportate dal Sistema di Variazione Prezzi / Canoni con Data di Decorrenza
 */
export const COST_VARIATION_TARGETS = {
  vehicleLeaseMonthly: {
    id: 'vehicleLeaseMonthly',
    label: 'Canone Noleggio Mezzo Motore (€/mese)',
    shortLabel: 'Nolo Mezzo',
    unit: '€/mese',
    isMonthly: true
  },
  trailerLeaseMonthly: {
    id: 'trailerLeaseMonthly',
    label: 'Canone Noleggio Semirimorchio (€/mese)',
    shortLabel: 'Nolo Rimorchio',
    unit: '€/mese',
    isMonthly: true
  },
  driverCostDaily: {
    id: 'driverCostDaily',
    label: 'Costo Autista / Personale (€/gg)',
    shortLabel: 'Autista',
    unit: '€/gg',
    isMonthly: false
  },
  fuelCostDaily: {
    id: 'fuelCostDaily',
    label: 'Costo Energia / Carburante (€/gg)',
    shortLabel: 'Energia/Carburante',
    unit: '€/gg',
    isMonthly: false
  },
  tollsDaily: {
    id: 'tollsDaily',
    label: 'Pedaggi Autostradali (€/gg)',
    shortLabel: 'Pedaggi',
    unit: '€/gg',
    isMonthly: false
  },
  tiresDaily: {
    id: 'tiresDaily',
    label: 'Pneumatici & Manutenzione (€/gg)',
    shortLabel: 'Pneumatici',
    unit: '€/gg',
    isMonthly: false
  },
  partnerMarginDaily: {
    id: 'partnerMarginDaily',
    label: 'Compenso Partner / Vettore Terzi (€/gg)',
    shortLabel: 'Partner / Terzista',
    unit: '€/gg',
    isMonthly: false
  },
  revenueDaily: {
    id: 'revenueDaily',
    label: 'Tariffa Attiva Cliente / Ricavo (€/gg)',
    shortLabel: 'Tariffa Cliente',
    unit: '€/gg',
    isMonthly: false
  }
};

/**
 * Formatta una data YYYY-MM-DD in formato leggibile italiano (es. 01 Lug 2026)
 */
export const formatVariationDate = (dateStr) => {
  if (!dateStr) return '';
  const parts = String(dateStr).split('-');
  if (parts.length < 3) return dateStr;
  const y = parseInt(parts[0], 10);
  const m = (parseInt(parts[1], 10) || 1) - 1;
  const d = parseInt(parts[2], 10) || 1;
  return `${String(d).padStart(2, '0')} ${MONTH_SHORT_NAMES[m] || ''} ${y}`;
};

/**
 * Risolve il valore effettivo (anche pro-rata mensile se la data cade a metà mese)
 * di una grandezza soggetta a una o più variazioni datate [{ effectiveDate: 'YYYY-MM-DD', newValue, previousValue }]
 */
export const resolveDatedValueForMonth = (currentFallbackValue, variations = [], targetYear = 2026, monthIndex = 0) => {
  if (!Array.isArray(variations) || variations.length === 0) {
    return Number(currentFallbackValue) || 0;
  }

  const validVars = variations
    .filter(v => v && v.effectiveDate && v.newValue !== undefined && v.newValue !== '')
    .map(v => ({
      ...v,
      newValue: Number(v.newValue) || 0,
      previousValue: v.previousValue !== undefined && v.previousValue !== '' ? Number(v.previousValue) : undefined
    }))
    .sort((a, b) => String(a.effectiveDate).localeCompare(String(b.effectiveDate)));

  if (validVars.length === 0) {
    return Number(currentFallbackValue) || 0;
  }

  // Valore iniziale valido prima della prima variazione datata:
  const initialBase = validVars[0].previousValue !== undefined
    ? validVars[0].previousValue
    : (Number(currentFallbackValue) || 0);

  const daysInMonth = new Date(targetYear, monthIndex + 1, 0).getDate();
  let sumDailyValues = 0;

  for (let day = 1; day <= daysInMonth; day++) {
    const dayIso = `${targetYear}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    let activeVal = initialBase;
    for (let i = 0; i < validVars.length; i++) {
      if (dayIso >= validVars[i].effectiveDate) {
        activeVal = validVars[i].newValue;
      }
    }
    sumDailyValues += activeVal;
  }

  return +(sumDailyValues / daysInMonth).toFixed(2);
};

/**
 * Restituisce tutte le variazioni datate attive su una commessa (ereditate da Mezzo, Semirimorchio + specifiche Commessa)
 */
export const getAllProjectPriceVariations = (project) => {
  if (!project) return [];
  const workingDays = Number(project.workingDaysMonth) || 22;
  const list = [];

  // 1. Variazioni canone dal Mezzo Motore (ignorate in Gestione Terzi 'T')
  if (project.managementType !== 'T' && Array.isArray(project.vehicleLeaseVariations)) {
    const vInsMonthly = Number(project.vehicleInsuranceMonthly) || 0;
    const basePureVLease = Math.max(0, +(((Number(project.vehicleLeaseDaily) || 0) * workingDays) - vInsMonthly).toFixed(2));
    project.vehicleLeaseVariations.forEach(v => {
      if (!v || !v.effectiveDate) return;
      list.push({
        id: v.id || `veh_var_${v.effectiveDate}`,
        source: 'vehicle',
        sourceLabel: 'Anagrafica Mezzo Motore',
        targetField: 'vehicleLeaseMonthly',
        effectiveDate: v.effectiveDate,
        formattedDate: formatVariationDate(v.effectiveDate),
        previousValue: v.previousMonthlyLease !== undefined ? Number(v.previousMonthlyLease) : basePureVLease,
        newValue: Number(v.monthlyLease ?? v.newValue) || 0,
        note: v.note || 'Variazione canone noleggio mezzo'
      });
    });
  }

  // 2. Variazioni canone dal Semirimorchio
  if (Array.isArray(project.trailerLeaseVariations)) {
    const tInsMonthly = Number(project.trailerInsuranceMonthly) || 0;
    const basePureTLease = Math.max(0, +(((Number(project.trailerLeaseDaily) || 0) * workingDays) - tInsMonthly).toFixed(2));
    project.trailerLeaseVariations.forEach(v => {
      if (!v || !v.effectiveDate) return;
      list.push({
        id: v.id || `trl_var_${v.effectiveDate}`,
        source: 'trailer',
        sourceLabel: 'Anagrafica Semirimorchio',
        targetField: 'trailerLeaseMonthly',
        effectiveDate: v.effectiveDate,
        formattedDate: formatVariationDate(v.effectiveDate),
        previousValue: v.previousMonthlyLease !== undefined ? Number(v.previousMonthlyLease) : basePureTLease,
        newValue: Number(v.monthlyLease ?? v.newValue) || 0,
        note: v.note || 'Variazione canone semirimorchio'
      });
    });
  }

  // 3. Variazioni specifiche registrate sulla Commessa
  if (Array.isArray(project.costVariations)) {
    project.costVariations.forEach(v => {
      if (!v || !v.effectiveDate || !v.targetField) return;
      list.push({
        id: v.id || `prj_var_${v.effectiveDate}_${v.targetField}`,
        source: 'project',
        sourceLabel: 'Commessa',
        targetField: v.targetField,
        effectiveDate: v.effectiveDate,
        formattedDate: formatVariationDate(v.effectiveDate),
        previousValue: v.previousValue !== undefined && v.previousValue !== '' ? Number(v.previousValue) : undefined,
        newValue: Number(v.newValue) || 0,
        note: v.note || COST_VARIATION_TARGETS[v.targetField]?.label || 'Variazione costo'
      });
    });
  }

  return list.sort((a, b) => String(a.effectiveDate).localeCompare(String(b.effectiveDate)));
};

/**
 * Calcola i valori giornalieri e mensili effettivi di una commessa per uno specifico mese (targetYear, monthIndex 0..11)
 * tenendo conto della data di decorrenza di tutte le variazioni prezzi/noli
 */
export const getProjectEffectiveRatesForMonth = (project, targetYear = 2026, monthIndex = 0) => {
  const workingDays = Number(project.workingDaysMonth) || 22;
  const allVars = getAllProjectPriceVariations(project);

  const baseVLeaseDaily = Number(project.vehicleLeaseDaily) || 0;
  const baseTLeaseDaily = Number(project.trailerLeaseDaily) || 0;
  const vInsMonthly = Number(project.vehicleInsuranceMonthly) || 0;
  const tInsMonthly = Number(project.trailerInsuranceMonthly) || 0;
  const baseDriverDaily = Number(project.driverCostDaily) || 0;
  const baseFuelDaily = project.energyPayer === 'client' ? 0 : (Number(project.fuelCostDaily) || 0);
  const baseTollsDaily = Number(project.tollsDaily) || 0;
  const baseTiresDaily = Number(project.tiresDaily) || 0;
  const basePartnerDaily = Number(project.partnerMarginDaily) || 0;
  const baseOtherDaily = Number(project.otherCostsDaily) || 0;
  const refrigerationCost = Number(project.refrigerationCostDaily) || 0;
  const telematicsCost = Number(project.telematicsCostDaily) || 0;
  const washingCost = Number(project.washingCostDaily) || 0;
  const extraCost = Number(project.extraCostDaily) || 0;
  const porterageCost = Number(project.porterageDaily) || 0;

  const byField = (field) => allVars.filter(v => v.targetField === field);

  const vLeaseVars = byField('vehicleLeaseMonthly');
  const basePureVLeaseMonthly = Math.max(0, (baseVLeaseDaily * workingDays) - vInsMonthly);
  const vehicleLeaseDaily = vLeaseVars.length > 0 && workingDays > 0
    ? +((resolveDatedValueForMonth(basePureVLeaseMonthly, vLeaseVars, targetYear, monthIndex) + vInsMonthly) / workingDays).toFixed(2)
    : baseVLeaseDaily;

  const tLeaseVars = byField('trailerLeaseMonthly');
  const basePureTLeaseMonthly = Math.max(0, (baseTLeaseDaily * workingDays) - tInsMonthly);
  const trailerLeaseDaily = tLeaseVars.length > 0 && workingDays > 0
    ? +((resolveDatedValueForMonth(basePureTLeaseMonthly, tLeaseVars, targetYear, monthIndex) + tInsMonthly) / workingDays).toFixed(2)
    : baseTLeaseDaily;

  const driverVars = byField('driverCostDaily');
  const driverCostDaily = driverVars.length > 0
    ? resolveDatedValueForMonth(baseDriverDaily, driverVars, targetYear, monthIndex)
    : baseDriverDaily;

  const fuelVars = byField('fuelCostDaily');
  const fuelCostDaily = project.energyPayer === 'client'
    ? 0
    : (fuelVars.length > 0 ? resolveDatedValueForMonth(baseFuelDaily, fuelVars, targetYear, monthIndex) : baseFuelDaily);

  const tollsVars = byField('tollsDaily');
  const tollsDaily = tollsVars.length > 0
    ? resolveDatedValueForMonth(baseTollsDaily, tollsVars, targetYear, monthIndex)
    : baseTollsDaily;

  const tiresVars = byField('tiresDaily');
  const tiresDaily = tiresVars.length > 0
    ? resolveDatedValueForMonth(baseTiresDaily, tiresVars, targetYear, monthIndex)
    : baseTiresDaily;

  const partnerVars = byField('partnerMarginDaily');
  const partnerMarginDaily = partnerVars.length > 0
    ? resolveDatedValueForMonth(basePartnerDaily, partnerVars, targetYear, monthIndex)
    : basePartnerDaily;

  const totalCostDaily = +(
    driverCostDaily +
    fuelCostDaily +
    tollsDaily +
    tiresDaily +
    refrigerationCost +
    telematicsCost +
    washingCost +
    extraCost +
    baseOtherDaily +
    partnerMarginDaily +
    porterageCost +
    vehicleLeaseDaily +
    trailerLeaseDaily
  ).toFixed(2);

  const hasMultiClient = Boolean(project.isMultiClient) && Array.isArray(project.billingEntities) && project.billingEntities.length > 1;
  const multiAllocation = hasMultiClient
    ? computeMultiClientAllocation(totalCostDaily, workingDays, project.billingEntities, project.costAllocationMode || 'equal')
    : null;

  const baseRevDaily = hasMultiClient
    ? multiAllocation.totalRevenueDaily
    : (Number(project.revenueDaily) || 0);
  const revVars = byField('revenueDaily');
  const revenueDaily = (!hasMultiClient && revVars.length > 0)
    ? resolveDatedValueForMonth(baseRevDaily, revVars, targetYear, monthIndex)
    : baseRevDaily;

  const molDaily = +(revenueDaily - totalCostDaily).toFixed(2);
  const monthlyCost = +(totalCostDaily * workingDays).toFixed(2);
  const monthlyRevenue = +(revenueDaily * workingDays).toFixed(2);
  const monthlyMol = +(monthlyRevenue - monthlyCost).toFixed(2);
  const molPercent = revenueDaily > 0 ? (molDaily / revenueDaily) * 100 : (totalCostDaily > 0 ? -100 : 0);

  return {
    driverCostDaily,
    fuelCostDaily,
    tollsDaily,
    tiresDaily,
    vehicleLeaseDaily,
    trailerLeaseDaily,
    partnerMarginDaily,
    otherCostsDaily: baseOtherDaily,
    totalCostDaily,
    revenueDaily,
    molDaily,
    monthlyCost,
    monthlyRevenue,
    monthlyMol,
    molPercent,
    multiAllocation
  };
};

/**
 * Calcola metriche economiche e finanziarie ponderate per una singola commessa o Multi-Commessa (1..4 clienti)
 * Ricalcola dinamicamente anche eventuali variazioni prezzi/noli valide a partire da una data di decorrenza.
 */
export const calculateSingleProjectMetrics = (project, options = {}) => {
  const targetYear = options.year || Math.max(2026, getProjectStartYear(project));
  const workingDays = Number(project.workingDaysMonth) || 22;
  const operatingMonths = Number(project.operatingMonths) || 12;

  const allVariations = getAllProjectPriceVariations(project);
  const hasVariations = allVariations.length > 0;

  let driverCost = Number(project.driverCostDaily) || 0;
  let fuelCost = project.energyPayer === 'client' ? 0 : (Number(project.fuelCostDaily) || 0);
  let tollsCost = Number(project.tollsDaily) || 0;
  let tiresCost = Number(project.tiresDaily) || 0;
  const refrigerationCost = Number(project.refrigerationCostDaily) || 0;
  const telematicsCost = Number(project.telematicsCostDaily) || 0;
  const washingCost = Number(project.washingCostDaily) || 0;
  const extraCost = Number(project.extraCostDaily) || 0;
  const otherCost = Number(project.otherCostsDaily) || 0;
  let partnerMargin = Number(project.partnerMarginDaily) || 0;
  const porterageCost = Number(project.porterageDaily) || 0;
  let vehicleLease = Number(project.vehicleLeaseDaily) || 0;
  let trailerLease = Number(project.trailerLeaseDaily) || 0;

  let variationSummary = null;
  let weightedRevenueOverride = null;

  if (hasVariations) {
    // Valuta i mesi attivi nell'esercizio (default 2026) per calcolare la media ponderata esatta
    const activeMonthIndices = [];
    for (let m = 0; m < 12; m++) {
      if (isProjectActiveInMonth(project, m, targetYear)) {
        activeMonthIndices.push(m);
      }
    }
    const evalMonths = activeMonthIndices.length > 0 ? activeMonthIndices : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    const monthlyRatesList = evalMonths.map(m => getProjectEffectiveRatesForMonth(project, targetYear, m));
    const nM = monthlyRatesList.length;

    driverCost = +(monthlyRatesList.reduce((s, r) => s + r.driverCostDaily, 0) / nM).toFixed(2);
    fuelCost = +(monthlyRatesList.reduce((s, r) => s + r.fuelCostDaily, 0) / nM).toFixed(2);
    tollsCost = +(monthlyRatesList.reduce((s, r) => s + r.tollsDaily, 0) / nM).toFixed(2);
    tiresCost = +(monthlyRatesList.reduce((s, r) => s + r.tiresDaily, 0) / nM).toFixed(2);
    partnerMargin = +(monthlyRatesList.reduce((s, r) => s + r.partnerMarginDaily, 0) / nM).toFixed(2);
    vehicleLease = +(monthlyRatesList.reduce((s, r) => s + r.vehicleLeaseDaily, 0) / nM).toFixed(2);
    trailerLease = +(monthlyRatesList.reduce((s, r) => s + r.trailerLeaseDaily, 0) / nM).toFixed(2);
    weightedRevenueOverride = +(monthlyRatesList.reduce((s, r) => s + r.revenueDaily, 0) / nM).toFixed(2);

    // Calcola fotografia Prima della prima variazione vs Dopo l'ultima variazione (funziona anche per date 2028+)
    const firstVar = allVariations[0];
    const latestVar = allVariations[allVariations.length - 1];
    const firstParts = String(firstVar.effectiveDate).split('-');
    const firstY = parseInt(firstParts[0], 10) || targetYear;
    const firstM = (parseInt(firstParts[1], 10) || 1) - 1;
    const prevMonthIdx = firstM === 0 ? 11 : firstM - 1;
    const prevYearIdx = firstM === 0 ? firstY - 1 : firstY;

    const latestParts = String(latestVar.effectiveDate).split('-');
    const latestY = parseInt(latestParts[0], 10) || targetYear;
    const latestM = (parseInt(latestParts[1], 10) || 1) - 1;
    const afterMonthIdx = latestM === 11 ? 0 : latestM + 1;
    const afterYearIdx = latestM === 11 ? latestY + 1 : latestY;

    const beforeRates = getProjectEffectiveRatesForMonth(project, prevYearIdx, prevMonthIdx);
    const afterRates = getProjectEffectiveRatesForMonth(project, afterYearIdx, afterMonthIdx);

    variationSummary = {
      hasVariations: true,
      count: allVariations.length,
      variationsList: allVariations,
      latestEffectiveDate: latestVar.effectiveDate,
      latestEffectiveDateFormatted: latestVar.formattedDate,
      beforeMonthlyCost: beforeRates.monthlyCost,
      afterMonthlyCost: afterRates.monthlyCost,
      deltaMonthlyCost: +(afterRates.monthlyCost - beforeRates.monthlyCost).toFixed(2),
      beforeMonthlyRevenue: beforeRates.monthlyRevenue,
      afterMonthlyRevenue: afterRates.monthlyRevenue,
      beforeMonthlyMol: beforeRates.monthlyMol,
      afterMonthlyMol: afterRates.monthlyMol,
      beforeMolPercent: +beforeRates.molPercent.toFixed(1),
      afterMolPercent: +afterRates.molPercent.toFixed(1),
      beforeVehicleLeaseMonthly: +(beforeRates.vehicleLeaseDaily * workingDays).toFixed(2),
      afterVehicleLeaseMonthly: +(afterRates.vehicleLeaseDaily * workingDays).toFixed(2)
    };
  }

  const totalCostDaily = +(
    driverCost +
    fuelCost +
    tollsCost +
    tiresCost +
    refrigerationCost +
    telematicsCost +
    washingCost +
    extraCost +
    otherCost +
    partnerMargin +
    porterageCost +
    vehicleLease +
    trailerLease
  ).toFixed(2);

  // Gestione Multi-Commessa (da 1 a 4 Clienti con costi a fattor comune e tariffe attive separate)
  const hasMultiClient = Boolean(project.isMultiClient) && Array.isArray(project.billingEntities) && project.billingEntities.length > 1;
  const multiAllocation = hasMultiClient
    ? computeMultiClientAllocation(totalCostDaily, workingDays, project.billingEntities, project.costAllocationMode || 'equal')
    : null;

  const revenueDaily = hasMultiClient
    ? multiAllocation.totalRevenueDaily
    : (weightedRevenueOverride !== null ? weightedRevenueOverride : (Number(project.revenueDaily) || 0));
  const molDaily = +(revenueDaily - totalCostDaily).toFixed(2);
  const molPercent = revenueDaily > 0 ? (molDaily / revenueDaily) * 100 : (totalCostDaily > 0 && revenueDaily === 0 ? -100 : 0);

  const monthlyCost = +(totalCostDaily * workingDays).toFixed(2);
  const monthlyRevenue = +(revenueDaily * workingDays).toFixed(2);
  const monthlyMol = +(monthlyRevenue - monthlyCost).toFixed(2);

  const totalProjectRevenue = +(monthlyRevenue * operatingMonths).toFixed(2);
  const totalProjectCost = +(monthlyCost * operatingMonths).toFixed(2);
  const totalProjectMol = +(monthlyMol * operatingMonths).toFixed(2);

  // Calcolo Fabbisogno Finanziario Reale Ponderato per Voce di Costo e Scadenza
  const clientDso = hasMultiClient
    ? multiAllocation.weightedClientDso
    : (project.paymentTermsClient !== undefined ? Number(project.paymentTermsClient) : 60);
  const supplierTerms = project.paymentTermsSuppliers !== undefined ? Number(project.paymentTermsSuppliers) : 30;
  const driverTerms = project.paymentTermsDriver !== undefined ? Number(project.paymentTermsDriver) : 16; // giorno 16 mese successivo T1
  const fuelTerms = project.paymentTermsFuel !== undefined ? Number(project.paymentTermsFuel) : 30;
  const tollsTerms = project.paymentTermsTolls !== undefined ? Number(project.paymentTermsTolls) : 15;
  const tiresTerms = project.paymentTermsTires !== undefined ? Number(project.paymentTermsTires) : 30;
  const fridgeTerms = project.paymentTermsRefrigeration !== undefined ? Number(project.paymentTermsRefrigeration) : 30;
  const telematicsTerms = project.paymentTermsTelematics !== undefined ? Number(project.paymentTermsTelematics) : 30;
  const washingTerms = project.paymentTermsWashing !== undefined ? Number(project.paymentTermsWashing) : 30;
  const extraTerms = project.paymentTermsExtra !== undefined ? Number(project.paymentTermsExtra) : 30;

  const leaseTimingKey = normalizeLeaseTiming(project);
  const trailerLeaseTimingKey = normalizeTrailerLeaseTiming(project);
  // Offset rispetto a fine mese operativo T0:
  // M1_D10 -> giorno 10 di T0 (-20 gg rispetto a fine T0) -> anticipo extra +20 gg
  // M1_D30 -> giorno 30 di T0 (0 gg) -> gap = DSO
  // M2_D20 -> giorno 20 di T1 (+20 gg dopo fine T0) -> gap = DSO - 20 gg
  const getLeaseOffset = (key) => (key === 'M1_D10' ? -20 : key === 'M1_D30' ? 0 : 20);
  const vLeaseGapDays = Math.max(0, clientDso - getLeaseOffset(leaseTimingKey));
  const tLeaseGapDays = Math.max(0, clientDso - getLeaseOffset(trailerLeaseTimingKey));

  // Personale (Autisti + Facchinaggio): Pagato al giorno `driverTerms` del mese T1 (default 16)
  // Il gap di tesoreria riflette lo sfasamento reale tra incasso cliente (DSO) ed esborso retribuzioni.
  const effectiveDriverGapDays = clientDso <= 0 ? 0 : Math.max(0, clientDso - Math.max(0, driverTerms));
  const personnelAdvanceMonths = effectiveDriverGapDays / 30;
  const driverGapDays = Math.round(effectiveDriverGapDays);
  const fuelGapDays = Math.max(0, clientDso - fuelTerms);
  const tollsGapDays = Math.max(0, clientDso - tollsTerms);
  const tiresGapDays = Math.max(0, clientDso - tiresTerms);
  const fridgeGapDays = Math.max(0, clientDso - fridgeTerms);
  const telematicsGapDays = Math.max(0, clientDso - telematicsTerms);
  const washingGapDays = Math.max(0, clientDso - washingTerms);
  const extraGapDays = Math.max(0, clientDso - extraTerms);
  const supplierGapDays = Math.max(0, clientDso - supplierTerms);

  const vLeaseMonthly = vehicleLease * workingDays;
  const tLeaseMonthly = trailerLease * workingDays;
  const leaseMonthly = vLeaseMonthly + tLeaseMonthly;
  const personnelMonthly = (driverCost + porterageCost) * workingDays;
  const fuelMonthly = fuelCost * workingDays;
  const tollsMonthly = tollsCost * workingDays;
  const tiresMonthly = tiresCost * workingDays;
  const fridgeMonthly = refrigerationCost * workingDays;
  const telematicsMonthly = telematicsCost * workingDays;
  const washingMonthly = washingCost * workingDays;
  const extraMonthly = extraCost * workingDays;
  const partnerOtherMonthly = (partnerMargin + otherCost) * workingDays;

  const needLease = (vLeaseMonthly * (vLeaseGapDays / 30)) + (tLeaseMonthly * (tLeaseGapDays / 30));
  const leaseGapDays = leaseMonthly > 0 ? Math.round((needLease / leaseMonthly) * 30) : vLeaseGapDays;
  const needPersonnel = +(personnelMonthly * personnelAdvanceMonths).toFixed(2);
  const needFuel = fuelMonthly * (fuelGapDays / 30);
  const needTolls = tollsMonthly * (tollsGapDays / 30);
  const needTires = tiresMonthly * (tiresGapDays / 30);
  const needFridge = fridgeMonthly * (fridgeGapDays / 30);
  const needTelematics = telematicsMonthly * (telematicsGapDays / 30);
  const needWashing = washingMonthly * (washingGapDays / 30);
  const needExtra = extraMonthly * (extraGapDays / 30);
  const needSuppliers = partnerOtherMonthly * (supplierGapDays / 30);

  const recurringWorkingCapitalNeed =
    needLease +
    needPersonnel +
    needFuel +
    needTolls +
    needTires +
    needFridge +
    needTelematics +
    needWashing +
    needExtra +
    needSuppliers;

  const deposit = Number(project.depositAmount) || 0;
  const estimatedWorkingCapitalGap = +(recurringWorkingCapitalNeed + deposit).toFixed(2);
  const gapDays = monthlyCost > 0
    ? Math.round((recurringWorkingCapitalNeed / monthlyCost) * 30)
    : Math.max(0, clientDso - supplierTerms);
  const gapMonths = +(gapDays / 30).toFixed(2);

  return {
    totalCostDaily,
    revenueDaily,
    molDaily,
    molPercent,
    monthlyCost,
    monthlyRevenue,
    monthlyMol,
    totalProjectRevenue,
    totalProjectCost,
    totalProjectMol,
    gapDays,
    gapMonths,
    weightedDpoDays: clientDso - gapDays,
    clientDso,
    isMultiClient: hasMultiClient,
    costAllocationMode: project.costAllocationMode || 'equal',
    multiAllocation,
    billingEntities: hasMultiClient ? multiAllocation.entities : (project.billingEntities || []),
    hasPriceVariations: hasVariations,
    variationSummary,
    estimatedWorkingCapitalGap,
    workingCapitalBreakdown: {
      leases: +needLease.toFixed(2),
      leaseGapDays,
      personnel: +needPersonnel.toFixed(2),
      driverGapDays,
      fuelAndFridge: +(needFuel + needFridge).toFixed(2),
      accessoriesAndTolls: +(needTolls + needTires + needTelematics + needWashing + needExtra).toFixed(2),
      suppliers: +needSuppliers.toFixed(2),
      deposit: +deposit.toFixed(2)
    }
  };
};

export const formatEUR = (value) => {
  const parsed = typeof value === 'string' ? parseFloat(value) : Number(value ?? 0);
  const num = Number.isFinite(parsed) ? parsed : 0;
  return new Intl.NumberFormat('it-IT', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    useGrouping: 'always'
  }).format(num);
};

export const formatPercent = (value) => {
  const parsed = typeof value === 'string' ? parseFloat(value) : Number(value ?? 0);
  const num = Number.isFinite(parsed) ? parsed : 0;
  return `${num.toFixed(1)}%`;
};

/**
 * Calcola la quota di Assicurazione Specifica sul singolo mezzo e semirimorchio:
 * - Mezzo Motore a Noleggio (NLT): di default assicurazione integrata nel canone (0 € extra),
 *   salvo che sul mezzo sia impostato `insuranceIncluded === false` con un valore specifico `insuranceYearly`.
 * - Mezzo Motore di Proprietà: l'assicurazione è già compresa nel `monthlyLease` calcolato da `calculateOwnedMonthlyCost`
 *   (oppure calcolata da `insuranceYearly` se `monthlyLease` non la include).
 * - Semirimorchio: ha una propria polizza specifica (`trailer.insuranceYearly`, o default da impostazioni es. 1.200 €/anno)
 *   quando `trailer.insuranceIncluded !== true`.
 */
export const calculateSpecificInsuranceCost = (vehicle, trailer, workingDays = 22, settings = {}) => {
  const safeDays = Number(workingDays) || 22;
  const defaultTrailerInsYearly = Number(settings?.ownershipDefaults?.trailerInsuranceYearlyDefault) || 1200;

  let vehicleInsuranceYearly = 0;
  let vehicleInsuranceIncluded = true;
  if (vehicle) {
    if (vehicle.ownershipType === 'proprieta') {
      // Nei mezzi di proprietà l'assicurazione è già sommata dentro monthlyLease, quindi non va duplicata come extra,
      // ma la esponiamo a fini informativi
      vehicleInsuranceIncluded = true;
      vehicleInsuranceYearly = 0;
    } else if (vehicle.insuranceIncluded === false && Number(vehicle.insuranceYearly) > 0) {
      vehicleInsuranceIncluded = false;
      vehicleInsuranceYearly = Number(vehicle.insuranceYearly) || 0;
    } else {
      // Noleggio NLT standard: assicurazione integrata nel canone
      vehicleInsuranceIncluded = true;
      vehicleInsuranceYearly = 0;
    }
  }

  let trailerInsuranceYearly = 0;
  let trailerInsuranceIncluded = true;
  if (trailer) {
    if (trailer.ownershipType === 'proprieta' || trailer.ownershipType === 'terzi') {
      // Nei semirimorchi di proprietà l'assicurazione è già inclusa nel costo mensile
      trailerInsuranceIncluded = true;
      trailerInsuranceYearly = 0;
    } else if (trailer.insuranceIncluded === false) {
      trailerInsuranceIncluded = false;
      trailerInsuranceYearly = Number(trailer.insuranceYearly) > 0
        ? Number(trailer.insuranceYearly)
        : defaultTrailerInsYearly;
    } else {
      trailerInsuranceIncluded = true;
      trailerInsuranceYearly = 0;
    }
  }

  const vehicleInsuranceMonthly = +(vehicleInsuranceYearly / 12).toFixed(2);
  const trailerInsuranceMonthly = +(trailerInsuranceYearly / 12).toFixed(2);
  const totalInsuranceMonthly = +(vehicleInsuranceMonthly + trailerInsuranceMonthly).toFixed(2);

  const vehicleInsuranceDaily = safeDays > 0 ? +(vehicleInsuranceMonthly / safeDays).toFixed(2) : 0;
  const trailerInsuranceDaily = safeDays > 0 ? +(trailerInsuranceMonthly / safeDays).toFixed(2) : 0;
  const totalInsuranceDaily = +(vehicleInsuranceDaily + trailerInsuranceDaily).toFixed(2);

  return {
    vehicleInsuranceIncluded,
    vehicleInsuranceYearly,
    vehicleInsuranceMonthly,
    vehicleInsuranceDaily,
    trailerInsuranceIncluded,
    trailerInsuranceYearly,
    trailerInsuranceMonthly,
    trailerInsuranceDaily,
    totalInsuranceMonthly,
    totalInsuranceDaily
  };
};

/**
 * Calcola il costo chilometrico dei pneumatici differenziando SIA la durata in km SIA il costo unitario a gomma (€/gomma)
 * in base al tipo di mezzo (Trattore BEV, Trattore Bio-LNG/Termico, Motrice, Daily 72 / Furgone, Semirimorchio)
 * o usando il valore specifico `costPerTire` configurato sulla scheda del singolo mezzo/semirimorchio:
 * - Trattori Elettrici BEV: default 520 €/gomma, durata 50.000 km (6 gomme)
 * - Trattori Bio-LNG / HVO / Diesel: default 460 €/gomma, durata 85.000 km (6 gomme)
 * - Motrici 12-22 Plt: default 420 €/gomma, durata 80.000 km (6 gomme)
 * - Daily 72 (7.2t) / Furgoni Leggeri: default 240 €/gomma, durata 65.000 km (6 o 4 gomme)
 * - Semirimorchi & Casse: default 380 €/gomma, durata 80.000 km (6 gomme)
 */
export const calculateTireCostPerKm = (vehicle, trailer, options = {}) => {
  const {
    costPerTire = 450,
    costPerTireTractorElectric = 520,
    costPerTireTractorBiolng = 460,
    costPerTireTrailer = 380,
    costPerTireRigid = 420,
    costPerTireLight = 240,
    tiresTractor = 6,
    tiresTrailer = 6,
    tiresRigidTruck = 6,
    lifeTrailer = 80000,
    lifeKmTrailer,
    lifeTractorElectric = 50000,
    lifeKmTractorElectric,
    lifeRigidElectric = 80000,
    lifeKmRigidElectric,
    lifeTractorBiolng = 85000,
    lifeKmTractorBiolng,
    lifeLight = 65000,
    lifeKmLight
  } = options;

  const sanitizePositive = (val, def) => (Number.isFinite(Number(val)) && Number(val) > 0 ? Number(val) : def);

  const effLifeTrailer = sanitizePositive(lifeKmTrailer ?? lifeTrailer, 80000);
  const effLifeTractorBEV = sanitizePositive(lifeKmTractorElectric ?? lifeTractorElectric, 50000);
  const effLifeRigid = sanitizePositive(lifeKmRigidElectric ?? lifeRigidElectric, 80000);
  const effLifeTractorBio = sanitizePositive(lifeKmTractorBiolng ?? lifeTractorBiolng, 85000);
  const effLifeLight = sanitizePositive(lifeKmLight ?? lifeLight, 65000);

  let vehicleRate = 0;
  let trailerRate = 0;
  let vehicleTireUnitCost = costPerTire;
  let trailerTireUnitCost = sanitizePositive(costPerTireTrailer ?? costPerTire, 380);
  let vehicleTiresCount = sanitizePositive(tiresTractor, 6);
  let trailerTiresCount = sanitizePositive(tiresTrailer, 6);
  let vehicleLifeKm = effLifeRigid;

  if (vehicle) {
    const isElectric = vehicle.fuelTypeId === 'elettrico' || vehicle.fuelType === 'elettrico';
    const isTractor = vehicle.category === 'trattore';
    const isRigid = vehicle.category === 'motrice';
    const isVanOrLight = vehicle.category === 'furgone' ||
      (vehicle.name || '').toLowerCase().includes('daily') ||
      (vehicle.model || '').toLowerCase().includes('daily') ||
      (vehicle.capacityPlt && vehicle.capacityPlt <= 9);

    if (isVanOrLight) {
      vehicleTiresCount = sanitizePositive(vehicle.tireCount, (vehicle.name || '').includes('72') ? 6 : 4);
      vehicleTireUnitCost = Number(vehicle.costPerTire) > 0
        ? Number(vehicle.costPerTire)
        : sanitizePositive(costPerTireLight ?? costPerTire, 240);
      vehicleLifeKm = sanitizePositive(vehicle.tireLifeKm, effLifeLight);
      vehicleRate = (vehicleTiresCount * vehicleTireUnitCost) / vehicleLifeKm;
    } else if (isTractor && isElectric) {
      vehicleTiresCount = sanitizePositive(vehicle.tireCount, sanitizePositive(tiresTractor, 6));
      vehicleTireUnitCost = Number(vehicle.costPerTire) > 0
        ? Number(vehicle.costPerTire)
        : sanitizePositive(costPerTireTractorElectric ?? costPerTire, 520);
      vehicleLifeKm = sanitizePositive(vehicle.tireLifeKm, effLifeTractorBEV);
      vehicleRate = (vehicleTiresCount * vehicleTireUnitCost) / vehicleLifeKm;
    } else if (isTractor) {
      vehicleTiresCount = sanitizePositive(vehicle.tireCount, sanitizePositive(tiresTractor, 6));
      vehicleTireUnitCost = Number(vehicle.costPerTire) > 0
        ? Number(vehicle.costPerTire)
        : sanitizePositive(costPerTireTractorBiolng ?? costPerTire, 460);
      vehicleLifeKm = sanitizePositive(vehicle.tireLifeKm, effLifeTractorBio);
      vehicleRate = (vehicleTiresCount * vehicleTireUnitCost) / vehicleLifeKm;
    } else if (isRigid) {
      vehicleTiresCount = sanitizePositive(vehicle.tireCount, sanitizePositive(tiresRigidTruck, 6));
      vehicleTireUnitCost = Number(vehicle.costPerTire) > 0
        ? Number(vehicle.costPerTire)
        : sanitizePositive(costPerTireRigid ?? costPerTire, 420);
      vehicleLifeKm = sanitizePositive(vehicle.tireLifeKm, effLifeRigid);
      vehicleRate = (vehicleTiresCount * vehicleTireUnitCost) / vehicleLifeKm;
    } else {
      vehicleTiresCount = sanitizePositive(vehicle.tireCount, sanitizePositive(tiresRigidTruck, 6));
      vehicleTireUnitCost = Number(vehicle.costPerTire) > 0
        ? Number(vehicle.costPerTire)
        : sanitizePositive(costPerTireRigid ?? costPerTire, 420);
      vehicleLifeKm = sanitizePositive(vehicle.tireLifeKm, effLifeRigid);
      vehicleRate = (vehicleTiresCount * vehicleTireUnitCost) / vehicleLifeKm;
    }
  }

  if (trailer) {
    trailerTiresCount = sanitizePositive(trailer.tireCount, sanitizePositive(tiresTrailer, 6));
    trailerTireUnitCost = Number(trailer.costPerTire) > 0
      ? Number(trailer.costPerTire)
      : sanitizePositive(costPerTireTrailer ?? costPerTire, 380);
    const trlLife = sanitizePositive(trailer.tireLifeKm, effLifeTrailer);
    trailerRate = (trailerTiresCount * trailerTireUnitCost) / trlLife;
  }

  const total = vehicleRate + trailerRate;
  return {
    vehicleRate: +vehicleRate.toFixed(4),
    trailerRate: +trailerRate.toFixed(4),
    totalRate: +(total > 0 ? total : 0.04).toFixed(4),
    vehicleTireUnitCost,
    trailerTireUnitCost,
    vehicleTiresCount,
    trailerTiresCount,
    vehicleLifeKm
  };
};

/**
 * RICALCOLO DINAMICO COMMESSA: Sincronizza tutti i costi operativi e finanziari al variare di:
 * - Canone e tipologia mezzo associato (Patente CE / C / B -> ricalcolo automatico costo autista)
 * - Configurazione turno autista (1 Diurno, 1 Notturno, Doppio Autista Diurno + Notturno)
 * - Fornitura energia (A carico FOUR vs A carico Cliente = 0 €)
 * - Chilometraggio (carburante/Bio-LNG/BEV, pedaggi, pneumatici)
 * - Refrigerazione (Azoto liquido / Gasolio * ore funzionamento)
 * - Costi accessori (Telematica 14/13/12 €/m, Lavaggio, Costi extra)
 * - Fabbisogno finanziario ponderato per scadenze effettive
 */
export const recalculateProjectCost = (project, fleet = [], trailers = [], settings = {}) => {
  const vehicle = fleet.find(v => v.id === project.vehicleId);
  const trailer = trailers.find(t => t.id === project.trailerId);

  const workingDays = Number(project.workingDaysMonth) || 22;
  const km = Number(project.kmDaily) || 0;
  const managementType = project.managementType || 'D';

  const fuelTypes = settings.fuelTypes || [];
  const standardCosts = settings.standardCosts || {};
  const tireParameters = settings.tireParameters || {};

  let driverCostDaily = 0;
  let fuelCostDaily = 0;
  let tollsDaily = 0;
  let tiresDaily = 0;
  let vehicleLeaseDaily = 0;
  let trailerLeaseDaily = 0;
  let refrigerationCostDaily = 0;
  let telematicsCostDaily = 0;
  let washingCostDaily = 0;
  let extraCostDaily = 0;
  let partnerMarginDaily = Number(project.partnerMarginDaily) || 0;
  let porterageDaily = Number(project.porterageDaily) || 0;
  let otherCostsDaily = Number(project.otherCostsDaily) || 0;

  const refCalc = calculateRefrigerationDailyCost(project, trailer, settings);
  const accCalc = calculateAccessoriesDailyCost(project, vehicle, trailer, settings);
  const insCalc = calculateSpecificInsuranceCost(vehicle, trailer, workingDays, settings);

  // Refrigerazione e Costi Extra / Telematica rimorchio si applicano anche su T se FOUR fornisce il rimorchio
  refrigerationCostDaily = refCalc.dailyCost;
  telematicsCostDaily = accCalc.telematicsDaily;
  extraCostDaily = accCalc.extraDaily;

  if (managementType === 'T') {
    // MODALITÀ FORNITORE / TERZISTA ("T"):
    driverCostDaily = Number(project.overrideDriverCostDaily ?? project.driverCostDaily ?? 0);
    fuelCostDaily = Number(project.overrideFuelCostDaily ?? project.fuelCostDaily ?? 0);
    tollsDaily = Number(project.overrideTollsDaily ?? project.tollsDaily ?? 0);
    tiresDaily = Number(project.overrideTiresDaily ?? project.tiresDaily ?? 0);
    vehicleLeaseDaily = Number(project.overrideVehicleLeaseDaily ?? project.vehicleLeaseDaily ?? 0);
    washingCostDaily = project.washingEnabled === true ? accCalc.washingDaily : 0;

    if (trailer && workingDays > 0) {
      // Include eventuale assicurazione specifica del semirimorchio se non integrata nel nolo
      trailerLeaseDaily = +((Number(trailer.monthlyLease || 0) + insCalc.trailerInsuranceMonthly) / workingDays).toFixed(2);
    } else {
      trailerLeaseDaily = Number(project.trailerLeaseDaily) || 0;
    }
  } else {
    // GESTIONE DIRETTA FOUR ("D"):
    // 1. Quota giornaliera veicolo da canone mensile anagrafica (+ eventuale assicurazione specifica se non integrata nel nolo)
    if (vehicle && workingDays > 0) {
      vehicleLeaseDaily = +((Number(vehicle.monthlyLease || 0) + insCalc.vehicleInsuranceMonthly) / workingDays).toFixed(2);
    } else {
      vehicleLeaseDaily = Number(project.vehicleLeaseDaily) || 0;
    }

    // 2. Quota giornaliera semirimorchio da canone mensile + assicurazione specifica semirimorchio
    if (trailer && workingDays > 0) {
      trailerLeaseDaily = +((Number(trailer.monthlyLease || 0) + insCalc.trailerInsuranceMonthly) / workingDays).toFixed(2);
    } else {
      trailerLeaseDaily = Number(project.trailerLeaseDaily) || 0;
    }

    // 3. Carburante / Energia (NOTA 1.2: se a carico del Cliente -> sempre 0 €) + Fattore Orografico se presente
    const oroFactor = Number(project.orographicMultiplier) > 0 ? Number(project.orographicMultiplier) : 1.0;
    if (project.energyPayer === 'client') {
      fuelCostDaily = 0;
    } else if (vehicle && km > 0) {
      const fuelType = fuelTypes.find(f => f.id === vehicle.fuelTypeId);
      const defaultFuelFallbacks = { gasolio: 1.75, hvo: 1.72, biolng: 1.32, elettrico: 0.36 };
      const fuelPrice = fuelType ? Number(fuelType.price) : (defaultFuelFallbacks[vehicle.fuelTypeId] ?? 1.75);

      if (vehicle.fuelTypeId === 'elettrico') {
        const consumptionKwhKm = vehicle.avgConsumption || 1.18;
        fuelCostDaily = +(km * consumptionKwhKm * fuelPrice * oroFactor).toFixed(2);
      } else if (vehicle.fuelTypeId === 'biolng') {
        if (vehicle.yieldKmPerUnit && vehicle.yieldKmPerUnit > 0) {
          fuelCostDaily = +((km / vehicle.yieldKmPerUnit) * fuelPrice * oroFactor).toFixed(2);
        } else {
          const consumptionKg100 = vehicle.avgConsumption || 29.5;
          fuelCostDaily = +(((consumptionKg100) / 100) * km * fuelPrice * oroFactor).toFixed(2);
        }
      } else {
        const consumptionL100 = vehicle.avgConsumption || 30.0;
        fuelCostDaily = +(((consumptionL100) / 100) * km * fuelPrice * oroFactor).toFixed(2);
      }
    } else {
      fuelCostDaily = Number(project.fuelCostDaily) || 0;
    }

    // 4. Pedaggi Autostrada al variare dei Km (usa tariffa specifica da orografia/classe mezzo se presente)
    if (km > 0) {
      const hPercent = project.highwayPercent !== undefined ? project.highwayPercent : 70;
      const tollRate = Number(project.tollRate) > 0 ? Number(project.tollRate) : (standardCosts.tollRateHighwayKm || 0.12);
      tollsDaily = +((km * (hPercent / 100)) * tollRate).toFixed(2);
    } else {
      tollsDaily = Number(project.tollsDaily) || 0;
    }

    // 5. Pneumatici al variare dei Km
    if (km > 0) {
      const tireCalc = calculateTireCostPerKm(vehicle, trailer, tireParameters);
      tiresDaily = +(km * tireCalc.totalRate).toFixed(2);
    } else {
      tiresDaily = Number(project.tiresDaily) || 0;
    }

    // 6. Lavaggio
    washingCostDaily = accCalc.washingDaily;

    // 7. Autista dipendente CCNL (NOTA 1.3 & NOTA 3.2.D)
    const driverShiftType = project.driverShiftType || (
      vehicle?.licenseTypeId === 'ce_doppio' || vehicle?.licenseTypeId === 'c_doppio' ? '2_turni' :
      (vehicle?.licenseTypeId || '').includes('notturno') ? '1_notturno' : '1_diurno'
    );
    if (project.driverManualOverride && project.driverCostDaily !== undefined) {
      driverCostDaily = Number(project.driverCostDaily) || 0;
    } else {
      driverCostDaily = calculateDriverDailyCost(vehicle, driverShiftType, settings);
    }
  }

  const enrichedProject = {
    ...project,
    driverCostDaily,
    fuelCostDaily,
    tollsDaily,
    tiresDaily,
    vehicleLeaseDaily,
    trailerLeaseDaily,
    vehicleLeaseVariations: managementType === 'T'
      ? []
      : (Array.isArray(vehicle?.leaseVariations)
          ? vehicle.leaseVariations
          : (Array.isArray(project.vehicleLeaseVariations) ? project.vehicleLeaseVariations : [])),
    trailerLeaseVariations: Array.isArray(trailer?.leaseVariations)
      ? trailer.leaseVariations
      : (Array.isArray(project.trailerLeaseVariations) ? project.trailerLeaseVariations : []),
    refrigerationEnabled: refCalc.enabled,
    refrigerationTech: refCalc.tech,
    refrigerationUnitCost: refCalc.unitCost,
    refrigerationHourlyConsumption: refCalc.hourlyConsumption,
    refrigerationHoursDaily: refCalc.hoursPerDay,
    refrigerationCostDaily,
    telematicsEnabled: accCalc.telematicsEnabled,
    telematicsMonthly: accCalc.telematicsMonthly,
    telematicsCostDaily,
    washingEnabled: accCalc.washingEnabled,
    washingUnitCost: accCalc.washUnitCost,
    washingCountPerMonth: accCalc.washesPerMonth,
    washingCostDaily,
    extraCostDaily,
    partnerMarginDaily,
    porterageDaily,
    otherCostsDaily,
    vehicleInsuranceMonthly: insCalc.vehicleInsuranceMonthly,
    trailerInsuranceMonthly: insCalc.trailerInsuranceMonthly,
    vehicleInsuranceDaily: insCalc.vehicleInsuranceDaily,
    trailerInsuranceDaily: insCalc.trailerInsuranceDaily,
    totalInsuranceDaily: insCalc.totalInsuranceDaily
  };

  const metrics = calculateSingleProjectMetrics(enrichedProject);

  return {
    ...enrichedProject,
    ...(metrics.isMultiClient ? {
      billingEntities: metrics.billingEntities,
      client: metrics.multiAllocation?.combinedClientLabel || enrichedProject.client,
      paymentTermsClient: metrics.clientDso
    } : {}),
    totalCostDaily: metrics.totalCostDaily,
    revenueDaily: metrics.revenueDaily,
    molDaily: metrics.molDaily,
    monthlyCost: metrics.monthlyCost,
    monthlyRevenue: metrics.monthlyRevenue,
    monthlyMol: metrics.monthlyMol,
    molPercent: +metrics.molPercent.toFixed(2),
    cashAdvanceRequired: metrics.estimatedWorkingCapitalGap,
    hasPriceVariations: metrics.hasPriceVariations,
    variationSummary: metrics.variationSummary || null
  };
};

/**
 * Unità Operative / Poli Logistici ufficiali FOUR (fallback predefinito)
 */
export const OPERATING_UNITS = [
  'Bologna',
  'Buccinasco',
  'Landriano',
  'Caorso',
  'Arborio'
];

const DEFAULT_OPERATING_UNIT_OBJECTS = [
  { id: 'hub_bologna', name: 'Bologna', address: 'Bologna Interporto (Bentivoglio)', keywords: ['bologna', 'interporto', 'granarolo', 'camst', 'decathlon'] },
  { id: 'hub_buccinasco', name: 'Buccinasco', address: 'Buccinasco (MI)', keywords: ['buccinasco', 'milano', 'cossato', 'gravedona'] },
  { id: 'hub_landriano', name: 'Landriano', address: 'Landriano (PV)', keywords: ['landriano'] },
  { id: 'hub_caorso', name: 'Caorso', address: 'Caorso (PC)', keywords: ['caorso', 'piacenza'] },
  { id: 'hub_arborio', name: 'Arborio', address: 'Arborio (VC)', keywords: ['arborio'] }
];

const DEFAULT_OPERATING_UNIT_IDS = new Set(DEFAULT_OPERATING_UNIT_OBJECTS.map(u => u.id));

/**
 * Normalizza la lista delle sedi operative da `settings`, array di oggetti o array di stringhe.
 */
export const normalizeOperatingUnits = (settingsOrUnits = null) => {
  const raw = Array.isArray(settingsOrUnits)
    ? settingsOrUnits
    : (Array.isArray(settingsOrUnits?.operatingUnits) ? settingsOrUnits.operatingUnits : null);

  if (!raw || raw.length === 0) {
    return DEFAULT_OPERATING_UNIT_OBJECTS.map(u => ({ ...u, keywords: [...u.keywords] }));
  }

  const seen = new Set();
  const result = [];
  raw.forEach((entry, idx) => {
    const obj = typeof entry === 'string' ? { name: entry } : (entry || {});
    const name = String(obj.name || '').trim();
    if (!name) return;
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    const defMatch = DEFAULT_OPERATING_UNIT_OBJECTS.find(d => d.name.toLowerCase() === key);
    const keywords = Array.isArray(obj.keywords)
      ? obj.keywords.map(k => String(k || '').trim().toLowerCase()).filter(Boolean)
      : (typeof obj.keywords === 'string'
          ? obj.keywords.split(',').map(k => k.trim().toLowerCase()).filter(Boolean)
          : (defMatch ? [...defMatch.keywords] : []));

    result.push({
      id: String(obj.id || defMatch?.id || `hub_${idx}_${key.replace(/[^a-z0-9]+/g, '_')}`),
      name,
      address: String(obj.address ?? defMatch?.address ?? '').trim(),
      keywords
    });
  });

  return result.length > 0
    ? result
    : DEFAULT_OPERATING_UNIT_OBJECTS.map(u => ({ ...u, keywords: [...u.keywords] }));
};

/**
 * Restituisce i soli nomi delle sedi operative configurate.
 */
export const getOperatingUnitNames = (settingsOrUnits = null) => {
  return normalizeOperatingUnits(settingsOrUnits).map(u => u.name);
};

/**
 * Risolve l'Unità Operativa (Polo) di una commessa in modo dinamico rispetto alle sedi configurate.
 */
export const getProjectOperatingUnit = (project, vehicle = null, settingsOrUnits = null) => {
  if (project?.operatingUnit && project.operatingUnit !== 'auto') {
    return project.operatingUnit;
  }

  const units = normalizeOperatingUnits(settingsOrUnits);
  const branchClean = String(vehicle?.branch || '').trim().toLowerCase();
  if (branchClean) {
    const branchMatch = units.find(u => u.name.toLowerCase() === branchClean);
    if (branchMatch) return branchMatch.name;
  }

  const text = `${project?.name || ''} ${project?.route || ''} ${project?.client || ''} ${vehicle?.branch || ''} ${vehicle?.clientSite || ''}`.toLowerCase();

  // 1. Prima controlla i poli personalizzati aggiunti dall'utente
  const customUnits = units.filter(u => !DEFAULT_OPERATING_UNIT_IDS.has(u.id));
  for (const unit of customUnits) {
    const nameLower = unit.name.toLowerCase();
    if (nameLower && text.includes(nameLower)) return unit.name;
    if (Array.isArray(unit.keywords) && unit.keywords.some(kw => kw && text.includes(kw))) {
      return unit.name;
    }
  }

  // 2. Poi controlla i nomi esatti e le keywords dei poli predefiniti (ordine originale: Arborio, Landriano, Caorso, Buccinasco, Bologna)
  const defaultPriority = ['hub_arborio', 'hub_landriano', 'hub_caorso', 'hub_buccinasco', 'hub_bologna'];
  const defaultUnits = units
    .filter(u => DEFAULT_OPERATING_UNIT_IDS.has(u.id))
    .sort((a, b) => defaultPriority.indexOf(a.id) - defaultPriority.indexOf(b.id));

  for (const unit of defaultUnits) {
    const nameLower = unit.name.toLowerCase();
    if (nameLower && text.includes(nameLower)) return unit.name;
  }
  for (const unit of defaultUnits) {
    if (Array.isArray(unit.keywords) && unit.keywords.some(kw => kw && text.includes(kw))) {
      return unit.name;
    }
  }

  return units[0]?.name || 'Bologna';
};

const OVERHEAD_MACRO_META = {
  staff: { id: 'staff', label: 'Personale Dipendente di Struttura', color: '#2563eb' },
  utilities: { id: 'utilities', label: 'Utenze (Energia, Telefonia, ecc.)', color: '#dc2626' },
  governance: { id: 'governance', label: 'Amministratore & Governance', color: '#1e3a8a' },
  structure: { id: 'structure', label: 'Sede, Licenze, Software & Certificazioni', color: '#0d9488' },
  consulting: { id: 'consulting', label: 'Consulenze Strategiche, Legali & Rimborsi', color: '#7c3aed' },
  marketing: { id: 'marketing', label: 'Marketing, Web, Adv & Sviluppo Comm.', color: '#d97706' }
};

const OVERHEAD_PAYMENT_OFFSETS = {
  immediate: 0,
  rid_sdd: 0,
  salary_10_16: 1,
  d30: 1,
  d60: 2,
  d90: 3
};

/**
 * Motore di calcolo integrato Costi Generali & Marketing + EBITDA Aziendale Netto + Break-Even + Unit Economics
 * Integra il M.O.L. Operativo delle commesse (escludendo sempre quelle congelate/rinviate)
 * con le voci modificabili di struttura aziendale e marketing.
 */
export const calculateCompanyOverheadsAndEbitda = (projects = [], overheadsConfig = {}, options = {}) => {
  const {
    year = 2026,
    settings = {},
    fleet = [],
    trailers = [],
    budgetData: providedBudgetData = null,
    whatIf = null
  } = options;

  const budgetData = providedBudgetData || calculateAnnualBudgetAndCashFlow(projects, {
    year,
    initialCashBalance: Number(settings?.financialDefaults?.initialCashBalance ?? 50000),
    acciseRecoveryEnabled: Boolean(settings?.treasuryRules?.acciseRecovery?.enabled),
    fleet,
    trailers
  });

  const headcountBase = Math.max(0, Math.round(Number(overheadsConfig?.headcount) || 0));
  const headcountDelta = Math.round(Number(whatIf?.headcountDelta) || 0);
  const effectiveHeadcount = Math.max(0, headcountBase + headcountDelta);

  const fixedPctDelta = Number(whatIf?.fixedPctDelta) || 0;
  const marketingPctDelta = Number(whatIf?.marketingPctDelta) || 0;
  const revenuePctDelta = Number(whatIf?.revenuePctDelta) || 0;

  const distributionMode = overheadsConfig?.distributionMode === 'scheduled' ? 'scheduled' : 'linear';
  const taxRatePercent = Math.min(100, Math.max(0, Number(overheadsConfig?.taxRatePercent ?? 27.9) || 0));
  const amortizationAnnual = Math.max(0, Number(overheadsConfig?.amortizationAnnual) || 0);

  const rawItems = Array.isArray(overheadsConfig?.items) ? overheadsConfig.items : [];

  // Integrazione preliminare dei ricavi operativi (necessaria per voci variabili in % del fatturato)
  const revenueFactor = Math.max(0, 1 + revenuePctDelta / 100);
  const baseAnnualRevenue = Number(budgetData?.annualRevenue) || 0;
  const annualOperationalCost = Number(budgetData?.annualCost) || 0;
  const annualRevenue = baseAnnualRevenue * revenueFactor;
  const operationalMol = annualRevenue - annualOperationalCost;
  const operationalMolPercent = annualRevenue > 0 ? (operationalMol / annualRevenue) * 100 : 0;

  const monthlyRevenues = Array(12).fill(0).map((_, m) => {
    const row = budgetData?.monthlyCashFlow?.[m];
    return (Number(row?.revenue) || 0) * revenueFactor;
  });

  const monthlyFixed = Array(12).fill(0);
  const monthlyMarketing = Array(12).fill(0);
  const monthlyFixedPart = Array(12).fill(0);
  const monthlyMarketingFixedPart = Array(12).fill(0);
  const monthlyVariablePart = Array(12).fill(0);
  const totalMonthlyOverheadsCashOut = Array(12).fill(0);
  let overheadsPayablesYearEnd = 0;

  const macroMap = {};
  Object.values(OVERHEAD_MACRO_META).forEach((m) => {
    macroMap[m.id] = { ...m, amount: 0, count: 0 };
  });

  let fixedAnnual = 0;
  let marketingAnnual = 0;
  let fixedComponentAnnual = 0;
  let variableOverheadsAnnual = 0;
  let totalVariableRevenuePercent = 0;
  let activeItemsCount = 0;
  let disabledItemsCount = 0;
  let activeStaffItemsCount = 0;

  const computedItems = rawItems.map((item) => {
    const section = item.section === 'marketing' ? 'marketing' : 'fixed';
    const macroId = OVERHEAD_MACRO_META[item.macroCategory] ? item.macroCategory : (section === 'marketing' ? 'marketing' : 'structure');
    const scaleByWorkers = Boolean(item.scaleByWorkers);
    const effectiveUnits = scaleByWorkers ? effectiveHeadcount : Math.max(0, Number(item.units) || 0);
    const unitCost = Math.max(0, Number(item.unitCost) || 0);
    const occurrences = Math.min(12, Math.max(0, Math.round(Number(item.occurrences) || 0)));
    const startMonth = Math.min(12, Math.max(1, Math.round(Number(item.startMonth) || 1)));
    const revenuePercent = Math.max(0, Number(item.revenuePercent) || 0);
    const enabled = item.enabled !== false;

    const sectionMultiplier = section === 'marketing'
      ? Math.max(0, 1 + marketingPctDelta / 100)
      : Math.max(0, 1 + fixedPctDelta / 100);

    const fixedRawAnnual = Math.round(effectiveUnits * unitCost * occurrences * sectionMultiplier * 100) / 100;
    const variableRawAnnual = Math.round(annualRevenue * (revenuePercent / 100) * 100) / 100;
    const rawAnnual = Math.round((fixedRawAnnual + variableRawAnnual) * 100) / 100;

    const fixedAmount = enabled ? fixedRawAnnual : 0;
    const variableAmount = enabled ? variableRawAnnual : 0;
    const annualAmount = enabled ? rawAnnual : 0;
    const monthlyAvg = annualAmount / 12;

    const monthlyFixedAmounts = Array(12).fill(0);
    const monthlyVarAmounts = Array(12).fill(0);

    if (fixedAmount > 0) {
      if (distributionMode === 'linear') {
        const perMonth = fixedAmount / 12;
        for (let m = 0; m < 12; m++) {
          monthlyFixedAmounts[m] = perMonth;
        }
      } else {
        const startIdx = startMonth - 1;
        if (occurrences >= 12) {
          const perMonth = fixedAmount / 12;
          for (let m = 0; m < 12; m++) {
            monthlyFixedAmounts[m] = perMonth;
          }
        } else if (occurrences === 1) {
          monthlyFixedAmounts[startIdx] = fixedAmount;
        } else if (occurrences === 4) {
          const perQuarter = fixedAmount / 4;
          for (let q = 0; q < 4; q++) {
            monthlyFixedAmounts[(startIdx + q * 3) % 12] += perQuarter;
          }
        } else if (occurrences > 0) {
          const clampedStart = startIdx + occurrences > 12 ? 12 - occurrences : startIdx;
          const perOcc = fixedAmount / occurrences;
          for (let k = 0; k < occurrences; k++) {
            monthlyFixedAmounts[clampedStart + k] += perOcc;
          }
        }
      }
    }

    if (variableAmount > 0) {
      if (distributionMode === 'scheduled' && annualRevenue > 0) {
        let runningVar = 0;
        let lastActiveMonth = -1;
        for (let m = 0; m < 12; m++) {
          if (monthlyRevenues[m] > 0) lastActiveMonth = m;
          const val = Math.round(monthlyRevenues[m] * (revenuePercent / 100) * 100) / 100;
          monthlyVarAmounts[m] = val;
          runningVar += val;
        }
        const diff = Math.round((variableAmount - runningVar) * 100) / 100;
        if (diff !== 0 && lastActiveMonth >= 0) {
          monthlyVarAmounts[lastActiveMonth] = Math.round((monthlyVarAmounts[lastActiveMonth] + diff) * 100) / 100;
        }
      } else {
        const perMonth = variableAmount / 12;
        for (let m = 0; m < 12; m++) {
          monthlyVarAmounts[m] = perMonth;
        }
      }
    }

    const monthlyAmounts = Array(12).fill(0).map((_, m) => monthlyFixedAmounts[m] + monthlyVarAmounts[m]);

    const defaultPaymentMode = macroId === 'staff' ? 'salary_10_16' : (macroId === 'utilities' ? 'rid_sdd' : 'd30');
    const paymentMode = Object.prototype.hasOwnProperty.call(OVERHEAD_PAYMENT_OFFSETS, item.paymentMode)
      ? item.paymentMode
      : defaultPaymentMode;
    const paymentMonthOffset = OVERHEAD_PAYMENT_OFFSETS[paymentMode] ?? 1;

    const monthlyCashOut = Array(12).fill(0);
    let nextYearCashOut = 0;
    if (enabled && annualAmount > 0) {
      for (let m = 0; m < 12; m++) {
        const val = monthlyAmounts[m];
        if (val <= 0) continue;
        const targetM = m + paymentMonthOffset;
        if (targetM < 12) {
          monthlyCashOut[targetM] += val;
          totalMonthlyOverheadsCashOut[targetM] += val;
        } else {
          nextYearCashOut += val;
          overheadsPayablesYearEnd += val;
        }
      }
    }

    if (enabled) {
      activeItemsCount++;
      fixedComponentAnnual += fixedAmount;
      variableOverheadsAnnual += variableAmount;
      totalVariableRevenuePercent += revenuePercent;

      if (section === 'marketing') {
        marketingAnnual += annualAmount;
      } else {
        fixedAnnual += annualAmount;
      }
      if (macroId === 'staff' && annualAmount > 0) {
        activeStaffItemsCount += Math.round(effectiveUnits);
      }
      macroMap[macroId].amount += annualAmount;
      macroMap[macroId].count += 1;

      for (let m = 0; m < 12; m++) {
        monthlyVariablePart[m] += monthlyVarAmounts[m];
        if (section === 'marketing') {
          monthlyMarketing[m] += monthlyAmounts[m];
          monthlyMarketingFixedPart[m] += monthlyFixedAmounts[m];
        } else {
          monthlyFixed[m] += monthlyAmounts[m];
          monthlyFixedPart[m] += monthlyFixedAmounts[m];
        }
      }
    } else {
      disabledItemsCount++;
    }

    return {
      ...item,
      section,
      macroCategory: macroId,
      scaleByWorkers,
      effectiveUnits,
      unitCost,
      occurrences,
      startMonth,
      revenuePercent,
      enabled,
      fixedRawAnnual,
      variableRawAnnual,
      fixedAmount,
      variableAmount,
      rawAnnual,
      annualAmount,
      monthlyAvg,
      monthlyAmounts,
      paymentMode,
      paymentMonthOffset,
      monthlyCashOut,
      nextYearCashOut: Math.round(nextYearCashOut * 100) / 100
    };
  });

  fixedAnnual = Math.round(fixedAnnual * 100) / 100;
  marketingAnnual = Math.round(marketingAnnual * 100) / 100;
  fixedComponentAnnual = Math.round(fixedComponentAnnual * 100) / 100;
  variableOverheadsAnnual = Math.round(variableOverheadsAnnual * 100) / 100;
  totalVariableRevenuePercent = Math.round(totalVariableRevenuePercent * 1000) / 1000;
  const totalOverheadsAnnual = Math.round((fixedAnnual + marketingAnnual) * 100) / 100;
  const totalOverheadsMonthlyAvg = totalOverheadsAnnual / 12;

  const byMacroCategory = Object.values(macroMap)
    .map((m) => ({
      ...m,
      amount: Math.round(m.amount * 100) / 100,
      sharePercent: totalOverheadsAnnual > 0 ? (m.amount / totalOverheadsAnnual) * 100 : 0
    }))
    .filter((m) => m.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  const overheadsIncidencePercent = annualRevenue > 0 ? (totalOverheadsAnnual / annualRevenue) * 100 : 0;
  const companyEbitda = operationalMol - totalOverheadsAnnual;
  const companyEbitdaPercent = annualRevenue > 0 ? (companyEbitda / annualRevenue) * 100 : 0;

  const ebit = companyEbitda - amortizationAnnual;
  const estimatedTaxes = ebit > 0 ? ebit * (taxRatePercent / 100) : 0;
  const estimatedNetIncome = ebit - estimatedTaxes;
  const netIncomePercent = annualRevenue > 0 ? (estimatedNetIncome / annualRevenue) * 100 : 0;

  // Break-Even Point Aziendale esatto (considerando costi variabili in % del fatturato)
  const netContributionMarginPercent = operationalMolPercent - totalVariableRevenuePercent;
  const breakEvenRevenue = netContributionMarginPercent > 0
    ? fixedComponentAnnual / (netContributionMarginPercent / 100)
    : null;
  const safetyMarginEuro = breakEvenRevenue !== null ? annualRevenue - breakEvenRevenue : null;
  const safetyMarginPercent = (annualRevenue > 0 && breakEvenRevenue !== null)
    ? ((annualRevenue - breakEvenRevenue) / annualRevenue) * 100
    : null;
  const overheadCoverageRatio = totalOverheadsAnnual > 0
    ? operationalMol / totalOverheadsAnnual
    : null;

  // Conteggio commesse/mezzi/autisti attivi nell'esercizio (escludendo sempre commesse congelate)
  const rolloverPreviousYearBudget = year > 2026;
  const activeProjectsList = (projects || []).filter((p) => {
    if (!p || isFrozenProject(p)) return false;
    for (let m = 0; m < 12; m++) {
      if (isProjectActiveInMonth(p, m, year, { rolloverPreviousYearBudget })) return true;
    }
    return false;
  });

  const activeProjectsInYear = activeProjectsList.length;
  const uniqueVehicleIds = new Set();
  let estimatedDriversCount = 0;

  activeProjectsList.forEach((p) => {
    if (p.vehicleId) {
      uniqueVehicleIds.add(p.vehicleId);
    }
    if ((p.managementType || 'D') === 'D') {
      estimatedDriversCount += p.driverShiftType === '2_turni' ? 2 : 1;
    }
  });

  const uniqueVehiclesCount = uniqueVehicleIds.size;
  const suggestedHeadcount = estimatedDriversCount + activeStaffItemsCount;
  const activeKmInYear = Number(budgetData?.activeKmInYear) || 0;

  const overheadPerProjectMonthly = activeProjectsInYear > 0 ? totalOverheadsMonthlyAvg / activeProjectsInYear : 0;
  const overheadPerVehicleMonthly = uniqueVehiclesCount > 0 ? totalOverheadsMonthlyAvg / uniqueVehiclesCount : 0;
  const overheadPerKm = activeKmInYear > 0 ? totalOverheadsAnnual / activeKmInYear : 0;

  // Serie mensile integrata (12 mesi) con saldo cassa & fabbisogno post-costi generali
  let cumulativeEbitda = 0;
  let runningCashAfterOverheads = Number(budgetData?.initialCashBalance ?? 0);
  let peakFinancingAfterOverheads = 0;
  const monthlySeries = (budgetData?.monthlyCashFlow || []).map((row, m) => {
    const mRev = (Number(row.revenue) || 0) * revenueFactor;
    const mOpCost = Number(row.cost) || 0;
    const mOpMol = mRev - mOpCost;
    const mFixed = Math.round((monthlyFixed[m] || 0) * 100) / 100;
    const mMarketing = Math.round((monthlyMarketing[m] || 0) * 100) / 100;
    const mFixedComp = Math.round((monthlyFixedPart[m] || 0) * 100) / 100;
    const mMktFixedComp = Math.round((monthlyMarketingFixedPart[m] || 0) * 100) / 100;
    const mVariable = Math.round((monthlyVariablePart[m] || 0) * 100) / 100;
    const mOverheads = Math.round((mFixed + mMarketing) * 100) / 100;
    const mOverheadsCashOut = Math.round((totalMonthlyOverheadsCashOut[m] || 0) * 100) / 100;
    const mCompanyEbitda = mOpMol - mOverheads;
    cumulativeEbitda += mCompanyEbitda;

    const mOpeningCash = Number(row.openingCash) || 0;
    const mCashIn = Number(row.cashIn) || 0;
    const mCashOut = Number(row.cashOut) || 0;
    const mNetCashFlow = Number(row.netCashFlow) || 0;
    const mClosingCash = Number(row.closingCash) || 0;
    const mGap = Number(row.workingCapitalGap) || 0;

    runningCashAfterOverheads = Math.round((runningCashAfterOverheads + mNetCashFlow - mOverheadsCashOut) * 100) / 100;
    const mGapAfterOverheads = runningCashAfterOverheads < 0 ? Math.abs(runningCashAfterOverheads) : 0;
    if (mGapAfterOverheads > peakFinancingAfterOverheads) {
      peakFinancingAfterOverheads = mGapAfterOverheads;
    }

    return {
      monthIndex: m,
      monthName: row.monthName || MONTH_NAMES[m],
      shortName: row.shortName || MONTH_SHORT_NAMES[m],
      revenue: mRev,
      operationalCost: mOpCost,
      operationalMol: mOpMol,
      fixedOverheads: mFixed,
      marketingOverheads: mMarketing,
      fixedComponentOverheads: mFixedComp,
      marketingFixedOverheads: mMktFixedComp,
      variableOverheads: mVariable,
      totalOverheads: mOverheads,
      overheadsCashOut: mOverheadsCashOut,
      companyEbitda: mCompanyEbitda,
      cumulativeEbitda,
      openingCash: mOpeningCash,
      cashIn: mCashIn,
      cashOut: mCashOut,
      netCashFlow: mNetCashFlow,
      closingCash: mClosingCash,
      workingCapitalGap: mGap,
      closingCashAfterOverheads: runningCashAfterOverheads,
      workingCapitalGapAfterOverheads: mGapAfterOverheads
    };
  });

  const overheadsCashOutAnnual = Math.round(totalMonthlyOverheadsCashOut.reduce((a, b) => a + b, 0) * 100) / 100;
  overheadsPayablesYearEnd = Math.round((totalOverheadsAnnual - overheadsCashOutAnnual) * 100) / 100;
  const operationalFinalCash = Number(budgetData?.finalCashBalance) || 0;
  const netFinalCashAfterOverheads = Math.round((operationalFinalCash - overheadsCashOutAnnual) * 100) / 100;

  return {
    year,
    distributionMode,
    effectiveHeadcount,
    headcountBase,
    taxRatePercent,
    amortizationAnnual,
    items: computedItems,
    activeItemsCount,
    disabledItemsCount,
    fixedAnnual,
    marketingAnnual,
    fixedComponentAnnual,
    variableOverheadsAnnual,
    totalVariableRevenuePercent,
    netContributionMarginPercent,
    totalOverheadsAnnual,
    totalOverheadsMonthlyAvg,
    byMacroCategory,
    // Conto Economico Aziendale Integrato
    annualRevenue,
    baseAnnualRevenue,
    annualOperationalCost,
    operationalMol,
    operationalMolPercent,
    overheadsIncidencePercent,
    companyEbitda,
    companyEbitdaPercent,
    ebit,
    estimatedTaxes,
    estimatedNetIncome,
    netIncomePercent,
    // Break-Even & Unit Economics
    breakEvenRevenue,
    safetyMarginEuro,
    safetyMarginPercent,
    overheadCoverageRatio,
    activeProjectsInYear,
    uniqueVehiclesCount,
    estimatedDriversCount,
    activeStaffItemsCount,
    suggestedHeadcount,
    activeKmInYear,
    overheadPerProjectMonthly,
    overheadPerVehicleMonthly,
    overheadPerKm,
    // Serie Mensile
    monthlySeries,
    // Impatto Cassa
    overheadsCashOutAnnual,
    overheadsPayablesYearEnd,
    operationalFinalCash,
    netFinalCashAfterOverheads,
    peakFinancingAfterOverheads
  };
};
