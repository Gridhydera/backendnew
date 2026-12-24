
/* Industries and the liquid-fuel equipment we convert, with the wording each
   industry needs in the proposal. Asphalt keeps the approved original text. */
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

