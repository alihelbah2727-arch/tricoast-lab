// Stage 7: Installation & Jobs — security review (2026-11-30). Holes found by the
// full-code security review that no earlier test covered. Merged into the Jobs
// stage (same key). Fake data only; markers are plain text, never real links.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const F = (n) => `base44/functions/${n}/entry.ts`;
const ASSIGN = F('notifyContractorJobAssigned');
const SCOPE = F('getInstallerScope');
const MAKE = F('createInstallerScopeLink');
const LINK_RULE = 'base44/entities/InstallerScopeLink.jsonc';

function snip(t, file, re, before, after, label) {
  const at = t.findLines(file, re)[0];
  if (!at) throw new Error(`code pattern ${re} not found in ${file}`);
  return t.codeAt(file, at - before, at + after, label);
}
const lineNo = (t, file, re) => t.findLines(file, re)[0] || '?';
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

/** Data rule checker (same as jobs-more.mjs): the lab does not enforce entity data rules, so the rule written in the .jsonc is judged. */
function entityRule(entity, op) {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), `../../../repo/base44/entities/${entity}.jsonc`);
  const j = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  return j.rls ? j.rls[op] : true;
}
function ruleAllows(rule, user, rec) {
  if (rule === true || rule == null) return true;
  if (rule === false) return false;
  return Object.entries(rule).every(([k, v]) => {
    if (k === '$or') return v.some((r) => ruleAllows(r, user, rec));
    if (k === '$and') return v.every((r) => ruleAllows(r, user, rec));
    if (k === 'user_condition') return Object.entries(v).every(([f, c]) => (c && typeof c === 'object' && c.$in ? c.$in.includes(user[f]) : user[f] === c));
    const want = String(v).replace('{{user.email}}', user.email).replace('{{user.id}}', user.id);
    const have = k.startsWith('data.') ? rec[k.slice(5)] : rec[k];
    if (typeof v === 'string' && /\{\{/.test(v)) return have != null && String(have).toLowerCase() === want.toLowerCase();
    throw new Error(`rule shape not understood: ${k}`);
  });
}

async function withResendKey(t, fn) {
  const env = t.platform.env;
  env.setSecret('RESEND_API_KEY', 'lab-placeholder-not-a-real-key');
  try { return await fn(); } finally { env.setSecret('RESEND_API_KEY', undefined); }
}
const fetchMark = (t) => t.platform.env.fetch.calls().length;
const resendSends = (t, n0) => t.platform.env.fetch.calls().slice(n0).filter((c) => /api\.resend\.com\/emails\/?$/.test(c.url) && c.method === 'POST').map((c) => c.json || {});

const SUB_A = 'TEST PLUMBING LTD';
const SUB_A_MAIL = 'office@testplumbing.example.test';
const SUB_B = 'TEST ELECTRIC CO';
const SUB_B_MAIL = 'office@testelectric.example.test';
const SUB_B_CONTACT = 'dispatch@testelectric.example.test';
const SUB_B_INSTALLER = 'crew2@testelectric.example.test';

const newSubs = async (t) => {
  await t.svc().Subcontractor.create({ name: SUB_A, email: SUB_A_MAIL, trade: 'Plumbing', is_active: true, onboarding_status: 'Active', installers: [{ name: 'SAM INSTALLER', email: 'sam@testplumbing.example.test', trade: 'Plumbing' }] });
  await t.svc().Subcontractor.create({ name: SUB_B, email: SUB_B_MAIL, trade: 'Electrical', is_active: true, onboarding_status: 'Active', contacts: [{ name: 'DISPATCH', email: SUB_B_CONTACT }], installers: [{ name: 'CREW TWO', email: SUB_B_INSTALLER, trade: 'Electrical' }] });
};
const newJob = (t, extra = {}) => t.svc().Quote.create({
  quote_number: 'Q-TEST-0790', customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', customer_phone: '+1(555)010-0790',
  customer_address: '790 EXAMPLE STREET', customer_city: 'Toronto', customer_postal_code: 'M0M 0M0', region: 'Ontario', store_number: '7001',
  sales_rep_email: 'rep1@example.com', sales_rep_name: 'Test Rep One', renovation_type: 'Bathroom', status: 'Sold', subtotal: 20000, tax_amount: 2600, total: 22600,
  trade_contractors: { Plumbing: SUB_A }, trade_start_dates: { Plumbing: day(14) }, ...extra,
});

export default {
  key: 'jobs',
  cases: [
    {
      id: 'JX01', area: 'Security', severity: 'Medium', appPath: '/my-jobs',
      title: 'Any login, including a subcontractor account, can send a “New Job Assignment” email to any subcontractor company, with any job’s customer and address',
      plain: 'The “New Job Assignment” email is meant to go out when the scheduler assigns a trade. The function that sends it only checks that the caller has a login. Anyone with a login to the app, whatever their role, including subcontractor accounts, can ask it to email any subcontractor company about any job, and put their own text in the trade name.',
      why: 'A subcontractor login can learn another job’s customer name and home address by sending this email to itself, and can send other companies official-looking job assignments from the company address. The reply also lists every email address on file for the company it named.',
      see: 'The subcontractor company’s inbox: “New Job Assignment — PAT EXAMPLE (…)” from the company address, for a job it was never assigned.',
      impact: 'Customer names and home addresses go to the wrong company; fake job assignments look real because they come from Tri Coast’s address; the subcontractor’s contact list is handed to whoever asked.',
      reproduce: [
        'Job Q-TEST-0790 (customer PAT EXAMPLE) has Plumbing assigned to TEST PLUMBING LTD.',
        '(developer) Log in as a subcontractor account and call notifyContractorJobAssigned with that job’s id, contractorName "TEST ELECTRIC CO" and a trade text of your choice.',
        'TEST ELECTRIC CO’s office, contact and installer addresses each get “New Job Assignment — PAT EXAMPLE”, and the reply lists those addresses.',
      ],
      register: [],
      async run(t) {
        await newSubs(t);
        const job = await newJob(t);
        await t.user(SUB_B_INSTALLER, 'subcontractor');
        const n0 = fetchMark(t);
        const TRADE = 'LAB-MARKER <b>unescaped</b>';
        const res = await withResendKey(t, () => t.callAs(SUB_B_INSTALLER, 'notifyContractorJobAssigned', { quoteId: job.id, trade: TRADE, startDate: day(20), contractorName: SUB_B }, 'subcontractor'));
        const sends = resendSends(t, n0);
        const noLogin = await withResendKey(t, () => t.call('notifyContractorJobAssigned', { quoteId: job.id, trade: 'Plumbing', contractorName: SUB_B }));
        const html = sends[0]?.html || '';
        const rows = sends.map((s) => ({ to: [].concat(s.to).join(', '), subject: s.subject, customer: /PAT EXAMPLE/.test(s.html || '') ? 'yes' : 'no', address: /790 EXAMPLE STREET/.test(s.html || '') ? 'yes' : 'no' }));
        const problem = res.status === 200 && sends.length > 0;
        return t.result({
          result: problem ? t.YES : t.NO,
          steps: [
            `Fake job Q-TEST-0790 for PAT EXAMPLE, Plumbing assigned to ${SUB_A}. ${SUB_B} is not on the job.`,
            `A subcontractor account of ${SUB_B} (${SUB_B_INSTALLER}) calls notifyContractorJobAssigned for that job, naming ${SUB_B} and a trade text "${TRADE}".`,
            'For comparison the same call is made with no login.',
          ],
          expected: 'Only scheduling or admin can trigger a job-assignment email, only for the company actually assigned to that trade on that job, and text from the request is escaped.',
          observed: `Subcontractor login: HTTP ${res.status}; ${sends.length} email(s) sent from the company address (${rows.map((r) => r.to).join('; ') || 'none'}), customer name in the email: ${rows[0]?.customer || 'n/a'}, home address: ${rows[0]?.address || 'n/a'}. Trade text reached the email unescaped: ${html.includes('<b>unescaped</b>') ? 'yes' : 'no'}. Reply lists the addresses: ${JSON.stringify(res.json?.sent_to || [])}. No login: HTTP ${noLogin.status}.`,
          code: {
            says: 'The function checks only that the caller is logged in, finds the subcontractor by the name in the request (not the one assigned on the job), emails every address on file for it with the job’s customer name and address, puts the trade text into the email as-is, and returns the address list.',
            excerpts: [
              snip(t, ASSIGN, /const user = await base44\.auth\.me\(\)/, 0, 4, 'Only a login is checked'),
              snip(t, ASSIGN, /const sub = allSubs\.find/, 1, 0, 'Company taken from the request'),
              snip(t, ASSIGN, /sent_to: emailList/, 2, 1, 'Addresses returned to the caller'),
            ],
          },
          table: { title: 'Emails sent', columns: [['to', 'To'], ['subject', 'Subject'], ['customer', 'Customer name'], ['address', 'Home address']], rows, highlight: ['address'] },
          where: `${ASSIGN}:${lineNo(t, ASSIGN, /const user = await base44\.auth\.me\(\)/)}`,
          related: 'Security review V-B-02; related J01 (honest scheduler path), J16.',
          note: 'Who: anyone with a login to the app, whatever their role, including subcontractor accounts. A no-login call is refused (the platform’s “must be logged in” error). The trade marker is plain text; it shows that any HTML or link would reach the email the same way.',
          evidence: { status: res.status, sent_to: res.json?.sent_to, emails: rows },
        });
      },
    },
    {
      id: 'JX02', area: 'Security', severity: 'Medium', appPath: '/my-jobs',
      title: 'A subcontractor account can make its own no-login link to any job’s customer details, skipping the “assigned company only” check',
      plain: 'Sharing a scope with an installer normally goes through a check that the subcontractor is the one assigned to that trade (test J10). But the link record itself can be created directly by any subcontractor account, for any job, with a code it chooses. The no-login scope page then shows that job’s customer name, address and phone.',
      why: 'J10 shows the share button is protected. This is a way around it: the data rule for scope links lets any subcontractor create one, so the protection only exists on the button, not on the data.',
      see: 'Open /installer-scope/<the chosen code> in a private window: the job’s scope with the customer’s name, address and phone, though this company was never on the job.',
      impact: 'Any subcontractor company with a login can get the name, home address and phone of any customer whose job id it knows, through a link that never expires (J11) and survives its account being removed.',
      reproduce: [
        'Job Q-TEST-0790 has Plumbing assigned to TEST PLUMBING LTD. TEST ELECTRIC CO is not on the job.',
        '(developer) Log in as a TEST ELECTRIC CO subcontractor account and create an Installer Scope Link record directly (not through the share button) for that job, with a code of your choice.',
        'Open /installer-scope/<that code> with no login: the customer’s name, address and phone show.',
      ],
      register: [],
      async run(t) {
        await newSubs(t);
        const job = await newJob(t);
        await t.svc().ServiceLineItem.create({ quote_id: job.id, line_item_name: 'Install vanity', trade: 'Plumbing', price: 1200 });
        const sub = await t.user(SUB_B_INSTALLER, 'subcontractor');
        // The proper route refuses this company (as J10 shows).
        const viaShare = await t.callAs(SUB_B_INSTALLER, 'createInstallerScopeLink', { quoteId: job.id, trade: 'Plumbing', installerName: 'CREW TWO' }, 'subcontractor');
        // The data rule for creating a link record.
        const token = 'lab' + 'f'.repeat(61);
        const rec = { token, quote_id: job.id, trade: 'Plumbing', pricing_options: ['no_pricing'], installer_name: 'CREW TWO', subcontractor_name: SUB_B };
        const ruleOk = ruleAllows(entityRule('InstallerScopeLink', 'create'), { id: sub.id, email: SUB_B_INSTALLER, role: 'subcontractor' }, rec);
        // Create it the way the subcontractor's own browser could (as that user, not through the function).
        let created = null, createErr = '';
        try { created = await t.platform.env.clientFor({ id: sub.id }).entities.InstallerScopeLink.create(rec); } catch (e) { createErr = e.message; }
        const open = await t.call('getInstallerScope', { token });
        const q = open.json?.quote || {};
        const shown = ['customer_name', 'customer_address', 'customer_city', 'customer_postal_code', 'customer_phone'].filter((k) => q[k]);
        const problem = ruleOk && open.status === 200 && shown.length > 0;
        return t.result({
          result: problem ? t.YES : t.NO,
          steps: [
            `Fake job Q-TEST-0790 for PAT EXAMPLE, Plumbing assigned to ${SUB_A}.`,
            `A ${SUB_B} subcontractor account tries the share button route (createInstallerScopeLink): refused, as J10 expects.`,
            'The same account creates the link record directly, as its own logged-in browser can, with a code it chose. The data rule for that record is checked (the lab does not enforce data rules, so the written rule is judged).',
            'The scope page is opened with that code and no login.',
          ],
          expected: 'Only the assigned company (through the share button) can make a link; a direct record from another company is refused by the data rule.',
          observed: `Share button route: HTTP ${viaShare.status} "${viaShare.json?.error || ''}". Data rule lets a subcontractor account create the record: ${ruleOk ? 'yes' : 'no'}${created ? ' (record created)' : createErr ? ` (create error: ${createErr})` : ''}. No-login scope page with the chosen code: HTTP ${open.status}; shows ${shown.length ? shown.map((k) => `${k} = ${q[k]}`).join(', ') : 'no customer details'}; ${open.json?.services?.length ?? 0} job line(s).`,
          code: {
            says: 'The create rule for scope links allows any subcontractor (or admin) login, with no check that it is assigned to the job. The scope page only checks that the code exists and is not revoked, then returns the customer’s name, address and phone.',
            excerpts: [
              snip(t, LINK_RULE, /"create": \{/, 0, 13, 'Who may create a link record'),
              snip(t, SCOPE, /const links = await svc\.entities\.InstallerScopeLink\.filter/, 0, 4, 'Scope page: code exists and not revoked is enough'),
              snip(t, MAKE, /if \(role !== 'admin'\) \{/, 0, 6, 'The assigned-company check lives only in the share function'),
            ],
          },
          where: `${LINK_RULE}:${lineNo(t, LINK_RULE, /"create": \{/)}`,
          related: 'Security review V-B-04 and V-E-04 (same hole); related J10, J11, J12, J16, S13.',
          note: 'Who: anyone with a subcontractor login. On live, Base44 enforces the data rule as written, and this rule allows it; confirm by checking the rule in the Base44 dashboard (Data → InstallerScopeLink → access rules).',
          evidence: { share_route: { status: viaShare.status, error: viaShare.json?.error }, rule_allows: ruleOk, page_status: open.status, shown },
        });
      },
    },
  ],
};
