// Story strips for the Payments stage (P..).
// Note: reminder emails in some runs go to many admin addresses; details show counts only, never the addresses.
import { step, hit, st, grab, num, money, short, rows, sent } from './_lib.mjs';

const M = /\$([\d,]+(?:\.\d\d)?)/;
const sched = (s) => grab(s, /(\$[\d,]+\.\d\d \/ \$[\d,]+\.\d\d \/ \$[\d,]+\.\d\d)/, '?');

export default {
  P01: (r) => {
    const s = sched(r.observed);
    const sum = grab(r.observed, /sum (\$[\d,]+\.\d\d)/, '?');
    return {
      headline: `A ${sum} job is sold and the app sets up the three payments: 40% deposit, 40% before work starts, 20% at completion (${s}).`,
      impact_big: hit(r) ? 'Payment schedule is wrong' : 'This is what good looks like: 40/40/20, to the cent',
      steps: [
        step('👷', 'Rep', 'The quote is marked Sold', `Price ${sum}`, 'info'),
        step('⚙️', 'App', 'The app creates the payment record', `Records: ${grab(r.observed, /Payment records: (\d+)/, '?')}`, st(r)),
        step('💳', 'App', 'Three payments: 40% / 40% / 20%', s, st(r)),
        step('✅', 'Result', 'The payments add up to the price', `Sum ${sum}`, st(r)),
      ],
    };
  },

  P02: (r) => {
    const parts = String(r.observed).split(';').map((x) => x.trim()).filter(Boolean);
    const a = parts[0] || '', b = parts[1] || '';
    return {
      headline: 'For some prices, rounding each payment on its own means the three payments add up to a cent less, or a cent more, than the price.',
      impact_big: hit(r) ? 'Payments don\'t add up to the price (off by a cent)' : 'Payments always add up to the price',
      steps: [
        step('👷', 'Rep', 'Jobs sold at prices that do not split evenly', short(`${grab(a, /(\$[\d,]+\.\d\d)/)} and ${grab(b, /(\$[\d,]+\.\d\d)/)}`, 60), 'info'),
        step('⚙️', 'App', 'Each of the three payments is rounded separately', 'Nobody takes the leftover cent', st(r, 'warn'), 'The last payment should take the leftover cent'),
        step('💳', 'Result', 'One schedule is a cent short', short(a.replace(/^Q-PAY-\d+ /, ''), 110), st(r)),
        step('💳', 'Result', 'Another is a cent over', short(b.replace(/^Q-PAY-\d+ /, ''), 110), st(r)),
      ],
    };
  },

  P03: (r) => {
    const now = grab(r.observed, /against a total of (\$[\d,]+\.\d\d)/, '?');
    const owed = grab(r.observed, /= (\$[\d,]+\.\d\d) against/, '?');
    const diff = (num(now, M) || 0) - (num(owed, M) || 0);
    return {
      headline: `The price of a sold job went up to ${now}. The payment schedule never changed and still asks for ${owed}.`,
      impact_big: hit(r) ? `${money(diff)} never asked for` : 'Payments follow the new price',
      steps: [
        step('👷', 'Rep', 'The job is sold and the payments are set', sched(grab(r.observed, /Schedule after the sale: (.+?)\. After/, '')), 'ok'),
        step('✏️', 'Finance', 'The job\'s price changes after the sale', `New total ${now}`, 'info'),
        step('⚙️', 'App', 'The app sees payments already exist and does nothing', '"amounts already set"', st(r), 'Update the unpaid payments, or tell finance they no longer match'),
        step('❌', 'Result', 'The schedule still adds up to the old price', `Asks for ${owed} on a ${now} job`, st(r)),
      ],
    };
  },

  P04: (r) => {
    const deleted = /real record DELETED/.test(r.observed);
    return {
      headline: 'A rep created a second payment record for a job, with every box ticked "paid". The app kept that one and permanently deleted the real record with the verified deposit.',
      impact_big: hit(r) ? 'Real deposit record deleted; job shows "all paid"' : 'The real payment record is kept',
      steps: [
        step('💼', 'Finance', 'The job has its real payment record, deposit verified', `Records: ${grab(r.observed, /Records before: (\d+)/, '?')} after the rep adds one`, 'ok'),
        step('👷', 'Rep', 'A rep adds a second record marked all paid', 'Any login can create one, whatever the role', st(r, 'warn'), 'Only finance should create payment records'),
        step('⚙️', 'App', 'The app keeps the record that "looks fuller"', `Records after: ${grab(r.observed, /Records after: (\d+)/, '?')}`, st(r), 'Never delete; flag the duplicate for finance'),
        step('❌', 'Result', deleted ? 'The real record is gone for good' : 'The real record is kept', short(grab(r.observed, /Remaining: (.+)$/, ''), 100), st(r)),
      ],
    };
  },

  P05: (r) => {
    const x = rows(r)[0] || {};
    return {
      headline: 'A job sold 25 days ago still has not paid its deposit. The daily payment reminder says nothing, because it only looks at jobs that already have a start date.',
      impact_big: hit(r) ? 'Unpaid deposits are never chased' : 'Overdue deposits are flagged',
      steps: [
        step('👷', 'Rep', 'The job is sold', x.sold_date ? `Sold ${x.sold_date}, no start date yet` : 'No start date yet', 'info'),
        step('💳', 'Customer', 'The deposit is not paid', '25 days since the sale', 'warn'),
        step('⚙️', 'App', 'The daily reminder skips jobs without a start date', short(grab(r.observed, /"message":"([^"]+)"/, '?'), 80), st(r), 'List the deposit as overdue'),
        step('🔕', 'Result', 'Nobody is reminded', `Emails: ${grab(r.observed, /Emails attempted: (\d+)/, '?')}`, st(r)),
      ],
    };
  },

  P06: (r) => {
    const row3 = rows(r).find((x) => /3rd/.test(x.m)) || {};
    const n = sent(r).length;
    return {
      headline: `The final 20% payment (${row3.amt || '?'}) is due at completion, but the daily reminder marks it "${row3.flag || 'Overdue'}" before the job has even started.`,
      impact_big: hit(r) ? 'False "overdue" alarms to finance and admins' : 'No false alarms',
      steps: [
        step('💳', 'Customer', 'Deposit paid; work not started', short(rows(r).map((x) => `${x.m}: ${x.state}`).slice(0, 2).join(' · '), 110), 'ok'),
        step('⚙️', 'App', 'The reminder judges the final payment by the site-visit date', 'Not by the completion date', st(r), 'The 3rd payment is due only at completion'),
        step('📧', 'App', `"Overdue" alert sent to ${n} people`, short(sent(r)[0]?.subject, 80), st(r)),
        step('❌', 'Result', `The final payment is shown as "${row3.flag || '?'}"`, `${row3.amt || '?'} · ${row3.state || ''}`, st(r)),
      ],
    };
  },

  P07: (r) => {
    const n = sent(r).length;
    return {
      headline: `Work starts tomorrow and the 2nd payment is unpaid: the daily reminder sends a "due tomorrow" alert (${n} recipients).`,
      impact_big: hit(r) ? 'Reminder missed' : 'This is what good looks like: finance reminded in time',
      steps: [
        step('📅', 'App', 'A job starts tomorrow', '2nd payment (40%) unpaid', 'info'),
        step('⚙️', 'App', 'The daily reminder finds it', `Alerts: ${grab(r.observed, /"alertCount":(\d+)/, '?')}`, st(r)),
        step('📧', 'Finance', 'Finance gets the reminder', short(sent(r)[0]?.subject, 80), st(r)),
        step('⚠️', 'Note', 'It fires on that one day only', 'If the daily run is missed, no reminder', 'warn', 'Keep reminding until it is paid'),
      ],
    };
  },

  P08: (r) => {
    const rw = rows(r);
    return {
      headline: `The deposit was verified 10 days ago and the job already has a start date (${rw[0]?.start || '?'}). Scheduling is still told "no scheduling action taken".`,
      impact_big: hit(r) ? 'False alarms tell scheduling to book jobs already booked' : 'No false alarms',
      steps: [
        step('💼', 'Finance', 'The deposit is verified', 'Day 10 after verifying', 'ok'),
        step('📅', 'Scheduling', 'The job is already booked', `Start ${rw[0]?.start || '?'}`, 'ok'),
        step('⚙️', 'App', 'The daily check ignores the booked date (days 5 to 29)', `Alerts on day 10: ${rw[0]?.alerts ?? '?'}`, st(r), 'No alert when a start date is booked'),
        step('📧', 'Result', 'Scheduling gets a false "unscheduled" alert', short(sent(r)[0]?.subject, 80), st(r)),
        step('🔁', 'App', 'On day 35 the same job is treated as fine', `Alerts on day 35: ${rw[1]?.alerts ?? '?'}`, 'info'),
      ],
    };
  },

  P09: (r) => {
    const rw = rows(r);
    const direct = rw.find((x) => /Direct/i.test(x.how)) || {};
    return {
      headline: 'A sales rep who tries to verify a deposit the way the finance screen does is refused. But the rep can tick "deposit verified" by saving the job’s payment record directly, which skips the finance check.',
      impact_big: hit(r) ? 'A rep can mark their own deposit as verified' : 'Only finance can verify payments',
      steps: [
        step('👷', 'Rep', 'A rep tries to verify the deposit the way the finance screen does', `${rw[0]?.res || '?'}: refused`, 'ok'),
        step('👷', 'Rep', 'The rep saves the payment record directly instead', `${direct.res || '?'}`, st(r), 'Refuse: only admin, finance or contract admin'),
        step('❌', 'Result', 'The deposit now shows as verified', `Verified: ${direct.verified || '?'}`, st(r)),
        step('🔍', 'Note', 'To confirm on the live system', 'The lab does not enforce data rules; the rule in the app says any login, whatever the role, may save', 'warn'),
      ],
    };
  },

  P10: (r) => {
    const x = rows(r)[0] || {};
    return {
      headline: `A sales manager marked a job "Sold Paid in Full" with ${x.paid || 'no'} payments received. The app does not check payments at all.`,
      impact_big: 'Owner decision: "paid in full" with $0 received',
      steps: [
        step('👷', 'Rep', 'A rep tries to mark it paid in full', grab(r.observed, /Rep: (HTTP \d+)/, '?') + ': refused', 'ok'),
        step('🧑‍💼', 'Manager', 'A sales manager marks it paid in full', grab(r.observed, /Sales manager: (HTTP \d+)/, '?'), 'warn', 'Only when payments are verified, or by finance with a reason'),
        step('⚙️', 'App', 'No payment check', `Payments verified: ${x.paid || '?'}`, 'warn'),
        step('📂', 'Result', 'The job leaves the payments list', `Status "${x.status || '?'}"`, 'warn'),
      ],
    };
  },

  P11: (r) => {
    const pct = grab(r.observed, /commission (\d+(?:\.\d+)?)%/, '?');
    const amt = grab(r.observed, /= (\$[\d,]+\.\d\d)/, '?');
    return {
      headline: `Finance verified the deposit, and the rep's commission was set to ${pct}%: ${amt}. Payouts were left alone.`,
      impact_big: hit(r) ? 'Commission set wrong' : 'This is what good looks like: commission set correctly',
      steps: [
        step('💼', 'Finance', 'Finance ticks the deposit verified', grab(r.observed, /Verify: (HTTP \d+)/, '?'), 'ok'),
        step('⚙️', 'App', 'The app works out the rep\'s commission', `${pct}% of the price before tax`, st(r)),
        step('💰', 'Result', 'Commission recorded on the job', amt, st(r)),
        step('🧾', 'App', 'Payouts are not touched', `Payouts: ${grab(r.observed, /Payouts recorded: ([\d /]+)/, '?').trim()}`, st(r)),
      ],
    };
  },

  P12: (r) => {
    const n = grab(r.observed, /Card vault records: (\d+)/, '?');
    return {
      headline: `Anyone on the internet who knows the app’s address, with no login, could set up and save a card on a real quote, and on a quote that does not exist. ${n} card records were saved.`,
      impact_big: hit(r) ? 'No login needed to attach cards to any customer’s job' : 'Cards only from a valid signing link',
      steps: [
        step('🕵️', 'No login needed', 'A stranger asks the card service for a setup key', grab(r.observed, /createSetupIntent: (HTTP \d+)/, '?'), st(r), 'Only from a valid signing link'),
        step('💳', 'No login needed', 'The stranger saves a card to a real quote', grab(r.observed, /saveCardToVault \(real quote\): (HTTP \d+)/, '?'), st(r), 'Check the card belongs to this customer'),
        step('👻', 'No login needed', 'The stranger saves a card to a quote that does not exist', grab(r.observed, /saveCardToVault \(no such quote\): (HTTP \d+)/, '?'), st(r), 'Refuse unknown quotes'),
        step('🔒', 'App', 'Full card numbers are not stored', `Full card number stored: ${grab(r.observed, /Full card number stored: (\w+)/, '?')}`, 'ok'),
      ],
    };
  },

  P13: (r) => {
    const files = rows(r).map((x) => x.files).filter(Boolean).join(', ');
    return {
      headline: 'A staff member outside finance (role hr) sent the customer’s "payment verified" letter, with its PDFs, to an outside address of their choosing. The app sent it.',
      impact_big: hit(r) ? 'Staff logins can send payment letters to any address' : 'Only finance sends payment letters',
      steps: [
        step('💼', 'Finance', 'The deposit on a sold job is verified', grab(r.steps?.[0], /1st payment \((\$[\d,]+)\)/, ''), 'info'),
        step('🧑‍💻', 'HR', 'An HR user asks to send the letter to an outside address', 'Not finance, not on the job; any login that can read the quote can do the same', st(r, 'warn'), 'Refuse: only finance or the automation'),
        step('⚙️', 'App', 'The app sends it', grab(r.observed, /^(HTTP \d+)/, '?'), st(r), 'Never to an address taken from the request'),
        step('📧', 'Result', 'An outside address gets the letter and PDFs', short(files || `Emails: ${sent(r).length}`, 100), st(r)),
      ],
    };
  },

  P14: (r) => {
    const n = sent(r).length;
    const t = sent(r)[0]?.to;
    const cnt = t ? (Array.isArray(t) ? t.length : String(t).split(',').length) : '?';
    return {
      headline: `When finance verifies a deposit, the customer’s letter is sent with the scheduler and finance on the same To line, so the customer sees staff addresses. If finance unticks and re-ticks the deposit, the customer gets the letter again (${n} emails in this test).`,
      impact_big: hit(r) ? 'Customer sees staff addresses and can get the same letter twice' : 'One email, to the customer alone',
      steps: [
        step('💼', 'Finance', 'Finance ticks the deposit verified', grab(r.steps?.[1], /1st payment \((\$[\d,]+)\)/, ''), 'info'),
        step('📧', 'App', `The letter goes to ${cnt} people on one To line`, 'The customer, the scheduler and finance together', st(r), 'Customer alone; staff get their own copy or BCC'),
        step('🖥️', 'App', 'The Financial Operations screen’s extra send is refused', `${grab(r.observed, /extra call: (HTTP \d+)/, '?')}, emails from it: ${grab(r.observed, /emails from it: (\d+)/, '?')}`, 'info'),
        step('🔁', 'Finance', 'Finance unticks the deposit and ticks it again', `The job already shows the letter as sent: ${grab(r.observed, /payment_1_email_sent after it: (\w+)/, '?')}`, 'info'),
        step('📧', 'Customer', 'The customer gets the same letter again', `Emails in total: ${n}`, n >= 2 ? 'bad' : 'ok', 'Skip: the letter was already sent'),
      ],
    };
  },

  P15: (r) => {
    const name = grab(r.observed, /coordinator (\w+) who is copied/, '?');
    const n = String(grab(r.observed, /To line: (.+?)\.?$/, '')).split(',').filter(Boolean).length;
    return {
      headline: `The customer’s deposit letter says "your project coordinator ${name} who is copied on this email", but ${name} never gets it. The job’s district field was blank: the letter text looked up the store’s district and found ${name}; the recipient list only looked at the blank field.`,
      impact_big: hit(r) ? 'Letter promises a coordinator who never got it' : 'The named coordinator is copied',
      steps: [
        step('🏬', 'App', 'Job at a store whose district is known, district field blank', '', 'info'),
        step('💼', 'Finance', 'The deposit is verified and the letter is sent', '', 'info'),
        step('📝', 'App', 'Letter text names the coordinator', `"…${name} who is copied"`, st(r, 'warn')),
        step('❌', 'Result', 'Only the customer receives it', `Recipients: ${n || '?'} (the customer)`, st(r), `Copy ${name}, or drop the claim`),
      ],
    };
  },

  P16: (r) => ({
    headline: `When the payment letter PDF is large (1 MB), sending crashes with "${grab(r.observed, /"error":"([^"]+)"/, '?')}" and the customer gets nothing.`,
    impact_big: hit(r) ? 'Large letters never reach the customer' : 'Large letters still go out',
    steps: [
      step('💼', 'Finance', 'The deposit is verified', '', 'info'),
      step('📄', 'App', 'The letter PDF is 1 MB', '', 'info'),
      step('💥', 'App', 'Sending crashes', `HTTP ${grab(r.observed, /answered HTTP (\d+)/, '?')}: ${grab(r.observed, /"error":"([^"]+)"/, '?')}`, st(r), 'Attach it and send'),
      step('🔕', 'Customer', 'No email', `Emails sent: ${grab(r.observed, /Emails sent: (\d+)/, '?')}`, st(r)),
    ],
  }),

  P17: (r) => ({
    headline: `The payment letter has the company mailing address but no unsubscribe or opt-out wording, and no unsubscribe header.`,
    impact_big: 'Owner/lawyer decision: opt-out needed?',
    steps: [
      step('💼', 'Finance', 'The deposit is verified and the letter is sent', `Emails: ${grab(r.observed, /Emails sent: (\d+)/, '?')}`, 'info'),
      step('🏢', 'App', 'Sender mailing address included', grab(r.observed, /Mailing address \([^)]*\): (\w+)/, '?'), 'ok'),
      step('🚪', 'App', 'No opt-out wording or unsubscribe header', `Header: ${grab(r.observed, /List-Unsubscribe header: ([\w ]+)/, '?')}`, 'warn', 'Add an opt-out where the law requires it'),
    ],
  }),

  P18: (r) => {
    const status = grab(r.observed, /Quote status now "([^"]+)"/, '?');
    return {
      headline: `A scheduler clicks "Override — Mark Job Complete" on a job where nothing has been paid. The app ticks the final payment as verified and marks the job "${status}", so it drops off finance’s active payments list.`,
      impact_big: hit(r) ? 'Unpaid job shown as paid in full and removed from finance’s list' : 'Only finance verifies payments',
      steps: [
        step('💳', 'App', 'A sold job with nothing paid yet', short(grab(r.steps?.[0], /schedule (\$[\d,]+ \/ \$[\d,]+ \/ \$[\d,]*\d)/, ''), 60), 'info'),
        step('📅', 'Scheduler', 'The scheduler confirms "Override — Mark Job Complete"', grab(r.observed, /^(HTTP \d+)/, '?'), 'info'),
        step('⚙️', 'App', 'The final payment is ticked verified', `3rd verified: ${grab(r.observed, /3rd verified (\w+)/, '?')}, dated ${grab(r.observed, /3rd verified \w+ \(date ([^)]+)\)/, '?')}`, st(r), 'Record completion only; finance verifies money'),
        step('📂', 'App', `The job is marked "${status}"`, 'It moves to Archived Payments', status === 'Sold Paid in Full' ? st(r) : 'ok', 'Stay on finance’s list until the money is in'),
        step('❌', 'Result', 'The first two payments are still unverified', `1st: ${grab(r.observed, /1st verified (\w+)/, '?')}, 2nd: ${grab(r.observed, /2nd verified (\w+)/, '?')}`, st(r)),
      ],
    };
  },
};
