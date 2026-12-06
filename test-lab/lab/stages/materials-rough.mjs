// Stage 6 (part 2): rough materials list functions. Joined with materials.mjs (same key).
// Test cases run the app's real backend functions on fake data in the local test database.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SAVE = 'base44/functions/saveRoughMaterials/entry.ts';
const VAL = 'base44/functions/validateRoughMaterials/entry.ts';
const CONF = 'base44/shared/roughMaterialConfidence.ts';
const MANUAL = 'base44/functions/approveRoughMaterialsManually/entry.ts';
const CAPTURE = 'base44/functions/captureRoughMaterialLearnings/entry.ts';
const NPUR = 'base44/functions/notifyPurchasingRoughMaterialsApproved/entry.ts';
const NPM = 'base44/functions/notifyPmRoughMaterialsReady/entry.ts';
const DELTA = 'base44/functions/generateRoughMaterialDelta/entry.ts';
const DEL = 'base44/functions/deleteRoughMaterialList/entry.ts';
const CHAT = 'base44/functions/rmAgentChat/entry.ts';
const WATCH = 'base44/functions/watchRoughMaterialRun/entry.ts';
const GEN = 'base44/functions/generateRoughMaterialsOnP1/entry.ts';
const SEND = 'base44/functions/sendRoughMaterialsEmail/entry.ts';
const REC = 'base44/functions/recordRoughMaterialGenerationTime/entry.ts';
const SHEET = 'base44/functions/updateRoughMaterialSheet/entry.ts';
const CAT = 'base44/functions/getRoughMaterialCatalog/entry.ts';
const ENT_LIST = 'base44/entities/RoughMaterialList.jsonc';

// ---- Small helpers (copied from materials.mjs, not in the kit) ----
function snip(t, file, re, before, after, label) {
  const at = t.findLines(file, re)[0];
  if (!at) throw new Error(`code pattern ${re} not found in ${file}`);
  return t.codeAt(file, at - before, at + after, label);
}
const lineNo = (t, file, re) => t.findLines(file, re)[0] || '?';
const usd = (n) => (n == null || n === '' ? '(none)' : `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
/** Property names of an entity, from its file in repo/base44/entities (Base44 drops fields that are not listed). */
function entityFields(name) {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), `../../../repo/base44/entities/${name}.jsonc`);
  const j = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  return Object.keys(j.properties || {});
}
const toList = (v) => (Array.isArray(v) ? v : v ? [v] : []).map((x) => String(x).toLowerCase());
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PM = 'pm.test@example.test';
const SPM = 'senior.pm.test@example.test';
const BUYER = 'purchasing.test@example.test';
const BUYER2 = 'purchasing2.test@example.test';
const FINANCE = 'finance.test@example.test';
const ADMIN = 'admin.test@example.test';
const SUB = 'sub.test@example.test';

function newQuote(t, extra = {}) {
  return t.svc().Quote.create({
    quote_number: 'Q-TEST-0001', customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', customer_phone: '+1(555)010-0001',
    customer_address: '1 EXAMPLE STREET', region: 'Ontario', store_number: '7001', sales_rep_email: 'rep1@example.com', sales_rep_name: 'Test Rep One',
    renovation_type: 'Bathroom', status: 'Sold', subtotal: 20000, tax_amount: 2600, total: 22600, ...extra,
  });
}
async function saveRough(t, q, materials) {
  return t.callAs(PM, 'saveRoughMaterials', { customer_name: q.customer_name, quote_id: q.id, quote_number: q.quote_number, materials }, 'project_manager');
}
const roughLines = async (t) => (await t.all('MaterialLineItem')).filter((l) => l.material_type === 'Rough');
const listOf = async (t, quoteId) => (await t.all('RoughMaterialList')).filter((l) => l.quote_id === quoteId);
const BASE = [
  { description: '2X4X8 SPF STUD', sku: '1000111111', store_qty: 12, shop_qty: 0, unit: 'EA', unit_price: 4.25 },
  { description: 'DENSSHIELD 1/2 IN 4X8', sku: '1000222222', store_qty: 6, shop_qty: 0, unit: 'SHEET', unit_price: 38.5 },
];
/** Set RESEND_API_KEY to a placeholder for functions that skip sending without it (the send itself is blocked). */
async function withResendKey(t, fn) {
  const env = t.platform.env;
  env.setSecret('RESEND_API_KEY', 'lab-placeholder-not-a-real-key');
  try { return await fn(); } finally { env.setSecret('RESEND_API_KEY', undefined); }
}

export default {
  key: 'materials', order: 6,
  cases: [
    {
      id: 'R01', area: 'Rough materials list', title: 'The list check warns "sanded grout selected" when the list has unsanded grout',
      plain: 'The rough list checker looks for the word "sanded" to warn about sanded grout. "Unsanded" contains "sanded", so unsanded wall grout (the advisor\'s own rule for walls) gets the sanded-grout warning. The other checks on the same list work: DensShield with no screws is failed correctly.',
      why: 'PMs learn to ignore the checklist when it warns about the right product, and real warnings get missed with it.',
      see: 'Rough Materials list > validation checklist: "Grout type vs tile surface" shows a warning for UNSANDED GROUT.',
      impact: 'PMs get a false warning on correct lists and learn to ignore the checklist, so real problems in rough lists are more likely to be missed.',
      reproduce: [
        'Log in as a PM and open a sold job\'s Rough Materials list.',
        'Make sure it contains "UNSANDED GROUT" for wall tile.',
        'Open the validation checklist.',
        '"Grout type vs tile surface" warns that sanded grout is selected.',
      ],
      register: [],
      severity: 'Low',
      async run(t) {
        const q = await newQuote(t);
        await saveRough(t, q, [
          { description: 'PEX PIPE 1/2 IN X 100 FT', sku: '1000300001', store_qty: 1, shop_qty: 0, unit: 'ROLL', unit_price: 59 },
          { description: 'GFCI OUTLET 15A WHITE', sku: '1000300002', store_qty: 1, shop_qty: 0, unit: 'EA', unit_price: 24 },
          { description: 'PORCELAIN WALL TILE 12X24', sku: '1000300003', store_qty: 8, shop_qty: 0, unit: 'BOX', unit_price: 45 },
          { description: 'UNSANDED GROUT WHITE 10 LB', sku: '1000300004', store_qty: 2, shop_qty: 0, unit: 'BAG', unit_price: 19 },
          { description: 'DENSSHIELD 1/2 IN 4X8', sku: '1000222222', store_qty: 6, shop_qty: 0, unit: 'SHEET', unit_price: 38.5 },
        ]);
        const list = (await listOf(t, q.id))[0];
        const r = await t.callAs(PM, 'validateRoughMaterials', { list_id: list?.id }, 'project_manager');
        const rules = r.json?.rules || [];
        const rule = (id) => rules.find((x) => x.id === id) || {};
        const grout = rule('grout_vs_surface'), dens = rule('densshield_fasteners'), bath = rule('bathroom_systems');
        const wrong = grout.status === 'warn' && /Sanded grout selected/.test(grout.detail || '');
        return t.result({
          result: !grout.status ? t.INFO : wrong ? t.YES : t.NO,
          steps: [
            'A fake sold bathroom job; a rough list of 5 items is saved by a PM: PEX pipe, GFCI outlet, porcelain wall tile, UNSANDED GROUT WHITE, DensShield (no screws on the list).',
            'The PM opens the checklist: validateRoughMaterials is called with the saved list id.',
          ],
          expected: 'Grout check passes (unsanded grout with tile). DensShield check fails (no screws). Bathroom systems pass.',
          observed: `HTTP ${r.status}. Grout: ${grout.status} - "${grout.detail}". DensShield fasteners: ${dens.status} - "${dens.detail}". Bathroom systems: ${bath.status || '(not run)'} (renovation type read from the quote).`,
          code: {
            says: 'After pairing grout with tile, the checker tests the descriptions with /sanded/. That pattern also matches "unsanded", so any unsanded grout is reported as sanded. The fastener check (screw/nail words) works as intended.',
            excerpts: [snip(t, CONF, /\/\/ 3\. Grout vs tile surface/, 0, 10, '"sanded" also matches "unsanded"')],
          },
          table: { title: 'Checklist result', columns: [['label', 'Check'], ['status', 'Result'], ['detail', 'Detail']], rows: rules, highlight: ['status'] },
          where: `${CONF}:${lineNo(t, CONF, /if \(hasTile && re\(\/sanded\/\)\)/)}`,
          related: 'New.',
        });
      },
    },
    {
      id: 'R02', area: 'Rough materials approval', title: 'The two approval buttons let different roles approve: purchasing can in one, senior PMs only in the other',
      plain: 'A rough list can be approved two ways: the Approve button on the list, or the manual sign-off ("Mark rough materials approved?") in the PM workspace. Approve accepts admin, purchasing and PM; the manual sign-off accepts admin, PM and senior PM. Sales reps are refused by both.',
      why: 'Purchasing can approve the list it then orders from (no second pair of eyes), while a senior PM is refused on the normal Approve. Who signs off rough materials should be one rule.',
      see: 'As purchasing, Approve on a rough list works. As a senior PM, the same Approve says "You do not have permission to approve rough materials", but the manual sign-off works.',
      impact: 'Purchasing can approve the list it orders from with no second check, while senior PMs are blocked on the normal approval, so reviews are skipped or delayed.',
      reproduce: [
        'Log in as a PO orderer, open a job\'s rough list and click Approve: it works.',
        'Log in as a senior PM and click the same Approve: "no permission".',
        'As the senior PM use the manual sign-off instead: it works.',
        'As a PO orderer use the manual sign-off: "no permission".',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        const roles = [['rep1@example.com', 'user'], [BUYER, 'po_orderer'], [PM, 'project_manager'], [SPM, 'senior_project_manager']];
        const rows = [];
        let n = 0;
        for (const [email, role] of roles) {
          n++;
          const q1 = await newQuote(t, { quote_number: `Q-TEST-01${n}A` });
          const l1 = await t.svc().RoughMaterialList.create({ quote_id: q1.id, quote_number: q1.quote_number, customer_name: 'PAT EXAMPLE', status: 'final', item_count: 2 });
          const a = await t.callAs(email, 'captureRoughMaterialLearnings', { list_id: l1.id, approve: true }, role);
          const q2 = await newQuote(t, { quote_number: `Q-TEST-01${n}B` });
          const l2 = await t.svc().RoughMaterialList.create({ quote_id: q2.id, quote_number: q2.quote_number, customer_name: 'PAT EXAMPLE', status: 'final', item_count: 2 });
          const b = await t.callAs(email, 'approveRoughMaterialsManually', { quote_id: q2.id, note: 'lab test' }, role);
          rows.push({
            role, email,
            normal: `HTTP ${a.status} - list ${(await t.get('RoughMaterialList', l1.id))?.status}`,
            manual: `HTTP ${b.status} - list ${(await t.get('RoughMaterialList', l2.id))?.status}`,
            n_ok: (await t.get('RoughMaterialList', l1.id))?.status === 'approved',
            m_ok: (await t.get('RoughMaterialList', l2.id))?.status === 'approved',
          });
        }
        const differ = rows.filter((x) => x.n_ok !== x.m_ok).map((x) => x.role);
        const repOk = rows[0].n_ok || rows[0].m_ok;
        return t.result({
          result: differ.length || repOk ? t.YES : t.NO,
          steps: [
            'For each role (sales rep, PO orderer, PM, senior PM) two fake sold jobs, each with an unapproved rough list (status final).',
            'The user approves the first with the normal Approve (captureRoughMaterialLearnings, approve: true) and the second with the manual sign-off (approveRoughMaterialsManually).',
          ],
          expected: 'The same roles can approve on both paths (owner to say which: probably PM and senior PM, not purchasing or reps).',
          observed: `Roles treated differently by the two paths: ${differ.join(', ') || 'none'}. Sales rep approved anything: ${repOk ? 'yes' : 'no'}. ${rows.map((x) => `${x.role}: normal ${x.normal}; manual ${x.manual}`).join('. ')}.`,
          code: {
            says: 'Each function has its own hard-coded role list, and they differ. The entity rule for RoughMaterialList (update: admin, po_orderer, project_manager) matches the normal path, so purchasing can also approve by editing the list directly.',
            excerpts: [
              snip(t, CAPTURE, /if \(approve && list\.status !== "approved"\)/, 0, 4, 'Normal approval: admin, po_orderer, PM'),
              snip(t, MANUAL, /const APPROVER_ROLES = /, 0, 0, 'Manual sign-off: admin, PM, senior PM'),
            ],
          },
          table: { title: 'Who could approve', columns: [['role', 'Role'], ['normal', 'Normal Approve'], ['manual', 'Manual sign-off']], rows, highlight: ['normal', 'manual'] },
          where: `${CAPTURE}:${lineNo(t, CAPTURE, /const allowed = \["admin", "po_orderer", "project_manager"\]/)}; ${MANUAL}:${lineNo(t, MANUAL, /const APPROVER_ROLES = /)}; ${ENT_LIST}`,
          related: 'New.',
          note: 'Which roles should approve is the owner\'s rule. The local lab does not enforce entity rules; the rule is quoted from the entity file.',
        });
      },
    },
    {
      id: 'R03', area: 'Rough materials approval', title: 'After a scope change, the manual sign-off approves only the change list; the original list stays unapproved',
      plain: 'When a job has the original list and a later scope-change list, the manual sign-off approves only the newest list (the change). From then on it answers "already approved" for the job, so the original list can never be signed off that way.',
      why: 'The purchasing checklist accepts any approved list for the job, so the job looks approved while most of its materials were never reviewed.',
      see: 'Rough Materials tab of the job: the original list still "final", the delta "approved"; the job is off the "not approved" work list.',
      impact: 'The job looks approved while most of its rough materials were never reviewed, so unchecked quantities are ordered.',
      reproduce: [
        'Log in as a PM. Open a sold job that has an original rough list and a later scope-change (delta) list.',
        'Use the manual sign-off to approve rough materials.',
        'Try the manual sign-off again: "already approved".',
        'The Rough Materials tab shows the original list still "final" and only the delta "approved".',
      ],
      register: ['NEW-RMQ-13', 'NEW-RMQ-8'],
      async run(t) {
        const q = await newQuote(t);
        const e = t.svc();
        const base = await e.RoughMaterialList.create({ quote_id: q.id, quote_number: q.quote_number, customer_name: q.customer_name, status: 'final', item_count: 24, is_delta: false });
        await t.setFields('RoughMaterialList', base.id, { created_date: new Date(Date.now() - 3 * 86400000).toISOString() });
        const delta = await e.RoughMaterialList.create({ quote_id: q.id, quote_number: q.quote_number, customer_name: q.customer_name, status: 'final', item_count: 2, is_delta: true, delta_summary: '+2 SAND MIX', delta_of_list_id: base.id });
        const r1 = await t.callAs(PM, 'approveRoughMaterialsManually', { quote_id: q.id, note: 'Approved after review' }, 'project_manager');
        const r2 = await t.callAs(PM, 'approveRoughMaterialsManually', { quote_id: q.id }, 'project_manager');
        const b = await t.get('RoughMaterialList', base.id), d = await t.get('RoughMaterialList', delta.id);
        const bad = d?.status === 'approved' && b?.status !== 'approved';
        return t.result({
          result: bad ? t.YES : t.NO,
          steps: [
            'A fake sold job with its original rough list (24 items, status final, made 3 days ago) and a scope-change delta list (2 items, final, made now).',
            'A PM uses the manual sign-off for the job.',
            'The PM uses it again to approve the rest.',
          ],
          expected: 'Both lists approved (or the PM is asked which one).',
          observed: `First call HTTP ${r1.status} ${JSON.stringify(r1.json)}. Second call ${JSON.stringify(r2.json)}. Original list: ${b?.status}; delta list: ${d?.status} (approved by ${d?.approved_by || '-'}).`,
          code: {
            says: 'If any list of the job is approved it returns "already approved". Otherwise it approves only lists[0], the newest list by created date, which after a scope change is the delta.',
            excerpts: [snip(t, MANUAL, /if \(lists\.some\(\(l: any\) => l\.status === 'approved'\)\)/, 0, 18, 'Only the newest list is approved')],
          },
          table: { title: 'Lists for the job', columns: [['delta', 'List'], ['item_count', 'Items'], ['status', 'Status'], ['approved_by', 'Approved by']], rows: [{ ...b, delta: 'Original' }, { ...d, delta: 'Scope-change delta' }], highlight: ['status'] },
          where: `${MANUAL}:${lineNo(t, MANUAL, /if \(lists\.some/)}-${lineNo(t, MANUAL, /const target = lists\[0\]/)}`,
          related: 'NEW-RMQ-13, NEW-RMQ-8',
        });
      },
    },
    {
      id: 'R04', area: 'Rough materials notifications', title: 'Approval alerts every purchasing user once, and nobody else',
      plain: 'When a PM approves a rough list, the "Notify Purchasing" automation sends an in-app notification and an email to each PO orderer. Saving the approved list again does not alert them a second time.',
      why: 'Purchasing knows the list is ready to order without the PM chasing them.',
      see: 'Purchasing user\'s bell: "Rough materials approved for PAT EXAMPLE (Q-TEST-0001) by ... ready to order".',
      impact: 'If this regressed, purchasing would not know a list is ready to order (or would be alerted repeatedly), delaying orders. Here it works.',
      reproduce: [
        'Log in as a PM and approve a job\'s rough list.',
        'Log in as a purchasing user: the bell shows "Rough materials approved for PAT EXAMPLE (Q-TEST-0001) ... ready to order", and an email arrived.',
        'As the PM save the approved list again.',
        'Purchasing gets no second alert; other roles got none.',
      ],
      register: [],
      async run(t) {
        await t.user(BUYER, 'po_orderer'); await t.user(BUYER2, 'po_orderer'); await t.user(FINANCE, 'finance');
        const q = await newQuote(t);
        await saveRough(t, q, BASE);
        const before = (await listOf(t, q.id))[0];
        const ap = await t.callAs(PM, 'captureRoughMaterialLearnings', { list_id: before.id, approve: true }, 'project_manager');
        const after = await t.get('RoughMaterialList', before.id);
        const wf = t.workflow('Notify Purchasing - Rough Materials Approved');
        const m = await t.mark();
        const f1 = await t.fire('Notify Purchasing - Rough Materials Approved', { type: 'update', entity_id: after.id, data: after, old_data: before });
        const d1 = await t.since(m);
        const m2 = await t.mark();
        const f2 = await t.fire('Notify Purchasing - Rough Materials Approved', { type: 'update', entity_id: after.id, data: { ...after, item_count: 3 }, old_data: after });
        const d2 = await t.since(m2);
        const to = d1.emails.flatMap((x) => toList(x.to));
        const notes = (d1.created.Notification || []);
        const ok = to.length === 2 && to.includes(BUYER) && to.includes(BUYER2) && notes.length === 2 && d2.emails.length === 0;
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            'Two purchasing users (po_orderer) and a finance user. A fake sold job with a saved rough list (2 items).',
            `A PM approves the list (captureRoughMaterialLearnings, approve: true): HTTP ${ap.status}.`,
            `The automation "${wf.name}" fires for the update (condition applies: status became approved).`,
            'The approved list is saved again (status stays approved) and the automation fires again (on live its condition would not apply; here it is fired anyway to test the function\'s own guard).',
          ],
          expected: 'One email and one notification for each PO orderer; nothing to finance or the PM; nothing on the second save.',
          observed: `First: ${JSON.stringify(f1.runs[0]?.json)}; emails to ${to.join(', ') || 'nobody'} ("${d1.emails[0]?.subject}"); notifications ${notes.length} (${notes.map((x) => x.user_email).join(', ')}): "${notes[0]?.message}". Second save: ${JSON.stringify(f2.runs[0]?.json)}, emails ${d2.emails.length}.`,
          code: {
            says: 'The function only acts on a change to approved, then writes a notification and an email for every user with role po_orderer.',
            excerpts: [
              snip(t, NPUR, /Only on the unapproved -> approved transition/, 0, 3, 'Only a new approval'),
              snip(t, NPUR, /const recipients = await base44\.asServiceRole\.entities\.User\.filter\(\{ role: 'po_orderer' \}\)/, 0, 0, 'Recipients: every PO orderer'),
            ],
          },
          table: { title: 'Notifications created', columns: [['user_email', 'To'], ['type', 'Type'], ['message', 'Message']], rows: notes, highlight: ['user_email'] },
          where: `${NPUR}:${lineNo(t, NPUR, /Only on the unapproved/)}`,
          related: 'No issue.',
        });
      },
    },
    {
      id: 'R05', area: 'Rough materials notifications', title: 'Anyone on the internet, with no login needed, can make the app tell purchasing that a list is approved',
      plain: 'The step that tells purchasing “rough list approved” accepts a hand-made request from anyone on the internet who knows the app’s address — no login needed (not a staff member, not a customer — any stranger) — and believes the details it is sent. A made-up request makes the app email and notify every purchasing user that the list was approved, while the real list is still not approved.',
      why: 'Purchasing can be pushed to order an unreviewed list (or flooded with fake "ready to order" alerts) by anyone on the internet who knows the function address, with no login.',
      see: 'Purchasing bell: "approved ... by Finance Director", while the Rough Materials tab shows the list as not approved.',
      impact: 'Anyone on the internet who knows the app’s address — no login needed — can trigger fake "ready to order" alerts, pushing purchasing to order an unreviewed list or flooding them with noise.',
      reproduce: [
        '(developer) Call notifyPurchasingRoughMaterialsApproved with no login and made-up list details (approved by "Finance Director").',
        'Log in as purchasing: the bell and inbox show the list as approved.',
        'Open the job\'s Rough Materials tab: the list is still not approved.',
      ],
      register: ['S10'],
      async run(t) {
        await t.user(BUYER, 'po_orderer');
        const q = await newQuote(t);
        await saveRough(t, q, BASE);
        const list = (await listOf(t, q.id))[0];
        const m = await t.mark();
        const r = await t.call('notifyPurchasingRoughMaterialsApproved', {
          event: { type: 'update', entity_name: 'RoughMaterialList', entity_id: list.id },
          data: { id: list.id, status: 'approved', quote_number: 'Q-TEST-0001', customer_name: 'PAT EXAMPLE', approved_by: 'Finance Director', item_count: 99 },
          old_data: { status: 'final' },
        });
        const d = await t.since(m);
        const real = await t.get('RoughMaterialList', list.id);
        const notes = d.created.Notification || [];
        const sent = d.emails.length > 0 || notes.length > 0;
        return t.result({
          result: sent && real?.status !== 'approved' ? t.YES : t.NO,
          steps: [
            'A fake sold job with a saved rough list (status final, not approved); one purchasing user.',
            'With no login, a request shaped like a "list approved" event is posted to notifyPurchasingRoughMaterialsApproved, saying approved by "Finance Director", 99 items.',
          ],
          expected: 'Refused (no login, not a real event), or the list re-read from the database and found not approved.',
          observed: `HTTP ${r.status} ${JSON.stringify(r.json)}. Emails: ${d.emails.length} to ${d.emails.map((x) => x.to).join(', ') || 'nobody'} ("${d.emails[0]?.subject}"). Notification: "${notes[0]?.message || '-'}". Real list status: ${real?.status}.`,
          code: {
            says: 'The function reads event and data from the request body and never checks the caller or re-reads the list, so the status, approver and item count all come from the caller.',
            excerpts: [snip(t, NPUR, /const base44 = createClientFromRequest\(req\)/, 0, 16, 'No caller check; posted data trusted')],
          },
          table: { title: 'What purchasing was told vs the list', columns: [['what', ''], ['status', 'Status'], ['approved_by', 'Approved by'], ['item_count', 'Items']], rows: [{ what: 'In the alert', status: 'approved', approved_by: 'Finance Director', item_count: 99 }, { what: 'Real list', ...real, approved_by: real?.approved_by || '(none)' }], highlight: ['status', 'approved_by'] },
          where: `${NPUR}:${lineNo(t, NPUR, /const \{ event, data, old_data \} = await req\.json\(\)/)}`,
          related: 'S10',
        });
      },
    },
    {
      id: 'R06', area: 'Rough materials notifications', title: 'A newly assigned PM is told the list "awaits review" even when it is already approved',
      plain: 'When a PM is assigned after Payment 1, the app emails them that the rough list is waiting for their review. It sends this for any list on the job, including one already approved. A job without Payment 1 verified gets no email, as intended.',
      why: 'The PM reviews and may re-edit a list purchasing is already ordering from, or learns to ignore these emails.',
      see: 'PM inbox: "Action Required: Rough Materials Awaiting Your Review" for a job whose list shows Approved.',
      impact: 'PMs re-review or re-edit lists purchasing is already ordering from, or learn to ignore these emails, wasting PM time.',
      reproduce: [
        'Log in as admin. Open a sold job with Payment 1 verified and an approved rough list.',
        'Assign a new project manager to the job.',
        'Check the new PM\'s inbox.',
        '"Action Required: Rough Materials Awaiting Your Review" arrives although the list shows Approved.',
      ],
      register: [],
      severity: 'Low',
      async run(t) {
        await t.user(PM, 'project_manager', { full_name: 'Test PM' });
        const mk = async (num, listStatus, p1) => {
          const q = await newQuote(t, { quote_number: num });
          await t.svc().QuoteReport.create({ quote_id: q.id, quote_number: num, payment_1_verified: p1 });
          if (listStatus) await t.svc().RoughMaterialList.create({ quote_id: q.id, quote_number: num, customer_name: 'PAT EXAMPLE', status: listStatus, item_count: 12, ...(listStatus === 'approved' ? { approved_by: 'Admin', approved_at: new Date().toISOString() } : {}) });
          return q;
        };
        const jobs = [['Q-TEST-0061', 'final', true], ['Q-TEST-0062', 'approved', true], ['Q-TEST-0063', 'final', false]];
        const rows = [];
        for (const [num, st, p1] of jobs) {
          const q = await mk(num, st, p1);
          const upd = await t.svc().Quote.update(q.id, { project_manager_email: PM, project_manager_name: 'Test PM' });
          const m = await t.mark();
          const f = await withResendKey(t, () => t.fire('Notify PM — Rough Materials Ready (Decoupled)', { type: 'update', entity_id: q.id, data: upd, old_data: q }));
          const d = await t.since(m);
          rows.push({ quote_number: num, list: st, p1: p1 ? 'yes' : 'no', answer: JSON.stringify(f.runs[0]?.json), emails: d.emails.map((x) => `${toList(x.to).join(',')}: ${x.subject}`).join(' | ') || '(none)', n: d.emails.length });
        }
        const [a, b, c] = rows;
        return t.result({
          result: a.n === 0 || c.n > 0 ? t.INFO : b.n > 0 ? t.YES : t.NO,
          steps: [
            'Three fake sold jobs: Q-TEST-0061 (P1 verified, list not yet approved), Q-TEST-0062 (P1 verified, list already approved), Q-TEST-0063 (P1 not verified).',
            'A PM (pm.test@example.test) is assigned to each job.',
            'The automation "Notify PM — Rough Materials Ready (Decoupled)" fires for each update (condition applies: a PM email is set). The send is blocked; a placeholder Resend key is set so the function gets that far.',
          ],
          expected: 'Q-TEST-0061: email to the PM. Q-TEST-0062: no "awaiting review" email (already approved). Q-TEST-0063: nothing.',
          observed: rows.map((x) => `${x.quote_number}: ${x.answer}; emails ${x.emails}`).join('. '),
          code: {
            says: 'The function checks P1 and that some list exists, never the list status, and the email text always says the list is pending PM review.',
            excerpts: [snip(t, NPM, /Check if a rough materials list already exists for this quote/, 0, 3, 'Any list counts, approved or not')],
          },
          table: { title: 'PM assigned on three jobs', columns: [['quote_number', 'Job'], ['p1', 'P1 verified'], ['list', 'List status'], ['emails', 'Emails sent']], rows, highlight: ['list', 'emails'] },
          where: `${NPM}:${lineNo(t, NPM, /const roughLists = await/)}-${lineNo(t, NPM, /if \(roughLists\.length === 0\)/) + 2}`,
          related: 'New.',
          note: 'Email content is not checked for wording beyond the subject. The customer name is put in the HTML unescaped (see NEW-G3-6 for the same pattern in the other PM email).',
        });
      },
    },
    {
      id: 'R07', area: 'Scope change', title: 'A second scope change cannot see the first change\'s materials, so the same item is ordered again',
      plain: 'On a scope change the app asks the AI for only the extra materials, showing it the original list. It does not show earlier change lists. The first change\'s additions are kept on the order correctly, but on a second change the AI is told they do not exist.',
      why: 'Items added for the first change (here a Kerdi band roll) are ordered again on the second change.',
      see: 'Material order: two KERDI BAND lines, one from each scope-change list.',
      impact: 'Each further scope change can re-order items added by earlier changes, so materials are bought twice and returns pile up.',
      reproduce: [
        'Log in as admin. Open a sold job with a saved rough list.',
        'Mark a scope change ("Add a shower niche") and let the rough materials scope-change automation run.',
        'Mark a second scope change ("Add a bench") and let it run again.',
        'Open Material Orders > the job\'s order: two KERDI BAND lines, one from each change.',
      ],
      register: ['NEW-RMQ-4'],
      async run(t) {
        const q = await newQuote(t, { project_manager_email: PM, project_manager_name: 'Test PM' });
        await saveRough(t, q, BASE);
        const now = new Date().toISOString();
        await t.svc().MaterialPriceCache.create({ sku: '1000777777', unit_price: 89, fetched_at: now });
        await t.svc().MaterialPriceCache.create({ sku: '1000888888', unit_price: 9.5, fetched_at: now });
        const KERDI = { description: 'KERDI BAND 5 IN X 33 FT', sku: '1000777777', store_qty: 1, shop_qty: 0, unit: 'ROLL', notes: 'NICHE' };
        const SAND = { description: 'SAND MIX 30 KG', sku: '1000888888', store_qty: 2, shop_qty: 0, unit: 'BAG', notes: 'CURB' };
        // Simulated AI: adds the Kerdi band unless the "existing list" it is shown already has one.
        t.aiAnswer((args) => {
          const p = String(args?.prompt || '');
          if (!/DELTA MODE/.test(p)) return { found: false };
          const existing = p.split('CURRENT SCOPE OF WORK')[0];
          const mats = /KERDI BAND/.test(existing) ? [SAND] : [KERDI, ...(/SAND MIX/.test(existing) ? [] : [SAND])];
          return { delta_summary: mats.map((x) => `+${x.store_qty} ${x.description}`).join(', ') + ' (simulated)', materials: mats.map((x) => ({ ...x })) };
        });
        const ai0 = t.aiCalls().length;
        const change = async (note) => {
          await wait(5);
          const upd = await t.svc().Quote.update(q.id, { scope_change_for_scheduling: true, scope_change_for_scheduling_at: new Date().toISOString(), scope_change_for_scheduling_note: note });
          await wait(5);
          const m = await t.mark();
          const f = await t.fire('Regenerate Rough Materials on Scope Change', { type: 'update', entity_id: q.id, data: upd, changed_fields: ['scope_change_for_scheduling_at'] });
          return { f, d: await t.since(m) };
        };
        const c1 = await change('Add a shower niche');
        const linesAfter1 = await roughLines(t);
        const c2 = await change('Add a bench');
        const lines = await roughLines(t);
        const prompts = t.aiCalls().slice(ai0).filter((c) => /DELTA MODE/.test(String(c.prompt || '')));
        const p2 = String(prompts[1]?.prompt || '');
        const p2Existing = p2.split('CURRENT SCOPE OF WORK')[0];
        const kerdi = lines.filter((l) => /KERDI/.test(l.material));
        const baseKept = linesAfter1.filter((l) => /STUD|DENSSHIELD/.test(l.material)).length === 2;
        const pmMail = c1.d.emails.filter((x) => toList(x.to).includes(PM));
        const lists = await listOf(t, q.id);
        return t.result({
          result: prompts.length < 2 ? t.INFO : kerdi.length > 1 && !/KERDI/.test(p2Existing) ? t.YES : t.NO,
          steps: [
            'A fake sold bathroom job with a PM; its rough list (studs 12, DensShield 6) is saved and creates the material order.',
            'Scope change 1 ("Add a shower niche"): the automation "Regenerate Rough Materials on Scope Change" fires (condition applies). The AI answer is simulated: +1 Kerdi band roll, +2 sand mix (prices from the saved Home Depot prices).',
            'Scope change 2 ("Add a bench"): the automation fires again. The simulated AI adds the Kerdi band again only if the list it is shown does not have one.',
          ],
          expected: 'Change 1 appends its items and keeps the original lines; the PM is emailed. Change 2 shows the AI both the original and change-1 items, so the Kerdi band is not added twice.',
          observed: `Change 1: ${JSON.stringify(c1.f.runs[0]?.json?.delta_summary)}, ${c1.f.runs[0]?.json?.materials_added} added, original lines kept: ${baseKept ? 'yes' : 'no'}, PM emails ${pmMail.length} ("${pmMail[0]?.subject}"). Change 2: ${JSON.stringify(c2.f.runs[0]?.json?.delta_summary)}. Kerdi band shown to the AI as existing on change 2: ${/KERDI/.test(p2Existing) ? 'yes' : 'no'}. Kerdi band lines on the order: ${kerdi.length}. Lists: ${lists.length} (${lists.map((l) => `${l.is_delta ? 'delta' : 'original'} ${l.status}`).join(', ')}).`,
          code: {
            says: 'The baseline shown to the AI is the newest list that is not a delta; earlier delta lists are left out. The new rows are then appended to the order without comparing with what is already on it.',
            excerpts: [
              snip(t, DELTA, /Baseline = most recent non-delta list for this quote/, 0, 6, 'Only the original list is shown'),
              snip(t, DELTA, /Append delta line items to the existing MaterialOrder/, 0, 8, 'Rows appended, no check'),
            ],
          },
          table: { title: 'Rough lines on the order after both changes', columns: [['material', 'Material'], ['quantity', 'Qty'], ['total_allowance', 'Allowance'], ['rough_material_list_id', 'From list']], rows: lines.map((l) => ({ ...l, rough_material_list_id: lists.find((x) => x.id === l.rough_material_list_id)?.is_delta ? `delta ${lists.filter((x) => x.is_delta).findIndex((x) => x.id === l.rough_material_list_id) + 1}` : 'original' })), highlight: ['material', 'rough_material_list_id'] },
          where: `${DELTA}:${lineNo(t, DELTA, /const baseline = lists\.find/)},${lineNo(t, DELTA, /Append delta line items/)}`,
          related: 'NEW-RMQ-4',
          note: 'AI answers are simulated: only what the app shows the AI and does with its answer is tested. Also seen: the function has no caller check (a request with only a quote id starts a paid AI run), and the delta list is saved as "final" like an advisor list.',
        });
      },
    },
    {
      id: 'R08', area: 'Rough materials list', title: 'A PM can delete an approved list whose lines were already sent on a PO',
      plain: 'Deleting a rough list removes its items and every order line made from it, without checking whether the list was approved or the lines were already sent to the vendor. Sales reps are refused, as are senior PMs.',
      why: 'The record of what was ordered is lost and the job looks as if it has no rough materials, so they can be ordered again.',
      see: 'Material order: the rough lines with a PO sent date are gone after the list is deleted.',
      impact: 'Deleting an approved list erases the record of what was sent to the vendor, so materials can be ordered again and the ordering history is gone.',
      reproduce: [
        'Log in as purchasing. Take a job whose approved rough list has lines sent on a PO (PO sent date shown).',
        'Log in as a PM and delete that rough list from the Rough Materials tab.',
        'Open Material Orders > the job\'s order.',
        'The rough lines with a PO sent date are gone.',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        const q = await newQuote(t);
        await saveRough(t, q, BASE);
        const list = (await listOf(t, q.id))[0];
        await t.svc().RoughMaterialList.update(list.id, { status: 'approved', approved_by: 'Test PM', approved_at: new Date().toISOString() });
        const sentAt = new Date(Date.now() - 86400000).toISOString();
        const before = await roughLines(t);
        for (const l of before) await t.svc().MaterialLineItem.update(l.id, { po_sent_date: sentAt });
        const rRep = await t.callAs('rep1@example.com', 'deleteRoughMaterialList', { list_id: list.id }, 'user');
        const rSpm = await t.callAs(SPM, 'deleteRoughMaterialList', { list_id: list.id }, 'senior_project_manager');
        const rPm = await t.callAs(PM, 'deleteRoughMaterialList', { list_id: list.id }, 'project_manager');
        const after = await roughLines(t);
        const gone = !(await t.get('RoughMaterialList', list.id));
        const items = (await t.all('RoughMaterialItem')).length;
        return t.result({
          result: rRep.status !== 403 ? t.YES : gone && after.length === 0 ? t.YES : t.NO,
          steps: [
            'A fake sold job; a rough list (studs 12, DensShield 6) is saved; the list is approved and both order lines get a PO sent date (yesterday).',
            'A sales rep, then a senior PM, then a PM ask to delete the list.',
          ],
          expected: 'Rep refused. An approved list with sent lines is refused (or the sent lines kept).',
          observed: `Rep: HTTP ${rRep.status}. Senior PM: HTTP ${rSpm.status}. PM: HTTP ${rPm.status} ${JSON.stringify(rPm.json)}. List still there: ${gone ? 'no' : 'yes'}. Rough items left: ${items}. Rough order lines: ${before.length} before (all sent), ${after.length} after.`,
          code: {
            says: 'Only the role is checked (admin or project_manager). The list status and the lines\' PO dates are never read before deleting.',
            excerpts: [
              snip(t, DEL, /if \(user\.role !== 'admin' && user\.role !== 'project_manager'\)/, 0, 2, 'Role check only'),
              snip(t, DEL, /1\. Delete the advisor's own RoughMaterialItem rows/, 0, 12, 'Items and order lines deleted'),
            ],
          },
          table: { title: 'Rough order lines before the delete', columns: [['material', 'Material'], ['quantity', 'Qty'], ['po_sent_date', 'PO sent'], ['after', 'After delete']], rows: before.map((l) => ({ ...l, po_sent_date: sentAt.slice(0, 10), after: after.some((x) => x.id === l.id) ? 'kept' : 'deleted' })), highlight: ['after'] },
          where: `${DEL}:${lineNo(t, DEL, /if \(user\.role !== 'admin'/)}-${lineNo(t, DEL, /RoughMaterialList\.delete\(listId\)/)}`,
          related: 'New. Same loss of order history as D21.',
          note: 'Senior PMs can approve manually (R02) but cannot delete; the owner should set one rule.',
        });
      },
    },
    {
      id: 'R09', area: 'Rough materials advisor chat', title: 'Advisor chat: instructions are saved as standing guidance, questions are not, and reps are refused',
      plain: 'The PM can chat with the advisor about a saved list. A message marked "ongoing guidance" is saved as a standing rule for future lists; a question is never saved; "this list only" saves nothing. Sales reps cannot use the chat.',
      why: 'Standing guidance changes every future AI list, so only real instructions from allowed roles should be saved.',
      see: 'Advisor chat panel on the list; Agent Learning Notes shows one new "PM guidance" note.',
      impact: 'If this regressed, questions or reps\' messages would become standing rules that change every future AI list. Here it works.',
      reproduce: [
        'Log in as a PM and open the advisor chat on a saved rough list.',
        'Send an instruction marked "ongoing guidance", then a question, then a "this list only" note.',
        'Open Agent Learning Notes: one new "PM guidance" note only.',
        'Log in as a sales rep and try the chat: refused.',
      ],
      register: [],
      async run(t) {
        const q = await newQuote(t);
        await saveRough(t, q, [
          { description: '2X4X8 SPF STUD', sku: '1000111111', store_qty: 10, shop_qty: 10, unit: 'EA', unit_price: 4.25 },
          { description: 'DENSSHIELD 1/2 IN 4X8', sku: '1000222222', store_qty: 6, shop_qty: 0, unit: 'SHEET', unit_price: 38.5 },
        ]);
        const list = (await listOf(t, q.id))[0];
        const ai0 = t.aiCalls().length;
        t.aiAnswer(() => 'Simulated advisor reply: add 1 box of backer-board screws.');
        const rRep = await t.callAs('rep1@example.com', 'rmAgentChat', { list_id: list.id, message: 'Always add mesh tape.', scope: 'guidance' }, 'user');
        const rCur = await t.callAs(PM, 'rmAgentChat', { list_id: list.id, message: 'Use 2 boxes of screws on this job.', scope: 'current' }, 'project_manager');
        const rIns = await t.callAs(PM, 'rmAgentChat', { list_id: list.id, message: 'Always add mesh tape when DensShield is used.', scope: 'guidance' }, 'project_manager');
        const rQ = await t.callAs(PM, 'rmAgentChat', { list_id: list.id, message: 'Do we always add mesh tape?', scope: 'guidance' }, 'project_manager');
        const notes = await t.all('AgentLearningNote');
        const chats = await t.all('RoughMaterialAgentChat');
        const ai = t.aiCalls().slice(ai0).filter((c) => /Rough Materials Advisor, answering/.test(String(c.prompt || '')));
        const p = String(ai[0]?.prompt || '');
        const ok = rRep.status === 403 && notes.length === 1 && /mesh tape when DensShield/.test(notes[0]?.note || '') && !rCur.json?.guidance_saved && rIns.json?.guidance_saved && !rQ.json?.guidance_saved && chats.length === 6 && /\$316\.00/.test(rCur.json?.context_summary || '') && ai.length === 3;
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            'A fake sold job with a saved list: studs 10 store + 10 shop at $4.25, DensShield 6 at $38.50.',
            'A sales rep sends a guidance message. A PM sends: "Use 2 boxes of screws on this job." (this list only), "Always add mesh tape when DensShield is used." (ongoing guidance) and "Do we always add mesh tape?" (ongoing guidance).',
            'The advisor\'s answers are simulated.',
          ],
          expected: 'Rep refused. One guidance note (the mesh-tape instruction). Two chat records per PM message. The list summary shows 2 items, $316.00.',
          observed: `Rep: HTTP ${rRep.status}. PM: this-list-only saved ${rCur.json?.guidance_saved}, instruction saved ${rIns.json?.guidance_saved}, question saved ${rQ.json?.guidance_saved}. Notes: ${notes.length} ("${(notes[0]?.note || '').slice(0, 120)}"). Chat records: ${chats.length}. Summary: "${rCur.json?.context_summary}". AI calls: ${ai.length}; the AI was shown the studs as qty 20: ${/STUD \| SKU 1000111111 \| qty 20/.test(p) ? 'yes' : 'no'}.`,
          code: {
            says: 'Roles are checked first. A message is saved as a learning note only when the scope is guidance and it does not read as a question (ends with "?" or asks what was said). Both sides of the chat are stored.',
            excerpts: [
              snip(t, CHAT, /const guidanceEligible = scope === "guidance" && isInstructionNote\(message\)/, 0, 10, 'Only instructions are saved'),
              snip(t, CHAT, /const ALLOWED_ROLES = \[/, 0, 7, 'Who can chat'),
            ],
          },
          table: { title: 'Chat records', columns: [['role', 'Side'], ['scope', 'Scope'], ['message', 'Message'], ['guidance_note_id', 'Saved note']], rows: chats.map((c) => ({ ...c, guidance_note_id: c.guidance_note_id ? 'yes' : '' })), highlight: ['guidance_note_id'] },
          where: `${CHAT}:${lineNo(t, CHAT, /const guidanceEligible = /)}`,
          related: 'No issue.',
          note: 'Purchasing (po_orderer) and data_admin can also save standing guidance that steers every future list; whether they should is the owner\'s call (see NEW-RMQ-15 on old guidance steering every job). The total adds store and shop quantities, as the order does (NEW-RMQ-3).',
        });
      },
    },
    {
      id: 'R10', area: 'Rough materials runs', title: 'Payment 1 starts one advisor run; the 5-minute sweep closes it once the list is saved, but only when run as an admin',
      plain: 'When Payment 1 is verified, an automation starts one rough materials advisor run (a second trigger re-uses it). A schedule every 5 minutes checks running runs and marks them completed once a list is saved. That check refuses every login except an admin, so it only works if Base44 runs the schedule as an admin.',
      why: 'If the schedule runs with no user or a service identity, runs started on Payment 1 never finish on their own and nobody is prompted to continue them.',
      see: 'Rough Materials runs: the run moves to Completed with the list linked. Base44 run history of "Drive Rough Materials Runs": 401/403 answers would show the problem.',
      impact: 'If Base44 does not run the schedule as an admin, rough runs started on Payment 1 never close on their own, so PMs are not told lists are ready and ordering waits.',
      reproduce: [
        'Log in as admin. Verify Payment 1 on a sold job: one rough materials run starts (Rough Materials runs).',
        'Once the advisor has saved the list, wait for the 5-minute "Drive Rough Materials Runs" schedule.',
        'The run should move to Completed with the list linked.',
        'On live, open the run history of "Drive Rough Materials Runs": 401/403 answers mean the schedule is not running as an admin.',
      ],
      register: [],
      async run(t) {
        await t.user(ADMIN, 'admin');
        const q = await newQuote(t);
        const rep = await t.svc().QuoteReport.create({ quote_id: q.id, quote_number: q.quote_number, payment_1_verified: false });
        const verified = await t.svc().QuoteReport.update(rep.id, { payment_1_verified: true });
        const ev = { type: 'update', entity_id: rep.id, data: verified, old_data: rep, changed_fields: ['payment_1_verified'] };
        const f1 = await t.fire('Generate Rough Materials on P1', ev);
        const f2 = await t.fire('Generate Rough Materials on P1', ev);
        const runs1 = await t.all('RoughMaterialRun');
        const sNone = await t.fire('Drive Rough Materials Runs', {});
        const sSvc = await t.fire('Drive Rough Materials Runs', { as: 'service' });
        const sRep = await t.callAs('rep1@example.com', 'watchRoughMaterialRun', {}, 'user');
        const sAdm1 = await t.callAs(ADMIN, 'watchRoughMaterialRun', {}, 'admin');
        await wait(1100);
        await saveRough(t, q, BASE);
        const sAdm2 = await t.callAs(ADMIN, 'watchRoughMaterialRun', {}, 'admin');
        const f3 = await t.fire('Generate Rough Materials on P1', ev);
        const run = (await t.all('RoughMaterialRun'))[0];
        const list = (await listOf(t, q.id))[0];
        const flowOk = runs1.length === 1 && run?.status === 'completed' && run?.list_id === list?.id && list?.generation_duration_seconds > 0 && /already generated/.test(JSON.stringify(f3.runs[0]?.json));
        const schedOk = sNone.runs[0]?.status === 200 || sSvc.runs[0]?.status === 200;
        return t.result({
          result: !flowOk ? t.YES : schedOk ? t.NO : t.LIVE,
          steps: [
            'A fake sold job; its payment record gets Payment 1 verified.',
            'The automation "Generate Rough Materials on P1" fires (condition applies: payment_1_verified changed to true), then fires again (duplicate event).',
            'The schedule "Drive Rough Materials Runs" fires with no user, then as the automation service account. A sales rep and an admin also call the sweep directly.',
            'The advisor\'s save is done by a PM (saveRoughMaterials; no real AI runs in the lab), then the admin sweep runs again, then the P1 automation fires once more.',
          ],
          expected: 'One run; the schedule closes it once the list exists, whatever identity Base44 uses for schedules; no new run after the list is saved.',
          observed: `P1 fire 1: ${JSON.stringify(f1.runs[0]?.json).slice(0, 120)}; fire 2 run id ${f2.runs[0]?.json?.run_id === f1.runs[0]?.json?.run_id ? 'same' : 'different'}; runs ${runs1.length} (source ${runs1[0]?.source}). Schedule no user: HTTP ${sNone.runs[0]?.status}; as service account: HTTP ${sSvc.runs[0]?.status} ${JSON.stringify(sSvc.runs[0]?.json)}; rep: HTTP ${sRep.status}. Admin sweep before save: ${JSON.stringify(sAdm1.json?.results)}; after save: ${JSON.stringify(sAdm2.json?.results)}. Run now ${run?.status}, list linked ${run?.list_id === list?.id ? 'yes' : 'no'}, list generation time ${list?.generation_duration_seconds}s. P1 fire 3: ${JSON.stringify(f3.runs[0]?.json)}.`,
          code: {
            says: 'Without a run id the function sweeps all running runs, but only for a signed-in admin. With no user the login lookup fails (HTTP 500 here), with any other role it answers 403. The P1 start re-attaches to a running run and is skipped once the quote has a saved list.',
            excerpts: [
              snip(t, WATCH, /if \(!runId\) \{/, 0, 5, 'Sweep only for an admin'),
              snip(t, GEN, /One run per quote: re-attach to a run that is already in flight/, 0, 5, 'One run per quote'),
            ],
          },
          table: { title: 'Rough materials run', columns: [['quote_number', 'Quote'], ['source', 'Source'], ['status', 'Status'], ['list_id', 'List'], ['duration_seconds', 'Duration (s)']], rows: [run], highlight: ['status'] },
          where: `${WATCH}:${lineNo(t, WATCH, /if \(user\.role !== 'admin'\) return Response\.json\(\{ error: 'Forbidden' \}/)}; base44/workflows/Drive Rough Materials Runs.jsonc`,
          related: 'No register item (which identity Base44 gives schedules: brief section 8).',
          note: 'Which identity Base44 gives scheduled workflows is not known (brief section 8). The lab\'s service account has role "service", so it is refused like any non-admin. Check the run history of "Drive Rough Materials Runs" on live. The generation time on the list includes a 1-second wait added by the test.',
        });
      },
    },
    {
      id: 'R11', area: 'Rough materials email', title: 'Anyone with a login, whatever their role (even a subcontractor), can send a Tri Coast email with any content to any address',
      plain: 'The "email rough materials report" step takes the recipient, subject and message from the request and sends it from the company’s email address. It only checks for a login, so anyone with a login to the app, whatever their role — including a subcontractor or installer account — can use it.',
      why: 'A subcontractor or installer login (and anyone, if public sign-up is open on live) can send convincing Tri Coast emails (fake invoices, payment links) to customers.',
      see: 'Email log: a "Rough materials report" sent by sub.test@example.test to outsider@example.test.',
      impact: 'Anyone with a login, whatever their role (including subcontractors; and anyone, if public sign-up is open on live), can send convincing Tri Coast emails (fake invoices, payment links) to customers.',
      reproduce: [
        'Log in as a subcontractor (a login with any role works).',
        '(developer) Call sendRoughMaterialsEmail with recipient outsider@example.test, any subject and any HTML.',
        'Open the email log as admin.',
        'A "Rough materials report" sent by the subcontractor to the outside address is listed.',
      ],
      register: ['S19'],
      async run(t) {
        const m = await t.mark();
        const r = await withResendKey(t, () => t.callAs(SUB, 'sendRoughMaterialsEmail', { to: 'outsider@example.test', subject: 'Your invoice is overdue', htmlBody: '<p>Please pay at https://example.test/pay</p>' }, 'subcontractor'));
        const d = await t.since(m);
        const logs = await t.all('EmailLog');
        const fetches = d.outbox.filter((o) => /resend/i.test(o.name || ''));
        const sent = d.emails.some((x) => toList(x.to).includes('outsider@example.test'));
        return t.result({
          result: sent ? t.YES : r.status === 403 ? t.NO : t.INFO,
          steps: [
            'A subcontractor account (sub.test@example.test, role subcontractor), not linked to any job.',
            'It calls sendRoughMaterialsEmail with to outsider@example.test, subject "Your invoice is overdue" and its own HTML. (The send is blocked; a placeholder Resend key is set.)',
          ],
          expected: 'Refused: only purchasing/PM staff, and only rough-materials content for a job.',
          observed: `HTTP ${r.status} ${JSON.stringify(r.json)}. Email sends: ${d.emails.length} (to ${d.emails.map((x) => toList(x.to).join(',')).join('; ') || 'nobody'}, subject "${d.emails[0]?.subject || '-'}", cc ${JSON.stringify(d.emails[0]?.cc)}). Resend requests: ${fetches.length}. Email log: ${logs.map((l) => `${l.sent_by_email} -> ${l.recipients}: ${l.details}`).join('; ') || '(none)'}.`,
          code: {
            says: 'Login only; then to, subject and HTML from the request go straight to Resend from noreply@tricoast-os.com.',
            excerpts: [snip(t, SEND, /const user = await base44\.auth\.me\(\)/, 0, 21, 'Login only; caller content sent')],
          },
          table: { title: 'Email log', columns: [['sent_by_email', 'Sent by'], ['recipients', 'To'], ['subject', 'Subject'], ['details', 'Details']], rows: logs, highlight: ['sent_by_email', 'recipients'] },
          where: `${SEND}:${lineNo(t, SEND, /if \(!user\) return/)}-${lineNo(t, SEND, /html: htmlBody \+/)}`,
          related: 'S19',
        });
      },
    },
    {
      id: 'R12', area: 'Rough materials list', title: 'Anyone with a login, whatever their role, can rewrite a rough list\'s “Generated In” time and make the app create Google Sheets',
      plain: 'Three small helpers only check for a login, so anyone with a login to the app, whatever their role — including a subcontractor or installer account — can use them: recording how long the advisor took (on any list), making a Google Sheet of a rough list in the company’s Google account, and reading the materials catalog.',
      why: 'A subcontractor or rep can change the timing figures used to judge the advisor, and can make the company’s Google account create sheets with any content.',
      see: 'Rough Materials Advisor > the list’s summary: the “Generated In” tile is gone (time set to 0) after the subcontractor’s change.',
      impact: 'Anyone with a login, whatever their role, can falsify the advisor timing figures and fill the company Google Drive with sheets, misleading PMs and cluttering shared files.',
      reproduce: [
        'Log in as a sales rep or subcontractor.',
        '(developer) Call recordRoughMaterialGenerationTime for another job’s list with a made-up duration, then updateRoughMaterialSheet for that job.',
        'Open the rough list in the Rough Materials Advisor: its “Generated In” time changed (or disappeared).',
        'On live, the company Google Drive has a new rough-material sheet made for the subcontractor.',
      ],
      register: [],
      severity: 'Low',
      async run(t) {
        const q = await newQuote(t, { rough_material_sheet_url: 'https://docs.google.com/spreadsheets/d/LAB-ORIGINAL/edit' });
        await saveRough(t, q, BASE);
        const list = (await listOf(t, q.id))[0];
        await t.svc().RoughMaterialList.update(list.id, { generation_duration_seconds: 900 });
        const rRec = await t.callAs(SUB, 'recordRoughMaterialGenerationTime', { list_id: list.id, duration_seconds: -50 }, 'subcontractor');
        const rSheet = await t.callAs(SUB, 'updateRoughMaterialSheet', { customer_name: 'PAT EXAMPLE', quote_id: q.id, quote_number: q.quote_number, materials: [{ description: 'ANY ITEM', store_qty: 1 }] }, 'subcontractor');
        const rCatNone = await t.call('getRoughMaterialCatalog', {});
        const rCat = await t.callAs(SUB, 'getRoughMaterialCatalog', {}, 'subcontractor');
        const qa = await t.get('Quote', q.id), la = await t.get('RoughMaterialList', list.id);
        // Base44 drops fields an entity does not define; the lab keeps them. Count the sheet link only if it would be stored on live.
        const quoteHasSheetField = entityFields('Quote').includes('rough_material_sheet_url');
        const linkChanged = qa?.rough_material_sheet_url !== q.rough_material_sheet_url;
        const changed = (quoteHasSheetField && linkChanged) || la?.generation_duration_seconds !== 900;
        return t.result({
          result: changed ? t.YES : t.NO,
          steps: [
            'A fake sold job with a saved rough list (generation time 900 s) and a sheet link LAB-ORIGINAL on the quote.',
            'A subcontractor (not on the job) records a generation time of -50 s for the list, asks for a rough-materials sheet for the quote, and reads the catalog. The catalog is also read with no login.',
          ],
          expected: 'All refused for a subcontractor; only staff working the job can change its records.',
          observed: `Generation time: HTTP ${rRec.status}, list now ${la?.generation_duration_seconds}s (was 900). Sheet: HTTP ${rSheet.status}, the function ran to the end for the subcontractor; quote link in the lab now "${qa?.rough_material_sheet_url}" (was LAB-ORIGINAL), but the Quote entity ${quoteHasSheetField ? 'has' : 'has no'} rough_material_sheet_url field, so on live that write is ${quoteHasSheetField ? 'kept' : 'dropped (and no screen reads it)'}. Catalog: no login HTTP ${rCatNone.status} (refused: the login lookup fails); subcontractor HTTP ${rCat.status}, ${rCat.json?.items?.length ?? '-'} items.`,
          code: {
            says: 'Each function checks only that a user is signed in, then writes with full (service) access to the list or quote id it is given.',
            excerpts: [
              snip(t, REC, /const user = await base44\.auth\.me\(\)/, 0, 14, 'Any login; any list'),
              snip(t, SHEET, /If quote_id provided, save the sheet URL back to the quote record/, 0, 5, 'Any login; any quote\'s sheet link'),
              snip(t, CAT, /const user = await base44\.auth\.me\(\)/, 0, 4, 'Catalog: login only (fine for a read)'),
            ],
          },
          table: { title: 'Records changed by the subcontractor', columns: [['what', 'Record'], ['before', 'Before'], ['after', 'After']], rows: [{ what: quoteHasSheetField ? 'Quote sheet link' : 'Quote sheet link (lab only: not stored on live)', before: q.rough_material_sheet_url, after: qa?.rough_material_sheet_url }, { what: 'List generation time (s)', before: 900, after: la?.generation_duration_seconds }], highlight: ['after'] },
          where: `${REC}:${lineNo(t, REC, /generation_duration_seconds: dur/)}; ${SHEET}:${lineNo(t, SHEET, /rough_material_sheet_url: newSpreadsheetUrl/)}`,
          related: 'New.',
          note: 'Lab artefact: Google is not reached, so the new sheet link has no real file id ("undefined"); on live a real sheet is copied from the template in the company Google account. The quote-link write only shows in the lab, which keeps fields the entity does not define. The catalog is empty here for the same reason; it needs a live check of the template sheet. The -50 s is stored as 0.',
        });
      },
    },
  ],
};
