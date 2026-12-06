// Story strips for the Materials & Purchasing stage (M.., R.., PO..).
// Recipient lists are shown as counts, never as addresses.
import { step, hit, st, grab, num, money, short, rows, sent } from './_lib.mjs';

const nSent = (r) => sent(r).length;
const subj = (r, n = 0) => short(sent(r)[n]?.subject || '', 90);
const okIf = (r) => (hit(r) ? 'bad' : 'ok');
const yes = (s, re) => grab(s, re, '') === 'yes';

export default {
  // ------------------------------------------------------------ rough materials list
  M01: (r) => {
    const q = grab(r.observed, /quantity (\d+) at/, '?');
    const price = grab(r.observed, /at (\$[\d,]*\d(?:\.\d\d)?)/, '?');
    const allow = grab(r.observed, /allowance (\$[\d,]*\d(?:\.\d\d)?)/, '?');
    const storeOnly = grab(r.observed, /store only would be (\$[\d,]*\d(?:\.\d\d)?)/, '?');
    const sq = grab(r.observed, /studs store (\d+)/, '?');
    const shq = grab(r.observed, /shop (\d+)/, '?');
    return {
      headline: `The AI advisor’s list says buy ${sq} studs at the store and take ${shq} from the shop’s own stock. The job’s material order gets one line for ${q} studs (${allow}), so a PO sent from the Edit PO page asks the store for the shop’s ${shq} too.`,
      impact_big: `Store asked for ${q} studs instead of ${sq}: ${allow} instead of ${storeOnly}`,
      steps: [
        step('🤖', 'AI', 'The advisor saves the rough list', `Studs: store ${sq}, shop ${shq}`, 'ok'),
        step('⚙️', 'App', 'The order line adds store and shop together', `Quantity ${q} at ${price}`, st(r), `Ask the store for ${sq} only`),
        step('💸', 'Purchasing', 'A PO sent from the Edit PO page buys the shop stock again', `${allow} (store only: ${storeOnly})`, st(r)),
      ],
    };
  },

  M02: (r) => ({
    headline: `The AI advisor writes "6" cement boards as text. The app saves ${grab(r.observed, /list store qty (\d+)/, '?')} on the list and orders ${grab(r.observed, /Cement board: [^.]*order qty (\d+)/, '?')}; a vapour barrier set to 0 (not needed) is ordered as ${grab(r.observed, /Vapour barrier: [^.]*order qty (\d+)/, '?')} too. The crew is short of boards and an unneeded item is bought.`,
    impact_big: 'Wrong quantities ordered: 1 board instead of 6, plus an item not needed',
    steps: [
      step('🤖', 'AI', 'The materials advisor writes quantities as text', 'Cement board "6", vapour barrier 0', 'info'),
      step('📝', 'App', 'The list keeps only real numbers', `Cement board on the list: ${grab(r.observed, /list store qty (\d+)/, '?')}`, st(r), 'Read "6" as 6'),
      step('📦', 'App', 'The order falls back to 1', short(grab(r.observed, /Cement board: [^.]*order (qty \d+ \([^)]+\))/, '?'), 60) + ' · vapour barrier ' + short(grab(r.observed, /Vapour barrier: [^.]*order (qty \d+ \([^)]+\))/, '?'), 60), st(r), 'Order 6; leave 0 off the order'),
    ],
  }),

  M03: (r) => ({
    headline: `The AI advisor lists the same thinset mortar twice (shower walls and floor). Saving makes ${grab(r.observed, /Order lines with that SKU: (\d+)/, '?')} separate order lines and the list check gives no warning, so if the advisor counted the same need twice, it is bought twice.`,
    impact_big: 'Same product on the order twice, nobody warned',
    steps: [
      step('📝', 'AI', 'The list has the same product twice', 'Same product code, 4 bags each', 'info'),
      step('📦', 'App', 'Two order lines are made', grab(r.observed, /Order lines with that SKU: (\d+, [^.]+)/, '?'), st(r), 'One line, or a warning'),
      step('🔎', 'App', 'The list check does not mention it', `Duplicate warning: ${grab(r.observed, /Duplicate warning in the validation report: (\w+)/, '?')}`, st(r)),
    ],
  }),

  M04: (r) => ({
    headline: 'The AI advisor saves a job’s rough list again (a re-run). The app deletes the order lines already sent to the vendor and writes new ones that look never sent, so the same materials can be ordered twice and the record of what was sent is gone.',
    impact_big: 'Record of what was sent to the vendor wiped; can be ordered again',
    steps: [
      step('📤', 'Purchasing', 'Order lines already sent to the vendor', `${grab(r.observed, /Rough lines before: (\d+)/, '?')} lines, all sent`, 'ok'),
      step('🤖', 'AI', 'The advisor saves the list again', 'A re-run for the same job', 'info'),
      step('🗑️', 'App', 'All lines deleted and re-created', `Original lines kept: ${grab(r.observed, /(\d+) of the original ids kept/, '?')}; with a PO sent date: ${grab(r.observed, /(\d+) with a PO sent date/, '?')}`, st(r), 'Keep sent lines, or refuse / warn'),
    ],
  }),

  M05: (r) => {
    const tot = grab(r.observed, /stored total (\$[\d,]*\d(?:\.\d\d)?)/, '?');
    const lines = grab(r.observed, /lines add up to (\$[\d,]*\d(?:\.\d\d)?)/, '?');
    return {
      headline: `The AI advisor saves a ${lines} rough list, but the job’s material order keeps a saved total of ${tot}. The Purchasing Hub and the alerts read that total, so the order is never put up for the finance approval required from $5,000.`,
      impact_big: `${lines} order not flagged for finance approval`,
      steps: [
        step('🤖', 'AI', 'The advisor saves the rough list', `Lines total ${lines}`, 'info'),
        step('⚙️', 'App', 'The order’s saved total is not updated', `Saved total ${tot}`, st(r), `Total ${lines}`),
        step('🔓', 'Finance', 'Not put up for approval', `Approval: ${grab(r.observed, /approval status (\w+)/, '?').replace(/_/g, ' ')} (only the Edit PO page adds the lines up)`, st(r), 'Over $5,000 needs finance approval'),
      ],
    };
  },

  M12: (r) => ({
    headline: 'A job is cancelled, then its documentation is marked complete. The app still starts the AI materials advisor for it (a paid run), which goes on to build a materials list and order for work that will never happen.',
    impact_big: 'Paid AI run and a materials order for a cancelled job',
    steps: [
      step('🚫', 'Customer', 'The job is cancelled', grab(r.observed, /"quote_number":"([^"]+)"/, ''), 'info'),
      step('📄', 'Office', 'Its documentation check is marked complete', '', 'info'),
      step('🤖', 'App', 'The materials advisor is started anyway', `Runs for the cancelled job: ${grab(r.observed, /cancelled quote: (\d+)/, '?')}`, st(r), 'Start nothing for a cancelled job'),
    ],
  }),

  M15: (r) => ({
    headline: 'The rough list keeps the grout colour "BRIGHT WHITE", but on live the copy onto the job’s material order is thrown away (it has no place for a colour). A PO sent from the Edit PO page asks for grout with no colour, so the wrong colour can be bought.',
    impact_big: 'PO from the Edit PO page has no colour: wrong grout or caulk bought',
    steps: [
      step('🤖', 'AI', 'A list row has a colour', `List colour: "${grab(r.observed, /List item colour: "([^"]*)"/, 'BRIGHT WHITE')}"`, 'ok'),
      step('📦', 'App', 'The order line has no place for a colour', `Colour kept on the order line on live: ${grab(r.observed, /in MaterialLineItem: (\w+)/, 'no')}`, st(r), 'Keep the colour on the order line'),
      step('🛒', 'Purchasing', 'The PO from the Edit PO page shows no colour', 'Only the Rough Materials screens, which read the list, show it', st(r, 'warn')),
    ],
  }),

  M16: (r) => {
    const parts = (r.observed.match(/"[^"]+" -> \$[\d,.]+/g) || []).map((x) => x.replace(' -> ', ' saved as '));
    return {
      headline: `When the AI advisor writes a price as text without a comma, the app keeps only the first 3 digits: ${parts.slice(0, 2).join(', ') || '"1299.99" saved as $129'}. Expensive items go on the order at about a tenth of their cost, so the job cost is far too low.`,
      impact_big: 'Prices saved at a tenth of their value',
      steps: [
        step('🤖', 'AI', 'Prices come in as text', '"1299.99", "$2500", "1,299.99"', 'info'),
        step('⚙️', 'App', 'The app reads at most 3 digits before a comma', short(parts.join(' · ').replace(/.$/, ''), 150), st(r), 'Save the price as written'),
        step('💸', 'Purchasing', 'Budgets and POs use the wrong price', '', st(r, 'warn')),
      ],
    };
  },

  M17: (r) => {
    const tot = grab(r.observed, /in total: (\d+)/, '?');
    return {
      headline: `A job has two material orders (left behind when two saves of its list ran at the same moment). Saving the list again cleans only one, so the old 12 studs stay on the other: ${tot} studs on the job instead of 14, and both orders can be sent.`,
      impact_big: 'Old list still on a second order: materials bought twice',
      steps: [
        step('📦', 'App', 'One job has two material orders', short(grab(r.observed, /Order 1: ([^.]+)\./, ''), 80), 'info'),
        step('🤖', 'AI', 'The advisor saves the list again with 14 studs', '', 'info'),
        step('⚙️', 'App', 'Only one order is cleaned', short(grab(r.observed, /Order 2: ([^.]+)\./, ''), 80), st(r), 'Remove old lines from both, or merge the orders'),
        step('🛒', 'Purchasing', `${tot} studs on the job`, 'Should be 14', st(r)),
      ],
    };
  },

  M13: (r) => ({
    headline: `The AI advisor runs out of its 60 minutes and is told to save what it has. That partial list (${grab(r.observed, /with (\d+) items/, '?')} items here) is marked Completed like a full one, so purchasing orders from a list that may miss whole rooms. A run that stalls 6 times is marked Failed and its work is lost.`,
    impact_big: 'A partial materials list is marked complete',
    steps: [
      step('🤖', 'AI', 'The advisor runs past 60 minutes', 'Told to stop and save what it has', 'info'),
      step('📝', 'AI', 'It saves only part of the list', `Items: ${grab(r.observed, /with (\d+) items/, '?')}`, 'info'),
      step('✅', 'App', 'The run is marked complete like a full list', `Marked cut short: ${grab(r.observed, /cut short: ([^(]+)\(/, 'none').trim()}`, st(r), 'Mark it cut short and tell the PM'),
      step('🗑️', 'App', 'A run that used all retries is failed', short(grab(r.observed, /run 2 is "[^"]+": "([^"]*)"/, ''), 80), st(r), 'Keep what the AI produced, or tell the PM what was lost'),
    ],
  }),

  M14: (r) => ({
    headline: 'When the AI advisor stalls, the app sends it a “continue” message and should then wait 60 seconds. The live database has no place to keep that time, so two “continue” messages can go out seconds apart, making the AI repeat rows or use up its 6 tries and fail.',
    impact_big: 'Repeated “continue” messages: duplicate rows or failed runs',
    steps: [
      step('🤖', 'AI', 'A materials run looks stalled', '', 'info'),
      step('⚙️', 'App', 'Two checks may both send "continue"', 'A 60-second wait should stop the second', 'info'),
      step('💾', 'App', 'The time of the last message is thrown away on live', `Not kept on live: ${grab(r.observed, /entity lacks: ([^.]+)\./, '?')}`, st(r), 'Keep the time where the database stores it'),
      step('🔁', 'App', 'Second "continue" sent seconds later', `Messages sent: ${grab(r.observed, /messages sent: (\d+)/, '?')}`, st(r), 'Wait 60 seconds'),
    ],
  }),

  M19: (r) => ({
    headline: 'The AI materials advisor is told to include a change order the customer has not signed ("Add second niche", $1,800), and a $0 "Remove heated floor" line is shown to it as extra work. Materials can be bought for work not agreed or already removed.',
    impact_big: 'Materials ordered for work not yet sold',
    steps: [
      step('📄', 'Rep', 'A change order is sent to the customer, not signed', '"Add second niche" $1,800; "Remove heated floor" $0', 'info'),
      step('🤖', 'App', 'The advisor is told to include it', `Unsigned add-on included: ${grab(r.observed, /unsigned change order: (\w+)/, '?')}`, st(r), 'Only signed add-ons'),
      step('➕', 'App', 'The removal is shown as an addition', short(grab(r.observed, /Removal line as sent: "([^"]*)"/, ''), 90), st(r), 'Mark it as a removal'),
    ],
  }),

  M18: (r) => ({
    headline: 'Finance cancels a job. Its own PO is rejected, but its add-on stays Sold with its PO still open, and a new materials list and order can still be saved for the cancelled job, so materials can be bought for work the customer cancelled.',
    impact_big: 'Cancelled job: add-on materials still get ordered',
    steps: [
      step('🚫', 'Finance', 'Finance cancels the job', `Job: ${grab(r.observed, /Main job "([^"]+)"/, '?')}; its PO: ${grab(r.observed, /its PO approval "([^"]+)"/, '?')}`, 'ok'),
      step('📎', 'App', 'The add-on is not touched', `Add-on: ${grab(r.observed, /Add-on "([^"]+)"/, '?')}; its PO: ${grab(r.observed, /Add-on "[^"]+", its PO approval "([^"]+)"/, '?')}`, st(r), 'Cancel the add-on and reject its PO'),
      step('📝', 'App', 'A materials list is still saved for it', `Lists: ${grab(r.observed, /lists for the cancelled job: (\d+)/, '?')}; order lines: ${grab(r.observed, /rough order lines: (\d+)/, '?')}`, st(r), 'Refuse saves for a cancelled job'),
    ],
  }),

  M20: (r) => ({
    headline: 'On a scope change ("Add a shower niche"), the AI that works out the extra materials is told the job has no photos ("(none)"), though a site photo is attached. It guesses, so items can be missed or wrong.',
    impact_big: 'Scope-change materials guessed without the photos',
    steps: [
      step('📷', 'PM', 'The job has a site photo', '"wall to be opened for a 12x24 niche"', 'info'),
      step('📋', 'PM', 'A scope change is marked', '"Add a shower niche"', 'info'),
      step('🤖', 'App', 'The photo descriptions are never fetched', `Photo section: "${short(grab(r.observed, /reads "([^"]*)"/, '(none)'), 60)}"`, st(r), 'Include the photo descriptions'),
    ],
  }),

  M21: (r) => {
    const nums = grab(r.observed, /Numbers sent to Twilio: ([^.]+)\./, '?');
    return {
      headline: `A PM texts the material list to "(555) 010-0001 x22". The extension is glued onto the number, so the text goes to ${nums.split(',')[0] || 'an international number'} (outside North America), not the customer, and the text has no "reply STOP" line.`,
      impact_big: 'Texts to wrong numbers, no opt-out',
      steps: [
        step('📱', 'PM', 'The material list is sent by text', '"(555) 010-0001 x22" and "010-0001"', 'info'),
        step('⚙️', 'App', 'The extension is glued onto the number', `Sent to: ${nums}`, st(r), 'Drop the extension; refuse a short number'),
        step('💬', 'Customer', 'The text has no opt-out wording', `STOP wording: ${grab(r.observed, /STOP wording: (\w+)/, '?')}`, st(r), 'Add "Reply STOP to opt out"'),
      ],
    };
  },

  M22: (r) => {
    const ok = (r.observed.match(/\d+ KB converted/g) || []).join(', ');
    const bad = (r.observed.match(/\d+ KB failed/g) || []).join(', ');
    return {
      headline: `Purchasing sends a PO to the vendor. If its PDF is large (in the test ${ok.replace(/ converted/g, '').replace(/, /g, ' and ') || '?'} worked; ${bad.replace(/ failed/g, '').replace(/, /g, ' and ') || '?'} failed), the app crashes while attaching it, so the vendor never receives the order and the job’s materials are not ordered.`,
      impact_big: 'Large POs never reach the vendor',
      steps: [
        step('📤', 'Purchasing', 'Purchasing sends a PO to the vendor', 'The PO is turned into a PDF', 'info'),
        step('📄', 'App', 'Small PDFs attach fine', ok || '?', 'ok'),
        step('💥', 'App', 'Larger PDFs crash the attachment step', bad || '?', st(r), 'Every size attaches'),
        step('🏪', 'Vendor', 'The vendor never gets the order', 'The send ends failed or retrying', st(r)),
      ],
    };
  },

  // ------------------------------------------------------------ list checks and approvals
  R01: (r) => ({
    headline: 'The list checker looks for the word "sanded", and "unsanded" contains it, so a list that correctly has unsanded wall grout gets a "sanded grout selected" warning. PMs learn to ignore the checklist, real warnings included.',
    impact_big: 'False warning on a correct list',
    steps: [
      step('📝', 'AI', 'The list has unsanded wall grout', 'Correct for walls', 'ok'),
      step('🔎', 'App', 'The check finds "sanded" inside "unsanded"', short(grab(r.observed, /Grout: (\w+ - "[^"]+")/, '?'), 100), st(r, 'warn'), 'Pass: unsanded grout with tile'),
      step('✅', 'App', 'The other checks work', `Missing screws caught: ${grab(r.observed, /DensShield fasteners: (\w+)/, '?')}`, 'ok'),
    ],
  }),

  R02: (r) => ({
    headline: 'Purchasing can approve the rough list it then orders from, while a senior PM is refused on the same Approve button but allowed on the manual sign-off. Who can sign off depends on the button, so the second check can be skipped.',
    impact_big: 'Who can approve depends on the button',
    steps: [
      step('✅', 'App', 'Approve button on the list', 'Admin, purchasing, PM', 'info'),
      step('✍️', 'App', 'Manual sign-off', 'Admin, PM, senior PM', 'info'),
      step('⚖️', 'App', 'Roles treated differently', short(grab(r.observed, /two paths: ([^.]+)\./, '?').replace('po_orderer', 'purchasing').replace('senior_project_manager', 'senior PM'), 80), st(r, 'warn'), 'Same roles on both (owner decides which)'),
      step('🚫', 'Rep', 'Sales reps refused by both', `Rep approved anything: ${grab(r.observed, /Sales rep approved anything: (\w+)/, '?')}`, 'ok'),
    ],
  }),

  R03: (r) => ({
    headline: 'A job has its original rough list and a later scope-change list. The PM’s manual sign-off approves only the change list and then says "already approved", so the job looks approved while its original list was never signed off.',
    impact_big: 'Original materials list stuck unapproved',
    steps: [
      step('📝', 'App', 'The job has the original list and a change list', '', 'info'),
      step('✍️', 'PM', 'The PM signs off', 'Only the change list is approved', st(r), 'Approve both, or ask which'),
      step('🔁', 'PM', 'Signing off again', '"already approved"', st(r)),
      step('📋', 'App', 'Original list still not approved', `Original: ${grab(r.observed, /Original list: (\w+)/, '?')}; change: ${grab(r.observed, /delta list: (\w+)/, '?')}`, st(r)),
    ],
  }),

  R04: (r) => ({
    headline: 'When a PM approves a materials list, every purchasing user is told once, and nobody else; saving again does not repeat it.',
    impact_big: hit(r) ? 'Approval alerts go wrong' : 'Works: purchasing told once',
    steps: [
      step('✅', 'PM', 'The PM approves the list', '', 'ok'),
      step('📧', 'Purchasing', `${nSent(r)} purchasing users emailed`, subj(r), okIf(r)),
      step('💾', 'PM', 'The list is saved again', `Second save: ${grab(r.observed, /Second save: [^,]*?"skipped":"([^"]+)"/, '?')}`, okIf(r)),
    ],
  }),

  R05: (r) => ({
    headline: 'Anyone on the internet who knows the app’s address — no login needed — can make the app tell purchasing a rough list is approved and ready to order, while the real list is not approved, so an unchecked list can be ordered.',
    impact_big: 'Anyone on the internet, with no login, can trigger fake "approved, order now"',
    steps: [
      step('🌐', 'No login needed', 'A made-up request with fake list details', 'Hand-made request, no login', st(r), 'Refuse it'),
      step('📧', 'App', 'Purchasing is told "approved, ready to order"', subj(r), st(r)),
      step('📋', 'App', 'The real list is not approved', `Real status: ${grab(r.observed, /Real list status: (\w+)/, '?')}`, st(r), 'Check the real list first'),
    ],
  }),

  R06: (r) => ({
    headline: 'A PM newly assigned to a job is emailed that its rough list "awaits your review" even when it is already approved, so the PM re-checks a list purchasing is already ordering from, or learns to ignore these emails.',
    impact_big: 'PMs asked to review work already done',
    steps: [
      step('👷', 'App', 'A PM is assigned after the deposit', '', 'info'),
      step('📧', 'PM', 'Job with an unreviewed list: email sent', subj(r, 0), 'ok'),
      step('📧', 'PM', 'Job with an approved list: same email', subj(r, 1), st(r), 'No "awaiting review" for an approved list'),
      step('⏸️', 'App', 'Job without a deposit: nothing', '', 'ok'),
    ],
  }),

  R07: (r) => ({
    headline: `A job has two scope changes. On the second, the AI is not shown what the first change added, so it adds the same Kerdi band roll again: ${grab(r.observed, /Kerdi band lines on the order: (\d+)/, '?')} Kerdi band lines on the order, and the item is bought twice.`,
    impact_big: 'Same item ordered twice after two changes',
    steps: [
      step('📋', 'PM', 'Scope change 1 adds items', short(grab(r.observed, /Change 1: "([^"]+)"/, ''), 80), 'ok'),
      step('📋', 'PM', 'Scope change 2', 'The AI is shown only the original list', st(r), 'Show the earlier change items too'),
      step('🤖', 'AI', 'The AI adds the Kerdi band again', short(grab(r.observed, /Change 2: "([^"]+)"/, ''), 80), st(r)),
      step('🛒', 'Purchasing', 'Two Kerdi band lines on the order', `Lines: ${grab(r.observed, /Kerdi band lines on the order: (\d+)/, '?')}`, st(r)),
    ],
  }),

  R08: (r) => ({
    headline: 'A PM can delete an approved rough list whose lines were already sent to the vendor. Its order lines disappear with it, so the record of what was ordered is gone and the materials can be ordered again.',
    impact_big: 'Approved, already-ordered list deleted',
    steps: [
      step('🚫', 'Rep', 'A sales rep tries to delete: refused', grab(r.observed, /Rep: (HTTP \d+)/, ''), 'ok'),
      step('🗑️', 'PM', 'A PM deletes the approved list', `Items deleted: ${grab(r.observed, /"rough_items_deleted":(\d+)/, '?')}`, st(r), 'Refuse when lines were already sent'),
      step('📦', 'App', 'Sent order lines gone too', `Order lines: ${grab(r.observed, /Rough order lines: (\d+ before \(all sent\), \d+ after)/, '?')}`, st(r)),
    ],
  }),

  R09: (r) => ({
    headline: 'In the advisor chat, instructions are saved as standing guidance, questions are not, and sales reps are refused.',
    impact_big: hit(r) ? 'Advisor chat saves the wrong things' : 'Works: only real instructions are kept',
    steps: [
      step('🚫', 'Rep', 'A sales rep is refused', grab(r.observed, /Rep: (HTTP \d+)/, ''), okIf(r)),
      step('💬', 'PM', 'An instruction is saved for future lists', short(grab(r.observed, /Notes: \d+ \("([^"]+)"/, ''), 90), okIf(r)),
      step('❓', 'PM', 'A question is not saved', `Question saved: ${grab(r.observed, /question saved (\w+)/, '?')}`, okIf(r)),
    ],
  }),

  R10: (r) => ({
    headline: 'Payment 1 starts one materials run, and the 5-minute check closes it once the list is saved, but only when the check runs as an admin.',
    impact_big: 'Materials runs may never close on live',
    steps: [
      step('💳', 'Finance', 'Payment 1 verified: one run starts', 'A second trigger re-uses it', 'ok'),
      step('⏰', 'App', 'The 5-minute check without admin rights', `No login: ${grab(r.observed, /Schedule no user: (HTTP \d+)/, '?')} · automation account: ${grab(r.observed, /as service account: (HTTP \d+)/, '?')}`, 'warn', 'Run whatever identity the schedule uses'),
      step('✅', 'Admin', 'As an admin it closes the run', `Run completed, list linked: ${grab(r.observed, /list linked (\w+)/, '?')}`, 'ok'),
      step('🔎', 'Check', 'Needs a look at the live run history', 'Which identity Base44 uses is unknown', 'info'),
    ],
  }),

  R11: (r) => {
    const e = sent(r)[0];
    return {
      headline: `Anyone with a login, whatever their role (even a subcontractor), can send an email from the company's address with any content to any address: here "${e?.subject || '?'}" to an outside address.`,
      impact_big: 'Fake emails (e.g. fake invoices) sent from the company’s own address',
      steps: [
        step('🔧', 'Subcontractor', 'A subcontractor writes their own email', `Subject: "${short(e?.subject, 60)}"`, st(r), 'Refuse: only staff, only materials reports'),
        step('📧', 'App', 'The app sends it from the company domain', `To: ${Array.isArray(e?.to) ? e.to.join(', ') : e?.to || '?'}`, st(r)),
        step('🌐', 'Outside address', 'The outside address gets a real Tri Coast email', '', st(r)),
      ],
    };
  },

  R12: (r) => ({
    headline: `Anyone with a login, whatever their role (even a subcontractor), can rewrite how long the AI took to make a job’s rough list (here ${grab(r.observed, /\(was (\d+)\)/, '?')} s became ${grab(r.observed, /list now (\d+)s/, '?')} s, shown under “Generated In”) and can make the company’s Google account create rough-material sheets.`,
    impact_big: 'Any login, whatever its role, can falsify advisor timing and create company Google Sheets',
    steps: [
      step('🔧', 'Subcontractor', 'A subcontractor calls three helpers', 'Only a login is checked', st(r), 'Refuse non-staff'),
      step('⏱️', 'App', 'Generation time rewritten', short(grab(r.observed, /Generation time: HTTP \d+, (list now [^.]+)\./, '?'), 60), st(r), 'Keep the real time'),
      step('📄', 'App', 'A Google Sheet is made for the subcontractor', `HTTP ${grab(r.observed, /Sheet: HTTP (\d+)/, '?')}; on live a copy of the template in the company account`, st(r), 'Refuse non-staff'),
    ],
  }),

  // ------------------------------------------------------------ alerts
  M06: (r) => ({
    headline: 'The daily “materials at risk” email counts every job one day further away than it is, so a job starting in exactly 7 days with materials not received is left out and purchasing gets a day less warning.',
    impact_big: 'Job a week out missing from the risk alert',
    steps: [
      step('📅', 'App', 'Two jobs start within 7 days, materials not in', 'In 6 and 7 days', 'info'),
      step('⚙️', 'App', 'The day count is one too high', `6-day job shown as: ${grab(r.observed, /Q-TEST-0006 listed: \w+, as (\w+)/, '?')}`, st(r), 'Count 6 days as 6'),
      step('📧', 'Purchasing', 'The 7-day job is not in the alert', `Listed: ${grab(r.observed, /Q-TEST-0007 listed: (\w+)/, '?')} · ${nSent(r)} emails`, st(r), 'Both jobs listed'),
    ],
  }),

  M07: (r) => ({
    headline: 'The “materials at risk” email checks only finish items. A job starting in 3 days whose finish item is received but none of its rough materials (studs, mortar) is treated as ready, so nobody is warned before the crew arrives.',
    impact_big: 'Job starts with no rough materials, no alert',
    steps: [
      step('📦', 'App', 'Rough materials ordered, none received', `Rough lines: ${grab(r.observed, /Rough lines: (\d+)/, '?')}, received ${grab(r.observed, /received (\d+), linked/, '?')}`, 'info'),
      step('⚙️', 'App', 'The alert checks only finish materials', 'Finish line received: yes', st(r), 'Check rough materials too'),
      step('🔕', 'Purchasing', 'No alert', short(grab(r.observed, /"([^"]+)"/, ''), 80), st(r)),
    ],
  }),

  M08: (r) => ({
    headline: 'A $7,200 PO is waiting for finance approval and the job starts in 5 days. Once a small $300 add-on PO is added to the job, the approval reminder looks only at the newest PO and finance is not reminded.',
    impact_big: '$7,200 PO waits with no reminder to finance',
    steps: [
      step('📦', 'Purchasing', 'A $7,200 PO waits for approval', 'Job starts in 5 days', 'info'),
      step('➕', 'Purchasing', 'A newer $300 add-on PO is added to the job', 'No approval needed', 'info'),
      step('🔕', 'App', 'The alert sees only the newest PO', short(grab(r.observed, /First run: "([^"]+)"/, '?'), 80), st(r), 'Alert finance about every waiting PO'),
      step('✅', 'App', 'Without the newer PO it does alert', short(grab(r.observed, /Control run: "([^"]+)"/, '?'), 70), 'ok'),
    ],
  }),

  PO11: (r) => ({
    headline: 'The “starting within 14 days” purchasing alert counts every job a day further away than it is, so a job in exactly 14 days with unfinished purchasing tasks is left out and a job in 13 days shows "14d".',
    impact_big: 'Job two weeks out missed by purchasing',
    steps: [
      step('📅', 'App', 'Jobs in 13, 14 and 15 days with open purchasing tasks', '', 'info'),
      step('⚙️', 'App', 'Day count rounds up', `13-day job listed as: ${grab(r.observed, /\(13 days\): listed as (\w+)/, '?')}`, st(r, 'warn'), 'Show 13d'),
      step('🔕', 'Purchasing', 'The 14-day job is not listed', `14-day job: ${grab(r.observed, /\(14 days\): ([^;]+);/, '?')}`, st(r), 'List it'),
    ],
  }),

  PO12: (r) => ({
    headline: `A job whose materials are ${grab(r.observed, /"material_pct":"([\d.]+)"/, '?')}% of the price alerts finance once; autosaves do not repeat it; reps cannot see the list.`,
    impact_big: hit(r) ? 'High-cost alert goes wrong' : 'Works: finance told once about high material cost',
    steps: [
      step('💰', 'App', 'Materials over 30% of the job price', `${grab(r.observed, /"material_pct":"([\d.]+)"/, '?')}%`, 'info'),
      step('🔔', 'Finance', 'Finance and admins alerted', `${grab(r.observed, /"notified":(\d+)/, '?')} people`, okIf(r)),
      step('💾', 'App', 'Autosave: no repeat', `New notices: ${grab(r.observed, /(\d+) new notice/, '?')}`, okIf(r)),
      step('🚫', 'Rep', 'A sales rep is refused the list', grab(r.observed, /List as rep: (HTTP \d+)/, ''), okIf(r)),
    ],
  }),

  PO13: (r) => ({
    headline: `A PM ticks "received on site" on 3 lines of a sold job, and every purchasing user gets ${grab(r.observed, /now has (\d+) notice/, '?')} "material updated" notices, though nothing to order changed.`,
    impact_big: 'Notice noise buries real changes',
    steps: [
      step('✔️', 'PM', 'PM ticks "received" on 3 lines', 'Nothing to order changed', 'info'),
      step('🔔', 'App', 'Each tick notifies purchasing', `${grab(r.observed, /now has (\d+) notice/, '?')} notices each`, st(r), 'No notice: nothing purchasing orders changed'),
      step('✅', 'App', 'Add-on jobs already check this', `Add-on: ${grab(r.observed, /Add-on: "[^"]+", (\d+ notice)/, '?')}`, 'ok'),
    ],
  }),

  PO14: (r) => ({
    headline: 'A price change on a line already sent to the vendor reaches purchasing only in the 5 pm summary, with no "PO already sent" warning.',
    impact_big: 'Vendor may ship at the old price',
    steps: [
      step('✏️', 'PM', 'A price changes on a line already on a sent PO', '', 'info'),
      step('🕔', 'App', 'Logged for the evening summary', short(grab(r.observed, /Digest 1: "([^"]+)"/, '?'), 80), 'ok'),
      step('⚠️', 'App', 'No "already sent" warning', `Mentions the sent PO: ${grab(r.observed, /mentions the PO already sent: (\w+)/, '?')}`, 'warn', 'Alert purchasing at once (owner decides)'),
    ],
  }),

  M09: (r) => ({
    headline: 'Before a PO goes out, prices that moved more than 5% are flagged and small moves are ignored.',
    impact_big: hit(r) ? 'Price changes missed' : 'Works: big price changes are caught',
    steps: [
      step('🔎', 'App', 'Each price re-checked against Home Depot', `Checked: ${grab(r.observed, /Checked (\d+) items/, '?')}`, 'info'),
      step('⚠️', 'App', 'Big moves flagged', short(grab(r.observed, /changes: ([^.]+\.\d+[^.]*\.\d+ \([^)]+\))/, grab(r.observed, /changes: (.+?)\. AI/, '?')), 130), okIf(r)),
      step('✅', 'App', 'Studs (+3%) not flagged', '', okIf(r)),
    ],
  }),

  M10: (r) => ({
    headline: `Purchasing logs a return of 10 toilet flanges when only 4 were ordered, then logs the same return again. Both are accepted, so finance is asked for ${grab(r.observed, /total credit pending (\$[\d,]*\d(?:\.\d\d)?)/, '?')} of credit for 4 flanges that cost $50.`,
    impact_big: `${grab(r.observed, /total credit pending (\$[\d,]*\d(?:\.\d\d)?)/, '?')} credit asked for 4 flanges worth $50`,
    steps: [
      step('↩️', 'Purchasing', 'A return of 10 is logged (4 were ordered)', `Credit ${grab(r.observed, /credit (\$[\d,]*\d(?:\.\d\d)?)/, '?')}`, st(r), 'Refuse more than was ordered'),
      step('↩️', 'Purchasing', 'The same return is logged again', 'Accepted', st(r), 'Catch the repeat'),
      step('📧', 'Finance', `Finance emailed ${nSent(r)} times`, subj(r), st(r)),
    ],
  }),

  M11: (r) => ({
    headline: 'Two different customers are both called Pat Example. A sales rep merges their POs and it is accepted, so one job’s PO now sits under the other job’s order and materials or costs can go to the wrong job.',
    impact_big: 'Two customers’ orders tied together',
    steps: [
      step('📦', 'App', 'Two jobs, same customer name, different addresses', '1 EXAMPLE STREET · 99 OTHER ROAD', 'info'),
      step('🔗', 'Rep', 'A sales rep merges the two POs: accepted', `POs linked under the first: ${grab(r.observed, /"childCount":(\d+)/, '?')}`, 'warn', 'Same job or address, purchasing role only (owner decides)'),
    ],
  }),

  // ------------------------------------------------------------ purchase orders
  PO01: (r) => ({
    headline: 'A $9,200 PO is still waiting for finance approval, yet purchasing, and even a sales rep, can send it to the vendor: the app queues it with no approval check, so a large order can go out that nobody approved.',
    impact_big: '$9,200 order sent without approval',
    steps: [
      step('⏳', 'App', 'PO waits for approval', 'Status: pending approval', 'info'),
      step('📤', 'Purchasing', 'Purchasing sends it anyway', `Queued: ${grab(r.observed, /Purchasing: HTTP \d+, queued: (\w+)/, '?')}`, st(r), 'Refuse until approved'),
      step('👷', 'Rep', 'A sales rep sends it too', `Queued: ${grab(r.observed, /Sales rep: HTTP \d+, queued: (\w+)/, '?')}`, st(r), 'Refuse sales reps'),
    ],
  }),

  PO02: (r) => {
    const amt = grab(sent(r)[0]?.subject, /· (\$[\d,]*\d(?:\.\d\d)?)/, '?');
    return {
      headline: `Anyone on the internet who knows the app’s address — no login needed — can make the app tell approvers a $9,200 PO is ${amt}. The right approvers get it, but the amount is whatever the request says.`,
      impact_big: `Approvers told ${amt} for a $9,200 order`,
      steps: [
        step('🌐', 'No login needed', 'A request with no login and a fake amount', amt, st(r), 'Refuse without a login'),
        step('⚙️', 'App', 'The app trusts the amount', 'Not read from the PO', st(r), 'Read the amount from the PO'),
        step('📧', 'Finance', `${nSent(r)} approvers emailed`, subj(r), st(r)),
      ],
    };
  },

  PO03: (r) => ({
    headline: 'Every vendor PO is copied to all purchasing users plus one staff address written into the code; changing it needs a developer.',
    impact_big: 'Who is copied on POs is hidden in code',
    steps: [
      step('📤', 'Purchasing', 'A PO goes to a vendor', '', 'info'),
      step('📧', 'App', 'Copies added', `${grab(r.observed, /(\d+) address\(es\)/, '?')} addresses, ${grab(r.observed, /(\d+) address\(es\) that come from the code/, '?')} from the code`, 'warn', 'A setting, not code (owner decides)'),
    ],
  }),

  PO04: (r) => ({
    headline: 'The PO PDF is made correctly, and when the PDF service is down the user gets a clear error instead of silence.',
    impact_big: hit(r) ? 'PDF failures hidden' : 'Works: PDF made, outages reported',
    steps: [
      step('📄', 'Purchasing', 'Download PO PDF', grab(r.observed, /Normal: (HTTP \d+)/, ''), okIf(r)),
      step('🔌', 'App', 'PDF service down: clear error', short(grab(r.observed, /Service down: HTTP \d+ "([^"]+)"/, '?'), 80), okIf(r)),
    ],
  }),

  PO05: (r) => ({
    headline: 'A sales rep can raise a material request (only admin, PM and scheduling should). When purchasing cancels a request, the line it added to the job’s order stays, so the cancelled item can still be bought.',
    impact_big: 'Cancelled requests still get ordered',
    steps: [
      step('👷', 'Rep', 'A sales rep raises material requests', `Order lines added: ${grab(r.observed, /(\d+) order line\(s\) created/, '?')}`, st(r), 'Only admin, PM, scheduling'),
      step('🚫', 'Purchasing', 'Purchasing cancels a request', `Request: ${grab(r.observed, /request now "(\w+)"/, '?')}`, 'ok'),
      step('📦', 'App', 'Its order line stays', `"${grab(r.observed, /order line "([^"]+)" is STILL/, '?')}" still on the order`, st(r), 'Remove or flag the line'),
    ],
  }),

  PO06: (r) => ({
    headline: 'The "materials complete, ready for PO" alert can be sent by a sales rep, for a quote not yet sold, again and again.',
    impact_big: 'Purchasing told to order for unsold jobs',
    steps: [
      step('👷', 'Rep', 'A rep sends "materials complete" on a pending quote', `Purchasing users notified: ${grab(r.observed, /1st call: HTTP \d+ \{"success":true,"notified":(\d+)/, '?')}`, st(r), 'Only sold quotes'),
      step('🔁', 'Rep', 'Sends it again', `Purchasing now has ${grab(r.observed, /now has (\d+) "materials complete"/, '?')} notices`, st(r), 'Ignore a repeat'),
      step('✅', 'App', 'Incomplete list refused', short(grab(r.observed, /No-SKU quote: HTTP \d+ "([^"]+)"/, ''), 80), 'ok'),
    ],
  }),

  PO07: (r) => ({
    headline: 'The daily “order materials now” reminder (3 days before start) only reads start dates set per trade. A job whose start is recorded only as the overall job start date is never listed, so its materials may not be ordered in time.',
    impact_big: 'Job starts with materials never ordered',
    steps: [
      step('📅', 'App', 'Two jobs start in 3 days', 'One has per-trade dates, one only a job start date', 'info'),
      step('📧', 'App', 'The reminder lists one', `Listed: ${grab(r.observed, /Jobs listed: ([^.]+)\./, '?')}`, 'ok'),
      step('🔕', 'Purchasing', 'The other is missing', grab(r.observed, /(Q-TEST-\d+) MISSING/, '?'), st(r), 'List both'),
    ],
  }),

  PO08: (r) => ({
    headline: 'The PM’s “required materials not received” email goes out again every day, even for a job that started 90 days ago, so PMs stop reading it, including for the job that starts tomorrow.',
    impact_big: 'Daily emails for a job 3 months old',
    steps: [
      step('📋', 'App', 'Picks the right missing items', `Items right: ${grab(r.observed, /left out\): (\w+)/, '?')}`, 'ok'),
      step('📧', 'PM', 'Alerted, including a job 90 days old', `Run 1: ${grab(r.observed, /Run 1: (\d+) alert/, '?')} alerts`, st(r), 'Skip long-started jobs'),
      step('🔁', 'PM', 'Same emails next day', `Run 2: ${grab(r.observed, /Run 2: (\d+) alert/, '?')} alerts again`, st(r), 'Limit repeats'),
    ],
  }),

  PO09: (r) => ({
    headline: 'The daily delivery notice to purchasing calls an item due today "OVERDUE" and still flags an item already received on site, so purchasing chases deliveries that are on time or already there and real late ones get lost.',
    impact_big: 'False "overdue" alarms',
    steps: [
      step('📦', 'App', 'Online-ordered items with delivery dates', 'Today, tomorrow, +5 days, 3 days ago, one received', 'info'),
      step('⏰', 'App', 'Item due today', grab(r.observed, /Item due today: (\w+)/, '?'), st(r), 'Due, not overdue'),
      step('✔️', 'App', 'Item already received', grab(r.observed, /Received toilet: (\w+)/, '?'), st(r), 'Nothing for a received item'),
    ],
  }),

  PO10: (r) => ({
    headline: 'When purchasing moves an online order\'s delivery date, the right scheduler and admins get the old and new dates and the reason.',
    impact_big: hit(r) ? 'Delivery change not passed on' : 'Works: delivery changes reach scheduling',
    steps: [
      step('📦', 'Purchasing', 'Delivery date moved', `${grab(r.observed, /Previous ETA: ([A-Z][a-z]+ \d+, \d{4})/, '?')} → ${grab(r.observed, /New ETA: ([A-Z][a-z]+ \d+, \d{4})/, '?')}`, 'info'),
      step('🔔', 'App', 'Scheduling (that district) and admins told', `${grab(r.observed, /"notified":(\d+)/, '?')} people; dates right: ${grab(r.observed, /Dates and reason right: (\w+)/, '?')}`, okIf(r)),
      step('🔎', 'Check', 'Only works when run as the automation account', grab(r.observed, /No account: (HTTP \d+)/, ''), 'info'),
    ],
  }),

  PO15: (r) => ({
    headline: `When the price lookup's AI search fails the user gets an error, and a US Home Depot price (${grab(r.observed, /Lookup 2: HTTP \d+, price (\$[\d.]+)/, '?')}) is accepted and reused for a week.`,
    impact_big: 'US prices on Canadian orders',
    steps: [
      step('🔎', 'App', 'AI search down', short(grab(r.observed, /Lookup 1: (HTTP \d+)/, ''), 40) + ' error, not "not found"', st(r, 'warn'), 'Say "not found" so the user can type the price'),
      step('🇺🇸', 'AI', 'The AI answers with a US product', grab(r.observed, /Lookup 2: HTTP \d+, price (\$[\d.]+)/, '?') + ' from homedepot.com', st(r), 'Accept only homedepot.ca'),
      step('💾', 'App', 'The US price is cached for 7 days', `Cache: ${grab(r.observed, /Price cache: (\$[\d.]+)/, '?')}`, st(r)),
    ],
  }),

  PO16: (r) => ({
    headline: 'Product search removes only the link of a US product; its name and US price stay in the results, first in the list.',
    impact_big: 'US product picked for a Canadian job',
    steps: [
      step('🔎', 'PM', 'A PM searches for a product', '', 'info'),
      step('🇺🇸', 'App', 'US result kept, link blanked', short(grab(r.observed, /result\(s\): ([^|]+)\|/, '?'), 60), st(r), 'Only homedepot.ca products'),
      step('🥇', 'App', 'It is shown first', grab(r.observed, /First result: ([^.]+)\./, '?'), st(r)),
    ],
  }),

  M23: (r) => {
    const a = rows(r)[0] || {}, b = rows(r)[1] || {};
    return {
      headline: `A PM asks purchasing for ${a.sent || '?'} of ${a.name || 'screws'} and ${b.sent || '?'} of ${b.name || 'vapour barrier'}. The order says ${a.line || '?'} and ${b.line || '?'}: the request form has no Box or Roll unit, any other unit becomes Each and a 0 becomes 1, so the wrong amounts are bought.`,
      impact_big: hit(r) ? 'Wrong quantities ordered' : 'Quantities and units kept',
      steps: [
        step('🧰', 'PM', 'The PM requests materials', `${a.sent || '?'} ${a.name || ''}; ${b.sent || '?'} ${b.name || ''}`, 'info'),
        step('⚙️', 'App', 'Units changed to "Each"', `${a.name || 'Line 1'}: ${a.request || '?'}`, st(r), `Keep ${a.sent || 'the unit'}, or refuse with a message`),
        step('❌', 'App', 'A zero quantity becomes 1', `${b.name || 'Line 2'}: ${b.line || '?'}`, st(r), 'Refuse 0, or keep it as 0'),
      ],
    };
  },
};
