
/* Proposal content: turns inputs + engine results into a neutral block list
   that the PDF and Word renderers both draw. Page breaks are explicit so both
   files paginate the same way. */
const PC = (function () {
  'use strict';
  const C = { green: '#0F5843', red: '#C8102E', ink: '#1F2933', grey: '#565E65', light: '#8B9095', rule: '#D7DEDB', zebra: '#F5F8F7', tint: '#E7EFEC', annexDark: '#33413C', annexGreen: '#1A5C45', white: '#FFFFFF' };

  const R = (text, o = {}) => Object.assign({ text: String(text) }, o);
  const P = (runs, o = {}) => Object.assign({ t: 'p', runs: typeof runs === 'string' ? [R(runs)] : runs }, o);
  const cell = (x, o = {}) => (typeof x === 'object' && x !== null && !Array.isArray(x)) ? Object.assign({}, x, o) : Object.assign({ text: x === null || x === undefined ? '' : String(x) }, o);

  function build(res, opts) {
    const { inr, rs, lakh, crore, mShort, mLong, ordinalDate, trimNum } = PE;
    const inp = res.inp, F = res.fuel, b = res.base, S = inp.shortName.trim(), co = inp.company.trim();
    const A = res.tableA, B = res.tableB, FOt = res.tableFO, E = res.emissions, st = res.settings;
    const f = b.factor, fStr = trimNum(f, 2), fuel = F.word, Fuel = F.Word;
        const ptype = (inp.plantType || '').trim();
    const X = res.prof, asph = X.isAsphalt, noun = X.noun, epc = res.epc, BQ = res.boq, single = X.single, thing = X.thing, runObj = X.runObj;
    // asphalt: capacity and make come from the dryer drum line; other plants use the equipment list
    const dd = asph ? (X.items.find(it => it.key === 'dryerdrum') || null) : null;
    const capTxt = dd && dd.cap ? trimNum(dd.cap, 2) : '';
    const makeA = dd ? dd.make : '';
    const aType = `asphalt ${ptype ? ptype.toLowerCase() + ' ' : ''}plant`;
    const plantDesc = asph ? `${capTxt ? capTxt + ' TPH ' : ''}${makeA ? makeA + ' ' : ''}${aType}` : X.listBare;
    const extraEquip = asph ? X.items.filter(it => it.key !== 'dryerdrum') : X.items;
    const aan = (w) => /^(8|11|18|[aeiou])/i.test(w) ? 'an' : 'a';
    const totL = lakh(BQ.total);
    const area = ((inp.area === undefined || inp.area === null || String(inp.area).trim() === '') ? (res.sizing && res.sizing.ok ? res.sizing.areaText : (asph ? '25 m × 6 m' : '')) : String(inp.area)).trim();
    const areaWords = area ? area.replace(/(\d)\s*m\b/g, '$1 metres') : '';
    const NUMW = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
    const numW = (n) => NUMW[n] !== undefined ? NUMW[n] : String(n);
    const cap1 = (t) => t.charAt(0).toUpperCase() + t.slice(1);
    const KG_LPG_PER_TONNE_MIX_DOC = (typeof PE !== 'undefined' && PE.KG_LPG_PER_TONNE_MIX) || 3.0;
    const storage = res.storageKg;
    const preOwn = st.preheat[F.code];
    const Lph = trimNum(b.Lph, 2), kgph = trimNum(b.kgph, 2);
    const kLday = trimNum(+inp.dailyL / 1000, 2), kLmonth = trimNum(+inp.monthlyL / 1000, 1);
    const hours = trimNum(b.hours, 2), days = trimNum(b.days, 1);
    const disc = b.discount;
    const hasC = !!FOt;
    const annexFO = hasC ? 'Annexure II' : null;
    const annexSites = hasC ? 'Annexure III' : 'Annexure II';
    const fuelPhrase = { FO: 'furnace oil (FO)', LDO: 'Light Diesel Oil (LDO)', HSD: 'High Speed Diesel (HSD)', TYRE: 'tyre oil (supplied as LDO)' }[F.code];
    const headerFuel = { FO: 'Furnace Oil', LDO: 'LDO', HSD: 'HSD', TYRE: 'Tyre Oil' }[F.code];
    const tableFuel = F.code === 'TYRE' ? 'furnace oil' : fuel;
    const periodTxt = `${mLong(A.start)} to ${mLong(A.end)}`;
    const date = ordinalDate(inp.date);
    const blocks = [];
    const push = (...x) => blocks.push(...x);
    const pb = (orientation) => push({ t: 'pageBreak', orientation: orientation || 'portrait' });
    const h1 = (num, text, id) => push({ t: 'h1', num, text, id });
    const h2 = (text) => push({ t: 'h2', text });
    const sayS = (s) => s; // placeholder for future possessive rules

    // ---------------- cover ----------------
    const tagHead = epc ? 'Turnkey conversion' : 'Zero-capex conversion';
    const tagline = asph ? (capTxt ? `${tagHead}, fuel-cost savings and lower emissions for a ${capTxt} TPH ${makeA ? makeA + ' ' : 'hot mix '}plant` : `${tagHead}, fuel-cost savings and lower emissions for ${S}’s ${aType}`)
      : `${tagHead}, fuel-cost savings and lower emissions for ${S}’s ${X.single ? plantDesc : X.place}`;
    push({ t: 'cover', title1: asph ? `Conversion of Asphalt ${ptype ? ptype + ' ' : ''}Plant` : `Conversion of ${X.title}`, title2: `from ${F.title} to LPG`,
      tagline,
      company: co, address: (inp.address || '').trim(), attention: (inp.attention || '').trim(), logo: opts.customerLogo || null,
      ref: (inp.ref || '').trim(), date });

    // ---------------- contents ----------------
    pb();
    push({ t: 'contentsTitle', text: 'Contents' });
    const toc = [
      ['1', 'Executive Summary', 's1'], ['2', 'Introduction', 's2'], ['3', 'Why LPG, compared with other fuels', 's3'],
      ['4', `Why LPG over ${F.title.replace(' (LDO)', '')}`, 's4'], ['5', 'Project Scope', 's5'], ['6', epc ? 'Commercial Model — Turnkey Supply and Installation' : `Commercial Model — Zero Capital Cost to ${S}`, 's6'],
      ['7', epc ? 'Project Price' : 'Detailed Cost of the Project', 's7'], ['8', 'Statutory Approvals', 's8'], ['9', 'Safety Guidelines', 's9'], ['10', 'LPG Pricing', 's10'],
      ['11', `Estimated Savings to ${S}`, 's11'], ['12', 'Carbon Emission Reduction', 's12'], ['13', 'Contract Terms', 's13'],
      ['A I', 'Annexure I — Cost Benefit Analysis', 'a1', true],
    ];
    if (hasC) toc.push(['A II', 'Annexure II — Cost Benefit Analysis against Furnace Oil', 'a2', true]);
    toc.push([hasC ? 'A III' : 'A II', `${annexSites} — Selected Installations`, 'a3', true]);
    push({ t: 'toc', entries: toc.map(([num, text, id, bold]) => ({ num, text, id, bold: !!bold })) });

    // ---------------- 1 executive summary ----------------
    pb(); h1('1', 'Executive Summary', 's1');
    const coS = co.toLowerCase() === S.toLowerCase() ? co : `${co} (${S})`;
    const howConvert = epc ? 'on a turnkey basis' : `at no capital cost to ${S}`;
    push(P(asph ? `${coS} operates ${aan(plantDesc)} ${plantDesc} fired on ${fuelPhrase}, consuming about ${kLmonth} kL a month. Clear Energy, in association with HPCL, proposes to convert this plant to LPG firing ${howConvert}.`
      : `${coS} operates ${X.listArt} at its ${X.place}, fired on ${fuelPhrase} and consuming about ${kLmonth} kL a month. Clear Energy, in association with HPCL, proposes to convert it to LPG firing ${howConvert}.`));
    const kit = `gas bank, ${res.vaporisers > 0 ? 'vaporisers, ' : ''}burner, pipeline, gas detection and fire protection`;
    let p2 = epc ? `Clear Energy engineers, supplies, installs and commissions the complete LPG system — ${kit} — for a fixed project price, and supplies LPG in association with HPCL, delivered to site with no transportation charge. `
      : `Clear Energy funds, engineers, installs, commissions and maintains the complete LPG system — ${kit}. ${S} pays only for the LPG it consumes, delivered to site with no transportation charge. `;
    if (F.code === 'TYRE') p2 += B ? `Savings are shown two ways in Section 11: across a ${A.n}-month price cycle benchmarked on furnace oil, and on ${S}’s own current tyre oil price of ₹${trimNum(B.price)} per litre.` : `Section 11 sets out the savings across a ${A.n}-month price cycle benchmarked on furnace oil, the closest notified fuel.`;
    else p2 += `Section 11 sets out the savings month by month across the last ${A.n} months of actual ${fuel} and LPG prices${B ? `, and at ${S}’s own current price of ₹${trimNum(B.price)} per litre` : ''}.`;
    push(P(p2));
    const card2 = B ? { big: '₹' + lakh(B.first.saveMonth), label: 'Lakh saved / month', sub: `at ${S}’s current ${fuel} price of ₹${trimNum(B.price)}/L` }
      : { big: '₹' + crore(A.annual), label: 'Crore saved / year', sub: 'annualised' };
    push({ t: 'cards', items: [
      { big: '₹' + lakh(A.avg), label: 'Lakh saved / month', sub: F.code === 'TYRE' ? `${A.n}-month average, furnace oil benchmark` : `average, ${A.n}-month actuals` },
      card2,
      epc ? { big: '₹' + totL, label: 'Lakh — project price', sub: res.payback ? `payback about ${res.payback.toFixed(1)} months` : 'including GST' }
        : { big: '₹0', label: `Capital cost to ${S}`, sub: `₹${totL} lakh funded by Clear Energy`, color: C.red },
      { big: inr(E.co2YearT, 0) + ' t', label: 'CO₂ avoided / year', sub: `−${E.pct.co2.toFixed(1)}% vs ${fuel}` },
    ] });
    h2('What changes and what does not');
    const L = res.latest;
    push({ t: 'table', kind: 'std', widths: [26, 37, 37], size: 9,
      head: [[cell(''), cell(`Today — ${fuel} fired`), cell('Proposed — LPG fired')]],
      body: [
        ['Fuel', `${F.code === 'TYRE' ? 'Tyre oil (supplied as LDO)' : F.title}, ${Lph} L/hr`, `LPG, ${kgph} kg/hr`],
        ['Monthly consumption', `${inr(+inp.monthlyL, 0)} litres`, `${inr(E.monthlyKg, 0)} kg`],
        ['Sulphur content', cell((F.code === 'TYRE' ? 'Typically ' : '') + F.sulphur, { color: C.red, b: true }), cell('0.02%', { color: C.green, b: true })],
        ['Combustion efficiency', `${F.eff}%`, cell('95%', { color: C.green, b: true })],
        [`Operating cost / hour (${mShort(L.month).replace('-', ' 20')})${B ? `, ${fuel} at ₹${trimNum(B.price)}/L` : ''}`, rs(L.totalHr), cell(rs(L.lpgHr), { color: C.green, b: true })],
        [`Capital outlay by ${S}`, '—', epc ? `₹${totL} lakh, one-time` : cell('Nil', { color: C.green, b: true })],
        ['Maintenance of fuel system', S, epc ? S : cell('Clear Energy', { color: C.green, b: true })],
        ['Statutory licence', 'PESO storage licence for liquid fuel above exempt quantities', 'None required up to 8,000 kg connected storage'],
      ] });
    push({ t: 'callout', runs: [R('Commercial model: ', { b: true, color: C.green }), R(epc
      ? `Turnkey supply and installation. Clear Energy engineers, supplies, installs and commissions the LPG system for ₹${inr(BQ.total)} including GST, and supplies LPG in association with HPCL.${res.payback ? ` At the ${A.n}-month average saving, the installation pays back in about ${res.payback.toFixed(1)} months.` : ''}`
      : `Thermal Energy as a Service. Clear Energy invests ₹${inr(BQ.total)} in the conversion and recovers it through a seven-year LPG offtake. ${S}’s only obligation is to buy its LPG from HPCL through Clear Energy for the contract term.`)] });

    // ---------------- 2 introduction ----------------
    pb(); h1('2', 'Introduction', 's2');
    push(P('LPG is a clean, sulphur-free energy source that delivers even and closely controllable heat. These properties make it the preferred heat source across a wide range of industrial applications — ovens, kilns, furnaces, dryers and process heating — including processes sensitive to contamination, such as food production.'));
    const burner = {
      TYRE: 'A tyre oil burner must atomise a viscous, sulphur-bearing liquid of variable quality, which brings pre-heating loads, soot deposition, nozzle and filter fouling and a slow thermal response.',
      FO: 'A furnace oil burner must atomise a heavy, high-sulphur residual oil that has to be heated before it will flow, which brings pre-heating loads, soot deposition, nozzle and filter fouling and a slow thermal response.',
      LDO: 'An LDO burner must atomise a sulphur-bearing liquid fuel, which brings soot deposition, nozzle and filter fouling and a slow thermal response.',
      HSD: 'An HSD burner must atomise a liquid fuel through fine nozzles, which brings soot deposition, nozzle and filter fouling and a slower thermal response than gas.',
    }[F.code];
    push(P(`${X.ind.where}, ${X.ind.process} ${burner} A gas burner needs none of this. It lights instantly, modulates smoothly, holds ${X.ind.control} within a narrow band, and leaves the heat-exchange surfaces clean.`));
    const ownPrices = A.rows.map(r => r.price);
    const pmin = Math.min(...ownPrices), pmax = Math.max(...ownPrices);
    const rangeTxt = (pmax - pmin) / pmin > 0.3
      ? `Its price has also moved sharply: between ₹${inr(pmin)} and ₹${inr(pmax)} per litre before GST over the last ${A.n} months.`
      : `Its price ranged between ₹${inr(pmin)} and ₹${inr(pmax)} per litre before GST over the last ${A.n} months.`;
    const fixedSpec = 'LPG is supplied by HPCL to a fixed specification, so every kilogram delivers the same heat.';
    const p3 = {
      TYRE: 'Tyre oil is not a standardised fuel. Because it is recovered from end-of-life tyres, its calorific value, water and sediment content and sulphur vary from supplier to supplier and from load to load. That variability shows up at the burner as an unstable flame, choked filters and nozzles, smoke and a pungent odour around the plant, and as uncertainty in the fuel cost of every ' + (asph ? 'tonne of mix' : 'unit of output') + '. ' + fixedSpec,
      FO: 'Furnace oil carries up to 4.5% sulphur, the highest of the common liquid fuels, and has to be kept warm in storage and in the line to stay pumpable. ' + rangeTxt + ' ' + fixedSpec,
      LDO: `LDO carries up to 1.8% sulphur, which forms acidic condensate on the ${thing} and heat-exchange surfaces. ` + rangeTxt + ' ' + fixedSpec,
      HSD: 'HSD burns cleaner than the heavier fuel oils, but a diesel-fired burner still needs regular nozzle and filter attention. ' + rangeTxt + ' ' + fixedSpec,
    }[F.code];
    push(P(p3));
    if ((inp.siteNote || '').trim()) push(P(inp.siteNote.trim()));

    // ---------------- 3 why LPG ----------------
    h1('3', 'Why LPG, compared with other fuels', 's3');
    push(P('LPG is an energy-rich fuel with a higher calorific value per unit than coal, natural gas, diesel, petrol, fuel oils and biomass-derived alcohols. A hotter, cleaner flame translates directly into higher combustion efficiency — 95% for LPG against 85% for LDO and HSD and about 78% for furnace oil and tyre oil.'));
    const ncvTxt = { TYRE: 'about 10,000 kcal/kg for LDO and tyre oil', FO: 'about 9,000 kcal/kg for furnace oil', LDO: 'about 10,000 kcal/kg for LDO', HSD: 'about 10,200 kcal/kg for HSD' }[F.code];
    const emTxt = { TYRE: 'tyre oil, furnace oil or diesel', FO: 'furnace oil', LDO: 'LDO or furnace oil', HSD: 'diesel or furnace oil' }[F.code];
    push({ t: 'infoCards', items: [
      { title: 'Higher energy density', text: `Net calorific value of 11,300 kcal/kg against ${ncvTxt}, and a hotter flame that transfers heat faster.` },
      { title: 'Lower emissions', text: `Fewer carbon emissions than ${emTxt}, and effectively no sulphur — a direct improvement in local air quality around the plant.` },
      { title: 'Available everywhere', text: `Supplied in cylinders and bulk to any site, ${X.ind.remote || 'including remote industrial locations'}, with no dependence on pipeline infrastructure.` },
    ] });
    h2('Conversion from various fuels to LPG');
    const fac = (k) => trimNum(st.factor[k] * 100, 1);
    const t1 = [
      ['LPG', '0.52', '11,300', '0.02', '95', '100', 'LPG'],
      ['HSD', '0.82', '10,200', '0.05', '85', fac('HSD'), 'HSD'],
      ['SKO', '0.78', '10,100', '0.25', '85', '65', 'SKO'],
      ['LDO', '0.87', '10,000', '1.80', '85', fac('LDO'), 'LDO'],
      ['FO', '1.00', '9,000', '4.50', '78', fac('FO'), 'FO'],
    ];
    if (F.code === 'TYRE') t1.push(['Tyre oil', '0.90 – 0.95', 'Variable', '1.0 – 1.5', '78', fac('TYRE'), 'TYRE']);
    push({ t: 'table', kind: 'std', widths: [17, 14, 17, 15, 17, 20], size: 9, align: 'center',
      head: [['Fuel', 'Density', 'NCV (kcal/kg)', 'Sulphur (%)', 'Combustion efficiency (%)', 'kg of LPG for equivalent heat of 100 units'].map(x => cell(x))],
      body: t1.map(r => {
        const own = r[6] === F.code, lpg = r[6] === 'LPG';
        return r.slice(0, 6).map((x, i) => cell(x, { b: own || (lpg && (i === 0 || i === 2 || i === 3 || i === 4)) || (own && i === 5), color: lpg && i > 0 && i < 5 ? C.green : (lpg && i === 0 ? C.green : (own && i === 3 && F.code !== 'HSD' ? C.red : undefined)), align: i === 0 ? 'left' : 'center' }));
      }) });
    push({ t: 'caption', text: `Table 1 — Comparative fuel properties. ${F.code === 'TYRE' ? 'Tyre oil is not a standardised fuel, so its properties vary with source and batch. ' : ''}For ${S}’s plant, 100 litres of ${fuel} is displaced by ${fac(F.code)} kg of LPG; this ${fStr} conversion factor underpins every consumption, cost and emission figure in this proposal.` });

    // ---------------- 4 why LPG over fuel ----------------
    pb(); h1('4', `Why LPG over ${F.title.replace(' (LDO)', '')}`, 's4');
    push({ t: 'h3', text: 'Safety' });
    push(P(`A leak of ${fuel} stays liquid. It pools, contaminates soil and creates an easily ignited fire load that persists until it is cleaned up. An LPG leak is a gas: it disperses on the slightest air movement and leaves nothing behind.`));
    push(P(`The lower flammability limit of liquid fuel oils such as ${fuel} is about 0.5%; for LPG it is 1.8%. An LPG–air mixture therefore needs more than three times the concentration before it can ignite at all — a condition that scarcely arises in an open or properly ventilated and drained installation.`));
    push({ t: 'table', kind: 'std', widths: [34, 33, 33], size: 9, align: 'center',
      head: [[cell('Safety parameter'), cell(F.title.replace(' (LDO)', '')), cell('LPG')]],
      body: [
        [cell('Lower flammability limit', { align: 'left' }), 'approx. 0.5%', cell('1.8%', { b: true, color: C.green })],
        [cell('Flammability range in air', { align: 'left' }), 'Wide', cell('1.8% – 9.5% (narrow)', { b: true, color: C.green })],
        [cell('Auto-ignition temperature', { align: 'left' }), 'approx. 250 – 340 °C', cell('410 – 580 °C', { b: true, color: C.green })],
        [cell('Behaviour on leakage', { align: 'left' }), cell('Pools as liquid; soil contamination', { color: C.red }), cell('Disperses in air; no residue', { color: C.green })],
        [cell('Design and testing standard', { align: 'left' }), 'General storage practice', cell('BIS · IS 6044 (Part 1) · OISD-STD-162', { b: true, color: C.green })],
      ] });
    push({ t: 'h3', text: 'Reduced maintenance' });
    push({ t: 'bullets', items: [
      'Clean burning with a high energy value and precise flame control.',
      'No soot deposition — burner life is extended and burner maintenance becomes minimal.',
      asph ? 'Less corrosion of the dryer drum, furnace and heat-exchange surfaces, as there is effectively no sulphur to form acidic condensate.' : `Less corrosion of the ${thing} and heat-exchange surfaces, as there is effectively no sulphur to form acidic condensate.`,
      'No sludge, water or sediment settling in storage, no choked filters, and a fuel pipeline that needs almost no attention.',
      preOwn > 0 ? 'Lower unplanned downtime, and no pre-heating circuit to start up, maintain or fail.' : 'Lower unplanned downtime.',
    ] });
    push({ t: 'h3', text: 'Operational and commercial benefits' });
    const smoke = { TYRE: 'no tyre-oil smoke or odour', FO: 'no oil smoke or odour', LDO: 'no oil smoke', HSD: 'no diesel smoke' }[F.code];
    push({ t: 'bullets', items: [
      ...X.ind.bullets,
      `Environmentally cleaner combustion with sulphur-free emissions and ${smoke} around the plant.`,
      'A fixed-specification fuel from HPCL — no batch-to-batch variation, no spillage, no pilferage and no adulteration. LPG arrives in sealed cylinders, supplied by weight.',
      'Simple to store, with no explosives licence required for connected cylinder storage up to 8,000 kg.',
      preOwn > 0 ? 'Instant start-up and shutdown: no pre-heating cycle, so short production runs stop carrying a pre-heating penalty.' : 'Instant start-up and shutdown, so short production runs carry no warm-up penalty.',
    ] });

    // ---------------- 5 scope ----------------
    pb(); h1('5', 'Project Scope', 's5');
    push(P(`Conversion of ${S}’s ${plantDesc} from ${fuel} firing to LPG firing, complete and commissioned. Clear Energy’s scope covers the full chain from cylinder to burner:`));
    const eqRows = asph ? (extraEquip.length ? X.items : []) : X.items;
    if (eqRows.length) {
      const withLpd = eqRows.some(it => it.lpd);
      const head = ['#', 'Equipment being converted', 'Qty', 'Capacity', 'Make'].concat(withLpd ? ['Fuel use (L/day)'] : []);
      push({ t: 'table', kind: 'std', widths: withLpd ? [6, 40, 8, 18, 14, 14] : [6, 46, 9, 21, 18], size: 8.5, alignCols: ['center', 'left', 'center', 'center', 'center', 'right'],
        head: [head.map(h => cell(h))],
        body: eqRows.map((it, i) => [String(i + 1), PI.titleCase(it.key === 'other' ? it.noun : it.eq.label.replace(/ \(.*\)$/, '')), String(it.qty), it.cap ? `${trimNum(it.cap, 2)}${it.unit ? ' ' + it.unit : ''}` : '—', it.make || '—'].concat(withLpd ? [it.lpd ? inr(it.lpd, 0) : '—'] : [])) });
    }
    const nv = res.vaporisers, man = Math.max(1, Math.ceil(res.cylinders / 2));
    const vap = nv > 0 ? `${cap1(numW(nv))} forced-draft ambient air vaporiser${nv > 1 ? 's' : ''} of 250 kg/hr${nv > 1 ? ' each' : ''} — ${inr(res.vapCap, 0)} kg/hr installed against an average draw of about ${inr(Math.round(b.kgph), 0)} kg/hr` + (res.vapNote === 'full' ? ', with full redundancy.' : res.vapNote === 'sized' ? ', sized for the full plant load.' : '.')
      : `No vaporiser is required: at about ${inr(Math.round(b.kgph), 0)} kg/hr, gas is drawn as vapour directly from the cylinder bank.`;
    const stdKit = asph && res.cylinders === 18;
    const gasBank = `${cap1(numW(man))} cylinder manifold${man > 1 ? 's' : ''}, each for 2 × 425 kg cylinders, fabricated in 25 mm MS SCH80 seamless pipe with fire-safe ball valves, EN 1762 Type D hoses and non-return valves.` + (storage <= 8000 ? ' Connected storage held below the 8,000 kg statutory threshold.' : '');
    const fireTxt = stdKit ? 'Thirty UL-listed, FM-approved 68 °C pendant sprinkler bulbs, plus dry powder extinguishers per IS 6044 (Part 1).'
      : storage > 4000 ? 'Water sprinkler system and gas monitoring system, plus dry powder extinguishers per IS 6044 (Part 1).'
      : storage > 2000 ? 'Gas monitoring system with local and remote alarm, plus dry powder extinguishers per IS 6044 (Part 1).'
      : 'Dry powder extinguishers per IS 6044 (Part 1).';
    const defBurner = asph ? 'TBR FGR 16 A.C.250 with flue gas recirculation and adjustable flame geometry, 500 – 10,000 kW, 1:8 modulation, UV and IR flame detection. Baltur TBG 85 P two-stage burner with MVDLE gas train as the secondary unit.'
      : single ? `LPG burner with complete gas train for the ${noun}${X.first.cap ? ` (${trimNum(X.first.cap, 2)}${X.first.unit ? ' ' + X.first.unit : ''})` : ''}, with flame safeguard and modulating control. The existing burner is retrofitted or replaced, as confirmed at the site survey.`
      : `LPG burners with complete gas trains for ${X.none ? 'each item of heating equipment' : 'each item listed above'}, with flame safeguard and modulating control. Existing burners are retrofitted or replaced, as confirmed at the site survey.`;
    push({ t: 'table', kind: 'kv', widths: [26, 74], size: 9, body: [
      ['LPG gas bank', gasBank],
      ['Vaporisation', vap],
      ['Burner', (inp.burnerText || '').trim() || defBurner],
      ['Pipeline', stdKit ? '140 m of 65 mm MS ‘C’ class ERW pipeline and 70 m of 25 mm MS SCH80 seamless pipeline to IS 1239 and ASME B31.1, with all bends, tees, clamps, supports, welding and painting.' : `MS ‘C’ class ERW and SCH80 seamless LPG pipeline to IS 1239 and ASME B31.1 from the gas bank to ${single ? 'the ' + noun : X.none ? 'the heating equipment' : 'each item of equipment'}, with all bends, tees, clamps, supports, welding and painting.`],
      ['Gas detection', stdKit ? 'Detect Right Controller Pro addressable panel with six flameproof catalytic detectors, SMS alerts to six numbers, email alerts, MODBUS integration and flameproof hooter.' : 'Detect Right Controller Pro addressable panel with flameproof catalytic detectors, SMS and email alerts, MODBUS integration and flameproof hooter.'],
      ['Fire protection', fireTxt],
      ['Civil and shed', stdKit && area === '25 m × 6 m' ? '150 sqm LPG shed over an installation footprint of approximately 25 m × 6 m.' : `LPG shed over the cylinder bank${area ? `, on an installation footprint of approximately ${area}` : ''}.`],
      ['Installation', `About ${inp.installDays} working days of installation and commissioning, then operator training and handover.`],
    ] });
    if (res.sizing) { const Z = res.sizing; const manN = Math.ceil(res.cylinders / 2);
      push(P([R('Installation sizing. ', { b: true }), R(Z.basis === 'capacity' ? `Worked out from the plant capacity of ${trimNum(Z.capTph)} TPH at about ${trimNum(KG_LPG_PER_TONNE_MIX_DOC, 1)} kg of LPG per tonne of mix.` : `Worked out from the fuel consumption entered: an LPG draw of about ${inr(Math.round(b.kgph), 0)} kg/hr over ${trimNum(Number(inp.hours))} hours a day.`)]));
      push({ t: 'table', kind: 'kv', widths: [26, 74], size: 9, body: [
        ['Plant capacity', Z.capTph ? `${trimNum(Z.capTph)} TPH` : (X.first && X.first.cap ? `${trimNum(X.first.cap, 2)}${X.first.unit ? ' ' + X.first.unit : ''}` : 'As per site survey')],
        ['LPG draw', `${inr(Math.round(b.kgph), 0)} kg/hr · about ${inr(Math.round(b.kgph * Number(inp.hours)), 0)} kg a day`],
        ['Cylinder manifolds', `${manN} manifold${manN > 1 ? 's' : ''}, each holding 2 × 425 kg cylinders (${res.cylinders} cylinders, ${inr(res.storageKg, 0)} kg connected storage${res.storageKg <= 8000 ? ', within the 8,000 kg no-licence limit' : ''})`],
        ['Vaporisers', res.vaporisers > 0 ? `${res.vaporisers} × 250 kg/hr forced-draft ambient air vaporisers — ${Math.max(1, res.vaporisers - 1)} on duty, 1 standby (${inr(res.vapCap, 0)} kg/hr installed)` : 'Not required at this draw'],
        ['Gas bank footprint', `${Z.footprintText} (about ${Z.footprintSqm} sqm) for the cylinder bank and vaporiser bay`],
        ['Area to be provided', `${area} (about ${Math.round((Number(area.split('×')[0]) || Z.plot.L) * (Number(area.split('×')[1]) || Z.plot.W))} sqm), including room for the cylinder delivery truck to reverse up to the bank`],
      ] }); }
    push({ t: 'callout', runs: [R('Area required at site: ', { b: true, color: C.green }), R(area ? `${areaWords}, to be provided by ${S} within the plant premises, with access for a cylinder delivery truck.` : `space for the gas bank as confirmed at the site survey, to be provided by ${S} within the plant premises, with access for a cylinder delivery truck.`)] });
    const sepPages = eqRows.length > 0;
    if (sepPages) pb();
    const spaceTxt = area ? `Space of ${area} within the plant premises` : 'Space for the gas bank within the plant premises';
    if (epc) {
      h1('6', 'Commercial Model — Turnkey Supply and Installation', 's6');
      push(P(`Clear Energy engineers, supplies, installs and commissions the complete LPG system for a fixed project price, and supplies LPG in association with HPCL. The installation becomes ${S}’s property on commissioning.`));
      push({ t: 'table', kind: 'std', widths: [50, 50], size: 9,
        head: [[cell('Clear Energy provides'), cell(`${S} provides`)]],
        body: [
          ['Engineering, supply, installation and commissioning of the complete LPG system', `Project price of ₹${inr(BQ.total)}, as per the payment terms`],
          ['Statutory-compliant design to IS 6044 (Part 1) and OISD-STD-162', spaceTxt],
          ['Gas detection, alarm and fire-protection systems', 'Electrical supply and water connection at the battery limit'],
          ['Operator training and safety handover', 'Safe access for LPG delivery vehicles'],
          ['LPG supply in 425 kg cylinders, in association with HPCL', 'Plant operators for training and routine operation'],
        ] });
    } else {
    h1('6', `Commercial Model — Zero Capital Cost to ${S}`, 's6');
    push(P(`The entire conversion is executed and funded under Clear Energy’s Thermal Energy as a Service model, in association with HPCL. ${S} invests nothing.`));
    push({ t: 'table', kind: 'std', widths: [50, 50], size: 9,
      head: [[cell('Clear Energy and HPCL provide'), cell(`${S} provides`)]],
      body: [
        [`Full capital investment of ₹${inr(BQ.total)} in equipment and installation`, spaceTxt],
        ['Engineering, supply, installation and commissioning', 'Electrical supply and water connection at the battery limit'],
        ['Statutory-compliant design to IS 6044 (Part 1) and OISD-STD-162', 'Safe access for LPG delivery vehicles'],
        ['Operation, maintenance and safety of the gas bank for the contract term', 'Purchase of LPG through Clear Energy and HPCL for seven years'],
        ['Gas detection, alarm and fire-protection systems', 'Plant operators for training and routine plant operation'],
        ['Operator training and periodic safety audits', '—'],
      ] });
    }

    // ---------------- 7 cost ----------------
    if (!sepPages) pb();
    if (epc) push({ t: 'darkCallout', runs: [R('Project price: ', { b: true }), R(`₹${totL} lakh`, { b: true, size: 15 }), R(`  including GST.${res.payback ? ` Payback in about ${res.payback.toFixed(1)} months at the average saving in Section 11.` : ''}`)] });
    else push({ t: 'darkCallout', runs: [R(`${S}’s capital outlay: `, { b: true }), R('Nil.', { b: true, size: 15 }), R(`  ${S} pays only for the LPG it consumes with no transportation charge.`)] });
    if (sepPages) pb();
    h1('7', epc ? 'Project Price' : 'Detailed Cost of the Project', 's7');
    push(P(epc ? 'The table below is the itemised price of the complete installation, supplied, installed and commissioned, with GST as shown.' : `The table below is the itemised value of the installation Clear Energy will fund. It is shown for transparency. No part of it is billed to ${S}.`));
    const boqRows = BQ.rows.map((r, i) => [cell(String(i + 1), { align: 'center' }), r.item, cell(r.qty, { align: 'center' }), cell(inr(r.amount), { align: 'right' })]);
    const foot = [[cell('', {}), cell('Sub total', { colSpan: 2, align: 'right', b: true }), cell(''), cell(inr(BQ.sub), { align: 'right', b: true })]];
    if (BQ.gst18) foot.push([cell('', {}), cell('CGST @ 9% and SGST @ 9%', { colSpan: 2, align: 'right' }), cell(''), cell(inr(BQ.gst18), { align: 'right' })]);
    if (BQ.gst5) foot.push([cell('', {}), cell(`CGST @ 2.5% and SGST @ 2.5% (${BQ.fiveNames.join(', ')})`, { colSpan: 2, align: 'right' }), cell(''), cell(inr(BQ.gst5), { align: 'right' })]);
    foot.push([cell(epc ? 'Total project price, including GST' : 'Total project value — funded in full by Clear Energy', { colSpan: 3, align: 'right', b: true, dark: true }), cell(''), cell(''), cell('₹' + inr(BQ.total), { align: 'right', b: true, dark: true })]);
    push({ t: 'table', kind: 'boq', widths: [6, 62, 12, 20], size: 8.5,
      head: [[cell('#'), cell('Item and description'), cell('Quantity'), cell('Amount (₹)')]],
      body: boqRows, foot });
    push({ t: 'caption', text: epc ? `Table 2 — Itemised project price. ${BQ.words}.` : `Table 2 — Itemised project cost${BQ.isStd ? ' per estimate EST-000231 dated 16 February 2026' : ''}. ${BQ.words}. Borne in full by Clear Energy; nil to ${S}.` });

    // ---------------- 8 & 9 statutory / safety ----------------
    pb(); h1('8', 'Statutory Approvals', 's8');
    push(P('No explosives licence is required for the proposed installation. Connected cylinder storage is held below 8,000 kg, which places the installation squarely within the scope of IS 6044 (Part 1) and outside the licensing threshold of the Gas Cylinders Rules.'));
    push({ t: 'clause', title: 'IS 6044 (Part 1) : 2018 — Clause 1.1, Scope', paras: ['This standard (Part 1) lays down the requirements for the installations of liquefied petroleum gas (LPG) cylinders for vapour and/or liquid withdrawal from cylinders, the associated piping and equipment in residential, commercial and industrial premises, where cylinder manifold is provided for installation capacity up to 8 000 kg.'] });
    push({ t: 'clause', title: 'OISD-STD-162 — Clause 4.1.10, Safety in installation and maintenance of LPG cylinder manifolds', paras: ['As per statutory requirements no explosive license is required for multi cylinder installations. However, consumers having unconnected filled cylinders with more than 100 kgs. LPG shall obtain explosives license under Gas Cylinders Rules 2016 (latest).'] });
    push(P([R('The full OISD standard can be accessed at '), R('connect.oisd.gov.in', { u: true }), R('.')], { size: 8.5, color: C.grey }));
    h1('9', 'Safety Guidelines', 's9');
    push(P('LPG storage installations are governed by IS 6044 (Part 1) : 2018, Liquefied Petroleum Gas Storage Installations — Code of Practice, Part 1: Residential, Commercial and Industrial Cylinder Installations (Third Revision). The standard requires installation by an authorised agency and prescribes the safety systems that must be provided. The clauses that govern this installation are set out below.'));
    push({ t: 'clause', title: 'Clause 4.1 — General recommendations', paras: ['The system shall be installed by an authorized agency. The Authorized Agency shall have trained manpower that is well versed with the characteristics of LPG and is trained in good practice of handling, installing, testing and maintaining installations.'] });
    push({ t: 'clause', title: 'Clause 4.4 — Cylinders, valves and fittings', paras: ['Cylinders and valve fittings shall comply with the relevant Indian standard and shall be approved by the Statutory Authority. All other equipment such as pressure regulators and other installation material shall conform to the relevant Indian Standard or any other equivalent international standards. For LPG lines, threaded joints shall not be provided except for special fittings like excess flow check valve, thermal relief valves (TRV), pressure gauges etc.'] });
    push({ t: 'clause', title: 'Clause 4.5 — Point of delivery', paras: ['Location of cylinder bank and point of delivery of LPG cylinders shall be acceptable to the distributing company. Installation of the system shall be carried out by agencies authorized by the distribution company.'] });
    pb();
    push({ t: 'clause', title: 'Clause 4.7 — Fire protection', paras: ['Fire extinguishers of powder type (see IS 15683) or carbon dioxide (see IS 2878) type or stored pressure Type A, B, C (see IS 15683) shall be provided in places where LPG cylinder installations are situated and shall be located near such installations.', 'Installations with multi manifolds above 2 000 kg and up to 4 000 kg shall have either water sprinkler system or gas monitoring system with local as well as remote alarm system. Two buckets filled with sand and two with water shall be provided nearby. Installation above 4 000 kg to 8 000 kg shall have both water sprinkler as well as gas monitoring system.'] });
    h2('Fire extinguisher requirement — IS 6044 (Part 1), Clause 4.7');
    const g = (x) => cell(x, { b: true, color: C.green });
    const band = storage > 1000 ? 3 : storage > 320 ? 2 : storage > 200 ? 1 : 0;
    const fireRows = [
      ['i', 'Installations with LPG 40 kg to 200 kg', '2'],
      ['ii', 'Installations with LPG more than 200 kg and up to 320 kg', '3'],
      ['iii', 'Installations with LPG more than 320 kg and up to 1,000 kg', '4'],
      ['iv', 'Installations with LPG more than 1,000 kg', '2 for each additional 1,000 kg or fraction thereof'],
    ].map((r, i) => i === band ? [g(r[0]), cell(r[1] + ' — applicable to this installation', { align: 'left', b: true, color: C.green }), g(r[2]), g('Dry powder'), g('10')]
      : [r[0], cell(r[1], { align: 'left' }), r[2], 'Dry powder', '10']);
    push({ t: 'table', kind: 'std', widths: [8, 44, 18, 15, 15], size: 9, align: 'center',
      head: [['Sl.', 'Capacity of LPG installation', 'Number of extinguishers', 'Type', 'Capacity (kg)'].map(x => cell(x))],
      body: fireRows });
    const co2Note = 'Note — For the electrical installation, one carbon dioxide (CO₂) fire extinguisher of 4.5 kg capacity shall additionally be provided.';
    push({ t: 'caption', text: storage > 4000 ? `${co2Note} Because the connected storage exceeds 4,000 kg, both a water sprinkler system and a gas monitoring system are provided, as required by Clause 4.7. Both are included in Clear Energy’s scope.`
      : storage > 2000 ? `${co2Note} With connected storage between 2,000 kg and 4,000 kg, a gas monitoring system with local and remote alarm is provided, as required by Clause 4.7, and is included in Clear Energy’s scope.` : co2Note });

    // ---------------- 10 pricing, 11 savings basis ----------------
    pb(); h1('10', 'LPG Pricing', 's10');
    push(P(`The applicable price shall be the LPG price notified each month by Hindustan Petroleum Corporation Limited, delivered at ${S}’s plant.`));
    push({ t: 'table', kind: 'std', widths: [40, 60], size: 9,
      head: [[cell('Element'), cell('Basis')]],
      body: [
        ['Fuel price', 'LPG price as notified by HPCL each month'],
        [cell('Transportation / delivery', { b: true }), g('Nil — no transportation or delivery charge is levied')],
        ['Price revision', 'Monthly, in line with the HPCL-notified LPG price'],
        ['Taxes', 'GST as applicable, charged at actuals'],
        [epc ? 'Equipment rental' : 'Equipment rental / capex recovery', g('Nil — no separate equipment, rental or facility charge')],
      ] });
    push({ t: 'callout', runs: epc ? [R(`After the one-time project price, ${S} pays only for LPG. `, { b: true, color: C.green }), R('There is no transportation charge and no equipment rental.')]
      : [R(`${S} pays for LPG and nothing else. `, { b: true, color: C.green }), R('There is no transportation charge, no equipment rental and no capital recovery charge.')] });
    h1('11', `Estimated Savings to ${S}`, 's11');
    let intro;
    if (F.code === 'TYRE') {
      intro = B ? `The saving is assessed two ways, both on ${S}’s actual consumption and the same ${fStr} conversion factor. First, because tyre oil has no published or notified price, the plant is run month by month across a full ${A.n}-month price cycle — ${periodTxt} — with HPCL furnace oil, the closest notified fuel, as the benchmark price. Second, on ${S}’s own cost: tyre oil at its current purchase price of ₹${trimNum(B.price)} per litre against LPG at the price for the same month.`
        : `The saving is assessed on ${S}’s actual consumption at the ${fStr} conversion factor. Because tyre oil has no published or notified price, the plant is run month by month across a full ${A.n}-month price cycle — ${periodTxt} — with HPCL furnace oil, the closest notified fuel, as the benchmark price.`;
    } else {
      intro = `The analysis compares the cost of running ${runObj} on ${fuel} against the cost of running the same ${asph ? 'plant' : thing} on LPG, month by month, over the ${A.n} months from ${periodTxt}, using the ${fuel} and LPG prices prevailing in each month.` + (B ? ` It also compares LPG with ${S}’s own current ${fuel} price of ₹${trimNum(B.price)} per litre.` : '') + (hasC ? ' For reference, Annexure II repeats the comparison with furnace oil prices.' : '');
    }
    push(P(intro));
    h2('Basis of calculation');
    const preTxt = preOwn > 0 ? `₹${trimNum(preOwn)} per litre fired` : `Nil for ${fuel}${hasC ? `; ₹${trimNum(st.preheat.FO)} per litre for furnace oil (Annexure II)` : ''}`;
    push({ t: 'table', kind: 'std', widths: [45, 55], size: 9,
      head: [[cell('Parameter'), cell('Value')]],
      body: [
        ['Plant', asph ? `${makeA ? makeA + ' a' : 'A'}${aType.slice(1)}${capTxt ? `, ${capTxt} TPH` : ''}` : `${PI.titleCase(X.industryName)} — ${plantDesc}`],
        [`${Fuel} consumption`, `${Lph} litres per hour (${kLday} kL per day)`],
        ['Conversion factor', g(`${fStr} kg of LPG per litre of ${fuel}`)],
        ['LPG consumption', `${kgph} kg per hour (${Lph} × ${fStr})`],
        ['Operating pattern', `${hours} hours per day, ${days} days per month`],
        [`Monthly ${fuel} consumption`, `${inr(+inp.monthlyL, 0)} litres`],
        ['Monthly LPG requirement', `${inr(E.monthlyKg, 0)} kg`],
        ['Liquid-fuel transportation', `₹${trimNum(st.transport)} per litre, inclusive of GST`],
        ['Liquid-fuel maintenance loading', `${trimNum(st.maintPct)}% of fuel cost — nozzle, filter and pre-heater upkeep`],
        ['Liquid-fuel pre-heating', preTxt],
        ['LPG price', 'Monthly LPG price, before GST (Annexure I)'],
        ['LPG transportation', g('Nil')],
        ['Reference period', `${periodTxt} (${A.n} months of actual prices)`],
      ] });

    pb();
    h2(`A.  Across a ${A.n}-month price cycle — ${F.code === 'TYRE' ? 'furnace oil benchmark' : fuel + ' prices'}`);
    const negSentence = (T, name) => {
      if (T.negatives.length === 0) return `LPG was the cheaper fuel in every one of the ${T.n} months.`;
      if (T.negatives.length === T.n) return `At these prices LPG was dearer than ${name} in every one of the ${T.n} months.`;
      if (T.negatives.length === 1) { const r = T.negatives[0]; return `LPG was the cheaper fuel in ${T.positives} of the ${T.n} months; the one exception was ${mLong(r.month)}, when it was dearer by about ₹${inr(Math.round(-r.saveHr), 0)} per hour.`; }
      const ms = T.negatives.map(r => mLong(r.month)); return `LPG was the cheaper fuel in ${T.positives} of the ${T.n} months; the exceptions were ${ms.slice(0, -1).join(', ')} and ${ms[ms.length - 1]}.`;
    };
    push(P(`Month by month from ${periodTxt}, ${S}’s plant is costed on ${F.code === 'TYRE' ? 'HPCL furnace oil' : fuel} at the price prevailing in each month and on LPG at the price for the same month. ${negSentence(A, tableFuel)} The month-by-month workings are in Annexure I${B ? ', Table A' : ''}.`));
    push({ t: 'cards', items: [
      { big: '₹' + crore(A.total), label: 'Crore — total savings', sub: `over ${A.n} months` },
      { big: '₹' + lakh(A.avg), label: 'Lakh — average / month', sub: `total ÷ ${A.n} months` },
      { big: '₹' + crore(A.annual), label: 'Crore — annualised', sub: 'monthly average × 12' },
      ...(epc ? [{ big: res.payback ? res.payback.toFixed(1) + ' mo' : '—', label: 'Simple payback', sub: `₹${totL} lakh ÷ average saving` }] : []),
    ] });
    if (hasC) {
      h2(`B.  Against furnace oil`);
      const foTxt = FOt.total >= 0 ? `LPG saves ₹${crore(FOt.total)} crore over the period, ₹${lakh(FOt.avg)} lakh a month on average.` : `LPG would have cost ₹${crore(-FOt.total)} crore more over the period, ₹${lakh(-FOt.avg)} lakh a month on average.`;
      push(P(`Annexure II repeats the ${FOt.n}-month comparison with HPCL furnace oil prices in place of ${fuel}, at the same consumption and the same ${fStr} conversion factor, with furnace oil’s ₹${trimNum(st.preheat.FO)} per litre pre-heating added. On that basis ${foTxt} ${negSentence(FOt, 'furnace oil')}`));
    }
    if (B) {
      if (hasC) pb();
      const letter = hasC ? 'C' : 'B';
      const r0 = B.first;
      h2(`${letter}.  On ${S}’s own cost — ${fuel} at ₹${trimNum(B.price)} per litre`);
      push(P(`At ${S}’s current ${fuel} price of ₹${trimNum(B.price)} per litre and the LPG price for ${mLong(r0.month)}, the cost of running ${runObj} for one hour compares as follows.`));
      const bodyB = [
        ['Price before GST', `₹${inr(r0.price)} per litre`, `₹${inr(r0.lpgNet)} per kg`],
      ];
      bodyB.push(
        ['Transportation', `₹${inr(r0.transport)} per litre`, 'Nil'],
        ['Delivered fuel cost', `₹${inr(r0.delivered)} per litre`, `₹${inr(r0.lpgNet)} per kg`],
        ['Consumption', `${Lph} litres per hour`, `${kgph} kg per hour`],
        ['Fuel cost per hour', rs(r0.fuelHr), rs(r0.lpgHr)],
        [`Maintenance loading (${trimNum(st.maintPct)}% of fuel cost)`, rs(r0.maintHr), 'Nil'],
        [preOwn > 0 ? `Pre-heating (₹${trimNum(preOwn)} per litre)` : 'Pre-heating', preOwn > 0 ? rs(r0.preHr) : 'Nil', 'Nil'],
        [cell('Total operating cost per hour', { b: true, color: C.green }), cell(rs(r0.totalHr), { b: true }), cell(rs(r0.lpgHr), { b: true, color: C.green })],
      );
      push({ t: 'table', kind: 'std', widths: [46, 27, 27], size: 9, alignCols: ['left', 'right', 'right'],
        head: [[cell('Item', { align: 'left' }), cell(Fuel), cell('LPG')]],
        body: bodyB,
        foot: [[cell('Saving with LPG, per hour', { b: true, dark: true }), cell(rs(r0.saveHr), { colSpan: 2, align: 'right', b: true, dark: true }), cell('')]] });
      push({ t: 'caption', text: `Table 3 — Operating cost per hour, ${fuel} against LPG, at ${mLong(r0.month)} prices, before GST.` });
      push({ t: 'cards', items: [
        { big: '₹' + inr(r0.saveDay, 0), label: 'Saved / day', sub: `at ${hours} operating hours` },
        { big: '₹' + lakh(r0.saveMonth), label: 'Lakh saved / month', sub: `${days} operating days` },
        { big: '₹' + lakh(r0.saveMonth * 12), label: 'Lakh saved / year', sub: 'at today’s prices' },
      ] });
    }

    // ---------------- 12 carbon ----------------
    pb(); h1('12', 'Carbon Emission Reduction', 's12');
    let ep = `Switching from ${fuel} to LPG reduces greenhouse gas emissions from the plant substantially, and removes sulphur oxides from the stack almost entirely. Emission factors are taken from the Greenhouse Gas Protocol cross-sector tools, sourced from the IPCC 2006 Guidelines for National Greenhouse Gas Inventories, for stationary combustion.`;
    if (F.code === 'TYRE') ep += ' The IPCC publishes no separate factor for tyre-derived oil, so the gas/diesel oil (LDO) factors are applied to tyre oil.';
    if (F.code === 'FO') ep += ' Furnace oil uses the IPCC residual fuel oil factors.';
    push(P(ep));
    push({ t: 'cards', items: [
      { big: `CO₂  −${E.pct.co2.toFixed(2)}%`, label: 'Carbon dioxide', sub: `${inr(E.red.co2, 0)} kg avoided / month` },
      { big: `CH₄  −${E.pct.ch4.toFixed(2)}%`, label: 'Methane', sub: `${trimNum(E.red.ch4, 1)} kg avoided / month` },
      { big: `N₂O  −${E.pct.n2o.toFixed(2)}%`, label: 'Nitrous oxide', sub: `${E.red.n2o.toFixed(2)} kg avoided / month` },
    ] });
    h2(`Greenhouse gas emissions — ${fuel} against LPG`);
    push({ t: 'table', kind: 'std', widths: [16, 18, 17, 17, 16, 16], size: 9, alignCols: ['left', 'right', 'right', 'right', 'right', 'right'],
      head: [[cell('Fuel'), cell('Monthly consumption'), cell('CO₂ factor'), cell('CO₂ (kg)'), cell('CH₄ (kg)'), cell('N₂O (kg)')]],
      body: [
        [Fuel, `${inr(E.monthlyL, 0)} L`, `${E.ef.co2.toFixed(7)} kg/L`, inr(E.fuelE.co2), E.fuelE.ch4.toFixed(3), E.fuelE.n2o.toFixed(4)],
        ['LPG', `${inr(E.monthlyKg, 0)} kg`, `${E.lpgEf.co2.toFixed(7)} kg/kg`, inr(E.lpgE.co2), E.lpgE.ch4.toFixed(3), E.lpgE.n2o.toFixed(4)],
        [g('Reduction'), '', '', g(inr(E.red.co2)), g(E.red.ch4.toFixed(3)), g(E.red.n2o.toFixed(4))],
      ],
      foot: [[cell('% reduction', { b: true, dark: true }), cell('', { dark: true }), cell('', { dark: true }), cell(E.pct.co2.toFixed(2) + '%', { b: true, dark: true, align: 'right' }), cell(E.pct.ch4.toFixed(2) + '%', { b: true, dark: true, align: 'right' }), cell(E.pct.n2o.toFixed(2) + '%', { b: true, dark: true, align: 'right' })]] });
    const efLbl = F.code === 'TYRE' ? ' (LDO factor)' : '';
    push({ t: 'caption', text: `Table 4 — Monthly reduction in greenhouse gas emissions using LPG instead of ${fuel}, at ${S}’s consumption of ${kLmonth} kL of ${fuel} a month. CH₄ factors: ${E.ef.ch4.toFixed(8)} kg/L for ${fuel}${efLbl}, 0.00023626 kg/kg for LPG. N₂O factors: ${E.ef.n2o.toFixed(9)} kg/L for ${fuel}${efLbl}, 0.000004725 kg/kg for LPG.` });
    const sulTxt = F.code === 'TYRE' ? 'tyre oil typically carries 1 – 1.5% sulphur' : `${fuel} carries ${F.sulphur} sulphur`;
    push({ t: 'callout', title: [R('Annual impact: ', { b: true, color: C.green }), R(`${inr(E.co2YearT, 0)} tonnes of CO₂ avoided every year`, { b: true, color: C.green, size: 12 })],
      runs: [R(`Counting methane and nitrous oxide at their 100-year global warming potentials, the total reduction is approximately ${inr(E.co2eYearT, 0)} tonnes of CO₂-equivalent per year. In addition, ${sulTxt} against 0.02% for LPG — a reduction of about ${Math.round(E.soxPct)}% in sulphur oxide emissions at the stack, and a direct improvement in air quality for the plant and its neighbours.`)] });
    push(P('Notes: (1) Factors are for stationary combustion and are applicable across industries and businesses regardless of sector. (2) The Greenhouse Gas Protocol establishes the standardised global framework for measuring and managing greenhouse gas emissions. (3) Factors are sourced from the IPCC 2006 Guidelines for National Greenhouse Gas Inventories. (4) Global warming potentials over 100 years: CH₄ = 28, N₂O = 265 (IPCC AR5).', { size: 7.5, color: C.grey }));

    // ---------------- 13 contract ----------------
    pb(); h1('13', 'Contract Terms', 's13');
    if (epc) {
      push(P(`This offer covers the turnkey supply, installation and commissioning of the LPG system for ${S}’s ${plantDesc}, and the supply of LPG by Clear Thermal Energy (OPC) Private Limited in association with Hindustan Petroleum Corporation Limited.`));
      const terms = [
        ['Project price', g(`₹${inr(BQ.total)}, including GST (Section 7)`)],
        ['Payment terms', (inp.payTerms || '').trim() || 'To be agreed with the purchase order'],
        ['Delivery and commissioning', `Approximately ${inp.installDays} working days of installation and commissioning from delivery of equipment to site`],
        ['Ownership of equipment', `The LPG installation becomes ${S}’s property on commissioning`],
        ['Fuel supply', 'LPG in 425 kg cylinders, supplied by Clear Energy in association with HPCL'],
        ['Price of LPG', 'Price of LPG as notified by HPCL each month, with no transportation charge'],
      ];
      if ((inp.warranty || '').trim()) terms.push(['Warranty', inp.warranty.trim()]);
      terms.push(['Site', `${S} provides ${area ? area + ' of space' : 'space for the gas bank'}, electrical supply, water and safe vehicle access`]);
      if ((inp.validity || '').trim()) terms.push(['Validity of offer', inp.validity.trim()]);
      push({ t: 'table', kind: 'std', widths: [30, 70], size: 9, head: [[cell('Term'), cell('Provision')]], body: terms });
    } else {
    push(P(`${co} will enter into a seven-year agreement with Clear Thermal Energy (OPC) Private Limited and Hindustan Petroleum Corporation Limited.`));
    const terms = [
      ['Duration', 'Seven years from the date of commissioning'],
      [`Capital cost to ${S}`, g(`Nil — the full ₹${totL} lakh is invested by Clear Energy`)],
      ['Fuel supply', `${S} purchases its LPG requirement for the converted plant exclusively through Clear Energy and HPCL for the contract term`],
      ['Price', 'Price of LPG as notified by HPCL each month, with no transportation charge'],
      ['Maintenance and safety', 'Clear Energy maintains the gas bank, vaporisers, pipeline, detection and fire-protection systems, and is responsible for their safe operation, throughout the term'],
      ['Ownership of equipment', 'The LPG installation remains the property of Clear Energy for the contract term'],
      ['Site', `${S} provides ${area ? area + ' of space' : 'space for the gas bank'}, electrical supply, water and safe vehicle access`],
    ];
    if (inp.mobile) terms.push(['Plant relocation', `As ${S}’s plant moves between project sites, the LPG system can be dismantled and re-established at the next site; the scope, timing and cost of each relocation will be set out in the Thermal Energy Supply Agreement`]);
    terms.push(['Commissioning', `Approximately ${inp.installDays} working days of installation and commissioning from delivery of equipment to site`]);
    push({ t: 'table', kind: 'std', widths: [30, 70], size: 9, head: [[cell('Term'), cell('Provision')]], body: terms });
    }
    h2('Next steps');
    push({ t: 'steps', items: [
      `Site survey and confirmation of the gas bank location, drawn up as a layout for ${S}’s approval.`,
      single ? `Burner compatibility check against the existing ${(asph ? makeA : X.first.make) ? (asph ? makeA : X.first.make) + ' ' : ''}${noun} and control interface.` : 'Burner compatibility check against each item of existing equipment and its control interface.',
      epc ? 'Purchase order and advance as per the payment terms.' : 'Execution of the seven-year Thermal Energy Supply Agreement.',
      `Equipment mobilisation, installation and commissioning — approximately ${inp.installDays} working days.`,
      'Operator training, safety handover and commencement of LPG supply.',
    ] });
    push({ t: 'signature' });

    // ---------------- annexures ----------------
    const annexNote = (T, fuelName, withPre) => `Basis: ${Lph} litres of ${fuel} per hour, displaced by ${kgph} kg of LPG per hour at a conversion factor of ${fStr}; ${hours} hours per day, ${days} days per month (${kLmonth} kL a month). ${fuelName} carries ₹${trimNum(st.transport)} per litre transportation (incl. GST), a ${trimNum(st.maintPct)}% maintenance loading${withPre ? `, and pre-heating at ₹${trimNum(withPre)} per litre` : ''}; LPG carries none of these. A minus sign means LPG was dearer that month. Full workings are in the accompanying Excel comparison sheet.`;
    const negBox = (T, fuelName) => T.negatives.length && T.negatives.length < T.n ? { t: 'noteBox', runs: [R('A note on the data. ', { b: true }), R(`${T.negatives.map(r => mLong(r.month)).join(', ')} ${T.negatives.length === 1 ? 'shows a negative result' : 'show negative results'} because LPG was dearer than ${fuelName} at that month’s prices. The figures are presented exactly as recorded, without smoothing, so that ${S} can see the full range of outcomes rather than a selected average.`)] } : null;

    pb('landscape'); h1('Annexure I', 'Cost Benefit Analysis', 'a1');
    h2(`Table A — ${F.code === 'TYRE' ? 'Furnace oil benchmark' : Fuel} against LPG, ${periodTxt}. Operating cost of ${runObj}, month by month, before GST.`);
    push({ t: 'annex', table: A, fuelLabel: F.code === 'TYRE' ? 'FURNACE OIL' : F.title.toUpperCase(), priceLabel: F.code === 'TYRE' ? 'Furnace oil price before GST (₹/L)' : `${F.abbr} price before GST (₹/L)`, Lph, kgph, hours, days, totalLabel: `Total saving, ${A.n} months`, avg: true });
    push({ t: 'caption', text: annexNote(A, F.code === 'TYRE' ? 'Furnace oil' : Fuel, F.code === 'TYRE' ? st.preheat.FO : preOwn) });
    const nb = negBox(A, tableFuel); if (nb) push(nb);
    if (B) {
      pb('landscape');
      h2(`Table B — ${Fuel} at ${S}’s price of ₹${trimNum(B.price)} per litre against LPG`);
      push({ t: 'annex', table: B, fuelLabel: F.code === 'TYRE' ? 'TYRE OIL' : F.title.toUpperCase(), priceLabel: `${F.abbr} price before GST (₹/L)`, Lph, kgph, hours, days, totalLabel: `Total saving, ${B.n} month${B.n > 1 ? 's' : ''}`, avg: false });
      push({ t: 'caption', text: annexNote(B, Fuel, preOwn) });
    }
    if (hasC) {
      pb('landscape'); h1('Annexure II', 'Cost Benefit Analysis against Furnace Oil', 'a2');
      h2(`The same plant, consumption and ${fStr} conversion factor, with HPCL furnace oil prices in place of ${fuel}, ${periodTxt}. Before GST.`);
      push({ t: 'annex', table: FOt, fuelLabel: 'FURNACE OIL', priceLabel: 'Furnace oil price before GST (₹/L)', Lph, kgph, hours, days, totalLabel: `Total saving, ${FOt.n} months`, avg: true });
      push({ t: 'caption', text: annexNote(FOt, 'Furnace oil', st.preheat.FO) });
      const nb2 = negBox(FOt, 'furnace oil'); if (nb2) push(nb2);
    }
    pb('portrait'); h1(annexSites, 'Selected Installations', 'a3');
    push(P('LPG systems designed, installed and maintained by Clear Energy.', { size: 9.5 }));
    push({ t: 'site', name: 'Telangana Foods', note: 'LPG consumption — 150 MT per month', img: 'site-telangana-foods.jpg', w: 1038, h: 778 });
    push({ t: 'site', name: 'Unibic Biscuits', note: 'LPG consumption — 80 MT per month', img: 'site-unibic.jpg', w: 1217, h: 544 });
    pb('portrait');
    push({ t: 'site', name: 'Marino Industries', note: 'LPG consumption — 20 MT per month', img: 'site-marino.jpg', w: 957, h: 717 });
    push({ t: 'site', name: 'Tripura Bio-Tech', note: 'LPG consumption — 50 MT per month', img: 'site-tripura.jpg', w: 1394, h: 586 });

    const headerText = `${headerFuel} to LPG Conversion — Proposal for ${co}`;
    return { blocks, headerText, C };
  }
  return { build, C };
})();
if (typeof module !== 'undefined') module.exports = PC;

