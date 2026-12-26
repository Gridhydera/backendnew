const PI = (function () {
  'use strict';
  // equipment: label (form), noun (in sentences), unit (default capacity unit, editable)
  const EQ = {
    // Steam and heat transfer
    boiler: { g: 'Steam and heat transfer', label: 'Steam boiler (fire-tube)', noun: 'steam boiler', unit: 'TPH' },
    wtboiler: { g: 'Steam and heat transfer', label: 'Water-tube boiler', noun: 'water-tube boiler', unit: 'TPH' },
    steamgen: { g: 'Steam and heat transfer', label: 'Coil-type steam generator', noun: 'steam generator', unit: 'kg/hr' },
    tfh: { g: 'Steam and heat transfer', label: 'Thermic fluid heater', noun: 'thermic fluid heater', unit: 'lakh kcal/hr' },
    hotwater: { g: 'Steam and heat transfer', label: 'Hot water generator', noun: 'hot water generator', unit: 'lakh kcal/hr' },
    hag: { g: 'Steam and heat transfer', label: 'Hot air generator', noun: 'hot air generator', unit: 'lakh kcal/hr' },
    // Furnaces and metal heating
    reheat: { g: 'Furnaces and metal heating', label: 'Reheating furnace', noun: 'reheating furnace', unit: 'TPH' },
    forgefurnace: { g: 'Furnaces and metal heating', label: 'Forging furnace', noun: 'forging furnace', unit: 'TPH' },
    htfurnace: { g: 'Furnaces and metal heating', label: 'Heat-treatment furnace (hardening, annealing, tempering)', noun: 'heat-treatment furnace', unit: 'kg/batch' },
    bogie: { g: 'Furnaces and metal heating', label: 'Bogie hearth furnace', noun: 'bogie hearth furnace', unit: 'tonne' },
    meltfurnace: { g: 'Furnaces and metal heating', label: 'Melting furnace', noun: 'melting furnace', unit: 'kg/hr' },
    crucible: { g: 'Furnaces and metal heating', label: 'Crucible furnace', noun: 'crucible furnace', unit: 'kg' },
    rotaryfurnace: { g: 'Furnaces and metal heating', label: 'Rotary furnace', noun: 'rotary furnace', unit: 'tonne' },
    holdfurnace: { g: 'Furnaces and metal heating', label: 'Holding furnace', noun: 'holding furnace', unit: 'tonne' },
    kettle: { g: 'Furnaces and metal heating', label: 'Zinc kettle furnace', noun: 'zinc kettle furnace', unit: 'tonne' },
    ladle: { g: 'Furnaces and metal heating', label: 'Ladle preheater', noun: 'ladle preheater', unit: 'tonne' },
    billetheater: { g: 'Furnaces and metal heating', label: 'Billet heater', noun: 'billet heater', unit: 'TPH' },
    // Kilns, dryers and glass
    dryerdrum: { g: 'Kilns, dryers and glass', label: 'Asphalt dryer drum burner', noun: 'dryer drum', unit: 'TPH' },
    kiln: { g: 'Kilns, dryers and glass', label: 'Kiln (tunnel, roller or shuttle)', noun: 'kiln', unit: 'TPD' },
    rotarykiln: { g: 'Kilns, dryers and glass', label: 'Rotary kiln', noun: 'rotary kiln', unit: 'TPD' },
    dryer: { g: 'Kilns, dryers and glass', label: 'Dryer (tray, tunnel or belt)', noun: 'dryer', unit: 'lakh kcal/hr' },
    rotarydryer: { g: 'Kilns, dryers and glass', label: 'Rotary dryer', noun: 'rotary dryer', unit: 'TPH' },
    spraydryer: { g: 'Kilns, dryers and glass', label: 'Spray dryer', noun: 'spray dryer', unit: 'kg/hr' },
    glassmelt: { g: 'Kilns, dryers and glass', label: 'Glass melting furnace', noun: 'glass melting furnace', unit: 'TPD' },
    lehr: { g: 'Kilns, dryers and glass', label: 'Annealing lehr', noun: 'annealing lehr', unit: 'TPD' },
    // Ovens and process heating
    oven: { g: 'Ovens and process heating', label: 'Batch oven', noun: 'oven', unit: 'lakh kcal/hr' },
    tunneloven: { g: 'Ovens and process heating', label: 'Tunnel oven', noun: 'tunnel oven', unit: 'lakh kcal/hr' },
    curingoven: { g: 'Ovens and process heating', label: 'Curing / paint baking oven', noun: 'curing oven', unit: 'lakh kcal/hr' },
    dryoven: { g: 'Ovens and process heating', label: 'Drying oven', noun: 'drying oven', unit: 'lakh kcal/hr' },
    fryer: { g: 'Ovens and process heating', label: 'Continuous fryer', noun: 'continuous fryer', unit: 'kg/hr' },
    stenter: { g: 'Ovens and process heating', label: 'Stenter', noun: 'stenter', unit: 'lakh kcal/hr' },
    singeing: { g: 'Ovens and process heating', label: 'Singeing machine', noun: 'singeing machine', unit: 'm/min' },
    reactor: { g: 'Ovens and process heating', label: 'Reactor heating', noun: 'reactor heating system', unit: 'lakh kcal/hr' },
    pretreat: { g: 'Ovens and process heating', label: 'Pre-treatment tank heating', noun: 'pre-treatment tank heating system', unit: 'kW' },
    tankheat: { g: 'Ovens and process heating', label: 'Tank / bath heating', noun: 'tank heating system', unit: 'kW' },
    bitumen: { g: 'Ovens and process heating', label: 'Bitumen heater / decanter', noun: 'bitumen heater', unit: 'kL' },
    incinerator: { g: 'Ovens and process heating', label: 'Incinerator / thermal oxidiser', noun: 'incinerator', unit: 'kg/hr' },
    other: { g: 'Other', label: 'Other equipment (type it)', noun: '', unit: '' },
  };
  const GROUPS = ['Steam and heat transfer', 'Furnaces and metal heating', 'Kilns, dryers and glass', 'Ovens and process heating'];

  // where: opens the Introduction sentence; process: what the burner governs; control: what LPG holds in a narrow band;
  // place: "at its ___"; bullets: industry benefits added to Section 4; remote: availability card wording.
  const IND = {
    asphalt: { label: 'Asphalt / hot mix plant', place: 'asphalt plant', eq: ['dryerdrum', 'tfh', 'bitumen'],
      where: 'In asphalt production', process: 'burner performance governs both mix quality and fuel cost.', control: 'mix temperature',
      bullets: ['Uniform drum temperature and precise temperature control, giving consistent mix quality batch to batch.'], remote: 'including remote highway project locations' },
    galvanizing: { label: 'Hot-dip galvanizing', place: 'galvanizing plant', eq: ['kettle', 'pretreat', 'dryoven'],
      where: 'In hot-dip galvanizing', process: 'the kettle burners decide how evenly the molten zinc is held at bath temperature, and with it zinc consumption, dross formation and kettle life.', control: 'bath temperature',
      bullets: ['Even heat input along the kettle walls, avoiding the local hot spots that shorten kettle life and raise dross formation.', 'Steady bath temperature through each dipping cycle, for a consistent coating.'] },
    pharma: { label: 'Pharmaceuticals & bulk drugs', place: 'pharmaceutical plant', eq: ['boiler', 'tfh', 'dryer'],
      where: 'In pharmaceutical and bulk-drug manufacturing', process: 'boilers and thermic fluid heaters supply the steam and process heat that reactors, dryers and utilities depend on, often next to areas where cleanliness is closely audited.', control: 'steam pressure and process temperature',
      bullets: ['No oil smoke, soot or fuel spillage near process and utility areas, which keeps housekeeping simple for audits.', 'Steady steam pressure and process temperature for reactors, dryers and HVAC.'] },
    food: { label: 'Food processing', place: 'food processing plant', eq: ['boiler', 'fryer', 'oven', 'dryer'],
      where: 'In food processing', process: 'fryers, ovens and dryers need even, controllable heat, and anything that burns close to the product must burn clean.', control: 'product temperature',
      bullets: ['No soot or oil odour near food-handling areas.', 'Even fryer, oven and dryer temperatures, for consistent product quality.'] },
    bakery: { label: 'Bakery & biscuits', place: 'bakery', eq: ['tunneloven', 'oven', 'boiler'],
      where: 'In biscuit and bakery production', process: 'tunnel ovens need even heat along their full length so that every batch bakes the same way.', control: 'oven zone temperatures',
      bullets: ['Even heat in every oven zone, for a uniform bake and colour.', 'Clean combustion with no oil odour near the product.'] },
    dairy: { label: 'Dairy', place: 'dairy plant', eq: ['boiler', 'spraydryer'],
      where: 'In dairy processing', process: 'boilers supply steam for pasteurisation, evaporation and cleaning-in-place, and spray dryers need a steady supply of clean hot air.', control: 'steam pressure and air temperature',
      bullets: ['Steady steam supply for pasteurisation, evaporation and CIP.', 'Clean, sulphur-free combustion for dryer air heating.'] },
    edibleoil: { label: 'Edible oil refinery / solvent extraction', place: 'refinery', eq: ['tfh', 'boiler'],
      where: 'In edible oil refining and solvent extraction', process: 'thermic fluid heaters and boilers must hold steady temperatures for bleaching, deodorisation and desolventising.', control: 'thermic fluid temperature',
      bullets: ['Steady thermic fluid and steam temperatures for deodorisation and desolventising.', 'Clean heater coils, with no soot build-up eroding heat transfer over time.'] },
    textile: { label: 'Textiles, dyeing & processing', place: 'textile processing unit', eq: ['boiler', 'tfh', 'stenter'],
      where: 'In textile dyeing and processing', process: 'boilers and thermic fluid heaters feed dyeing and finishing, and stenters need even hot air across the full fabric width.', control: 'stenter and dye-bath temperatures',
      bullets: ['Even stenter temperature across the fabric width, for a consistent finish.', 'Steady steam and thermic fluid supply for dyeing and finishing ranges.'] },
    chemical: { label: 'Chemicals, dyes & paints', place: 'chemical plant', eq: ['tfh', 'boiler', 'reactor'],
      where: 'In chemical, dye and paint manufacturing', process: 'reactors and distillation units depend on thermic fluid heaters and boilers that hold process temperature closely.', control: 'process temperature',
      bullets: ['Close control of reactor and distillation temperatures.', 'Clean heater coils and flue passages, for steady heat transfer.'] },
    coating: { label: 'Powder coating & paint shops', place: 'coating shop', eq: ['curingoven', 'hotwater'],
      where: 'In powder coating and paint finishing', process: 'curing ovens need a uniform air temperature so that every part cures the same way.', control: 'oven air temperature',
      bullets: ['Uniform oven temperature, for a consistent cure and finish.', 'No oil smoke or soot that can mark finished parts.'] },
    forging: { label: 'Forging & heat treatment', place: 'forge', eq: ['forgefurnace', 'htfurnace'],
      where: 'In forging and heat treatment', process: 'furnaces must bring every charge to temperature evenly and repeatably.', control: 'furnace temperature',
      bullets: ['Uniform, repeatable furnace temperature from charge to charge.', 'Sulphur-free furnace atmosphere, with no oil soot on the stock.'] },
    foundry: { label: 'Foundry', place: 'foundry', eq: ['meltfurnace', 'ladle'],
      where: 'In foundry operations', process: 'melting furnaces and ladle preheaters need fast, controllable heat to keep melting and pouring on schedule.', control: 'melt temperature',
      bullets: ['Fast, controllable heat for melting and ladle preheating.', 'Sulphur-free combustion, with no oil soot around the melt shop.'] },
    rerolling: { label: 'Steel re-rolling mill', place: 'rolling mill', eq: ['reheat'],
      where: 'In steel re-rolling', process: 'the reheating furnace sets both the rolling rate and the fuel bill, so billets must reach temperature evenly and on time.', control: 'billet temperature',
      bullets: ['Even billet heating, for smoother rolling.', 'Sulphur-free furnace atmosphere, with no oil soot.'] },
    aluminium: { label: 'Aluminium & non-ferrous', place: 'plant', eq: ['meltfurnace', 'holdfurnace', 'billetheater'],
      where: 'In aluminium and non-ferrous metal processing', process: 'melting and holding furnaces and billet heaters need steady, clean heat to protect metal quality.', control: 'metal temperature',
      bullets: ['Steady melting and holding temperatures.', 'Clean, sulphur-free combustion, with no oil soot near the metal.'] },
    ceramics: { label: 'Ceramics, tiles & sanitaryware', place: 'plant', eq: ['kiln', 'spraydryer'],
      where: 'In ceramics, tiles and sanitaryware', process: 'kilns and spray dryers need a clean, controllable flame for consistent firing and colour.', control: 'kiln temperature profile',
      bullets: ['Clean, sulphur-free flame, for consistent firing and colour.', 'Close control of the kiln temperature profile.'] },
    glass: { label: 'Glass', place: 'glass plant', eq: ['glassmelt', 'lehr'],
      where: 'In glass manufacturing', process: 'melting furnaces and annealing lehrs must hold steady temperatures, and fuel quality shows directly in the glass.', control: 'furnace and lehr temperatures',
      bullets: ['Steady melting and annealing temperatures.', 'Sulphur-free combustion, with no oil soot in the furnace.'] },
    rubber: { label: 'Rubber & tyre', place: 'plant', eq: ['boiler'],
      where: 'In rubber and tyre manufacturing', process: 'boilers supply the steam for curing presses and autoclaves, so steady pressure matters for every cure.', control: 'steam pressure',
      bullets: ['Steady steam pressure for curing presses and autoclaves.', 'Clean boiler tubes, with no soot build-up between cleanings.'] },
    paper: { label: 'Paper & corrugated packaging', place: 'plant', eq: ['boiler'],
      where: 'In paper and corrugated packaging', process: 'boilers supply steam to corrugators and dryer cylinders, where steady pressure keeps the line running at speed.', control: 'steam pressure',
      bullets: ['Steady steam pressure for corrugators and dryer cylinders.', 'Clean boiler tubes, with no soot build-up between cleanings.'] },
    distillery: { label: 'Distillery & brewery', place: 'plant', eq: ['boiler'],
      where: 'In distilling and brewing', process: 'boilers supply the steam for mashing, distillation and cleaning.', control: 'steam pressure',
      bullets: ['Steady steam supply for mashing, distillation and cleaning.', 'Clean combustion near food-grade process areas.'] },
    hospitality: { label: 'Hotels, hospitals & laundries', place: 'facility', eq: ['boiler', 'hotwater'],
      where: 'In hotels, hospitals and laundries', process: 'boilers and hot water generators run close to occupied buildings, so clean, quiet and reliable heat matters as much as cost.', control: 'steam pressure and water temperature',
      bullets: ['No oil smoke or odour near occupied buildings.', 'Reliable steam and hot water, with instant start-up.'] },
    agro: { label: 'Agro processing (rice, spices, tea, seeds)', place: 'processing plant', eq: ['dryer', 'boiler'],
      where: 'In agro processing', process: 'dryers and parboiling boilers must hold steady temperatures so that grain, spice, tea or seed dries evenly without scorching.', control: 'drying air temperature',
      bullets: ['Even drying air temperature, without scorching.', 'Clean combustion with no oil smoke near the produce.'] },
    plastics: { label: 'Plastics & PVC', place: 'plant', eq: ['tfh'],
      where: 'In plastics and PVC processing', process: 'thermic fluid heaters supply the process heat for moulding, extrusion and compounding.', control: 'thermic fluid temperature',
      bullets: ['Steady thermic fluid temperature for moulding and extrusion.', 'Clean heater coils, for steady heat transfer.'] },
    other: { label: 'Other industry (type it)', place: 'plant', eq: ['boiler', 'tfh', 'hotwater', 'oven', 'dryer', 'meltfurnace', 'kiln'],
      where: 'In industrial heating', process: 'burner performance governs both product quality and fuel cost.', control: 'process temperature',
      bullets: ['Precise temperature control, for consistent output.', 'Clean combustion with no oil smoke around the plant.'] },
  };

  const num = (v) => { if (v === '' || v === null || v === undefined) return null; const x = Number(String(v).replace(/,/g, '')); return isFinite(x) ? x : null; };
  const NUMW = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
  const numW = (n) => NUMW[n] !== undefined ? NUMW[n] : String(n);
  const aan = (w) => /^(8|11|18|[aeiou])/i.test(w) ? 'an' : 'a';
  const trim2 = (x) => String(Math.round(x * 100) / 100);
  const titleCase = (s) => s.replace(/\b([a-z])/g, (m) => m.toUpperCase());
  const pluralOf = (n) => /(s|sh|ch|x)$/.test(n) ? n + 'es' : n + 's';
  // Equipment items on the proposal; old single-equipment inputs are read as one item.
  function items(inp) {
    const indKey = IND[inp.industry] ? inp.industry : 'asphalt';
    const list = Array.isArray(inp.items) ? inp.items.filter(it => it && it.eq && (it.eq !== 'other' || (it.other || '').trim()))
      : [{ eq: inp.equipment, other: inp.equipmentOther, qty: 1, cap: inp.capacity, unit: inp.capUnit, make: inp.make }];
    return list.map(it => {
      const key = EQ[it.eq] ? it.eq : IND[indKey].eq[0]; const e = EQ[key];
      const noun = key === 'other' ? ((it.other || '').trim().toLowerCase() || 'heating equipment') : e.noun;
      const qty = Math.max(1, Math.round(num(it.qty) || 1)); const cap = num(it.cap);
      return { key, eq: e, noun, plural: pluralOf(noun), qty, cap: cap > 0 ? cap : null, unit: (String(it.unit || '').trim() || e.unit || '').trim(), make: String(it.make || '').trim(), lpd: num(it.lpd) };
    });
  }
  function core(it) { return `${it.cap ? trim2(it.cap) + (it.unit ? ' ' + it.unit : '') + ' ' : ''}${it.make ? it.make + ' ' : ''}${it.qty > 1 ? it.plural : it.noun}`; }
  const joinAnd = (a) => a.length <= 1 ? (a[0] || '') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
  function profile(inp) {
    const indKey = IND[inp.industry] ? inp.industry : 'asphalt';
    const ind = IND[indKey];
    let its = items(inp); const none = its.length === 0;
    // Asphalt always has a dryer drum; with nothing entered it is assumed, without capacity or make.
    const first = none ? (indKey === 'asphalt' ? { key: 'dryerdrum', eq: EQ.dryerdrum, noun: 'dryer drum', plural: 'dryer drums', qty: 1, cap: null, unit: 'TPH', make: '', lpd: null } : null) : its[0];
    const single = !!first && (none || (its.length === 1 && first.qty === 1));
    const industryName = indKey === 'other' ? ((inp.industryOther || '').trim() || 'industrial') : ind.label;
    const place = indKey === 'other' && (inp.industryOther || '').trim() ? `${inp.industryOther.trim().toLowerCase()} plant` : ind.place;
    const generic = 'process heating equipment';
    const listArt = none ? generic : joinAnd(its.map(it => it.qty > 1 ? `${numW(it.qty)} ${core(it)}` : `${aan(core(it))} ${core(it)}`));
    const listBare = none ? generic : joinAnd(its.map(it => it.qty > 1 ? `${numW(it.qty)} ${core(it)}` : core(it)));
    const distinct = [...new Set(its.map(it => it.qty > 1 ? it.plural : it.noun))];
    const title = none ? 'Process Heating Equipment' : distinct.length <= 2 ? distinct.map(titleCase).join(' and ') : 'Process Heating Equipment';
    const noun = first ? first.noun : 'heating equipment';
    return { indKey, ind, items: its, none, first, single, eqKey: first ? first.key : 'other', eq: first ? first.eq : EQ.other, noun, industryName, place, listArt, listBare, title,
      runObj: single ? `the ${noun}` : none ? 'the plant’s heating equipment' : 'the listed equipment', thing: single ? noun : 'equipment', isAsphalt: indKey === 'asphalt',
      totalUnits: its.reduce((a, it) => a + it.qty, 0) };
  }
  return { EQ, IND, GROUPS, items, profile, titleCase, numW };
})();
if (typeof module !== 'undefined') module.exports = PI;



/* Proposal engine: settings, fuel data and every calculation used in the proposal.
   Mirrors the operating-cost sheets (price + transport, x L/hr, +1% maintenance,
   + pre-heating) against LPG (HPCL price - discount, x kg/hr). */
const PE = (function () {
  'use strict';

  // ---------- default settings (editable in the page, stored in db) ----------
  const DEFAULT_SETTINGS = {
    months: 19,              // comparison window, latest N months
    customerPriceMonths: 2,  // months shown in the customer-price table
    transport: 2.36,         // Rs/L incl. GST, all liquid fuels
    maintPct: 1,             // % of fuel cost, all liquid fuels
    preheat: { FO: 2, LDO: 0, HSD: 0, TYRE: 2 },   // Rs per litre fired
    factor: { FO: 0.60, LDO: 0.68, HSD: 0.65, TYRE: 0.50 }, // kg LPG per litre
    discount: 12,            // Rs/kg off HPCL price (default for new proposals)
    installDays: 45,
    gwpCH4: 28, gwpN2O: 265,
  };

  // Fixed fuel facts (Table 1 of the proposals) and emission factors.
  // Gas/diesel oil factors (per litre) are the ones used in the SLMI and KNR proposals.
  // Furnace oil uses IPCC 2006 residual fuel oil defaults (77,400 kg CO2/TJ, 10 kg CH4/TJ,
  // 0.6 kg N2O/TJ, NCV 40.4 TJ/Gg) at Table 1's density of 1.00 kg/L.
  const GAS_DIESEL = { co2: 2.6764920, ch4: 0.00036120, n2o: 0.000021672, label: 'gas/diesel oil' };
  const RESIDUAL = { co2: 3.12696, ch4: 0.000404, n2o: 0.00002424, label: 'residual fuel oil' };
  const LPG_EF = { co2: 2.9816453, ch4: 0.00023626, n2o: 0.000004725 };

  const FUELS = {
    FO:   { code: 'FO', title: 'Furnace Oil', word: 'furnace oil', Word: 'Furnace oil', abbr: 'FO', priceKey: 'FO',
            sulphur: '4.5%', sulphurLow: 4.5, eff: 78, ncv: '9,000', density: '1.00', ef: RESIDUAL },
    LDO:  { code: 'LDO', title: 'Light Diesel Oil', word: 'LDO', Word: 'LDO', abbr: 'LDO', priceKey: 'LDO',
            sulphur: '1.8%', sulphurLow: 1.8, eff: 85, ncv: '10,000', density: '0.87', ef: GAS_DIESEL },
    HSD:  { code: 'HSD', title: 'High Speed Diesel', word: 'HSD', Word: 'HSD', abbr: 'HSD', priceKey: 'HSD',
            sulphur: '0.05%', sulphurLow: 0.05, eff: 85, ncv: '10,200', density: '0.82', ef: GAS_DIESEL },
    TYRE: { code: 'TYRE', title: 'Tyre Oil (LDO)', word: 'tyre oil', Word: 'Tyre oil', abbr: 'Tyre oil', priceKey: 'FO',
            sulphur: '1 – 1.5%', sulphurLow: 1.0, eff: 78, ncv: 'Variable', density: '0.90 – 0.95', ef: GAS_DIESEL },
  };

  // HPCL prices before GST. FO, LDO and LPG from the SLMI / KNR comparison sheets.
  const DEFAULT_PRICES = [
    ['2026-09', 73.30, 109.08, null, 133.63], ['2026-08', 68.48, 107.30, null, 133.14],
    ['2026-07', 60.08, 84.17, null, 142.33], ['2026-06', 79.94, 105.55, null, 150.18],
    ['2026-05', 77.65, 115.35, null, 147.86], ['2026-04', 83.33, 155.30, null, 103.52],
    ['2026-03', 56.142, 74.70, null, 88.87], ['2026-02', 46.37, 59.22, null, 87.49],
    ['2026-01', 41.08, 56.61, null, 85.30], ['2025-12', 40.90, 61.20, null, 80.35],
    ['2025-11', 43.961, 62.44, null, 80.80], ['2025-10', 47.10, 62.26, null, 81.07],
    ['2025-09', 47.75, 58.715, null, 80.35], ['2025-08', 48.17, 62.085, null, 82.58],
    ['2025-07', 50.33, 62.09, null, 84.14], ['2025-06', 49.10, 56.90, null, 86.69],
    ['2025-05', 47.16, 57.03, null, 87.82], ['2025-04', 48.93, 59.27, null, 88.56],
    ['2025-03', 52.84, 63.08, null, 90.52],
  ].map(([month, FO, LDO, HSD, LPG]) => ({ month, date: month + '-01', FO, LDO, HSD, LPG }));

  // Standard BOQ (KNR V2.0, 16 items; subtotal 76,15,298).
  const BOQ = [
    ['TBR FGR 16 A.C.250 burner with adjustable flame geometry, flue gas recirculation, 500–10,000 kW, 1:8 modulation, UV/IR flame detection', '1 No.', 2890102],
    ['Baltur TBG 85 P – 80 LX P two-stage burner with MVDLE 207/5 multi-block gas train, 120–850 kW', '1 No.', 158943],
    ['LOT cylinder manifold for 2 × 425/450 kg cylinders, 25 mm outlet, fire-safe ball valves, EN 1762 hoses, NRVs', '9 Nos.', 258714],
    ['Forced draft ambient air vaporiser, 250 kg/hr, 25 kg/cm² design pressure, with pressure switch and solenoid shut-off', '3 Nos.', 1967235],
    ['Detect Right Controller Pro — addressable multi-channel gas detection panel with TFT display, SMS and email alerts, MODBUS, flameproof hooter', '1 No.', 64443],
    ['Detect Right fixed catalytic gas detectors, PESO/CCOE flameproof, 0–100 LEL', '6 Nos.', 100050],
    ['Scissor lift, 1,000 kg', '1 No.', 230000],
    ['65 mm MS ‘C’ class ERW pipeline to IS 1239 with bends, tees, clamps, supports, welding and painting', '140 m', 490000],
    ['25 mm MS SCH80 seamless pipeline to IS 1239 with socket-welded joints and painting', '70 m', 130200],
    ['65 mm wafer-type butterfly valve, PN 1.6, SG iron disc', '1 No.', 11421],
    ['RS 485 data cabling for gas leak detection system', '140 m', 24920],
    ['1.5 sqmm 2-core armoured copper power cable', '140 m', 23100],
    ['GI perforated cable tray, 60 × 40 mm, 1.60 mm, with cover and supports', '100 m', 84500],
    ['Standard response pendant sprinkler bulbs, 68 °C, UL listed / FM approved', '30 Nos.', 11670],
    ['LPG shed', '150 sqm', 770000],
    ['Installation and commissioning', '{days} days', 400000],
  ];
  const VAPORISER_UNIT = 250, CYL_KG = 425;
  const PIx = (typeof PI !== 'undefined') ? PI : (typeof require !== 'undefined' ? require('./industries.js') : null);
  // BOQ lines: { item, qty, amount (Rs, before GST), gst (18 | 5) }
  const STD_BOQ = () => BOQ.map((r, i) => ({ item: r[0], qty: r[1], amount: r[2], gst: i === 13 ? 5 : 18 }));
  // Common parts for any cylinder-bank conversion, priced at the asphalt BOQ rates; the burner line is left for the user.
  function defaultBoq(inp, cyl, vap, days) {
    const prof = PIx.profile(inp);
    if (prof.isAsphalt) { const manA = Math.max(1, Math.ceil(cyl / 2)); return STD_BOQ().map(r => { r.qty = r.qty.replace('{days}', days);
      if (/^LOT cylinder manifold/i.test(r.item) && manA !== 9) { r.qty = `${manA} No${manA > 1 ? 's' : ''}.`; r.amount = Math.round(258714 / 9 * manA); }
      if (/^Forced draft ambient air vaporiser/i.test(r.item) && vap !== 3) { r.qty = vap > 0 ? `${vap} No${vap > 1 ? 's' : ''}.` : '—'; r.amount = Math.round(1967235 / 3 * vap); }
      return r; }); }
    const man = Math.max(1, Math.ceil(cyl / 2));
    const burnerLines = prof.none ? [{ item: 'LPG burners with complete gas trains for the plant’s heating equipment (make and model as per site survey)', qty: 'Lot', amount: 0, gst: 18 }]
      : prof.items.map(it => ({ item: `LPG burner with complete gas train for the ${it.noun}${it.cap ? ` (${trimNum(it.cap)}${it.unit ? ' ' + it.unit : ''})` : ''} (make and model as per site survey)`, qty: `${it.qty} No${it.qty > 1 ? 's' : ''}.`, amount: 0, gst: 18 }));
    const rows = [
      ...burnerLines,
      { item: 'LOT cylinder manifold for 2 × 425/450 kg cylinders, 25 mm outlet, fire-safe ball valves, EN 1762 hoses, NRVs', qty: `${man} No${man > 1 ? 's' : ''}.`, amount: Math.round(258714 / 9 * man), gst: 18 },
    ];
    if (vap > 0) rows.push({ item: 'Forced draft ambient air vaporiser, 250 kg/hr, 25 kg/cm² design pressure, with pressure switch and solenoid shut-off', qty: `${vap} No${vap > 1 ? 's' : ''}.`, amount: Math.round(1967235 / 3 * vap), gst: 18 });
    rows.push(
      { item: 'Detect Right Controller Pro — addressable multi-channel gas detection panel with TFT display, SMS and email alerts, MODBUS, flameproof hooter', qty: '1 No.', amount: 64443, gst: 18 },
      { item: 'Detect Right fixed catalytic gas detectors, PESO/CCOE flameproof, 0–100 LEL', qty: '4 Nos.', amount: Math.round(100050 / 6 * 4), gst: 18 },
      { item: 'Scissor lift, 1,000 kg', qty: '1 No.', amount: 230000, gst: 18 },
      { item: 'MS ‘C’ class ERW / SCH80 seamless LPG pipeline to IS 1239 with bends, tees, clamps, supports, welding and painting', qty: '— m', amount: 0, gst: 18 },
      { item: 'RS 485 data cabling and armoured power cabling for gas detection, with GI cable tray', qty: 'Lot', amount: 0, gst: 18 },
      { item: 'Standard response pendant sprinkler bulbs, 68 °C, UL listed / FM approved', qty: '— Nos.', amount: 0, gst: 5 },
      { item: 'LPG shed over the cylinder bank', qty: '— sqm', amount: 0, gst: 18 },
      { item: 'Installation and commissioning', qty: `${days} days`, amount: 400000, gst: 18 },
    );
    return rows;
  }
  // ---------- installation sizing from the plant capacity and the LPG draw ----------
  // 1 manifold = 2 x 425 kg cylinders. Connected storage is kept under 8,000 kg (IS 6044 Part 1, no explosives licence).
  // Vaporisers: 250 kg/hr each, duty units for the draw plus one standby. Cylinders: 2 days of LPG for asphalt plants (remote sites), 1.5 days otherwise, in pairs, min 4.
  // Layout (from the Telangana Gas manifold layout drawings): cylinders at 1.4 m pitch in one row up to 10, two rows above that;
  // each row 2.0 m deep plus a 2.0 m vaporiser bay; the area to be provided adds 12 m for the cylinder delivery truck (18 cylinders -> 25 m x 6 m).
  const CYL_PER_MANIFOLD = 2, MAX_STORAGE_KG = 8000, CYL_PITCH_M = 1.4, ROW_DEPTH_M = 2.0, VAP_BAY_M = 2.0, TRUCK_ACCESS_M = 12, KG_LPG_PER_TONNE_MIX = 3.0;
  function sizing(inp, settings) {
    settings = Object.assign({}, DEFAULT_SETTINGS, settings || {});
    const cylKg = Number(settings.cylKg) > 0 ? Number(settings.cylKg) : CYL_KG;
    const vapUnit = Number(settings.vaporiserUnit) > 0 ? Number(settings.vaporiserUnit) : VAPORISER_UNIT;
    const kgPerTonne = Number(settings.kgLpgPerTonneMix) > 0 ? Number(settings.kgLpgPerTonneMix) : KG_LPG_PER_TONNE_MIX;
    const maxStorageKg = Number(settings.maxStorageKg) > 0 ? Number(settings.maxStorageKg) : MAX_STORAGE_KG;
    const prof = PIx.profile(inp);
    const f = (settings.factor || {})[inp.fuel] || 0.6; const h = num(inp.hours), dl = num(inp.dailyL);
    let kgph = h > 0 && dl > 0 ? dl / h * f : 0, basis = 'consumption';
    let capTph = 0;
    if (prof.isAsphalt) { const dd = prof.items.find(it => it.key === 'dryerdrum'); if (dd && num(dd.cap) > 0 && (!dd.unit || /tph|t\/hr|tonne/i.test(dd.unit))) capTph = num(dd.cap); }
    if (!(capTph > 0)) {
      const anyTph = prof.items.find(it => num(it.cap) > 0 && /tph|t\/hr|tonne/i.test(String(it.unit || '')));
      if (anyTph) capTph = num(anyTph.cap);
    }
    if (!(kgph > 0) && capTph > 0) { kgph = capTph * kgPerTonne; basis = 'capacity'; }
    const hrs = h > 0 ? h : (prof.isAsphalt ? 10 : 8);
    const dailyKg = dl > 0 ? dl * f : kgph * hrs;
    const maxCyl = Math.floor(maxStorageKg / cylKg / CYL_PER_MANIFOLD) * CYL_PER_MANIFOLD; // 18
    const storeDays = Number(settings.storeDays) > 0 ? Number(settings.storeDays) : 1.5;
    let vaporisers, cylinders, capped = false, ok = kgph > 0;
    if (!ok) { basis = 'none'; vaporisers = prof.isAsphalt ? 3 : 1; cylinders = prof.isAsphalt ? 18 : 2; }
    else {
      vaporisers = Math.ceil(kgph / vapUnit) + 1;
      let n = Math.ceil(dailyKg * storeDays / cylKg); n = Math.max(4, n + (n % 2)); capped = n > maxCyl; cylinders = Math.min(maxCyl, n);
    }
    const manifolds = Math.ceil(cylinders / CYL_PER_MANIFOLD);
    const rows = cylinders > 10 ? 2 : 1, perRow = Math.ceil(cylinders / rows);
    const L = Math.ceil((perRow * CYL_PITCH_M + 0.4) * 2) / 2, W = rows * ROW_DEPTH_M + (vaporisers > 0 ? VAP_BAY_M : 0);
    const plotL = L + TRUCK_ACCESS_M;
    const storageKg = cylinders * cylKg;
    return { ok, basis, capTph, kgph, dailyKg, hrs, factor: f, cylKg, vaporiserUnit: vapUnit, kgLpgPerTonneMix: kgPerTonne, maxStorageKg, vaporisers, vapCap: vaporisers * vapUnit, cylinders, manifolds, storageKg, capped, maxCyl,
      daysStorage: dailyKg > 0 ? storageKg / dailyKg : 0, storeDays, footprint: { L, W }, plot: { L: plotL, W },
      footprintText: `${trimNum(L, 1)} m × ${trimNum(W, 1)} m`, areaText: `${trimNum(plotL, 1)} m × ${trimNum(W, 1)} m`, areaSqm: Math.round(plotL * W), footprintSqm: Math.round(L * W) };
  }
  function suggestCylinders(inp, dailyKg, settings) { return sizing(inp, settings).cylinders; }
  function suggestVaporisers(inp, kgph, settings) { return sizing(inp, settings).vaporisers; }
  // Indian-system amount in words: "Rupees Eighty-Nine Lakh ... and Fifty-Four Paise only"
  function inWords(amount) {
    const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
    const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
    const two = (n) => n < 20 ? ones[n] : tens[Math.floor(n / 10)] + (n % 10 ? '-' + ones[n % 10] : '');
    const three = (n) => { const h = Math.floor(n / 100), r = n % 100; return [h ? ones[h] + ' Hundred' : '', r ? two(r) : ''].filter(Boolean).join(' '); };
    const r = Math.round(amount * 100); let rupees = Math.floor(r / 100); const paise = r % 100;
    const parts = []; const cr = Math.floor(rupees / 1e7); rupees %= 1e7; const lk = Math.floor(rupees / 1e5); rupees %= 1e5; const th = Math.floor(rupees / 1e3); rupees %= 1e3;
    if (cr) parts.push((cr >= 100 ? three(Math.floor(cr / 100) * 100 + 0).replace(/ $/, '') + (cr % 100 ? ' ' + two(cr % 100) : '') : two(cr)) + ' Crore');
    if (lk) parts.push(two(lk) + ' Lakh'); if (th) parts.push(two(th) + ' Thousand'); if (rupees) parts.push(three(rupees));
    return 'Rupees ' + (parts.join(' ') || 'Zero') + (paise ? ' and ' + two(paise) + ' Paise' : '') + ' only';
  }

  // ---------- formatting ----------
  function inr(n, dp = 2) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    const neg = n < 0; let x = Math.abs(n);
    let s = x.toFixed(dp); let [int, dec] = s.split('.');
    let last3 = int.slice(-3), rest = int.slice(0, -3);
    if (rest) last3 = ',' + last3;
    rest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    return (neg ? '-' : '') + rest + last3 + (dec ? '.' + dec : '');
  }
  const rs = (n, dp = 2) => (n < 0 ? '-₹' + inr(-n, dp) : '₹' + inr(n, dp));
  const lakh = (n) => (n / 1e5).toFixed(2);
  const crore = (n) => (n / 1e7).toFixed(2);
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const mShort = (key) => { const [y, m] = key.split('-'); return MONTHS[+m - 1] + '-' + y.slice(2); };
  const mLong = (key) => { const [y, m] = key.split('-'); return MONTHS_LONG[+m - 1] + ' ' + y; };
  function ordinalDate(iso) {
    const d = new Date(iso + 'T00:00:00'); if (isNaN(d)) return iso;
    const day = d.getDate(); const s = (day % 10 === 1 && day !== 11) ? 'st' : (day % 10 === 2 && day !== 12) ? 'nd' : (day % 10 === 3 && day !== 13) ? 'rd' : 'th';
    return { day: String(day), suffix: s, rest: MONTHS_LONG[d.getMonth()] + ' ' + d.getFullYear(), text: day + s + ' ' + MONTHS_LONG[d.getMonth()] + ' ' + d.getFullYear() };
  }
  const priceDate = (p) => (p && /^\d{4}-\d{2}-\d{2}$/.test(p.date || '')) ? p.date : (p.month + '-01');
  const dmy = (iso) => { const [y, m, d] = iso.split('-'); return `${d}-${m}-${y}`; };
  const num = (v) => { if (v === '' || v === null || v === undefined) return null; const x = Number(String(v).replace(/,/g, '')); return isFinite(x) ? x : null; };
  const trimNum = (x, dp = 2) => { const s = inr(x, dp); return s.includes('.') ? s.replace(/\.?0+$/, '') : s; };

  // ---------- core ----------
  function validate(inp, prices, settings) {
    const errs = [], warns = [];
    const need = (k, label) => { if (inp[k] === '' || inp[k] === null || inp[k] === undefined) errs.push(label + ' is required.'); };
    need('company', 'Company name'); need('shortName', 'Short name');
    if (!FUELS[inp.fuel]) errs.push('Choose the fuel the plant runs on.');
    const h = num(inp.hours), d = num(inp.dailyL), m = num(inp.monthlyL), cap = num(inp.capacity);
    if (!(h > 0 && h <= 24)) errs.push('Operating hours per day must be between 1 and 24.');
    if (!(d > 0)) errs.push('Daily consumption must be more than zero.');
    if (!(m > 0)) errs.push('Monthly consumption must be more than zero.');
    if (d > 0 && m > 0) { const days = m / d; if (days > 31) errs.push(`Monthly ÷ daily consumption gives ${days.toFixed(1)} days a month. Check the two figures.`); else if (days < 10) warns.push(`Monthly ÷ daily consumption gives only ${days.toFixed(1)} operating days a month.`); }
    return { errs, warns };
  }

  function compute(inp, prices, settings) {
    settings = Object.assign({}, DEFAULT_SETTINGS, settings || {});
    const v = validate(inp, prices, settings);
    if (v.errs.length) return { ok: false, errors: v.errs, warnings: v.warns };
    const fuel = FUELS[inp.fuel];
    const hours = num(inp.hours), dailyL = num(inp.dailyL), monthlyL = num(inp.monthlyL);
    const Lph = inp._LphOverride || dailyL / hours;
    const days = inp._daysOverride || monthlyL / dailyL;
    const factor = settings.factor[inp.fuel];
    const kgph = Lph * factor;
    const monthlyKg = monthlyL * factor;
    const discount = num(inp.discount) ?? settings.discount;
    const custPrice = num(inp.customerPrice);
    const maint = settings.maintPct / 100;
    const base = { hours, days, Lph, kgph, factor, discount, maint, transport: settings.transport };

    const sorted = prices.filter(p => p && p.month).slice().sort((a, b) => b.month.localeCompare(a.month));
    const window = sorted.slice(0, settings.months);
    const errors = [], warnings = v.warns.slice();

    function row(month, price, lpg, preheat, label, date) {
      const delivered = price + base.transport;
      const fuelHr = Lph * delivered;
      const maintHr = maint * fuelHr;
      const preHr = Lph * preheat;
      const totalHr = fuelHr + maintHr + preHr;
      const lpgNet = lpg - discount;
      const lpgHr = kgph * lpgNet;
      const saveHr = totalHr - lpgHr;
      const d = date || (month + '-01');
      return { month, date: d, dateLabel: dmy(d), label: label || mShort(month), price, transport: base.transport, delivered, Lph, fuelHr, maintHr, preheat, preHr, totalHr,
        lpg, discount, lpgNet, kgph, lpgHr, saveHr, saveDay: saveHr * hours, saveMonth: saveHr * hours * days };
    }
    function table(priceKey, preheat, name) {
      const missing = window.filter(p => num(p[priceKey]) === null || num(p.LPG) === null).map(p => mShort(p.month));
      if (missing.length) { errors.push(`${name} or LPG price missing for ${missing.join(', ')}. Add it under Monthly prices.`); return null; }
      if (window.length < 1) { errors.push('No monthly prices yet. Add them under Monthly prices.'); return null; }
      const rows = window.map(p => row(p.month, num(p[priceKey]), num(p.LPG), preheat, null, priceDate(p)));
      const total = rows.reduce((s, r) => s + r.saveMonth, 0);
      const neg = rows.filter(r => r.saveHr < 0);
      return { rows, total, avg: total / rows.length, annual: total / rows.length * 12, n: rows.length,
        start: rows[rows.length - 1].month, end: rows[0].month, negatives: neg, positives: rows.length - neg.length, priceKey, name };
    }
    const preOwn = settings.preheat[inp.fuel];
    const tableA = inp.fuel === 'TYRE' ? table('FO', settings.preheat.FO, 'Furnace oil') : table(fuel.priceKey, preOwn, fuel.Word);
    const tableFO = (inp.fuel === 'LDO' || inp.fuel === 'HSD') ? table('FO', settings.preheat.FO, 'Furnace oil') : null;
    let tableB = null;
    if (custPrice !== null && custPrice > 0) {
      const ms = window.filter(p => num(p.LPG) !== null).slice(0, settings.customerPriceMonths);
      const rows = ms.map(p => row(p.month, custPrice, num(p.LPG), preOwn, null, priceDate(p)));
      const total = rows.reduce((s, r) => s + r.saveMonth, 0);
      tableB = { rows, total, n: rows.length, price: custPrice, first: rows[0] };
    }
    if (errors.length) return { ok: false, errors, warnings };

    // emissions (monthly)
    const ef = fuel.ef;
    const fuelE = { co2: monthlyL * ef.co2, ch4: monthlyL * ef.ch4, n2o: monthlyL * ef.n2o };
    const lpgE = { co2: monthlyKg * LPG_EF.co2, ch4: monthlyKg * LPG_EF.ch4, n2o: monthlyKg * LPG_EF.n2o };
    const red = { co2: fuelE.co2 - lpgE.co2, ch4: fuelE.ch4 - lpgE.ch4, n2o: fuelE.n2o - lpgE.n2o };
    const pct = { co2: red.co2 / fuelE.co2 * 100, ch4: red.ch4 / fuelE.ch4 * 100, n2o: red.n2o / fuelE.n2o * 100 };
    const co2YearT = red.co2 * 12 / 1000;
    const co2eYearT = (red.co2 + red.ch4 * settings.gwpCH4 + red.n2o * settings.gwpN2O) * 12 / 1000;
    const soxPct = (fuel.sulphurLow - 0.02) / fuel.sulphurLow * 100;
    const emissions = { ef, lpgEf: LPG_EF, fuelE, lpgE, red, pct, co2YearT, co2eYearT, soxPct, monthlyL, monthlyKg };

    // plant / equipment checks
    const prof = PIx.profile(inp);
    const days_ = num(inp.installDays) || settings.installDays;
    const dailyKg = num(inp.dailyL) * factor;
    const siz = sizing(inp, settings);
    const cylKg = siz.cylKg || CYL_KG;
    const vapUnit = siz.vaporiserUnit || VAPORISER_UNIT;
    const maxStorageKg = siz.maxStorageKg || MAX_STORAGE_KG;
    const cylinders = num(inp.cylinders) ?? siz.cylinders;
    const vaporisers = num(inp.vaporisers) ?? siz.vaporisers;
    const storageKg = cylinders * cylKg, vapCap = vaporisers * vapUnit;
    const vapNote = vaporisers === 0 ? 'none' : kgph <= vapCap - vapUnit ? 'full' : kgph <= vapCap ? 'sized' : 'over';
    if (vapNote === 'over') warnings.push(`LPG draw of ${inr(kgph, 1)} kg/hr is above the ${inr(vapCap, 0)} kg/hr of vaporisers entered. Add vaporisers before sending.`);
    else if (vapNote === 'sized' && vaporisers > 1) warnings.push(`LPG draw of ${inr(kgph, 1)} kg/hr needs every vaporiser, so there is no standby unit at full load.`);
    const lpds = prof.items.map(it => it.lpd).filter(x => x > 0);
    if (lpds.length && lpds.length === prof.items.length) { const tot = lpds.reduce((a, x) => a + x, 0); if (Math.abs(tot - dailyL) / dailyL > 0.05) warnings.push(`Fuel use listed per equipment adds up to ${inr(tot, 0)} L/day, but the daily consumption is ${inr(dailyL, 0)} L/day. The savings use the daily consumption.`); }
    if (storageKg > maxStorageKg) warnings.push(`${cylinders} cylinders is ${inr(storageKg, 0)} kg of connected storage, above the ${inr(maxStorageKg, 0)} kg limit the statutory section relies on.`);
    if (tableA && tableA.total < 0) warnings.push('LPG is dearer than the current fuel over the comparison period. Check the prices before sending.');

    const latest = tableB ? tableB.first : tableA.rows[0];
    const rows = (Array.isArray(inp.boq) && inp.boq.length ? inp.boq : defaultBoq(inp, cylinders, vaporisers, days_))
      .map(r => ({ item: String(r.item || '').trim(), qty: String(r.qty || '').replace('{days}', days_), amount: num(r.amount) || 0, gst: +r.gst === 5 ? 5 : 18 }))
      .filter(r => r.item || r.amount);
    const sub = rows.reduce((a, r) => a + r.amount, 0);
    const sub18 = rows.filter(r => r.gst === 18).reduce((a, r) => a + r.amount, 0), sub5 = sub - sub18;
    const gst18 = sub18 * 0.18, gst5 = sub5 * 0.05, total = sub + gst18 + gst5;
    const zeroLines = rows.filter(r => !r.amount);
    if (zeroLines.length) warnings.push(`${zeroLines.length} equipment line${zeroLines.length > 1 ? 's have' : ' has'} no amount (${zeroLines.map(r => r.item.split(/[,(—]/)[0].trim()).slice(0, 3).join('; ')}). Fill them in under Equipment & cost.`);
    const std = STD_BOQ(); const isStd = rows.length === std.length && rows.every((r, i) => r.item === std[i].item && r.amount === std[i].amount && r.gst === std[i].gst);
    const epc = inp.model === 'epc';
    const payback = epc && tableA && tableA.avg > 0 ? total / tableA.avg : null;
    const fiveNames = rows.filter(r => r.gst === 5).map(r => /sprinkler/i.test(r.item) ? 'sprinkler bulbs' : r.item.split(/[,(—]/)[0].trim().toLowerCase());
    return { ok: true, errors: [], warnings, fuel, settings, inp, base, custPrice, tableA, tableFO, tableB, emissions, latest, prof, epc, payback,
      cylinders, vaporisers, storageKg, vapCap, vapNote, sizing: siz, manifolds: Math.ceil(cylinders / CYL_PER_MANIFOLD),
      boq: { rows, sub, gst18, gst5, total, words: inWords(total), isStd, fiveNames } };
  }

  return { DEFAULT_SETTINGS, FUELS, DEFAULT_PRICES, BOQ, STD_BOQ, defaultBoq, sizing, suggestCylinders, suggestVaporisers, CYL_PER_MANIFOLD, MAX_STORAGE_KG, KG_LPG_PER_TONNE_MIX, inWords, priceDate, dmy, compute, validate, inr, rs, lakh, crore, mShort, mLong, ordinalDate, num, trimNum, LPG_EF, VAPORISER_UNIT, CYL_KG };
})();
if (typeof module !== 'undefined') module.exports = PE;
module.exports={PI,PE};
