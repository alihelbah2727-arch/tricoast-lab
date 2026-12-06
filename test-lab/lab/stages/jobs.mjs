// Stage 7: Installation & Jobs. Test cases run the app's real backend functions on
// fake data in the local test database. See lab/kit.mjs for the helpers.

const CRED = 'base44/functions/checkCredentialExpiry/entry.ts';
const BADGE = 'base44/functions/notifyBadgeExpiry/entry.ts';
const FIN = 'base44/functions/notifyFinanceOfNonCompliance/entry.ts';
const ASSIGN = 'base44/functions/notifyContractorJobAssigned/entry.ts';
const LINK = 'base44/functions/createInstallerScopeLink/entry.ts';
const SCOPE = 'base44/functions/getInstallerScope/entry.ts';
const WEEKLY = 'base44/functions/weeklyEscalationSummary/entry.ts';
const PMNOTE = 'base44/functions/notifyProjectManagerAssigned/entry.ts';
const SCHED = 'src/components/quote/ScheduleAllTradesDialog.jsx';
const BADGEUI = 'src/components/subcontractors/BulkBadgeUploadDialog.jsx';
const VIEW = 'src/lib/buildTradeScopeHtml.js';

const WF_CRED = 'Daily Credential Expiry Check';
const WF_BADGE = 'Daily Home Depot Badge Expiry Alerts';
const WF_FIN_CRED = 'Notify Finance - Credential Expired (6a284bb02fa4b512f083cc1a)';
const WF_FIN_INST = 'Notify Finance - Installer Restricted (6a284bb02fa4b512f083cc19)';
const WF_WEEKLY = 'Escalation Weekly Summary';
const WF_PM = 'Notify Project Manager on Assignment';

// ---- Small helpers for this stage (not in the kit) ----

/** Code excerpt located by a pattern (first match), `before`/`after` lines around it. */
function snip(t, file, re, before, after, label) {
  const at = t.findLines(file, re)[0];
  if (!at) throw new Error(`code pattern ${re} not found in ${file}`);
  return t.codeAt(file, at - before, at + after, label);
}
const lineNo = (t, file, re) => t.findLines(file, re)[0] || '?';

/** Date n days from today (local), as YYYY-MM-DD. Offsets are kept away from day boundaries. */
function day(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const toList = (v) => (Array.isArray(v) ? v : v ? String(v).split(',').map((s) => s.trim()) : []);
const mails = (list) => (list.length ? list.map((e) => `"${e.subject}" to ${toList(e.to).join(', ')}`).join('; ') : '(none)');

/**
 * The lab runs with no Resend key; on live the key exists. For one call we give
 * the functions a placeholder key. Sending stays blocked and recorded as usual.
 */
async function withResendKey(t, fn) {
  const env = t.platform.env;
  env.setSecret('RESEND_API_KEY', 'lab-placeholder-not-a-real-key');
  try { return await fn(); } finally { env.setSecret('RESEND_API_KEY', undefined); }
}

const SUB_A = 'TEST PLUMBING LTD';
const SUB_A_MAIL = 'office@testplumbing.example.test';
const INSTALLER = 'SAM INSTALLER';
const INSTALLER_MAIL = 'sam@testplumbing.example.test';

function newSub(t, extra = {}) {
  return t.svc().Subcontractor.create({
    name: SUB_A, email: SUB_A_MAIL, phone: '+1(555)010-0101', trade: 'Plumbing', is_active: true, onboarding_status: 'Active',
    installers: [{ name: INSTALLER, email: INSTALLER_MAIL, trade: 'Plumbing', phone: '+1(555)010-0102' }], ...extra,
  });
}

/** A sold fake job for PAT EXAMPLE with Plumbing assigned to TEST PLUMBING LTD. */
function newJob(t, extra = {}) {
  return t.svc().Quote.create({
    quote_number: 'Q-TEST-0701', customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', customer_phone: '+1(555)010-0001',
    customer_address: '1 EXAMPLE STREET', customer_city: 'Toronto', region: 'Ontario', store_number: '7001', sales_rep_email: 'rep1@example.com',
    sales_rep_name: 'Test Rep One', renovation_type: 'Bathroom', status: 'Sold', subtotal: 20000, tax_amount: 2600, total: 22600,
    trade_contractors: { Plumbing: SUB_A }, trade_start_dates: { Plumbing: day(14) }, ...extra,
  });
}

/** Staff who receive compliance alerts. */
async function complianceStaff(t) {
  await t.user('finance1@example.test', 'finance', { full_name: 'Test Finance' });
  await t.user('dataadmin1@example.test', 'data_admin', { full_name: 'Test Data Admin' });
}

const ADMIN = 'admin1@example.test';

export default {
  key: 'jobs', order: 7, name: 'Installation & Jobs',
  blurb: 'Sold jobs are booked with subcontractors and their installers. The app shares scope links with installers, tracks insurance, WSIB and Home Depot badge expiry, and alerts finance to hold payments for non-compliant contractors.',
  appPath: '/scheduling',
  cases: [
    // ------------------------------------------------------------------ compliance
    {
      id: 'J01', area: 'Contractor compliance', appPath: '/subcontractors',
      title: 'A subcontractor with expired WSIB and insurance gets no alert and is still sent a new job',
      plain: 'WSIB and liability insurance dates typed on the subcontractor\'s own form are never checked by the daily expiry check, and nothing stops the job from being assigned to them.',
      why: 'Sending an uninsured or uncovered crew into a customer\'s home exposes the company (and Home Depot) to liability and WSIB penalties.',
      see: 'Open Subcontractors, TEST PLUMBING LTD: WSIB and insurance show as expired, yet the job Q-TEST-0701 has it on Plumbing and no expiry alert went out.',
      impact: 'A subcontractor with expired WSIB and liability insurance gets no alert and can still be booked into customers\' homes, exposing Tri Coast and the customer to uninsured injury or damage.',
      reproduce: [
        'Log in as admin. Open Subcontractors, TEST PLUMBING LTD, and set WSIB and insurance expiry dates in the past on its own form.',
        '(developer) Run checkCredentialExpiry (the "Daily Credential Expiry Check").',
        'No expiry alert is sent.',
        'As a scheduler, assign TEST PLUMBING LTD to Plumbing on a sold job: nothing stops it.',
      ],
      register: ['NEW-DUP-7'],
      async run(t) {
        await complianceStaff(t);
        const sub = await newSub(t, { wsib_expiry: day(-10), liability_insurance_expiry: day(-5), compliance_status: 'Active' });
        const job = await newJob(t);
        const m = await t.mark();
        const check = await withResendKey(t, () => t.callAsService('checkCredentialExpiry', {}));
        const alertMails = (await t.since(m)).emails;
        const m2 = await t.mark();
        const assign = await withResendKey(t, () => t.callAs(ADMIN, 'notifyContractorJobAssigned', { quoteId: job.id, trade: 'Plumbing', startDate: day(14), contractorName: SUB_A }, 'admin'));
        const assignMails = (await t.since(m2)).emails;
        const toSub = assignMails.filter((e) => toList(e.to).some((x) => x.toLowerCase() === SUB_A_MAIL));
        const problem = alertMails.length === 0 && toSub.length > 0;
        return t.result({
          result: problem ? t.YES : t.NO,
          steps: [
            `Fake subcontractor ${SUB_A}: WSIB expired ${day(-10)}, liability insurance expired ${day(-5)} (saved on the subcontractor record, as the subcontractor form does). A finance and a data-admin user exist.`,
            `Scheduled run of "${WF_CRED}": checkCredentialExpiry called directly, as the automation service account.`,
            `Fake sold job Q-TEST-0701 for PAT EXAMPLE with Plumbing assigned to ${SUB_A}; an admin sends the assignment notice (notifyContractorJobAssigned, as Schedule All Trades does after booking).`,
          ],
          expected: 'The expired WSIB and insurance raise an alert, and the assignment is refused or at least flagged.',
          observed: `Daily check: HTTP ${check.status}, credentials checked ${check.json?.checked}, alerts ${check.json?.alertsSent}; emails: ${mails(alertMails)}. Assignment notice: HTTP ${assign.status} ${JSON.stringify(assign.json).slice(0, 160)}; emails: ${mails(assignMails)}.`,
          code: {
            says: 'The daily check only reads VendorCredential records, so dates kept on the Subcontractor record are never looked at. The assignment notice looks the subcontractor up by name and emails every address it finds; it never reads wsib_expiry, liability_insurance_expiry or compliance_status. Schedule All Trades only filters out inactive subcontractors.',
            excerpts: [
              snip(t, CRED, /VendorCredential\.list\('-expiry_date'/, 2, 3, 'Daily check reads VendorCredential only'),
              snip(t, ASSIGN, /Find the subcontractor by name/, 0, 11, 'Assignment notice: no compliance check'),
              snip(t, SCHED, /const activeContractors = contractors\.filter/, 0, 0, 'Booking list: only is_active is checked'),
            ],
          },
          table: {
            title: 'Subcontractor in the test database',
            columns: [['name', 'Subcontractor'], ['wsib_expiry', 'WSIB expiry'], ['liability_insurance_expiry', 'Insurance expiry'], ['compliance_status', 'Compliance status'], ['is_active', 'Active']],
            rows: [await t.get('Subcontractor', sub.id)],
            highlight: ['wsib_expiry', 'liability_insurance_expiry'],
          },
          where: `${CRED}:${lineNo(t, CRED, /VendorCredential\.list/)}; ${ASSIGN}:${lineNo(t, ASSIGN, /Find the subcontractor by name/)}; ${SCHED}:${lineNo(t, SCHED, /const activeContractors/)}`,
          related: 'NEW-DUP-7',
          evidence: { check: check.json, assign: assign.json },
        });
      },
    },
    {
      id: 'J02', area: 'Contractor compliance', appPath: '/subcontractors',
      title: 'A vendor\'s WSIB credential passes its expiry date: status set to Expired and finance told to hold payment',
      plain: 'The daily check finds a vendor credential that expired 3 days ago, changes it to Expired and emails finance and data admin. The "credential expired" automation then sends finance a payment-hold notice.',
      why: 'This is the path that should stop the company paying a contractor who is not covered.',
      see: 'Vendors: TEST ELECTRIC CO\'s WSIB/WCB credential shows Expired.',
      impact: 'If this regressed, a vendor working with expired WSIB would stay "Active" and finance would keep paying them. Here it works: status Expired and a payment-hold email to finance.',
      reproduce: [
        'Log in as admin. In Vendors, give TEST ELECTRIC CO a WSIB/WCB credential that expired 3 days ago, status Active.',
        '(developer) Run checkCredentialExpiry (the daily automation).',
        'Vendors: the credential shows Expired; finance has the expiry alert and the "Payment Hold" email.',
      ],
      register: [],
      async run(t) {
        await complianceStaff(t);
        const e = t.svc();
        const v = await e.Vendor.create({ name: 'TEST ELECTRIC CO', email: 'office@testelectric.example.test', trade: 'Electrical', is_active: true });
        const c = await e.VendorCredential.create({ owner_id: v.id, owner_type: 'vendor', owner_name: 'TEST ELECTRIC CO', credential_type: 'WSIB/WCB', expiry_date: day(-3), status: 'Active', alert_sent: false });
        const m = await t.mark();
        const check = await withResendKey(t, () => t.callAsService('checkCredentialExpiry', {}));
        const after = await t.get('VendorCredential', c.id);
        const checkMails = (await t.since(m)).emails;
        const wf = t.workflow(WF_FIN_CRED);
        // Condition: status is among the changed fields and is now "Expired". True here (Active -> Expired).
        const condOk = c.status !== after.status && after.status === 'Expired';
        const m2 = await t.mark();
        const f = condOk ? await withResendKey(t, () => t.fire(WF_FIN_CRED, { entity_id: c.id, data: after, old_data: c, type: 'update' })) : { runs: [] };
        const run = f.runs[0] || {};
        const finMails = (await t.since(m2)).emails;
        const ok = after.status === 'Expired' && checkMails.length > 0 && finMails.some((x) => toList(x.to).includes('finance1@example.test'));
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            `Fake vendor TEST ELECTRIC CO with a WSIB/WCB credential that expired ${day(-3)}, still marked Active. A finance and a data-admin user exist.`,
            `Scheduled run of "${WF_CRED}": checkCredentialExpiry called directly, as the automation service account.`,
            `The credential changed to "${after.status}", so "${wf.name}" applies (its condition: status changed to Expired) and is fired with no login, calling ${run.function_name || '(not fired)'}.`,
          ],
          expected: 'Status Expired, an expiry alert to finance and data admin, and a payment-hold email to finance.',
          observed: `Daily check: HTTP ${check.status}, expired ${check.json?.expired}; credential status now "${after.status}", alert_sent ${after.alert_sent}. Alert emails: ${mails(checkMails)}. Finance automation: HTTP ${run.status} ${JSON.stringify(run.json).slice(0, 140)}; emails: ${mails(finMails)}.`,
          code: {
            says: 'The check works out Expired / Expiring Soon / Active from the date, saves the new status, and emails data-admin and finance users. The finance function looks up the Vendor by the credential\'s owner_id and emails all finance users a payment-hold notice.',
            excerpts: [
              snip(t, CRED, /const newStatus = expiry < today/, 0, 12, 'Status from the date, then collect for the alert'),
              snip(t, FIN, /const isInstaller = data\.owner_type === 'installer'/, 0, 6, 'Finance alert: which record the credential belongs to'),
            ],
          },
          table: { title: 'Credential after the daily check', columns: [['owner_name', 'Owner'], ['credential_type', 'Credential'], ['expiry_date', 'Expiry'], ['status', 'Status'], ['alert_sent', 'Alert sent']], rows: [after], highlight: ['status'] },
          where: `${CRED}; ${FIN}; ${wf.file}`,
          related: 'No issue. (The email label for a just-expired credential is NEW-SEND-9; the test sender is A5.)',
          evidence: { check: check.json, finance: run.json },
        });
      },
    },
    {
      id: 'J03', area: 'Contractor compliance', appPath: '/subcontractors',
      title: 'A subcontractor\'s credential expires: the finance payment-hold notice is silently skipped',
      plain: 'Credentials can belong to a vendor, an installer or a subcontractor. The finance notice only knows vendors and installers, so for a subcontractor it looks in the wrong list, finds nothing and quietly stops.',
      why: 'Finance keeps paying a subcontractor whose insurance or WSIB has run out.',
      see: 'The subcontractor credential shows Expired, but no "Payment Hold" email exists for it.',
      impact: 'When a subcontractor\'s credential expires, finance is never told to hold payment, so an uninsured subcontractor keeps being paid and booked.',
      reproduce: [
        'Log in as admin. Give a subcontractor (not a vendor) a Liability Insurance credential that expired 3 days ago.',
        '(developer) Run checkCredentialExpiry; the credential changes to Expired and the finance automation runs.',
        'Check finance\'s inbox: no "Payment Hold" email for the subcontractor.',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        await complianceStaff(t);
        const e = t.svc();
        const sub = await newSub(t);
        const c = await e.VendorCredential.create({ owner_id: sub.id, owner_type: 'subcontractor', owner_name: SUB_A, credential_type: 'Liability Insurance', expiry_date: day(-3), status: 'Active', alert_sent: false });
        const m0 = await t.mark();
        await withResendKey(t, () => t.callAsService('checkCredentialExpiry', {}));
        const checkMails = (await t.since(m0)).emails;
        const after = await t.get('VendorCredential', c.id);
        const condOk = after.status === 'Expired';
        const m = await t.mark();
        const f = condOk ? await withResendKey(t, () => t.fire(WF_FIN_CRED, { entity_id: c.id, data: after, old_data: c, type: 'update' })) : { runs: [] };
        const run = f.runs[0] || {};
        const finMails = (await t.since(m)).emails;
        const problem = condOk && finMails.length === 0;
        return t.result({
          result: problem ? t.YES : t.NO,
          steps: [
            `Fake subcontractor ${SUB_A} with a Liability Insurance credential (owner type "subcontractor") that expired ${day(-3)}. A finance user exists.`,
            `Scheduled run of "${WF_CRED}" (service account): the credential becomes "${after.status}".`,
            `"${WF_FIN_CRED}" applies (status changed to Expired) and is fired with no login.`,
          ],
          expected: 'Finance gets the same payment-hold email as for a vendor (see J02).',
          observed: `Finance automation: HTTP ${run.status} ${JSON.stringify(run.json).slice(0, 160)}. Payment-hold emails: ${mails(finMails)}. (The daily expiry list itself did go out: ${mails(checkMails)}.)`,
          code: {
            says: 'Anything that is not owner_type "installer" is treated as a Vendor, so a subcontractor credential is looked up in the Vendor list by the subcontractor\'s id. Nothing is found and the function returns "skipped", which reads like a deleted record, not an error.',
            excerpts: [snip(t, FIN, /const isInstaller = data\.owner_type === 'installer'/, 0, 11, 'Subcontractor treated as Vendor, then skipped')],
          },
          table: { title: 'Credential', columns: [['owner_type', 'Owner type'], ['owner_name', 'Owner'], ['credential_type', 'Credential'], ['status', 'Status']], rows: [after], highlight: ['owner_type'] },
          where: `${FIN}:${lineNo(t, FIN, /const isInstaller/)}-${lineNo(t, FIN, /skipped: true/)}`,
          related: 'New. (Same area as NEW-DUP-7.)',
          evidence: { finance: run.json },
        });
      },
    },
    {
      id: 'J04', area: 'Contractor compliance', appPath: '/subcontractors',
      title: 'An installer is marked restricted: finance is never told',
      plain: 'When an installer is restricted (for example for expired WSIB), an automation is meant to tell finance to hold payments. The function it calls expects a credential, not an installer, so it finds nothing and stops.',
      why: 'The restriction is the company\'s main manual stop on a non-compliant installer; finance never hears about it.',
      see: 'Installer SAM INSTALLER shows Restricted; no "Payment Hold" email exists.',
      impact: 'When an installer is restricted (e.g. expired WSIB), finance is never told to hold payment, so work and payments continue for an installer who should not be on site.',
      reproduce: [
        'Log in as admin. Open an installer (SAM INSTALLER) and mark them Restricted.',
        'Wait for the "Notify Finance - Installer Restricted" automation.',
        'Check finance\'s inbox: no "Payment Hold" email.',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        await complianceStaff(t);
        const e = t.svc();
        const v = await e.Vendor.create({ name: SUB_A, email: SUB_A_MAIL, trade: 'Plumbing', is_active: true });
        const inst = await e.Installer.create({ vendor_id: v.id, name: INSTALLER, email: INSTALLER_MAIL, trade: 'Plumbing', is_active: true, is_restricted: false });
        const restricted = await e.Installer.update(inst.id, { is_restricted: true, restriction_reason: 'WSIB expired' });
        const wf = t.workflow(WF_FIN_INST);
        // Condition: is_restricted changed and is now true. True here.
        const m = await t.mark();
        const f = await withResendKey(t, () => t.fire(WF_FIN_INST, { entity_id: inst.id, data: restricted, old_data: inst, type: 'update' }));
        const run = f.runs[0] || {};
        const finMails = (await t.since(m)).emails;
        const problem = finMails.length === 0;
        return t.result({
          result: problem ? t.YES : t.NO,
          steps: [
            `Fake installer ${INSTALLER} (Installer record) is marked restricted, reason "WSIB expired". A finance user exists.`,
            `"${wf.name}" applies (is_restricted changed to true) and is fired with no login, calling ${run.function_name}.`,
          ],
          expected: 'Finance gets a payment-hold email naming the installer and the reason.',
          observed: `HTTP ${run.status} ${JSON.stringify(run.json).slice(0, 160)}. Emails: ${mails(finMails)}.`,
          code: {
            says: 'The function reads owner_type and owner_id, which exist on credentials but not on an Installer record. owner_type is empty, so it searches the Vendor list for an empty id, finds nothing, and returns "skipped". The restriction_reason line in the email is never reached.',
            excerpts: [snip(t, FIN, /const isInstaller = data\.owner_type === 'installer'/, 0, 11, 'Expects a credential, gets an installer')],
          },
          table: { title: 'Installer', columns: [['name', 'Installer'], ['is_restricted', 'Restricted'], ['restriction_reason', 'Reason'], ['owner_type', 'owner_type (read by the function)']], rows: [{ ...(await t.get('Installer', inst.id)), owner_type: '(not a field)' }], highlight: ['owner_type'] },
          where: `${FIN}:${lineNo(t, FIN, /const isInstaller/)}; ${wf.file}`,
          related: 'New.',
          evidence: { args_sent: run.args ? Object.keys(run.args) : null, finance: run.json },
        });
      },
    },
    {
      id: 'J05', area: 'Expiry alerts', appPath: '/subcontractors',
      title: 'A credential alerted once as "expiring" is never alerted again, not when it expires and not after renewal',
      plain: 'The daily check sets "alert sent" the first time it emails about a credential and never clears it. The later "now expired" alert and any alert for the renewed document never go out.',
      why: 'The most urgent alert (coverage has actually lapsed) is the one that is skipped, and every renewed credential is silent forever after.',
      see: 'The credential shows Expired with alert_sent still on from the earlier "expiring" email.',
      impact: 'After one "expiring" email, finance and data admin never hear about that credential again: not when it actually expires, not when the renewed document comes due. Uninsured contractors go unnoticed.',
      reproduce: [
        '(developer) Give a vendor credential an expiry date 20 days ahead; run checkCredentialExpiry: an "expiring" alert is sent and alert_sent turns on.',
        '(developer) Move the expiry date into the past and run it again: status Expired, no email.',
        '(developer) Renew it (expiry 20 days ahead again) and run it: no email; alert_sent stays on.',
      ],
      register: ['A5'],
      async run(t) {
        await complianceStaff(t);
        const e = t.svc();
        const v = await e.Vendor.create({ name: 'TEST ELECTRIC CO', email: 'office@testelectric.example.test', trade: 'Electrical', is_active: true });
        const c = await e.VendorCredential.create({ owner_id: v.id, owner_type: 'vendor', owner_name: 'TEST ELECTRIC CO', credential_type: 'Liability Insurance', expiry_date: day(20), status: 'Active', alert_sent: false });
        const run = async () => { const m = await t.mark(); const r = await withResendKey(t, () => t.callAsService('checkCredentialExpiry', {})); return { r, mails: (await t.since(m)).emails, cred: await t.get('VendorCredential', c.id) }; };
        const r1 = await run();
        await t.setFields('VendorCredential', c.id, { expiry_date: day(-3) });
        const r2 = await run();
        await t.setFields('VendorCredential', c.id, { expiry_date: day(25) });
        const r3 = await run();
        const problem = r1.mails.length > 0 && r2.mails.length === 0;
        const row = (label, x) => ({ step: label, expiry_date: x.cred.expiry_date, status: x.cred.status, alert_sent: x.cred.alert_sent, emails: x.mails.length });
        return t.result({
          result: problem ? t.YES : t.NO,
          steps: [
            `Fake vendor credential (Liability Insurance) expiring ${day(20)}. Scheduled run of "${WF_CRED}" (service account).`,
            `To stand in for time passing, the expiry date is moved to ${day(-3)} (same as the clock passing the date). Scheduled run again.`,
            `The vendor renews: expiry moved to ${day(25)} (a short renewal, inside the alert window). Scheduled run again.`,
          ],
          expected: 'Run 1 sends an "expiring" alert; run 2 sends an "EXPIRED" alert; run 3 alerts about the renewed document coming due.',
          observed: `Run 1: status "${r1.cred.status}", emails ${r1.mails.length}. Run 2: status "${r2.cred.status}", emails ${r2.mails.length}. Run 3: status "${r3.cred.status}", emails ${r3.mails.length}. alert_sent stays ${r3.cred.alert_sent}.`,
          code: {
            says: 'A credential is only collected for the email when alert_sent is false, and after any email every collected credential gets alert_sent = true. Nothing in the app sets it back to false when the status changes or the date is renewed.',
            excerpts: [
              snip(t, CRED, /if \(newStatus === 'Expiring Soon' && !cred\.alert_sent\)/, 0, 4, 'Only credentials never alerted before'),
              snip(t, CRED, /\/\/ Mark alerts as sent/, 0, 3, 'Flag set once, never cleared'),
            ],
          },
          table: { title: 'The credential after each daily run', columns: [['step', 'Run'], ['expiry_date', 'Expiry'], ['status', 'Status'], ['alert_sent', 'alert_sent'], ['emails', 'Emails sent']], rows: [row('1: expiring in 20 days', r1), row('2: expired 3 days ago', r2), row('3: renewed to 25 days', r3)], highlight: ['emails', 'alert_sent'] },
          where: `${CRED}:${lineNo(t, CRED, /!cred\.alert_sent\)/)}, ${lineNo(t, CRED, /Mark alerts as sent/)}`,
          related: 'NEW-SEND-9; A5 (alerts never sent again)',
        });
      },
    },
    {
      id: 'J06', area: 'Expiry alerts', appPath: '/subcontractors',
      title: 'The "expiring soon" window is 30 days, the automation says 7',
      plain: 'The daily check marks a credential "Expiring Soon" 30 days before it runs out. The automation’s own description says 7 days.',
      why: 'The owner should pick one window so staff know how much notice they get; today the description and what actually runs disagree.',
      see: 'A credential expiring in 20 days shows "Expiring Soon".',
      impact: 'If the window changed silently, credentials could be flagged too late to renew. Today it is 30 days, which is safe; only the automation’s description (7 days) is wrong.',
      reproduce: [
        '(developer) Give a vendor credential an expiry date 20 days ahead, status Active.',
        '(developer) Run checkCredentialExpiry.',
        'Log in as admin, Vendors: the credential shows "Expiring Soon".',
      ],
      register: [],
      async run(t) {
        await complianceStaff(t);
        const e = t.svc();
        const v = await e.Vendor.create({ name: 'TEST ELECTRIC CO', trade: 'Electrical', is_active: true });
        const near = await e.VendorCredential.create({ owner_id: v.id, owner_type: 'vendor', owner_name: 'TEST ELECTRIC CO', credential_type: 'WSIB/WCB', expiry_date: day(20), status: 'Active' });
        const far = await e.VendorCredential.create({ owner_id: v.id, owner_type: 'vendor', owner_name: 'TEST ELECTRIC CO', credential_type: 'Liability Insurance', expiry_date: day(45), status: 'Active' });
        const r = await withResendKey(t, () => t.callAsService('checkCredentialExpiry', {}));
        const a = await t.get('VendorCredential', near.id); const b = await t.get('VendorCredential', far.id);
        const wf = t.workflow(WF_CRED);
        return t.result({
          result: a.status === 'Expiring Soon' && b.status === 'Active' ? t.CONFIRM : t.INFO,
          steps: [`Two fake vendor credentials: WSIB expiring ${day(20)}, insurance expiring ${day(45)}.`, `Scheduled run of "${wf.name}" (service account).`],
          expected: `Owner decides the warning window. Automation description: "${wf.description}"`,
          observed: `WSIB (20 days out): "${a.status}". Insurance (45 days out): "${b.status}". Alerts sent: ${r.json?.alertsSent}.`,
          code: { says: 'The cut-off adds 30 days to today, in a variable named tenDaysFromNow. The email label says "≤30 days".', excerpts: [snip(t, CRED, /const tenDaysFromNow = new Date\(today\)/, 0, 1, '30 days, named ten')] },
          table: { title: 'Credentials after the run', columns: [['credential_type', 'Credential'], ['expiry_date', 'Expiry'], ['status', 'Status']], rows: [a, b], highlight: ['status'] },
          where: `${CRED}:${lineNo(t, CRED, /tenDaysFromNow\.setDate/)}; ${wf.file}`,
          related: 'No issue.',
        });
      },
    },
    {
      id: 'J07', area: 'Home Depot badges', appPath: '/subcontractors',
      title: 'Home Depot badges saved through the app never trigger the badge expiry alert',
      plain: 'The badge upload saves each installer’s badge date on the installer, and the compliance tracker shows the subcontractor’s badge list. The daily badge alert looks in two other places that no screen fills in, so it finds no badges at all.',
      why: 'An installer can arrive at a Home Depot customer\'s home with an expired badge, with no warning to staff.',
      see: 'Subcontractors: the compliance tracker shows SAM INSTALLER\'s badge expiring within 30 days, but no badge email exists.',
      impact: 'Home Depot badges entered through the app never trigger the badge expiry alert, so installers can arrive at Home Depot jobs with an expired badge and be turned away.',
      reproduce: [
        'Log in as admin. In Subcontractors, add a Home Depot badge for SAM INSTALLER expiring in 20 days (or bulk-upload badges).',
        '(developer) Run notifyBadgeExpiry (the "Daily Home Depot Badge Expiry Alerts" automation) as an admin.',
        'The compliance tracker shows the badge expiring, but no badge email is sent.',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        const e = t.svc();
        const v = await e.Vendor.create({ name: SUB_A, email: SUB_A_MAIL, trade: 'Plumbing', is_active: true });
        await e.Installer.create({ vendor_id: v.id, name: INSTALLER, email: INSTALLER_MAIL, trade: 'Plumbing', is_active: true, home_depot_badge_expiry: day(10), home_depot_badges: [{ installer_name: INSTALLER, badge_number: 'HD-TEST-1', expiry_date: day(10) }] });
        const sub = await newSub(t, { home_depot_badges: [{ installer_name: INSTALLER, badge_number: 'HD-TEST-1', expiry_date: day(10) }] });
        const m = await t.mark();
        const r = await t.callAs(ADMIN, 'notifyBadgeExpiry', {}, 'admin');
        const sent = (await t.since(m)).emails;
        const problem = r.status === 200 && (r.json?.alerts_sent ?? 0) === 0;
        return t.result({
          result: problem ? t.YES : t.NO,
          steps: [
            `Fake installer ${INSTALLER}: Home Depot badge expires ${day(10)}, saved on the Installer record (as the badge upload does) and in ${SUB_A}'s badge list (as the compliance tracker reads).`,
            `"${WF_BADGE}" run: notifyBadgeExpiry called as an admin (see J09 for which account the schedule uses).`,
          ],
          expected: 'A badge-expiring email to the subcontractor and a daily summary to staff.',
          observed: `HTTP ${r.status}: ${r.json?.message}; alerts_sent ${r.json?.alerts_sent}. Emails: ${mails(sent)}.`,
          code: {
            says: 'The function reads only Subcontractor.home_depot_badge_expiry and each entry of Subcontractor.installers[].home_depot_badge_expiry. Neither field is in the Subcontractor schema. The badge upload writes the Installer record, and the compliance tracker reads Subcontractor.home_depot_badges, neither of which this function opens.',
            excerpts: [
              snip(t, BADGE, /\/\/ Check subcontractor Home Depot badges/, 0, 3, 'Fields the alert reads'),
              snip(t, BADGE, /\/\/ Check installer Home Depot badges/, 0, 2, ''),
              snip(t, BADGEUI, /await base44\.entities\.Installer\.update\(inst\.id, update\)/, 7, 0, 'Where the badge upload saves the date'),
            ],
          },
          table: { title: 'Where the badge date is stored', columns: [['record', 'Record'], ['field', 'Field'], ['value', 'Expiry'], ['read', 'Read by the alert?']], rows: [
            { record: `Installer ${INSTALLER}`, field: 'home_depot_badge_expiry', value: day(10), read: 'No' },
            { record: `Subcontractor ${SUB_A}`, field: 'home_depot_badges[0].expiry_date', value: (await t.get('Subcontractor', sub.id)).home_depot_badges?.[0]?.expiry_date, read: 'No' },
          ], highlight: ['read'] },
          where: `${BADGE}:${lineNo(t, BADGE, /Check subcontractor Home Depot badges/)}-${lineNo(t, BADGE, /Check installer Home Depot badges/) + 2}; ${BADGEUI}:${lineNo(t, BADGEUI, /home_depot_badge_expiry = badges\[0\]/)}`,
          related: 'New. (Related: NEW-DUP-7, compliance kept in several places.)',
          evidence: r.json,
        });
      },
    },
    {
      id: 'J08', area: 'Home Depot badges', appPath: '/subcontractors',
      title: 'An already-expired Home Depot badge is never alerted, and the staff summary goes to made-up addresses',
      plain: 'Where the alert can see a badge date (see J07), a badge expiring in 10 days is alerted, but one that expired 2 days ago is skipped. The staff summary goes to admin@, finance@ and dataadmin@tricoast.com, three addresses written into the code, not to the staff set up in the app.',
      why: 'Expired badges are the urgent case. And if nobody reads those three fixed inboxes, staff never see the summary.',
      see: 'The outbox shows one badge email for the 10-day badge, none for the expired one, and the summary addressed to @tricoast.com.',
      impact: 'Already-expired badges are never alerted, so installers keep working with expired badges, and the staff summary goes to fixed tricoast.com addresses instead of the staff users in the app (whether staff read those inboxes needs a live check).',
      reproduce: [
        '(developer) Give one installer badge an expiry 10 days ahead and another 2 days ago, in the field the badge alert reads.',
        '(developer) Run notifyBadgeExpiry as an admin.',
        'Check the sent emails: one alert for the 10-day badge, none for the expired one, and the summary addressed to admin@, finance@ and dataadmin@tricoast.com.',
      ],
      register: ['A5'],
      async run(t) {
        const e = t.svc();
        const soon = await e.Subcontractor.create({ name: SUB_A, email: SUB_A_MAIL, is_active: true });
        const gone = await e.Subcontractor.create({ name: 'TEST TILE LTD', email: 'office@testtile.example.test', is_active: true });
        // The alert reads a field the schema does not have, so it is written straight into the record.
        await t.setFields('Subcontractor', soon.id, { home_depot_badge_expiry: day(10) });
        await t.setFields('Subcontractor', gone.id, { home_depot_badge_expiry: day(-2) });
        const m = await t.mark();
        const r = await t.callAs(ADMIN, 'notifyBadgeExpiry', {}, 'admin');
        const sent = (await t.since(m)).emails;
        const toGone = sent.filter((x) => toList(x.to).includes('office@testtile.example.test'));
        const toSoon = sent.filter((x) => toList(x.to).includes(SUB_A_MAIL));
        const summary = sent.find((x) => /Summary/.test(x.subject || ''));
        const problem = toSoon.length > 0 && toGone.length === 0;
        return t.result({
          result: problem ? t.YES : t.NO,
          steps: [
            `Two fake subcontractors with the badge date in the field the alert reads: ${SUB_A} badge ${day(10)}, TEST TILE LTD badge ${day(-2)} (expired).`,
            `"${WF_BADGE}" run: notifyBadgeExpiry called as an admin.`,
          ],
          expected: 'Both badges alerted (the expired one most urgently), summary to real staff users.',
          observed: `alerts_sent ${r.json?.alerts_sent} (${(r.json?.alerts || []).map((a) => `${a.name}: ${a.days_until_expiry} days`).join(', ')}). Emails: ${mails(sent)}. Summary recipients: ${summary ? toList(summary.to).join(', ') : '(none)'}.`,
          code: {
            says: 'A badge is alerted only while days-until-expiry is between 0 and 30, so a lapsed badge drops out. There is no "already alerted" flag, so the same badge is emailed every day for 30 days. The summary recipients are fixed strings, not staff users.',
            excerpts: [
              snip(t, BADGE, /if \(daysUntilExpiry <= 30 && daysUntilExpiry >= 0\)/, 2, 1, '0 to 30 days only'),
              snip(t, BADGE, /const adminEmails = \[/, 0, 0, 'Fixed summary recipients'),
            ],
          },
          table: { title: 'Badges and what was sent', columns: [['name', 'Subcontractor'], ['badge', 'Badge expiry'], ['emailed', 'Badge email']], rows: [{ name: SUB_A, badge: day(10), emailed: toSoon.length ? 'Yes' : 'No' }, { name: 'TEST TILE LTD', badge: `${day(-2)} (expired)`, emailed: toGone.length ? 'Yes' : 'No' }], highlight: ['emailed'] },
          where: `${BADGE}:${lineNo(t, BADGE, /daysUntilExpiry >= 0/)}, ${lineNo(t, BADGE, /const adminEmails/)}`,
          related: 'A5 (badge alerts to @tricoast.com); expired-badge gap is New.',
          evidence: r.json,
        });
      },
    },
    {
      id: 'J09', area: 'Scheduled runs',
      title: 'The daily badge alert and the weekly escalation summary only run for an admin login',
      plain: 'Two scheduled automations call functions that refuse every login except an admin. The project-manager assignment notice accepts any login, whatever its role (the automation account is enough). Whether Base44 runs scheduled automations as an admin decides whether the first two work at all.',
      why: 'If the automation account is not treated as an admin, badge alerts and the Monday escalation report have never gone out.',
      see: 'In Base44, check the run history of the two scheduled automations for 403 responses.',
      impact: 'If Base44 does not run scheduled automations as an admin, the daily badge alert and the weekly escalation summary never run, and no staff member notices because the error is shown to no one.',
      reproduce: [
        '(developer) Open the Base44 dashboard, Workflows, "Daily Home Depot Badge Expiry Alerts" and "Escalation Weekly Summary".',
        '(developer) Look at their run history for 403 answers.',
        '(developer) Or call notifyBadgeExpiry and weeklyEscalationSummary as a non-admin login: both refuse.',
      ],
      register: ['A2'],
      async run(t) {
        const job = await newJob(t, { project_manager_email: 'pm1@example.test', project_manager_name: 'Test PM' });
        const badgeNo = await t.call('notifyBadgeExpiry', {});
        const badgeSvc = await t.callAsService('notifyBadgeExpiry', {});
        const weeklySvc = await t.callAsService('weeklyEscalationSummary', {});
        const pm = t.workflow(WF_PM);
        // Condition: project_manager_email went from empty to a value. True here.
        const pmNo = await t.fire(WF_PM, { entity_id: job.id, data: job, old_data: { ...job, project_manager_email: '' }, type: 'update' });
        const pmSvc = await t.fire(WF_PM, { entity_id: job.id, data: job, old_data: { ...job, project_manager_email: '' }, type: 'update', as: 'service' });
        const s = (x) => `HTTP ${x.status} ${JSON.stringify(x.json).slice(0, 90)}`;
        const rows = [
          { wf: WF_BADGE, fn: 'notifyBadgeExpiry', none: s(badgeNo), svc: s(badgeSvc) },
          { wf: WF_WEEKLY, fn: 'weeklyEscalationSummary', none: '(not run)', svc: s(weeklySvc) },
          { wf: pm.name, fn: 'notifyProjectManagerAssigned', none: s(pmNo.runs[0] || {}), svc: s(pmSvc.runs[0] || {}) },
        ];
        return t.result({
          result: t.LIVE,
          steps: [
            `"${WF_BADGE}" and "${WF_WEEKLY}" are scheduled; their functions are called with no login and as the lab automation account (role "service", not admin).`,
            `"${pm.name}" is fired for a fake job whose project manager was just set to pm1@example.test (condition applies), with no login and as the automation account.`,
          ],
          expected: 'Each automation runs and sends its email.',
          observed: rows.map((r) => `${r.fn}: no login ${r.none}; automation account ${r.svc}.`).join(' '),
          code: {
            says: 'notifyBadgeExpiry and weeklyEscalationSummary stop unless the caller is an admin user. notifyProjectManagerAssigned stops unless someone is signed in. Which identity Base44 gives a scheduled or entity automation is not known locally.',
            excerpts: [
              snip(t, BADGE, /if \(!user \|\| user\.role !== 'admin'\)/, 1, 2, 'Badge alert: admin only'),
              snip(t, WEEKLY, /if \(user\.role !== 'admin'\) return/, 1, 0, 'Weekly summary: admin only'),
              snip(t, PMNOTE, /const user = await base44\.auth\.me\(\)/, 0, 1, 'PM notice: needs a login'),
            ],
          },
          table: { title: 'Result by caller', columns: [['fn', 'Function'], ['none', 'No login'], ['svc', 'Automation account']], rows, highlight: ['none', 'svc'] },
          where: `${BADGE}:${lineNo(t, BADGE, /user\.role !== 'admin'/)}; ${WEEKLY}:${lineNo(t, WEEKLY, /user\.role !== 'admin'/)}; ${PMNOTE}:${lineNo(t, PMNOTE, /auth\.me\(\)/)}`,
          related: 'New.',
          note: 'Locally the weekly summary would also stop at the missing DocRaptor key and the blocked PDF service; only the sign-in check is tested here.',
        });
      },
    },
    // ------------------------------------------------------------------ scope links
    {
      id: 'J10', area: 'Installer scope links', appPath: '/my-jobs',
      title: 'Only the assigned subcontractor can share a scope link, and the link cannot be guessed',
      plain: 'A subcontractor shares the trade\'s scope of work with one of its installers as a no-login link. The app checks the company is the one assigned to that trade and the installer is on its list; the link is a long random code.',
      why: 'The link opens a customer\'s name and address with no login, so only the assigned subcontractor should be able to make one.',
      see: 'My Jobs as the subcontractor: sharing works for SAM INSTALLER only.',
      impact: 'If this regressed, any subcontractor could share another company\'s scope (customer name, address, phone) or links could be guessed. Here only the assigned company can share, and only with its own installers.',
      reproduce: [
        'Log in as the subcontractor assigned to Plumbing on a job. Open My Jobs and share the Plumbing scope with SAM INSTALLER: a link is made.',
        'Try to share it with an installer not on the company’s installer list: refused.',
        'Log in as another subcontractor and try to share the same job\'s scope: refused.',
      ],
      register: [],
      async run(t) {
        await newSub(t);
        await t.svc().Subcontractor.create({ name: 'OTHER PLUMBING LTD', email: 'office@otherplumbing.example.test', is_active: true, installers: [{ name: 'OTHER INSTALLER' }] });
        const job = await newJob(t);
        const ok = await t.callAs(SUB_A_MAIL, 'createInstallerScopeLink', { quoteId: job.id, trade: 'Plumbing', installerName: INSTALLER, pricingOptions: ['no_pricing'] }, 'subcontractor');
        const other = await t.callAs('office@otherplumbing.example.test', 'createInstallerScopeLink', { quoteId: job.id, trade: 'Plumbing', installerName: 'OTHER INSTALLER' }, 'subcontractor');
        const stranger = await t.callAs(SUB_A_MAIL, 'createInstallerScopeLink', { quoteId: job.id, trade: 'Plumbing', installerName: 'NOT ON LIST' }, 'subcontractor');
        const rep = await t.callAs('rep1@example.com', 'createInstallerScopeLink', { quoteId: job.id, trade: 'Plumbing', installerName: INSTALLER }, 'user');
        const guess = await t.call('getInstallerScope', { token: '0'.repeat(64) });
        const token = ok.json?.token || '';
        const good = ok.status === 200 && /^[0-9a-f]{64}$/.test(token) && other.status === 403 && stranger.status === 400 && rep.status === 403 && guess.status === 404;
        const rows = [
          { who: `${SUB_A} for ${INSTALLER}`, res: `HTTP ${ok.status}`, msg: ok.json?.error || `token ${token.length} chars` },
          { who: 'OTHER PLUMBING LTD (not assigned)', res: `HTTP ${other.status}`, msg: other.json?.error },
          { who: `${SUB_A} for an installer not on its list`, res: `HTTP ${stranger.status}`, msg: stranger.json?.error },
          { who: 'Sales rep rep1', res: `HTTP ${rep.status}`, msg: rep.json?.error },
          { who: 'No login, made-up token', res: `HTTP ${guess.status}`, msg: guess.json?.error },
        ];
        return t.result({
          result: good ? t.NO : t.YES,
          steps: ['Fake job Q-TEST-0701 with Plumbing assigned to TEST PLUMBING LTD; a second company OTHER PLUMBING LTD exists.', 'Each caller in the table tries to create a link (createInstallerScopeLink); then a made-up token is tried on getInstallerScope with no login, as anyone on the internet who knows the app’s address could.'],
          expected: 'Only the assigned company, for its own installer, gets a link; the token is long and random; a guessed token is refused.',
          observed: rows.map((r) => `${r.who}: ${r.res} ${r.msg || ''}`).join('. '),
          code: {
            says: 'Only subcontractor or admin logins pass; the signed-in company must match the name assigned to the trade and the installer must be on its roster. The token is two random UUIDs joined (64 hex characters, 244 random bits).',
            excerpts: [snip(t, LINK, /if \(role !== 'admin'\) \{/, 0, 12, 'Assigned company and roster checks'), snip(t, LINK, /const token = /, 0, 0, 'Random token')],
          },
          table: { title: 'Who can create a link', columns: [['who', 'Caller'], ['res', 'Result'], ['msg', 'Message']], rows, highlight: ['res'] },
          where: `${LINK}:${lineNo(t, LINK, /if \(role !== 'admin'\) \{/)}-${lineNo(t, LINK, /const token = /)}`,
          related: 'No issue.',
        });
      },
    },
    {
      id: 'J11', area: 'Installer scope links', appPath: '/my-jobs',
      title: 'A scope link keeps working forever, even after the trade is given to another company',
      plain: 'Scope links have no end date. A link made a year ago still opens the customer\'s name, address and phone after the job\'s plumbing was moved to a different subcontractor and the original company was deactivated.',
      why: 'An installer from a company the job was taken away from (or no longer works with Tri Coast) keeps the customer\'s home address and the scope.',
      see: 'Open the old scope link the installer was sent (it starts with /installer-scope/): the scope, customer name, address and phone still show.',
      impact: 'A scope link never expires: an installer who left, or a company taken off the job, can still open the customer\'s name, address and phone a year later (privacy).',
      reproduce: [
        'Log in as the assigned subcontractor and share a scope link with an installer; copy the link.',
        'Log in as admin: give the trade to another subcontractor and deactivate the first company.',
        'Open the old /installer-scope/<token> link in a private window: the scope and customer details still show.',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        const sub = await newSub(t);
        await t.svc().Subcontractor.create({ name: 'OTHER PLUMBING LTD', email: 'office@otherplumbing.example.test', is_active: true });
        const job = await newJob(t);
        const made = await t.callAs(SUB_A_MAIL, 'createInstallerScopeLink', { quoteId: job.id, trade: 'Plumbing', installerName: INSTALLER }, 'subcontractor');
        const link = (await t.all('InstallerScopeLink'))[0];
        await t.setFields('InstallerScopeLink', link.id, { created_date: new Date(Date.now() - 400 * 864e5).toISOString() });
        await t.svc().Quote.update(job.id, { trade_contractors: { Plumbing: 'OTHER PLUMBING LTD' } });
        await t.svc().Subcontractor.update(sub.id, { is_active: false });
        const open = await t.call('getInstallerScope', { token: made.json?.token });
        const after = await t.get('InstallerScopeLink', link.id);
        const problem = open.status === 200;
        return t.result({
          result: problem ? t.YES : t.NO,
          steps: [
            `${SUB_A} shares a Plumbing scope link for job Q-TEST-0701 with ${INSTALLER}; the link is back-dated to 400 days ago.`,
            'Plumbing on the job is reassigned to OTHER PLUMBING LTD, and TEST PLUMBING LTD is deactivated.',
            'The installer opens the old link with no login (getInstallerScope).',
          ],
          expected: 'The link stops working once the company is no longer on the trade (or after a set time).',
          observed: `HTTP ${open.status}. Shows customer "${open.json?.quote?.customer_name}", address "${open.json?.quote?.customer_address}", phone "${open.json?.quote?.customer_phone}", subcontractor "${open.json?.subcontractor_name}", issued ${String(open.json?.issued_at).slice(0, 10)}. View count now ${after.view_count}.`,
          code: {
            says: 'The only refusal is a missing or revoked link. It never compares the link\'s company with the job\'s current trade assignment, checks the company is still active, or looks at the link\'s age. Revoking is manual.',
            excerpts: [snip(t, SCOPE, /const link = \(links \|\| \[\]\)\[0\]/, 0, 6, 'Only "revoked" is checked')],
          },
          table: { title: 'The old link', columns: [['subcontractor_name', 'Issued by'], ['created_date', 'Issued'], ['revoked', 'Revoked'], ['view_count', 'Views'], ['now_assigned', 'Plumbing now assigned to']], rows: [{ ...after, now_assigned: 'OTHER PLUMBING LTD' }], highlight: ['created_date', 'now_assigned'] },
          where: `${SCOPE}:${lineNo(t, SCOPE, /if \(!link \|\| link\.revoked\)/)}`,
          related: 'New.',
        });
      },
    },
    {
      id: 'J12', area: 'Installer scope links', appPath: '/my-jobs',
      title: 'The scope link sends every line of the job, hidden lines and prices included, to the installer\'s browser',
      plain: 'The page hides other trades, hidden lines and prices when it draws the document. But the data behind the link already contains every line on the job with its price, readable by anyone who has the link (no login needed) and looks at what the browser received.',
      why: 'Lines hidden from subcontractors and what Tri Coast charges the customer are meant to stay internal; the installer has the link with no login.',
      see: 'The scope page itself looks right. Open the browser’s developer tools (Network tab) while it loads: the data it received lists every line of the job with its price.',
      impact: 'Anyone who has an installer link (no login needed) can see every line of the job, including other trades, lines hidden from subcontractors and prices, by looking at what the browser received. Pricing and margins leak to installers.',
      reproduce: [
        'Log in as the assigned subcontractor and share a scope link with an installer.',
        'Open the link in a browser with developer tools open (Network tab).',
        'The page shows only the trade\'s visible lines, but the getInstallerScope response contains every line with prices.',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        await newSub(t);
        const job = await newJob(t);
        const e = t.svc();
        await e.ServiceLineItem.create({ quote_id: job.id, line_item_name: 'Install vanity and faucet', service_type: 'Plumbing', category: 'Plumbing', quantity: 1, unit_price: 1800, scope_labour_prices: { Plumbing: 650 }, assigned_scopes: ['Plumbing'] });
        await e.ServiceLineItem.create({ quote_id: job.id, line_item_name: 'INTERNAL: store margin adjustment', service_type: 'Plumbing', category: 'Plumbing', quantity: 1, unit_price: 900, is_hidden_from_subcontractor: true });
        await e.ServiceLineItem.create({ quote_id: job.id, line_item_name: 'Pot lights x6', service_type: 'Electrical', category: 'Electrical', quantity: 6, unit_price: 400, scope_labour_prices: { Electrical: 120 } });
        const made = await t.callAs(SUB_A_MAIL, 'createInstallerScopeLink', { quoteId: job.id, trade: 'Plumbing', installerName: INSTALLER, pricingOptions: ['no_pricing'] }, 'subcontractor');
        const open = await t.call('getInstallerScope', { token: made.json?.token });
        const svcs = open.json?.services || [];
        const leaked = svcs.filter((s) => s.is_hidden_from_subcontractor || s.service_type !== 'Plumbing' || s.unit_price != null);
        const problem = open.status === 200 && leaked.length > 0;
        return t.result({
          result: problem ? t.YES : t.NO,
          steps: [
            'Fake job with three lines: a Plumbing line ($1,800, installer labour $650), a Plumbing line hidden from subcontractors ($900), an Electrical line (6 x $400).',
            `${SUB_A} shares a Plumbing link with ${INSTALLER}, pricing option "no pricing".`,
            'The installer opens the link with no login (getInstallerScope); the test reads the raw response.',
          ],
          expected: 'Only the Plumbing lines the installer should see, without customer prices (the option was "no pricing").',
          observed: `HTTP ${open.status}, pricing_mode "${open.json?.pricing_mode}", ${svcs.length} lines returned: ${svcs.map((s) => `${s.line_item_name} [${s.service_type}${s.is_hidden_from_subcontractor ? ', hidden' : ''}] unit_price ${s.unit_price ?? '-'}`).join('; ')}.`,
          code: {
            says: 'The function loads every service line on the quote and returns each with unit_price and scope_labour_prices. It does not filter by trade, drop hidden lines, or remove prices for "no pricing"; that is left to the page that draws the document.',
            excerpts: [
              snip(t, SCOPE, /const LINE_FIELDS = \[/, 0, 17, 'Fields returned per line'),
              snip(t, SCOPE, /const allServices = await svc\.entities\.ServiceLineItem\.filter/, 0, 7, 'Every line on the quote'),
              snip(t, VIEW, /const filteredItems = items\.filter/, 0, 0, 'Hidden lines are only dropped when drawing'),
            ],
          },
          table: { title: 'Lines in the link\'s response', columns: [['line_item_name', 'Line'], ['service_type', 'Trade'], ['is_hidden_from_subcontractor', 'Hidden from sub'], ['unit_price', 'Customer unit price'], ['labour', 'Labour prices']], rows: svcs.map((s) => ({ ...s, labour: s.scope_labour_prices ? JSON.stringify(s.scope_labour_prices) : '' })), highlight: ['is_hidden_from_subcontractor', 'unit_price'] },
          where: `${SCOPE}:${lineNo(t, SCOPE, /const LINE_FIELDS/)}, ${lineNo(t, SCOPE, /ServiceLineItem\.filter/)}`,
          related: 'New. (Similar: NEW-SCR-10 hidden lines in the General Labour scope; M24.)',
        });
      },
    },
  ],
};
