// Story strips for the Commission & Finance stage (F..).
import { step, hit, st, grab, short, sent } from './_lib.mjs';

const O = (r) => String(r.observed || '');
const subj = (r, i = 0) => short(sent(r)[i]?.subject || '', 90);
const nSent = (r) => sent(r).length;

export default {
  F01: (r) => ({
    headline: `A $25,000 job earns commission of ${grab(O(r), /After the deposit: ([\d.]+%, \$[\d,]+(?:\.\d\d)?)/, '?')} when the deposit is verified, but the app also writes 9% into the job’s rate box. At the second payment it takes that 9% as a rate finance chose and cuts the commission to ${grab(O(r), /After the 2nd payment: ([\d.]+%, \$[\d,]+(?:\.\d\d)?)/, '?')}.`,
    impact_big: 'Rep\'s commission silently cut after the second payment',
    steps: [
      step('💰', 'Customer', 'Deposit is verified', `Commission: ${grab(O(r), /After the deposit: ([\d.]+%, \$[\d,]+(?:\.\d\d)?)/, '?')}`, 'ok'),
      step('💰', 'Customer', 'Second payment is verified', '', 'info'),
      step('⚙️', 'App', 'The app recalculates with a different rate', `Now: ${grab(O(r), /After the 2nd payment: ([\d.]+%, \$[\d,]+(?:\.\d\d)?)/, '?')}`, st(r), 'Stay at the tier rate after every payment'),
      step('❌', 'Rep', hit(r) ? 'The rep is owed less than promised' : 'Commission unchanged', '', st(r)),
    ],
  }),

  F02: (r) => ({
    headline: 'The default commission tiers start at $1,100,001, so every real job is paid the lowest rate. The owner should confirm what the tiers mean.',
    impact_big: 'Owner decision: every job paid the lowest rate',
    steps: [
      step('📋', 'Finance', 'Default commission tiers on the screen', 'First step up: over $1,100,000', 'info'),
      step('⚙️', 'App', 'A normal job is paid the base rate', `Commission: ${grab(O(r), /Commission: ([\d.]+%, \$[\d,]+(?:\.\d\d)?)/, '?')}`, 'warn', 'If tiers are $11,000 / $15,000 / $20,000: 11% = $2,750'),
      step('🔎', 'Owner', 'Check the tiers saved on live', 'This test used the screen\'s defaults', 'info'),
    ],
  }),

  F03: (r) => ({
    headline: `An add-on earns ${grab(O(r), /add-on (\$[\d,]+(?:\.\d\d)?)/, '?')} commission, but the commission screens fold it away and show only the parent job's ${grab(O(r), /Stored: job (\$[\d,]+(?:\.\d\d)?)/, '?')}.`,
    impact_big: 'Add-on commission disappears from the screens',
    steps: [
      step('➕', 'Rep', 'A $3,000 add-on is sold on a job', `Add-on commission stored: ${grab(O(r), /add-on (\$[\d,]+(?:\.\d\d)?)/, '?')}`, 'ok'),
      step('⚙️', 'App', 'The screen folds the add-on into the job', `Job row commission ${grab(O(r), /commission (\$[\d,]+(?:\.\d\d)?); add-on/, '?')}`, st(r), 'Show job + add-on commission'),
      step('❌', 'Finance', hit(r) ? 'Add-on commission not counted' : 'Add-on counted', `Add-on listed separately: ${grab(O(r), /listed separately: (\w+)/, '?')}`, st(r)),
    ],
  }),

  F22: (r) => ({
    headline: `A $1,000 add-on with a $500 "internal" contingency is saved with the contingency charged to the customer: total ${grab(O(r), /, total (\$[\d,]+(?:\.\d\d)?)/, '?')} instead of $1,130.`,
    impact_big: `Customer charged ${grab(O(r), /, total (\$[\d,]+(?:\.\d\d)?)/, '?')} instead of $1,130`,
    steps: [
      step('🚫', 'Rep', 'Another rep tries: refused', grab(O(r), /rep2: (HTTP \d+)/, '?'), 'ok'),
      step('➕', 'Rep', 'The job\'s rep adds a $1,000 add-on with a $500 internal buffer', '', 'info'),
      step('⚙️', 'App', 'The buffer is added to the customer price', `Subtotal ${grab(O(r), /subtotal (\$[\d,]+(?:\.\d\d)?)/, '?')}, tax ${grab(O(r), /tax (\$[\d,]+(?:\.\d\d)?)/, '?')}`, st(r), 'Keep the $500 internal only'),
      step('❌', 'Customer', 'Customer total', grab(O(r), /, total (\$[\d,]+(?:\.\d\d)?)/, '?'), st(r), 'Total $1,130'),
    ],
  }),

  F04: (r) => ({
    headline: 'A consultant bills a verified deposit. The report emailed to the office says "Commission Owed $0.00", although the job carries commission.',
    impact_big: 'Office told the rep is owed $0',
    steps: [
      step('💰', 'Customer', 'The deposit is verified', `Job commission ${grab(O(r), /Job commission (\$[\d,]+(?:\.\d\d)?)/, '?')}`, 'info'),
      step('🧾', 'Rep', 'The consultant bills the deposit', '', 'info'),
      step('📧', 'App', 'The report to the office shows $0', `Amount: ${grab(O(r), /amount on the report (\$[\d,]+(?:\.\d\d)?)/, '?')} · ${nSent(r)} emails`, st(r), 'Show the commission owed (e.g. 40% of $1,800 = $720)'),
      step('❌', 'Finance', 'Payment marked billed anyway', 'So the rep cannot send it again with the right amount', st(r)),
    ],
  }),

  F05: (r) => ({
    headline: `The Commission Tracker lists each payment once, but the server does not check it. A rep who edits the request to list the same $720 payment twice gets it billed twice: ${grab(O(r), /report total (\$[\d,]+(?:\.\d\d)?)/, '?')}.`,
    impact_big: `Office asked for ${grab(O(r), /report total (\$[\d,]+(?:\.\d\d)?)/, '?')} commission instead of $720`,
    steps: [
      step('🧾', 'Rep', 'The rep sends a changed batch listing the same payment twice', `Items: ${grab(O(r), /items (\d+)/, '?')} (the screen itself would send it once)`, 'info'),
      step('⚙️', 'App', 'The app does not spot the duplicate', '', st(r), 'Bill each payment once'),
      step('📧', 'Finance', 'Office gets the report', `Total ${grab(O(r), /report total (\$[\d,]+(?:\.\d\d)?)/, '?')}`, st(r)),
    ],
  }),

  F06: (r) => ({
    headline: 'A job with no consultant on it can be billed by anyone with a login to the app, whatever their role (a rep, or even a subcontractor), and the job is marked as billed.',
    impact_big: 'Any login, even a subcontractor, can claim another job\'s commission',
    steps: [
      step('📋', 'App', 'A job has no consultant set', '', 'info'),
      step('🧾', 'Rep', 'An unrelated rep bills it', short(grab(O(r), /HTTP 200 "([^"]+)"/, '?'), 80), st(r), 'Refused: only the job\'s consultant or finance'),
      step('❌', 'Finance', 'Billed for the wrong rep', `Amount ${grab(O(r), /amount (\$[\d,]+(?:\.\d\d)?)/, '?')} · job marked billed`, st(r)),
    ],
  }),

  F13: (r) => ({
    headline: 'When Payment 2 is verified, the consultant gets exactly one notice for it, and nothing for an unrelated edit.',
    impact_big: hit(r) ? 'Wrong or repeated payment notices' : 'This is what good looks like: one clear notice',
    steps: [
      step('💰', 'Finance', 'Payment 2 is verified', '', 'info'),
      step('📧', 'Rep', 'The rep is told once', `"${subj(r)}" · ${grab(O(r), /amount in the email (\$[\d,]+(?:\.\d\d)?)/, '?')}`, st(r)),
      step('✏️', 'Finance', 'A notes edit afterwards', `Second run: ${grab(O(r), /Second run: [^,]+, (\d+ email)/, '?')}(s)`, st(r)),
    ],
  }),

  F18: (r) => ({
    headline: 'A consultant\'s uploaded commission report accepts any link, even a .exe file on another site. The office gets that link by email and the report bills $0.00.',
    impact_big: 'Office emailed a link to a .exe file',
    steps: [
      step('🚫', 'Rep', 'Another rep or no file: refused', `${grab(O(r), /rep2: (HTTP \d+)/, '?')} · ${grab(O(r), /No file: (HTTP \d+)/, '?')}`, 'ok'),
      step('🔗', 'Rep', 'The rep uploads a link to a .exe elsewhere', short(grab(O(r), /invoice link saved = (\S+?)\.?$/, '?'), 80), 'info'),
      step('⚙️', 'App', 'The app accepts it', `Amount ${grab(O(r), /amount (\$[\d,]+(?:\.\d\d)?)/, '?')}`, st(r), 'Accept only files stored by the app (PDF/image)'),
      step('📧', 'Finance', 'Office emails contain the link', grab(O(r), /\((\d+ emails, \d+ contain the link)\)/, '?'), st(r)),
    ],
  }),

  F19: (r) => ({
    headline: 'Commission billing closes after Monday of a pay week and is open in an off week, as set.',
    impact_big: hit(r) ? 'Billing window ignores the pay calendar' : 'This is what good looks like: billing window works',
    steps: [
      step('📅', 'App', 'Pay week: billing closed', `Reopens ${grab(O(r), /reopens (\d{4}-\d\d-\d\d)/, '?')}`, st(r)),
      step('🚫', 'Rep', 'An upload in the pay week is refused', grab(O(r), /upload (HTTP \d+)/, '?'), st(r)),
      step('📅', 'App', 'Off week: billing open', '', st(r)),
    ],
  }),

  F07: (r) => ({
    headline: 'The admin "fix commissions" tool repairs a $0 job without line items, but silently skips a $0 job that has line items.',
    impact_big: 'One job left at $0 commission, reported as done',
    steps: [
      step('🛠️', 'Admin', 'Admin runs the commission backfill', `Scanned ${grab(O(r), /scanned (\d+)/, '?')}, updated ${grab(O(r), /updated (\d+)/, '?')}`, 'info'),
      step('✅', 'App', 'Job without line items fixed', grab(O(r), /(Q-FIN-0001 now \$[\d,]+(?:\.\d\d)?)/, '?'), 'ok'),
      step('⚙️', 'App', 'Job with line items skipped', grab(O(r), /(Q-FIN-0002 now \$[\d,]+(?:\.\d\d)?)/, '?'), st(r), 'Both jobs get $1,800'),
    ],
  }),

  F08: (r) => ({
    headline: 'Once finance records a payout, a later price rise does not change the $1,800 commission.',
    impact_big: hit(r) ? 'Paid commission changes after payout' : 'This is what good looks like: commission locked',
    steps: [
      step('💸', 'Finance', 'Finance records a $720 payout', `Commission ${grab(O(r), /After the deposit: (\$[\d,]+(?:\.\d\d)?)/, '?')}`, 'ok'),
      step('📈', 'Rep', 'Job price rises to $30,000', '', 'info'),
      step('🔒', 'App', 'Commission stays locked', grab(O(r), /2nd payment: (\$[\d,]+(?:\.\d\d)?)/, '?'), st(r)),
    ],
  }),

  F09: (r) => ({
    headline: `A rep is refused when changing their own commission rate through the finance tools, but the access rules let them save a 15% rate straight onto their own quote from the browser. The next verified payment pays them ${grab(O(r), /After verification: ([\d.]+%, \$[\d,]+(?:\.\d\d)?)/, '?')} instead of $1,800.`,
    impact_big: 'Reps can raise their own commission',
    steps: [
      step('🚫', 'Rep', 'Finance screen: refused', grab(O(r), /Function: (HTTP \d+)/, '?'), 'ok'),
      step('✏️', 'Rep', 'Rep saves a 15% rate on the quote from the browser (no screen needed)',`Saved rate: ${grab(O(r), /saved, rate (\d+)/, '?')}`, st(r), 'Refused: only finance sets rates'),
      step('❌', 'Finance', 'Commission paid at the rep\'s own rate', grab(O(r), /After verification: ([\d.]+%, \$[\d,]+(?:\.\d\d)?)/, '?'), st(r), '9% = $1,800'),
    ],
  }),

  F10: (r) => ({
    headline: 'Rep 2 cannot open Rep 1\'s quote or deductions, but can read Rep 1\'s payment record, including the commission payout.',
    impact_big: 'Reps can see each other\'s commission pay',
    steps: [
      step('🚫', 'Rep', 'Other rep\'s quote: refused', '', 'ok'),
      step('🔓', 'Rep', 'Other rep\'s payment record: readable', `Commission paid ${grab(O(r), /commission paid (\$[\d,]+(?:\.\d\d)?)/, '?')}, deposit ${grab(O(r), /deposit (\$[\d,]+(?:\.\d\d)?)/, '?')}`, st(r), 'Refused, like the quote'),
      step('🔎', 'Live', 'Check the data rule on live', '', 'info'),
    ],
  }),

  F11: (r) => ({
    headline: 'A sales rep can pull the full subcontractor payables list, including other reps\' jobs and what each subcontractor is owed.',
    impact_big: 'Reps can see what every subcontractor is paid',
    steps: [
      step('👤', 'Rep', 'A rep asks for the payables list', grab(O(r), /rep1: (HTTP \d+)/, '?'), st(r), 'Refused: finance and admins only'),
      step('📤', 'App', 'Subcontractor amounts are returned', short(grab(O(r), /first: ([^.]+\.\d\d)/, '?'), 100), st(r)),
      step('🚫', 'Subcontractor', 'A subcontractor login: refused', grab(O(r), /Subcontractor login: (HTTP \d+)/, '?'), 'ok'),
    ],
  }),

  F12: (r) => ({
    headline: `When a job is marked "Sold Paid in Full", its plumber shows as Paid ${grab(O(r), /paid (\$[\d,]+(?:\.\d\d)?), owed/, '?')}, although no payout was ever recorded.`,
    impact_big: 'Subcontractor shown as paid, but never was',
    steps: [
      step('💰', 'Finance', 'The customer pays in full', '', 'info'),
      step('⚙️', 'App', 'The plumber is shown as Paid', `Status ${grab(O(r), /status (\w+)/, '?')}, owed ${grab(O(r), /owed (\$[\d,]+(?:\.\d\d)?)/, '?')}`, st(r), 'Owed $1,200, Pending'),
      step('❌', 'Subcontractor', 'No payout exists', `Payout records: ${grab(O(r), /Payout records in the database: (\d+)/, '?')}`, st(r)),
    ],
  }),

  F14: (r) => ({
    headline: `The finance weekly digest lists a job sold 3 days ago as "Overdue (more than 60 days)" (${grab(O(r), /Overdue (\d+)/, '?')} overdue), and the pipeline includes tax.`,
    impact_big: 'Finance chases a job that is not late',
    steps: [
      step('📋', 'App', 'Weekly digest to finance', `"${subj(r)}"`, 'info'),
      step('⚠️', 'App', 'A 3-day-old job shown as overdue', `Overdue: ${grab(O(r), /Overdue (\d+)/, '?')}`, st(r), 'Overdue 0'),
      step('💲', 'App', 'Pipeline total', grab(O(r), /Pipeline (\$[\d,]+(?:\.\d\d)?)/, '?'), st(r, 'warn'), '$30,000 before tax, as Reporting uses'),
      step('🚫', 'Rep', 'A rep cannot trigger it', grab(O(r), /rep1: (HTTP \d+)/, '?'), 'ok'),
    ],
  }),

  F15: (r) => ({
    headline: 'Company totals in Reporting are right for finance, but a BC sales manager sees an Ontario add-on counted as a BC sale.',
    impact_big: 'BC manager\'s sales figures are wrong',
    steps: [
      step('📊', 'Finance', 'Finance totals are correct', short(grab(O(r), /Finance: ([^.]+\.\d\d)/, '?'), 80), 'ok'),
      step('📊', 'Manager', 'The BC manager\'s totals', short(grab(O(r), /BC manager: ([^:]+):/, '?'), 80), st(r), '1 job, $10,000'),
      step('❌', 'App', 'An Ontario add-on counted in BC', short(grab(O(r), /(PAT EXAMPLE \(Ontario\) \$[\d,]+(?:\.\d\d)?)/, '?'), 80), st(r)),
    ],
  }),

  F20: (r) => ({
    headline: 'Only an admin can start the SharePoint finance export; finance and reps are refused. The export itself can only be checked on live.',
    impact_big: 'Check on live: does the finance export work?',
    steps: [
      step('🚫', 'Finance', 'Finance and reps: refused', `${grab(O(r), /Finance: (HTTP \d+)/, '?')} / ${grab(O(r), /rep1: (HTTP \d+)/, '?')}`, 'ok'),
      step('🔗', 'Admin', 'Admin starts it: stops at the first call to Microsoft', 'Outside calls are blocked in the lab', 'info'),
      step('🔎', 'Live', 'Needs a check on the live system', '', 'warn', 'Confirm the export runs for an admin'),
    ],
  }),

  F23: (r) => ({
    headline: 'The weekly rep summary goes to the right rep with only their own quotes, but never mentions the quote that has waited 12 days. Anyone on the internet who knows the app’s address — no login needed — can also trigger extra summaries.',
    impact_big: 'Stale quote never flagged to the rep',
    steps: [
      step('📧', 'Rep', 'Each rep gets their own summary', `"${subj(r)}"`, 'ok'),
      step('⏳', 'App', 'The 12-day-old quote is missing', `Listed: ${grab(O(r), /SENT EXAMPLE (\w+)/, '?')}, action box: ${grab(O(r), /Action Required box (\w+)/, '?')}`, st(r), 'An "Action Required" box naming it'),
      step('👤', 'Rep', 'A rep (or anyone, no login needed) can start the run', grab(O(r), /can also start the run: (HTTP \d+)/, '?'), st(r, 'warn'), 'Only the schedule or admins'),
    ],
  }),

  F16: (r) => ({
    headline: `A sales rep can read company-wide revenue (${grab(O(r), /\d+ jobs, (\$[\d,]+(?:\.\d\d)?)/, '?')}) and other reps' customers from Reporting.`,
    impact_big: 'Every rep can see company revenue and others\' customers',
    steps: [
      step('👤', 'Rep', 'A rep opens Reporting', grab(O(r), /^(HTTP \d+)/, '?'), 'info'),
      step('📤', 'App', 'Company-wide totals returned', grab(O(r), /(\d+ jobs, \$[\d,]+(?:\.\d\d)?)/, '?'), st(r), 'Only the rep\'s own job'),
      step('❌', 'Rep', 'Other reps\' customers visible', short(grab(O(r), /Other reps' jobs in the list: ([^.]+\.\d\d)/, '?'), 100), st(r)),
    ],
  }),

  F17: (r) => ({
    headline: `Quote statistics count a deleted job and an add-on as sold jobs (${grab(O(r), /sold_total (\d+)/, '?')} instead of 2), and anyone with a login to the app, whatever their role, can read them.`,
    impact_big: 'Sales count overstated',
    steps: [
      step('👤', 'Rep', 'A rep asks for quote statistics', grab(O(r), /rep1: (HTTP \d+)/, '?'), st(r, 'warn'), 'Limited to the rep\'s own quotes'),
      step('⚙️', 'App', 'Deleted job and add-on counted as sold', `Sold: ${grab(O(r), /sold_total (\d+)/, '?')}`, st(r), '2 sold jobs'),
    ],
  }),

  F21: (r) => ({
    headline: `A sales rep opening Subcontractor Invoicing gets the plumber's payout ledger (${grab(O(r), /totalling (\$[\d,]+(?:\.\d\d)?)/, '?')} paid).`,
    impact_big: 'Reps can see subcontractor payouts',
    steps: [
      step('👤', 'Rep', 'A rep (not a subcontractor) opens the page', grab(O(r), /^(HTTP \d+)/, '?'), 'info'),
      step('⚙️', 'App', 'The app matches them to a subcontractor', `"${grab(O(r), /matched subcontractor "([^"]+)"/, '?')}"`, st(r), 'Empty result: not a subcontractor'),
      step('❌', 'Rep', 'Payouts shown', grab(O(r), /(\d+ payout\(s\) totalling \$[\d,]+(?:\.\d\d)?)/, '?'), st(r)),
    ],
  }),

  F24: (r) => {
    const owed = grab(O(r), /owed (\$[\d,]+\.\d\d)/, '?');
    const doc = grab(O(r), /total (\$[\d,]+\.\d\d)/, '?');
    return {
      headline: `The plumber’s scope document totals ${doc}, but finance’s payables list says ${owed} is owed: a line hidden from the plumber is still counted in what finance pays.`,
      impact_big: hit(r) ? `Finance would pay ${owed} for ${doc} of work` : 'Payables match the scope document',
      steps: [
        step('🔧', 'Rep', 'Plumbing has a visible line and a hidden allowance line', 'The allowance is hidden from the plumber', 'info'),
        step('📄', 'Subcontractor', 'The plumber’s scope document', `Total ${doc}`, 'ok'),
        step('💼', 'Finance', 'Payables count the hidden line too', `Owed ${owed}`, st(r), `${doc}, or show the line to the plumber`),
      ],
    };
  },

  F25: (r) => ({
    headline: `A sales rep whose display name happens to match a subcontractor ("${grab(O(r), /matched subcontractor "([^"]+)"/, '?')}") opens Subcontractor Invoicing and sees that subcontractor’s jobs and payouts (${grab(O(r), /totalling (\$[\d,]+(?:\.\d\d)?)/, '?')}).`,
    impact_big: hit(r) ? 'Reps can see subcontractor payouts by name match' : 'Only subcontractor logins see payouts',
    steps: [
      step('👤', 'Rep', 'A sales rep with a matching display name opens the page', grab(O(r), /^(HTTP \d+)/, '?'), 'info'),
      step('⚙️', 'App', 'The app matches them by name', `"${grab(O(r), /matched subcontractor "([^"]+)"/, '?')}"`, st(r), 'Empty result: not a subcontractor login'),
      step('❌', 'Rep', 'Jobs and payouts shown', grab(O(r), /(\d+ payout\(s\) totalling \$[\d,]+(?:\.\d\d)?)/, '?'), st(r)),
    ],
  }),

  F26: (r) => {
    const x = r?.table?.rows?.[0] || {};
    return {
      headline: `A rep swaps the allowance tile for a different tile with no price. The add-on is saved as a credit to the customer: ${x.total || grab(O(r), /total (\$-?[\d,.]+)/, '?')}.`,
      impact_big: 'Owner decision: refuse the save, or charge the new tile?',
      steps: [
        step('🧱', 'Rep', 'A sold job with a tile allowance', '', 'info'),
        step('🔁', 'Rep', 'The tile is swapped for one with no price', '', 'info'),
        step('⚙️', 'App', 'The old tile is removed, the new one costs nothing', `Subtotal ${x.subtotal || '?'}, tax ${x.tax_amount || '?'}`, 'warn', 'Refuse until the new tile has a price, or charge it'),
        step('💸', 'Result', 'Customer is credited', `Total ${x.total || '?'}`, 'warn'),
      ],
    };
  },

  F27: (r) => {
    const t = r?.table?.rows || [];
    const a = t[0] || {}, b = t[1] || {};
    return {
      headline: `A tax-exempt (0%) job’s $1,000 change order is charged ${b.tax || '?'} tax instead of ${b.want || '?'}: the add-on screen and the server both treat 0% as “no rate” and use 13%. And a request edited to say 5% on a 13% job is taxed ${a.tax || '?'} instead of ${a.want || '?'}.`,
      impact_big: hit(r) ? 'Exempt customers charged 13% on change orders; edited requests set their own tax' : 'Add-ons use the job’s tax rate',
      steps: [
        step('➕', 'Rep', 'A $1,000 add-on on a 13% job, request edited to say 5%', `Taxed ${a.tax || '?'}`, st(r), `Use the job’s rate: ${a.want || '?'}`),
        step('➕', 'Rep', 'The same add-on on a tax-exempt job, saved as the screen sends it (13%)', `Taxed ${b.tax || '?'}`, st(r), `Exempt: ${b.want || '?'}`),
      ],
    };
  },

  F28: (r) => {
    const t = r?.table?.rows || [];
    const p = t[0] || {};
    return {
      headline: `A $1,200 plumbing line was reassigned to a second plumber. Payables still say the first plumber is owed ${p.example || '?'}, and both plumbers see the job on their invoicing page.`,
      impact_big: hit(r) ? 'The wrong plumber gets paid' : 'One answer: the new plumber is owed',
      steps: [
        step('🔧', 'Admin', 'The plumbing line is moved to the second plumber', 'In the scope editor', 'info'),
        step('💼', 'Finance', 'Payables: the first plumber is owed', `First ${p.example || '?'}, second ${p.other || '?'}`, st(r), 'The second plumber is owed it'),
        step('👀', 'Subcontractor', 'Both plumbers see the job', `First: ${(t[1] || {}).example || '?'}, second: ${(t[1] || {}).other || '?'}`, st(r), 'Only the second plumber'),
      ],
    };
  },
};
