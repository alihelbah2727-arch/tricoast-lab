// Story strips for the Installation & Jobs stage (J..).
import { step, hit, st, grab, num, money, short, sent } from './_lib.mjs';

const O = (r) => String(r.observed || '');
const subj = (r, i = 0) => short(sent(r)[i]?.subject || '', 90);
const to = (r, i = 0) => { const t = sent(r)[i]?.to; return Array.isArray(t) ? t.join(', ') : t || ''; };
const nSent = (r) => sent(r).length;
// Never show personal-looking (gmail etc.) addresses in a story.
const safe = (s) => String(s || '').replace(/[\w.+-]+@(gmail|hotmail|yahoo|outlook)\.com/gi, '(an admin address)');

export default {
  J01: (r) => ({
    headline: 'A subcontractor\'s WSIB and insurance have expired. The daily check never looks at them, and the app still sends the company a new job.',
    impact_big: 'Uninsured crew sent into a customer\'s home',
    steps: [
      step('📄', 'Subcontractor', 'WSIB and insurance dates are past', `WSIB ${grab(JSON.stringify(r.table?.rows?.[0] || {}), /"wsib_expiry":"([^"]+)"/, '?')} · insurance ${grab(JSON.stringify(r.table?.rows?.[0] || {}), /"liability_insurance_expiry":"([^"]+)"/, '?')}`, 'info'),
      step('🔍', 'App', 'The daily expiry check finds nothing', `Checked ${grab(O(r), /credentials checked (\d+)/, '?')}, alerts ${grab(O(r), /alerts (\d+)/, '?')}`, st(r), 'Alert the office about the expired documents'),
      step('📧', 'App', 'The job is assigned and emailed anyway', `${nSent(r)} email(s): "${subj(r)}"`, st(r), 'Refuse or flag the assignment'),
      step('❌', 'Result', hit(r) ? 'Nobody knows the crew is not covered' : 'Expired cover was caught', '', st(r)),
    ],
  }),

  J02: (r) => ({
    headline: 'A vendor\'s WSIB expires: the app marks it Expired, alerts finance and the data admin, and tells finance to hold payment.',
    impact_big: hit(r) ? 'Expired vendor not flagged' : 'This is what good looks like: payment held',
    steps: [
      step('📄', 'Vendor', 'The vendor\'s WSIB passes its expiry date', '', 'info'),
      step('🔍', 'App', 'The daily check marks it Expired', `Status now "${grab(O(r), /status now "([^"]+)"/, '?')}"`, st(r)),
      step('📧', 'Finance', 'Finance and the data admin are alerted', subj(r, 0), st(r)),
      step('✋', 'Finance', 'Finance is told to hold payment', subj(r, 2) || 'Payment-hold email', st(r)),
    ],
  }),

  J03: (r) => ({
    headline: 'When a subcontractor\'s (not a vendor\'s) credential expires, the payment-hold notice to finance is silently skipped.',
    impact_big: 'Finance keeps paying a crew with expired cover',
    steps: [
      step('📄', 'Subcontractor', 'A subcontractor\'s credential expires', '', 'info'),
      step('📧', 'App', 'The daily expiry list goes out', subj(r, 0), 'ok'),
      step('⚙️', 'App', 'The payment-hold step looks only in the vendor list', `"${grab(O(r), /"reason":"([^"]+)"/, 'not found')}"`, st(r), 'Look up subcontractors too'),
      step('❌', 'Finance', hit(r) ? 'No payment-hold email' : 'Finance is told to hold payment', '', st(r), 'Same payment-hold email as for a vendor'),
    ],
  }),

  J04: (r) => ({
    headline: 'An installer is marked restricted, but finance is never told to hold their payment.',
    impact_big: 'Restricted installer still gets paid',
    steps: [
      step('🚫', 'Office', 'An installer is marked restricted', '', 'info'),
      step('⚙️', 'App', 'The finance notice looks for a vendor and finds none', `"${grab(O(r), /"reason":"([^"]+)"/, '?')}"`, st(r), 'Find the installer\'s company'),
      step('❌', 'Finance', hit(r) ? 'Finance gets no email' : 'Finance is told', `Emails: ${nSent(r)}`, st(r), 'Payment-hold email naming the installer and reason'),
    ],
  }),

  J05: (r) => ({
    headline: 'A credential is alerted once as "expiring". After that the app stays silent: not when it actually expires, not when the renewed one comes due.',
    impact_big: 'Expired paperwork goes unnoticed after the first warning',
    steps: [
      step('📧', 'App', 'Run 1: "expiring soon" alert sent', `Emails: ${grab(O(r), /Run 1: [^.]*emails (\d+)/, '?')}`, 'ok'),
      step('⏰', 'App', 'Run 2: it has now expired', `Status "${grab(O(r), /Run 2: status "([^"]+)"/, '?')}", emails ${grab(O(r), /Run 2: [^.]*emails (\d+)/, '?')}`, st(r), 'Send an "EXPIRED" alert'),
      step('🔄', 'App', 'Run 3: renewed document coming due', `Emails ${grab(O(r), /Run 3: [^.]*emails (\d+)/, '?')}`, st(r), 'Alert again for the new date'),
      step('❌', 'Result', hit(r) ? 'Only one alert ever, then silence' : 'Alerts at every stage', 'The "already alerted" mark is never cleared', st(r)),
    ],
  }),

  J06: (r) => ({
    headline: 'The app warns about credentials 30 days before expiry, but the automation\'s description promises 7 days. The owner should pick one.',
    impact_big: 'Owner decision: 7 or 30 days\' warning?',
    steps: [
      step('📄', 'Subcontractor', 'WSIB due in 20 days, insurance in 45', '', 'info'),
      step('🔍', 'App', 'WSIB flagged, insurance not', `WSIB: "${grab(O(r), /WSIB \(20 days out\): "([^"]+)"/, '?')}" · insurance: "${grab(O(r), /Insurance \(45 days out\): "([^"]+)"/, '?')}"`, 'info'),
      step('⚖️', 'Owner', 'Description and behaviour disagree', 'Description says 7 days; code uses 30', 'warn', 'Owner decides the window; description and code match'),
    ],
  }),

  J07: (r) => ({
    headline: 'Home Depot badge dates saved through the app are never picked up by the badge expiry alert.',
    impact_big: 'Installers turn up at Home Depot jobs with expired badges',
    steps: [
      step('🪪', 'Office', 'Badge dates are entered in the app', '', 'info'),
      step('🔍', 'App', 'The badge check runs', short(grab(O(r), /(Processed [^;]+;)/, ''), 80), 'info'),
      step('⚙️', 'App', 'It reads a different place than the app saves to', `Alerts sent: ${grab(O(r), /alerts_sent (\d+)/, '?')}`, st(r), 'Read the badges the app saves'),
      step('❌', 'Result', hit(r) ? 'No warning to staff' : 'Badge warning sent', `Emails: ${nSent(r)}`, st(r)),
    ],
  }),

  J08: (r) => ({
    headline: 'A Home Depot badge that has already expired is never alerted (only "expiring soon" ones are), and the daily staff summary goes to three addresses written into the code, not to the staff set up in the app.',
    impact_big: 'Installers keep working on expired badges; the summary goes to fixed addresses, not staff',
    steps: [
      step('🪪', 'Subcontractor', 'One badge expiring soon, one already expired', '', 'info'),
      step('📧', 'App', 'Only the "expiring soon" one is alerted', `Alerts: ${grab(O(r), /alerts_sent (\d+)/, '?')} (${grab(O(r), /alerts_sent \d+ \(([^)]+)\)/, '?')})`, st(r), 'Alert the expired badge most urgently'),
      step('📊', 'App', 'Staff summary goes to fixed addresses', short(grab(O(r), /Summary recipients: (.+?)\.?$/, '?'), 100), st(r), 'Send to the real staff users'),
    ],
  }),

  J09: (r) => ({
    headline: 'The daily badge alert and the weekly escalation summary refuse to run unless an admin is signed in. Automations have no admin login, so on live they may never send.',
    impact_big: 'Two automatic reports may never go out',
    steps: [
      step('⏰', 'App', 'The automation starts the badge alert', `Refused: ${grab(O(r), /notifyBadgeExpiry:.*?automation account (HTTP \d+)/, '?')} (admin access required)`, 'warn', 'Allow the automation to run it'),
      step('⏰', 'App', 'The automation starts the weekly summary', `Refused: ${grab(O(r), /weeklyEscalationSummary:.*?automation account (HTTP \d+)/, '?')}`, 'warn', 'Allow the automation to run it'),
      step('🔎', 'Live', 'Needs a look on the live system', 'Depends on how Base44 signs automations in', 'info'),
    ],
  }),

  J10: (r) => ({
    headline: 'Only the assigned subcontractor can share a scope link with its own installer; other subcontractors, sales reps and guessed links are refused.',
    impact_big: hit(r) ? 'Scope links leak to the wrong people' : 'This is what good looks like: links locked down',
    steps: [
      step('🔗', 'Subcontractor', 'The assigned company shares a link', grab(O(r), /(HTTP 200 token \d+ chars)/, '?'), st(r)),
      step('🚫', 'Other subcontractor', 'Another subcontractor company tries', grab(O(r), /not assigned\): (HTTP \d+)/, '?'), st(r)),
      step('🚫', 'Rep', 'A sales rep tries', grab(O(r), /Sales rep \w+: (HTTP \d+)/, '?'), st(r)),
      step('🚫', 'No login needed', 'A made-up link is tried, with no login', grab(O(r), /made-up token: (HTTP \d+)/, '?'), st(r)),
    ],
  }),

  J11: (r) => ({
    headline: `A scope link issued on ${grab(O(r), /issued (\d{4}-\d\d-\d\d)/, '?')} still opens today, even after the trade went to another company. It shows the customer's name, address and phone.`,
    impact_big: 'Old crews keep the customer\'s address and phone forever',
    steps: [
      step('🔗', 'Subcontractor', 'A scope link is shared with an installer', `Issued ${grab(O(r), /issued (\d{4}-\d\d-\d\d)/, '?')}`, 'info'),
      step('🔄', 'Office', 'The trade is given to another company', '', 'info'),
      step('🔓', 'Anyone with the link', 'The old link still opens, no login', `${grab(O(r), /customer "([^"]+)"/, '?')}, ${grab(O(r), /address "([^"]+)"/, '?')}, ${grab(O(r), /phone "([^"]+)"/, '?')}`, st(r), 'Stop working once the company is off the trade'),
    ],
  }),

  J12: (r) => {
    const n = grab(O(r), /(\d+) lines returned/, '?');
    return {
      headline: `A scope link set to "no pricing" for a plumbing installer sends all ${n} lines of the job to their browser, including other trades, hidden internal lines and prices.`,
      impact_big: 'Installers can see customer prices and lines meant to be hidden from them',
      steps: [
        step('🔗', 'Subcontractor', 'A Plumbing scope link with no pricing', `Mode: ${grab(O(r), /pricing_mode "([^"]+)"/, '?')}`, 'info'),
        step('📤', 'App', `All ${n} lines are sent to the browser`, short(grab(O(r), /returned: (.+)$/, ''), 140), st(r), 'Only the Plumbing lines, without prices'),
        step('❌', 'Result', hit(r) ? 'Hidden line and prices visible to the installer' : 'Only the right lines', grab(O(r), /(INTERNAL[^;]+)/, ''), st(r)),
      ],
    };
  },

  J13: (r) => ({
    headline: 'Sending a scope waits out the Undo window, then goes exactly once to the contractor with the PDF attached.',
    impact_big: hit(r) ? 'Scope email sent wrongly' : 'This is what good looks like: one scope, with Undo',
    steps: [
      step('📤', 'Scheduling', 'Scheduling sends the Plumbing scope', `Status "${grab(O(r), /status "([^"]+)", 0 sent/, '?')}", nothing sent yet`, st(r)),
      step('⏳', 'App', 'The Undo window passes, then it goes', subj(r), st(r)),
      step('📎', 'Subcontractor', 'The contractor gets the PDF', to(r), st(r)),
      step('🔁', 'App', 'A second send is refused', 'Already sent, cannot be recalled', st(r)),
    ],
  }),

  J14: (r) => ({
    headline: 'A subcontractor login can make the app email a private stored file (here: the contract) as a PDF to any outside address, from the company\'s own sender.',
    impact_big: 'Private contracts can be mailed to any outside address',
    steps: [
      step('👷', 'Subcontractor', 'A subcontractor asks to send a "scope"', 'Names a private stored file and an outside address', 'info'),
      step('⚙️', 'App', 'The app accepts and queues it', grab(O(r), /Send: (HTTP \d+)/, '?'), st(r), 'Refuse: subcontractors cannot send scopes'),
      step('📧', 'Outside address', 'The email goes out with the private file', `To ${to(r)}: "${subj(r)}"`, st(r), 'Only real scopes, only to the job\'s contractor'),
    ],
  }),

  J15: (r) => ({
    headline: 'The "download scope PDF" button saves the job scope as a public file with a permanent link, and anyone with a login to the app, whatever their role (including a subcontractor), can create one.',
    impact_big: 'Owner decision: should job scopes be public links?',
    steps: [
      step('🚫', 'No login', 'A request with no login: refused', grab(O(r), /No login: (HTTP \d+)/, '?'), 'ok'),
      step('👷', 'Subcontractor', 'A subcontractor creates a scope PDF', grab(O(r), /Subcontractor: (HTTP \d+)/, '?'), 'warn', 'Only staff on the job'),
      step('🌐', 'App', 'Stored as a public file, link never expires', /UploadFile\b/.test(O(r)) ? 'Saved as a public upload' : 'Storage type not seen', 'warn', 'Private file with a short-lived link'),
    ],
  }),

  J16: (r) => ({
    headline: `Any subcontractor login can open the scope panel of any job: the customer's contact details, the job total (${money(num(O(r), /job total \$([\d,.]+)/))}), the customer's emails on the job and every contractor's contacts.`,
    impact_big: 'Any crew can read customers\' details and prices',
    steps: [
      step('👷', 'Subcontractor', 'A subcontractor not on the job opens it', grab(O(r), /Subcontractor: (HTTP \d+)/, '?'), st(r), 'Refused for companies not on the job'),
      step('📤', 'App', 'Customer details and price are returned', `${money(num(O(r), /job total \$([\d,.]+)/))} · ${grab(O(r), /customer (\S+ \/ \S+?);/, '?')}`, st(r)),
      step('💬', 'App', 'The customer’s emails on the job come along',short(grab(O(r), /email log\(s\) \("([^"]+)"\)/, ''), 90), st(r)),
      step('❌', 'Result', hit(r) ? 'Other contractors\' contacts exposed too' : 'Nothing leaked', short(grab(O(r), /contractors: (.+)\.?$/, ''), 100), st(r)),
    ],
  }),

  J17: (r) => ({
    headline: 'The badge-list import matches an installer from a different company to our subcontractor and accepts an expired badge without any warning.',
    impact_big: 'Wrong people and expired badges marked as cleared',
    steps: [
      step('📑', 'Admin', 'An admin imports the Home Depot badge list', grab(O(r), /Admin: (HTTP \d+)/, '?'), 'info'),
      step('🔗', 'App', 'Another company\'s installer is matched to ours', short(grab(O(r), /(LEE OTHERCO -> [^;]+)/, '?'), 90), st(r), 'Leave different companies unmatched'),
      step('🪪', 'App', 'An expired badge is accepted silently', short(grab(O(r), /(SAM INSTALLER -> [^;]+)/, '?'), 90), st(r), 'Flag the expired badge'),
      step('⚠️', 'App', 'Only warning given', short(grab(O(r), /Warnings: (.+)$/, 'none'), 100), st(r, 'warn')),
    ],
  }),

  J18: (r) => ({
    headline: 'In the weekly unaccepted-job reminder, once one trade accepts a job the other trade\'s contractor is never reminded, and internal CC addresses are shown to the contractor.',
    impact_big: 'Contractors never chased; internal emails exposed',
    steps: [
      step('📋', 'App', 'Weekly reminder runs', short(grab(O(r), /"message":"([^"]+)"/, '?'), 90), 'info'),
      step('🔕', 'Subcontractor', 'The contractor who accepted neither job is reminded about only one', `"${subj(r)}"`, st(r), 'Remind about both jobs'),
      step('👀', 'Subcontractor', 'Internal CC address in the contractor\'s To line', safe(to(r)), st(r), 'Keep internal addresses hidden'),
    ],
  }),

  J19: (r) => ({
    headline: 'Assigning a Gantt task to a subcontractor emails nobody when the company\'s email is on its main record instead of a contact.',
    impact_big: 'Crew never told about their task',
    steps: [
      step('📅', 'Office', 'A task is assigned to the subcontractor', '', 'info'),
      step('⚙️', 'App', 'The app looks only at contacts', `"${grab(O(r), /"reason":"([^"]+)"/, '?')}"`, st(r), 'Use the company\'s main email'),
      step('📧', 'App', 'Only after a contact is added does it send', `To ${to(r)}`, st(r, 'warn')),
    ],
  }),

  J20: (r) => ({
    headline: 'An old direct "job reply" sender is still active. It skips the Undo window and sends immediately; reps are refused.',
    impact_big: 'Worth knowing: one email path has no Undo',
    steps: [
      step('🚫', 'Rep', 'A rep tries: refused', grab(O(r), /Rep: (HTTP \d+)/, '?'), 'ok'),
      step('📧', 'Scheduling', 'Scheduling sends: goes out at once', `"${subj(r)}" to ${to(r)}`, 'warn', 'Go through the Undo queue, or remove the old sender'),
      step('ℹ️', 'App', 'Nothing in the app uses it any more', `Files calling it: ${grab(O(r), /call it: (\w+)/, '?')}`, 'info'),
    ],
  }),

  J21: (r) => ({
    headline: `Anyone with a login to the app, whatever their role (even a sales rep), can make the app email every admin (${grab(O(r), /Admin emails in total: (\d+)/, '?')} in this run) a "Building Permit Required" notice with their own text and a link, sent from Resend’s test address instead of a company one.`,
    impact_big: 'Fake "approve permit fee" links sent to every admin',
    steps: [
      step('👤', 'Rep', 'A rep posts a permit notice with a link in it', '"Approve permit fee" link', 'info'),
      step('⚙️', 'App', 'The app accepts it', `${grab(O(r), /Rep: (HTTP \d+)/, '?')} · notified ${grab(O(r), /"admin_count":(\d+)/, '?')} admins`, st(r), 'Only staff marking a permit on a real job'),
      step('📧', 'App', 'The link is put into the email as-is', short(subj(r), 110), st(r), 'Escape posted text'),
      step('📮', 'App', 'Sent from a test sender address', short(grab(O(r), /from "([^"]+)"/, '?'), 80), st(r, 'warn'), 'A verified company address'),
    ],
  }),

  J22: (r) => ({
    headline: 'When documentation is flagged on a job, the rep gets an email and the sales manager, finance and contract admin get an in-app notice.',
    impact_big: hit(r) ? 'Flags reach the wrong people' : 'This is what good looks like: everyone told',
    steps: [
      step('🚩', 'Office', 'Missing drawing/photo flagged on a job', '', 'info'),
      step('📧', 'Rep', 'The rep is emailed', `"${subj(r)}"`, st(r)),
      step('🔔', 'App', 'In-app notices go out', short(grab(O(r), /Notifications: (.+?)\.?$/, '?'), 110), st(r)),
    ],
  }),

  J23: (r) => ({
    headline: 'Anyone on the internet who knows the app’s address — no login needed — can send a rep a "commission on hold" documentation notice with their own text and a link, for a job that is not flagged.',
    impact_big: 'Anyone on the internet, with no login, can tell reps their pay is on hold',
    steps: [
      step('🌐', 'No login needed', 'Anyone on the internet posts a fake documentation flag', 'A hand-made request with no login, with a link', 'info'),
      step('⚙️', 'App', 'The app accepts it', short(grab(O(r), /"notified":\[([^\]]+)\]/, '?'), 80), st(r), 'Refuse without sign-in'),
      step('📧', 'Rep', 'The rep gets the email', `"${subj(r)}"`, st(r)),
      step('❌', 'Result', 'The job itself was never flagged', `Status still "${grab(O(r), /documentation_status still "([^"]+)"/, '?')}"`, st(r)),
    ],
  }),

  J24: (r) => ({
    headline: 'The escalation report PDF is stored privately with a 15-minute link and text is escaped. Which escalations a rep sees depends on a Base44 data rule, to check on live.',
    impact_big: 'Check on live: does a rep see only their own escalations?',
    steps: [
      step('🚫', 'No login', 'A request with no login: refused', grab(O(r), /No login: (HTTP \d+)/, '?'), 'ok'),
      step('🔒', 'App', 'Report stored privately, short link', /UploadPrivateFile/.test(O(r)) ? 'Private storage, link valid 15 minutes' : 'Storage type not seen', 'ok'),
      step('📄', 'Rep', 'The rep\'s report lists (here, with no data rules)', short(grab(O(r), /no data rules\): ([^.]+)\./, '?'), 90), 'warn', `Only ${grab(O(r), /rep1 read: ([^.]+)\.?/, 'their own')}`),
    ],
  }),

  J25: (r) => ({
    headline: 'Anyone on the internet who knows the app’s address — no login needed — can send a staff member a "Scope Approved, proceed with scheduling" email with any job details and a link.',
    impact_big: 'Staff get fake "scope approved, go ahead and schedule" emails from anyone on the internet, no login needed',
    steps: [
      step('🌐', 'No login needed', 'Anyone on the internet posts a fake approval', 'A hand-made request with no login, with a link', 'info'),
      step('⚙️', 'App', 'The app accepts it', `Notified: ${grab(O(r), /"notified":(\d+)/, '?')}`, st(r), 'Only the approval screen, for a real review'),
      step('📧', 'Rep', 'The staff member gets the email', short(subj(r), 110), st(r)),
    ],
  }),

  J26: (r) => {
    const lab = grab(O(r), /Labels in the email: Liability Insurance "([^"]+)"/, '?').replace(/^\W+\s*/u, '');
    return {
      headline: `Two vendor credentials both expired. The daily alert lists Liability Insurance as "${lab}" instead of EXPIRED, and the alert is sent from the email provider’s test address, not a company one.`,
      impact_big: hit(r) ? 'Expired insurance reported as "expiring"' : 'Expired credentials shown as expired',
      steps: [
        step('🏗️', 'Vendor', 'Insurance and WSIB both expired', grab(r.steps?.[0], /expired (\d{4}-\d\d-\d\d)/, ''), 'info'),
        step('⚙️', 'App', 'Daily check marks both Expired', `Expired: ${grab(O(r), /"expired":(\d+)/, '?')}`, 'ok'),
        step('📧', 'Finance', 'The alert labels insurance as only expiring', `"${lab}"`, st(r), '"EXPIRED"'),
        step('✉️', 'App', 'Sent from a test sender address', `${nSent(r)} email(s), not from a company address`, st(r, 'warn'), 'Send from a verified company address'),
      ],
    };
  },

  J27: (r) => ({
    headline: `Sending the plumbing scope once records it twice in the job’s scope history (${grab(O(r), /Plumbing history entries: (\d+)/, '?')} entries for ${nSent(r)} email).`,
    impact_big: hit(r) ? 'Scope history shows sends that never happened' : 'One send, one history entry',
    steps: [
      step('📅', 'Scheduler', 'The scheduler sends the plumbing scope', 'Through the Undo window', 'info'),
      step('📧', 'App', 'One email goes out', short(subj(r), 80), 'ok'),
      step('❌', 'App', 'History records two sends', `Entries: ${grab(O(r), /Plumbing history entries: (\d+)/, '?')}`, st(r), 'One entry'),
    ],
  }),

  J28: (r) => ({
    headline: 'When a scheduler sends a scope through the Undo window, the email carries their message but not their saved signature.',
    impact_big: hit(r) ? 'Scope emails go out unsigned' : 'Signature included',
    steps: [
      step('✍️', 'Scheduler', 'The scheduler has a saved email signature', '', 'info'),
      step('📧', 'Scheduler', 'Sends the plumbing scope with a message', short(subj(r), 80), 'info'),
      step('💬', 'App', 'The message is in the email', `Message: ${grab(O(r), /Message in body: (\w+)/, '?')}`, 'ok'),
      step('❌', 'App', 'The signature is missing', `Signature: ${grab(O(r), /Saved signature in body: (\w+)/, '?')}`, st(r), 'Include the saved signature'),
    ],
  }),

  J29: (r) => ({
    headline: 'Anyone on the internet with no login who knows a queued scope email’s id sent their own version: it went to an outside address, in the scheduler’s name, with made-up content in the PDF. The real email is still queued and goes out too.',
    impact_big: hit(r) ? 'Fake scope PDFs sent in a scheduler’s name' : 'Only the queue can send queued emails',
    steps: [
      step('📅', 'Scheduler', 'The scheduler sends a scope; it waits in the Undo queue', '', 'info'),
      step('🌐', 'No login needed', 'Anyone on the internet posts a "send it now" request, no login', 'New recipient and made-up content', st(r, 'warn'), 'Require the queue’s one-time token'),
      step('📧', 'App', 'Sent to an outside address in the scheduler’s name', `Made-up content in the PDF: ${grab(O(r), /Made-up content in the PDF: (\w+)/, '?')}`, st(r), 'Only the stored recipients and content'),
      step('🔁', 'App', 'The real email is still queued', `Queue: "${grab(O(r), /Queue record still "([^"]+)"/, '?')}"`, st(r, 'warn')),
    ],
  }),

  J30: (r) => {
    const t = r?.table?.rows || [];
    const g = (k) => t.find((x) => String(x.sender).includes(k)) || {};
    return {
      headline: `With the emergency "stop all email" switch on, job replies are held, but permit notices (${g('notifyPermitRequired').sent ?? '?'} emails) and the daily credential alert (${g('checkCredentialExpiry').sent ?? '?'}) still go out.`,
      impact_big: hit(r) ? 'The email kill switch does not stop all email' : 'Nothing is sent while the switch is on',
      steps: [
        step('🛑', 'Admin', 'An admin turns the email kill switch on', grab(O(r), /Arm: (HTTP \d+)/, '?'), 'info'),
        step('✋', 'App', 'Job reply: held', `HTTP ${g('sendJobReply').status ?? '?'}, ${g('sendJobReply').sent ?? '?'} sent`, 'ok'),
        step('📧', 'App', 'Permit notice: sent anyway', `${g('notifyPermitRequired').sent ?? '?'} emails`, st(r), 'Hold it'),
        step('📧', 'App', 'Daily credential alert: sent anyway', `${g('checkCredentialExpiry').sent ?? '?'} email`, st(r), 'Hold it'),
      ],
    };
  },

  J31: (r) => ({
    headline: 'The emergency "stop all email" switch is saved as on, but the saved setting is damaged (for example by a hand edit). The app then treats it as off: the Security screen shows it off and job replies go out.',
    impact_big: hit(r) ? 'A broken setting silently turns the kill switch off' : 'A broken setting counts as on',
    steps: [
      step('🛑', 'Admin', 'The switch is saved as on, in a damaged format', '', 'info'),
      step('🖥️', 'Admin', 'The security screen shows it off', `State: ${grab(O(r), /admin: (\{[^}]*\})/, '?')}`, st(r), 'Treat it as on, or show an error'),
      step('📧', 'Scheduler', 'A job reply is sent', `${grab(O(r), /Job reply: (HTTP \d+)/, '?')}, ${nSent(r)} email`, st(r), 'Hold the reply'),
    ],
  }),
};
