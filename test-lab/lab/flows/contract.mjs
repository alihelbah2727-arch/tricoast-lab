// Story strips for the Sold & Contract stage (C..).
import { step, hit, st, grab, num, money, short, rows, sent } from './_lib.mjs';

const tot = (r, re, d = '?') => { const n = num(r.observed, re); return n == null ? d : money(n); };

export default {
  C01: (r) => {
    const t = tot(r, /total (\d+(?:\.\d+)?), trigger/);
    const locked = /contract_value_locked = true/.test(r.observed);
    return {
      headline: `When the quote is marked Sold, the app freezes the agreed price (${t}) so it cannot drift later.`,
      impact_big: hit(r) ? 'Sold price is not protected' : 'This is what good looks like: price frozen at Sold',
      steps: [
        step('👷', 'Rep', 'The rep marks the quote Sold', grab(r.table?.rows?.[0]?.quote_number, /.+/, 'Q-TEST-0001'), 'info'),
        step('⚙️', 'App', 'The app takes a snapshot of price and scope', `Locks: ${grab(r.observed, /Locks for this quote: (\d+)/, '?')} · total ${t}`, st(r)),
        step('🔒', 'App', 'The quote is marked as locked', locked ? 'Locked: yes' : 'Locked: no', locked ? 'ok' : 'bad', 'The quote should be marked locked'),
      ],
    };
  },

  C02: (r) => {
    const rw = rows(r);
    const after = rw[1]?.total, back = rw[2]?.total, orig = rw[0]?.total;
    return {
      headline: `A later save changed a sold job's total to ${money(after)}. The app noticed and put the locked ${money(orig)} back.`,
      impact_big: hit(r) ? 'Sold price changes after the sale' : 'This is what good looks like: sold price restored',
      steps: [
        step('🔒', 'App', 'The job is sold and its price frozen', `Locked total ${money(orig)}`, 'ok'),
        step('✏️', 'App', 'A later save writes a different total', `New total ${money(after)}`, 'warn', 'Sold prices should only change through a recorded correction'),
        step('⚙️', 'App', 'A second automation spots the change', `Changed: ${grab(r.observed, /changed fields = ([^.]+)\./, '?')}`, st(r)),
        step('✅', 'Result', hit(r) ? 'The wrong total stays' : 'The locked price is back and logged', `Total now ${money(back)}`, st(r)),
      ],
    };
  },

  C03: (r) => {
    const n = grab(r.observed, /Locks for this quote: (\d+)/, '?');
    return {
      headline: `The price lock for a sold quote was started twice at the same moment (as can happen after two quick saves). ${hit(r) ? `Both runs created a lock: ${n} "agreed prices" for one job, and which one counts depends on the order the database returns them.` : `Here only ${n} lock was made; whether live runs can overlap needs a live check.`}`,
      impact_big: hit(r) ? `${n} price locks for one job: which price is real?` : 'One lock per job',
      steps: [
        step('👷', 'Rep', 'A sold quote is saved twice in quick succession', 'Two lock runs start together', 'info'),
        step('⚙️', 'App', 'Each run asks "is there a lock yet?" and both hear "no"', 'Both go ahead', st(r, 'warn'), 'Only one run should be able to create the lock'),
        step('🔒', 'App', 'Each run creates its own lock', `Locks for this quote: ${n}`, st(r), 'Exactly one lock per job'),
        step('❌', 'Result', hit(r) ? 'The job has duplicate locks' : 'One lock', 'Same total this time; a save in between would give two different prices', st(r, 'warn')),
      ],
    };
  },

  C04: (r) => {
    const x = rows(r)[0] || {};
    return {
      headline: `A sold job's lines were ${money(x.real)} short of its total. The app flagged it, but reported a difference of ${money(x.mismatch_amount)}, because it compares lines without tax to the total with tax.`,
      impact_big: hit(r) ? `Shows ${money(x.mismatch_amount)} missing when only ${money(x.real)} is` : 'Correct difference shown',
      steps: [
        step('📄', 'App', 'A sold job whose lines do not match its total', `Recorded total ${money(x.recorded_total)} (tax ${money(x.tax)})`, 'info'),
        step('⚙️', 'App', 'The app adds up the lines (without tax)', `Lines: ${money(x.recalculated_total)}`, 'info'),
        step('🚩', 'App', 'The job is flagged for review', 'Status: needs review', 'ok'),
        step('🧮', 'App', 'The difference it shows includes the tax', `Shown: ${money(x.mismatch_amount)} · real gap: ${money(x.real)}`, st(r), `Show the real gap of ${money(x.real)}`),
      ],
    };
  },

  C05: (r) => {
    const by = grab(r.observed, /locked_by_name "([^"]+)"/, '?');
    return {
      headline: `A signed-in rep is correctly refused, but anyone on the internet, with no login at all, can lock a job's price, under any name it likes ("${by}").`,
      impact_big: hit(r) ? 'Anyone on the internet can lock a price as "the owner"' : 'Only allowed staff can lock a price',
      steps: [
        step('👷', 'Rep', 'A rep tries to lock a price', grab(r.observed, /rep1: (HTTP \d+)/, '?') + ': refused', 'ok'),
        step('🕵️', 'No login needed', 'Anyone on the internet tries the same, giving a fake name', `Says it is "${by}"`, 'info'),
        step('⚙️', 'App', hit(r) ? 'The app accepts it' : 'The app refuses it', grab(r.observed, /No login: (HTTP \d+)/, '?'), st(r), 'Refuse calls with no login'),
        step('🔒', 'Result', hit(r) ? `The lock record says "${by}" did it` : 'No lock created', `Total ${tot(r, /total \$([\d,]+(?:\.\d\d)?)/)}`, st(r), 'The name must come from the real login'),
      ],
    };
  },

  C06: (r) => {
    const rw = rows(r);
    const lock = rw.find((x) => /lock/i.test(x.what))?.total, pay = rw.find((x) => /Payment/i.test(x.what)) || {};
    return {
      headline: `Finance corrected a sold job to ${money(lock)}. The price lock and the quote followed, but the payment schedule still asks for ${money(pay.total)}.`,
      impact_big: hit(r) ? `Customer billed ${money((pay.total || 0) - (lock || 0))} too much` : 'Payments follow the corrected price',
      steps: [
        step('👷', 'Rep', 'A rep tries to correct the price', 'Refused', 'ok'),
        step('💼', 'Finance', 'Finance corrects the price with a reason', `New price ${money(lock)}`, 'ok'),
        step('🔒', 'App', 'The lock and the quote take the new price', `Lock ${money(lock)} · quote ${money(rw.find((x) => x.what === 'Quote')?.total)}`, 'ok'),
        step('💳', 'App', 'The payment schedule is not touched', `Payments ${money(pay.p1)} / ${money(pay.p2)} / ${money(pay.p3)} = ${money(pay.total)}`, st(r), 'Recalculate the unpaid payments from the corrected price'),
      ],
    };
  },

  C07: (r) => {
    const s = sent(r);
    const to = s[0] ? (Array.isArray(s[0].to) ? s[0].to[0] : s[0].to) : '?';
    return {
      headline: `With no login, the test posted a fake "quote sold" message, as anyone on the internet could. The app believed it and sent ${s.length} contract email${s.length === 1 ? '' : 's'} to the sender's own address (${to}).`,
      impact_big: hit(r) ? 'Anyone on the internet can get the customer\'s contract emails' : 'Fake "sold" messages are refused',
      steps: [
        step('🕵️', 'No login needed', 'Sends a fake "quote sold" message with their own email', `Customer email given: ${to}`, 'info'),
        step('⚙️', 'App', hit(r) ? 'The app trusts the message, no login asked' : 'The app refuses it', grab(r.observed, /^(HTTP \d+)/, '?'), st(r), 'Accept only real events and use the addresses stored on the quote'),
        step('📧', 'App', `${s.length} contract email${s.length === 1 ? '' : 's'} go to the sender’s own address`, short(s.map((e) => e.subject).join(' · '), 120), s.length ? 'bad' : 'ok'),
        step('📄', 'Result', 'The real quote gets a sale date it never had', grab(r.observed, /now has sold date ([\d-]+)/, '') ? `Still "Sent", but sold date ${grab(r.observed, /now has sold date ([\d-]+)/)}` : '', hit(r) ? 'warn' : 'ok', 'The quote should not change'),
      ],
    };
  },

  C08: (r) => {
    const rw = rows(r);
    return {
      headline: 'A quote was sold before an admin had saved the "Quote Sold" rule in Settings. Only the customer was emailed: finance and contract admin were never told about the sale.',
      impact_big: hit(r) ? 'Sale happens, finance never hears about it' : 'Finance is told about every sale',
      steps: [
        step('👷', 'Rep', 'A quote is marked Sold', rw[0]?.when || 'First sale', 'info'),
        step('⚙️', 'App', 'The app looks for the saved notification rule: none', 'Default teams are not used', st(r), 'Use the default teams (finance, contract admin) when no rule is saved'),
        step('📧', 'App', 'Only the customer is emailed', `To: ${short(rw[0]?.to, 80)}`, st(r)),
        step('✅', 'Admin', 'After the rule is saved once, the next sale emails the teams', `To: ${short(rw[1]?.to, 100)}`, 'ok'),
      ],
    };
  },

  C09: (r) => {
    const name = grab(r.observed, /customer name "([^"]+)"/, '?');
    const was = grab(r.observed, /\(was "([^"]+)"\), phone/, '?');
    const phone = grab(r.observed, /phone "([^"]*)"/, '?');
    return {
      headline: `A rep edited the lead's contact details. The app copied them onto the already-signed contract: the customer is now "${name}" and the phone ${phone ? `"${phone}"` : 'is blank'}.`,
      impact_big: hit(r) ? 'A signed contract changes after signing' : 'Signed contracts stay as signed',
      steps: [
        step('✍️', 'Customer', 'The customer signs the contract', `Signed by "${was}"`, 'ok'),
        step('✏️', 'Rep', 'Later, the lead\'s name is edited and phone cleared', `New name "${name}"`, 'info'),
        step('⚙️', 'App', 'The app copies the lead\'s details onto every quote, signed or not', grab(r.observed, /\{"success":true,"updated":(\d+)\}/, '?') + ' quote updated', st(r), 'Leave signed contracts alone; changes go through a recorded correction'),
        step('❌', 'Result', 'The signed contract now shows different details', `Name "${name}", phone ${phone ? `"${phone}"` : '(blank)'}; still signed by "${was}"`, st(r)),
      ],
    };
  },

  C10: (r) => {
    const st1 = grab(r.observed, /lead is "([^"]+)"\. SAM/, '?');
    return {
      headline: `A Home Depot job was sold, but its lead stayed "${st1}": the app looks the lead up by the wrong number, so it never finds it. A lead created by hand did become Sold.`,
      impact_big: hit(r) ? 'Sold Home Depot jobs still show as open leads' : 'Sold jobs update their lead',
      steps: [
        step('👷', 'Rep', 'A quote made from a Home Depot lead is sold', `Quote points at "${grab(r.observed, /quote lead_id "([^"]+)"/, '?')}" (the booking number)`, 'info'),
        step('⚙️', 'App', 'The app searches for the lead by its internal id, not the booking number', 'Result: "Lead not found"', st(r), 'Find the lead by its booking number too'),
        step('❌', 'Result', `The lead stays "${st1}"`, 'Sales reports and follow-ups treat it as unsold', st(r)),
        step('✅', 'App', 'A hand-made lead on the same path becomes Sold', 'Status: Sold', 'ok'),
      ],
    };
  },

  C11: (r) => {
    const d = grab(r.observed, /Stored signing date: "([^"]+)"/, '?');
    return {
      headline: `The customer signed online: the job became Sold and its price was locked. But the signing date is whatever the page sends, so it was stored as ${d}.`,
      impact_big: hit(r) ? `Contract says it was signed on ${d}` : 'Signing date comes from the server',
      steps: [
        step('✍️', 'Customer', 'The customer signs on the contract page', `Signature 1: ${grab(r.observed, /First signature: (HTTP \d+)/, '?')}`, 'ok'),
        step('🔒', 'App', 'Job marked Sold, price frozen, signature backed up', `Locked at ${tot(r, /at \$([\d,]+(?:\.\d\d)?)/)} · backups: ${grab(r.observed, /signature backups: (\d+)/, '?')}`, 'ok'),
        step('🚫', 'App', 'A second signature is refused', grab(r.observed, /Second signature: (HTTP \d+)/, '?'), 'ok'),
        step('📅', 'App', 'The signing date is taken from the page, not the clock', `Stored date: ${d}`, st(r), 'Use the server\'s date and time of signing'),
      ],
    };
  },

  C12: (r) => {
    const err = grab(r.observed, /Admin: HTTP (\d+)/, '?');
    return {
      headline: `An admin pressed "lock all old sold contracts" to protect jobs sold before the price lock existed. The rep was correctly refused, but the admin run crashed (error ${err}) and locked nothing, so those old jobs stay unprotected.`,
      impact_big: hit(r) ? `Old sold jobs stay unprotected: ${grab(r.observed, /Locks now: (\d+)/, '0')} locked` : 'Old sold jobs get locked',
      steps: [
        step('👷', 'Rep', 'A rep tries the bulk lock', grab(r.observed, /rep1: (HTTP \d+)/, '?') + ': refused', 'ok'),
        step('🛠️', 'Admin', 'An admin runs it on old sold jobs', '2 sold jobs without a lock', 'info'),
        step('⚙️', 'App', 'The tool crashes reading the list of jobs', `The list comes back in a form the tool cannot read (error "${short(grab(r.observed, /\{"error":"([^"]+)"\}/, '?'), 60)}")`, st(r), 'Lock each job at its recorded total'),
        step('❌', 'Result', 'No job is locked', `Locks now: ${grab(r.observed, /Locks now: (\d+)/, '?')}`, st(r)),
      ],
    };
  },

  C13: (r) => {
    const to = grab(r.observed, /queued for "([^"]+)"/, '?');
    return {
      headline: `A rep who is not on the job sent another rep's customer contract, with its signing link, to an outside address (${to}). The app queued it for sending.`,
      impact_big: hit(r) ? 'Any login, whatever its role, can email any customer\'s contract anywhere' : 'Only the job\'s rep can send its contract',
      steps: [
        step('🕵️', 'No login', 'A request with no login tries to send a contract', grab(r.observed, /Anonymous: (HTTP \d+)/, '?') + ': refused', 'ok'),
        step('👷', 'Rep', 'A different rep sends the contract to an address of their choice', `To: ${to}`, 'info'),
        step('⚙️', 'App', 'The app only checks for a login, of any role', grab(r.observed, /rep2: (HTTP \d+)/, '?'), st(r), 'Only the job\'s rep or office staff, to the customer on file'),
        step('📧', 'Result', 'The contract email is queued to that address', `Status "${grab(r.observed, /status "([^"]+)"/, '?')}", sends after the Undo window`, st(r)),
      ],
    };
  },

  C14: (r) => {
    return {
      headline: 'Anyone on the internet who has a quote\'s id (it is part of every customer quote link) can download the contract PDF with no login. For a signed job, that no-login download is what creates the permanent "signed contract" copy.',
      impact_big: hit(r) ? 'Anyone on the internet can read customer names, addresses and prices' : 'Contracts need a login or customer link',
      steps: [
        step('🕵️', 'No login needed', 'Asks for a contract by the quote\'s id, no login', 'Quote Q-TEST-0001', 'info'),
        step('📄', 'App', hit(r) ? 'The app returns the contract PDF' : 'The app refuses', grab(r.observed, /Q-TEST-0001: (HTTP \d+)/, '?') + (/PDF returned/.test(r.observed) ? ', PDF returned' : ''), st(r), 'Refuse without a login or the customer\'s link'),
        step('🕵️', 'No login needed', 'Asks for a signed job with no stored copy yet', 'Quote Q-TEST-0002', 'info'),
        step('🗄️', 'Result', 'That request creates and saves the official signed copy', grab(r.observed, /Q-TEST-0002: (HTTP \d+)/, '?') + ' · signed-contract file saved', st(r), 'The signed copy should be frozen at signing'),
      ],
    };
  },

  C15: (r) => {
    const n = sent(r).length;
    return {
      headline: `An old "contract signed" notice can still be triggered with no login. Calling it twice sent ${n} emails: the rep got "Deal signed" twice and the customer got their contract twice.`,
      impact_big: hit(r) ? 'Anyone on the internet can spam reps and customers with contract emails' : 'Notice can only be sent once',
      steps: [
        step('🕵️', 'No login needed', 'Anyone on the internet calls the notice twice', short(grab(r.observed, /Calls: (HTTP \d+)/, '?') + ', ' + grab(r.observed, /, (HTTP \d+)\. Emails/, '?'), 60), 'info'),
        step('⚙️', 'App', 'The app sends both emails every time', 'No login check, no "already sent" check', st(r), 'Refuse calls with no login; one notice per signing'),
        step('📧', 'Result', `${n} emails sent`, short(sent(r).map((e) => e.subject).slice(0, 2).join(' · '), 120), st(r)),
      ],
    };
  },

  C16: (r) => {
    return {
      headline: `A manager put back ${grab(r.observed, /restored (\d+), skipped/, '?')} sold jobs that the 60-day auto-archive had hidden. A rep was refused, and nothing else was touched.`,
      impact_big: hit(r) ? 'Restore touches the wrong jobs' : 'This is what good looks like: only the right jobs restored',
      steps: [
        step('👷', 'Rep', 'A rep tries to restore archived jobs', grab(r.observed, /Rep: (HTTP \d+)/, '?') + ': refused', 'ok'),
        step('🧑‍💼', 'Manager', 'A sales manager runs the restore', `Restored ${grab(r.observed, /restored (\d+), skipped/, '?')}, errors ${grab(r.observed, /errors (\d+)/, '?')}`, st(r)),
        step('📂', 'App', 'Only auto-archived sold jobs come back', short(grab(r.observed, /States after: ([^.]+)\./, ''), 140), st(r)),
        step('🔁', 'App', 'Running it again changes nothing', `Second run restored ${grab(r.observed, /Second run: restored (\d+)/, '?')}`, st(r)),
      ],
    };
  },

  C17: (r) => {
    const rd = rows(r).find((x) => /Red Deer/i.test(x.region)) || {};
    return {
      headline: `A job sold in "${rd.region || 'Red Deer'}" could not be filed in SharePoint because only four regions are set up. The filing failed and nobody was told.`,
      impact_big: hit(r) ? 'Contract never filed, and no one knows' : 'Every sale is filed or reported',
      steps: [
        step('👷', 'Rep', `A job in ${rd.region || 'Red Deer'} is marked Sold`, rd.quote || '', 'info'),
        step('⚙️', 'App', 'The app looks for that region\'s SharePoint site', short(rd.error || '', 90), st(r), 'Map every region, or file it in a default place'),
        step('🔕', 'Result', 'The filing stops with an error, silently', `Notices, emails or log entries: ${grab(r.observed, /entries created: (\d+)/, '?')}`, st(r), 'Tell the office or an admin that filing failed'),
      ],
    };
  },

  C18: (r) => {
    return {
      headline: `The admin "re-export all sold jobs to SharePoint" tool also picks up deleted sold jobs, and jobs it cannot file are only counted ("skipped ${grab(r.observed, /skipped (\d+)/, '?')}"), never named.`,
      impact_big: 'Owner decision: should deleted jobs be exported?',
      steps: [
        step('👷', 'Rep', 'A rep tries the export', grab(r.observed, /Rep: (HTTP \d+)/, '?') + ': refused', 'ok'),
        step('🛠️', 'Admin', 'An admin runs the export', `Jobs found: ${grab(r.observed, /total (\d+)/, '?')}`, 'info'),
        step('🗑️', 'App', 'A deleted sold job is included', `Attempted: ${grab(r.observed, /jobs attempted: ([^.]+)/, '?')}`, 'warn', 'Owner to decide; normally only live sold jobs'),
        step('🔢', 'App', 'Jobs in unknown regions are just counted', `Skipped: ${grab(r.observed, /skipped (\d+)/, '?')} (not named)`, 'warn', 'Name the jobs that could not be filed'),
      ],
    };
  },

  C19: (r) => {
    const len = grab(r.observed, /signature length: ([\d,]+) characters/, '?');
    const start = grab(r.observed, /starts "(data:[^;,]+)/, '?');
    return {
      headline: `With no login, the signing page accepted a ${len}-character "signature" that is not even an image (${start}). The quote became Sold.`,
      impact_big: hit(r) ? 'Junk accepted as a signature; job marked Sold' : 'Only real signature images accepted',
      steps: [
        step('🌐', 'No login needed', 'A request with no login sends 3 MB of text as the signature', `Type: ${start}`, 'info'),
        step('⚙️', 'App', 'The app does not check it is an image', grab(r.observed, /^(HTTP \d+)/, '?'), st(r), 'Accept only a small PNG/JPEG image'),
        step('💾', 'App', 'It is stored as the signature', `${len} characters`, st(r)),
        step('❌', 'Result', 'The quote is now Sold', `Status: ${grab(r.observed, /status after: (\w+)/, '?')}`, st(r)),
      ],
    };
  },

  C20: (r) => {
    const box = (b) => (rows(r).find((x) => x.box === b) || {}).amount || '?';
    const sum = grab(r.observed, /add up to (\$[\d,]+\.\d\d)/, '?');
    return {
      headline: `On a private contract the payment boxes print ${box('Deposit Upon Signing')} / ${box('Due Upon Start')} / ${box('Due Mid-Project')} / ${box('Due on Completion')}, adding up to ${sum}, but the contract total is ${box('Total')}.`,
      impact_big: hit(r) ? `Signed contract asks for ${sum} on a ${box('Total')} job` : 'Payment boxes match the total',
      steps: [
        step('✍️', 'Customer', 'The customer signs a private quote', `Total ${box('Total')}`, 'info'),
        step('📄', 'App', 'The app prints the signed contract', 'With four payment boxes', 'info'),
        step('💳', 'App', 'An extra mid-project payment is printed', `Mid-project ${box('Due Mid-Project')}`, st(r), '40/40/20: three boxes'),
        step('❌', 'Result', 'The boxes add up to more than the total', `${sum} vs ${box('Total')}`, st(r)),
      ],
    };
  },

  C21: (r) => {
    const lo = grab(r.observed, /Lower-case address: Postal box "([^"]*)"/, '');
    const up = grab(r.observed, /Upper-case address: Postal box "([^"]*)"/, '?');
    return {
      headline: `If the customer’s postal code was typed in lower case, the Postal box on the signed contract is ${lo ? `"${lo}"` : 'blank'}. In capitals it prints "${up}".`,
      impact_big: hit(r) ? 'Signed contracts missing the postal code' : 'Postal code always printed',
      steps: [
        step('🏠', 'Rep', 'Address typed with a lower-case postal code', 'e.g. "l6t 5j6"', 'info'),
        step('📄', 'App', 'Contract printed: Postal box', lo ? `"${lo}"` : 'Empty', st(r), 'Show the postal code, ideally in capitals'),
        step('🔁', 'App', 'Same address in capitals', `Postal box "${up}"`, 'ok'),
      ],
    };
  },

  C22: (r) => {
    const got = grab(r.observed, /prints as "([^"]+)"/, '?');
    return {
      headline: `On a change-order contract, a removed line prints as "${got}", with a stray space before the colon.`,
      impact_big: hit(r) ? 'Small typo on signed change orders' : 'Removed lines print cleanly',
      steps: [
        step('📝', 'Rep', 'A change order removes an item', 'Line "Removed after signing: Niche"', 'info'),
        step('📄', 'App', 'The change-order contract is printed', '', 'info'),
        step('🔤', 'Result', 'The line reads with a stray space', `"${got}"`, st(r, 'warn'), '"Removed: Niche"'),
      ],
    };
  },

  C23: (r) => {
    const second = grab(r.observed, /Second wording save: (HTTP \d+)/, '?');
    return {
      headline: `On a sold job, the "fill in missing product codes" fix adds the SKU to a material line. After that, a wording-only edit is refused (${second}), as if the price had changed.`,
      impact_big: hit(r) ? 'SKU fix locks out harmless edits' : 'Wording edits still save after the SKU fix',
      steps: [
        step('🔒', 'App', 'The sold job is locked, one material has no SKU', '', 'info'),
        step('✏️', 'Admin', 'Wording-only change: saved', grab(r.observed, /First wording save: (HTTP \d+)/, '?'), 'ok'),
        step('🏷️', 'Admin', 'The missing SKU is filled in', `SKU now ${grab(r.observed, /SKU now "([^"]+)"/, '?')}`, 'info'),
        step('❌', 'Admin', 'Same wording-only change: refused', `${second}: "contract value is locked"`, st(r), 'The SKU fix does not change the price; the edit should save'),
      ],
    };
  },

  C24: (r) => ({
    headline: `When the customer signs, the job goes straight to ${grab(r.observed, /Status after signing: (\w+)/, '?')} with no cooling-off end date recorded, and the paperwork check is not run (still "${grab(r.observed, /documentation_status: "([^"]+)"/, '?')}").`,
    impact_big: 'Owner decision: wait out the 10-day cancellation window?',
    steps: [
      step('✍️', 'Customer', 'The customer signs online', grab(r.observed, /^(HTTP \d+)/, '?'), 'ok'),
      step('🔒', 'App', 'The job is Sold and its price locked', `Locked: ${grab(r.observed, /contract_value_locked: (\w+)/, '?')}`, 'info'),
      step('📅', 'App', 'No cancel-by date is recorded', `Cooling-off fields: ${grab(r.observed, /fields on the quote: (\w+)/, '?')}`, 'warn', 'Record when the 10-day window ends, or confirm this is intended'),
      step('📎', 'App', 'Paperwork check not run', `Documentation: "${grab(r.observed, /documentation_status: "([^"]+)"/, '?')}"`, 'warn', 'Signing should run the documentation check'),
    ],
  }),
};
