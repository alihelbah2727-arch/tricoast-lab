// Stage 6: Materials & Purchasing. Test cases run the app's real backend functions
// on fake data in the local test database. See lab/kit.mjs for the helpers.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SAVE = 'base44/functions/saveRoughMaterials/entry.ts';
const GEN = 'base44/functions/generateRoughMaterialsOnP1/entry.ts';
const READY = 'base44/shared/purchasingReadiness.ts';
const RISK = 'base44/functions/alertDeliveryRisk7Days/entry.ts';
const UNAPP = 'base44/functions/alertUnapprovedPO10Days/entry.ts';
const PRICE = 'base44/functions/checkRoughMaterialPriceChanges/entry.ts';
const LOOKUP = 'base44/shared/homeDepotPriceLookup.ts';
const RETURN = 'base44/functions/processReturn/entry.ts';
const MERGE = 'base44/functions/mergePurchaseOrders/entry.ts';
const CHECKLIST = 'src/lib/purchasingChecklist.js';
const RUN = 'base44/shared/roughMaterialRun.ts';
const CANCEL = 'base44/functions/cancelQuote/entry.ts';
const AFS = 'base44/shared/roughMaterialsAfs.ts';
const DELTA = 'base44/functions/generateRoughMaterialDelta/entry.ts';
const INTERP = 'base44/functions/interpretQuoteAttachments/entry.ts';
const SMS = 'base44/shared/sendSms.ts';
const SENDPO = 'base44/functions/sendPOEmail/entry.ts';
const REQ = 'base44/functions/submitMaterialRequest/entry.ts';

// ---- Small helpers for this stage (not in the kit) ----

/** Code excerpt located by a pattern (first match), `before`/`after` lines around it. */
function snip(t, file, re, before, after, label) {
  const at = t.findLines(file, re)[0];
  if (!at) throw new Error(`code pattern ${re} not found in ${file}`);
  return t.codeAt(file, at - before, at + after, label);
}
const lineNo = (t, file, re) => t.findLines(file, re)[0] || '?';
const usd = (n) => (n == null || n === '' ? '(none)' : `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
/** A local calendar date `n` days from today (YYYY-MM-DD), as the purchasing scan counts days. */
function dayFromToday(n) {
  const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const PM = 'pm.test@example.test';
const BUYER = 'purchasing.test@example.test';
const FINANCE = 'finance.test@example.test';
const ADMIN = 'admin.test@example.test';

/** Property names of an entity, from its file in repo/base44/entities (Base44 drops fields that are not listed). */
function entityFields(name) {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), `../../../repo/base44/entities/${name}.jsonc`);
  const j = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  return Object.keys(j.properties || {});
}
/** The platform's agent conversations (service role), to read what was sent to the advisor. */
const agentsOf = (t) => t.platform.env.anonymousClient.asServiceRole.agents;
/** Verify Payment 1 on a fake payment record and fire the P1 automation; returns the advisor run it starts. */
async function startRun(t, q) {
  const rep = await t.svc().QuoteReport.create({ quote_id: q.id, quote_number: q.quote_number, payment_1_verified: false });
  const verified = await t.svc().QuoteReport.update(rep.id, { payment_1_verified: true });
  await t.fire('Generate Rough Materials on P1', { type: 'update', entity_id: rep.id, data: verified, old_data: rep, changed_fields: ['payment_1_verified'] });
  return (await t.all('RoughMaterialRun')).filter((r) => r.quote_id === q.id).pop() || null;
}

/** A fake sold quote for PAT EXAMPLE (store 7001, rep1). */
function newQuote(t, extra = {}) {
  return t.svc().Quote.create({
    quote_number: 'Q-TEST-0001', customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', customer_phone: '+1(555)010-0001',
    customer_address: '1 EXAMPLE STREET', region: 'Ontario', store_number: '7001', sales_rep_email: 'rep1@example.com', sales_rep_name: 'Test Rep One',
    renovation_type: 'Bathroom', status: 'Sold', subtotal: 20000, tax_amount: 2600, total: 22600, ...extra,
  });
}

/** Save a rough materials list for a quote the way the advisor does at the end of a run (here as a PM user). */
async function saveRough(t, q, materials) {
  return t.callAs(PM, 'saveRoughMaterials', { customer_name: q.customer_name, quote_id: q.id, quote_number: q.quote_number, materials }, 'project_manager');
}
const roughLines = async (t) => (await t.all('MaterialLineItem')).filter((l) => l.material_type === 'Rough');
/** Recipient list for display: invented test addresses only; any other account in the shared database is counted, not shown. */
const showTo = (list) => {
  const all = (list || []).flatMap((x) => (Array.isArray(x) ? x : [x])).map((e) => String(e || '').toLowerCase());
  const shown = [...new Set(all.filter((e) => /@example\.(test|com)$/.test(e)))];
  const other = all.filter((e) => !/@example\.(test|com)$/.test(e)).length;
  return (shown.join(', ') + (other ? ` + ${other} other account(s) not shown` : '')) || 'nobody';
};
const outboxBodies = (d) => d.outbox.filter((o) => o.kind === 'integration' && o.name === 'Core.SendEmail').map((o) => String(o.payload?.body || ''));

export default {
  key: 'materials', order: 6, name: 'Materials & Purchasing',
  blurb: 'After a job is sold, the app builds the rough materials list, turns it into a material order (PO), checks prices, sends purchasing alerts before the start date, and handles merges and returns.',
  appPath: '/material-orders',
  cases: [
    {
      id: 'M01', area: 'Rough materials list', title: 'Store and shop quantities are added together on the order line',
      plain: 'Each rough material has two quantities: how many to buy at the store and how many to take from the company’s own shop stock. When the AI advisor saves the list, the job’s material order gets one line with the two added together.',
      why: 'The Edit PO page (where the Purchasing Hub’s “Send PO” button leads) lists and sends that added-up number, so the store is asked for items the shop already has, and the order total counts them as bought.',
      see: 'Edit PO page of the job’s order: the stud line shows 20 ($85.00). The quote’s Rough Materials tab still shows store 10, shop 10.',
      impact: 'A PO sent from the Edit PO page buys at the store what the shop already holds, so part of the rough materials bill is paid twice and surplus stock piles up.',
      reproduce: [
        'Let the rough materials advisor save a list for a sold job with "2X4X8 SPF STUD", store quantity 10, shop quantity 10, at $4.25 (developer: call saveRoughMaterials with that row; no screen button calls it).',
        'Open the quote’s Rough Materials tab: store 10, shop 10.',
        'Open the Purchasing Hub > the job’s PO (Edit PO page).',
        'The stud line asks for 20 ($85.00), not the 10 to buy at the store ($42.50).',
      ],
      register: ['NEW-RMQ-3'],
      async run(t) {
        const q = await newQuote(t);
        const r = await saveRough(t, q, [
          { description: '2X4X8 SPF STUD', sku: '1000111111', store_qty: 10, shop_qty: 10, unit: 'EA', unit_price: 4.25 },
          { description: 'DENSSHIELD 1/2 IN 4X8', sku: '1000222222', store_qty: 6, shop_qty: 0, unit: 'SHEET', unit_price: 38.5 },
        ]);
        const items = await t.all('RoughMaterialItem');
        const lines = await roughLines(t);
        const stud = lines.find((l) => /STUD/.test(l.material));
        const studItem = items.find((i) => /STUD/.test(i.description));
        const added = Number(stud?.quantity) === 20;
        return t.result({
          result: !stud ? t.INFO : added ? t.YES : t.NO,
          steps: [
            'A fake sold bathroom job (Q-TEST-0001, PAT EXAMPLE).',
            'A rough list is saved (as at the end of an advisor run, here called by a PM): studs 10 from the store + 10 from the shop at $4.25; DensShield 6 from the store.',
          ],
          expected: 'The order line asks the store for 10 studs (the shop supplies the other 10).',
          observed: `saveRoughMaterials answered HTTP ${r.status}. The list shows studs store ${studItem?.store_qty} / shop ${studItem?.shop_qty}. The order line has quantity ${stud?.quantity} at ${usd(stud?.unit_price)}, allowance ${usd(stud?.total_allowance)} (store only would be ${usd(42.5)}).`,
          code: {
            says: 'The order line quantity is store_qty + shop_qty, and the allowance is unit price times that sum. Nothing keeps the shop quantity off the order.',
            excerpts: [snip(t, SAVE, /quantity: \(typeof m\.store_qty === 'number'/, 1, 3, 'Order line = store + shop')],
          },
          table: {
            title: 'Rough materials: list vs order line',
            columns: [['material', 'Material'], ['store_qty', 'Store qty (list)'], ['shop_qty', 'Shop qty (list)'], ['quantity', 'Order line qty'], ['total_allowance', 'Order line $']],
            rows: lines.map((l) => { const i = items.find((x) => x.description === l.material) || {}; return { material: l.material, store_qty: i.store_qty, shop_qty: i.shop_qty, quantity: l.quantity, total_allowance: l.total_allowance }; }),
            highlight: ['quantity'],
          },
          where: `${SAVE}:${lineNo(t, SAVE, /quantity: \(typeof m\.store_qty/)}`,
          related: 'NEW-RMQ-3',
          note: 'Whether "shop" means stock the company already holds (and should not be bought) is the owner\'s rule; the register item NEW-RMQ-3 reads it that way, and the Rough Materials PO screen sends store and shop quantities as two separate orders ("Store Order" / "Shop Inventory"). Only the material order lines (Edit PO page, order totals) add them together.',
        });
      },
    },
    {
      id: 'M02', area: 'Rough materials list', title: 'A quantity written as text becomes 0 on the list and 1 on the order; a zero becomes 1',
      plain: 'The advisor sometimes writes numbers as text ("6" instead of 6). The save only accepts real numbers: text quantities become 0 on the list, and the order line then falls back to 1. A real 0 also becomes 1 on the order.',
      why: 'The PM sees 0 on the list while the PO orders 1, so neither shows the 6 sheets the job needs, and an item meant to be skipped is still bought.',
      see: 'The quote’s Rough Materials tab shows 0 cement boards; the job’s PO (Edit PO page) shows 1 cement board and 1 vapour barrier.',
      impact: 'Items needed on the job are under-ordered (1 instead of 6) and items meant to be skipped are still bought, so crews are short on site and money is wasted.',
      reproduce: [
        '(developer) Call saveRoughMaterials as a PM for a sold quote with a row whose store_qty is the text "6" and a row with store_qty 0.',
        'Open the job\'s Rough Materials tab: the "6" row shows 0.',
        'Open Material Orders > the job\'s order: both rows show quantity 1.',
        'In the app this happens when the advisor writes a quantity as text.',
      ],
      register: ['NEW-RMQ-2'],
      async run(t) {
        const q = await newQuote(t);
        const r = await saveRough(t, q, [
          { description: 'CEMENT BOARD 1/2 IN 3X5', sku: '1000333333', store_qty: '6', shop_qty: 0, unit: 'SHEET', unit_price: 17.98 },
          { description: 'VAPOUR BARRIER 6 MIL', sku: '1000444444', store_qty: 0, shop_qty: 0, unit: 'ROLL', unit_price: 64.0 },
        ]);
        const items = await t.all('RoughMaterialItem');
        const lines = await roughLines(t);
        const cb = { item: items.find((i) => /CEMENT/.test(i.description)), line: lines.find((l) => /CEMENT/.test(l.material)) };
        const vb = { item: items.find((i) => /VAPOUR/.test(i.description)), line: lines.find((l) => /VAPOUR/.test(l.material)) };
        const bad = Number(cb.item?.store_qty) !== 6 || Number(cb.line?.quantity) !== 6 || Number(vb.line?.quantity) !== 0;
        return t.result({
          result: !cb.line ? t.INFO : bad ? t.YES : t.NO,
          steps: [
            'A fake sold bathroom job.',
            'A rough list is saved with cement board store quantity "6" (text, as the AI sometimes writes it) and vapour barrier quantity 0 (not needed).',
          ],
          expected: 'Cement board: 6 on the list and 6 on the order. Vapour barrier: 0 (or left off the order).',
          observed: `HTTP ${r.status}. Cement board: list store qty ${cb.item?.store_qty}, order qty ${cb.line?.quantity} (${usd(cb.line?.total_allowance)}). Vapour barrier: list ${vb.item?.store_qty}, order qty ${vb.line?.quantity} (${usd(vb.line?.total_allowance)}).`,
          code: {
            says: 'Prices given as text are converted to numbers, but quantities are not: anything that is not a number is saved as 0. The order line adds the two quantities and uses "|| 1", so any total of 0 becomes 1.',
            excerpts: [
              snip(t, SAVE, /Coerce unit_price from numeric strings/, 0, 6, 'Only the price is converted from text'),
              snip(t, SAVE, /store_qty: typeof m\.store_qty === 'number' \? m\.store_qty : 0,/, 3, 2, 'List: text quantity becomes 0'),
              snip(t, SAVE, /quantity: \(typeof m\.store_qty === 'number'/, 1, 4, 'Order: a total of 0 becomes 1'),
            ],
          },
          table: {
            title: 'Same item, two quantities',
            columns: [['material', 'Material'], ['sent', 'Quantity sent'], ['list', 'List qty'], ['order', 'Order qty']],
            rows: [
              { material: 'CEMENT BOARD 1/2 IN 3X5', sent: '"6" (text)', list: cb.item?.store_qty, order: cb.line?.quantity },
              { material: 'VAPOUR BARRIER 6 MIL', sent: '0', list: vb.item?.store_qty, order: vb.line?.quantity },
            ],
            highlight: ['list', 'order'],
          },
          where: `${SAVE}:${lineNo(t, SAVE, /Coerce unit_price/)},${lineNo(t, SAVE, /store_qty: typeof m\.store_qty === 'number' \? m\.store_qty : 0,/)},${lineNo(t, SAVE, /quantity: \(typeof m\.store_qty/)}`,
          related: 'NEW-RMQ-2',
        });
      },
    },
    {
      id: 'M03', area: 'Rough materials list', title: 'The same material listed twice is ordered twice, with no warning',
      plain: 'If the list contains the same product twice (same SKU, e.g. once for the shower and once for the floor), saving it makes two order lines and the check report does not mention it.',
      why: 'If the advisor counted the same need twice, the product is bought twice and nothing points it out. This is one of the ways rough material quantities end up doubled.',
      see: 'The job’s PO (Edit PO page): two thinset lines with the same SKU. The list’s validation checklist shows no duplicate warning.',
      impact: 'When the advisor double-counts, the same product is bought twice for one job, raising material cost and returns. Nobody is warned, so it is only caught at the store or on site.',
      reproduce: [
        'Let the rough materials advisor save a list with "THINSET MORTAR 50 LB" (SKU 1000555555) twice, 4 bags each (shower walls and floor). (developer: call saveRoughMaterials with those rows.)',
        'Open the list’s validation checklist: no duplicate warning.',
        'Open the job’s PO (Edit PO page): two lines with SKU 1000555555, 8 bags in total.',
      ],
      register: ['NEW-RMQ-1'],
      async run(t) {
        const q = await newQuote(t);
        const r = await saveRough(t, q, [
          { description: 'THINSET MORTAR 50 LB', sku: '1000555555', store_qty: 4, shop_qty: 0, unit: 'BAG', unit_price: 32.97, notes: 'SHOWER WALLS' },
          { description: 'THINSET MORTAR 50 LB', sku: '1000555555', store_qty: 4, shop_qty: 0, unit: 'BAG', unit_price: 32.97, notes: 'FLOOR' },
        ]);
        const lines = (await roughLines(t)).filter((l) => l.sku === '1000555555');
        const v = JSON.stringify(r.json?.validation || {});
        const warned = /duplicat|twice|repeated/i.test(v);
        const qty = lines.reduce((s, l) => s + Number(l.quantity || 0), 0);
        return t.result({
          result: lines.length > 1 && !warned ? t.YES : t.NO,
          steps: [
            'A fake sold bathroom job.',
            'A rough list is saved with thinset mortar (SKU 1000555555) listed twice, 4 bags each.',
          ],
          expected: 'One line of 8 bags, or at least a warning that the SKU appears twice.',
          observed: `HTTP ${r.status}. Order lines with that SKU: ${lines.length}, ${qty} bags in total. Duplicate warning in the validation report: ${warned ? 'yes' : 'no'}.`,
          code: {
            says: 'Each list row becomes its own order line; nothing groups rows by SKU or flags a repeat. The validation report checks the bathroom system mix, fasteners, grout and pricing, not repeats.',
            excerpts: [
              snip(t, SAVE, /const lineItems = materials\.map/, 0, 6, 'One order line per list row'),
              snip(t, 'base44/shared/roughMaterialConfidence.ts', /export function validateRoughMaterialsList/, 0, 6, 'Validation: no repeat check'),
            ],
          },
          table: {
            title: 'Order lines for SKU 1000555555',
            columns: [['material', 'Material'], ['sku', 'SKU'], ['description', 'Note'], ['quantity', 'Qty'], ['total_allowance', 'Allowance']],
            rows: lines, highlight: ['sku'],
          },
          where: `${SAVE}:${lineNo(t, SAVE, /const lineItems = materials\.map/)}`,
          related: 'NEW-RMQ-1',
          evidence: { validation: r.json?.validation },
        });
      },
    },
    {
      id: 'M04', area: 'Rough materials list', title: 'Saving the list again deletes order lines that were already sent on a PO',
      plain: 'Every time the AI advisor saves a rough list for a job, the app deletes all rough lines on the job’s material order and writes new ones, even lines already sent to the vendor.',
      why: 'The record of what was ordered and when is lost; the new lines look unsent, so they can be ordered a second time.',
      see: 'The job’s material order: after the advisor saves the list again, the rough lines no longer show a PO sent date.',
      impact: 'The record of what was already sent to the vendor is lost, so the same rough materials can be ordered again and nobody can prove what was ordered when.',
      reproduce: [
        'Log in as purchasing. Open a sold job whose rough lines were sent on a PO (they show a PO sent date).',
        'Run the rough materials advisor again for the job (Rough Materials Advisor page, pick the quote) so it saves the list again. (developer: call saveRoughMaterials again.)',
        'Open the job’s material order.',
        'The rough lines are new, with no PO sent date; the old sent lines are gone.',
      ],
      register: ['D21'],
      async run(t) {
        const q = await newQuote(t);
        const mats = [
          { description: '2X4X8 SPF STUD', sku: '1000111111', store_qty: 12, shop_qty: 0, unit: 'EA', unit_price: 4.25 },
          { description: 'DENSSHIELD 1/2 IN 4X8', sku: '1000222222', store_qty: 6, shop_qty: 0, unit: 'SHEET', unit_price: 38.5 },
        ];
        await saveRough(t, q, mats);
        const first = await roughLines(t);
        const sentAt = new Date(Date.now() - 2 * 86400000).toISOString();
        for (const l of first) await t.svc().MaterialLineItem.update(l.id, { po_sent_date: sentAt });
        const r2 = await saveRough(t, q, mats);
        const after = await roughLines(t);
        const kept = after.filter((l) => first.some((f) => f.id === l.id));
        const stillSent = after.filter((l) => l.po_sent_date).length;
        return t.result({
          result: kept.length === 0 && stillSent === 0 ? t.YES : t.NO,
          steps: [
            'A fake sold job gets a rough list of 2 items (studs 12, DensShield 6); the save creates the material order and 2 rough lines.',
            `The PO is sent: both lines get a PO sent date (${sentAt.slice(0, 10)}).`,
            'The same list is saved again (a re-run or a PM re-save).',
          ],
          expected: 'Lines already sent are kept (or the save refuses / warns), so the order history stays.',
          observed: `Second save HTTP ${r2.status}. Rough lines before: ${first.length} (ids ${first.map((l) => l.id).join(', ')}), all sent. After: ${after.length} lines, ${kept.length} of the original ids kept, ${stillSent} with a PO sent date.`,
          code: {
            says: 'Before writing the new lines, the save finds every rough line on the order and deletes it, without looking at whether it was sent, ordered or received.',
            excerpts: [snip(t, SAVE, /Remove previously saved rough material items/, 0, 5, 'All rough lines deleted on every save')],
          },
          table: {
            title: 'Rough order lines',
            columns: [['moment', 'Moment'], ['id', 'Line id'], ['material', 'Material'], ['quantity', 'Qty'], ['po_sent_date', 'PO sent']],
            rows: [...first.map((l) => ({ moment: 'Before re-save', ...l, po_sent_date: sentAt })), ...after.map((l) => ({ moment: 'After re-save', ...l, po_sent_date: l.po_sent_date || '(none)' }))],
            highlight: ['id', 'po_sent_date'],
          },
          where: `${SAVE}:${lineNo(t, SAVE, /Remove previously saved rough/)}-${lineNo(t, SAVE, /MaterialLineItem\.delete\(item\.id\)/) + 1}`,
          related: 'D21',
        });
      },
    },
    {
      id: 'M05', area: 'Rough materials list', title: 'A $6,000 rough list leaves the material order’s saved total at $0, so the Purchasing Hub never puts it up for the $5,000 approval',
      plain: 'When the AI advisor saves the list, the app adds the lines to the job’s material order but leaves the order’s saved total at $0. Only the Edit PO page adds the lines up itself; the Purchasing Hub and the daily purchasing alerts read the saved total.',
      why: 'POs of $5,000 or more need finance approval. With a saved total of $0 the Purchasing Hub never lists the order under “Submit for approval” (or “PO not sent”), and the alerts never count it as over $5,000.',
      see: 'Purchasing Hub: the job’s PO shows $0 and is not under “Submit for approval”. Opened on the Edit PO page, it shows $6,000.00 and the approval banner.',
      impact: 'A $6,000 rough order is only flagged for finance approval if purchasing happens to open its Edit PO page, so large spends can go out unreviewed.',
      reproduce: [
        'Let the rough materials advisor save a list worth about $6,000 for a sold job (developer: call saveRoughMaterials).',
        'Open the Purchasing Hub: the job’s PO shows $0 and is not under “Submit for approval”.',
        'Open the PO on the Edit PO page: there the total is $6,000.00 and the approval banner appears.',
      ],
      register: ['NEW-DUP-6'],
      async run(t) {
        const q = await newQuote(t, { material_total: 6500 });
        const r = await saveRough(t, q, [
          { description: 'DENSSHIELD 1/2 IN 4X8', sku: '1000222222', store_qty: 40, shop_qty: 0, unit: 'SHEET', unit_price: 150 },
        ]);
        const mo = (await t.all('MaterialOrder'))[0];
        const lines = await roughLines(t);
        const lineSum = lines.reduce((s, l) => s + Number(l.total_allowance || 0), 0);
        const stale = Number(mo?.total_amount || 0) === 0 && lineSum >= 5000;
        return t.result({
          result: !mo ? t.INFO : stale ? t.YES : t.NO,
          steps: [
            'A fake sold job.',
            'A rough list is saved: 40 sheets of DensShield at $150 = $6,000. The save creates the job\'s material order.',
          ],
          expected: `The order total is ${usd(6000)} and the order is above the $5,000 approval threshold.`,
          observed: `HTTP ${r.status}. Material order ${mo?.order_number}: stored total ${usd(mo?.total_amount)}, approval status ${mo?.approval_status || '(none)'}. Its lines add up to ${usd(lineSum)}.`,
          code: {
            says: 'The order is created with total_amount 0 and the lines are added afterwards; the total is never recalculated. The server alerts and the Purchasing screen compare that stored total with the $5,000 threshold.',
            excerpts: [
              snip(t, SAVE, /materialOrder = await base44\.asServiceRole\.entities\.MaterialOrder\.create/, 0, 7, 'Order created with total 0'),
              snip(t, READY, /case 'po_over_threshold'/, 0, 4, 'Server alerts: threshold check reads the stored total'),
              snip(t, CHECKLIST, /const total = Number\(mo\.total_amount\) \|\| 0;/, 2, 2, 'Purchasing screen: same check'),
            ],
          },
          table: {
            title: 'Material order vs its lines',
            columns: [['order_number', 'Order'], ['total_amount', 'Stored total'], ['line_sum', 'Lines add up to'], ['approval_status', 'Approval']],
            rows: [{ ...mo, line_sum: lineSum, approval_status: mo?.approval_status || '(none)' }],
            highlight: ['total_amount', 'line_sum'],
          },
          where: `${SAVE}:${lineNo(t, SAVE, /total_amount: 0,/)}; ${READY}:${lineNo(t, READY, /case 'po_over_threshold'/)}`,
          related: 'NEW-DUP-6',
          note: 'The Edit PO page adds the lines up itself and writes the right total when the PO is saved there (src/pages/MaterialOrderEdit.jsx). The Purchasing Hub action items "Submit for approval" (total >= $5,000) and "PO not sent" (total > 0) read the saved total (src/components/purchasing/PurchasingActionItems.jsx). This case covers the order straight after the list is saved.',
        });
      },
    },
    {
      id: 'M06', area: 'Purchasing alerts', title: 'Delivery-risk alert: a job starting in exactly 7 days is left out',
      plain: 'The daily delivery-risk alert lists jobs starting within 7 days whose materials are not received. Its day count is one day high, so a job 7 days out is counted as 8 and skipped.',
      why: 'Purchasing loses a day of warning on every job; the alert says "7 days out" but in practice gives 6.',
      see: 'The Delivery Risk Alert email: the job 6 days away shows "7d", and the job exactly 7 days away is missing.',
      impact: 'Purchasing gets one day less warning than the alert promises on every job, so late deliveries are noticed later and starts are more likely to slip.',
      reproduce: [
        'Log in as admin. Make a sold job start exactly 7 days from today with materials not received.',
        '(developer) The "Delivery Risk Alert" runs on a schedule: call alertDeliveryRisk7Days with no login and no payload, as the schedule may run it.',
        'Check the purchasing inbox for the Delivery Risk Alert.',
        'The job is missing; a job starting in 6 days is listed with "Days out" one higher than the calendar.',
      ],
      register: ['NEW-G3-7'],
      appPath: '/purchasing',
      async run(t) {
        await t.user(BUYER, 'po_orderer');
        const in6 = dayFromToday(6), in7 = dayFromToday(7);
        const a = await newQuote(t, { quote_number: 'Q-TEST-0006', customer_name: 'PAT EXAMPLE', job_start_date: in6 });
        const b = await newQuote(t, { quote_number: 'Q-TEST-0007', customer_name: 'SAM EXAMPLE', customer_email: 'sam.example@example.test', job_start_date: in7 });
        for (const q of [a, b]) await t.svc().MaterialOrder.create({ order_number: q.quote_number, quote_id: q.id, customer_name: q.customer_name, status: 'Incomplete', total_amount: 800 });
        const m = await t.mark();
        const r = await t.call('alertDeliveryRisk7Days', {});
        const d = await t.since(m);
        const body = outboxBodies(d).join('\n');
        const has6 = body.includes('Q-TEST-0006'), has7 = body.includes('Q-TEST-0007');
        const days6 = (body.match(/Q-TEST-0006[\s\S]*?(\d+)d</) || [])[1];
        return t.result({
          result: has6 && !has7 ? t.YES : has6 && has7 ? t.NO : t.INFO,
          steps: [
            `Two fake sold jobs, materials not received: Q-TEST-0006 starts ${in6} (6 days from today), Q-TEST-0007 starts ${in7} (7 days from today).`,
            `A purchasing user (${BUYER}, role po_orderer) is set up to receive the alert.`,
            'The scheduled daily run of alertDeliveryRisk7Days (called directly).',
          ],
          expected: 'Both jobs are listed (both start within 7 days), Q-TEST-0006 as 6 days out.',
          observed: `HTTP ${r.status}: "${r.json?.message}". Emails: ${d.emails.length} (to ${showTo(d.emails.map((e) => e.to))}). Q-TEST-0006 listed: ${has6 ? `yes, as ${days6}d` : 'no'}. Q-TEST-0007 listed: ${has7 ? 'yes' : 'no'}.`,
          code: {
            says: 'The start date is read at noon, today at midnight, and the difference rounded. That half day always rounds up, so every job is counted one day further away than it is. The alert keeps jobs with 7 or fewer.',
            excerpts: [
              snip(t, READY, /export function daysUntilStart/, 0, 8, 'Noon minus midnight, rounded: one day high'),
              snip(t, RISK, /const flagged = jobs/, 0, 4, '7 days or fewer'),
            ],
          },
          table: {
            title: 'Jobs and the alert',
            columns: [['quote_number', 'Quote'], ['job_start_date', 'Start'], ['real', 'Days away'], ['listed', 'In alert']],
            rows: [
              { quote_number: 'Q-TEST-0006', job_start_date: in6, real: 6, listed: has6 ? `yes (${days6}d)` : 'no' },
              { quote_number: 'Q-TEST-0007', job_start_date: in7, real: 7, listed: has7 ? 'yes' : 'no' },
            ],
            highlight: ['listed'],
          },
          where: `${READY}:${lineNo(t, READY, /export function daysUntilStart/)}-${lineNo(t, READY, /return Math\.round\(\(d\.getTime\(\) - today/)}; ${RISK}:${lineNo(t, RISK, /const flagged = jobs/)}`,
          related: 'NEW-G3-7',
          note: 'The same day count feeds the 14-day readiness and 10-day unapproved-PO alerts, so they are a day short too. In a week with a clock change the count can differ by an hour and round the other way.',
        });
      },
    },
    {
      id: 'M07', area: 'Purchasing alerts', title: 'Delivery-risk alert ignores rough materials: a job with none received counts as ready',
      plain: 'The daily delivery-risk alert decides “materials received” from the quote’s finish items only. The advisor’s rough lines are kept on the job’s material order, not with the quote’s items, so the alert never looks at them.',
      why: 'A crew can arrive to a job where the finish items are on site but no rough materials (studs, board, mortar) were delivered, with no warning.',
      see: 'Delivery Risk Alert email: the job starting in 3 days is missing, although none of its rough lines on the material order are received.',
      impact: 'Crews can arrive to a job with no studs, board or mortar delivered and no warning, so the start is lost and the crew is paid to wait.',
      reproduce: [
        'Log in as admin. Take a sold job starting within 7 days whose finish materials are all ticked received, but whose rough lines (on its material order) are not.',
        '(developer) Call alertDeliveryRisk7Days with no login (the scheduled alert).',
        'Check the purchasing inbox and the Purchasing page.',
        'The job is treated as ready: it is not in the alert.',
      ],
      register: [],
      severity: 'Medium',
      appPath: '/purchasing',
      async run(t) {
        await t.user(BUYER, 'po_orderer');
        const start = dayFromToday(3);
        const q = await newQuote(t, { job_start_date: start });
        await saveRough(t, q, [
          { description: '2X4X8 SPF STUD', sku: '1000111111', store_qty: 12, shop_qty: 0, unit: 'EA', unit_price: 4.25 },
          { description: 'THINSET MORTAR 50 LB', sku: '1000555555', store_qty: 4, shop_qty: 0, unit: 'BAG', unit_price: 32.97 },
        ]);
        const fin = await t.svc().MaterialLineItem.create({ quote_id: q.id, material_type: 'Finished', material: 'VANITY 36 IN WHITE', quantity: 1, unit_price: 899, received_on_site: true });
        const m = await t.mark();
        const r = await t.call('alertDeliveryRisk7Days', {});
        const d = await t.since(m);
        const flagged = outboxBodies(d).some((b) => b.includes('Q-TEST-0001'));
        const rough = await roughLines(t);
        return t.result({
          result: flagged ? t.NO : t.YES,
          steps: [
            `A fake sold job Q-TEST-0001 starting ${start} (3 days from today).`,
            'Its rough list (studs 12, thinset 4 bags) is saved: 2 rough lines on the material order, none received.',
            'One finish item (vanity) is on the quote and marked received on site.',
            'The scheduled daily run of alertDeliveryRisk7Days (called directly).',
          ],
          expected: 'The job is listed: its rough materials are not received.',
          observed: `HTTP ${r.status}: "${r.json?.message}". Job in the alert: ${flagged ? 'yes' : 'no'}. Rough lines: ${rough.length}, received ${rough.filter((l) => l.received_on_site).length}, linked to the quote ${rough.filter((l) => l.quote_id).length}. Finish line received: ${fin.received_on_site}.`,
          code: {
            says: 'Lines are grouped by quote_id; the rough lines have no quote_id (the save leaves it out on purpose so they stay off the finish tab). "Materials received" is then true when every quote-linked line is received, which here is only the vanity.',
            excerpts: [
              snip(t, READY, /const itemsByQuote: Record/, 4, 2, 'Lines grouped by quote id'),
              snip(t, READY, /const materialsReceived = !!primary\?\.materials_arrived_date/, 1, 3, 'Received = all quote-linked lines received'),
              snip(t, SAVE, /NOTE: do NOT set quote_id here/, 3, 4, 'Rough lines have no quote id'),
            ],
          },
          table: {
            title: 'Material lines for the job',
            columns: [['material', 'Material'], ['material_type', 'Type'], ['quote_id', 'Linked to quote'], ['received_on_site', 'Received']],
            rows: [...rough, fin].map((l) => ({ ...l, quote_id: l.quote_id ? 'yes' : 'no', received_on_site: l.received_on_site ? 'yes' : 'no' })),
            highlight: ['quote_id', 'received_on_site'],
          },
          where: `${READY}:${lineNo(t, READY, /const itemsByQuote/)},${lineNo(t, READY, /const materialsReceived = /)}; ${SAVE}:${lineNo(t, SAVE, /NOTE: do NOT set quote_id here/)}`,
          related: 'New.',
          note: 'The same grouping feeds the 14-day readiness alert ("Materials list generated" stays not started for a rough-only job). alertOverdueMaterials also reads lines by quote_id only, so rough lines never trigger it either.',
        });
      },
    },
    {
      id: 'M08', area: 'Purchasing alerts', title: 'Unapproved-PO alert misses a pending PO when the job has a newer PO',
      plain: 'The 10-day alert warns finance about jobs whose PO is still waiting for approval. It only looks at the newest PO of each job, so an older PO waiting for approval is missed once any other PO is added.',
      why: 'A large PO can sit unapproved until the start date because a small add-on PO was created after it.',
      see: 'Finance > PO approvals still lists the older PO as pending; no alert email was sent.',
      impact: 'A large PO can wait for approval past the job start without finance being alerted, delaying materials and the job.',
      reproduce: [
        'Log in as admin. Give a sold job a PO waiting for approval for more than 10 days.',
        'Add a second, newer PO to the same job (e.g. a small add-on PO).',
        '(developer) Call alertUnapprovedPO10Days with no login (the scheduled alert).',
        'Finance > PO approvals still lists the older PO as pending, but no alert email was sent.',
      ],
      register: [],
      severity: 'Medium',
      appPath: '/purchasing',
      async run(t) {
        await t.user(FINANCE, 'finance');
        const start = dayFromToday(5);
        const q = await newQuote(t, { job_start_date: start });
        const big = await t.svc().MaterialOrder.create({ order_number: 'Q-TEST-0001', quote_id: q.id, customer_name: q.customer_name, status: 'Incomplete', total_amount: 7200, approval_status: 'pending_approval' });
        const old = new Date(Date.now() - 3 * 86400000).toISOString();
        await t.setFields('MaterialOrder', big.id, { created_date: old, updated_date: old });
        const small = await t.svc().MaterialOrder.create({ order_number: 'Q-TEST-0001-A', quote_id: q.id, customer_name: q.customer_name, status: 'Incomplete', total_amount: 300, approval_status: 'not_required' });
        const m1 = await t.mark();
        const r1 = await t.call('alertUnapprovedPO10Days', {});
        const d1 = await t.since(m1);
        // Control: same job, but the pending PO is the newest one.
        await t.setFields('MaterialOrder', small.id, { created_date: new Date(Date.now() - 5 * 86400000).toISOString() });
        const m2 = await t.mark();
        const r2 = await t.call('alertUnapprovedPO10Days', {});
        const d2 = await t.since(m2);
        const missed = d1.emails.length === 0;
        return t.result({
          result: missed && d2.emails.length > 0 ? t.YES : !missed ? t.NO : t.INFO,
          steps: [
            `A fake sold job starting ${start} (5 days from today); a finance user ${FINANCE}.`,
            'PO Q-TEST-0001 for $7,200, pending approval, created 3 days ago.',
            'An add-on PO Q-TEST-0001-A for $300, no approval needed, created now.',
            'The scheduled run of alertUnapprovedPO10Days (called directly).',
            'Control: the add-on PO is back-dated so the pending PO is the newest; the alert is run again.',
          ],
          expected: 'Both runs alert finance about the $7,200 PO waiting for approval.',
          observed: `First run: "${r1.json?.message}", emails ${d1.emails.length}. Control run: "${r2.json?.message}", emails ${d2.emails.length} (to ${showTo(d2.emails.map((e) => e.to))}).`,
          code: {
            says: 'Orders are loaded newest first and each job takes only the first one as its "primary" PO. "Pending approval" is read from that one PO only.',
            excerpts: [
              snip(t, READY, /const orderList = ordersByQuote\[q\.id\]/, 4, 1, 'Only the newest PO counts'),
              snip(t, READY, /pendingApproval: primary\?\.approval_status/, 3, 1, 'Pending = newest PO pending'),
              snip(t, UNAPP, /const flagged = jobs/, 0, 4, 'Alert filter'),
            ],
          },
          table: {
            title: 'POs for the job',
            columns: [['order_number', 'PO'], ['total_amount', 'Total'], ['approval_status', 'Approval'], ['created_date', 'Created (first run)']],
            rows: [{ ...big, created_date: old }, small],
            highlight: ['approval_status'],
          },
          where: `${READY}:${lineNo(t, READY, /const primary = orderList\[0\]/)},${lineNo(t, READY, /pendingApproval: primary/)}`,
          related: 'New.',
          note: 'Every check in this scan (approval, delivery date, materials arrived) reads only the newest PO of a job.',
        });
      },
    },
    {
      id: 'M09', area: 'Prices', title: 'Price-change check flags items that moved more than 5% and ignores small moves',
      plain: 'Before a PO goes out, the app re-checks each priced item against the current Home Depot price (a saved copy up to 7 days old, else a fresh lookup) and lists items that moved more than 5%.',
      why: 'Catches price jumps before purchasing commits to the order.',
      see: 'Rough materials detail: the price-change banner lists the items with old and new price.',
      impact: 'If this regressed, price jumps on Home Depot items would reach purchase orders unnoticed and jobs would cost more than quoted. Here it works.',
      reproduce: [
        'Log in as purchasing. Open a sold job\'s rough materials with priced items.',
        'Make one item\'s current Home Depot price more than 5% higher than the list price and another only 1% higher.',
        'Run the price check (Check prices before sending the PO).',
        'The banner lists only the item that moved more than 5%, with old and new price.',
      ],
      register: [],
      appPath: '/material-orders',
      async run(t) {
        const e = t.svc();
        const list = await e.RoughMaterialList.create({ quote_id: 'none', quote_number: 'Q-TEST-0001', customer_name: 'PAT EXAMPLE', status: 'final', item_count: 3 });
        await e.RoughMaterialItem.create({ list_id: list.id, description: 'THINSET MORTAR 50 LB', sku: '1000555555', unit_price: 20, store_qty: 4, sort_order: 0 });
        await e.RoughMaterialItem.create({ list_id: list.id, description: '2X4X8 SPF STUD', sku: '1000111111', unit_price: 10, store_qty: 12, sort_order: 1 });
        await e.RoughMaterialItem.create({ list_id: list.id, description: 'DENSSHIELD 1/2 IN 4X8', sku: '1000222222', unit_price: 50, store_qty: 6, sort_order: 2 });
        const now = new Date().toISOString(), stale = new Date(Date.now() - 8 * 86400000).toISOString();
        await e.MaterialPriceCache.create({ sku: '1000555555', unit_price: 25, fetched_at: now });
        await e.MaterialPriceCache.create({ sku: '1000111111', unit_price: 10.3, fetched_at: now });
        await e.MaterialPriceCache.create({ sku: '1000222222', unit_price: 48, fetched_at: stale });
        t.aiAnswer(() => ({ found: true, product_name: 'DENSSHIELD 1/2 IN 4X8 (simulated)', unit_price: 40, product_url: 'https://example.test/p' }));
        const r = await t.callAs(BUYER, 'checkRoughMaterialPriceChanges', { list_id: list.id }, 'po_orderer');
        const ch = r.json?.changes || [];
        const ai = t.aiCalls();
        const got = Object.fromEntries(ch.map((c) => [c.sku, c.pct_change]));
        const ok = got['1000555555'] === 25 && got['1000222222'] === -20 && got['1000111111'] === undefined;
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            'A fake rough list with 3 priced items: thinset $20, studs $10, DensShield $50.',
            'Saved Home Depot prices: thinset $25 (today), studs $10.30 (today), DensShield $48 (8 days old, so out of date).',
            'The out-of-date item gets a fresh lookup, which on live is an AI web search; here the AI answer is simulated: $40.',
            'A purchasing user runs the price check.',
          ],
          expected: 'Thinset +25% and DensShield -20% are listed; studs (+3%) are not.',
          observed: `HTTP ${r.status}. Checked ${r.json?.checked_count} items; changes: ${ch.map((c) => `${c.description} ${usd(c.original_price)} → ${usd(c.current_price)} (${c.pct_change}%)`).join('; ') || '(none)'}. AI lookups made: ${ai.length}.`,
          code: {
            says: 'Each item with a SKU and a price is looked up (saved price first if under 7 days old); the change is listed when it is more than 5% either way, biggest change first.',
            excerpts: [
              snip(t, PRICE, /const pct = \(\(cur - orig\) \/ orig\) \* 100/, 2, 12, 'More than 5% either way is listed'),
              snip(t, LOOKUP, /const age = Date\.now\(\) - new Date\(entry\.fetched_at\)/, 2, 3, 'Saved price used when under 7 days old'),
            ],
          },
          table: { title: 'Price changes found', columns: [['description', 'Item'], ['original_price', 'List price'], ['current_price', 'Current'], ['pct_change', 'Change %']], rows: ch, highlight: ['pct_change'] },
          where: `${PRICE}:${lineNo(t, PRICE, /Math\.abs\(pct\) > 5/)}; ${LOOKUP}:${lineNo(t, LOOKUP, /PRICE_CACHE_TTL_MS = /)}`,
          related: 'No issue.',
          note: 'The fresh lookup is an AI web search on live (AI-P2: an AI-guessed price can reach a PO). Here it is simulated, so only the app\'s handling is tested, not the price quality.',
        });
      },
    },
    {
      id: 'M10', area: 'Returns', title: 'A return larger than the quantity ordered is accepted, and the same return can be logged twice',
      plain: 'Logging a material return does not check the quantity against the order line or look for an earlier return of the same item. Each call creates a new pending credit and emails finance.',
      why: 'Finance can be asked to credit more material than was ever bought, or to credit the same return twice.',
      see: 'Purchasing Hub > Returns: two pending returns of 10 for a line that ordered 4.',
      impact: 'Finance can credit more material than was bought or the same return twice, so money is lost on supplier credits and the books do not match the store.',
      reproduce: [
        'Log in as purchasing. Open Purchasing Hub > Returns for a job whose line ordered 4 units.',
        'Log a return of 10 units for that line.',
        'Log the same return again.',
        'Two pending returns of 10 are listed, and finance got two emails.',
      ],
      register: ['M38'],
      appPath: '/purchasing',
      async run(t) {
        await t.user(FINANCE, 'finance');
        const q = await newQuote(t);
        const mo = await t.svc().MaterialOrder.create({ order_number: 'Q-TEST-0001', quote_id: q.id, customer_name: q.customer_name, status: 'Ordered', total_amount: 50 });
        const line = await t.svc().MaterialLineItem.create({ material_order_id: mo.id, material: 'TOILET FLANGE PVC', sku: '1000666666', quantity: 4, unit_price: 12.5 });
        const pay = { material_order_id: mo.id, material_line_item_id: line.id, material_name: 'TOILET FLANGE PVC', sku: '1000666666', quantity_returned: 10, unit_cost: 12.5, reason: 'Excess / Over-ordered' };
        const m = await t.mark();
        const r1 = await t.callAs(BUYER, 'processReturn', pay, 'po_orderer');
        const r2 = await t.callAs(BUYER, 'processReturn', pay, 'po_orderer');
        const d = await t.since(m);
        const rets = await t.all('MaterialReturn');
        const bad = rets.length > 1 || rets.some((x) => Number(x.quantity_returned) > 4);
        return t.result({
          result: bad ? t.YES : t.NO,
          steps: [
            'A fake PO with one line: toilet flange, quantity 4 at $12.50.',
            `A purchasing user (${BUYER}) logs a return of 10 flanges at $12.50.`,
            'The same return is submitted again (double click or second attempt).',
          ],
          expected: 'The return of 10 is refused (only 4 were ordered), and a repeat is caught.',
          observed: `First call HTTP ${r1.status} (credit ${usd(r1.json?.cogs_credit_amount)}), second HTTP ${r2.status} (credit ${usd(r2.json?.cogs_credit_amount)}). Return records: ${rets.length}, total credit pending ${usd(rets.reduce((s, x) => s + Number(x.cogs_credit_amount || 0), 0))}. Emails to finance: ${d.emails.length} (${[...new Set(d.emails.map((e) => e.to))].join(', ')}).`,
          code: {
            says: 'The function only checks that a PO, a name and a quantity were given, then creates the return with credit = unit cost x quantity. It never reads the order line or earlier returns.',
            excerpts: [snip(t, RETURN, /if \(!material_order_id \|\| !material_name \|\| !quantity_returned\)/, 0, 12, 'No check against the line or earlier returns')],
          },
          table: { title: 'Returns logged', columns: [['material_name', 'Material'], ['quantity_returned', 'Qty returned'], ['cogs_credit_amount', 'Credit'], ['status', 'Status'], ['initiated_by', 'By']], rows: rets, highlight: ['quantity_returned'] },
          where: `${RETURN}:${lineNo(t, RETURN, /if \(!material_order_id \|\| !material_name/)}`,
          related: 'M38',
        });
      },
    },
    {
      id: 'M11', area: 'Purchase orders', title: 'Anyone with a login, whatever their role, can merge the POs of two different jobs when the customer names match',
      plain: 'Merging POs makes the others children of the first. The only check is that the customer names match (ignoring case and spaces); it does not compare the job, address or quote, and does not check the role: anyone with a login to the app, whatever their role — including a subcontractor or installer account — can merge (from a hand-made request if their screens do not show it).',
      why: 'Two customers with the same name, or a rep clicking the wrong rows, can tie one job\'s materials to another job\'s PO.',
      see: 'Edit PO page of Q-TEST-0002 (99 OTHER ROAD): its “Parent PO (Main PO)” is now Q-TEST-0001, another customer’s PO at 1 EXAMPLE STREET.',
      impact: 'One customer\'s materials can be tied to another customer\'s PO, so items are delivered to the wrong job and costs land on the wrong job.',
      reproduce: [
        'Find two jobs for different customers whose names match (e.g. both "PAT EXAMPLE"), each with its own PO.',
        'Log in as purchasing. Purchasing Hub > Merge POs: select both POs and click Merge.',
        'The app says “Linked 1 PO under Main PO Q-TEST-0001”; the second job’s PO now has the first as its Main PO.',
        '(developer) A sales rep cannot open the Purchasing Hub, but calling mergePurchaseOrders as the rep does the same.',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        const a = await newQuote(t, { quote_number: 'Q-TEST-0001', customer_name: 'PAT EXAMPLE', customer_address: '1 EXAMPLE STREET' });
        const b = await newQuote(t, { quote_number: 'Q-TEST-0002', customer_name: 'Pat Example ', customer_address: '99 OTHER ROAD', customer_email: 'other.pat@example.test', customer_phone: '+1(555)010-0002' });
        const pa = await t.svc().MaterialOrder.create({ order_number: 'Q-TEST-0001', quote_id: a.id, customer_name: 'PAT EXAMPLE', customer_address: '1 EXAMPLE STREET', status: 'Incomplete', total_amount: 900 });
        const pb = await t.svc().MaterialOrder.create({ order_number: 'Q-TEST-0002', quote_id: b.id, customer_name: 'Pat Example ', customer_address: '99 OTHER ROAD', status: 'Incomplete', total_amount: 1400 });
        const r = await t.callAs('rep2@example.com', 'mergePurchaseOrders', { poIds: [pa.id, pb.id] }, 'user');
        const after = await t.get('MaterialOrder', pb.id);
        const merged = after?.parent_material_order_id === pa.id;
        return t.result({
          result: merged ? t.CONFIRM : t.NO,
          steps: [
            'Two fake sold jobs for two different customers who share a name: "PAT EXAMPLE" at 1 EXAMPLE STREET (Q-TEST-0001) and "Pat Example " at 99 OTHER ROAD (Q-TEST-0002), each with its own PO.',
            'Sales rep rep2@example.com (plain user role) asks to merge the two POs.',
          ],
          expected: 'Owner to decide: merging should probably require the same job (quote) or address, and a purchasing role.',
          observed: `HTTP ${r.status}: ${JSON.stringify(r.json)}. PO Q-TEST-0002 (99 OTHER ROAD) now has main PO ${after?.parent_material_order_id === pa.id ? 'Q-TEST-0001 (1 EXAMPLE STREET)' : after?.parent_material_order_id || '(none)'}.`,
          code: {
            says: 'Any signed-in user passes. The POs are compared only by trimmed, lower-case customer name; the rest are then linked under the first PO.',
            excerpts: [
              snip(t, MERGE, /const user = await base44\.auth\.me\(\)/, 2, 4, 'Login only, no role check'),
              snip(t, MERGE, /Lock by customer to avoid accidental cross-customer merges/, 0, 17, 'Only the name is compared'),
            ],
          },
          table: {
            title: 'POs after the merge',
            columns: [['order_number', 'PO'], ['customer_name', 'Customer'], ['customer_address', 'Address'], ['parent', 'Main PO']],
            rows: [pa, after].map((p) => ({ ...p, parent: p.parent_material_order_id === pa.id ? 'Q-TEST-0001' : '(is main)' })),
            highlight: ['customer_address', 'parent'],
          },
          where: `${MERGE}:${lineNo(t, MERGE, /const customers = new Set/)}`,
          related: 'New.',
        });
      },
    },
    {
      id: 'M12', area: 'Rough materials list', title: 'A cancelled job still gets a rough materials run when its documentation is completed',
      plain: 'When a quote’s documentation check becomes complete, the app automatically starts the AI rough materials advisor. That start checks the documentation and that no list exists yet, but not whether the job is still sold.',
      why: 'A paid AI run, then a materials list and a material order, are made for a job that was cancelled.',
      see: 'Rough Materials runs: a new run for the cancelled quote.',
      impact: 'Paid AI runs and material orders are made for cancelled jobs, so materials can be bought for work that will never happen.',
      reproduce: [
        'Log in as admin. Open a quote with status Cancelled whose documentation is pending.',
        'Mark its documentation complete.',
        'Wait for the "Generate Rough Materials on Documentation Complete" automation.',
        'Rough Materials runs shows a new run for the cancelled quote.',
      ],
      register: ['NEW-RMQ-5'],
      async run(t) {
        const q = await newQuote(t, { status: 'Cancelled', documentation_status: 'pending' });
        const wf = t.workflow('Generate Rough Materials on Documentation Complete');
        const updated = await t.svc().Quote.update(q.id, { documentation_status: 'complete' });
        // Condition: documentation_status became "complete". It applies.
        // The workflow passes event.type from ".trigger.event_type", which the lab's fire() does not fill,
        // so the payload Base44 builds is sent directly, as the automation service account.
        const r = await t.callAsService('generateRoughMaterialsOnP1', {
          data: updated, old_data: { ...updated, documentation_status: 'pending' },
          event: { type: 'update', entity_name: 'Quote', entity_id: q.id, changed_fields: ['documentation_status'] },
        });
        const runs = (await t.all('RoughMaterialRun')).filter((x) => x.quote_id === q.id);
        return t.result({
          result: runs.length > 0 ? t.YES : t.NO,
          steps: [
            'A fake quote Q-TEST-0001 with status Cancelled.',
            'Its documentation check is marked complete.',
            `The automation "${wf.name}" fires (condition applies: documentation became complete) and calls generateRoughMaterialsOnP1 as the automation service account.`,
          ],
          expected: 'Nothing is started: the job is cancelled.',
          observed: `HTTP ${r.status}: ${JSON.stringify(r.json).slice(0, 200)}. Rough materials runs for the cancelled quote: ${runs.length}${runs[0] ? ` (status ${runs[0].status}, source ${runs[0].source})` : ''}.`,
          code: {
            says: 'For the documentation gate the guards are: not an add-on, documentation complete, no list yet. The "is it sold" check is only on the Payment 1 gate. The advisor conversation is then created and started.',
            excerpts: [snip(t, GEN, /if \(isAutomation\) \{/, 0, 16, 'Sold check only on the P1 gate')],
          },
          table: { title: 'Rough materials runs', columns: [['quote_number', 'Quote'], ['status', 'Run status'], ['source', 'Source'], ['stage_label', 'Stage']], rows: runs, highlight: ['quote_number'] },
          where: `${GEN}:${lineNo(t, GEN, /if \(gate === 'p1'\)/)}-${lineNo(t, GEN, /quote\.documentation_status !== 'complete'/)}; ${wf.file}`,
          related: 'NEW-RMQ-5',
          note: 'The lab has no real advisor: the conversation and opening message are recorded, no AI work is done. On live the advisor then runs and saves a list and a material order for the cancelled job.',
        });
      },
    },
    {
      id: 'M13', area: 'Rough materials runs', title: 'A run that hits the 60-minute limit is closed as complete with a partial list; one that used its 6 retries is thrown away',
      plain: 'The AI advisor builds the rough list in one long session. After 60 minutes the app tells it to stop and save what it has, and that list is marked Completed exactly like a full one: nothing says the run was cut short or which rooms were never done. If the advisor instead stalls and has been told to continue 6 times before the 60 minutes, the run is marked Failed and nothing it worked out is kept.',
      why: 'The PM is told the list is ready and approves it, but whole rooms or trades may be missing, so materials are not ordered and the crew is short on site. A failed run throws away up to an hour of AI work (paid) and has to start again.',
      see: 'Rough Materials runs: the run shows Completed (100%) with the short list linked; nothing says it was cut short. The second run shows Failed: "Nothing was saved".',
      impact: 'Purchasing orders from a list that silently misses part of the job, so crews arrive without materials and the start is delayed. Failed runs waste the AI time and push the list back.',
      reproduce: [
        '(developer) Start a run: mark Payment 1 verified on a sold quote so "Generate Rough Materials on P1" creates a RoughMaterialRun (status running).',
        '(developer) Set that run\'s started_at to 61 minutes ago and call watchRoughMaterialRun as an admin with { run_id, force: true }.',
        'Read the advisor conversation: the new message says "the run is out of time ... Do NOT start any new batch of work".',
        'Save a short list (2 rows) with saveRoughMaterials and call watchRoughMaterialRun again: the run is Completed with no "partial" or "cut short" field.',
        '(developer) On a second quote, set a running run\'s continuations to 6 and started_at to 50 minutes ago, then call watchRoughMaterialRun: the run is Failed, "Nothing was saved".',
      ],
      register: ['NEW-RMQ-9'],
      async run(t) {
        await t.user(ADMIN, 'admin');
        const q1 = await newQuote(t, { project_manager_email: PM, project_manager_name: 'Test PM' });
        const q2 = await newQuote(t, { quote_number: 'Q-TEST-0002', customer_name: 'ALEX SAMPLE', customer_email: 'alex.sample@example.test' });
        const run1 = await startRun(t, q1);
        const run2 = await startRun(t, q2);
        const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
        await t.setFields('RoughMaterialRun', run1.id, { started_at: ago(61) });
        const tick1 = await t.callAs(ADMIN, 'watchRoughMaterialRun', { run_id: run1.id, force: true }, 'admin');
        const conv = await agentsOf(t).getConversation(run1.conversation_id);
        const lastMsg = String((conv?.messages || []).slice(-1)[0]?.content || '');
        const wrapUp = /out of time/.test(lastMsg);
        // The advisor saves only what it had: 2 rows (simulated; no real AI runs in the lab).
        const save = await saveRough(t, q1, [
          { description: '2X4X8 SPF STUD', sku: '1000111111', store_qty: 12, shop_qty: 0, unit: 'EA', unit_price: 4.25 },
          { description: 'DENSSHIELD 1/2 IN 4X8', sku: '1000222222', store_qty: 6, shop_qty: 0, unit: 'SHEET', unit_price: 38.5 },
        ]);
        const tick2 = await t.callAs(ADMIN, 'watchRoughMaterialRun', { run_id: run1.id }, 'admin');
        const r1 = await t.get('RoughMaterialRun', run1.id);
        const flagged = Object.keys(r1 || {}).filter((k) => /partial|cut|truncat|timed|wrap|incomplete|skipped/i.test(k) && r1[k]);
        await t.setFields('RoughMaterialRun', run2.id, { started_at: ago(50), continuations: 6 });
        const tick3 = await t.callAs(ADMIN, 'watchRoughMaterialRun', { run_id: run2.id, force: true }, 'admin');
        const r2 = await t.get('RoughMaterialRun', run2.id);
        const runFields = entityFields('RoughMaterialRun');
        const hasPartialField = runFields.some((k) => /partial|truncat|cut_short|incomplete/i.test(k));
        const bad = wrapUp && r1?.status === 'completed' && !flagged.length && !hasPartialField;
        return t.result({
          result: !wrapUp || r1?.status !== 'completed' ? t.INFO : bad ? t.YES : t.NO,
          steps: [
            'Two fake sold jobs (Q-TEST-0001 with a PM, Q-TEST-0002). Payment 1 is verified on each and the automation "Generate Rough Materials on P1" fires, creating one advisor run each.',
            'Run 1: its start time is moved to 61 minutes ago and the run check (watchRoughMaterialRun, as an admin, the same step the 5-minute schedule takes) runs once.',
            'The advisor (simulated: the lab has no real AI) saves only 2 rows, and the run check runs again.',
            'Run 2: started 50 minutes ago and has already used its 6 automatic continuations; the run check runs once.',
          ],
          expected: 'Run 1 is marked as cut short (or the PM is told part of the job may be missing). Run 2 keeps what the AI produced or at least tells the PM what was lost.',
          observed: `Run 1 check: ${JSON.stringify(tick1.json)}. Message sent to the advisor: "${lastMsg.split('\n')[0].slice(0, 140)}". Save: HTTP ${save.status}. Second check: ${JSON.stringify(tick2.json)}. Run 1 is now "${r1?.status}" at ${r1?.progress_pct}% with ${r1?.list_item_count} items; fields marking it cut short: ${flagged.length ? flagged.join(', ') : 'none'} (the RoughMaterialRun entity has ${hasPartialField ? 'a' : 'no'} field for that). Run 2 check: ${JSON.stringify(tick3.json)}; run 2 is "${r2?.status}": "${r2?.error}".`,
          code: {
            says: 'Past 60 minutes the verdict is "wrap_up" and the wrap-up message tells the AI to stop and save. The run is then finished like any other: status completed, 100%. At 6 continuations the verdict is "exhausted" and the run is failed with "Nothing was saved".',
            excerpts: [
              snip(t, RUN, /if \(elapsedMs > RUN_LIMITS\.maxRunMs\) \{/, 2, 3, 'Past 60 minutes: wrap up'),
              snip(t, RUN, /export function wrapUpPrompt/, 0, 12, 'The wrap-up message'),
              snip(t, RUN, /async function finishRun/, 0, 25, 'Finished like a full list'),
            ],
          },
          table: { title: 'Rough materials runs', columns: [['quote_number', 'Quote'], ['status', 'Status'], ['progress_pct', '%'], ['continuations', 'Continuations'], ['list_item_count', 'Items'], ['error', 'Error']], rows: [r1, r2], highlight: ['status'] },
          where: `${RUN}:${lineNo(t, RUN, /if \(elapsedMs > RUN_LIMITS\.maxRunMs\) \{/)},${lineNo(t, RUN, /export function wrapUpPrompt/)},${lineNo(t, RUN, /async function finishRun/)}`,
          related: 'NEW-RMQ-9',
          note: 'Times are moved in the database instead of waiting an hour. The 2-row save stands in for what the AI would save after being told to stop.',
        });
      },
    },
    {
      id: 'M14', area: 'Rough materials runs', title: 'The 60-second cool-down between automatic continuations is saved to fields Base44 does not have, so it never works',
      plain: 'When the AI advisor stops before saving, the app sends it a “continue” message. Two things can send it (the open screen and a 5-minute schedule), so the app notes the time of the last one and is meant to wait 60 seconds. The live database has no place to keep that time, so it is thrown away (the live log shows "Fields that don\'t exist: last_nudge_at, in_flight" 89 times) and the wait never happens.',
      why: 'The AI can get two "continue" messages seconds apart. Each tells it to resume from where it stopped, so rows can be repeated (ordered twice) or the run uses up its 6 continuations faster and fails.',
      see: 'Advisor conversation of a run: two "Automatic continuation" messages a few seconds apart.',
      impact: 'Rough runs fail more often or produce repeated rows, which become duplicate purchase order lines. Staff then have to re-run the list or catch the duplicates by hand.',
      reproduce: [
        '(developer) Start a run by marking Payment 1 verified on a sold quote ("Generate Rough Materials on P1").',
        '(developer) Move the run\'s started_at 10 minutes back and call watchRoughMaterialRun as an admin with { run_id, force: true }: a continuation is sent.',
        '(developer) Call it again at once: the lab keeps last_nudge_at, so it answers "continuation_recently_sent".',
        '(developer) Clear last_nudge_at on the run (what Base44 does, as the field does not exist) and call again: a second continuation is sent seconds after the first.',
        'On live: Base44 logs for watchRoughMaterialRun show "Fields that don\'t exist: last_nudge_at, in_flight".',
      ],
      register: ['L7'],
      async run(t) {
        await t.user(ADMIN, 'admin');
        const q = await newQuote(t);
        const run = await startRun(t, q);
        await t.setFields('RoughMaterialRun', run.id, { started_at: new Date(Date.now() - 10 * 60000).toISOString() });
        const tick = () => t.callAs(ADMIN, 'watchRoughMaterialRun', { run_id: run.id, force: true }, 'admin');
        const a = await tick();
        const afterA = await t.get('RoughMaterialRun', run.id);
        const b = await tick();
        // Base44 drops fields that are not in the entity: last_nudge_at is never stored there.
        await t.setFields('RoughMaterialRun', run.id, { last_nudge_at: null, in_flight: null });
        const c = await tick();
        const conv = await agentsOf(t).getConversation(run.conversation_id);
        const nudges = (conv?.messages || []).filter((m) => /Automatic continuation/.test(String(m.content || '')));
        const fields = entityFields('RoughMaterialRun');
        const missing = ['last_nudge_at', 'in_flight'].filter((f) => !fields.includes(f));
        return t.result({
          result: missing.length && c.json?.state === 'continued' ? t.YES : missing.length ? t.INFO : t.NO,
          steps: [
            'A fake sold job; Payment 1 is verified and "Generate Rough Materials on P1" fires, starting an advisor run.',
            'The run is made to look stalled (start moved 10 minutes back, the advisor never answered) and the run check (watchRoughMaterialRun, as an admin) runs.',
            'The run check runs again straight away.',
            'last_nudge_at is cleared on the run, as it is on Base44 where the field does not exist, and the run check runs a third time.',
            'The RoughMaterialRun entity file is checked for the fields the code writes.',
          ],
          expected: 'The 60-second cool-down holds on live: the second and third checks within a minute send nothing.',
          observed: `Check 1: ${JSON.stringify(a.json)} (lab stored last_nudge_at ${afterA?.last_nudge_at ? 'yes' : 'no'}). Check 2: ${JSON.stringify(b.json)} (works here only because the lab keeps unknown fields). Check 3, field cleared as on Base44: ${JSON.stringify(c.json)}. "Automatic continuation" messages sent: ${nudges.length}. Fields the code writes that the entity lacks: ${missing.join(', ') || 'none'}.`,
          code: {
            says: 'The cool-down reads last_nudge_at from the run and writes it with the new continuation count. RoughMaterialRun.jsonc defines continuations but not last_nudge_at or in_flight, so on Base44 only the count is saved.',
            excerpts: [snip(t, RUN, /async function claimContinuation/, 0, 10, 'Cool-down stored in last_nudge_at')],
          },
          table: { title: 'Fields the run check writes', columns: [['field', 'Field'], ['inEntity', 'In RoughMaterialRun entity']], rows: ['continuations', 'last_nudge_at', 'in_flight'].map((f) => ({ field: f, inEntity: fields.includes(f) ? 'yes' : 'no' })), highlight: ['inEntity'] },
          where: `${RUN}:${lineNo(t, RUN, /if \(nowMs - parseMs\(fresh\.last_nudge_at\)/)}; base44/entities/RoughMaterialRun.jsonc`,
          related: 'L7',
          note: 'The local platform keeps fields that are not in the entity, so check 2 is refused here. Clearing the field reproduces what Base44 stores.',
        });
      },
    },
    {
      id: 'M15', area: 'Rough materials list', title: 'The colour of each rough material is thrown away on the order line',
      plain: 'Each row of the rough list can have a colour (e.g. grout "BRIGHT WHITE"). The list keeps it. The app also copies it onto the job’s material order, but the live database has no place for a colour there, so the copy is thrown away (the live log shows "Fields that don\'t exist: colour" 265 times).',
      why: 'The Edit PO page, where the Purchasing Hub’s “Send PO” button leads, works from the material order, so the PO sent from there has no colour. Only the screens that read the list (the quote’s Rough Materials tab, the Rough Materials PO) show it.',
      see: 'Edit PO page of the job: the grout line and the PO preview show no colour; the quote’s Rough Materials tab shows BRIGHT WHITE.',
      impact: 'A PO sent from the Edit PO page asks for grout, caulk or paint with no colour, so the wrong colour can be bought and returned, costing a second store trip. Purchasing has to open the list to find it.',
      reproduce: [
        'Let the rough materials advisor save a list row with a colour, e.g. "UNSANDED GROUT 10 LB", colour BRIGHT WHITE (developer: call saveRoughMaterials with that row).',
        'Open the quote’s Rough Materials tab: the row shows BRIGHT WHITE.',
        'Open the job’s PO on the Edit PO page and preview it: the grout line has no colour.',
      ],
      register: ['L6'],
      async run(t) {
        const q = await newQuote(t);
        const r = await saveRough(t, q, [{ description: 'UNSANDED GROUT 10 LB', sku: '1000666666', store_qty: 2, shop_qty: 0, unit: 'BAG', unit_price: 24.98, colour: 'BRIGHT WHITE' }]);
        const item = (await t.all('RoughMaterialItem'))[0];
        const lineRow = (await roughLines(t))[0];
        const lineHas = entityFields('MaterialLineItem').includes('colour');
        const itemHas = entityFields('RoughMaterialItem').includes('colour');
        return t.result({
          result: !lineRow ? t.INFO : !lineHas && itemHas ? t.YES : t.NO,
          steps: [
            'A fake sold bathroom job.',
            'A rough list is saved (saveRoughMaterials, as a PM) with one row: unsanded grout, colour BRIGHT WHITE.',
            'The stored list item and order line are read, and the two entity files are checked for a colour field.',
          ],
          expected: 'The order line keeps the colour BRIGHT WHITE, so purchasing sees it.',
          observed: `HTTP ${r.status}. List item colour: "${item?.colour}". Order line colour in the lab: "${lineRow?.colour}" (the lab keeps fields that are not in the entity). colour field in RoughMaterialItem: ${itemHas ? 'yes' : 'no'}; in MaterialLineItem: ${lineHas ? 'yes' : 'no'}, so Base44 drops it from the order line.`,
          code: {
            says: 'The order line is written with colour, but MaterialLineItem.jsonc has no colour property; Base44 discards unknown fields.',
            excerpts: [snip(t, SAVE, /const lineItems = materials\.map/, 0, 12, 'colour written onto the order line')],
          },
          table: { title: 'Colour on the two records', columns: [['record', 'Record'], ['colour', 'Colour (lab)'], ['inEntity', 'Field in entity']], rows: [{ record: 'RoughMaterialItem (list)', colour: item?.colour, inEntity: itemHas ? 'yes' : 'no' }, { record: 'MaterialLineItem (order line)', colour: lineRow?.colour, inEntity: lineHas ? 'yes' : 'no' }], highlight: ['inEntity'] },
          where: `${SAVE}:${t.findLines(SAVE, /colour: m\.colour \|\| ''/).join(',')}; base44/entities/MaterialLineItem.jsonc`,
          related: 'L6',
          note: 'The PO built on the Edit PO page (src/lib/buildPOHtml.js) has no colour column at all, so even a kept colour would not reach the vendor from there.',
        });
      },
    },
    {
      id: 'M16', area: 'Prices', title: 'A $1,299.99 price written without a comma is saved as $129',
      plain: 'The AI advisor often gives prices as text. When the app turns that text into a number, it reads at most 3 digits unless a thousands comma follows: "1299.99" becomes $129 and "$2500" becomes $250. Prices written with a comma ("1,299.99") are read correctly.',
      why: 'Expensive rough items (a tub, a large lumber package) are priced at about a tenth of their cost, so the material order and the job’s cost are far too low.',
      see: 'Material order: the line priced at $129.00 where the product costs $1,299.99.',
      impact: 'Job material costs are understated by up to 90% on affected lines, so margins look better than they are and large orders can skip the $5,000 approval. Purchasing finds the real price only at the till.',
      reproduce: [
        '(developer) Call saveRoughMaterials as a PM for a sold quote with three rows whose unit_price is text: "1299.99", "$2500" and "1,299.99".',
        'Open Material Orders > the job\'s order (or read the MaterialLineItem rows).',
        'The first two lines show $129.00 and $250.00; the third shows $1,299.99.',
        'In the app this happens when the advisor answers a price as text without a thousands comma.',
      ],
      register: ['NEW-G3-3'],
      async run(t) {
        const q = await newQuote(t);
        const rows = [
          { description: 'FREESTANDING TUB 60 IN', sku: '1000910001', price: '1299.99' },
          { description: 'LUMBER PACKAGE', sku: '1000910002', price: '$2500' },
          { description: 'FREESTANDING TUB 60 IN (COMMA)', sku: '1000910003', price: '1,299.99' },
        ];
        const r = await saveRough(t, q, rows.map((x) => ({ description: x.description, sku: x.sku, store_qty: 1, shop_qty: 0, unit: 'EA', unit_price: x.price })));
        const lines = await roughLines(t);
        const got = rows.map((x) => ({ ...x, saved: lines.find((l) => l.sku === x.sku)?.unit_price }));
        const wrong = got.filter((x) => Number(x.saved) !== Number(String(x.price).replace(/[$,]/g, '')));
        return t.result({
          result: lines.length < 3 ? t.INFO : wrong.length ? t.YES : t.NO,
          steps: [
            'A fake sold bathroom job.',
            'A rough list is saved (saveRoughMaterials, as a PM) with three prices written as text, as the AI sometimes answers: "1299.99", "$2500" and "1,299.99".',
          ],
          expected: 'All three are saved at the price written: $1,299.99, $2,500.00 and $1,299.99.',
          observed: `HTTP ${r.status}. Saved prices: ${got.map((x) => `"${x.price}" -> ${usd(x.saved)}`).join('; ')}.`,
          code: {
            says: 'parsePrice takes the first match of "1 to 3 digits, then optional ,ddd groups", so without a comma it stops after 3 digits. saveRoughMaterials runs every text price through it.',
            excerpts: [
              snip(t, LOOKUP, /export function parsePrice/, 0, 11, 'Reads at most 3 digits before a comma'),
              snip(t, SAVE, /Coerce unit_price from numeric strings/, 0, 6, 'Text prices go through the parser'),
            ],
          },
          table: { title: 'Prices sent as text vs saved', columns: [['description', 'Item'], ['price', 'Price sent'], ['saved', 'Saved unit price']], rows: got, highlight: ['saved'] },
          where: `${LOOKUP}:${lineNo(t, LOOKUP, /const m = t\.match/)}; ${SAVE}:${lineNo(t, SAVE, /const coerced = coercePrice/)}`,
          related: 'NEW-G3-3',
        });
      },
    },
    {
      id: 'M17', area: 'Rough materials list', title: 'With two material orders for one job, a re-save clears only one of them, so old rough lines stay on the other',
      plain: 'If two saves of the rough list run at the same moment (for example two advisor runs for one job), each finds no material order and creates its own, so the job ends up with two. Every later save clears old rough lines from only one of them; the other keeps its old rough lines.',
      why: 'The job then has the rough materials twice, once on each order, and both can be sent to the vendor.',
      see: 'Material Orders: two orders for Q-TEST-0001; one still lists the old studs after the list is saved again.',
      impact: 'Rough materials are ordered twice for the same job, wasting money and storage space, and purchasing cannot tell which order is current.',
      reproduce: [
        '(developer) Give a sold job two material orders linked to its quote, each with the old rough lines (what two saves at the same moment leave behind).',
        'Run the rough materials advisor again for the job so it saves the list again (developer: call saveRoughMaterials).',
        'Open both material orders: one has the new lines, the other still has the old ones.',
      ],
      register: ['NEW-RMQ-11'],
      async run(t) {
        const q = await newQuote(t);
        const e = t.svc();
        const moA = await e.MaterialOrder.create({ order_number: q.quote_number, quote_id: q.id, customer_name: q.customer_name, status: 'Incomplete', total_amount: 0 });
        const moB = await e.MaterialOrder.create({ order_number: q.quote_number, quote_id: q.id, customer_name: q.customer_name, status: 'Incomplete', total_amount: 0 });
        for (const mo of [moA, moB]) await e.MaterialLineItem.create({ material_order_id: mo.id, material_type: 'Rough', material: '2X4X8 SPF STUD (OLD LIST)', sku: '1000111111', quantity: 12, unit_price: 4.25, total_allowance: 51 });
        const r = await saveRough(t, q, [{ description: '2X4X8 SPF STUD', sku: '1000111111', store_qty: 14, shop_qty: 0, unit: 'EA', unit_price: 4.25 }]);
        const lines = await roughLines(t);
        const byOrder = (id) => lines.filter((l) => l.material_order_id === id);
        const leftOnB = lines.filter((l) => /OLD LIST/.test(l.material));
        const total = lines.reduce((s, l) => s + Number(l.quantity || 0), 0);
        return t.result({
          result: leftOnB.length ? t.YES : t.NO,
          steps: [
            'A fake sold job with two material orders linked to it (as overlapping saves or Edit PO can leave it). Each has an old rough line: 12 studs.',
            'The rough list is saved again (saveRoughMaterials, as a PM) with 14 studs.',
          ],
          expected: 'Only the 14 new studs remain across the job\'s orders (old rough lines removed from both, or the two orders merged).',
          observed: `HTTP ${r.status}. Order 1: ${byOrder(moA.id).map((l) => `${l.material} x${l.quantity}`).join(', ') || '(none)'}. Order 2: ${byOrder(moB.id).map((l) => `${l.material} x${l.quantity}`).join(', ') || '(none)'}. Studs on the job's orders in total: ${total}.`,
          code: {
            says: 'The save takes materialOrders[0] and deletes rough lines only on that order. Any other order for the same quote is not looked at.',
            excerpts: [snip(t, SAVE, /let materialOrders = await base44\.asServiceRole\.entities\.MaterialOrder\.filter\(\{ quote_id \}\)/, 0, 28, 'Only the first order is cleaned')],
          },
          table: { title: 'Rough lines by order', columns: [['order', 'Order'], ['material', 'Material'], ['quantity', 'Qty']], rows: lines.map((l) => ({ order: l.material_order_id === moA.id ? 'order 1' : 'order 2', material: l.material, quantity: l.quantity })), highlight: ['order'] },
          where: `${SAVE}:${lineNo(t, SAVE, /let materialOrder = materialOrders\[0\]/)}`,
          related: 'NEW-RMQ-11',
          note: 'The second order is created directly in the test. The save finds or creates the order with no lock, so two saves at once can each create one; the race itself depends on timing and is not run here. (The Material Orders "Edit PO" button creates an order without a quote link and only when none with that number exists, so it does not produce this state.)',
        });
      },
    },
    {
      id: 'M18', area: 'Cancellation', title: 'Cancelling a job leaves its add-on and the add-on\'s PO active, and a list can still be saved for the cancelled job',
      plain: 'Cancelling a sold job rejects the job’s own pending PO. It does not touch the job’s add-on (AFS change order) or the add-on’s PO, and saving a rough list does not check whether the job is cancelled, so an advisor run still going can save a new list and material order for it.',
      why: 'Materials keep being ordered for a job the customer cancelled: the add-on\'s PO is still pending, and a new rough order appears after the cancellation.',
      see: 'Quotes: the add-on Q-TEST-0001-A still Sold with its PO pending; Material Orders: a rough order for the cancelled job.',
      impact: 'The company can buy materials for cancelled jobs and pay restocking fees or write them off. Finance\'s cancelled-jobs view does not show the add-on as cancelled.',
      reproduce: [
        'Log in as admin. Open a sold job that has an AFS add-on quote, each with a pending material order.',
        'Cancel the main job (Cancel quote, reason "Customer cancelled").',
        'Open the add-on quote: it is still Sold and its material order still Pending, not rejected.',
        '(developer) Call saveRoughMaterials for the cancelled quote: it answers 200 and a new list and rough lines are created.',
      ],
      register: ['NEW-JRN-2'],
      async run(t) {
        await t.user(FINANCE, 'finance');
        const e = t.svc();
        const q = await newQuote(t);
        const addOn = await newQuote(t, { quote_number: 'Q-TEST-0001-A', parent_quote_id: q.id, renovation_type: 'AFS Add-on', subtotal: 2000, tax_amount: 260, total: 2260 });
        const poMain = await e.MaterialOrder.create({ order_number: q.quote_number, quote_id: q.id, customer_name: q.customer_name, status: 'Incomplete', po_status: 'Pending', total_amount: 1800 });
        const poAdd = await e.MaterialOrder.create({ order_number: addOn.quote_number, quote_id: addOn.id, customer_name: q.customer_name, status: 'Incomplete', po_status: 'Pending', total_amount: 640 });
        const c = await t.callAs(FINANCE, 'cancelQuote', { quote_id: q.id, cancellation_reason: 'Customer cancelled (test)', cancellation_reason_category: 'Customer' }, 'finance');
        const qAfter = await t.get('Quote', q.id);
        const addAfter = await t.get('Quote', addOn.id);
        const mainPo = await t.get('MaterialOrder', poMain.id);
        const addPo = await t.get('MaterialOrder', poAdd.id);
        const save = await saveRough(t, qAfter || q, [{ description: '2X4X8 SPF STUD', sku: '1000111111', store_qty: 12, shop_qty: 0, unit: 'EA', unit_price: 4.25 }]);
        const lists = (await t.all('RoughMaterialList')).filter((l) => l.quote_id === q.id);
        const rough = await roughLines(t);
        const leftActive = addAfter?.status !== 'Cancelled' && addPo?.approval_status !== 'rejected';
        return t.result({
          result: c.status !== 200 ? t.INFO : leftActive || (save.status === 200 && lists.length) ? t.YES : t.NO,
          steps: [
            'A fake sold job Q-TEST-0001 with a pending material order ($1,800), and its AFS add-on Q-TEST-0001-A (Sold) with its own pending order ($640).',
            'A finance user cancels the main job (cancelQuote).',
            'A rough list is then saved for the cancelled job (saveRoughMaterials, as a PM), as an advisor run already under way would do.',
          ],
          expected: 'The add-on is cancelled and its PO rejected too; the save is refused for a cancelled job.',
          observed: `Cancel: HTTP ${c.status}. Main job "${qAfter?.status}", its PO approval "${mainPo?.approval_status}". Add-on "${addAfter?.status}", its PO approval "${addPo?.approval_status || '(none)'}", status "${addPo?.po_status}". Save after cancel: HTTP ${save.status}; lists for the cancelled job: ${lists.length}; rough order lines: ${rough.length}.`,
          code: {
            says: 'cancelQuote reads only MaterialOrder rows with the cancelled quote\'s own id. saveRoughMaterials checks only that someone is logged in; it never reads the quote status.',
            excerpts: [
              snip(t, CANCEL, /const linkedPOs = await base44\.entities\.MaterialOrder\.filter\(\{ quote_id \}\)/, 0, 4, 'Only the job\'s own POs'),
              snip(t, SAVE, /const user = await base44\.auth\.me\(\);/, 0, 4, 'Save: login check only'),
            ],
          },
          table: { title: 'After the cancellation', columns: [['record', 'Record'], ['status', 'Status'], ['approval', 'PO approval']], rows: [{ record: 'Main job Q-TEST-0001', status: qAfter?.status, approval: mainPo?.approval_status }, { record: 'Add-on Q-TEST-0001-A', status: addAfter?.status, approval: addPo?.approval_status || '(unchanged)' }, { record: 'New rough list after cancel', status: lists.length ? lists[0].status : '(none)', approval: '' }], highlight: ['status', 'approval'] },
          where: `${CANCEL}:${lineNo(t, CANCEL, /const linkedPOs = /)}; ${SAVE}:${lineNo(t, SAVE, /const user = await base44\.auth\.me\(\);/)}`,
          related: 'NEW-JRN-2',
        });
      },
    },
    {
      id: 'M19', area: 'Rough materials runs', title: 'An unsigned change order is added to the job\'s materials; a $0 removal is read as an addition',
      plain: 'When the advisor starts, it is given the job\'s AFS change orders so the list covers the job as it now stands. Every change order that is not Cancelled counts, including ones only Sent to the customer and not signed. A line is treated as a removal only if its price is negative, so a $0 "remove" line is listed as extra work, and a quantity of 0 is shown as 1.',
      why: 'Materials are bought for work the customer has not agreed to, and work the customer removed is still ordered.',
      see: 'Advisor conversation of the run: the opening message lists "Add second niche" from a change order still in Sent.',
      impact: 'Purchasing orders materials for unsigned or removed scope, which then sit unused or are returned. If the customer never signs, the cost is not recovered.',
      reproduce: [
        'Log in as admin. On a sold job, create an AFS add-on (change order) with the line "Add second niche" and send it to the customer, but do not have it signed (status Sent).',
        'On the same change order add a line "Remove heated floor" at $0.',
        'Verify Payment 1 on the main job (or complete its documentation) so the rough materials advisor starts.',
        'Open the advisor conversation: the opening message lists "Add second niche" and "Remove heated floor" as work to add, with no [REMOVAL] mark.',
      ],
      register: ['NEW-RMQ-6'],
      async run(t) {
        await t.user(ADMIN, 'admin');
        const e = t.svc();
        const q = await newQuote(t);
        const co = await newQuote(t, { quote_number: 'Q-TEST-0001-A', parent_quote_id: q.id, renovation_type: 'AFS Add-on', status: 'Sent', subtotal: 1800, tax_amount: 234, total: 2034, quote_date: dayFromToday(-2) });
        await e.ServiceLineItem.create({ quote_id: co.id, line_item_name: 'Add second niche', description: 'Second shower niche 12x24', quantity: 1, unit_price: 1800, total_price: 1800, sort_order: 1 });
        await e.ServiceLineItem.create({ quote_id: co.id, line_item_name: 'Remove heated floor', description: 'Customer no longer wants floor heating', quantity: 0, unit_price: 0, total_price: 0, sort_order: 2 });
        const run = await startRun(t, q);
        const conv = run?.conversation_id ? await agentsOf(t).getConversation(run.conversation_id) : null;
        const kickoff = String(conv?.messages?.[0]?.content || '');
        const hasUnsigned = /Add second niche/.test(kickoff);
        const removalLine = kickoff.split('\n').find((l) => /Remove heated floor/.test(l)) || '';
        const removalMarked = /\[REMOVAL\]/.test(removalLine);
        return t.result({
          result: !kickoff ? t.INFO : hasUnsigned || (removalLine && !removalMarked) ? t.YES : t.NO,
          steps: [
            'A fake sold job Q-TEST-0001 with an AFS change order Q-TEST-0001-A in status Sent (not signed): "Add second niche" $1,800 and "Remove heated floor" qty 0 at $0.',
            'Payment 1 is verified and the automation "Generate Rough Materials on P1" fires, starting the advisor run.',
            'The opening message sent to the advisor is read.',
          ],
          expected: 'Only signed change orders are included, and the removal is marked [REMOVAL] (or left out).',
          observed: `Run: ${run ? 'started' : 'not started'}. Opening message includes the unsigned change order: ${hasUnsigned ? 'yes' : 'no'}. Removal line as sent: "${removalLine.trim() || '(not in the message)'}"${removalLine && !removalMarked ? ' (no [REMOVAL] mark, quantity 0 shown as 1)' : ''}.`,
          code: {
            says: 'A change order counts unless it is Cancelled, inactive or deleted: its signed status is never checked. A line is a removal only when its total is below zero, and a quantity of 0 becomes 1.',
            excerpts: [
              snip(t, AFS, /const isActiveAfs = /, 0, 7, 'Any change order not Cancelled counts'),
              snip(t, AFS, /function describeLine/, 0, 5, 'Removal = negative price; qty 0 shows as 1'),
            ],
          },
          table: { title: 'Change order lines in the advisor\'s opening message', columns: [['line', 'Line as sent to the AI']], rows: kickoff.split('\n').filter((l) => /•|AFS change order/.test(l)).map((line) => ({ line })), highlight: ['line'] },
          where: `${AFS}:${lineNo(t, AFS, /const isActiveAfs = /)},${lineNo(t, AFS, /const removal = lineTotal/)}`,
          related: 'NEW-RMQ-6',
        });
      },
    },
    {
      id: 'M20', area: 'Scope change', title: 'The scope-change materials AI never sees the job photos',
      plain: 'On a scope change, the app asks the AI for the extra materials and is meant to include descriptions of the job’s photos and drawings. The step that writes those descriptions refuses the request, because it needs a login (any role) and the scope change runs automatically with none, and the app also reads its answer from the wrong place. The AI is always told "(none)".',
      why: 'Photos show what the scope change really involves (a wall to open, a niche location). Without them the AI guesses, so materials are missed or wrong.',
      see: 'The AI prompt for the scope change (developer log): "PHOTO / DRAWING INTERPRETATIONS: (none)" while the quote has a site photo.',
      impact: 'Extra materials for scope changes are estimated blind, so items are missed and crews wait for a second delivery, or wrong items are bought.',
      reproduce: [
        'Log in as admin. Open a sold job that has a saved rough list and a site photo attached (Quote > Attachments, type Photo).',
        'Mark a scope change for scheduling on the job (scope change note "Add a shower niche").',
        'The automation "Regenerate Rough Materials on Scope Change" runs generateRoughMaterialDelta.',
        '(developer) Look at the AI prompt for that run: "PHOTO / DRAWING INTERPRETATIONS:" is followed by "(none)"; the function log shows interpretQuoteAttachments answered 401.',
      ],
      register: ['NEW-OPS-1'],
      async run(t) {
        const e = t.svc();
        const q = await newQuote(t, { project_manager_email: PM, project_manager_name: 'Test PM' });
        await saveRough(t, q, [{ description: '2X4X8 SPF STUD', sku: '1000111111', store_qty: 12, shop_qty: 0, unit: 'EA', unit_price: 4.25 }]);
        await e.QuoteAttachment.create({ quote_id: q.id, attachment_type: 'Photo', file_type: 'image/jpeg', file_name: 'site-photo.jpg', file_url: 'https://files.example.test/site-photo.jpg' });
        t.aiAnswer((args) => {
          const p = String(args?.prompt || '');
          if (/DELTA MODE/.test(p)) return { delta_summary: 'none (simulated)', materials: [] };
          return { interpretation: 'SIMULATED PHOTO: bathroom wall to be opened for a 12x24 niche' };
        });
        const m = await t.mark();
        const upd = await e.Quote.update(q.id, { scope_change_for_scheduling: true, scope_change_for_scheduling_at: new Date().toISOString(), scope_change_for_scheduling_note: 'Add a shower niche' });
        const f = await t.fire('Regenerate Rough Materials on Scope Change', { type: 'update', entity_id: q.id, data: upd, changed_fields: ['scope_change_for_scheduling_at'] });
        const d = await t.since(m);
        const prompt = String(t.aiCalls().find((c) => /DELTA MODE/.test(String(c.prompt || '')))?.prompt || '');
        const photoPart = (prompt.split('PHOTO / DRAWING INTERPRETATIONS:')[1] || '').split('\n').filter(Boolean)[0] || '';
        const inv = (d.calls || d.platform || []).find?.((c) => c?.name === 'interpretQuoteAttachments');
        const sub = (f.runs || []).flatMap((r) => r.invokes || []);
        return t.result({
          result: !prompt ? t.INFO : /\(none\)/.test(photoPart) ? t.YES : t.NO,
          steps: [
            'A fake sold job with a PM, a saved rough list and one site photo attached (Photo, image/jpeg).',
            'The simulated AI would describe the photo ("wall to be opened for a 12x24 niche") if asked.',
            'A scope change is marked ("Add a shower niche") and the automation "Regenerate Rough Materials on Scope Change" fires (condition applies).',
            'The prompt sent to the AI for the extra materials is read.',
          ],
          expected: 'The prompt includes the photo description.',
          observed: `Automation: HTTP ${f.runs[0]?.status}. Prompt section "PHOTO / DRAWING INTERPRETATIONS:" reads "${photoPart.trim() || '(missing)'}".${inv || sub.length ? ` interpretQuoteAttachments: ${JSON.stringify(inv || sub).slice(0, 160)}.` : ''}`,
          code: {
            says: 'The delta reads interp.interpretations, but functions.invoke returns the answer under .data. And interpretQuoteAttachments starts with a login check, which an automation call does not pass.',
            excerpts: [
              snip(t, DELTA, /let photoContext = ''/, 0, 14, 'Wrong place read; errors swallowed'),
              snip(t, INTERP, /const user = await base44\.auth\.me\(\);/, 0, 4, 'Refuses callers with no login'),
            ],
          },
          where: `${DELTA}:${lineNo(t, DELTA, /if \(interp\?\.interpretations\?\.length\)/)}; ${INTERP}:${lineNo(t, INTERP, /const user = await base44\.auth\.me\(\);/)}`,
          related: 'NEW-OPS-1',
          note: 'Either fault alone empties the photo context; the lab shows the end result the AI receives.',
        });
      },
    },
    {
      id: 'M21', area: 'Material list texts', title: 'A phone number with an extension is texted as an international number, with no STOP wording',
      plain: 'Sending the finish material list can also text the customer. The app keeps only the digits of each number and adds +1 only when there are 10 digits (or 11 starting with 1). "(555) 010-0001 x22" becomes +555010000122, a number outside North America, and the 7-digit "010-0001" becomes +0100001. The text has no "reply STOP to opt out" line.',
      why: 'Customer texts go to the wrong number, possibly abroad (cost, privacy), and the business sends texts without the opt-out wording Canadian anti-spam rules expect.',
      see: 'The text-message provider’s log (Twilio, developer access): messages to +555010000122 and +0100001, with no STOP wording.',
      impact: 'Customers with an extension or a short number never get the text, and whoever owns the wrong number may get their material list link. Texts without opt-out wording expose the company to anti-spam complaints.',
      reproduce: [
        'Log in as a PM or rep. Open a sold job’s quote and click "Send to Customer" on the finish material list.',
        'Turn on the text (SMS) option and enter the phone numbers "(555) 010-0001 x22" and "010-0001".',
        'Send. Then open the Twilio message log (developer) for the numbers used.',
        'The texts went to +555010000122 and +0100001; the text body has no "reply STOP" line.',
      ],
      register: ['NEW-EXT-4', 'N3'],
      async run(t) {
        const q = await newQuote(t);
        await t.svc().MaterialLineItem.create({ quote_id: q.id, material: 'PORCELAIN TILE 12X24', sku: '1000300003', quantity: 10, unit_price: 45, source: 'Stock' });
        const env = t.platform.env;
        const keys = { RESEND_API_KEY: 'lab-placeholder-not-a-real-key', TWILIO_ACCOUNT_SID: 'ACLABPLACEHOLDER', TWILIO_AUTH_TOKEN: 'lab-placeholder', TWILIO_FROM_NUMBER: '+15550100999' };
        const n0 = env.fetch.calls().length;
        let r;
        for (const [k, v] of Object.entries(keys)) env.setSecret(k, v);
        try {
          r = await t.callAs(PM, 'sendMaterialListEmail', { quoteId: q.id, toEmail: 'pat.example@example.test', sendSms: true, smsPhones: ['(555) 010-0001 x22', '010-0001'], sms_link: 'https://app.example.test/m/1' }, 'project_manager');
        } finally { for (const k of Object.keys(keys)) env.setSecret(k, undefined); }
        const sms = env.fetch.calls().slice(n0).filter((c) => /api\.twilio\.com/.test(c.url)).map((c) => Object.fromEntries(new URLSearchParams(String(c.body || c.text || ''))));
        const tos = sms.map((s) => s.To);
        const wrong = tos.filter((x) => x && !/^\+1\d{10}$/.test(x));
        const noStop = sms.length && sms.every((s) => !/STOP/i.test(String(s.Body || '')));
        return t.result({
          result: !sms.length ? t.INFO : wrong.length || noStop ? t.YES : t.NO,
          steps: [
            'A fake sold job with one finish material line.',
            'The PM sends the material list (sendMaterialListEmail) with a text to "(555) 010-0001 x22" and "010-0001". Lab placeholder Twilio and Resend keys are set; the calls themselves are blocked and recorded.',
            'The numbers and text sent to Twilio are read from the blocked-call record.',
          ],
          expected: 'The extension is dropped (+15550100001) and the short number refused; the text carries "Reply STOP to opt out".',
          observed: `HTTP ${r?.status}. SMS results: ${JSON.stringify(r?.json?.sms_results)}. Numbers sent to Twilio: ${tos.join(', ') || '(none)'}. Text: "${sms[0]?.Body || ''}". STOP wording: ${noStop ? 'none' : 'present'}.`,
          code: {
            says: 'normalizePhone strips non-digits and returns "+" + digits for anything that is not 10 digits (or 11 starting with 1). The body builder has no opt-out line.',
            excerpts: [
              snip(t, SMS, /function normalizePhone/, 0, 7, 'Anything else becomes "+" + digits'),
              snip(t, SMS, /export function buildMaterialListSmsBody/, 0, 3, 'No STOP wording'),
            ],
          },
          table: { title: 'Texts handed to Twilio (blocked)', columns: [['To', 'To'], ['Body', 'Text']], rows: sms, highlight: ['To'] },
          where: `${SMS}:${lineNo(t, SMS, /return "\+" \+ clean;/)},${lineNo(t, SMS, /export function buildMaterialListSmsBody/)}`,
          related: 'NEW-EXT-4, N3',
          note: 'Invented numbers only. Nothing reaches Twilio: the request is blocked and recorded by the lab.',
        });
      },
    },
    {
      id: 'M22', area: 'Purchase orders', title: 'A purchase order with a large PDF (200 KB in the test) is never sent to the vendor',
      plain: 'When a PO email goes out, the PO is turned into a PDF and attached. The step that prepares the PDF for the email crashes on large files: in the test 20 KB and 90 KB worked, 200 KB and 1 MB failed ("Maximum call stack size exceeded"). A PO with more lines or images makes a bigger PDF.',
      why: 'The vendor never receives the order. The PO stays unsent and the job\'s materials are not ordered until purchasing notices the failed send.',
      see: 'Sent Emails / the email queue: the PO email to the vendor does not go out (failed or retrying); the developer log shows "Maximum call stack size exceeded".',
      impact: 'Large orders fail to reach the vendor, so materials arrive late and jobs are delayed until purchasing notices and resends by hand.',
      reproduce: [
        'Log in as purchasing. Open a job with a long material order (many lines or images, so the PO PDF is 200 KB or more).',
        'Click Send PO to the vendor (e.g. orders@testsupply.example.test) and let the undo window run out.',
        'Open Sent Emails / the email queue: the PO email shows Failed or Retrying.',
        '(developer) The function log for sendPOEmail shows "Maximum call stack size exceeded" (RangeError).',
      ],
      register: ['NEW-SEND-2'],
      async run(t) {
        // sendPOEmail reads DOCRAPTOR_API_KEY once, when the lab first loads it (before any test can set a
        // placeholder key), so the attachment step cannot be reached through the function here. Instead the
        // exact conversion line is taken from the source and run on PDF-sized byte buffers.
        const at = t.findLines(SENDPO, /const pdfBase64 = btoa\(String\.fromCharCode/)[0];
        const src = at ? t.codeAt(SENDPO, at, at).text.trim() : '';
        const expr = (src.match(/=\s*(btoa\(.*\));\s*$/) || [])[1] || '';
        const convert = expr ? new Function('pdfBuffer', `return ${expr};`) : null;
        const tryKb = (kb) => {
          if (!convert) return { kb, ok: 'n/a', error: 'line not found' };
          try { const out = convert(new Uint8Array(kb * 1024).fill(0x41).buffer); return { kb, ok: 'yes', error: '', length: out.length }; } catch (e) { return { kb, ok: 'no', error: `${e.constructor.name}: ${e.message}` }; }
        };
        const rows = [20, 90, 200, 1024].map(tryKb);
        const big = rows.find((r) => r.kb === 1024);
        return t.result({
          result: !convert ? t.INFO : big.ok === 'no' ? t.YES : t.NO,
          steps: [
            'The line of sendPOEmail that turns the PO PDF into email-attachment text is read from the source.',
            'That exact expression is run on filler PDFs of 20 KB, 90 KB, 200 KB and 1 MB (the same JavaScript engine family Base44 uses).',
          ],
          expected: 'Every size converts, so every PO reaches the vendor with its PDF.',
          observed: `Line ${at}: "${src}". Results: ${rows.map((r) => `${r.kb} KB ${r.ok === 'yes' ? 'converted' : `failed (${r.error})`}`).join('; ')}. A failure here throws inside sendPOEmail before the email is handed to Resend, so the queued send ends failed or retrying.`,
          code: {
            says: 'The whole PDF is spread into one String.fromCharCode call. V8 (Deno and Node) refuses that many arguments, so a large PDF throws before the email is sent. The shared helper pdfEmail.ts converts in chunks, but sendPOEmail does not use it.',
            excerpts: [snip(t, SENDPO, /const pdfBase64 = btoa\(String\.fromCharCode/, 2, 1, 'Whole PDF in one call')],
          },
          table: { title: 'Conversion by PDF size', columns: [['kb', 'PDF size (KB)'], ['ok', 'Converted'], ['error', 'Error']], rows, highlight: ['ok'] },
          where: `${SENDPO}:${at}`,
          related: 'NEW-SEND-2',
          note: 'Lab limit: the full send could not be run because sendPOEmail reads the DocRaptor key only when first loaded. The conversion line is the code from the repo, run unchanged; the bytes are filler.',
        });
      },
    },
    {
      id: 'M23', area: 'Purchase orders', title: 'A material request for "2 boxes" is ordered as "2 Each", and a quantity of 0 becomes 1',
      plain: 'PMs ask purchasing for extra materials with a material request. The request form offers only the units Each, FT and SQFT, and the app changes any other unit (Box, Bag, Sheet, Roll) to Each, so "2 boxes" can only reach purchasing as 2 Each. A quantity of 0 becomes 1. The changed values go on the request and on the line added to the job’s material order.',
      why: 'Purchasing orders 2 single screws instead of 2 boxes, or buys an item the PM entered as 0.',
      see: 'Material requests list and the job\'s material order: "WOOD SCREWS 3 IN 500PC" shows 2 Each; "VAPOUR BARRIER 6 MIL" shows 1 Each.',
      impact: 'Wrong quantities reach the store order, so crews are short on site (boxes read as single items) or unneeded items are bought. Purchasing has to call the PM to find out what was meant.',
      reproduce: [
        'Log in as a PM and open a sold job in the PM workspace; click to request materials.',
        'The unit list offers only Each, FT and SQFT. Enter "WOOD SCREWS 3 IN 500PC" quantity 2 and "VAPOUR BARRIER 6 MIL" quantity 0, and send.',
        '(developer) To send unit Box or Roll as another screen might, call submitMaterialRequest as a PM: they are saved as Each.',
        'Open the material requests list and the job\'s material order: the screws show 2 Each and the vapour barrier 1 Each.',
      ],
      register: ['NEW-TST-5'],
      async run(t) {
        const q = await newQuote(t, { project_manager_email: PM, project_manager_name: 'Test PM' });
        const r = await t.callAs(PM, 'submitMaterialRequest', { quote_id: q.id, needed_by_date: dayFromToday(5), materials: [
          { material_name: 'WOOD SCREWS 3 IN 500PC', quantity: 2, qty_unit: 'Box' },
          { material_name: 'VAPOUR BARRIER 6 MIL', quantity: 0, qty_unit: 'Roll' },
        ] }, 'project_manager');
        const reqs = await t.all('MaterialRequest');
        const lines = (await t.all('MaterialLineItem')).filter((l) => l.quote_id === q.id);
        const rows = ['WOOD SCREWS 3 IN 500PC', 'VAPOUR BARRIER 6 MIL'].map((name, i) => {
          const rq = reqs.find((x) => x.material_name === name); const ln = lines.find((x) => x.material === name);
          return { name, sent: i ? '0 Roll' : '2 Box', request: rq ? `${rq.quantity} ${rq.qty_unit}` : '(none)', line: ln ? `${ln.quantity} ${ln.qty_unit}` : '(none)' };
        });
        const changed = rows.some((x) => x.request !== '(none)' && x.request !== x.sent);
        return t.result({
          result: r.status !== 200 && !reqs.length ? t.INFO : changed ? t.YES : t.NO,
          steps: [
            'A fake sold job with a PM.',
            'The PM raises a material request (submitMaterialRequest): screws 2 Box; vapour barrier 0 Roll.',
            'The stored requests and the lines added to the job\'s material order are read.',
          ],
          expected: 'Units are kept (or refused with a message), and a 0 quantity is refused or kept as 0.',
          observed: `HTTP ${r.status}. ${rows.map((x) => `${x.name}: sent ${x.sent}, request ${x.request}, order line ${x.line}`).join('; ')}.`,
          code: {
            says: 'Each request line is cleaned with quantity "Number(q) || 1" and unit "Each" unless it is Each, FT or SQFT. Nothing tells the PM. The request form itself offers only Each, FT and SQFT and also turns 0 into 1 before sending.',
            excerpts: [
              snip(t, REQ, /quantity: Number\(m\.quantity\) \|\| 1,/, 2, 2, 'Unit forced to Each, 0 to 1'),
              snip(t, 'src/components/quote/MaterialRequestDialog.jsx', /const QTY_UNITS = /, 0, 0, 'Request form: only three units'),
              snip(t, 'src/components/quote/MaterialRequestDialog.jsx', /quantity: Number\(r\.quantity\) \|\| 1/, 0, 0, 'Request form: 0 becomes 1'),
            ],
          },
          table: { title: 'Requested vs stored', columns: [['name', 'Material'], ['sent', 'Sent'], ['request', 'Request'], ['line', 'Order line']], rows, highlight: ['request', 'line'] },
          where: `${REQ}:${lineNo(t, REQ, /quantity: Number\(m\.quantity\) \|\| 1,/)}`,
          related: 'NEW-TST-5, PO05',
        });
      },
    },
  ],
};
