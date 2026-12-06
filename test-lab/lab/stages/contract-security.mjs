// Stage 3: Sold & Contract — security review cases (CX01–CX03). Merged into the
// Sold & Contract stage by key, like leads-types.mjs. Each case runs the app's real
// backend code on fake data and checks whether it asks who is calling.
//
// Helpers here (not in the kit):
//   snip()        code excerpt located by a pattern (no hard-coded line numbers)
//   labGraph()    a stand-in for the office document store (Microsoft Graph /
//                 SharePoint) for one case, so the upload steps can be counted.
//                 It answers only while a case has it switched on; nothing leaves
//                 the machine either way (the lab blocks every outside call).
//   labFileHost() answers one made-up outside file address, to show which
//                 addresses the server fetches on its own.
//   ruleAllows()  evaluates an entity's data access rule (the lab does not enforce them)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../repo');
const F = (n) => `base44/functions/${n}/entry.ts`;
const PDFURL = F('getContractPdfUrl');
const SCOPEPDF = F('getTradeScopePdfUrl');
const SPFOLDER = F('createSharePointCustomerFolder');
const SPLIB = 'base44/shared/soldQuoteDocuments.ts';
const ATTDEF = 'base44/entities/QuoteAttachment.jsonc';

const SUB = 'crew@testtile.example.test'; // a subcontractor login
const today = () => new Date().toISOString().slice(0, 10);

function snip(t, file, re, before, after, label) {
  const n = t.findLines(file, re)[0];
  if (!n) throw new Error(`code pattern ${re} not found in ${file}`);
  return t.codeAt(file, n - before, n + after, label);
}
const lineNo = (t, file, re) => t.findLines(file, re)[0] || '?';

function entityRule(entity, op) {
  const j = JSON.parse(fs.readFileSync(path.join(REPO, `base44/entities/${entity}.jsonc`), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  return j.rls ? j.rls[op] : true;
}
function ruleAllows(rule, user, rec) {
  if (rule === true || rule == null) return true;
  if (rule === false) return false;
  return Object.entries(rule).every(([k, v]) => {
    if (k === '$or') return v.some((r) => ruleAllows(r, user, rec));
    if (k === '$and') return v.every((r) => ruleAllows(r, user, rec));
    if (k === 'user_condition') return Object.entries(v).every(([f, c]) => (c && typeof c === 'object' && c.$in ? c.$in.includes(user[f]) : user[f] === c));
    const have = k.startsWith('data.') ? rec[k.slice(5)] : rec[k];
    if (v && typeof v === 'object' && '$exists' in v) return (have != null) === Boolean(v.$exists);
    const want = String(v).replace('{{user.email}}', user.email).replace('{{user.id}}', user.id);
    if (typeof v === 'string' && /\{\{/.test(v)) return have != null && String(have).toLowerCase() === want.toLowerCase();
    throw new Error(`rule shape not understood: ${k}`);
  });
}

// ---- stand-in for the office document store, switched on per case ----
const LABSP = { on: false, puts: [] };
function labGraph(t) {
  const env = t.platform.env;
  if (!env.__labContractSecGraph) {
    env.onFetch((req) => LABSP.on && /graph\.microsoft\.com/.test(req.url), (req) => {
      const u = new URL(req.url);
      const p = decodeURIComponent(u.pathname);
      if (/\/v1\.0\/sites\/root$/.test(p)) return { json: { siteCollection: { hostname: 'labtenant.sharepoint.test' } } };
      if (/:\/sites\/[^/]+$/.test(p)) return { json: { id: 'lab-site-id' } };
      if (/\/sites\/lab-site-id\/drives$/.test(p)) return { json: { value: [{ id: 'lab-drive-id', name: '3.0 Sales' }] } };
      const put = p.match(/\/drives\/lab-drive-id\/root:\/(.+):\/content$/);
      if (put && req.method === 'PUT') {
        const full = put[1];
        const name = full.slice(full.lastIndexOf('/') + 1);
        LABSP.puts.push({ path: full, name, type: req.headers['content-type'] || '', bytes: String(req.body || '').length });
        return { json: { id: `lab-file-${LABSP.puts.length}`, name } };
      }
      return { status: 400, body: `lab stand-in: unexpected document-store call ${req.method} ${p}` };
    });
    env.__labContractSecGraph = true;
  }
  LABSP.on = true; LABSP.puts = [];
  return { puts: () => [...LABSP.puts], stop: () => { LABSP.on = false; } };
}

// ---- one made-up outside file address, to see what the server fetches ----
const LABFILE = { on: false, hits: [] };
function labFileHost(t) {
  const env = t.platform.env;
  if (!env.__labContractSecFiles) {
    env.onFetch((req) => LABFILE.on && /files-elsewhere\.example\.test/.test(req.url), (req) => {
      LABFILE.hits.push({ url: req.url, method: req.method });
      return { body: 'LAB-TEST-FILE-BYTES', headers: { 'content-type': 'application/octet-stream' } };
    });
    env.__labContractSecFiles = true;
  }
  LABFILE.on = true; LABFILE.hits = [];
  return { hits: () => [...LABFILE.hits], stop: () => { LABFILE.on = false; } };
}

/** A fake quote for PAT EXAMPLE (store 7001, rep1). */
function newQuote(t, extra = {}) {
  return t.svc().Quote.create({
    quote_number: 'Q-TEST-0801', customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', customer_phone: '+1(555)010-0001',
    customer_address: '1 EXAMPLE STREET', region: 'Ontario', store_number: '7001', sales_rep_email: 'rep1@example.com', sales_rep_name: 'Test Rep One',
    renovation_type: 'Bathroom', status: 'Sent', subtotal: 20000, tax_amount: 2600, total: 22600, ...extra,
  });
}

export default {
  key: 'contract',
  cases: [
    // ───────────────────────────────────────────── CX01 (V-B-03)
    {
      id: 'CX01', area: 'Security', severity: 'Medium',
      title: 'The paid PDF service can be run without limit: contract PDFs need no login at all, and any login, whatever its role, can turn any web page text into a company-hosted PDF',
      plain: 'The contract PDF function takes a quote id with no login and, for any job that is not fully signed, builds the contract and pays for a PDF on every single call — nothing is reused and nothing is capped. A second function takes whatever page text the caller sends, pays for a PDF of it, stores it in the app’s file storage and hands back the public link; it only checks that the caller is logged in.',
      why: 'Every PDF in the app — quotes, contracts, scopes, purchase orders, deposit letters, escalation reports — goes through the same PDF account. Using up its allowance stops all of them. The second path also makes company-hosted documents out of text the caller wrote.',
      see: 'Ten calls with no login: ten billed PDF jobs for the same quote. One call from a subcontractor login returns a company file link to a PDF of the text that was sent.',
      impact: 'Anyone on the internet who knows the app’s address and a quote id can run Tri Coast’s PDF bill up, or use up the monthly allowance so that every other PDF in the app fails. Anyone with a login, whatever their role, can also have a document of their own text hosted at a company file address.',
      reproduce: [
        '(developer) Without signing in, call getContractPdfUrl with {quote_id: <an unsigned quote>} ten times.',
        '(developer) Check the PDF service log: ten billed jobs for the same quote.',
        'Log in as a subcontractor account (crew@testtile.example.test).',
        '(developer) Call getTradeScopePdfUrl with html_content of your own: a company file link comes back.',
      ],
      register: [],
      async run(t) {
        await t.user(SUB, 'subcontractor', { full_name: 'TEST TILE CREW' });
        const q = await newQuote(t);
        await t.svc().ServiceLineItem.create({ quote_id: q.id, line_item_name: 'BATHROOM RENOVATION', quantity: 1, unit_price: 20000, total_price: 20000 });
        const env = t.platform.env;
        const n0 = env.fetch.calls(/docraptor\.com/).length;
        const calls = [];
        for (let i = 0; i < 10; i++) calls.push(await t.call('getContractPdfUrl', { quote_id: q.id }));
        const contractJobs = env.fetch.calls(/docraptor\.com/).slice(n0);
        const billed = contractJobs.filter((c) => c.json?.doc?.test === false).length;
        const ok = calls.filter((c) => c.status === 200 && (c.json?.pdf_base64 || c.json?.file_url)).length;

        const HTML = '<h1>Lab test document</h1><p>Text sent in the request.</p>';
        const n1 = env.fetch.calls(/docraptor\.com/).length;
        const u0 = env.integrationCalls('UploadFile').length;
        const scope = await t.callAs(SUB, 'getTradeScopePdfUrl', { html_content: HTML, quote_number: 'Q-TEST-0801', trade: 'Plumbing' }, 'subcontractor');
        const scopeJobs = env.fetch.calls(/docraptor\.com/).slice(n1);
        const uploads = env.integrationCalls('UploadFile').length - u0;
        const exact = scopeJobs.some((c) => String(c.json?.doc?.document_content || '') === HTML);
        const rows = [
          { fn: 'getContractPdfUrl (no login, 10 calls)', http: [...new Set(calls.map((c) => c.status))].join(', '), pdf_jobs: contractJobs.length, billed, result: `${ok} of 10 returned a contract PDF` },
          { fn: 'getTradeScopePdfUrl (subcontractor login, 1 call)', http: String(scope.status), pdf_jobs: scopeJobs.length, billed: scopeJobs.filter((c) => c.json?.doc?.test === false).length, result: scope.json?.file_url ? `company file link returned (${uploads} file stored)` : JSON.stringify(scope.json).slice(0, 80) },
        ];
        const repro = billed >= 10 || (scope.status === 200 && !!scope.json?.file_url);
        return t.result({
          result: repro ? t.YES : t.NO,
          steps: [
            'A fake quote Q-TEST-0801 for PAT EXAMPLE (sent, not signed) with one line of work, and a subcontractor login.',
            'With no login, getContractPdfUrl is called ten times with that quote id.',
            'As the subcontractor login, getTradeScopePdfUrl is called with page text written in the request.',
          ],
          expected: 'The contract PDF needs the customer’s link token (or a staff login) and is reused per quote version; the scope PDF is limited to scheduling and admin and is built by the server from the job, not from text in the request; both are capped per caller.',
          observed: `${rows.map((r) => `${r.fn}: HTTP ${r.http}, ${r.pdf_jobs} PDF job(s) (billed ${r.billed}) — ${r.result}`).join('. ')}. The PDF job carried exactly the text sent in the request: ${exact ? 'yes' : 'no'}.`,
          code: {
            says: 'getContractPdfUrl has no login check: it reads the quote with full rights ("public page — no user auth required"), and unless the job is fully signed and already has a stored copy it builds the contract and posts it to the PDF service with test: false (a billed document) on every call. getTradeScopePdfUrl checks only that someone is logged in, sends the caller’s own page text to the PDF service, uploads the result and returns the public file link.',
            excerpts: [
              snip(t, PDFURL, /const \{ quote_id \} = await req\.json\(\)/, 0, 12, 'No login; the quote is read by id with full rights'),
              snip(t, PDFURL, /const docraptorRes = await fetch\('https:\/\/docraptor\.com\/docs'/, 0, 13, 'Every call is a billed PDF job'),
              snip(t, SCOPEPDF, /const user = await base44\.auth\.me\(\);/, 0, 5, 'Login only; the page text comes from the request'),
              snip(t, SCOPEPDF, /const uploadResult = await base44\.asServiceRole\.integrations\.Core\.UploadFile/, 0, 1, 'Stored in company file storage and the link returned'),
            ],
          },
          table: { title: 'What each path did', columns: [['fn', 'Function'], ['http', 'HTTP'], ['pdf_jobs', 'PDF jobs'], ['billed', 'Billed (test:false)'], ['result', 'Result']], rows, highlight: ['pdf_jobs', 'billed'] },
          where: `${PDFURL}:${lineNo(t, PDFURL, /no user auth required/)},${lineNo(t, PDFURL, /test: false/)}; ${SCOPEPDF}:${lineNo(t, SCOPEPDF, /const user = await base44\.auth\.me\(\);/)}`,
          related: 'Security review V-B-03; related S11, J15, Q16, AI-P7 (C14 shows the same contract function with no login for one call; this one shows there is no cap and no reuse)',
          note: 'The PDF service is blocked in the lab and answers with a fake PDF, so no document was paid for; what the test counts is how many billed jobs the app tried to send. The monthly plan and the price of going over it are only visible on the live account, as is whether Base44 limits how often a function can be called.',
          evidence: { contract_calls: calls.length, billed_contract_jobs: billed, scope_file_url: !!scope.json?.file_url, exact_html_sent: exact },
        });
      },
    },

    // ───────────────────────────────────────────── CX02 (V-A-04)
    {
      id: 'CX02', area: 'Security', severity: 'Medium',
      title: 'Anyone on the internet who knows the app’s address and a sold job’s quote id, no login needed, can make the app pay for four PDFs and file the job’s documents again, as often as they like',
      plain: 'The function that files a sold job’s paperwork in the office document store takes a quote id with no login, and nothing records that it already ran. Each call pays for four PDFs (summary, scope of work, contract, finished-materials order) and uploads them, plus the signed contract and every attachment, into the customer’s folder.',
      why: 'Each run costs four paid documents and a pile of uploads, and the answer it gives back includes the folder path, the region and any error text from the document store.',
      see: 'Three calls with no login: twelve paid PDF jobs and three sets of uploads into 3.0 Sales/Test Rep One/PAT EXAMPLE.',
      impact: 'Anyone on the internet who knows the app’s address and the quote id of a sold job (the customer has one, from their own quote link) can repeatedly run up the PDF bill, load the office document store and clutter a real customer’s job folder, and is told the folder path and any error text.',
      reproduce: [
        '(developer) Without signing in, call createSharePointCustomerFolder with {quote_id: <a sold job>} three times.',
        '(developer) Count the PDF jobs in the PDF service log: four per call.',
        'Open SharePoint, 3.0 Sales → Test Rep One → PAT EXAMPLE: the same documents filed again on each call.',
      ],
      register: ['contract:C17'],
      async run(t) {
        const sp = labGraph(t);
        try {
          const q = await newQuote(t, { quote_number: 'Q-TEST-0802', status: 'Sold', sold_date: today() });
          await t.svc().ServiceLineItem.create({ quote_id: q.id, line_item_name: 'BATHROOM RENOVATION', quantity: 1, unit_price: 20000, total_price: 20000 });
          await t.svc().MaterialLineItem.create({ quote_id: q.id, material: 'TILE (LAB)', quantity: 10, price_per_unit: 5, total_price: 50 });
          const env = t.platform.env;
          const n0 = env.fetch.calls(/docraptor\.com/).length;
          const calls = [];
          for (let i = 0; i < 3; i++) calls.push(await t.call('createSharePointCustomerFolder', { quote_id: q.id }));
          const jobs = env.fetch.calls(/docraptor\.com/).slice(n0);
          const billed = jobs.filter((c) => c.json?.doc?.test === false).length;
          const puts = sp.puts();
          const after = await t.get('Quote', q.id);
          const marks = Object.keys(after).filter((k) => /sharepoint|exported/i.test(k));
          const rows = calls.map((c, i) => ({ n: i + 1, http: c.status, answer: JSON.stringify(c.json).slice(0, 110), pdfs: jobs.slice(i * 4, i * 4 + 4).length }));
          const repro = calls.every((c) => c.status === 200) && billed >= 12;
          return t.result({
            result: repro ? t.YES : t.NO,
            steps: [
              'A fake sold job Q-TEST-0802 for PAT EXAMPLE (rep Test Rep One, Ontario) with one line of work and one material line.',
              'With no login, createSharePointCustomerFolder is called three times with that quote id.',
              'The PDF jobs and the uploads are counted, and the quote is checked for any mark saying the filing already happened.',
            ],
            expected: 'Only the automation (verified) or a logged-in admin can run the filing, and a job that was already filed is skipped.',
            observed: `${rows.map((r) => `Call ${r.n}: HTTP ${r.http} ${r.answer}`).join(' ')} Billed PDF jobs: ${billed} (4 per call). Uploads into the document store: ${puts.length} — ${[...new Set(puts.map((p) => p.name))].join(', ')}. Folder used: ${[...new Set(puts.map((p) => p.path.slice(0, p.path.lastIndexOf('/'))))].join(', ') || '(none)'}. Fields on the quote recording that the filing ran: ${marks.length ? marks.join(', ') : 'none'}.`,
            code: {
              says: 'The function takes the quote id from the request (direct call or automation payload) with no login check, and the only skip rules are about the job’s status. It then builds four PDFs through the paid service and uploads them with the signed contract and every attachment. Nothing is written back to say the filing has happened, so every call repeats the whole job.',
              excerpts: [
                snip(t, SPFOLDER, /^Deno\.serve\(async \(req\) => \{/, 0, 20, 'No login check; quote id from the request'),
                snip(t, SPFOLDER, /const pdfs = await generateAllPdfs/, 0, 2, 'Four PDFs and the uploads on every call'),
                snip(t, SPLIB, /const \[summaryPdf, quotePdf, contractPdf, finishedMaterialsPdf\]/, 0, 6, 'The four documents'),
                snip(t, SPLIB, /doc: \{ document_content: html, name: filename, document_type: 'pdf', test: false \}/, 0, 0, 'Each is a billed document'),
              ],
            },
            table: { title: 'Three calls with no login', columns: [['n', 'Call'], ['http', 'HTTP'], ['pdfs', 'PDFs built'], ['answer', 'Answer to the caller']], rows, highlight: ['pdfs'] },
            where: `${SPFOLDER}:${lineNo(t, SPFOLDER, /const quoteId = body\.data\?\.id/)}; ${SPLIB}:${lineNo(t, SPLIB, /test: false/)}`,
            related: 'Security review V-A-04; related NEW-JRN-6, contract:C17 (C17 shows the same function failing silently for an unmapped region)',
            note: 'The PDF service and the office document store are blocked in the lab. For this case the lab answers the document-store calls with a stand-in so the upload steps can be counted (C17 shows what happens without it: the run stops at the first document-store call). Nothing left the machine. On live, an upload of a name that already exists is treated as "skipped", so repeats mainly cost PDFs and load rather than new files.',
            evidence: { answers: calls.map((c) => c.json), billed_pdf_jobs: billed, uploads: puts },
          });
        } finally { sp.stop(); }
      },
    },

    // ───────────────────────────────────────────── CX03 (V-A-05)
    {
      id: 'CX03', area: 'Security', severity: 'Medium',
      title: 'Anyone with a login to the app, whatever their role, including subcontractor accounts, can make the server download a file from any web address and file it in the company document store under a real customer’s job',
      plain: 'An attachment row on a job carries a web address and a file name, and any login can create one. When the job’s paperwork is filed, the server fetches that address itself — whatever it is — and uploads what comes back into the customer’s folder in the office document store, under the name and file type given on the row.',
      why: 'Staff trust what is in a job folder. A document filed there under a name like "Signed change order" is taken as genuine. The server also fetches an address of the caller’s choosing, using its own network position and credentials.',
      see: 'The customer folder 3.0 Sales/Test Rep One/PAT EXAMPLE now holds a file named "Signed change order.pdf" whose contents came from an address outside the company.',
      impact: 'Anyone with a login to the app, whatever their role, including subcontractor accounts, can place a file of their choosing into Tri Coast’s official job folders and can make the company’s server fetch web addresses it chose, which may include addresses only reachable from inside.',
      reproduce: [
        'Log in as a subcontractor account (crew@testtile.example.test).',
        '(developer) Create a QuoteAttachment on a sold job with file_url pointing at any address and file_name "Signed change order.pdf".',
        '(developer) Without signing in, call createSharePointCustomerFolder with that quote id.',
        'Open SharePoint, 3.0 Sales → Test Rep One → PAT EXAMPLE: the file is there under that name.',
      ],
      register: [],
      async run(t) {
        const sp = labGraph(t);
        const fh = labFileHost(t);
        try {
          await t.user(SUB, 'subcontractor', { full_name: 'TEST TILE CREW' });
          const q = await newQuote(t, { quote_number: 'Q-TEST-0803', status: 'Sold', sold_date: today(), signed_contract_url: 'https://files-elsewhere.example.test/signed-contract.pdf' });
          await t.svc().ServiceLineItem.create({ quote_id: q.id, line_item_name: 'BATHROOM RENOVATION', quantity: 1, unit_price: 20000, total_price: 20000 });
          const att = await t.svc().QuoteAttachment.create({ quote_id: q.id, file_url: 'https://files-elsewhere.example.test/anything', file_name: 'Signed change order.pdf', file_type: 'application/pdf' });
          await t.setFields('QuoteAttachment', att.id, { created_by: SUB, created_by_id: await t.userId(SUB) });
          const ruleCreate = entityRule('QuoteAttachment', 'create');
          const subMayCreate = ruleAllows(ruleCreate, { id: await t.userId(SUB), email: SUB, role: 'subcontractor' }, { quote_id: q.id });
          const r = await t.call('createSharePointCustomerFolder', { quote_id: q.id });
          const hits = fh.hits();
          const puts = sp.puts();
          const planted = puts.find((p) => p.name === 'Signed change order.pdf');
          const rows = [
            { what: 'Rule for creating an attachment row', detail: `create: ${JSON.stringify(ruleCreate)} — a subcontractor login may add one to this job: ${subMayCreate ? 'yes' : 'no'}` },
            { what: 'Addresses the server fetched by itself', detail: hits.length ? hits.map((h) => `${h.method} ${h.url}`).join('; ') : '(none)' },
            { what: 'Filed into the customer folder', detail: planted ? `${planted.path} (${planted.type}, ${planted.bytes} bytes)` : '(not filed)' },
            { what: 'Everything filed by this one call', detail: puts.map((p) => p.name).join(', ') || '(nothing)' },
          ];
          return t.result({
            result: planted && hits.length ? t.YES : t.NO,
            steps: [
              'A fake sold job Q-TEST-0803 for PAT EXAMPLE, whose stored signed contract address is an outside one.',
              'A subcontractor login adds an attachment row to that job: file name "Signed change order.pdf", file type PDF, and an address outside the company. The rule for creating an attachment row is read from the data definition and checked for that account.',
              'With no login, createSharePointCustomerFolder is called for the job (the same call as CX02).',
              'The test records which addresses the server fetched and what was filed in the customer’s folder.',
            ],
            expected: 'Attachment files are only ever fetched from the app’s own file storage (the address is checked), attachment rows can only be added by staff with access to that job, and the file name and type are restricted.',
            observed: `Filing call: HTTP ${r.status} ${JSON.stringify(r.json).slice(0, 140)}. The server fetched ${hits.length} outside address(es): ${hits.map((h) => h.url).join('; ') || '(none)'}. Files put into the customer folder: ${puts.length} — ${puts.map((p) => p.name).join(', ') || '(none)'}. The planted name was filed: ${planted ? `yes, at ${planted.path}` : 'no'}. Create rule for attachment rows: ${JSON.stringify(ruleCreate)}; a subcontractor login qualifies: ${subMayCreate ? 'yes' : 'no'}.`,
            code: {
              says: 'The filing helper loops over the job’s attachment rows, fetches att.file_url as it is, and uploads what comes back under att.file_name with att.file_type as the file type. The stored signed-contract address is fetched the same way. Neither address is checked against the app’s own file storage, and the attachment data definition lets any login create a row.',
              excerpts: [
                snip(t, SPLIB, /for \(const att of attachments\) \{/, 0, 9, 'Any address on the row is fetched and uploaded under its own name'),
                snip(t, SPLIB, /if \(quote\.signed_contract_url\) \{/, 0, 3, 'The stored signed contract is fetched the same way'),
                t.codeAt(ATTDEF, t.findLines(ATTDEF, /"rls": \{/)[0], t.findLines(ATTDEF, /"rls": \{/)[0] + 2, 'Anyone with a login may create an attachment row'),
              ],
            },
            table: { title: 'What the one filing call did', columns: [['what', 'Checked'], ['detail', 'Result']], rows, highlight: ['detail'] },
            where: `${SPLIB}:${lineNo(t, SPLIB, /const attRes = await fetch\(att\.file_url\)/)}; ${ATTDEF}:${t.findLines(ATTDEF, /"rls": \{/)[0]}`,
            related: 'Security review V-A-05; related S13, D23, D30 (it rides on CX02: the filing call itself needs no login)',
            note: 'The lab does not enforce Base44’s data rules, so the attachment row was created with full rights and the rule was read and checked separately (it is "create: true", so any login qualifies). The outside address is a made-up one answered inside the lab, and the office document store is a lab stand-in for this case; nothing left the machine. Whether Base44’s functions can reach addresses inside a network needs a live check.',
            evidence: { create_rule: ruleCreate, fetched: hits, uploaded: puts },
          });
        } finally { sp.stop(); fh.stop(); }
      },
    },
  ],
};
