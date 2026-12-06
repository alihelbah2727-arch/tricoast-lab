// Story strips for the Site visit & Quote stage (Q..).
import { step, hit, st, grab, num, money, short, rows, sent, sentLine } from './_lib.mjs';

const O = (r) => String(r.observed || '');
const cnt = (r) => sent(r).length;
const row = (r, key, val) => rows(r).find((x) => String(x[key]).includes(val)) || {};

export default {
  Q01: (r) => {
    const bc = row(r, 'region', 'British Columbia');
    const rate = bc.tax_rate ?? grab(O(r), /BC quote \S+: tax_rate = ([\d.]+)/, '?');
    return {
      headline: `A rep makes a quote for a British Columbia customer. The app stores it with ${rate}% tax, the Ontario rate, instead of BC's ${bc.expected_rate ?? 5}%, and it stays that way until a rep opens and saves the quote in the Quote Builder.`,
      impact_big: `BC customer quoted ${rate}% tax instead of ${bc.expected_rate ?? 5}%`,
      steps: [
        step('📍', 'Customer', 'A BC customer\'s lead', `Store ${grab(JSON.stringify(bc), /"store_number":"(\d+)"/, '7002')}, region ${bc.region || 'British Columbia'}`, 'info'),
        step('👷', 'Rep', 'The rep clicks "New Quote"', `Quote ${bc.quote_number || '?'}`, 'info'),
        step('⚙️', 'App', 'The app never sets the tax from the region', `Tax stored: ${rate}%`, st(r), `${bc.expected_rate ?? 5}% for British Columbia`),
        step('❌', 'Result', hit(r) ? 'The quote carries Ontario tax' : 'Tax matches the province', 'Fixed only when a rep opens and saves the quote in the Quote Builder', st(r)),
      ],
    };
  },

  Q02: (r) => {
    const d = grab(O(r), /Quote site_visit_date = (\S+);/, '?');
    return {
      headline: `The rep types the site-visit date (${d}) in the New Quote dialog. The quote and lead get it, but the Quote Builder reads the date from a part of the quote that stays blank, so the rep must type it again and autosave saves nothing until they do.`,
      impact_big: 'Rep types the site-visit date twice; autosave stalls until then',
      steps: [
        step('👷', 'Rep', 'Rep enters the site-visit date', d, 'info'),
        step('⚙️', 'App', 'Quote and lead save the date', `Quote: ${d} · lead: ${grab(O(r), /lead site_visit_date = (\S+);/, '?')}`, 'ok'),
        step('📧', 'App', 'Consultant is emailed', sentLine(r, 1), 'ok'),
        step('📄', 'App', 'The quote\'s report (where the Quote Builder looks) gets no date', `Report date: ${grab(O(r), /quote report site_visit_date = (\(blank\)|\S+)/, '?')}`, st(r), `Report also shows ${d}`),
      ],
    };
  },

  Q03: (r) => {
    const qs = grab(O(r), /Quotes on the lead: ([^.]+)\./, '?');
    return {
      headline: `A rep clicks New Quote twice on one lead and gets two options with their own numbers (${qs}). An automatic repeat of the same request opens the existing quote instead of adding a third.`,
      impact_big: hit(r) ? 'Duplicate quotes on one lead' : 'Works: no duplicate quotes',
      steps: [
        step('👷', 'Rep', 'Rep makes a quote, then a second option', qs, 'info'),
        step('🔁', 'App', 'An automatic retry asks again', short(grab(O(r), /"message":"([^"]+)"/, ''), 90), 'info'),
        step('✅', 'Result', hit(r) ? 'Extra quote created' : 'No extra quote: it opens the existing one', '', hit(r) ? 'bad' : 'ok', 'One quote per option'),
      ],
    };
  },

  Q04: (r) => {
    const merged = grab(O(r), /merged quote \S+ total (\$\d(?:[\d,]*\d)?)/, '?');
    const old = grab(O(r), /with total (\$\d(?:[\d,]*\d)?)/, '?');
    return {
      headline: `The customer opens an old quote link showing ${old} and signs it. That quote had been merged into a bigger one, so the app puts the signature on the merged ${merged} quote, marks it Sold and locks that price: a contract the customer never saw.`,
      impact_big: `Customer signs ${old}, contract locked at ${merged}`,
      steps: [
        step('📝', 'Rep', 'Two quotes are merged into one', `Merged quote total ${merged}`, 'info'),
        step('🔗', 'Customer', 'Customer opens the old link', `Shows ${old}, the old quote that was merged away`, st(r, 'warn'), 'Show "this quote was replaced"'),
        step('✍️', 'Customer', 'Customer signs', `Signed by ${grab(O(r), /signed by "([^"]+)"/, '?')}`, 'info'),
        step('❌', 'App', hit(r) ? 'The merged, bigger quote is marked Sold' : 'Signing refused', `Contract lock ${grab(O(r), /contract lock total (\$\d(?:[\d,]*\d)?)/, '?')}`, st(r), 'Refuse the signature on a replaced quote'),
      ],
    };
  },

  Q05: (r) => {
    const lost = rows(r).map((x) => x.field);
    const label = { customer_city: 'city', customer_postal_code: 'postal code', lockbox_code: 'lockbox code', buzz_code: 'buzz code', parking_instructions: 'parking' };
    return {
      headline: `A rep merges two quotes for one customer. The merged quote leaves out ${lost.length} details the originals had: ${lost.map((x) => label[x] || x).join(', ')}, so whoever works from the merged quote does not have them.`,
      impact_big: 'Crew arrives without lockbox or buzz codes',
      steps: [
        step('📄', 'Rep', 'Original quote has full address and access codes', short(rows(r).map((x) => `${label[x.field] || x.field}: ${x.original}`).join(' · '), 120), 'info'),
        step('🔀', 'Rep', 'Rep merges quotes', grab(O(r), /Merged quote (\S+)/, ''), 'info'),
        step('❌', 'App', hit(r) ? 'The merged quote has these blank' : 'All details kept', short(lost.map((x) => label[x] || x).join(', '), 100), st(r), 'Keep every address and access field'),
      ],
    };
  },

  Q06: (r) => {
    const t = grab(O(r), /total (\$\d(?:[\d,]*\d)?)/, '?');
    return {
      headline: 'A sales rep merges a quote that was already sold. The sold job turns into "Merged" and drops out of the sold jobs; the new quote starts as New with no commission.',
      impact_big: 'A sold job disappears from sold jobs',
      steps: [
        step('✅', 'Customer', 'A quote is already sold', 'Status Sold', 'info'),
        step('🔀', 'Rep', 'A rep merges it with another quote', `Answer: HTTP ${grab(O(r), /HTTP (\d+)/, '?')}`, st(r, 'warn'), 'Refuse, or need a manager'),
        step('❌', 'App', 'The sold job becomes "Merged"', `Merged quote: status New, ${t}, commission ${grab(O(r), /commission (\$\d(?:[\d,]*\d)?)/, '?')}`, st(r)),
      ],
    };
  },

  Q07: (r) => {
    const tax = grab(O(r), /tax (\$\d(?:[\d,]*\d)?)/, '?');
    return {
      headline: `Two tax-exempt (0% tax) quotes are merged. The merged quote charges ${grab(O(r), /tax rate (\d+)%/, '?')}% tax: ${tax} the customer does not owe on ${grab(O(r), /subtotal (\$\d(?:[\d,]*\d)?)/, '?')}.`,
      impact_big: `Tax-exempt customer charged ${tax} tax`,
      steps: [
        step('📄', 'Rep', 'Quote with 0% tax', `Subtotal ${grab(O(r), /subtotal (\$\d(?:[\d,]*\d)?)/, '?')}`, 'info'),
        step('🔀', 'Rep', 'Rep merges it', grab(O(r), /Merged quote (\S+):/, ''), 'info'),
        step('❌', 'App', 'Merged quote resets tax to 13%', `Tax ${tax}, total ${grab(O(r), /, total (\$\d(?:[\d,]*\d)?)/, '?')}`, st(r), 'Keep 0% tax'),
      ],
    };
  },

  Q41: (r) => {
    const t = rows(r);
    const m = t.find((x) => x.what === 'Materials') || {};
    const tot = t.find((x) => x.what === 'Total') || {};
    return {
      headline: `A Tile Install quote (tile at cost) is merged into a Bathroom quote. When the rep opens the merged quote, the Quote Builder adds the Bathroom markup to the tile: materials ${m.server || '?'} become ${m.editor || '?'}, total ${tot.server || '?'} becomes ${tot.editor || '?'}. The merge also sets the commission to $0.`,
      impact_big: `Quote jumps from ${tot.server || '?'} to ${tot.editor || '?'} on opening`,
      steps: [
        step('🔀', 'Rep', 'Two quotes are merged', `Materials ${m.server || '?'}, total ${tot.server || '?'}`, 'info'),
        step('💰', 'App', 'Merged quote gets no commission', `Commission ${grab(O(r), /commission (\$\d(?:[\d,]*\d)?)/, '?')}`, st(r, 'warn'), 'Keep or recalculate commission'),
        step('🖥️', 'Rep', 'Rep opens the merged quote', `Editor: materials ${m.editor || '?'}, total ${tot.editor || '?'}`, st(r), `Same as the merge: ${m.server || '?'}`),
      ],
    };
  },

  Q08: (r) => {
    return {
      headline: 'A quote the customer never opened gets one follow-up email after a day; opened and week-old quotes get none, and a second run sends nothing.',
      impact_big: hit(r) ? 'Follow-up emails go wrong' : 'Works: one follow-up, no repeats',
      steps: [
        step('📄', 'App', 'Three sent quotes: unopened, opened, too old', 'Sent 30 hours ago, not opened · sent 30 hours ago, opened · sent 9 days ago', 'info'),
        step('📧', 'App', 'First run: follow-up to the unopened one', sentLine(r, 2), st(r)),
        step('🔁', 'App', 'Second run: nothing new', `Sent: ${grab(O(r), /Run 2: \{"ok":true,"sent":(\d+)/, '?')}`, st(r)),
      ],
    };
  },

  Q09: (r) => {
    const locks = grab(O(r), /Contract locks: (\d+ \([^)]+\))/, '?');
    return {
      headline: 'The customer signs the basic option. The app still sends follow-ups about the premium option, and lets the customer sign that too: two sold contracts for one job.',
      impact_big: `Two contracts for one job: ${grab(locks, /\(([^)]+)\)/, locks)}`,
      steps: [
        step('✍️', 'Customer', 'Customer signs the basic option', 'Basic: Sold', 'info'),
        step('📧', 'App', 'Still follows up on the premium option', short(sent(r)[0]?.subject || '', 80), st(r, 'warn'), 'Close the other option once one is signed'),
        step('✍️', 'Customer', 'Premium is signed too', `Statuses: ${grab(O(r), /Statuses now: ([^.]+)\./, '?')}`, st(r), 'Refuse signing the other option'),
        step('❌', 'Result', 'Two sold contracts', locks, st(r)),
      ],
    };
  },

  Q10: (r) => {
    const sk = grab(O(r), /"skipped":(\d+)/, '?');
    return {
      headline: `The daily clean-up archives unsold quotes over 60 days old, ${sk} at a time, oldest first. The first ${sk} were old quotes reps had recently brought back, so it skipped them all, stopped, and never reached the 70-day-old quote. Stale prices stay on the active list.`,
      impact_big: 'Old quotes pile up, never archived',
      steps: [
        step('🗂️', 'App', `${sk} old quotes that reps recently brought back from the archive come first`, 'Plus one quote 70 days old, never touched', 'info'),
        step('⏰', 'App', 'The daily clean-up runs', `Archived ${grab(O(r), /"archived":(\d+)/, '?')}, skipped ${sk}`, st(r), 'Skip past them and archive the old quote'),
        step('❌', 'Result', 'The 70-day-old quote stays active', `State: ${grab(O(r), /lifecycle_state = (\w+)/, '?')}`, st(r)),
      ],
    };
  },

  Q11: (r) => {
    const s = rows(r)[0] || {}, m = rows(r)[1] || {};
    return {
      headline: `A save request for a quote arrives with no lines in it (a script, a retry or a screen bug). The app accepts it and deletes every line on the quote: ${s.before ?? '?'} service lines and ${m.before ?? '?'} material lines gone, with no undo.`,
      impact_big: 'One bad save wipes the whole quote',
      steps: [
        step('📄', 'Rep', 'Quote with lines', `${s.before ?? '?'} service, ${m.before ?? '?'} material`, 'info'),
        step('💾', 'App', 'A save arrives with no lines', `Answer: HTTP ${grab(O(r), /HTTP (\d+)/, '?')}`, st(r, 'warn'), 'Refuse an empty save'),
        step('❌', 'Result', 'Every line deleted', `${s.after ?? '?'} service, ${m.after ?? '?'} material left`, st(r)),
      ],
    };
  },

  Q39: (r) => {
    const lost = rows(r).filter((x) => x.after === '(blank)');
    return {
      headline: `A rep saves a quote that was open while purchasing and scheduling staff made changes. The save puts ${lost.length} of their fields back to blank: PO date, vendor, PO recipient, contractor.`,
      impact_big: 'Saving a quote erases POs and the assigned contractor',
      steps: [
        step('🖥️', 'Rep', 'Rep opens the quote', 'Changes the quantity to 2', 'info'),
        step('🧾', 'Finance', 'Meanwhile staff send a PO and assign a contractor', short(lost.map((x) => `${x.field.replace(/^\w+: /, '')}: ${x.before}`).join(' · '), 130), 'info'),
        step('💾', 'Rep', 'Rep saves', `Quantity now ${grab(O(r), /Quantity now (\d+)/, '?')}`, 'info'),
        step('❌', 'App', 'Other staff\'s changes are wiped', `${lost.length} fields now blank`, st(r), 'Save only the rep\'s own edits'),
      ],
    };
  },

  Q40: (r) => {
    return {
      headline: 'A rep removes one line from a quote and adds one. The quote\'s activity history says two lines were added, so managers reading it see extra scope that was never added.',
      impact_big: 'Quote history is wrong about what changed',
      steps: [
        step('✏️', 'Rep', 'Rep swaps one line for another', short(rows(r).map((x) => x.line_item_name).join(', '), 80), 'info'),
        step('📜', 'App', 'History entry written', short(grab(O(r), /History entry: "([^"]+)"/, '?'), 110), st(r), '"+1 service line, -1 service line"'),
      ],
    };
  },

  Q12: (r) => {
    const pay = rows(r).find((x) => /Payment/.test(x.item))?.item || 'payment record';
    return {
      headline: `An admin cancels a sold job with a paid deposit (${grab(pay, /\(([^)]+)\)/, pay)}); no refund step is asked for. When the clean-up tool is run 30 days later, it permanently deletes the quote and its payment record.`,
      impact_big: 'Paid deposit record permanently deleted',
      steps: [
        step('💵', 'Customer', 'Job is sold and the deposit paid', grab(pay, /\(([^)]+)\)/, ''), 'info'),
        step('🚫', 'Admin', 'An admin cancels the job: accepted, no refund step', `HTTP ${grab(O(r), /Cancel answered HTTP (\d+)/, '?')}`, st(r, 'warn'), 'Need a refund/credit step first'),
        step('🗑️', 'Admin', '30 days later the clean-up tool is run and permanently deletes it', `Deleted: ${grab(O(r), /"deleted":(\d+)/, '?')} (the 30 days were simulated; nothing runs this tool on a schedule today)`, st(r), 'Never delete anything with a payment'),
        step('❌', 'Result', 'Quote and payment record are gone', `Quote in database: ${grab(O(r), /Quote still in database: (\w+)/, '?')}; payment reports left: ${grab(O(r), /payment reports left: (\d+)/, '?')}`, st(r)),
      ],
    };
  },

  Q37: (r) => {
    const main = rows(r)[0] || {}, add = rows(r)[1] || {};
    return {
      headline: `An admin cancels a small ${add.total || '?'} add-on on a ${main.total || '?'} sold job. The app marks the customer's whole lead "No Opportunity", so a paying customer shows as lost in sales reports.`,
      impact_big: `${main.total || '?'} sold customer shown as lost`,
      steps: [
        step('✅', 'Customer', 'Main job sold, plus a small add-on quote', `Main ${main.total || '?'} · add-on ${add.total || '?'}`, 'info'),
        step('🚫', 'Admin', 'Only the add-on is cancelled', `Add-on: ${add.status || '?'}`, 'info'),
        step('❌', 'App', 'The whole lead becomes "No Opportunity"', `Lead: ${grab(O(r), /Lead now: status "([^"]+)"/, '?')}`, st(r), 'Lead stays Sold'),
      ],
    };
  },

  Q38: (r) => {
    const t = rows(r);
    return {
      headline: 'An admin cancels a sold job. Its add-on stays sold with its purchase order, and the job\'s purchase order that was already placed with the supplier goes back to "pending approval", as if it were a new order waiting to be approved.',
      impact_big: 'Cancelled job: an ordered PO looks ready to approve again',
      steps: [
        step('🚫', 'Admin', 'The sold job is cancelled', t[0] ? `${t[0].record}: ${t[0].state}` : '', 'info'),
        step('➕', 'App', 'Its add-on stays sold', t[1] ? `${t[1].record}: ${t[1].state}` : '', st(r), 'Cancel the add-on too'),
        step('🧾', 'App', 'The ordered PO returns to "pending approval"', t[2] ? `${t[2].record}: ${t[2].state}` : '', st(r), 'Mark it for void/credit, not for approval'),
      ],
    };
  },

  Q13: (r) => {
    return {
      headline: 'Anyone who has a customer quote link, with no login, can post a comment as "the customer". The rep gets an email with the comment, and a link typed into it works as a real link.',
      impact_big: 'Anyone with a quote link can send reps fake customer messages with links',
      steps: [
        step('🕵️', 'No login needed', 'Anyone with the quote link posts a comment', 'Includes a link', 'info'),
        step('⚙️', 'App', 'Saved as a customer comment', `Answer HTTP ${grab(O(r), /Post: HTTP (\d+)/, '?')}`, st(r), 'Prove it is the customer (link token)'),
        step('📧', 'Rep', 'Rep is emailed, link clickable', sentLine(r, 1), st(r), 'Show the text as plain text'),
        step('🔒', 'App', 'Internal staff comments stay hidden', 'Correct', 'ok'),
      ],
    };
  },

  Q14: (r) => {
    return {
      headline: `The customer opens the quote page once, but the page reports "visit started" twice (as after a quick reload). The app counts ${grab(O(r), /(\d+) view record/, '?')} views, so the rep thinks the customer is more interested than they are.`,
      impact_big: 'Quote view counts are inflated',
      steps: [
        step('👀', 'Customer', 'Customer opens the quote once', 'The page reports the start of the visit twice in the same browser visit', 'info'),
        step('⚙️', 'App', `${grab(O(r), /(\d+) view record/, '?')} views saved for one visit`, `${grab(O(r), /(\d+) view record/, '?')} views`, st(r), 'One view per visit'),
        step('🔕', 'App', 'Nobody is notified', `Notifications: ${grab(O(r), /Notifications created: (\d+)/, '?')}`, 'ok'),
      ],
    };
  },

  Q15: (r) => {
    const to = grab(O(r), /With quote id: HTTP 302 to (\S+?);/, '?');
    return {
      headline: 'The quote PDF link can be made to forward the customer to any website, and records a "view" under any email address.',
      impact_big: 'A real company link can send customers to a fake site',
      steps: [
        step('🕵️', 'No login needed', 'Anyone on the internet builds a PDF link pointing elsewhere', 'Uses the company\'s own address', 'info'),
        step('🔗', 'App', 'The link forwards to the outside site', to, st(r), 'Only forward to the company\'s file storage'),
        step('📊', 'App', 'A fake "view" is recorded', `Viewer: ${grab(O(r), /viewer (\S+?)\.?$/, '?')}`, st(r, 'warn')),
      ],
    };
  },

  Q16: (r) => {
    return {
      headline: 'A rep (or any other login, whatever its role — including a subcontractor or installer account) who is not allowed to read another rep\'s quote can still have the app build that quote\'s PDF, with the customer\'s name in it.',
      impact_big: 'Any login can pull other reps\' customer quotes',
      steps: [
        step('🔒', 'App', 'With no login: refused', 'Correct', 'ok'),
        step('👷', 'Rep', 'Rep 2 asks for Rep 1\'s quote PDF', 'Quote rules say Rep 2 may not read it', 'info'),
        step('❌', 'App', 'The PDF is built anyway', `Customer name inside: ${grab(O(r), /customer name inside: (\w+)/, '?')}`, st(r), 'Only people who can read the quote'),
      ],
    };
  },

  Q17: (r) => {
    return {
      headline: 'A quote waiting for approval cannot be emailed. Once approved, emailing it freezes the sent version, links the customer to that exact version and waits 30 seconds for Undo.',
      impact_big: hit(r) ? 'Quote sending goes wrong' : 'Works: approval and send are safe',
      steps: [
        step('⏳', 'Rep', 'Rep tries to send before approval', `HTTP ${grab(O(r), /While pending: HTTP (\d+)/, '?')}: refused`, st(r)),
        step('✅', 'App', 'Manager approves', '', 'info'),
        step('📧', 'App', 'Email queued with Undo window', `To ${grab(O(r), /queued email to (\S+),/, '?')}, version ${grab(O(r), /\(version (\d+)/, '?')}`, st(r)),
        step('🔗', 'App', 'Customer link pinned to that version', `Pinned: ${grab(O(r), /Link pinned to the version: (\w+)/, '?')}`, st(r)),
      ],
    };
  },

  Q18: (r) => {
    return {
      headline: 'A rep (or any other login, whatever its role) who is not allowed to see another rep\'s quote can still get that customer\'s private quote link: the app saves a "sent" copy of the quote for them and hands back the link, and the quote\'s send history shows a send that never happened.',
      impact_big: 'Any login can get any customer\'s quote link',
      steps: [
        step('🔒', 'App', 'With no login: refused', 'Correct', 'ok'),
        step('👷', 'Rep', 'Rep 2 asks for a "sent" copy of Rep 1\'s quote', 'Rep 2 is not allowed to see this quote', 'info'),
        step('❌', 'App', 'A link to the customer\'s quote is returned', `Version ${grab(O(r), /rep2: HTTP 200, token returned, version (\d+)/, '?')}, total ${money(num(O(r), /total \$(\d+)/))}`, st(r), 'Only people who can read the quote'),
      ],
    };
  },

  Q33: (r) => {
    return {
      headline: 'The rep sends a quote, then presses Undo. The email is stopped, but the customer already got the text message, and the quote already looks "sent".',
      impact_big: 'Undo does not undo: the customer was already texted',
      steps: [
        step('📤', 'Rep', 'Rep sends the quote', 'Email queued for 30 seconds', 'info'),
        step('↩️', 'Rep', 'Rep presses Undo', 'Email cancelled', 'ok'),
        step('📱', 'App', 'The text went out immediately', `Texts sent: ${grab(O(r), /Texts already handed to Twilio: (\d+)/, '?')}`, st(r), 'Text waits for the same Undo window'),
        step('❌', 'App', 'Quote marked as sent, earlier view deleted', `Views left: ${grab(O(r), /Earlier views left: (\d+ of \d+)/, '?')}`, st(r)),
      ],
    };
  },

  Q34: (r) => {
    const badRows = rows(r).filter((x) => !/^\+1\d{10}$/.test(x.dialled || ''));
    const ex = rows(r).find((x) => /x\d/.test(x.typed || '')) || badRows[0] || {};
    return {
      headline: `Phone numbers with an extension or missing area code are texted as foreign numbers: "${ex.typed || '?'}" becomes ${ex.dialled || '?'}.`,
      impact_big: `${badRows.length} of ${rows(r).length} customer texts go to wrong numbers`,
      steps: [
        step('📇', 'Customer', 'Phone numbers as typed', short(rows(r).map((x) => x.typed).join(' · '), 100), 'info'),
        step('⚙️', 'App', 'The app turns them into dialling numbers', short(rows(r).map((x) => x.dialled).join(' · '), 100), st(r), '+1 and 10 digits, extension dropped'),
        step('❌', 'Result', 'Texts reported "delivered" to wrong numbers', short(badRows.map((x) => x.dialled).join(', '), 80), st(r), 'Refuse numbers that are not valid'),
      ],
    };
  },

  Q36: (r) => {
    const to = grab(O(r), /email queued to (\S+)/, '?');
    return {
      headline: `The quote email can be sent to any address. Here a quote for ${grab(O(r), /customer on the quote: ([^)]+)\)/, 'the customer')} went to ${to}, with a fresh link to the customer's quote.`,
      impact_big: "A customer's quote sent to a person outside the company",
      steps: [
        step('📄', 'App', 'A quote for a customer', `Customer email: ${grab(O(r), /customer on the quote: ([^)]+)\)/, '?')}`, 'info'),
        step('⌨️', 'Rep', 'The rep (or the AI button) gives another address', to, 'info'),
        step('⚙️', 'App', 'The app sends it without checking', `HTTP ${grab(O(r), /HTTP (\d+)/, '?')}, version recorded`, st(r), 'Refuse or ask when the address is not the customer\'s'),
        step('❌', 'Outside recipient', 'The outside person gets a working quote link', short(grab(O(r), /Link in the email: (\S+?)\.?$/, ''), 70), st(r)),
      ],
    };
  },

  Q42: (r) => {
    const wrong = rows(r).filter((x) => x.label !== x.right);
    return {
      headline: `The quote PDF labels the tax "+HST" (Ontario's tax) for ${wrong.map((x) => x.region).join(', ') || 'no region'}. Alberta (including Red Deer and Calgary) has GST only, so Alberta customers get a quote showing a tax that does not exist there.`,
      impact_big: 'Alberta customers see the wrong tax name',
      steps: [
        step('📄', 'App', 'PDFs built for five regions', short(rows(r).map((x) => `${x.region}: +${x.label}`).join(' · '), 130), 'info'),
        step('❌', 'Customer', `${wrong.length} show the wrong tax label`, short(wrong.map((x) => `${x.region}: ${x.label}`).join(', '), 90), st(r), 'GST in Alberta and BC, HST in Ontario'),
      ],
    };
  },

  Q43: (r) => {
    const miss = rows(r).filter((x) => x.link === 'missing');
    return {
      headline: `The PDF from the email link leaves out custom lines that have no category (${miss.map((x) => x.line).join(', ') || 'none'}); the download button shows them.`,
      impact_big: 'Customer\'s emailed PDF is missing items',
      steps: [
        step('📄', 'Rep', 'Quote with a normal and a custom line', short(rows(r).map((x) => x.line).join(', '), 80), 'info'),
        step('⬇️', 'App', 'Download button: both listed', '', 'ok'),
        step('📧', 'Customer', 'Email link PDF: custom line missing', short(miss.map((x) => x.line).join(', '), 80), st(r), 'Both PDFs list both lines'),
      ],
    };
  },

  Q19: (r) => {
    return {
      headline: `A rep asks for quote approval. The right admins and managers are emailed (${grab(O(r), /"notified":(\d+)/, '?')} people), but the bell alert is saved with the label "approval", which is not one of the app's alert kinds. On live it may be refused, so approvers would get no bell alert.`,
      impact_big: 'Managers may never see the in-app approval alert',
      steps: [
        step('📝', 'Rep', 'Rep asks for quote approval', '', 'info'),
        step('📧', 'App', 'Admins and the region\'s managers emailed', `${cnt(r)} email${cnt(r) === 1 ? '' : 's'}, none to the BC manager`, 'ok'),
        step('🔔', 'App', 'Bell alerts saved with a label not on the app\'s list', `${grab(O(r), /In-app alerts: (\d+)/, '?')} alerts, labelled "approval"`, 'warn', 'Use the listed label "pending_approval"'),
        step('❓', 'Result', 'Needs a check on live', 'The test database accepts any label; live may refuse these alerts', 'warn'),
      ],
    };
  },

  Q20: (r) => {
    const s = sent(r)[0] || {};
    return {
      headline: `With no login at all, anyone on the internet who knows the app’s address can make the system send a "Quote Approved" email with their own text to any address (${Array.isArray(s.to) ? s.to.join(', ') : s.to || '?'}).`,
      impact_big: 'Anyone on the internet can send official-looking company emails',
      steps: [
        step('🕵️', 'No login needed', 'Anyone on the internet calls the approval email', 'Chooses text and address', 'info'),
        step('⚙️', 'App', 'The app sends it', `HTTP ${grab(O(r), /^HTTP (\d+)/, '?')}`, st(r), 'Only the app\'s approvers can trigger it'),
        step('❌', 'No login needed', 'Email arrives from the company', short(s.subject || '', 80), st(r)),
      ],
    };
  },

  Q35: (r) => {
    return {
      headline: 'This rep must get every quote approved, but can email a quote to the customer that was never submitted for approval.',
      impact_big: 'Unapproved prices reach customers',
      steps: [
        step('👷', 'Rep', 'Rep is set to "needs approval"', `Requires approval: ${grab(O(r), /requires_quote_approval = (\w+)/, '?')}`, 'info'),
        step('📤', 'Rep', 'Rep sends a quote never submitted', `HTTP ${grab(O(r), /Send: HTTP (\d+)/, '?')}`, st(r), 'Refuse until a manager approves'),
        step('❌', 'Customer', 'Customer receives it', `To ${grab(O(r), /queued to (\S+?)\.(?:\s|$)/, '?')}; approval still "${grab(O(r), /approval_status still "([^"]+)"/, '?')}"`, st(r)),
      ],
    };
  },

  Q21: (r) => {
    return {
      headline: 'Delete and restore work: sold quotes cannot be deleted, and only an admin can bring a deleted quote back. But the restore writes its history entry without a required field, so on live the entry should be refused and the activity feed would show no restore.',
      impact_big: 'Restores leave a broken history entry',
      steps: [
        step('🗑️', 'Rep', 'Delete including a sold quote', 'Refused', 'ok'),
        step('🗂️', 'Rep', 'Unsold quotes archived', `Archived ${grab(O(r), /archived (\d+)/, '?')}`, 'ok'),
        step('♻️', 'Rep', 'Rep cannot restore; admin can', `Rep: HTTP ${grab(O(r), /Rep restore: HTTP (\d+)/, '?')} · admin restored ${grab(O(r), /restored (\d+)/, '?')}`, 'ok'),
        step('📜', 'App', 'The restore\'s history entry is missing "what happened"', `action = ${grab(O(r), /action = ([^,]+),/, '?')} (the test database saved it anyway; the app's own rules mark this field required, so live should refuse it)`, st(r, 'warn'), 'Every step leaves a valid history entry'),
      ],
    };
  },

  Q22: (r) => {
    return {
      headline: 'A rep can ask to bring back an archived quote; only a manager or admin can decide, and only once.',
      impact_big: hit(r) ? 'Reactivation rules broken' : 'Works: only managers decide, once',
      steps: [
        step('📝', 'Rep', 'Rep requests reactivation', `Approvers emailed: ${cnt(r)}`, 'ok'),
        step('🚫', 'Rep', 'Rep tries to decide it alone', `HTTP ${grab(O(r), /rep decide: (\d+)/, '?')}`, st(r)),
        step('✅', 'Rep', 'Manager approves; second decision refused', `Admin afterwards: ${grab(O(r), /admin afterwards: (\d+)/, '?')}`, st(r)),
      ],
    };
  },

  Q23: (r) => {
    const a = rows(r)[0] || {}, b = rows(r)[1] || {};
    return {
      headline: `An archived quote that had been sold is reactivated, and comes back as "${b.status || '?'}" instead of "${a.status || '?'}".`,
      impact_big: 'A sold job turns back into a new quote',
      steps: [
        step('🗂️', 'App', 'A sold quote is archived', `${a.status || '?'}, ${a.approval_status || '?'}`, 'info'),
        step('♻️', 'Rep', 'It is reactivated', `HTTP ${grab(O(r), /HTTP (\d+)/, '?')}`, 'info'),
        step('❌', 'App', 'It becomes New and needs approval again', `${b.status || '?'}, ${b.approval_status || '?'}`, st(r), 'Stay Sold and approved'),
      ],
    };
  },

  Q24: (r) => {
    return {
      headline: 'A custom item waiting for approval alerts nobody unless an admin has ticked roles in its notification rule.',
      impact_big: 'Custom items wait for approval with nobody told',
      steps: [
        step('🧩', 'Rep', 'Rep adds a custom item needing approval', '', 'info'),
        step('🔕', 'App', 'No rule saved: nobody alerted', `Emails: ${grab(O(r), /No rule: HTTP \d+, alerts to \(none\), (\d+) email/, '?')}`, st(r), 'Alert admin and estimator by default'),
        step('🔕', 'App', 'Rule with no roles: nobody alerted', `Alerts: ${grab(O(r), /Rule saved, no roles: HTTP \d+, (\d+) alert/, '?')}`, st(r)),
        step('🔔', 'App', 'Only with roles ticked do approvers hear', `${grab(O(r), /admin \+ estimator: [^;]*?(\d+) email/, '?')} emails`, 'ok'),
      ],
    };
  },

  Q25: (r) => {
    return {
      headline: 'An admin approves a rep\'s custom item, but the history records the rep as the one who approved it.',
      impact_big: 'History shows the rep approving their own item',
      steps: [
        step('🧩', 'Rep', 'Rep adds a custom item', grab(O(r), /Custom item "([^"]+)"/, ''), 'info'),
        step('✅', 'Rep', 'An admin approves it', '', 'info'),
        step('📜', 'App', 'History names the rep as approver', `By ${grab(O(r), /approved" by (\S+)/, '?')}`, st(r), 'The admin as the approver'),
        step('📧', 'Rep', 'Rep is told it was approved', sentLine(r, 1), 'ok'),
      ],
    };
  },

  Q26: (r) => {
    const a = rows(r)[0] || {};
    return {
      headline: `A custom item sent back for approval ${a.waited_since_pending || '?'} ago is reported to admins as "waiting over 48 hours", because the app counts from when it was first created (${a.counted_from_created || '?'}).`,
      impact_big: 'False "overdue" alerts to admins',
      steps: [
        step('🧩', 'Rep', 'An old item is re-submitted today', short(a.line_item_name || '', 60), 'info'),
        step('⏰', 'App', 'Daily check counts from creation date', `Counted ${a.counted_from_created || '?'}; really waiting ${a.waited_since_pending || '?'}`, st(r), 'Count from when it went to Pending'),
        step('📧', 'App', 'Admins get an "over 48 hours" alert', `${cnt(r)} emails`, st(r)),
        step('🔁', 'App', 'A second run the same day does not repeat', 'Correct', 'ok'),
      ],
    };
  },

  Q27: (r) => {
    return {
      headline: 'A new catalog item suggestion reaches the reviewers; reps cannot approve it, and it can only be decided once.',
      impact_big: hit(r) ? 'Catalog approvals broken' : 'Works: reviewers decide, once',
      steps: [
        step('💡', 'Rep', 'Rep suggests a catalog item', `Reviewers emailed: ${cnt(r)}`, 'ok'),
        step('🚫', 'Rep', 'Rep tries to approve', `HTTP ${grab(O(r), /Rep approve: (\d+)/, '?')}`, st(r)),
        step('✅', 'Rep', 'Admin approves; entries created', `Catalog entries: ${grab(O(r), /catalog entries (\d+)/, '?')}; second decision ${grab(O(r), /Second decision: (\d+)/, '?')}`, st(r)),
      ],
    };
  },

  Q28: (r) => {
    return {
      headline: 'Personal service descriptions are saved only for the signed-in rep and updated in place.',
      impact_big: hit(r) ? 'Personal descriptions leak or duplicate' : 'Works: each rep keeps their own wording',
      steps: [
        step('🔒', 'App', 'No login: refused', 'Correct', 'ok'),
        step('✏️', 'Rep', 'Rep saves wording twice', short(grab(O(r), /text "([^"]+)"/, ''), 60), 'info'),
        step('✅', 'Result', 'One record, owned by that rep', `Records: ${grab(O(r), /Records: (\d+)/, '?')}, owner ${grab(O(r), /owner (\S+),/, '?')}`, st(r)),
      ],
    };
  },

  Q29: (r) => {
    return {
      headline: `With no login, anyone on the internet who knows the app’s address can get tomorrow's consultant route: customers' names, home locations and visit times (${grab(O(r), /(\d+) stop/, '?')} stops).`,
      impact_big: 'Anyone on the internet can see where customers live',
      steps: [
        step('🕵️', 'No login needed', 'Anyone on the internet asks for tomorrow’s route', '', 'info'),
        step('⚙️', 'App', 'The app answers', `HTTP ${grab(O(r), /no login: HTTP (\d+)/, '?')}`, st(r), 'Require a staff login'),
        step('❌', 'No login needed', 'Gets names and map locations', short(grab(O(r), /Site visit — ([^(]+\(\d\d:\d\d\))/, ''), 80), st(r)),
      ],
    };
  },

  Q30: (r) => {
    return {
      headline: 'Anyone on the internet, with no login, can run the competitor-quote and drawing AI tools on the company\'s AI bill. The competitor tool also takes "our price" from the request, so it saved a false "we are cheaper" verdict on a quote that is really $6,000 dearer.',
      impact_big: 'Fake "we are cheaper" verdicts saved on quotes',
      steps: [
        step('🕵️', 'No login needed', 'Anyone on the internet calls the AI tools', `AI calls: ${grab(O(r), /AI calls made: (\d+)/, '?')}`, st(r, 'warn'), 'Require a login'),
        step('⚙️', 'App', 'Verdict uses the total sent in the request', `"Our total" ${money(num(O(r), /our_total (\d+)/))} (typed into the request; the quote is really $24,000) vs competitor ${money(num(O(r), /competitor (\d+)/))}`, st(r), 'Use the stored quote total'),
        step('❌', 'Result', 'Verdict saved on the quote', `"${grab(O(r), /verdict "([^"]+)"/, '?')}"`, st(r)),
      ],
    };
  },

  Q31: (r) => {
    return {
      headline: 'A rep (or any other login, whatever its role — including a subcontractor or installer account) who cannot read another rep\'s quote can still get AI descriptions of that customer\'s home photos.',
      impact_big: 'Any login can see other customers\' home photos',
      steps: [
        step('🔒', 'App', 'No login: refused', 'Correct', 'ok'),
        step('👷', 'Rep', 'Rep 2 asks about Rep 1\'s quote photos', 'Quote rules refuse Rep 2', 'info'),
        step('❌', 'App', 'Descriptions returned', short(grab(O(r), /description\(s\): "([^"]+)"/, ''), 90), st(r), 'Only people who can read the quote'),
      ],
    };
  },

  Q44: (r) => {
    const wrong = rows(r).filter((x) => x.expected === 'no' && x.sent === 'yes');
    return {
      headline: `Order sheets and signed contracts are sent to the photo-reading AI as if they were site photos (${wrong.map((x) => x.file_name).join(', ')}).`,
      impact_big: 'Signed contracts sent to the AI for no reason',
      steps: [
        step('📎', 'Rep', 'Quote has a photo, an order sheet and a contract', short(rows(r).map((x) => x.file_name).join(', '), 90), 'info'),
        step('🤖', 'AI', 'All files go to the photo AI', `AI calls: ${grab(O(r), /AI calls made: (\d+)/, '?')}`, st(r), 'Only photos and drawings'),
      ],
    };
  },

  Q32: (r) => {
    const newName = grab(O(r), /quotes now "([^"]+)"/, '?');
    const after = grab(O(r), /Lead phone edit: [^;]*; quotes now ([^.]+)\./, '?');
    const lead = grab(O(r), /lead still "([^"]+)"/, '');
    return {
      headline: `Renaming the customer to ${newName} also renames the signed, sold quote.${lead ? ` The lead keeps "${lead}", so when a rep later changes only the phone number, the quotes flip back to the old name.` : ''}`,
      impact_big: hit(r) ? 'Customer name on signed quotes flips back and forth' : 'Names stay consistent',
      steps: [
        step('✏️', 'Rep', 'Customer is renamed', `Quotes now "${newName}" (${grab(O(r), /"updatedQuotes":(\d+)/, '?')} updated, the sold one too)`, 'warn', 'Owner decides: does a signed quote keep the signed name?'),
        step('📇', 'App', 'The lead keeps the old name', lead ? `Lead still "${lead}"` : '', st(r, 'warn'), 'Lead gets the new name too'),
        step('📞', 'Rep', 'Rep changes only the lead\'s phone', '', 'info'),
        step('❌', 'App', 'Quotes go back to the old name', `Quotes now ${after}`, st(r), 'A phone change must not rewrite names'),
      ],
    };
  },

  Q45: (r) => {
    const n = grab(O(r), /(\d+ of \d+) sold quotes now marked deleted/, '?');
    const btn = grab(O(r), /Delete button: (HTTP \d+)/, '?');
    return {
      headline: `The Delete button refuses to delete a sold job. But the shared clean-up routine behind it has no check of its own: called directly, it hid ${n} sold quotes (the job and its add-on).`,
      impact_big: hit(r) ? 'Sold jobs can vanish through the back door' : 'Sold jobs are never hidden',
      steps: [
        step('📄', 'Rep', 'A sold job with a sold add-on', grab(O(r), /Remove ([^ ]+, [^ ]+) from/, ''), 'info'),
        step('🗑️', 'Rep', 'The rep clicks Delete: refused', `${btn}: "Sold quotes cannot be deleted"`, 'ok'),
        step('⚙️', 'App', 'Other back-end code calls the clean-up routine directly', 'No check inside the routine itself', st(r, 'warn'), 'The routine itself must refuse sold quotes'),
        step('❌', 'Result', 'The sold job and add-on are marked deleted', `${n} sold quotes hidden`, st(r)),
      ],
    };
  },

  Q46: (r) => {
    const after = grab(O(r), /Wording save after the SKU: (HTTP \d+)/, '?');
    return {
      headline: `After a sale, an admin can fix the wording of a line. Once the missing product code (SKU) is filled in on a material line, the same wording fix is refused with "This contract value is locked", as if the price had changed. From then on no line edit on that sold job can be saved.`,
      impact_big: hit(r) ? 'Harmless wording fixes blocked on sold jobs' : 'Wording fixes still save',
      steps: [
        step('🔒', 'App', 'The job is sold and its price is locked', `Locked: ${grab(O(r), /quote locked = (\w+)/, '?')}`, 'ok'),
        step('✏️', 'Admin', 'Wording-only change before the SKU: saved', grab(O(r), /before the SKU: (HTTP \d+)/, '?'), 'ok'),
        step('🏷️', 'App', 'The missing SKU is filled in on the material line', 'No price change', 'info'),
        step('❌', 'Admin', 'Same wording-only change: refused', `${after}: "contract value is locked"`, st(r), 'A filled-in SKU is not a price change; the edit should save'),
      ],
    };
  },
};
