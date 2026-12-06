// Stage 6 (part 3): purchase orders, deliveries / ETAs, purchasing alerts and the
// Home Depot catalog lookups. Joined with materials.mjs (same key).
// Test cases run the app's real backend functions on fake data in the local test database.

const SENDPO = 'base44/functions/sendPOEmail/entry.ts';
const APPROVAL = 'base44/functions/notifyPOApprovalRequest/entry.ts';
const CCFN = 'base44/functions/getPurchasingRoleCCEmails/entry.ts';
const PDF = 'base44/functions/generatePOPdf/entry.ts';
const REMIND = 'base44/functions/materialOrderReminder/entry.ts';
const OVERDUE = 'base44/functions/alertOverdueMaterials/entry.ts';
const ETA = 'base44/functions/notifyMaterialETA/entry.ts';
const ETACH = 'base44/functions/notifyETAChange/entry.ts';
const READY = 'base44/shared/purchasingReadiness.ts';
const READY14 = 'base44/functions/alertPurchasingReadiness14Days/entry.ts';
const HIGH = 'base44/functions/notifyHighMaterialCost/entry.ts';
const HIGHLIST = 'base44/functions/getHighMaterialCostQuotes/entry.ts';
const NPO = 'base44/functions/notifyPOOrderers/entry.ts';
const LOG = 'base44/functions/logMaterialLineItemChange/entry.ts';
const DIGEST = 'base44/functions/sendMaterialChangeSummary/entry.ts';
const REQ = 'base44/functions/submitMaterialRequest/entry.ts';
const REQST = 'base44/functions/updateMaterialRequestStatus/entry.ts';
const DONE = 'base44/functions/notifyMaterialsCompletion/entry.ts';
const LOOKUP = 'base44/shared/homeDepotPriceLookup.ts';
const SEARCH = 'base44/functions/searchHomeDepotProduct/entry.ts';

// ---- Small helpers (same idea as materials.mjs / payments.mjs, not in the kit) ----
function snip(t, file, re, before, after, label) {
  const at = t.findLines(file, re)[0];
  if (!at) throw new Error(`code pattern ${re} not found in ${file}`);
  return t.codeAt(file, at - before, at + after, label);
}
const lineNo = (t, file, re) => t.findLines(file, re)[0] || '?';
const usd = (n) => (n == null || n === '' ? '(none)' : `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
/** Base44 runs functions in UTC: run date-sensitive functions with TZ=UTC (as payments.mjs does). */
async function inUTC(fn) {
  const old = process.env.TZ;
  process.env.TZ = 'UTC';
  try { return await fn(); } finally { if (old === undefined) delete process.env.TZ; else process.env.TZ = old; }
}
/** A UTC calendar date `n` days from today (YYYY-MM-DD), the date Base44 sees. */
const utcDay = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
/** Only invented test addresses are shown; other accounts (admins kept by the lab, hard-coded staff) are masked. */
const isTest = (e) => /@example\.(test|com)$/i.test(String(e || ''));
const mask = (e) => (isTest(e) ? String(e).toLowerCase() : '(other account, not shown)');
const showList = (list) => {
  const a = (list || []).map(mask);
  const other = a.filter((x) => x.startsWith('(')).length;
  return [...new Set(a.filter((x) => !x.startsWith('(')))].join(', ') + (other ? ` + ${other} other account(s) not shown` : '') || '(none)';
};
const toArr = (v) => (Array.isArray(v) ? v : v ? [v] : []);
/** Core.SendEmail calls since a mark, with their arguments (body included). */
const sendEmailCalls = (d) => d.outbox.filter((o) => o.kind === 'integration' && o.name === 'Core.SendEmail').map((o) => o.payload || {});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const PM = 'pm.test@example.test';
const BUYER = 'purchasing.test@example.test';
const BUYER2 = 'purchasing2.test@example.test';
const FINANCE = 'finance.test@example.test';
const CADMIN = 'contract.admin.test@example.test';
const SCHED = 'scheduling.test@example.test';
const SCHED2 = 'scheduling2.test@example.test';
const REP = 'rep1@example.com';
const VENDOR = 'orders@testsupply.example.test';

function newQuote(t, extra = {}) {
  return t.svc().Quote.create({
    quote_number: 'Q-TEST-0001', customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', customer_phone: '+1(555)010-0001',
    customer_address: '1 EXAMPLE STREET', region: 'Ontario', store_number: '7001', sales_rep_email: REP, sales_rep_name: 'Test Rep One',
    renovation_type: 'Bathroom', status: 'Sold', subtotal: 20000, tax_amount: 2600, total: 22600, is_active: true, ...extra,
  });
}
const line = (t, q, extra = {}) => t.svc().MaterialLineItem.create({ quote_id: q.id, material: 'PORCELAIN TILE 12X24', sku: '1000300003', quantity: 1, qty_unit: 'Each', unit_price: 45, source: 'Stock', ...extra });
async function buyers(t) { await t.user(BUYER, 'po_orderer'); await t.user(BUYER2, 'po_orderer'); }
const notifsFor = async (t, email) => (await t.all('Notification')).filter((n) => String(n.user_email || '').toLowerCase() === email);

/** Set a secret for functions that read it (some read it once, when first loaded). */
async function withSecret(t, key, value, fn) {
  const env = t.platform.env;
  env.setSecret(key, value);
  try { return await fn(); } finally { env.setSecret(key, undefined); }
}
// Outside services that fail on demand (off by default so other cases see the normal lab stand-ins).
const outage = { docraptor: false, homedepot: false };
function installOutages(t) {
  const env = t.platform.env;
  if (env.__poLabOutages) return;
  env.__poLabOutages = true;
  env.onFetch(/docraptor\.com/, () => (outage.docraptor ? { status: 503, body: 'Service Unavailable (lab outage)' } : { body: '%PDF-1.4 fake', headers: { 'content-type': 'application/pdf' } }));
  env.onFetch(/homedepot\.ca/, () => (outage.homedepot ? { status: 403, body: 'Access Denied (lab: Akamai block)' } : { json: {} }));
}

export default {
  key: 'materials', order: 6,
  cases: [
    // ------------------------------------------------------------------ Purchase orders
    {
      id: 'PO01', area: 'Purchase orders', title: 'A $9,200 PO still waiting for approval can be sent to the vendor, even by a sales rep',
      plain: 'POs of $5,000 or more need Finance/Admin approval first. Sending the PO email does not check that: a PO still "pending approval" is accepted for sending from anyone with a login to the app, whatever their role — a sales rep or a subcontractor included.',
      why: 'The approval is only a banner on the Edit PO page; no Send PO button and no server check looks at it. A vendor can receive (and ship) a large order nobody approved, and anyone with a login, whatever their role, can email a PO in the company\'s name.',
      see: 'Purchasing > a job with a PO over $5,000 in "Pending approval": Send PO is still accepted; Sent Emails shows it queued.',
      impact: 'Vendors can receive and ship large orders nobody approved, and anyone with a login, whatever their role, can email POs in the company\'s name, so the $5,000 approval control does not protect spending.',
      reproduce: [
        'Log in as purchasing. Open a job whose PO is over $5,000 and still "Pending approval".',
        'Click Send PO to the vendor (orders@testsupply.example.test).',
        'Sent Emails shows it queued.',
        'Repeat as a sales rep (developer: call sendPOEmail as the rep): also queued.',
      ],
      register: ['NEW-SCR-6'],
      async run(t) {
        await buyers(t);
        const q = await newQuote(t, { quote_number: 'Q-TEST-0101' });
        const mo = await t.svc().MaterialOrder.create({ quote_id: q.id, order_number: 'Q-TEST-0101', customer_name: 'PAT EXAMPLE', total_amount: 9200, approval_status: 'pending_approval', approval_requested_by: BUYER, status: 'Incomplete', po_status: 'Pending' });
        const send = (email, role, n) => t.callAs(email, 'sendPOEmail', {
          to: VENDOR, subject: `Purchase Order Q-TEST-0101 (${n})`, body: '<p>Please supply the attached order. TEST SUPPLY CO</p>',
          po_html: '<html><body>PO Q-TEST-0101 total $9,200.00</body></html>', po_filename: 'PO-Q-TEST-0101.html', quote_id: q.id, quote_number: 'Q-TEST-0101', customer_name: 'PAT EXAMPLE',
        }, role);
        const a = await send(BUYER, 'po_orderer', 'buyer');
        const b = await send(REP, 'user', 'rep');
        const queued = (await t.all('ScheduledEmail')).filter((s) => /Q-TEST-0101/.test(s.subject || ''));
        const order = await t.get('MaterialOrder', mo.id);
        const accepted = [a, b].filter((r) => r.status < 300).length;
        return t.result({
          result: accepted > 0 ? t.YES : t.NO,
          steps: [
            `A fake sold job with one material order: total ${usd(9200)}, approval_status "pending_approval" (over the $5,000 approval threshold, not yet approved).`,
            `The purchasing user sends the PO to ${VENDOR} (sendPOEmail).`,
            'A sales rep (role "user") sends the same PO.',
          ],
          expected: 'Both refused while the PO is waiting for approval; a sales rep is refused in any case.',
          observed: `Purchasing: HTTP ${a.status}, queued: ${a.json?.queued ? "yes" : "no"}${a.json?.error ? ` (${a.json.error})` : ""}. Sales rep: HTTP ${b.status}, queued: ${b.json?.queued ? "yes" : "no"}${b.json?.error ? ` (${b.json.error})` : ""}. ${queued.length} PO email(s) queued for sending (they go out when the 45-second undo window closes). The order is still "${order?.approval_status}".`,
          code: {
            says: 'sendPOEmail only checks that someone is logged in and that "to", "subject" and "body" are filled in, then queues the email. It never reads the material order, so the approval status and the $5,000 threshold are not checked, and no role is checked. In the browser the threshold only drives the approval banner on the Edit PO page (POApprovalBanner); the Send PO buttons do not look at approval_status either.',
            excerpts: [snip(t, SENDPO, /if \(!user\) return Response\.json\(\{ error: 'Unauthorized' \}/, 0, 30, 'login + three fields is all it checks, then the email is queued')],
          },
          table: { title: 'PO emails queued', columns: [['sent_by_email', 'Sent by'], ['to_emails', 'To'], ['subject', 'Subject'], ['status', 'Queue status']], rows: queued.map((s) => t.pick(s, ['sent_by_email', 'to_emails', 'subject', 'status'])), highlight: ['sent_by_email', 'status'] },
          where: `${SENDPO}:${lineNo(t, SENDPO, /if \(!user\) return Response\.json\(\{ error: 'Unauthorized' \}/)}`,
          related: 'NEW-SCR-6',
        });
      },
    },
    {
      id: 'PO02', area: 'Purchase orders', title: 'The "PO approval required" email goes to the right people, but anyone on the internet, with no login needed, can send it with any amount',
      plain: 'When a PO is submitted for approval, admins, finance and contract admins get an email and a bell notice; purchasing and reps do not (correct). But the function needs no login and trusts the amount it is given: called with no login and "$12.50" for a $9,200 PO, the approvers are told the PO is $12.50.',
      why: 'Approvers decide from that email. A wrong amount (or a fake request) can get a large PO approved without a proper look, and anyone on the internet who knows the app’s address (no login needed; not a staff member, not a customer — any stranger) can flood finance with approval emails.',
      see: 'Finance user\'s bell and inbox: "PO Approval Required - Q-TEST-0201 ... $12.50" while the PO page shows $9,200.',
      impact: 'Anyone on the internet who knows the app’s address — no login needed — can send approvers a false PO amount, so a $9,200 order can be approved as $12.50, and approvers can be flooded with fake requests.',
      reproduce: [
        'Log in as purchasing and submit a $9,200 PO for approval: finance and admins get the correct email and bell notice.',
        '(developer) Call notifyPOApprovalRequest with no login and amount 12.50 for the same PO.',
        'Log in as finance: the bell and inbox say "PO Approval Required ... $12.50".',
        'The PO page still shows $9,200.',
      ],
      register: ['TC-U4', 'S10'],
      async run(t) {
        await buyers(t);
        await t.user(FINANCE, 'finance'); await t.user(CADMIN, 'contract_admin');
        const q = await newQuote(t, { quote_number: 'Q-TEST-0201' });
        const mo = await t.svc().MaterialOrder.create({ quote_id: q.id, order_number: 'Q-TEST-0201', customer_name: 'PAT EXAMPLE', total_amount: 9200, approval_status: 'pending_approval', approval_requested_by: BUYER });
        const m = await t.mark();
        const r = await t.call('notifyPOApprovalRequest', { po_id: mo.id, order_number: 'Q-TEST-0201', customer_name: 'PAT EXAMPLE', total_amount: 12.5, submitter_name: 'Anyone' });
        const d = await t.since(m);
        const to = d.emails.flatMap((e) => toArr(e.to)).map((x) => String(x).toLowerCase());
        const notes = (d.created.Notification || []);
        const subj = d.emails[0]?.subject || '';
        const wrongPeople = to.filter((e) => [BUYER, BUYER2, REP].includes(e));
        const rightPeople = [FINANCE, CADMIN].every((e) => to.includes(e));
        const fakeAmount = /\$12\.50/.test(subj);
        return t.result({
          result: r.status < 300 && fakeAmount ? t.YES : t.NO,
          steps: [
            `A fake PO Q-TEST-0201 of ${usd(9200)}, pending approval. Users: 2 purchasing, 1 finance, 1 contract admin, the standard reps.`,
            'notifyPOApprovalRequest is called with NO login, with the real PO id but total_amount 12.50 and submitter "Anyone".',
          ],
          expected: 'Refused without a login; the amount is read from the PO itself. Recipients: admin, finance, contract admin only.',
          observed: `HTTP ${r.status} ${JSON.stringify(r.json)}. ${d.emails.length} email(s), subject "${subj}". Recipients: ${showList(to)}. Finance and contract admin included: ${rightPeople ? 'yes' : 'no'}; purchasing/reps included: ${wrongPeople.length ? wrongPeople.join(', ') : 'none'}. ${notes.length} bell notice(s), e.g. "${notes.find((n) => isTest(n.user_email))?.message || ''}".`,
          code: {
            says: 'There is no login check. The PO record is read only when the caller leaves out the PO number or customer name; otherwise the caller\'s amount is used as is. The recipient filter (admin, finance, contract_admin) is correct.',
            excerpts: [snip(t, APPROVAL, /Backfill from the PO record/, 3, 26, 'no login check; the caller\'s amount wins over the PO\'s')],
          },
          table: { title: 'Approval notices', columns: [['user_email', 'To'], ['message', 'Message']], rows: notes.map((n) => ({ user_email: mask(n.user_email), message: n.message })), highlight: ['message'] },
          where: `${APPROVAL}:${lineNo(t, APPROVAL, /let \{ po_id, order_number/)}`,
          related: 'TC-U4, S10',
        });
      },
    },
    {
      id: 'PO03', area: 'Purchase orders', title: 'Every vendor PO is CC\'d to all purchasing users plus a staff address written into the code',
      plain: 'The CC list for PO emails is: every purchasing (po_orderer) user, plus the sender, plus one staff address that is hard-coded in the code (and another address hard-coded to be left out). Changing who is copied needs a developer. Anyone with a login to the app, whatever their role — a sales rep or a subcontractor included — can read the list.',
      why: 'Vendors see every purchasing person\'s address on each PO, and when staff change, the hard-coded address keeps getting copies of every order until the code is changed.',
      see: 'Send PO dialog: the CC field fills in with all purchasing users and a fixed staff address.',
      impact: 'Who is copied on vendor POs can only be changed by a developer, and anyone with a login, whatever their role, can read the purchasing staff list.',
      reproduce: [
        'Log in as purchasing. Open a job\'s material order and click Send PO.',
        'Look at the CC field: every purchasing user plus a fixed staff address.',
        '(developer) Call getPurchasingRoleCCEmails as a sales rep: the same list comes back.',
      ],
      register: [],
      severity: 'Low',
      async run(t) {
        await buyers(t);
        const r = await t.callAs(REP, 'getPurchasingRoleCCEmails', {}, 'user');
        const list = (r.json?.emails || []).map((e) => String(e).toLowerCase());
        const hasBuyers = [BUYER, BUYER2].every((e) => list.includes(e));
        const fixed = list.filter((e) => !isTest(e)).length;
        const sender = list.includes(REP);
        return t.result({
          result: r.status === 200 && fixed > 0 ? t.CONFIRM : t.INFO,
          steps: [
            `Two purchasing users (${BUYER}, ${BUYER2}).`,
            `A sales rep (${REP}, role "user") asks for the purchasing CC list (getPurchasingRoleCCEmails), as the Send PO dialog does.`,
          ],
          expected: 'Owner to decide: who should be copied on vendor POs, and whether that should be a setting rather than code.',
          observed: `HTTP ${r.status}. ${list.length} address(es): both purchasing users ${hasBuyers ? 'included' : 'NOT included'}; the sender ${sender ? 'included' : 'not included'}; ${fixed} address(es) that come from the code, not from any user record (not shown here).`,
          code: {
            says: 'The list is built from every po_orderer user, then one fixed address is removed and one fixed address is always added (both constants at the top of the file), then the caller is added. The only check is "logged in".',
            excerpts: [t.codeAt(CCFN, 6, 35, 'all po_orderers, minus/plus fixed addresses from the code, plus the sender')],
          },
          table: { title: 'CC list returned', columns: [['email', 'Address'], ['from', 'Comes from']], rows: list.map((e) => ({ email: mask(e), from: [BUYER, BUYER2].includes(e) ? 'po_orderer user' : e === REP ? 'the sender' : 'hard-coded in the code' })), highlight: ['from'] },
          where: `${CCFN}:3`,
          related: 'New.',
        });
      },
    },
    {
      id: 'PO04', area: 'Purchase orders', title: 'PO PDF: made correctly, and a PDF-service outage is reported to the user instead of failing silently',
      plain: 'The "Download PO PDF" function turns the PO into a PDF through an outside service (DocRaptor) and stores it. Locally the service is a stand-in. Normal run: a stored PDF link comes back. When the service is down, the user gets a clear error (HTTP 502 with the reason). It has no role check by design (the code says the Purchasing menu controls who sees it).',
      why: 'Confirms purchasing is told when a PO PDF could not be made, rather than getting an empty or broken file.',
      see: 'Purchasing menu > Download PO PDF: a file opens; with the service down, an error message appears.',
      impact: 'If this regressed, PO PDFs would fail silently and purchasing would send orders without the document. Here it works.',
      reproduce: [
        'Log in as purchasing. Open a job\'s material order.',
        'Purchasing menu > Download PO PDF: a PDF opens.',
        '(developer) With DocRaptor unreachable, call generatePOPdf: a clear error (HTTP 502) is shown instead of a blank file.',
      ],
      register: [],
      async run(t) {
        installOutages(t);
        const html = '<html><body><h1>PO Q-TEST-0401</h1><p>TEST SUPPLY CO - 12 x 2X4X8 SPF STUD</p></body></html>';
        let ok, down, empty;
        await withSecret(t, 'DOCRAPTOR_API_KEY', 'lab-placeholder-not-a-real-key', async () => {
          ok = await t.callAs(BUYER, 'generatePOPdf', { po_html: html, po_filename: 'PO Q-TEST-0401.pdf' }, 'po_orderer');
          outage.docraptor = true;
          try { down = await t.callAs(BUYER, 'generatePOPdf', { po_html: html, po_filename: 'PO Q-TEST-0401.pdf' }, 'po_orderer'); } finally { outage.docraptor = false; }
          empty = await t.callAs(BUYER, 'generatePOPdf', { po_filename: 'x.pdf' }, 'po_orderer');
        });
        const keyMissing = /not configured/.test(JSON.stringify(ok.json));
        const good = ok.status === 200 && !!ok.json?.file_url && down.status === 502 && empty.status === 400;
        return t.result({
          result: keyMissing ? t.INFO : good ? t.NO : t.YES,
          steps: [
            'The PDF service key is set to a lab placeholder (the real call is blocked and answered by the lab stand-in).',
            'A purchasing user asks for the PDF of a small fake PO (generatePOPdf).',
            'The same again with the PDF service answering "503 Service Unavailable".',
            'The same again with no PO content.',
          ],
          expected: 'Normal: a PDF link. Service down: a clear error. No content: refused as a bad request.',
          observed: `Normal: HTTP ${ok.status}, file link ${ok.json?.file_url ? 'returned' : 'missing'} ${keyMissing ? '(key not seen: the function was loaded before the key was set; lab artefact)' : ''}. Service down: HTTP ${down.status} "${String(down.json?.error || '').slice(0, 90)}". No content: HTTP ${empty.status} "${empty.json?.error}".`,
          code: {
            says: 'If the PDF service answers with an error, the function stops and returns 502 with the service\'s message; otherwise it uploads the PDF and returns its link.',
            excerpts: [snip(t, PDF, /if \(!docRes\.ok\)/, 14, 12, 'service error -> 502; success -> stored file link')],
          },
          where: `${PDF}:${lineNo(t, PDF, /if \(!docRes\.ok\)/)}`,
          related: 'No issue.',
        });
      },
    },
    {
      id: 'PO05', area: 'Purchase orders', title: 'Material requests: a sales rep can raise one, and a cancelled request leaves its line on the order',
      plain: 'PMs ask purchasing for extra materials with a material request, which also adds a line to the job’s material order at once. The app accepts a request from anyone with a login to the app, whatever their role (including a subcontractor), although only admin, PM and scheduling are meant to create them. When purchasing cancels a request, the request is marked cancelled but its order line stays. Cancelling itself is protected: a rep cannot cancel.',
      why: 'Cancelled items stay on the order and can be bought anyway; and requests can come from any login, such as a sales rep or a subcontractor, who should not be asking.',
      see: 'Material requests list: request "cancelled"; Material order for the job: the line "SHOWER NICHE 12X24" is still there.',
      impact: 'Sales reps can add material lines to job orders, and cancelled requests still get ordered, so unneeded materials are bought.',
      reproduce: [
        '(developer) As a sales rep (the request form is not on the rep’s screens), call submitMaterialRequest for a sold job with "SHOWER NICHE 12X24": it is accepted. A PM can raise the same request from the PM workspace.',
        'Log in as purchasing and cancel the request.',
        'Material requests list: "cancelled".',
        'Open the job\'s material order: the SHOWER NICHE 12X24 line is still there.',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        await buyers(t);
        const q = await newQuote(t, { quote_number: 'Q-TEST-0501' });
        const sub = await t.callAs(REP, 'submitMaterialRequest', { quote_id: q.id, needed_by_date: utcDay(5), materials: [{ material_name: 'SHOWER NICHE 12X24', quantity: 1, qty_unit: 'Each' }, { material_name: 'TILE EDGE TRIM 8 FT', quantity: 3, qty_unit: 'Each' }] }, 'user');
        const reqs = await t.all('MaterialRequest');
        const first = reqs.find((r) => r.material_name === 'SHOWER NICHE 12X24');
        const repCancel = await t.callAs(REP, 'updateMaterialRequestStatus', { request_id: first?.id, status: 'cancelled' }, 'user');
        const m = await t.mark();
        const buyerCancel = await t.callAs(BUYER, 'updateMaterialRequestStatus', { request_id: first?.id, status: 'cancelled' }, 'po_orderer');
        const again = await t.callAs(BUYER, 'updateMaterialRequestStatus', { request_id: first?.id, status: 'fulfilled' }, 'po_orderer');
        const d = await t.since(m);
        const after = await t.get('MaterialRequest', first?.id);
        const lines = await t.all('MaterialLineItem');
        const leftover = lines.find((l) => l.id === first?.material_line_item_id);
        const buyerNotes = (await notifsFor(t, BUYER)).length;
        const repAllowed = sub.status === 200;
        return t.result({
          result: repAllowed || (after?.status === 'cancelled' && leftover) ? t.YES : t.NO,
          steps: [
            'A fake sold job. A sales rep (role "user") submits a request for 2 materials (submitMaterialRequest).',
            'The rep tries to cancel one request (updateMaterialRequestStatus).',
            'Purchasing cancels it, then tries to mark the same request fulfilled.',
          ],
          expected: 'The rep is refused (only admin, PM, scheduling may raise requests). The rep cannot cancel. A cancelled request takes its order line off (or flags it). A cancelled request cannot then be fulfilled.',
          observed: `Rep submit: HTTP ${sub.status}, ${reqs.length} request(s), ${lines.length} order line(s) created, each purchasing user got ${buyerNotes} bell notice(s). Rep cancel: HTTP ${repCancel.status} "${repCancel.json?.error || ''}". Purchasing cancel: HTTP ${buyerCancel.status}; request now "${after?.status}"; the order line "${leftover?.material || '(gone)'}" is ${leftover ? 'STILL on the order' : 'removed'}. Fulfil after cancel: HTTP ${again.status} "${again.json?.error || ''}". The rep was emailed: ${d.emails.some((e) => toArr(e.to).includes(REP)) ? 'yes' : 'no'}.`,
          code: {
            says: 'submitMaterialRequest only checks for a login, then writes with full access, so the entity rule is never applied; it creates the order line straight away. updateMaterialRequestStatus checks the purchasing roles and changes only the request record; it never touches the order line.',
            excerpts: [snip(t, REQ, /const user = await base44\.auth\.me\(\);/, 0, 3, 'login is the only check'), snip(t, REQST, /const patch = \{/, 0, 7, 'cancel changes the request only')],
          },
          table: { title: 'Requests and their order lines', columns: [['material_name', 'Material'], ['requested_by_email', 'Requested by'], ['status', 'Request status'], ['line', 'Order line']], rows: (await t.all('MaterialRequest')).map((r) => ({ ...t.pick(r, ['material_name', 'requested_by_email', 'status']), line: lines.some((l) => l.id === r.material_line_item_id) ? 'on the order' : 'removed' })), highlight: ['requested_by_email', 'status', 'line'] },
          where: `${REQ}:${lineNo(t, REQ, /const user = await base44\.auth\.me\(\);/)}, ${REQST}:${lineNo(t, REQST, /const patch = \{/)}`,
          related: 'NEW-TST-5 (same function)',
        });
      },
    },
    {
      id: 'PO06', area: 'Purchase orders', title: 'The "materials complete" alert can be sent by anyone with a login, whatever their role, for an unsold quote, as many times as they like',
      plain: 'When every material has a name, SKU and price and there is a drawing or photo, the quote page lets staff tell purchasing "materials complete, ready for PO". The screen shows the button only once and only on sold quotes; the server checks neither. A sales rep calling it twice on a quote still "Pending" sends purchasing two rounds of "ready for purchase order". The completeness check itself works: a line with no SKU is refused.',
      why: 'Purchasing can order materials for a job that was never sold, and repeated alerts teach them to ignore the real one.',
      see: 'Purchasing user\'s bell: two "Materials complete for quote Q-TEST-0601" notices for a Pending quote.',
      impact: 'Purchasing can be told to prepare POs for jobs that are not sold, and repeated alerts waste their time.',
      reproduce: [
        'Log in as a sales rep. Open a Pending (not sold) quote with complete materials and a photo.',
        '(developer) Call notifyMaterialsCompletion for it twice (the screen hides the button on unsold quotes).',
        'Log in as purchasing: two "Materials complete for quote Q-TEST-0601" notices.',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        await buyers(t);
        const q = await newQuote(t, { quote_number: 'Q-TEST-0601', status: 'Pending' });
        await line(t, q, { material: 'PORCELAIN TILE 12X24', sku: '1000300003', unit_price: 45, quantity: 8 });
        await line(t, q, { material: 'UNSANDED GROUT WHITE 10 LB', sku: '1000300004', unit_price: 19, quantity: 2 });
        await t.svc().QuoteAttachment.create({ quote_id: q.id, attachment_type: 'Photo', file_name: 'site-photo.jpg', file_url: 'http://127.0.0.1/lab/site-photo.jpg' });
        const q2 = await newQuote(t, { quote_number: 'Q-TEST-0602' });
        await line(t, q2, { material: 'VANITY 30 IN', sku: '', unit_price: 399 });
        await t.svc().QuoteAttachment.create({ quote_id: q2.id, attachment_type: 'Drawing', file_name: 'plan.pdf', file_url: 'http://127.0.0.1/lab/plan.pdf' });
        const a = await t.callAs(REP, 'notifyMaterialsCompletion', { quote_id: q.id }, 'user');
        const b = await t.callAs(REP, 'notifyMaterialsCompletion', { quote_id: q.id }, 'user');
        const c = await t.callAs(REP, 'notifyMaterialsCompletion', { quote_id: q2.id }, 'user');
        const n = (await notifsFor(t, BUYER)).filter((x) => x.type === 'materials_complete');
        const qq = await t.get('Quote', q.id);
        return t.result({
          result: a.status === 200 && b.status === 200 ? t.YES : t.NO,
          steps: [
            'Quote Q-TEST-0601, status Pending (not sold), 2 complete lines and a site photo. Quote Q-TEST-0602 has a line with no SKU.',
            'A sales rep calls notifyMaterialsCompletion for Q-TEST-0601 twice, then once for Q-TEST-0602.',
          ],
          expected: 'Only sold quotes; a second call after "notified" is ignored; the no-SKU quote refused. (Who may send it: owner to say; the button is for staff on the quote page.)',
          observed: `1st call: HTTP ${a.status} ${JSON.stringify(a.json)}. 2nd call: HTTP ${b.status} ${JSON.stringify(b.json)}. ${BUYER} now has ${n.length} "materials complete" notice(s). Quote marked materials_completion_notified = ${qq?.materials_completion_notified}. No-SKU quote: HTTP ${c.status} "${c.json?.error}".`,
          code: {
            says: 'The function checks for a login, the material completeness and a drawing/photo. It never looks at the quote status or at materials_completion_notified (which it sets itself), so the "once, sold only" rule lives only in the page.',
            excerpts: [snip(t, DONE, /const allMaterialsComplete = materials\.length > 0/, 0, 14, 'completeness is checked; status and "already notified" are not')],
          },
          table: { title: 'Notices to one purchasing user', columns: [['type', 'Type'], ['message', 'Message']], rows: n.map((x) => t.pick(x, ['type', 'message'])), highlight: ['message'] },
          where: `${DONE}:${lineNo(t, DONE, /const allMaterialsComplete = materials\.length > 0/)}`,
          related: 'New.',
        });
      },
    },

    // ------------------------------------------------------------------ Deliveries and ETAs
    {
      id: 'PO07', area: 'Deliveries and ETAs', title: 'The "order materials" reminder only sees jobs whose start is stored per trade; a job with only a job start date is never reminded',
      plain: 'Every morning purchasing and admins are reminded about jobs starting in exactly 3 days (the automation\'s file is still called "2 Days Before Start"). The day maths is right: only the +3 job is listed, not +2 or +4. But it reads only the per-trade start dates; a sold job whose start is recorded only in the job start date field is skipped.',
      why: 'Jobs scheduled the "other" way never get the last-chance reminder to order materials.',
      see: 'Purchasing inbox: "[Materials Reminder] 1 project starting ..." lists Q-TEST-0703 only, not Q-TEST-0713.',
      impact: 'Jobs whose start is recorded only on the job start date get no "order materials" reminder, so materials are ordered late and starts slip.',
      reproduce: [
        'Log in as admin. Make one sold job start in 3 days with per-trade start dates, and another start in 3 days with only the job start date filled.',
        '(developer) Call materialOrderReminder as the automation service account (the morning schedule).',
        'Open the purchasing inbox: "[Materials Reminder]" lists only the first job.',
      ],
      register: ['NEW-DUP-2', 'A8'],
      async run(t) {
        await buyers(t);
        await newQuote(t, { quote_number: 'Q-TEST-0702', trade_start_dates: { Tile: { date: utcDay(2), type: 'start' } } });
        await newQuote(t, { quote_number: 'Q-TEST-0703', trade_start_dates: { Tile: { date: utcDay(3), type: 'start' }, Plumbing: utcDay(10) } });
        await newQuote(t, { quote_number: 'Q-TEST-0704', trade_start_dates: { Tile: utcDay(4) } });
        await newQuote(t, { quote_number: 'Q-TEST-0713', job_start_date: utcDay(3) });
        const m = await t.mark();
        const r = await inUTC(() => t.callAsService('materialOrderReminder', {}));
        const d = await t.since(m);
        const mails = sendEmailCalls(d);
        const body = mails[0]?.body || '';
        const listed = ['Q-TEST-0702', 'Q-TEST-0703', 'Q-TEST-0704', 'Q-TEST-0713'].filter((n) => body.includes(n));
        const to = mails.map((x) => x.to);
        const dayOk = listed.includes('Q-TEST-0703') && !listed.includes('Q-TEST-0702') && !listed.includes('Q-TEST-0704');
        const missed = !listed.includes('Q-TEST-0713');
        return t.result({
          result: missed ? t.YES : dayOk ? t.NO : t.INFO,
          steps: [
            `Today (UTC, as Base44 runs) is ${utcDay(0)}. Four fake sold jobs: Q-TEST-0702 Tile starts ${utcDay(2)}; Q-TEST-0703 Tile starts ${utcDay(3)}; Q-TEST-0704 Tile starts ${utcDay(4)}; Q-TEST-0713 has job_start_date ${utcDay(3)} and no trade dates.`,
            'The daily reminder (materialOrderReminder) is called directly, as its schedule would, with the clock in UTC.',
          ],
          expected: `One reminder listing Q-TEST-0703 and Q-TEST-0713 (both start ${utcDay(3)}), to purchasing and admins.`,
          observed: `HTTP ${r.status} "${r.json?.message}". Jobs listed: ${listed.join(', ') || 'none'}. Day window right (+3 only): ${dayOk ? 'yes' : 'no'}. Q-TEST-0713 ${missed ? 'MISSING' : 'listed'}. Emails to: ${showList(to)}. Subject: "${mails[0]?.subject || ''}".`,
          code: {
            says: 'The target date is today + 3 (UTC). A job matches only if one of its trade_start_dates equals that date; job_start_date is not read at all.',
            excerpts: [snip(t, REMIND, /targetDate\.setDate\(targetDate\.getDate\(\) \+ 3\)/, 2, 17, 'only trade_start_dates are compared with today + 3')],
          },
          table: { title: 'Jobs and the reminder', columns: [['quote', 'Quote'], ['start', 'Start recorded as'], ['listed', 'In reminder']], rows: [['Q-TEST-0702', `Tile ${utcDay(2)}`], ['Q-TEST-0703', `Tile ${utcDay(3)}`], ['Q-TEST-0704', `Tile ${utcDay(4)}`], ['Q-TEST-0713', `job_start_date ${utcDay(3)}`]].map(([quote, start]) => ({ quote, start, listed: listed.includes(quote) ? 'yes' : 'no' })), highlight: ['listed'] },
          where: `${REMIND}:${lineNo(t, REMIND, /const dates = Object\.values\(q\.trade_start_dates\)/)}`,
          related: 'NEW-DUP-2, A8',
        });
      },
    },
    {
      id: 'PO08', area: 'Deliveries and ETAs', title: 'The "required materials not received" alert repeats every day, including for a job that started 90 days ago',
      plain: 'Each morning the PM is emailed about required materials not yet ticked "received" when the job starts within 48 hours. It picks the right items (required and not received; received items are left out). But it keeps no record of having alerted: the same email goes again on every run, and a job that started 3 months ago is still alerted daily.',
      why: 'PMs get the same alert every day for old jobs where nobody ticked the box, so they stop reading it, including for the job starting tomorrow.',
      see: 'PM inbox: "Required Materials Not Received" for Q-TEST-0890 ("2160 hours ago") every morning.',
      impact: 'PMs get the same alert every morning, even for jobs that started months ago, so they ignore it and miss the ones that matter.',
      reproduce: [
        'Log in as admin. Take a job that started 90 days ago with a required material not ticked received.',
        '(developer) Call alertOverdueMaterials as the automation service account (the daily alert) twice.',
        'The PM inbox gets "Required Materials Not Received" ("2160 hours ago") each time.',
      ],
      register: [],
      severity: 'Low',
      async run(t) {
        await t.user(PM, 'project_manager', { full_name: 'Test PM' });
        const soon = await newQuote(t, { quote_number: 'Q-TEST-0801', job_start_date: utcDay(1), project_manager_email: PM, project_manager_name: 'Test PM' });
        const old = await newQuote(t, { quote_number: 'Q-TEST-0890', job_start_date: utcDay(-90), project_manager_email: PM, project_manager_name: 'Test PM' });
        const later = await newQuote(t, { quote_number: 'Q-TEST-0805', job_start_date: utcDay(5), project_manager_email: PM, project_manager_name: 'Test PM' });
        await line(t, soon, { material: 'SHOWER VALVE', is_required: true, received_on_site: false });
        await line(t, soon, { material: 'SHOWER PAN 60 IN', is_required: true, received_on_site: false });
        await line(t, soon, { material: 'VANITY 30 IN', is_required: true, received_on_site: true });
        await line(t, old, { material: 'TOILET ELONGATED', is_required: true, received_on_site: false });
        await line(t, later, { material: 'BATHTUB 60 IN', is_required: true, received_on_site: false });
        const m1 = await t.mark();
        const r1 = await inUTC(() => t.callAsService('alertOverdueMaterials', {}));
        const d1 = await t.since(m1);
        const m2 = await t.mark();
        const r2 = await inUTC(() => t.callAsService('alertOverdueMaterials', {}));
        const d2 = await t.since(m2);
        const subj = (d) => d.emails.map((e) => e.subject);
        const body = sendEmailCalls(d1).find((x) => /Q-TEST-0801/.test(x.subject || ''))?.body || '';
        const itemsOk = /SHOWER VALVE/.test(body) && /SHOWER PAN/.test(body) && !/VANITY/.test(body);
        const repeats = d2.emails.length > 0;
        const oldAlerted = subj(d1).some((s) => /Q-TEST-0890/.test(s));
        return t.result({
          result: repeats || oldAlerted ? t.YES : itemsOk ? t.NO : t.INFO,
          steps: [
            `Three fake sold jobs for one PM: Q-TEST-0801 starts ${utcDay(1)} (2 required items not received, 1 received); Q-TEST-0890 started ${utcDay(-90)} (1 required item never ticked); Q-TEST-0805 starts ${utcDay(5)}.`,
            'The daily alert (alertOverdueMaterials) is called directly twice, as two mornings in a row would (clock in UTC).',
          ],
          expected: 'Run 1: one alert for Q-TEST-0801 listing the 2 missing items. Q-TEST-0805 not alerted (more than 48 h away). Owner to set a cut-off for long-started jobs, and repeats limited (e.g. once a day per job until fixed is fine if intended, never for a job months old).',
          observed: `Run 1: ${r1.json?.alerts_sent} alert(s): ${subj(d1).join(' | ') || 'none'}. Items listed for Q-TEST-0801 right (2 missing, received vanity left out): ${itemsOk ? 'yes' : 'no'}. Q-TEST-0805 alerted: ${subj(d1).some((s) => /Q-TEST-0805/.test(s)) ? 'yes' : 'no'}. Run 2: ${r2.json?.alerts_sent} alert(s) again: ${subj(d2).join(' | ') || 'none'}.`,
          code: {
            says: 'Any job whose start is less than 48 hours away is checked, with no lower limit, so jobs already started (by any amount) are included. Nothing is saved after sending, so the next run sends again.',
            excerpts: [snip(t, OVERDUE, /if \(hoursUntilStart > cutoffHours\) continue/, 5, 11, 'no lower bound on past jobs; no "already alerted" record')],
          },
          table: { title: 'Alerts per run', columns: [['quote', 'Quote'], ['start', 'Job start'], ['run1', 'Run 1'], ['run2', 'Run 2']], rows: [['Q-TEST-0801', utcDay(1)], ['Q-TEST-0890', utcDay(-90)], ['Q-TEST-0805', utcDay(5)]].map(([quote, start]) => ({ quote, start, run1: subj(d1).some((s) => s.includes(quote)) ? 'alerted' : '-', run2: subj(d2).some((s) => s.includes(quote)) ? 'alerted' : '-' })), highlight: ['run2'] },
          where: `${OVERDUE}:${lineNo(t, OVERDUE, /if \(hoursUntilStart > cutoffHours\) continue/)}`,
          related: 'New.',
        });
      },
    },
    {
      id: 'PO09', area: 'Deliveries and ETAs', title: 'Daily ETA notice calls an item due today "OVERDUE" and still flags an item already received',
      plain: 'Once a day purchasing gets a bell notice for online-ordered items whose ETA is past or within 48 hours. ETAs are dates without a time, read as midnight UTC, and the job runs at noon UTC: an item due today is already "OVERDUE". Items already ticked "received on site" are still reported. Items 5 days out are correctly left out, and a second run does not repeat unread notices.',
      why: 'Purchasing chases deliveries that are on time or already on site; real late deliveries get lost in the noise.',
      see: 'Purchasing bell: "Material ETA OVERDUE: QUARTZ VANITY TOP ... ETA: today" and one for the received toilet.',
      impact: 'Purchasing gets false "OVERDUE" alerts for items due today and for items already received, so real overdue items are lost in the noise.',
      reproduce: [
        'Log in as purchasing. Give one online-ordered item an ETA of today and tick another (with a past ETA) as received on site.',
        '(developer) Call notifyMaterialETA as the automation service account (the daily notice).',
        'The bell shows "Material ETA OVERDUE" for the item due today and a notice for the received item.',
      ],
      register: [],
      severity: 'Low',
      async run(t) {
        await buyers(t);
        const q = await newQuote(t, { quote_number: 'Q-TEST-0901' });
        const items = [
          ['QUARTZ VANITY TOP', utcDay(0), false],
          ['TOILET ELONGATED', utcDay(-1), true],
          ['SHOWER DOOR 60 IN', utcDay(1), false],
          ['MIRROR CABINET', utcDay(5), false],
          ['EXHAUST FAN', utcDay(-3), false],
        ];
        for (const [material, eta, rec] of items) await line(t, q, { material, eta, source: 'Online', received_on_site: rec });
        const r1 = await inUTC(() => t.callAsService('notifyMaterialETA', {}));
        const n1 = await notifsFor(t, BUYER);
        const r2 = await inUTC(() => t.callAsService('notifyMaterialETA', {}));
        const n2 = await notifsFor(t, BUYER);
        const msg = (name) => n1.find((n) => n.message.includes(name))?.message || '';
        const rows = items.map(([material, eta, rec]) => ({ material, eta, received: rec ? 'yes' : 'no', notice: msg(material) ? (/OVERDUE/.test(msg(material)) ? 'OVERDUE' : 'due within 48 h') : '-' }));
        const todayOverdue = /OVERDUE/.test(msg('QUARTZ VANITY TOP'));
        const receivedFlagged = !!msg('TOILET ELONGATED');
        return t.result({
          result: todayOverdue || receivedFlagged ? t.YES : t.NO,
          steps: [
            `Today (UTC) is ${utcDay(0)}. A fake sold job with 5 online-ordered lines: ETA today, yesterday (already received on site), tomorrow, in 5 days, 3 days ago.`,
            'The daily ETA job (notifyMaterialETA) is called directly twice (clock in UTC), as its schedule would.',
          ],
          expected: 'Today: "due" (not overdue). Received item: nothing. Tomorrow: due. +5 days: nothing. 3 days ago: OVERDUE. Second run: no repeats while unread.',
          observed: `Run 1: HTTP ${r1.status}, ${r1.json?.notified} notice(s) in all; ${n1.length} for ${BUYER}. Run 2: ${r2.json?.notified} new; ${BUYER} now has ${n2.length}. Item due today: ${rows[0].notice}. Received toilet: ${rows[1].notice}.`,
          code: {
            says: 'The ETA "YYYY-MM-DD" becomes midnight UTC; anything before "now" is OVERDUE, so today\'s deliveries are late from 00:00 UTC. The line\'s received_on_site is never looked at. Repeat notices are skipped by matching the text of unread notices (works while unread).',
            excerpts: [snip(t, ETA, /const isOverdue = etaDate < now/, 2, 4, 'midnight-UTC ETA compared with now; no received check'), snip(t, ETA, /const onlineMaterials = allMaterials\.filter/, 0, 0, 'every online line with an ETA, received or not')],
          },
          table: { title: 'Online lines and the notice purchasing got', columns: [['material', 'Material'], ['eta', 'ETA'], ['received', 'Received on site'], ['notice', 'Notice']], rows, highlight: ['notice'] },
          where: `${ETA}:${lineNo(t, ETA, /const isOverdue = etaDate < now/)}`,
          related: 'New.',
        });
      },
    },
    {
      id: 'PO10', area: 'Deliveries and ETAs', title: 'ETA change notice reaches scheduling for that district and admins, with the right old and new dates',
      plain: 'When purchasing moves an online order\'s ETA, scheduling and admins get a bell notice (and an email). Scheduling users only hear about jobs in their own district. The automation\'s condition (ETA changed and there was an ETA before) is met here. Run as the automation service account, the notice is correct. Run with no account at all it is refused, so it depends on Base44 calling it as the service account.',
      why: 'Scheduling needs to know when material dates slip so crews are not booked before materials arrive.',
      see: 'Scheduling user (district GTA WEST) bell: "Online order ETA changed for SHOWER DOOR 60 IN ... Previous ETA ... New ETA ...".',
      impact: 'If this regressed, scheduling would not hear about moved deliveries and would book crews for days materials are not there. Here it works when run as the service account.',
      reproduce: [
        'Log in as purchasing. Change the ETA of an online order on a job in district GTA WEST.',
        'Log in as a scheduling user for GTA WEST: the bell shows "Online order ETA changed ... Previous ETA ... New ETA".',
        'A scheduling user in another district gets nothing.',
        'On live, check the run history of the "Notify Scheduling - ETA Date Changed" automation for refused calls.',
      ],
      register: [],
      async run(t) {
        await t.user(SCHED, 'scheduling', { assigned_districts: ['GTA WEST'] });
        await t.user(SCHED2, 'scheduling', { assigned_districts: ['OTTAWA'] });
        await buyers(t);
        const q = await newQuote(t, { quote_number: 'Q-TEST-1001', district: 'GTA WEST' });
        const oldEta = utcDay(4), newEta = utcDay(11);
        const ln = await line(t, q, { material: 'SHOWER DOOR 60 IN', source: 'Online', eta: oldEta });
        const upd = { ...ln, eta: newEta, eta_change_reason: 'Vendor backorder (lab)' };
        const ev = { type: 'update', data: upd, old_data: ln, changed_fields: ['eta'] };
        const anon = await withSecret(t, 'RESEND_API_KEY', 'lab-placeholder-not-a-real-key', () => t.fire('Notify Scheduling - ETA Date Changed', ev));
        const m = await t.mark();
        const svcRun = await withSecret(t, 'RESEND_API_KEY', 'lab-placeholder-not-a-real-key', () => t.fire('Notify Scheduling - ETA Date Changed', { ...ev, as: 'service' }));
        const d = await t.since(m);
        const notes = (d.created.Notification || []).filter((n) => n.type === 'eta_change');
        const got = (e) => notes.some((n) => String(n.user_email).toLowerCase() === e);
        const fmt = (s) => new Date(s + 'T12:00:00Z').toLocaleDateString('en-CA', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
        const msg = notes.find((n) => isTest(n.user_email))?.message || '';
        const datesOk = msg.includes(fmt(oldEta)) && msg.includes(fmt(newEta)) && msg.includes('Vendor backorder');
        const ok = got(SCHED) && !got(SCHED2) && !got(BUYER) && datesOk;
        const to = d.emails.flatMap((e) => toArr(e.to));
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            `Two scheduling users: ${SCHED} (district GTA WEST), ${SCHED2} (OTTAWA); two purchasing users. Fake sold job Q-TEST-1001 in district GTA WEST.`,
            `An online line "SHOWER DOOR 60 IN" moves its ETA from ${oldEta} to ${newEta}, reason "Vendor backorder (lab)". The automation condition (eta in changed_fields, old ETA set) holds.`,
            'The automation is fired with no account (as a plain webhook), then as the automation service account. A placeholder email key is set so the email path runs (sends are blocked).',
          ],
          expected: 'GTA WEST scheduler and admins notified with both dates and the reason; the OTTAWA scheduler and purchasing not.',
          observed: `No account: HTTP ${anon.runs[0]?.status} ${JSON.stringify(anon.runs[0]?.json)}. Service account: HTTP ${svcRun.runs[0]?.status} ${JSON.stringify(svcRun.runs[0]?.json)}. Notices to: ${showList(notes.map((n) => n.user_email))}. Dates and reason right: ${datesOk ? 'yes' : 'no'} ("${msg.slice(0, 200)}"). Emails to: ${showList(to)}.`,
          code: {
            says: 'Recipients are scheduling + admin users, then scheduling users are kept only if the job\'s district is one of theirs. The function refuses calls with no account, so it relies on Base44 running the automation as the service account (the lab\'s platform notes say live does).',
            excerpts: [snip(t, ETACH, /const schedulingUsers = allUsers\.filter/, 1, 3, 'scheduling + admin, narrowed by district'), snip(t, ETACH, /const isAuthenticated = await base44\.auth\.isAuthenticated\(\)/, 0, 1, 'needs an account')],
          },
          table: { title: 'ETA change notices', columns: [['user_email', 'To'], ['message', 'Message']], rows: notes.map((n) => ({ user_email: mask(n.user_email), message: n.message })), highlight: ['user_email'] },
          where: `${ETACH}:${lineNo(t, ETACH, /const schedulingUsers = allUsers\.filter/)}`,
          related: 'No issue. (Sender address: A5.)',
        });
      },
    },

    // ------------------------------------------------------------------ Purchasing alerts
    {
      id: 'PO11', area: 'Purchasing alerts', title: '"Starting within 14 days" alert skips a job starting in exactly 14 days and shows 13 days as "14d"',
      plain: 'Each weekday purchasing is warned about jobs starting within 14 days that still have unfinished purchasing checklist items. The day count is half a day high and rounds up, so a job starting in exactly 14 days reads as 15 and is left out; a job in 13 days is listed as "14d". A job 15 days out is correctly left out.',
      why: 'Every job gets its first warning a day later than the rule says, and the days shown are one too many.',
      see: 'Purchasing inbox "[Purchasing Alert] ... within 14 days": Q-TEST-1114 is missing; Q-TEST-1113 shows "14d".',
      impact: 'A job exactly 14 days out is not flagged and others show the wrong day count, so purchasing loses a day on unfinished checklist items.',
      reproduce: [
        'Log in as admin. Make sold jobs start in exactly 13, 14 and 15 days with unfinished purchasing checklist items.',
        '(developer) Call alertPurchasingReadiness14Days as the automation service account (the weekday alert).',
        'The purchasing inbox lists the 13-day job as "14d" and leaves out the 14-day job.',
      ],
      register: ['NEW-G3-7'],
      async run(t) {
        await buyers(t);
        for (const n of [13, 14, 15]) await newQuote(t, { quote_number: `Q-TEST-11${n}`, job_start_date: utcDay(n) });
        const m = await t.mark();
        const r = await inUTC(() => t.callAsService('alertPurchasingReadiness14Days', {}));
        const d = await t.since(m);
        const body = sendEmailCalls(d)[0]?.body || '';
        const shown = (qn) => { const x = body.match(new RegExp(`${qn}[\\s\\S]*?>(-?\\d+d(?: overdue)?)</td>`)); return x ? x[1] : null; };
        const rows = [13, 14, 15].map((n) => ({ quote: `Q-TEST-11${n}`, start: utcDay(n), real: `${n} days`, listed: shown(`Q-TEST-11${n}`) ? 'yes' : 'no', shown_as: shown(`Q-TEST-11${n}`) || '-' }));
        const skipped14 = rows[1].listed === 'no';
        return t.result({
          result: !body ? t.INFO : skipped14 || rows[0].shown_as === '14d' ? t.YES : t.NO,
          steps: [
            `Today (UTC) is ${utcDay(0)}. Three fake sold jobs with nothing ordered yet, starting in 13, 14 and 15 days.`,
            'The weekday alert (alertPurchasingReadiness14Days) is called directly (clock in UTC).',
          ],
          expected: 'Jobs in 13 and 14 days listed as "13d" and "14d"; the 15-day job not listed.',
          observed: `HTTP ${r.status} "${r.json?.message}". ${rows.map((x) => `${x.quote} (${x.real}): ${x.listed === 'yes' ? `listed as ${x.shown_as}` : 'not listed'}`).join('; ')}. Sent to: ${showList(sendEmailCalls(d).map((x) => x.to))}.`,
          code: {
            says: 'Days are counted from midnight today to NOON on the start day, then rounded: 14 days becomes 14.5, rounded to 15, which fails "<= 14".',
            excerpts: [snip(t, READY, /export function daysUntilStart/, 0, 8, 'midnight to noon, then rounded'), snip(t, READY14, /j\.daysUntilStart <= DAYS_THRESHOLD/, 1, 1, '14-day filter')],
          },
          table: { title: 'Jobs and the alert', columns: [['quote', 'Quote'], ['start', 'Start'], ['real', 'Really'], ['listed', 'Listed'], ['shown_as', 'Shown as']], rows, highlight: ['listed', 'shown_as'] },
          where: `${READY}:${lineNo(t, READY, /return Math\.round\(\(d\.getTime\(\) - today\.getTime\(\)\)/)}`,
          related: 'NEW-G3-7',
        });
      },
    },
    {
      id: 'PO12', area: 'Purchasing alerts', title: 'High material cost alert: a 35% job alerts finance once, autosaves do not repeat it, and reps cannot see the list',
      plain: 'When a sold job\'s material cost (before markup) is over 30% of the subtotal, finance and admins are alerted and the job shows on the Finance Hub "Material Cost Flags" list. Here: net materials $7,000 on a $20,000 subtotal (35%). The alert went to finance and admins only, saving again with the same totals did not repeat it, the list shows the same 35.0%, and a sales rep is refused the list.',
      why: 'Finance relies on this to review jobs that may lose money; it must be right, not repeated, and not visible to reps.',
      see: 'Finance user bell: one "High material cost alert: Quote Q-TEST-1201 ... 35.0%"; Finance Hub > Material Cost Flags lists Q-TEST-1201 at 35.0%.',
      impact: 'If this regressed, finance would miss jobs whose materials eat the margin, or be alerted on every autosave. Here it works.',
      reproduce: [
        'Log in as a rep and save a sold quote with $7,000 net materials on a $20,000 subtotal (35%).',
        'Log in as finance: one bell notice "High material cost alert ... 35.0%".',
        'Save the quote again with the same totals: no second alert.',
        'Finance Hub > Material Cost Flags lists the quote at 35.0%; a sales rep cannot open the list.',
      ],
      register: [],
      async run(t) {
        await buyers(t); await t.user(FINANCE, 'finance');
        const q = await newQuote(t, { quote_number: 'Q-TEST-1201', subtotal: 20000, materials_markup: 0, material_total: 10850 });
        await line(t, q, { material: 'QUARTZ VANITY TOP', unit_price: 2000, quantity: 2 });
        await line(t, q, { material: 'FREESTANDING TUB', unit_price: 3000, quantity: 1 });
        const condition = (q.material_total || 0) / q.subtotal > 0.30;
        const m1 = await t.mark();
        const first = await withSecret(t, 'RESEND_API_KEY', 'lab-placeholder-not-a-real-key', () => t.fire('High Material Cost Alert', { type: 'create', data: q }));
        const d1 = await t.since(m1);
        const m2 = await t.mark();
        const again = await withSecret(t, 'RESEND_API_KEY', 'lab-placeholder-not-a-real-key', () => t.fire('High Material Cost Alert', { type: 'update', data: { ...q, notes: 'autosave' }, old_data: q }));
        const d2 = await t.since(m2);
        const listRep = await t.callAs(REP, 'getHighMaterialCostQuotes', {}, 'user');
        const listFin = await t.callAs(FINANCE, 'getHighMaterialCostQuotes', {}, 'finance');
        const n1 = (d1.created.Notification || []);
        const who = n1.map((n) => String(n.user_email).toLowerCase());
        const flagged = listFin.json?.flagged?.find((f) => f.quote_number === 'Q-TEST-1201');
        const ok = who.includes(FINANCE) && !who.includes(BUYER) && !who.includes(REP) && first.runs[0]?.json?.material_pct === '35.0'
          && !(d2.created.Notification || []).length && listRep.status === 403 && flagged?.material_pct === 35;
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            'A fake sold quote Q-TEST-1201: subtotal $20,000, no materials markup, retail material_total $10,850; lines: 2 x QUARTZ VANITY TOP at $2,000 and 1 x FREESTANDING TUB at $3,000 (net $7,000 = 35%).',
            `The automation condition (material_total / subtotal > 30%) is worked out by the test: ${condition ? 'met' : 'not met'} (54%). It is fired for the create, then for an update with unchanged totals (an autosave). A placeholder email key is set (sends are blocked).`,
            'A sales rep and a finance user open the Material Cost Flags list (getHighMaterialCostQuotes).',
          ],
          expected: 'One alert to finance and admins showing 35.0%; none on the autosave; finance list shows 35.0%; rep refused.',
          observed: `Create: ${JSON.stringify(first.runs[0]?.json)}; notices to ${showList(who)}. Autosave: ${JSON.stringify(again.runs[0]?.json)}; ${(d2.created.Notification || []).length} new notice(s). Emails on create: ${d1.emails.length}, on autosave: ${d2.emails.length}. List as rep: HTTP ${listRep.status}. As finance: HTTP ${listFin.status}, Q-TEST-1201 at ${flagged?.material_pct}% (net ${usd(flagged?.net_material_cost)} of ${usd(flagged?.subtotal_before_markup)}).`,
          code: {
            says: 'Both the alert and the list use the same shared sum (unit price x quantity, before markup) over the same subtotal. The alert skips an update when subtotal and material_total are unchanged; the list allows only finance, contract admin and admin.',
            excerpts: [snip(t, HIGH, /Avoid re-flagging floods/, 0, 8, 'no re-alert when the totals did not change'), snip(t, HIGHLIST, /if \(user\.role !== 'finance'/, 0, 2, 'list: finance / contract admin / admin only')],
          },
          table: { title: 'High cost notices (create)', columns: [['user_email', 'To'], ['message', 'Message']], rows: n1.map((n) => ({ user_email: mask(n.user_email), message: n.message })), highlight: ['message'] },
          where: `${HIGH}:${lineNo(t, HIGH, /Avoid re-flagging floods/)}`,
          related: 'No issue.',
        });
      },
    },
    {
      id: 'PO13', area: 'Purchasing alerts', title: 'Ticking "received on site" on 3 lines of a sold job sends every purchasing user 3 "material updated" notices',
      plain: 'Purchasing gets a bell notice whenever a material line on a sold job changes. For add-on quotes the app first checks that a material field (name, SKU, quantity, price...) really changed; for sold jobs it does not. A PM ticking "received on site" on 3 lines sends each purchasing user 3 "Material ... updated on sold quote" notices, though nothing about the order changed. The add-on path correctly sends none.',
      why: 'Purchasing gets flooded by deliveries being checked in, and stops noticing real changes to what must be ordered.',
      see: 'Purchasing bell after a PM checks in a delivery: three "Material ... updated on sold quote Q-TEST-1301" notices.',
      impact: 'Every delivery check-in floods purchasing with "material updated" notices, so real changes are missed.',
      reproduce: [
        'Log in as a PM. Open a sold job\'s materials.',
        'Tick "received on site" on three lines.',
        'Log in as purchasing: three "Material ... updated on sold quote" notices.',
      ],
      register: [],
      severity: 'Low',
      async run(t) {
        await buyers(t); await t.user(PM, 'project_manager', { full_name: 'Test PM' });
        const q = await newQuote(t, { quote_number: 'Q-TEST-1301' });
        const addon = await newQuote(t, { quote_number: 'Q-TEST-1301-A1', parent_quote_id: q.id, status: 'Pending', renovation_type: 'Bathroom' });
        const lines = [];
        for (const material of ['SHOWER VALVE', 'SHOWER PAN 60 IN', 'VANITY 30 IN']) lines.push(await line(t, q, { material, created_by: PM }));
        const addonLine = await line(t, addon, { material: 'GRAB BAR 24 IN', created_by: PM });
        const res = [];
        for (const l of lines) res.push(await t.fire('Notify PO & Admin on Material Change in Sold Quote', { type: 'update', data: { ...l, received_on_site: true, updated_by: PM }, old_data: l }));
        const ra = await t.fire('Notify PO & Admin on Material Change in Sold Quote', { type: 'update', data: { ...addonLine, received_on_site: true, updated_by: PM }, old_data: addonLine });
        const n = await notifsFor(t, BUYER);
        const soldNotes = n.filter((x) => /Q-TEST-1301\b/.test(x.message) && !/A1/.test(x.message));
        const addonNotes = n.filter((x) => /Q-TEST-1301-A1/.test(x.message));
        return t.result({
          result: soldNotes.length > 0 ? t.YES : t.NO,
          steps: [
            'A fake sold job Q-TEST-1301 with 3 material lines, and an add-on quote Q-TEST-1301-A1 with 1 line. Two purchasing users.',
            'A PM ticks "received on site" on each line (only that field changes). The automation "Notify PO & Admin on Material Change in Sold Quote" (no condition) is fired for each update.',
          ],
          expected: 'No notice: nothing that purchasing orders changed (the add-on path already behaves this way).',
          observed: `Sold job: ${res.map((r) => r.runs[0]?.json?.message).join(' | ')}. ${BUYER} now has ${soldNotes.length} notice(s) for Q-TEST-1301 (and ${BUYER2} the same). Add-on: "${ra.runs[0]?.json?.message}", ${addonNotes.length} notice(s).`,
          code: {
            says: 'The add-on branch compares the material fields before and after and stops when none changed. The sold-job branch below it has no such comparison: any update by a person creates a notice for every purchasing user.',
            excerpts: [snip(t, NPO, /Dedupe: on update, skip if no meaningful material field changed/, 0, 6, 'add-on path: skips when nothing material changed'), snip(t, NPO, /Parent sold-quote path/, 0, 8, 'sold path: no such check')],
          },
          table: { title: `Notices to ${BUYER}`, columns: [['message', 'Message']], rows: n.map((x) => t.pick(x, ['message'])), highlight: ['message'] },
          where: `${NPO}:${lineNo(t, NPO, /Parent sold-quote path/)}`,
          related: 'New.',
        });
      },
    },
    {
      id: 'PO14', area: 'Purchasing alerts', title: 'A price change on a line whose PO was already sent reaches purchasing only in the 5 pm digest, with no "PO already sent" warning',
      plain: 'Changes to material lines on sold jobs are logged and emailed to purchasing in one digest per job each evening. The log and digest work: an added line and a price change are logged, a received tick is not (not an ordering field), one email per purchasing user lists the 2 changes, and the next run sends nothing more. But a change to a line already sent to the vendor on a PO is listed like any other change, hours later, with nothing saying the vendor order now differs.',
      why: 'If the PO already went out, the vendor must be told the same day. A plain digest line at 5 pm is easy to miss.',
      see: 'Purchasing inbox "[Material Changes] Q-TEST-1401 - PAT EXAMPLE (2 updates)": "Updated Unit Price on SHOWER VALVE", no mention of the PO sent.',
      impact: 'A change to a line already ordered reaches purchasing hours later with no warning, so the vendor order is not corrected in time and the wrong item or price is delivered.',
      reproduce: [
        'Log in as purchasing. Send a PO for a sold job (lines show a PO sent date).',
        'As a PM, change the unit price of one of those lines.',
        '(developer) Call sendMaterialChangeSummary as the automation service account (the 5 pm digest).',
        'The digest lists "Updated Unit Price on SHOWER VALVE" with no mention that the PO was already sent.',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        await buyers(t); await t.user(PM, 'project_manager', { full_name: 'Test PM' });
        const q = await newQuote(t, { quote_number: 'Q-TEST-1401' });
        const sent = await line(t, q, { material: 'SHOWER VALVE', unit_price: 42, quantity: 1, created_by: PM, po_sent_date: utcDay(-2) });
        const added = await line(t, q, { material: 'NICHE 12X24', unit_price: 89, created_by: PM });
        const W = 'Log Material Line Item Changes (69f8104781856a4bbdca1b2e)';
        await t.fire(W, { type: 'create', data: { ...added, created_by: PM } });
        await t.fire(W, { type: 'update', data: { ...sent, unit_price: 58, updated_by: PM }, old_data: sent });
        await t.fire(W, { type: 'update', data: { ...sent, unit_price: 58, received_on_site: true, updated_by: PM }, old_data: { ...sent, unit_price: 58 } });
        const logs = await t.all('MaterialLineItemLog');
        const m1 = await t.mark();
        const r1 = await t.callAsService('sendMaterialChangeSummary', {});
        const d1 = await t.since(m1);
        const m2 = await t.mark();
        const r2 = await t.callAsService('sendMaterialChangeSummary', {});
        const d2 = await t.since(m2);
        const mail = sendEmailCalls(d1)[0] || {};
        const mentionsPo = /PO|purchase order|vendor/i.test(String(mail.body || '').replace(/<[^>]+>/g, ' ').replace(/PO orderer/gi, ''));
        const after = await t.all('MaterialLineItemLog');
        const mechanicsOk = logs.length === 2 && d1.emails.length === 2 && /\(2 updates\)/.test(mail.subject || '') && d2.emails.length === 0 && after.every((l) => l.email_sent);
        return t.result({
          result: mechanicsOk && !mentionsPo ? t.CONFIRM : !mechanicsOk ? t.YES : t.NO,
          steps: [
            `A fake sold job Q-TEST-1401. Line "SHOWER VALVE" ($42) was sent to the vendor on a PO on ${utcDay(-2)}. Two purchasing users.`,
            'A PM adds "NICHE 12X24", changes SHOWER VALVE to $58, then ticks it received. The automation "Log Material Line Item Changes" is fired for each.',
            'The 5 pm digest (sendMaterialChangeSummary) is called directly, twice.',
          ],
          expected: 'Two log entries (add, price change); one digest per purchasing user listing both; nothing on the 2nd run. Owner to decide: a change to a line already on a sent PO should alert purchasing at once, flagged as such.',
          observed: `Logged: ${logs.map((l) => `${l.action}: ${l.description}`).join(' | ')}. Digest 1: "${r1.json?.message}", ${d1.emails.length} email(s), subject "${mail.subject || ''}". Digest 2: "${r2.json?.message}", ${d2.emails.length} email(s). The digest mentions the PO already sent: ${mentionsPo ? 'yes' : 'no'}.`,
          code: {
            says: 'The log records which ordering fields changed and marks the entry for the digest; it does not look at po_sent_date. The digest groups entries per job and sends them once, then marks them sent.',
            excerpts: [snip(t, LOG, /else if \(event\.type === 'update' && old_data\)/, 0, 20, 'field-by-field diff; po_sent_date not considered'), snip(t, DIGEST, /subject: `\[Material Changes\]/, 4, 6, 'one email per job, then marked sent')],
          },
          table: { title: 'Change log', columns: [['action', 'Action'], ['description', 'Description'], ['actor_name', 'By'], ['email_sent', 'In digest']], rows: after.map((l) => t.pick(l, ['action', 'description', 'actor_name', 'email_sent'])), highlight: ['description'] },
          where: `${LOG}:${lineNo(t, LOG, /else if \(event\.type === 'update' && old_data\)/)}`,
          related: 'New.',
        });
      },
    },

    // ------------------------------------------------------------------ Home Depot catalog
    {
      id: 'PO15', area: 'Home Depot catalog', title: 'Price lookup: when the AI web search fails the user gets an error, and a Home Depot US price is accepted and cached for 7 days',
      plain: 'The Home Depot Canada site blocks the app, so the price lookup falls back to an AI web search. If that search fails, the lookup returns an error (HTTP 500) instead of "not found". If the AI answers with a homedepot.com (US) product and price, the price is accepted, saved in the price cache, and reused for a week without asking again.',
      why: 'A US price (in US dollars, different product range) can end up on Canadian quotes and POs for a week; an AI outage breaks the lookup instead of letting the user type the price.',
      see: 'Quote / rough list "Look up price" for SKU 1000999001: $35.44 with a homedepot.com link; a second look-up returns the same at once.',
      impact: 'US prices from the AI search can be used on Canadian orders and cached for a week, so job costs and POs are wrong; a failed search shows staff an error instead of "not found".',
      reproduce: [
        'Log in as a rep. On a quote or rough list use "Look up price" for SKU 1000999001.',
        'When the AI search answers with a homedepot.com (US) product, the price $35.44 is shown with a homedepot.com link.',
        'Look up the same SKU again: the same price comes back at once from the cache.',
      ],
      register: ['AI-P2'],
      async run(t) {
        installOutages(t);
        outage.homedepot = true;
        try {
          t.aiAnswer(() => { throw new Error('AI web search unavailable (lab)'); });
          const fail = await t.callAs(BUYER, 'lookupHomeDepotUnitPrice', { sku: '1000999000' }, 'po_orderer');
          t.aiAnswer(() => ({ found: true, product_name: 'TEST FAUCET CHROME (US listing)', unit_price: 35.44, product_url: 'https://www.homedepot.com/p/test-faucet/1000999001' }));
          const us = await t.callAs(BUYER, 'lookupHomeDepotUnitPrice', { sku: '1000999001' }, 'po_orderer');
          const aiAfterFirst = t.aiCalls().length;
          const again = await t.callAs(BUYER, 'lookupHomeDepotUnitPrice', { sku: '1000999001' }, 'po_orderer');
          const aiAfterSecond = t.aiCalls().length;
          const cache = (await t.all('MaterialPriceCache')).find((c) => c.sku === '1000999001');
          const usAccepted = us.json?.unit_price === 35.44 && /homedepot\.com/.test(us.json?.product_url || '');
          return t.result({
            result: fail.status >= 500 || usAccepted ? t.YES : t.NO,
            steps: [
              'homedepot.ca answers "403 Access Denied" (as Akamai does on live).',
              'Lookup 1 (SKU 1000999000): the AI web search fails.',
              'Lookup 2 (SKU 1000999001): the AI answers with a homedepot.com (US) product at 35.44.',
              'Lookup 3: the same SKU again.',
            ],
            expected: 'Lookup 1: "not found" so the user can enter the price. Lookup 2: the US answer rejected (only homedepot.ca). Nothing cached from a non-Canadian page.',
            observed: `Lookup 1: HTTP ${fail.status} ${JSON.stringify(fail.json).slice(0, 120)}. Lookup 2: HTTP ${us.status}, price ${us.json?.price}, link ${us.json?.product_url}. Lookup 3: HTTP ${again.status}, price ${again.json?.price}; AI calls before/after it: ${aiAfterFirst}/${aiAfterSecond}. Price cache: ${cache ? `${usd(cache.unit_price)} from ${cache.product_url}` : 'none'}.`,
            code: {
              says: 'After the blocked page, the AI answer is used as long as it says "found"; its link is never checked for homedepot.ca (the product search does check). Any price over 0 is cached for 7 days. An AI error is not caught, so it becomes an HTTP 500.',
              excerpts: [snip(t, LOOKUP, /const found = !!data\?\.found;/, 0, 10, 'AI answer used as is, any website'), snip(t, LOOKUP, /Cache write/, 0, 3, 'cached for 7 days')],
            },
            table: { title: 'Price cache', columns: [['sku', 'SKU'], ['product_name', 'Product'], ['unit_price', 'Price'], ['product_url', 'Link']], rows: (await t.all('MaterialPriceCache')).map((c) => t.pick(c, ['sku', 'product_name', 'unit_price', 'product_url'])), highlight: ['product_url'] },
            where: `${LOOKUP}:${lineNo(t, LOOKUP, /const found = !!data\?\.found;/)}`,
            related: 'AI-P2',
          });
        } finally { outage.homedepot = false; }
      },
    },
    {
      id: 'PO16', area: 'Home Depot catalog', title: 'Product search drops the link of a US product but keeps its name and US price as a result',
      plain: 'The product search (used to pick a product for a line) also falls back to an AI web search when homedepot.ca blocks it. The code means to keep only Canadian products, but it only blanks the link of a US product: the product, its SKU and its US price stay in the results, first in the list. When the AI search fails, the search returns an error.',
      why: 'Staff picking the first result can put a US product and price on a Canadian order without seeing a link that would show it.',
      see: 'Material line > search "TEST FAUCET": first result "TEST FAUCET CHROME" $35.44 with no link.',
      impact: 'Staff can pick a US product and US price for a Canadian job because it is the first result, so the order and quote are priced wrongly.',
      reproduce: [
        'Log in as a rep. On a material line, search products for "TEST FAUCET".',
        'When the AI search answers with a homedepot.com product, it is still the first result.',
        'The result "TEST FAUCET CHROME" $35.44 shows with no link.',
      ],
      register: ['AI-P2'],
      async run(t) {
        installOutages(t);
        outage.homedepot = true;
        try {
          t.aiAnswer(() => ({ products: [
            { name: 'TEST FAUCET CHROME', sku: '1000999001', unit_price: 35.44, stock_status: 'In stock', product_url: 'https://www.homedepot.com/p/test-faucet/1000999001' },
            { name: 'TEST FAUCET BRUSHED', sku: '1000999002', unit_price: 49.0, stock_status: 'In stock', product_url: 'https://www.homedepot.ca/product/test-faucet-brushed/1000999002' },
          ] }));
          const r = await t.callAs(BUYER, 'searchHomeDepotProduct', { query: 'TEST FAUCET' }, 'po_orderer');
          t.aiAnswer(() => { throw new Error('AI web search unavailable (lab)'); });
          const down = await t.callAs(BUYER, 'searchHomeDepotProduct', { query: 'TEST FAUCET' }, 'po_orderer');
          const res = r.json?.results || [];
          const usKept = res.some((x) => x.sku === '1000999001');
          return t.result({
            result: usKept ? t.YES : t.NO,
            steps: [
              'homedepot.ca answers "403 Access Denied".',
              'A purchasing user searches "TEST FAUCET"; the AI web search answers with one homedepot.com (US) product and one homedepot.ca product.',
              'The same search with the AI search failing.',
            ],
            expected: 'Only the homedepot.ca product is returned. With the AI down: an empty result or a clear "search unavailable".',
            observed: `HTTP ${r.status}, source "${r.json?.source}", ${res.length} result(s): ${res.map((x) => `${x.name} ${usd(x.unit_price)} link "${x.product_url || ''}"`).join(' | ')}. First result: ${r.json?.product?.name}. AI down: HTTP ${down.status} ${JSON.stringify(down.json).slice(0, 100)}.`,
            code: {
              says: 'For each AI product, a non-homedepot.ca link is replaced by an empty link, but the product itself (name, SKU, price) is kept.',
              excerpts: [snip(t, SEARCH, /Only keep Canadian store links/, 0, 12, 'the link is blanked; the product stays')],
            },
            table: { title: 'Search results', columns: [['name', 'Product'], ['sku', 'SKU'], ['unit_price', 'Price'], ['product_url', 'Link']], rows: res.map((x) => t.pick(x, ['name', 'sku', 'unit_price', 'product_url'])), highlight: ['product_url'] },
            where: `${SEARCH}:${lineNo(t, SEARCH, /Only keep Canadian store links/)}`,
            related: 'AI-P2',
          });
        } finally { outage.homedepot = false; }
      },
    },
  ],
};
