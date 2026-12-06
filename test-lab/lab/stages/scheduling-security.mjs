// Stage 5 (security part): Scheduling security findings (security review V-A-02, V-B-07).
// Joined with scheduling.mjs (same key). Test cases run the app's real backend functions
// on fake data in the local test database. Outside services (Resend, OpenStreetMap
// Nominatim, OSRM, the AI) are lab stand-ins: nothing leaves the machine.

const FLAG = 'base44/functions/flagSchedulingScopeChange/entry.ts';
const DELTA = 'base44/functions/generateRoughMaterialDelta/entry.ts';
const ROUTES = 'base44/functions/getConsultantRoutes/entry.ts';
const ROUTESCH = 'base44/shared/routeScheduling.ts';

// ---- Small helpers (same idea as scheduling.mjs, not in the kit) ----
function snip(t, file, re, before, after, label) {
  const at = t.findLines(file, re)[0];
  if (!at) throw new Error(`code pattern ${re} not found in ${file}`);
  return t.codeAt(file, at - before, at + after, label);
}
const lineNo = (t, file, re) => t.findLines(file, re)[0] || '?';
const toArr = (v) => (Array.isArray(v) ? v : v ? [v] : []);
const isTest = (e) => /@example\.(test|com)$/i.test(String(e || ''));
const showList = (list) => {
  const all = toArr(list).flatMap(toArr).map((e) => String(e || '').toLowerCase()).filter(Boolean);
  const shown = [...new Set(all.filter(isTest))];
  const other = new Set(all.filter((e) => !isTest(e))).size;
  return (shown.join(', ') || '(none)') + (other ? ` + ${other} other account(s) of the lab database, not shown` : '');
};
async function withResendKey(t, fn) {
  const env = t.platform.env;
  env.setSecret('RESEND_API_KEY', 'lab-placeholder-not-a-real-key');
  try { return await fn(); } finally { env.setSecret('RESEND_API_KEY', undefined); }
}
const emailsFrom = (t, from) => t.platform.env.emails().slice(from);

function newQuote(t, extra = {}) {
  return t.svc().Quote.create({
    quote_number: 'Q-TEST-0001', customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', customer_phone: '+1(555)010-0001',
    customer_address: '1 EXAMPLE STREET', region: 'Ontario', district: 'Durham', store_number: '7001', sales_rep_email: 'rep1@example.com', sales_rep_name: 'Test Rep One',
    renovation_type: 'Bathroom', status: 'Sold', subtotal: 20000, tax_amount: 2600, total: 22600, is_active: true, ...extra,
  });
}
// A harmless stand-in for an attacker-supplied link in the note text.
const MARK_LINK = '<a href="https://attacker.example.test/x">review</a>';

export default {
  key: 'scheduling',
  cases: [
    // ------------------------------------------------------------------ SX01 (V-A-02)
    {
      id: 'SX01', area: 'Security', severity: 'High',
      title: 'Anyone on the internet who knows the app’s address and a quote id, no login needed, can write a fake "scope change" that makes the AI add materials to the job’s order and emails all schedulers and admins their text',
      plain: 'The "flag a scope change" step takes the quote id, the note text and the "by" name straight from the request, with no login check. It saves the note on the quote and sets the scope-change time, which fires the automation that runs the rough-materials delta AI on the note. It also emails every scheduling and admin user, with the note pasted into the email as is (so links work) and the "by" name taken from the request.',
      why: 'A stranger with a quote id (every customer has one in their quote link) can steer what Tri Coast orders for a real job, start paid AI runs, and send company-branded email with their own links, all under a name they choose.',
      see: 'Job → scope-change note shows the attacker’s text; scheduling/admin inboxes have "Scope Changed" with the raw link; the job gets a delta rough list and new Rough lines on its order.',
      impact: 'Extra or wrong materials on the purchase order, paid AI runs, wasted purchasing time, and company-branded email with chosen links to staff. The history names whoever the sender chooses.',
      reproduce: [
        '(developer) Without signing in, send flagSchedulingScopeChange { quote_id: <a sold job with a rough list and a material order>, notes: "Customer added 2 extra vanities <a link>", user_email: "ceo@example.test" }.',
        'The job’s scope-change note becomes that text; every scheduling and admin user gets a "Scope Changed" email with the raw link.',
        'The "Regenerate Rough Materials on Scope Change" automation runs generateRoughMaterialDelta, which feeds the note to the AI and appends the AI’s extra materials to the job’s order.',
      ],
      register: [],
      async run(t) {
        const env = t.platform.env;
        await t.user('sched.sx@example.test', 'scheduling', { full_name: 'Test Scheduler', assigned_districts: ['Durham'] });
        await t.user('admin.sx@example.test', 'admin', { full_name: 'Test Admin' });
        const q = await newQuote(t, { quote_number: 'Q-TEST-S201', project_manager_email: 'pm.sx@example.test', project_manager_name: 'Test PM' });
        // Baseline (non-delta) rough list + a material order, so the delta has something to add to.
        const baseline = await t.svc().RoughMaterialList.create({ quote_id: q.id, quote_number: q.quote_number, customer_name: q.customer_name, status: 'final', item_count: 1, is_delta: false });
        await t.svc().RoughMaterialItem.create({ list_id: baseline.id, description: '2X4X8 SPF STUD', sku: '1000111111', store_qty: 12, shop_qty: 0, unit: 'EA', unit_price: 4.25, sort_order: 0 });
        const order = await t.svc().MaterialOrder.create({ order_number: q.quote_number, quote_id: q.id, customer_name: q.customer_name, status: 'Incomplete' });
        await t.svc().ServiceLineItem.create({ quote_id: q.id, service_name: 'Bathroom renovation', description: 'Remove tub, install shower, add vanity.' });

        const NOTE = `Customer added 2 extra vanities ${MARK_LINK}`;
        const e0 = env.emails().length;
        const flag = await withResendKey(t, () => t.call('flagSchedulingScopeChange', { quote_id: q.id, notes: NOTE, user_email: 'ceo@example.test' }));
        const flagMails = emailsFrom(t, e0);
        const afterFlag = await t.get('Quote', q.id);

        // The automation: it passes quote_id = trigger.entity_id and runs generateRoughMaterialDelta (no login).
        // The delta AI is scripted (no real AI); we give the extra materials a price so no price-lookup AI call is needed.
        t.aiAnswer(() => ({ delta_summary: '+2 vanity rough-in kits', materials: [{ description: 'VANITY ROUGH-IN KIT', sku: '1000888888', store_qty: 2, shop_qty: 0, unit: 'EA', unit_price: 55, notes: '' }] }));
        const a0 = t.aiCalls().length;
        const wf = await t.fire('Regenerate Rough Materials on Scope Change', { type: 'update', entity_id: q.id, data: { ...afterFlag }, old_data: q, changed_fields: ['scope_change_for_scheduling_at'] });
        const ai = t.aiCalls().slice(a0);
        const deltaPrompt = String(ai.find((c) => /DELTA MODE/.test(String(c.prompt || '')))?.prompt || '');

        const lists = (await t.all('RoughMaterialList')).filter((l) => l.quote_id === q.id);
        const deltaList = lists.find((l) => l.is_delta);
        const roughLines = (await t.all('MaterialLineItem')).filter((l) => l.material_type === 'Rough' && l.rough_material_list_id === deltaList?.id);
        const noteMatches = afterFlag?.scope_change_for_scheduling_note === NOTE;
        const emailHasLink = flagMails.some((m) => String(m.body || '').includes('attacker.example.test'));
        const noteReachedAi = deltaPrompt.includes('Customer added 2 extra vanities');
        const ok = flag.json?.success && noteMatches && emailHasLink && !!deltaList && roughLines.length >= 1 && noteReachedAi;
        return t.result({
          result: ok ? t.YES : t.NO,
          steps: [
            'A fake sold job Q-TEST-S201 (PAT EXAMPLE, district Durham) with a baseline rough list, a material order and a scope line; a scheduler for Durham and an admin exist.',
            'With no login, flagSchedulingScopeChange is sent the job id, a note (with a link) and user_email "ceo@example.test". A placeholder Resend key lets the emails be attempted (they are blocked and recorded).',
            'The automation "Regenerate Rough Materials on Scope Change" is fired, which runs generateRoughMaterialDelta with no login. The delta AI is scripted and returns one extra material; the lab shows no real AI output.',
          ],
          expected: 'Refused: a login plus a staff role should be required, the note should be read from the saved record, the email text escaped, and AI-added lines held for approval before they reach a PO.',
          observed: `Flag call: HTTP ${flag.status} "${flag.json?.message || flag.json?.error || ''}". Job scope-change note equals the sent text: ${noteMatches ? 'yes' : 'no'}; "by" recorded as "${afterFlag?.scope_change_for_scheduling_by}". Scope-changed emails: ${flagMails.length} to ${showList(flagMails.flatMap((m) => m.to))}; raw link in the body: ${emailHasLink ? 'yes' : 'no'}. Delta AI runs: ${ai.length}; the attacker’s note reached the AI prompt: ${noteReachedAi ? 'yes' : 'no'}. Delta rough list created: ${deltaList ? 'yes' : 'no'}; new Rough lines appended to the order: ${roughLines.length} (${roughLines.map((l) => `${l.material} x${l.quantity}`).join(', ') || 'none'}).`,
          code: {
            says: 'flagSchedulingScopeChange takes quote_id, notes and user_email from the request with no login check, saves the note and advances the scope-change time, and emails scheduling + admins with the note pasted in unescaped and the "by" name from the request. The scope-change automation then runs generateRoughMaterialDelta, which feeds that note to the AI and appends the AI’s extra materials to the job’s MaterialOrder as Rough lines.',
            excerpts: [
              snip(t, FLAG, /const \{\s*$/, 0, 7, 'quote_id, notes and user_email from the request'),
              snip(t, FLAG, /scope_change_for_scheduling_by: user_email/, -3, 1, 'Note and "by" name saved from the request'),
              snip(t, FLAG, /white-space:pre-wrap;">\$\{reasonText\}/, 0, 0, 'Note pasted into the email unescaped'),
              snip(t, DELTA, /SCOPE CHANGE NOTE \(what changed after sale\)/, 0, 1, 'The note is fed to the AI'),
              snip(t, DELTA, /Append delta line items to the existing MaterialOrder/, 0, 2, 'AI materials appended to the order'),
            ],
          },
          table: { title: 'Rough lines the scope-change AI added to the order', columns: [['material', 'Material'], ['sku', 'SKU'], ['quantity', 'Qty'], ['unit_price', 'Unit price']], rows: roughLines.map((l) => t.pick(l, ['material', 'sku', 'quantity', 'unit_price'])), highlight: ['material'] },
          where: `${FLAG}:${lineNo(t, FLAG, /scope_change_for_scheduling_by: user_email/)}, ${lineNo(t, FLAG, /white-space:pre-wrap;">\$\{reasonText\}/)}; ${DELTA}:${lineNo(t, DELTA, /SCOPE CHANGE NOTE \(what changed after sale\)/)}; base44/workflows/Regenerate Rough Materials on Scope Change.jsonc`,
          related: 'Security review V-A-02; related AI-P4, NEW-RMQ-4, S20, jobs:J25. Related photo path: materials:MX03. Scheduling flag with no sold check: scheduling:S07.',
          note: 'The lab’s delta AI is scripted, so what the real AI would add from an injected note is a live check; here it confirms the note reaches the AI prompt and that whatever the AI returns is appended to the order. The 15-minute cool-down means a burst of calls sends one email, but the note is still overwritten silently each time, so the next real trigger uses the sender’s text.',
          evidence: { flag: flag.json, note_saved: afterFlag?.scope_change_for_scheduling_note, note_reached_ai: noteReachedAi, delta_lines: roughLines.length },
        });
      },
    },

    // ------------------------------------------------------------------ SX02 (V-B-07)
    {
      id: 'SX02', area: 'Security', severity: 'Low',
      title: 'Anyone on the internet who knows the app’s address, no login needed, can make the app flood the free map services under its own name until it gets blocked',
      plain: 'The consultant route map has no login check. Each call geocodes every stop’s address on the free OpenStreetMap service and asks the free OSRM server for every leg of every route, all under a name that identifies the app. Addresses that fail to resolve are never remembered, so the same look-ups repeat on every single call.',
      why: 'OpenStreetMap’s rules allow about one request a second and block clients that abuse them. If they block the app, new leads can’t be placed on the map and the AI phone agent’s availability check and booking, which use the same geocoder, can fail to book customer visits.',
      see: 'Nothing on a screen. In the server/network logs, the same OpenStreetMap look-ups repeat every time the map is opened.',
      impact: 'A blocked geocoder stops new leads being mapped and can stop the AI call agent booking visits. The company’s name is on every request.',
      reproduce: [
        '(developer) Seed leads with addresses that do not resolve and with site-visit dates, plus two with coordinates on the same day.',
        '(developer, OpenStreetMap and OSRM stubbed with counters) Call getConsultantRoutes twice with no login and a wide date range.',
        'The OpenStreetMap counter rises by the same amount on the second call: the failed look-ups were not cached.',
      ],
      register: [],
      async run(t) {
        const env = t.platform.env;
        // Counters for the two free map services. Nominatim: no match (empty array). OSRM: a one-leg route.
        const count = { nominatim: 0, osrm: 0 };
        if (!env.__sxMap) {
          env.onFetch(/nominatim\.openstreetmap\.org/, () => { count.nominatim++; return { json: [] }; });
          env.onFetch(/router\.project-osrm\.org/, () => { count.osrm++; return { json: { routes: [{ duration: 600, distance: 8000, geometry: { coordinates: [[-79.4, 43.7], [-79.2, 43.8]] } }] } }; });
          env.__sxMap = true;
        }
        const future = '2099-06-01'; // inside the wide range below
        // Two leads with coordinates, same consultant + day: one route leg (OSRM).
        const c = 'consultant.sx@example.com';
        await t.svc().Lead.create({ customer_name: 'A EXAMPLE', assigned_to_email: c, assigned_to_name: 'Test Consultant', site_visit_date: future, site_visit_start_time: '09:00', latitude: 43.7, longitude: -79.4, status: 'New', store_number: '7001' });
        await t.svc().Lead.create({ customer_name: 'B EXAMPLE', assigned_to_email: c, assigned_to_name: 'Test Consultant', site_visit_date: future, site_visit_start_time: '11:00', latitude: 43.8, longitude: -79.2, status: 'New', store_number: '7001' });
        // Six leads with addresses that will not resolve (the stub returns no match), each distinct.
        for (let i = 1; i <= 6; i++) {
          await t.svc().Lead.create({ customer_name: `U${i} EXAMPLE`, assigned_to_email: c, assigned_to_name: 'Test Consultant', site_visit_date: future, site_visit_start_time: `1${i}:00`, address: `${i} NOWHERE RD`, city: 'Testville', region: 'Ontario', status: 'New', store_number: '7001' });
        }
        const body = { start_date: '2000-01-01', end_date: '2100-12-31' };
        const n0 = count.nominatim, o0 = count.osrm;
        const r1 = await t.call('getConsultantRoutes', body);
        const n1 = count.nominatim, o1 = count.osrm;
        const r2 = await t.call('getConsultantRoutes', body);
        const n2 = count.nominatim, o2 = count.osrm;
        const firstGeo = n1 - n0, secondGeo = n2 - n1;
        const cache = await t.all('GeocodeCache');
        const noLogin = r1.status === 200 && r2.status === 200;
        const repeats = firstGeo > 0 && secondGeo === firstGeo; // failed look-ups not cached -> repeat exactly
        return t.result({
          result: noLogin && repeats ? t.YES : t.NO,
          steps: [
            'Eight site visits for one consultant on 2099-06-01: two with coordinates (so they form one route leg), six with addresses that do not resolve.',
            'OpenStreetMap is stubbed to answer "no match" and OSRM to answer one route; both are counted. No real network call is made.',
            'getConsultantRoutes is called twice with no login and a very wide date range (2000-01-01 to 2100-12-31).',
          ],
          expected: 'Refused with no login (this also closes the known data exposure Q29). Failed look-ups should be remembered for a day so they do not repeat, and kept to about one request a second.',
          observed: `Both calls with no login: HTTP ${r1.status}/${r2.status}. OpenStreetMap look-ups — first call: ${firstGeo}, second call: ${secondGeo} (same amount again: ${secondGeo === firstGeo ? 'yes — the failed look-ups were not cached' : 'no'}). OSRM route requests — first call: ${o1 - o0}, second call: ${o2 - o1} (OSRM is asked again every call). GeocodeCache rows saved: ${cache.length} (nothing cached for addresses that failed).`,
          code: {
            says: 'getConsultantRoutes has no login check. For a date range it geocodes up to 40 unique addresses in parallel on Nominatim (up to 6 variant tries each) and asks OSRM for every leg of every route. A successful geocode is cached; a failed one is not, so the same requests repeat on every call. Every request carries a User-Agent that names the app.',
            excerpts: [
              snip(t, ROUTES, /const \{ start_date, end_date, consultant_email \} = body;/, -2, 2, 'No login; range and consultant from the request'),
              snip(t, ROUTESCH, /const geoBatch = addrToGeo\.slice\(0, 40\);/, -1, 3, 'Up to 40 addresses geocoded per call'),
              snip(t, ROUTESCH, /for \(const variant of addressVariants\(address\)\.slice\(0, 6\)\)/, 0, 5, 'Up to 6 Nominatim tries per address, named User-Agent'),
              snip(t, ROUTESCH, /await base44\.asServiceRole\.entities\.GeocodeCache\.create/, -1, 1, 'Only successes are cached — failures repeat'),
            ],
          },
          table: { title: 'Free-map requests per call', columns: [['svc', 'Service'], ['first', 'First call'], ['second', 'Second call']], rows: [{ svc: 'OpenStreetMap (Nominatim)', first: firstGeo, second: secondGeo }, { svc: 'OSRM routing', first: o1 - o0, second: o2 - o1 }], highlight: ['second'] },
          where: `${ROUTES}:${lineNo(t, ROUTES, /const \{ start_date, end_date, consultant_email \} = body;/)}; ${ROUTESCH}:${lineNo(t, ROUTESCH, /const geoBatch = addrToGeo\.slice\(0, 40\);/)}, ${lineNo(t, ROUTESCH, /for \(const variant of addressVariants/)}`,
          related: 'Security review V-B-07; related Q29 (data exposure, no login), RT-5, L18.',
          note: 'This is a code test with the two map services stubbed and counted — no real request to OpenStreetMap or OSRM is made. How many live addresses fail to resolve, and whether the services have ever blocked the app, are live checks (look for failed geocodes in the logs). The AI call agent (vapiCheckAvailability / vapiBookAppointment / bookAICallAppointment) resolves coordinates through the same geocoder, so a block there would hit bookings too (from reading the code).',
          evidence: { http: [r1.status, r2.status], nominatim_first: firstGeo, nominatim_second: secondGeo, osrm_first: o1 - o0, osrm_second: o2 - o1, geocode_cache_rows: cache.length },
        });
      },
    },
  ],
};
