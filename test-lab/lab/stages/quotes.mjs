// Stage 2: Site visit & Quote. Test cases run the app's real backend functions on
// fake data in the local test database. See lab/kit.mjs for the helpers.
//
// Small helpers kept in this file (the kit has no equivalent):
//   setFields()  writes fields straight into a stored record, used only to put
//                dates in the past (created_date / updated_date are server fields
//                the SDK will not let a test set).
//   at()         an excerpt located by a regex, so no line number is hard-coded.

const CREATE = 'base44/functions/createQuoteFromLead/entry.ts';
const MERGE = 'base44/functions/mergeQuotes/entry.ts';
const SIGN = 'base44/functions/submitCustomerSignature/entry.ts';
const FOLLOW = 'base44/functions/sendQuoteFollowUp/entry.ts';
const LIFE = 'base44/functions/processQuoteLifecycle/entry.ts';
const LIFELIB = 'base44/shared/quoteLifecycle.ts';
const SAVE = 'base44/functions/saveQuoteLineItems/entry.ts';
const CANCEL = 'base44/functions/cancelQuote/entry.ts';
const CLEANUP = 'base44/functions/cleanupInactiveQuotes/entry.ts';
const NOTIFY = 'base44/functions/notifySiteVisit/entry.ts';
const QUOTE_SCHEMA = 'base44/entities/Quote.jsonc';
const TAXLIB = 'src/lib/quoteUtils.js';

const DAY = 24 * 60 * 60 * 1000;
const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();
const money = (n) => (n == null || n === '' ? '(not set)' : `$${Number(n).toLocaleString('en-CA', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`);

/** Write fields straight into a stored record (only used to back-date records). */
async function setFields(t, entity, id, fields) {
  await t.platform.pool.query(
    'UPDATE public.records SET data = data || $3::jsonb WHERE entity = $1 AND id = $2',
    [entity, String(id), JSON.stringify(fields)],
  );
}

/** Excerpt starting `before` lines above the first line matching `re`, `len` lines long. */
function at(t, file, re, before, len, label) {
  const n = t.findLines(file, re)[0];
  if (!n) throw new Error(`could not find ${re} in ${file}`);
  return t.codeAt(file, n - before, n - before + len - 1, label);
}

/**
 * Call a backend function as a signed-in user. The kit's t.callAs() fails for a
 * user that already exists (it calls platform.store.update, which the local
 * store does not have), so this file uses its own copy: same steps, using
 * store.patch to set the role.
 */
async function callAs(t, email, name, payload, role = 'user') {
  const { platform } = t;
  let id = await t.userId(email);
  if (id) await platform.store.patch('User', id, { role });
  else id = (await t.user(email, role)).id;
  const res = await platform.runner.call(name, { authorization: platform.authFor(id), body: JSON.stringify(payload ?? {}) });
  const text = await res.text();
  await platform.env.flush().catch(() => {});
  let json; try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text.slice(0, 2000) }; }
  return { status: res.status, json };
}

/**
 * Emails since a mark. t.since().emails already includes Base44's own
 * Core.SendEmail sends (with to, cc, subject), so nothing is added here; adding
 * the outbox entries again counted every Core.SendEmail email twice.
 */
function emailsOf(d) {
  return d.emails || [];
}

async function lead(t, extra = {}) {
  return t.svc().Lead.create({
    customer_name: 'PAT EXAMPLE', email: 'pat.example@example.test', phone: '+1(555)010-0001',
    address: '1 TEST STREET', city: 'TESTVILLE', postal_code: 'A1A 1A1', region: 'Ontario',
    store_number: '7001', store_name: 'TESTVILLE', renovation_type: 'Bathroom', lead_type: 'Bathroom',
    assigned_to_email: 'rep1@example.com', assigned_to_name: 'Test Rep One', status: 'New',
    booking_id: 'LAB1001', ...extra,
  });
}

async function quote(t, extra = {}) {
  return t.svc().Quote.create({
    customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', customer_phone: '+1(555)010-0001',
    customer_address: '1 TEST STREET', region: 'Ontario', store_number: '7001', store_name: 'TESTVILLE',
    renovation_type: 'Bathroom', sales_rep_email: 'rep1@example.com', sales_rep_name: 'Test Rep One',
    status: 'Pending', is_active: true, tax_rate: 13, ...extra,
  });
}

async function serviceLine(t, quoteId, name, price, extra = {}) {
  return t.svc().ServiceLineItem.create({ quote_id: quoteId, line_item_name: name, quantity: 1, unit_price: price, total_price: price, ...extra });
}

export default {
  key: 'quotes', order: 2, name: 'Site visit & Quote',
  blurb: 'A rep books a site visit, creates a quote from the lead, prices it, emails it and follows up. Quotes can be merged, cancelled, archived when stale, or cleaned up.',
  appPath: '/quotes',
  cases: [
    // ───────────────────────────────────────────── creating the quote
    {
      id: 'Q01', area: 'Creating the quote', title: 'A new quote for a BC customer is stored with 13% tax instead of BC\'s 5%',
      plain: 'When a rep creates a quote from a lead, the server does not set the tax rate from the region. The quote record starts with the database default of 13% (Ontario HST), even for British Columbia.',
      why: 'Until a rep opens and re-saves the quote in the Quote Builder, anything that reads the stored rate (lists, reports, merges, the customer link) uses 13%. A $20,000 BC job would carry $2,600 tax instead of $1,000.',
      see: 'Open the new BC quote in the list or the database: its tax rate reads 13.',
      impact: 'Every new quote outside Ontario is stored with Ontario\'s 13% tax until a rep re-saves it in the Quote Builder. BC customers can be quoted, merged or reported with $1,600 too much tax on a $20,000 job, and finance figures are wrong.',
      reproduce: [
        'Log in as the BC rep (rep.bc@example.com) at http://127.0.0.1:5173.',
        'Open a British Columbia lead (store 7002) and click New Quote.',
        'Without opening the quote in the editor, look at the quote in the Quotes list (or the Quote record in the database): Tax rate reads 13.',
        'For comparison, BC\'s rate in the app\'s own table is 5.',
      ],
      register: ['M2'],
      async run(t) {
        const bc = await lead(t, { customer_name: 'SAM EXAMPLE', region: 'British Columbia', store_number: '7002', store_name: 'TESTBURG', assigned_to_email: 'rep.bc@example.com', assigned_to_name: 'Test Rep BC', booking_id: 'LAB2001', email: 'sam.example@example.test' });
        const on = await lead(t, { booking_id: 'LAB2002' });
        const rBc = await callAs(t, 'rep.bc@example.com', 'createQuoteFromLead', { lead_id: bc.id, force: true }, 'user');
        const rOn = await callAs(t, 'rep1@example.com', 'createQuoteFromLead', { lead_id: on.id, force: true }, 'user');
        const qBc = await t.get('Quote', rBc.json?.quote_id);
        const qOn = await t.get('Quote', rOn.json?.quote_id);
        const wrong = qBc && Number(qBc.tax_rate) !== 5;
        const rows = [qBc, qOn].filter(Boolean).map((q) => ({ ...q, expected_rate: q.region === 'British Columbia' ? 5 : 13 }));
        return t.result({
          result: !qBc ? t.INFO : (wrong ? t.YES : t.NO),
          steps: [
            'A fake BC lead (store 7002, region British Columbia, rep rep.bc) and a fake Ontario lead (store 7001).',
            'Each rep clicks New Quote on their lead (createQuoteFromLead).',
            'The test reads the tax rate stored on each new quote.',
          ],
          expected: 'The BC quote is stored at 5% (the app\'s own table: British Columbia 5, Ontario 13); the Ontario quote at 13%.',
          observed: `BC quote ${qBc?.quote_number || '(none)'}: tax_rate = ${qBc?.tax_rate ?? '(not set)'}. Ontario quote ${qOn?.quote_number || '(none)'}: tax_rate = ${qOn?.tax_rate ?? '(not set)'}. (createQuoteFromLead answered ${rBc.status} / ${rOn.status}.)`,
          code: {
            says: 'createQuoteFromLead copies the region but never sends a tax_rate, so the database schema default (13) is filled in. The region-to-rate table lives only in the browser code, which runs only when the quote is opened in the editor.',
            excerpts: [
              at(t, CREATE, /renovation_type: lead\.renovation_type/, 4, 12, 'Quote created with region but no tax_rate'),
              at(t, QUOTE_SCHEMA, /"tax_rate": \{/, 0, 4, 'Schema default: 13'),
              at(t, TAXLIB, /export const REGION_TAX_RATES/, 0, 14, 'The rate table (browser only)'),
            ],
          },
          table: {
            title: 'Quotes created from the leads',
            columns: [['quote_number', 'Quote'], ['region', 'Region'], ['tax_rate', 'Stored tax %'], ['expected_rate', 'Region rate %']],
            rows, highlight: ['tax_rate'],
          },
          where: `${CREATE}:${t.findLines(CREATE, /renovation_type: lead\.renovation_type/)[0]}; ${QUOTE_SCHEMA}:${t.findLines(QUOTE_SCHEMA, /"tax_rate": \{/)[0]}`,
          related: 'M2 (RT-6 is the same defect from the schema side).',
          note: 'The local platform applies schema defaults on create, as Base44 does. Opening the quote in the editor re-applies a rate from the browser table (M5/D2), which this server-side test does not cover.',
        });
      },
    },
    {
      id: 'Q02', area: 'Creating the quote', title: 'Site-visit date typed in the New Quote dialog is missing from the quote\'s report',
      plain: 'The rep enters the site-visit date in the New Quote dialog. The quote and the lead get that date, and the consultant is emailed, but the quote\'s report (the separate part of the quote that holds the site-visit date and payments, which the Quote Builder reads) is left blank.',
      why: 'The Quote Builder requires the site-visit date and takes it from the report. The rep has to type it again, and autosave silently saves nothing until they do.',
      see: 'Open the new quote in the editor: the site-visit date field is empty although the lead shows the date.',
      impact: 'Reps must type the site-visit date twice, and the quote editor\'s autosave fails until they do, so work can be lost and quotes are delayed.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173 and open a lead with no site-visit date.',
        'Click New Quote, enter a site-visit date in the dialog (e.g. 2026-12-01) and create the quote.',
        'Open the new quote in the Quote Builder: the site-visit date field is empty, although the lead shows the date.',
      ],
      register: ['NEW-OPS-4'],
      async run(t) {
        const l = await lead(t, { booking_id: 'LAB3001' });
        const date = '2026-12-01';
        const r = await callAs(t, 'rep1@example.com', 'createQuoteFromLead', { lead_id: l.id, force: true, site_visit_date: date }, 'user');
        const q = await t.get('Quote', r.json?.quote_id);
        const leadAfter = await t.get('Lead', l.id);
        const reports = (await t.all('QuoteReport')).filter((x) => x.quote_id === q?.id);
        // The lead's site_visit_date changed from empty to a date, so the automation's
        // condition (site_visit_date in changed fields and not null) applies.
        const wf = t.workflow('Notify Site Visit Date to Consultant');
        const m = await t.mark();
        const fired = await t.fire('Notify Site Visit Date to Consultant', { entity_id: l.id, data: leadAfter, old_data: l, type: 'update' });
        const d = await t.since(m);
        const reportDate = reports[0]?.site_visit_date || '';
        const bad = reports.length === 1 && reportDate !== date;
        return t.result({
          result: !q ? t.INFO : (bad ? t.YES : t.NO),
          steps: [
            'A fake lead with no site-visit date, assigned to rep1.',
            `rep1 creates a quote in the New Quote dialog with site-visit date ${date} (createQuoteFromLead with site_visit_date).`,
            `The lead's site-visit date changed, so the automation "${wf.name}" fires (condition: site_visit_date changed and is set), calling ${fired.runs[0]?.function_name}.`,
          ],
          expected: `Quote, lead and the quote's report all hold ${date}; the consultant gets one "Site visit scheduled" email.`,
          observed: `Quote site_visit_date = ${q?.site_visit_date || '(blank)'}; lead site_visit_date = ${leadAfter?.site_visit_date || '(blank)'}; quote report site_visit_date = ${reportDate || '(blank)'} (${reports.length} report). Automation answered: ${JSON.stringify(fired.runs[0]?.json)}. Emails: ${emailsOf(d).map((e) => `"${e.subject}" to ${e.to}${e.cc ? ` (cc ${e.cc})` : ''}`).join('; ') || 'none'}.`,
          evidence: { automation_response: fired.runs[0]?.json },
          code: {
            says: 'The function works out siteVisitDate from the dialog and uses it for the quote and the lead, but builds the report from lead.site_visit_date, the lead\'s old (here empty) value read before the update.',
            excerpts: [
              at(t, CREATE, /const siteVisitDate = requestedSiteVisitDate/, 0, 1, 'The date from the dialog'),
              at(t, CREATE, /QuoteReport\.create\(\{/, 1, 6, 'Report uses the lead\'s old date'),
            ],
          },
          table: {
            title: 'Where the site-visit date ended up',
            columns: [['record', 'Record'], ['site_visit_date', 'Site-visit date']],
            rows: [
              { record: `Quote ${q?.quote_number || ''}`, site_visit_date: q?.site_visit_date || '(blank)' },
              { record: 'Lead', site_visit_date: leadAfter?.site_visit_date || '(blank)' },
              { record: 'Quote report', site_visit_date: reportDate || '(blank)' },
            ],
            highlight: ['site_visit_date'],
          },
          where: `${CREATE}:${t.findLines(CREATE, /QuoteReport\.create\(\{/)[0]}; ${NOTIFY}`,
          related: 'NEW-OPS-4. (The editor reading the date only from the report is a separate front-end item, not tested here.)',
        });
      },
    },
    {
      id: 'Q03', area: 'Creating the quote', title: 'A second quote option for the same lead gets its own number; an automatic retry adds nothing',
      plain: 'A rep may price several options for one customer. Each New Quote click makes a new quote numbered TC-<booking>, TC-<booking>-2, ... An automatic or repeated call without the explicit New Quote flag returns the existing quote instead of making another.',
      why: 'Duplicate quotes for one visit confuse the rep and the customer; overwriting an option would lose work.',
      see: 'The lead shows two quotes with different numbers; no third one appeared.',
      impact: 'Works today. If it regressed, a retry or double click would create duplicate quotes for one visit (confusing the customer and the rep), or a second option would overwrite the first and lose work.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173 and open a lead.',
        'Click New Quote twice (two options for the same customer).',
        'The lead lists two quotes, TC-<booking> and TC-<booking>-2, and no third one appears after a page reload.',
      ],
      register: [],
      async run(t) {
        const l = await lead(t, { booking_id: 'LAB4001' });
        const r1 = await callAs(t, 'rep1@example.com', 'createQuoteFromLead', { lead_id: l.id, force: true }, 'user');
        const r2 = await callAs(t, 'rep1@example.com', 'createQuoteFromLead', { lead_id: l.id, force: true }, 'user');
        const r3 = await callAs(t, 'rep1@example.com', 'createQuoteFromLead', { lead_id: l.id }, 'user');
        const qs = (await t.all('Quote')).filter((q) => q.lead_id === l.id);
        const nums = qs.map((q) => q.quote_number);
        const ok = qs.length === 2 && nums.includes('TC-LAB4001') && nums.includes('TC-LAB4001-2') && r3.json?.skipped === true;
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            'A fake lead with booking ID LAB4001.',
            'rep1 clicks New Quote twice (explicit action, force = true).',
            'The same function is called a third time without force, as an automatic retry would.',
          ],
          expected: 'Two quotes, TC-LAB4001 and TC-LAB4001-2; the third call creates nothing and points to an existing quote.',
          observed: `Quotes on the lead: ${nums.join(', ') || 'none'}. Third call: ${JSON.stringify(r3.json).slice(0, 160)}.`,
          code: {
            says: 'nextFreeQuoteNumber keeps the plain number for the first quote and adds -2, -3 for later ones. Without force, a quote made in the last minute for the same visit, or a lead already flagged as having a quote, is returned instead of creating one.',
            excerpts: [
              at(t, CREATE, /if \(taken\.size === 0 && !\(await takenOnServer\(base\)\)\) return base;/, 0, 6, 'Next free number'),
              at(t, CREATE, /if \(lead\.quote_created_from_site_visit && !force\)/, 0, 9, 'Non-forced call returns the existing quote'),
            ],
          },
          table: { title: 'Quotes on the lead', columns: [['quote_number', 'Quote'], ['status', 'Status'], ['sales_rep_email', 'Rep']], rows: qs, highlight: ['quote_number'] },
          where: CREATE,
          related: 'No issue.',
        });
      },
    },

    // ───────────────────────────────────────────── merging quotes
    {
      id: 'Q04', area: 'Merged quotes', title: 'Customer signs an old $13,560 quote link and is sold the merged $30,510 quote instead',
      plain: 'After two quotes are merged, the customer can still open the old link to the first quote. Signing it moves the signature onto the merged quote, marks that Sold and locks its higher price.',
      why: 'The customer is contracted for a price and scope they never saw. This is a legal and trust problem on every merged job.',
      see: 'The merged quote shows Sold with the customer\'s signature and a locked total of $30,510; the old quote stays Merged.',
      impact: 'A customer who signs an old link is contracted, locked and billed for a merged quote they never saw ($30,510 instead of $13,560). This is a legal and trust problem on every merged job and can void the contract.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173. Send quote A to a test customer address, then merge quote A with another quote B of the same customer (Quotes page, select both, Merge).',
        'Log out. Open quote A\'s old customer link (/public-quote/<A id>) and sign it.',
        'Log in again and open the merged quote: it is Sold, carries the customer\'s signature and a locked total equal to the merged price.',
      ],
      register: ['NEW-JRN-1', 'D7', 'S3'],
      async run(t) {
        const a = await quote(t, { quote_number: 'Q-LAB-A', status: 'Sent', subtotal: 12000, tax_amount: 1560, total: 13560 });
        const b = await quote(t, { quote_number: 'Q-LAB-B', status: 'Sent', renovation_type: 'Kitchen', subtotal: 15000, tax_amount: 1950, total: 16950 });
        await serviceLine(t, a.id, 'BATHROOM RENOVATION', 12000);
        await serviceLine(t, b.id, 'KITCHEN RENOVATION', 15000);
        const mr = await callAs(t, 'rep1@example.com', 'mergeQuotes', { quoteIds: [a.id, b.id] }, 'user');
        const mId = mr.json?.mergedQuoteId;
        const seen = await t.call('getPublicQuoteData', { quote_id: a.id });
        const sr = await t.call('submitCustomerSignature', { quote_id: a.id, customer_signature: 'data:image/png;base64,TEST', customer_signature_date: '2026-11-28', customer_printed_name: 'PAT EXAMPLE' });
        const m = mId ? await t.get('Quote', mId) : null;
        const aAfter = await t.get('Quote', a.id);
        const locks = await t.all('ContractValueLock');
        const lockM = locks.find((x) => x.quote_id === mId);
        const shownTotal = seen.json?.quote?.total;
        const bad = m?.status === 'Sold' && Number(m.total) !== Number(shownTotal);
        return t.result({
          result: !mId ? t.INFO : (bad ? t.YES : t.NO),
          steps: [
            'Two fake Sent quotes for PAT EXAMPLE: A bathroom $12,000 + tax = $13,560, B kitchen $15,000 + tax = $16,950.',
            'rep1 merges A and B (mergeQuotes).',
            'The customer opens A\'s old link (getPublicQuoteData with A\'s id) and signs it (submitCustomerSignature with A\'s id).',
          ],
          expected: 'Signing an old, merged-away quote is refused with a "this quote was replaced" message; nothing is sold the customer did not see.',
          observed: `Merge: HTTP ${mr.status}, merged quote ${m?.quote_number || '(none)'} total ${money(m?.total)}. The old link showed quote ${seen.json?.quote?.quote_number} with total ${money(shownTotal)} (status ${seen.json?.quote?.status}). Signing answered HTTP ${sr.status}. Merged quote now: status ${m?.status}, signed by "${m?.customer_printed_name || ''}", contract lock total ${money(lockM?.original?.total)}. Old quote A: status ${aAfter?.status}.`,
          code: {
            says: 'When the signed quote is Merged, the function looks up the merged quote that contains it and writes the signature and Sold status there, then freezes that quote\'s value. It never checks that the customer saw that quote.',
            excerpts: [
              at(t, SIGN, /if \(existingQuote\.status === 'Merged'\)/, 1, 15, 'Signature redirected to the merged quote'),
              at(t, SIGN, /const updateData: Record<string, unknown>/, 0, 5, 'Merged quote marked Sold'),
            ],
          },
          table: {
            title: 'Quotes after the signature',
            columns: [['quote_number', 'Quote'], ['status', 'Status'], ['total', 'Total'], ['customer_printed_name', 'Signed by'], ['contract_value_locked', 'Locked']],
            rows: [aAfter, await t.get('Quote', b.id), m].filter(Boolean).map((q) => ({ ...q, total: money(q.total) })),
            highlight: ['status', 'total'],
          },
          where: `${SIGN}:${t.findLines(SIGN, /if \(existingQuote\.status === 'Merged'\)/)[0]}`,
          related: 'NEW-JRN-1 (also D7, S3).',
          evidence: { merge: mr.json, signature: sr.json?.success ?? sr.json, lock: lockM ? t.pick(lockM, ['quote_id', 'locked_trigger', 'locked_by']) : null },
        });
      },
    },
    {
      id: 'Q05', area: 'Merged quotes', title: 'Merged quote loses the city, postal code and access codes',
      plain: 'When quotes are merged, the new merged quote copies only some customer fields. City, postal code, lockbox code, buzz code and parking instructions are dropped.',
      why: 'Crews and contracts read these from the merged quote. A crew arrives without the lockbox or buzz code; BC and Alberta contracts miss the postal code.',
      see: 'Open the merged quote: city, postal code and access details are empty although the original quote had them.',
      impact: 'Crews arrive without the lockbox or buzz code and lose time or a visit, and contracts built from the merged quote miss the city and postal code.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173. Have two quotes for one customer with city, postal code, lockbox code, buzz code and parking instructions filled in.',
        'On the Quotes page select both and click Merge.',
        'Open the merged quote: city, postal code and all access fields are empty.',
      ],
      register: ['NEW-JRN-9'],
      async run(t) {
        const fields = { customer_city: 'TESTVILLE', customer_postal_code: 'A1A 1A1', lockbox_code: '0000', buzz_code: '#101', parking_instructions: 'TEST DRIVEWAY' };
        const a = await quote(t, { quote_number: 'Q-LAB-C', ...fields });
        const b = await quote(t, { quote_number: 'Q-LAB-D', renovation_type: 'Kitchen', ...fields });
        await serviceLine(t, a.id, 'BATHROOM RENOVATION', 10000);
        await serviceLine(t, b.id, 'KITCHEN RENOVATION', 8000);
        const mr = await callAs(t, 'rep1@example.com', 'mergeQuotes', { quoteIds: [a.id, b.id] }, 'user');
        const m = mr.json?.mergedQuoteId ? await t.get('Quote', mr.json.mergedQuoteId) : null;
        const lost = Object.keys(fields).filter((k) => !m?.[k]);
        const rows = Object.keys(fields).map((k) => ({ field: k, original: fields[k], merged: m?.[k] || '(blank)' }));
        return t.result({
          result: !m ? t.INFO : (lost.length ? t.YES : t.NO),
          steps: [
            'Two fake quotes for the same customer, both with city, postal code, lockbox code, buzz code and parking instructions.',
            'rep1 merges them (mergeQuotes).',
          ],
          expected: 'The merged quote keeps every customer, address and access field of the original.',
          observed: `Merged quote ${m?.quote_number || '(none)'} (HTTP ${mr.status}). Fields lost: ${lost.join(', ') || 'none'}.`,
          code: {
            says: 'mergeQuotes builds the merged quote from a fixed list of fields of the first quote. The list has name, email, phone and street address, but not city, postal code or any access field.',
            excerpts: [at(t, MERGE, /const mergedQuote = await base44\.entities\.Quote\.create\(\{/, 0, 18, 'Fields copied to the merged quote')],
          },
          table: { title: 'Original vs merged quote', columns: [['field', 'Field'], ['original', 'Original quote'], ['merged', 'Merged quote']], rows, highlight: ['merged'] },
          where: `${MERGE}:${t.findLines(MERGE, /const mergedQuote = await base44\.entities\.Quote\.create\(\{/)[0]}`,
          related: 'NEW-JRN-9.',
        });
      },
    },
    {
      id: 'Q06', area: 'Merged quotes', title: 'A sales rep can merge a Sold job, which then shows as "Merged" and drops out of sold jobs',
      plain: 'Anyone with a login to the app, whatever their role — including a subcontractor or installer account — can merge quotes, including a quote already Sold. The sold quote\'s status is overwritten with "Merged" and the new merged quote starts as "New" with $0 commission.',
      why: 'A sold job disappears from sold reports, payment tracking and commission, with no record it was ever sold.',
      see: 'The Sold quote now reads Merged; the new merged quote is New.',
      impact: 'A sold, paid job can vanish from sold reports, payment tracking and commission with one merge by any login (any rep, or any other role), and the new merged quote starts as an unsold "New" quote with $0 commission.',
      reproduce: [
        'Log in as an ordinary rep at http://127.0.0.1:5173 and have one Sold quote and one unsold quote for the same customer.',
        'On the Quotes page select both and click Merge: no warning, no refusal.',
        'Open the sold quote: status Merged. Open the new merged quote: status New, commission $0.',
      ],
      register: ['D26'],
      async run(t) {
        const sold = await quote(t, { quote_number: 'Q-LAB-SOLD', status: 'Sold', sold_date: '2026-11-20', subtotal: 20000, tax_amount: 2600, total: 22600, commission_amount: 1500 });
        const other = await quote(t, { quote_number: 'Q-LAB-ADD', renovation_type: 'Tiles' });
        await serviceLine(t, sold.id, 'BATHROOM RENOVATION', 20000);
        await serviceLine(t, other.id, 'TILE BACKSPLASH', 2000);
        const mr = await callAs(t, 'rep1@example.com', 'mergeQuotes', { quoteIds: [sold.id, other.id] }, 'user');
        const soldAfter = await t.get('Quote', sold.id);
        const m = mr.json?.mergedQuoteId ? await t.get('Quote', mr.json.mergedQuoteId) : null;
        const bad = mr.status === 200 && soldAfter?.status === 'Merged';
        return t.result({
          result: bad ? t.YES : t.NO,
          steps: [
            'A fake Sold quote ($22,600, commission $1,500, sold 2026-11-20) and a small unsold tile quote, both rep1\'s.',
            'rep1 (an ordinary sales rep) merges them (mergeQuotes).',
          ],
          expected: 'The merge is refused (or needs a manager) because one quote is already sold.',
          observed: `Merge answered HTTP ${mr.status}. Sold quote now: status ${soldAfter?.status}. Merged quote ${m?.quote_number || '(none)'}: status ${m?.status ?? '-'}, total ${money(m?.total)}, commission ${money(m?.commission_amount)}.`,
          code: {
            says: 'The only checks are that the caller is signed in and that no quote is already Merged. Sold quotes are not refused; every source is then set to Merged with the service role, and the new quote is created as New with commission 0.',
            excerpts: [
              at(t, MERGE, /const alreadyMerged = quotes\.filter/, 0, 6, 'Only "already merged" is refused'),
              at(t, MERGE, /quoteIds\.map\(id => base44\.asServiceRole\.entities\.Quote\.update\(id, \{ status: 'Merged' \}\)/, 1, 3, 'Every source becomes Merged'),
            ],
          },
          table: {
            title: 'Quotes after the merge',
            columns: [['quote_number', 'Quote'], ['status', 'Status'], ['sold_date', 'Sold date'], ['total', 'Total'], ['commission_amount', 'Commission']],
            rows: [soldAfter, await t.get('Quote', other.id), m].filter(Boolean).map((q) => ({ ...q, total: money(q.total), commission_amount: money(q.commission_amount) })),
            highlight: ['status', 'commission_amount'],
          },
          where: `${MERGE}:${t.findLines(MERGE, /const alreadyMerged = quotes\.filter/)[0]}`,
          related: 'D26. (Whether a merge that fails half-way leaves a mess is a separate item, not tested here.)',
        });
      },
    },
    {
      id: 'Q07', area: 'Merged quotes', title: 'Merging a tax-exempt (0%) quote charges 13% tax on the merged quote',
      plain: 'The merged quote takes its tax rate from the first quote, but a rate of 0 is treated as "missing" and replaced by 13%.',
      why: 'A tax-exempt customer is quoted and contracted with tax they should not pay.',
      see: 'The merged quote shows a 13% tax rate and tax added, while both originals were at 0%.',
      impact: 'Tax-exempt customers (for example First Nations status or exempt organisations) are quoted and contracted with 13% tax they do not owe, $1,950 on a $15,000 job.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173 and set the tax rate of two quotes of one customer to 0%.',
        'On the Quotes page select both and click Merge.',
        'Open the merged quote: tax rate 13% and tax added to the total.',
      ],
      register: ['M6'],
      async run(t) {
        const a = await quote(t, { quote_number: 'Q-LAB-EX1', tax_rate: 0, subtotal: 10000, tax_amount: 0, total: 10000 });
        const b = await quote(t, { quote_number: 'Q-LAB-EX2', tax_rate: 0, renovation_type: 'Kitchen', subtotal: 5000, tax_amount: 0, total: 5000 });
        await serviceLine(t, a.id, 'BATHROOM RENOVATION', 10000);
        await serviceLine(t, b.id, 'KITCHEN RENOVATION', 5000);
        const mr = await callAs(t, 'rep1@example.com', 'mergeQuotes', { quoteIds: [a.id, b.id] }, 'user');
        const m = mr.json?.mergedQuoteId ? await t.get('Quote', mr.json.mergedQuoteId) : null;
        const bad = m && Number(m.tax_rate) !== 0;
        return t.result({
          result: !m ? t.INFO : (bad ? t.YES : t.NO),
          steps: ['Two fake tax-exempt quotes (tax rate 0%): $10,000 and $5,000.', 'rep1 merges them (mergeQuotes).'],
          expected: 'Merged quote at 0% tax: subtotal $15,000, tax $0, total $15,000.',
          observed: `Merged quote ${m?.quote_number || '(none)'}: tax rate ${m?.tax_rate}%, subtotal ${money(m?.subtotal)}, tax ${money(m?.tax_amount)}, total ${money(m?.total)}.`,
          code: {
            says: '"primary.tax_rate || 13" treats 0 the same as no value, so an exempt quote becomes 13%.',
            excerpts: [at(t, MERGE, /const tax_rate = primary\.tax_rate \|\| 13;/, 0, 4, 'A 0% rate becomes 13%')],
          },
          table: {
            title: 'Tax before and after the merge',
            columns: [['quote_number', 'Quote'], ['tax_rate', 'Tax %'], ['subtotal', 'Subtotal'], ['tax_amount', 'Tax'], ['total', 'Total']],
            rows: [a, b, m].filter(Boolean).map((q) => ({ ...q, subtotal: money(q.subtotal), tax_amount: money(q.tax_amount), total: money(q.total) })),
            highlight: ['tax_rate', 'tax_amount'],
          },
          where: `${MERGE}:${t.findLines(MERGE, /const tax_rate = primary\.tax_rate \|\| 13;/)[0]}`,
          related: 'M6.',
        });
      },
    },

    // ───────────────────────────────────────────── follow-ups
    {
      id: 'Q08', area: 'Quote follow-ups', title: 'Unopened quote gets one follow-up after a day; opened and week-old quotes get none',
      plain: 'Every 6 hours an automation emails customers whose quote was sent 1 to 7 days ago and who have not opened it. It sends once per quote and tells the rep.',
      why: 'A nudge helps close sales; repeated nudges or nudging a customer who already read the quote would annoy them.',
      see: 'Email log: one follow-up to the customer of the unopened quote and one confirmation to the rep; nothing for the other two quotes, and nothing more on the second run.',
      impact: 'Works today. If it regressed, customers would be nudged repeatedly or after already reading the quote, which annoys them and can count as unwanted marketing email.',
      reproduce: [
        '(developer) Create three Sent quotes: one sent 30 hours ago and not opened, one sent 30 hours ago and opened, one sent 9 days ago.',
        '(developer) Run the scheduled function sendQuoteFollowUp with an empty payload (the "Quote Follow-Up Reminder" automation runs it every 6 hours).',
        'Check Email Logs in the app at http://127.0.0.1:5173 as admin: one follow-up to the first customer and one confirmation to the rep; nothing for the other two.',
        '(developer) Run it again: no new emails.',
      ],
      register: [],
      async run(t) {
        const unopened = await quote(t, { quote_number: 'Q-LAB-F1', status: 'Sent', last_sent_at: iso(30 * 60 * 60 * 1000) });
        const opened = await quote(t, { quote_number: 'Q-LAB-F2', status: 'Sent', last_sent_at: iso(30 * 60 * 60 * 1000), customer_name: 'LEE EXAMPLE', customer_email: 'lee.example@example.test' });
        const old = await quote(t, { quote_number: 'Q-LAB-F3', status: 'Sent', last_sent_at: iso(9 * DAY), customer_name: 'KIM EXAMPLE', customer_email: 'kim.example@example.test' });
        await t.svc().QuoteView.create({ quote_id: opened.id, quote_number: 'Q-LAB-F2', viewer_email: 'lee.example@example.test', view_start: iso(20 * 60 * 60 * 1000) });
        const wf = t.workflow('Quote Follow-Up Reminder');
        const m1 = await t.mark();
        const run1 = await t.fire('Quote Follow-Up Reminder', {});
        const d1 = await t.since(m1);
        const m2 = await t.mark();
        const run2 = await t.fire('Quote Follow-Up Reminder', {});
        const d2 = await t.since(m2);
        const toCustomer = (d, addr) => d.emails.filter((e) => JSON.stringify(e.to || '').includes(addr)).length;
        const ok = toCustomer(d1, 'pat.example@example.test') === 1 && toCustomer(d1, 'lee.example') === 0 && toCustomer(d1, 'kim.example') === 0 && d2.emails.length === 0;
        const logs = (await t.all('EmailLog')).filter((x) => x.details === 'auto_quote_follow_up');
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            'Three fake Sent quotes: F1 sent 30 hours ago, not opened; F2 sent 30 hours ago and opened by the customer; F3 sent 9 days ago, not opened.',
            `The scheduled automation "${wf.name}" (cron ${wf.trigger?.config?.cron_expression}, ${wf.trigger?.config?.timezone}) fires, calling sendQuoteFollowUp.`,
            'It fires a second time, as it would 6 hours later.',
          ],
          expected: 'First run: one follow-up to F1\'s customer plus a confirmation to the rep; nothing for F2 (already opened) or F3 (outside the 1–7 day window). Second run: no emails.',
          observed: `Run 1: ${JSON.stringify(run1.runs[0]?.json)}; emails: ${d1.emails.map((e) => `"${e.subject}" to ${e.to}`).join('; ') || 'none'}. Run 2: ${JSON.stringify(run2.runs[0]?.json)}; ${d2.emails.length} emails.`,
          code: {
            says: 'For each Sent quote it skips those sent under 24 hours or over 7 days ago, those already followed up (an EmailLog marked auto_quote_follow_up), those with a recorded view and those with a customer reply.',
            excerpts: [
              at(t, FOLLOW, /const MIN_AGE_MS/, 0, 2, 'The 24-hour to 7-day window'),
              at(t, FOLLOW, /for \(const q of sent\) \{/, 0, 21, 'Skip rules'),
            ],
          },
          table: { title: 'Follow-up log entries', columns: [['quote_number', 'Quote'], ['recipient_email', 'To'], ['status', 'Status'], ['subject', 'Subject']], rows: logs, highlight: ['quote_number'] },
          where: FOLLOW,
          related: 'No issue. (Whether follow-ups need the customer\'s consent is a legal question, not tested here.)',
          note: 'A quote that was never caught in its 1–7 day window (for example if the job was down) is never followed up later. The schedule also sends at midnight and 6 a.m. Toronto time.',
        });
      },
    },
    {
      id: 'Q09', area: 'Quote follow-ups', title: 'After the customer signs one option, the other option is still followed up and can be signed too',
      plain: 'A customer receives two options for the same job and signs one. The other option stays "Sent": the follow-up automation still emails the customer about it, and signing it makes a second Sold contract.',
      why: 'Two contracts, two payment schedules and two commissions for one job, and a confusing email to a customer who already signed.',
      see: 'Both options read Sold, each with its own contract lock; the customer got a follow-up about the second option after signing the first.',
      impact: 'One job can end up with two signed contracts, two payment schedules and two commissions, and a customer who already signed is emailed about the option they did not choose.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173 and send two options for the same lead to a test customer address.',
        'Log out; open option 1\'s customer link and sign it.',
        '(developer) Run sendQuoteFollowUp (the follow-up automation): the customer is emailed about option 2.',
        'Open option 2\'s customer link and sign it: it is accepted. Both quotes now read Sold.',
      ],
      register: ['NEW-JRN-7'],
      async run(t) {
        const l = await lead(t, { booking_id: 'LAB9001' });
        const opt1 = await quote(t, { quote_number: 'TC-LAB9001', lead_id: l.id, status: 'Sent', last_sent_at: iso(30 * 60 * 60 * 1000), subtotal: 18000, tax_amount: 2340, total: 20340 });
        const opt2 = await quote(t, { quote_number: 'TC-LAB9001-2', lead_id: l.id, status: 'Sent', last_sent_at: iso(30 * 60 * 60 * 1000), subtotal: 24000, tax_amount: 3120, total: 27120 });
        await serviceLine(t, opt1.id, 'BATHROOM BASIC', 18000);
        await serviceLine(t, opt2.id, 'BATHROOM PREMIUM', 24000);
        const s1 = await t.call('submitCustomerSignature', { quote_id: opt1.id, customer_signature: 'data:image/png;base64,TEST', customer_printed_name: 'PAT EXAMPLE' });
        const m = await t.mark();
        await t.fire('Quote Follow-Up Reminder', {});
        const d = await t.since(m);
        const followed = d.emails.filter((e) => String(e.subject || '').includes('TC-LAB9001-2') && JSON.stringify(e.to).includes('pat.example'));
        const s2 = await t.call('submitCustomerSignature', { quote_id: opt2.id, customer_signature: 'data:image/png;base64,TEST', customer_printed_name: 'PAT EXAMPLE' });
        const q1 = await t.get('Quote', opt1.id);
        const q2 = await t.get('Quote', opt2.id);
        const locks = (await t.all('ContractValueLock')).filter((x) => [opt1.id, opt2.id].includes(x.quote_id));
        const bad = followed.length > 0 || (q1?.status === 'Sold' && q2?.status === 'Sold');
        return t.result({
          result: bad ? t.YES : t.NO,
          steps: [
            'One fake lead with two Sent options, both sent 30 hours ago: basic $20,340 and premium $27,120.',
            'The customer signs the basic option (submitCustomerSignature).',
            'The scheduled automation "Quote Follow-Up Reminder" fires (sendQuoteFollowUp).',
            'The customer then also signs the premium option from its link.',
          ],
          expected: 'Once one option is signed, the other is closed: no follow-up about it, and signing it is refused.',
          observed: `Basic signed: HTTP ${s1.status}. Follow-up emails about the premium option: ${followed.length} (${followed.map((e) => `"${e.subject}" to ${e.to}`).join('; ') || 'none'}). Premium signed: HTTP ${s2.status}. Statuses now: basic ${q1?.status}, premium ${q2?.status}. Contract locks: ${locks.length} (${locks.map((x) => money(x.original?.total)).join(' + ')}).`,
          code: {
            says: 'The follow-up job looks only at the quote\'s own status (Sent), not at whether another quote on the same lead was signed. The signing function only refuses a quote that is itself Sold or Cancelled; it never looks at sibling quotes.',
            excerpts: [
              at(t, FOLLOW, /const sent = await base44\.asServiceRole\.entities\.Quote\.filter\(\{ status: 'Sent' \}/, 0, 1, 'Every Sent quote is a follow-up candidate'),
              at(t, SIGN, /const unsignableStatuses = /, 1, 5, 'Signing checks only this quote'),
            ],
          },
          table: {
            title: 'The two options after both signatures',
            columns: [['quote_number', 'Quote'], ['status', 'Status'], ['total', 'Total'], ['contract_value_locked', 'Locked']],
            rows: [q1, q2].filter(Boolean).map((q) => ({ ...q, total: money(q.total) })),
            highlight: ['status'],
          },
          where: `${FOLLOW}:${t.findLines(FOLLOW, /status: 'Sent' \}/)[0]}; ${SIGN}:${t.findLines(SIGN, /const unsignableStatuses = /)[0]}`,
          related: 'NEW-JRN-7.',
        });
      },
    },

    // ───────────────────────────────────────────── stale quotes
    {
      id: 'Q10', area: 'Stale quotes', title: 'Daily clean-up stops archiving once 25 reactivated old quotes sit at the front of its list',
      plain: 'The daily clean-up moves unsold quotes older than 60 days to Auto-Archived. It picks them oldest first, 25 at a time. A quote a rep brought back from the archive recently still looks old (it goes by the date the quote was created), so it is picked but then skipped. If all 25 in a batch are skipped, the job stops, and quotes behind them are never archived.',
      why: 'Stale quotes pile up on the active list for good once enough reactivated quotes accumulate; the list the reps work from stops being cleaned.',
      see: 'The 70-day-old unsold quote is still active after the job ran.',
      impact: 'Once 25 reactivated old quotes accumulate, the daily clean-up stops archiving for good, so stale prices stay on the reps\' active list and can be sent or signed.',
      reproduce: [
        '(developer) Create 25 unsold quotes older than 100 days that a rep reactivated in the last week, and one unsold quote 70 days old.',
        '(developer) Run processQuoteLifecycle as an admin (the "Quote Lifecycle" automation runs it daily).',
        'Log in as admin at http://127.0.0.1:5173 and open the Quotes list: the 70-day-old quote is still active, not Auto-Archived.',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        const ids = [];
        for (let i = 0; i < 25; i++) {
          const q = await quote(t, { quote_number: `Q-LAB-R${String(i + 1).padStart(2, '0')}`, customer_name: `REACTIVATED EXAMPLE ${i + 1}`, lifecycle_reactivated_at: iso(5 * DAY) });
          await setFields(t, 'Quote', q.id, { created_date: iso((100 + i) * DAY) });
          ids.push(q.id);
        }
        const stale = await quote(t, { quote_number: 'Q-LAB-STALE', customer_name: 'STALE EXAMPLE' });
        await setFields(t, 'Quote', stale.id, { created_date: iso(70 * DAY) });
        const wf = t.workflow('Quote Lifecycle');
        const asConfigured = await t.fire('Quote Lifecycle', {});
        const r = await callAs(t, 'admin.lab@example.test', 'processQuoteLifecycle', {}, 'admin');
        const after = await t.get('Quote', stale.id);
        const reactivated = (await t.all('Quote')).filter((q) => ids.includes(q.id));
        const reArchived = reactivated.filter((q) => q.lifecycle_state === 'archived').length;
        const bad = r.status === 200 && after?.lifecycle_state !== 'archived';
        return t.result({
          result: r.status !== 200 ? t.INFO : (bad ? t.YES : t.NO),
          steps: [
            '25 fake unsold quotes created 100–124 days ago and reactivated by a rep 5 days ago (so not due for archiving).',
            'One fake unsold quote created 70 days ago and never touched (due for archiving).',
            `The scheduled automation "${wf.name}" (${wf.trigger?.config?.cron_expression} ${wf.trigger?.config?.timezone}) fires as configured, with no signed-in user.`,
            'The job (processQuoteLifecycle) is then run as an admin, which is what the code expects.',
          ],
          expected: 'The reactivated quotes stay active; the 70-day-old quote is moved to Auto-Archived.',
          observed: `With no user the job answered HTTP ${asConfigured.runs[0]?.status} ${JSON.stringify(asConfigured.runs[0]?.json)}. As admin: HTTP ${r.status} ${JSON.stringify(r.json)}. 70-day-old quote: lifecycle_state = ${after?.lifecycle_state || '(active)'}. Reactivated quotes archived: ${reArchived} of 25.`,
          code: {
            says: 'The server filter picks candidates by creation date, oldest first, 25 per batch. The reactivation date is checked only afterwards, so the 25 reactivated quotes fill the batch and are all skipped. "No progress" then ends the loop, and the next batch (with the truly stale quote) is never read.',
            excerpts: [
              at(t, LIFE, /archiveCandidateFilter\(now\),/, 2, 5, 'Candidates: oldest by creation date, 25 at a time'),
              at(t, LIFE, /if \(processed === 0\) break; \/\/ no progress/, 0, 2, 'A batch with nothing archived ends the run'),
              at(t, LIFELIB, /export function lifecycleReferenceDate/, 0, 4, 'Reactivation date only used after the read'),
            ],
          },
          table: {
            title: 'Quotes after the job (first three reactivated and the stale one)',
            columns: [['quote_number', 'Quote'], ['created_date', 'Created'], ['lifecycle_reactivated_at', 'Reactivated'], ['lifecycle_state', 'Lifecycle']],
            rows: [...reactivated.slice(0, 3), after].filter(Boolean).map((q) => ({ ...q, created_date: String(q.created_date).slice(0, 10), lifecycle_reactivated_at: q.lifecycle_reactivated_at ? String(q.lifecycle_reactivated_at).slice(0, 10) : '', lifecycle_state: q.lifecycle_state || '(active)' })),
            highlight: ['lifecycle_state'],
          },
          where: `${LIFE}:${t.findLines(LIFE, /archiveCandidateFilter\(now\),/)[0]},${t.findLines(LIFE, /if \(processed === 0\) break; \/\/ no progress/)[0]}; ${LIFELIB}`,
          related: 'New.',
          note: 'Base44 runs this automation as the workflow\'s creator (per the code\'s comment); locally there is no such identity, so the no-user call is refused. Whether the live run is refused the same way needs a live check of the automation\'s run history. The same stall happens with 25 old unsold quotes that have a payment recorded.',
        });
      },
    },

    // ───────────────────────────────────────────── line items and deletion
    {
      id: 'Q11', area: 'Line items', title: 'A line-item save with no lists deletes every line on the quote',
      plain: 'The line-item save reads a save request that contains no lines as "the quote now has no lines". A request that names only the quote wipes every service and material line on it.',
      why: 'One malformed save, from a script or a future screen bug, erases a quote\'s whole scope with no way to restore it.',
      see: 'Open the quote: the service and material sections are empty.',
      impact: 'One malformed save (a script, a future screen bug, a network retry with an empty body) erases a quote\'s whole scope with no undo. Rebuilding it costs the rep hours and risks wrong prices.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173 and open a quote with several service and material lines.',
        '(developer) Call saveQuoteLineItems as that rep with only { quoteId: <id> } (no services or materials lists).',
        'Reload the quote: every service and material line is gone.',
      ],
      register: ['RT-3'],
      async run(t) {
        const q = await quote(t, { quote_number: 'Q-LAB-LINES', subtotal: 9000, total: 10170 });
        await serviceLine(t, q.id, 'DEMOLITION', 2000);
        await serviceLine(t, q.id, 'TILE INSTALL', 4000);
        await serviceLine(t, q.id, 'PLUMBING', 3000);
        await t.svc().MaterialLineItem.create({ quote_id: q.id, material: 'TEST TILE', quantity: 10, unit_price: 20 });
        await t.svc().MaterialLineItem.create({ quote_id: q.id, material: 'TEST GROUT', quantity: 2, unit_price: 15 });
        const before = { s: (await t.all('ServiceLineItem')).filter((x) => x.quote_id === q.id).length, m: (await t.all('MaterialLineItem')).filter((x) => x.quote_id === q.id).length };
        const r = await callAs(t, 'rep1@example.com', 'saveQuoteLineItems', { quoteId: q.id }, 'user');
        const after = { s: (await t.all('ServiceLineItem')).filter((x) => x.quote_id === q.id).length, m: (await t.all('MaterialLineItem')).filter((x) => x.quote_id === q.id).length };
        const bad = r.status === 200 && after.s + after.m < before.s + before.m;
        return t.result({
          result: bad ? t.YES : t.NO,
          steps: ['A fake unsold quote with 3 service lines and 2 material lines.', 'rep1 (the quote\'s rep) calls saveQuoteLineItems with only the quote id (no lists).'],
          expected: 'The call is refused, or nothing is deleted, because it carries no line items.',
          observed: `Save answered HTTP ${r.status}. Service lines ${before.s} → ${after.s}; material lines ${before.m} → ${after.m}.`,
          code: {
            says: 'Missing lists become empty lists, and with no manageLineIds every stored row counts as "managed", so every stored row that is not in the (empty) payload is deleted.',
            excerpts: [
              at(t, SAVE, /\(Array\.isArray\(rows\) \? rows : \[\]\)/, 0, 1, 'A missing list becomes empty'),
              at(t, SAVE, /const svcToDelete = oldServices\.filter/, 0, 4, 'Every unlisted row is deleted'),
            ],
          },
          table: { title: 'Lines on the quote', columns: [['kind', 'Kind'], ['before', 'Before'], ['after', 'After']], rows: [{ kind: 'Service lines', before: before.s, after: after.s }, { kind: 'Material lines', before: before.m, after: after.m }], highlight: ['after'] },
          where: `${SAVE}:${t.findLines(SAVE, /const svcToDelete = oldServices\.filter/)[0]}`,
          related: 'RT-3.',
        });
      },
    },
    {
      id: 'Q12', area: 'Cancelling and clean-up', title: 'A sold, paid job can be cancelled and is then permanently deleted with its payment record',
      plain: 'An admin can cancel a quote that is Sold and has a payment recorded; no refund step is asked for. A separate clean-up tool permanently deletes every cancelled or inactive quote not changed for 30 days, with its lines and payment record. Nothing runs that tool on a schedule today; it runs when an admin or a script calls it.',
      why: 'A real, paid job and its payment history vanish for good, with no archive to restore from.',
      see: 'The quote, its lines and its payment report are gone: the quote no longer opens and is in no list or archive.',
      impact: 'A sold job with a $9,040 deposit can be cancelled with no refund step and, the next time the clean-up tool is run after 30 days, permanently deleted with its payment record. The money trail for a real customer payment is lost.',
      reproduce: [
        'Log in as admin at http://127.0.0.1:5173 and open a Sold quote with a deposit recorded.',
        'Click Cancel Quote, give a reason and confirm: no refund or credit step is asked for.',
        '(developer) After 30 days without changes (or with updated_date back-dated), call cleanupInactiveQuotes as admin.',
        'Search for the quote and its payment report: both are gone from the database.',
      ],
      register: ['D18', 'S9'],
      async run(t) {
        const q = await quote(t, { quote_number: 'Q-LAB-PAID', status: 'Sold', sold_date: '2026-09-01', subtotal: 20000, tax_amount: 2600, total: 22600 });
        await serviceLine(t, q.id, 'BATHROOM RENOVATION', 20000);
        await t.svc().QuoteReport.create({ quote_id: q.id, payment_1_amount: 9040, payment_1_date: '2026-09-02' });
        const c = await callAs(t, 'admin.lab@example.test', 'cancelQuote', { quote_id: q.id, cancellation_reason: 'TEST: customer changed mind' }, 'admin');
        const cancelled = await t.get('Quote', q.id);
        await setFields(t, 'Quote', q.id, { updated_date: iso(31 * DAY) });
        const cl = await callAs(t, 'admin.lab@example.test', 'cleanupInactiveQuotes', {}, 'admin');
        const gone = !(await t.get('Quote', q.id));
        const reportsLeft = (await t.all('QuoteReport')).filter((x) => x.quote_id === q.id).length;
        const linesLeft = (await t.all('ServiceLineItem')).filter((x) => x.quote_id === q.id).length;
        const bad = c.status === 200 && gone;
        return t.result({
          result: bad ? t.YES : t.NO,
          steps: [
            'A fake Sold quote ($22,600, sold 2026-09-01) with a $9,040 deposit recorded on its report.',
            'An admin cancels it (cancelQuote).',
            'The test moves its last-updated date 31 days back, as if a month passed.',
            'An admin runs the clean-up (cleanupInactiveQuotes). No automation calls it, but it can be called.',
          ],
          expected: 'Cancelling a sold, paid job needs a refund/credit step, and nothing with a payment is ever permanently deleted.',
          observed: `Cancel answered HTTP ${c.status}; quote then: status ${cancelled?.status}, is_active ${cancelled?.is_active}. Clean-up answered HTTP ${cl.status} ${JSON.stringify(cl.json)}. Quote still in database: ${gone ? 'no' : 'yes'}; payment reports left: ${reportsLeft}; service lines left: ${linesLeft}.`,
          code: {
            says: 'cancelQuote checks only the caller\'s role, not whether the quote is sold, paid or locked, and sets is_active false. cleanupInactiveQuotes deletes every inactive quote not updated in 30 days, whatever its status, with its lines and reports.',
            excerpts: [
              at(t, CANCEL, /await base44\.entities\.Quote\.update\(quote_id, \{/, 0, 4, 'Cancel: no sold or paid check, quote made inactive'),
              at(t, CLEANUP, /const quotes = await base44\.asServiceRole\.entities\.Quote\.filter\(\{/, 0, 9, 'Clean-up: every inactive quote older than 30 days'),
              at(t, CLEANUP, /const ADMIN_SECRET = /, 0, 1, 'Its secret falls back to the app id'),
            ],
          },
          table: {
            title: 'What remains of the job',
            columns: [['item', 'Item'], ['left', 'Still in database']],
            rows: [{ item: `Quote ${q.quote_number}`, left: gone ? 'no' : 'yes' }, { item: 'Payment report ($9,040 deposit)', left: reportsLeft ? 'yes' : 'no' }, { item: 'Service lines', left: String(linesLeft) }],
            highlight: ['left'],
          },
          where: `${CANCEL}:${t.findLines(CANCEL, /is_active: false,/)[0]}; ${CLEANUP}:${t.findLines(CLEANUP, /is_active: false/)[0]}`,
          related: 'D18 and S9.',
          note: 'The 30 days were simulated by back-dating the record. The clean-up\'s fallback secret (the app id) could not be tested locally.',
        });
      },
    },
  ],
};
