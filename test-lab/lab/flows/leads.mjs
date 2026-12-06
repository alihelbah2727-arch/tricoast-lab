// Story strips for the Leads stage: lead-email tests (H..) and stage tests (L.., V..).
import { step, hit, st, grab, grabAll, num, short, rows, mail, serviceOf, hdEmail, aiRead, sentLine, sent } from './_lib.mjs';

const LOST = 'Lead thrown away. Nobody is told.';

const base = {
  H01: (r) => {
    const e = mail(r);
    const no = grab(r.observed, /Lead number: (\S+);/, '?');
    const to = grab(r.observed, /assigned to ([^;]+);/, '?');
    return {
      headline: 'A normal Home Depot lead email becomes a lead, numbered and given to the store\'s rep, who is emailed once.',
      impact_big: 'This is what good looks like: lead in, rep told',
      steps: [
        hdEmail(e),
        aiRead(e),
        step('⚙️', 'App', 'The app creates the lead', `Lead #${no}, customer ${grab(r.observed, /saved as "([^"]+)"/, '?')}`, 'ok'),
        step('👷', 'Rep', 'The store\'s rep gets it', `Assigned to ${to}; ${grab(r.observed, /emails sent: (\d+)/, '?')} email to the rep`, 'ok'),
      ],
    };
  },

  H02: (r) => {
    const e = mail(r);
    return {
      headline: 'When the AI wrongly answers "not a lead", the app deletes the lead silently: nothing saved, nobody told.',
      impact_big: 'Lost lead: one AI mistake and a whole job is never quoted',
      steps: [
        hdEmail(e, 'Home Depot sends a normal lead email'),
        aiRead(e, { title: 'The AI wrongly says "not a lead"', should: 'Any doubt should send the email to an admin to check' }),
        step('⚙️', 'App', 'The app believes the AI and stops', grab(r.observed, /Records saved: \d+/, '') + ' · ' + grab(r.observed, /Emails\/alerts: \d+/, ''), st(r), 'Keep the email in a "needs review" list or alert an admin'),
        step('❌', 'Result', hit(r) ? LOST : 'The lead is kept', 'Only trace: one line in a server log', st(r)),
      ],
    };
  },

  H03: (r) => {
    const e = mail(r);
    const svc = serviceOf(e) || 'unknown service';
    return {
      headline: `Home Depot sends a real lead for "${svc}". The app does not know that service name, so it throws the lead away.`,
      impact_big: 'Lost lead: a whole job never quoted',
      steps: [
        hdEmail(e),
        step('📄', 'Home Depot', 'The service is one the app has no word for', `Service: ${svc}`, 'info'),
        aiRead(e),
        step('⚙️', 'App', 'Service not in the app\'s keyword list, so it drops the email', grab(r.observed, /Records saved: \d+/, 'Records saved: 0'), st(r), 'Save it as "type unknown" and ask an admin to pick the type'),
        step('❌', 'Result', hit(r) ? LOST : 'The lead is kept', grab(r.observed, /Emails\/alerts: \d+/, ''), st(r)),
      ],
    };
  },

  H23: (r) => {
    const rowsA = r.evidence?.rows || [];
    const lost = rowsA.filter((x) => x.kind === 'lead' && !/created/.test(x.outcome));
    const upd = rowsA.filter((x) => x.kind === 'update' && /dropped/.test(x.outcome));
    const ex = lost[0];
    return {
      headline: `A real AI (Claude Sonnet) read ${rowsA.length || 'several'} realistic inbox emails with the app's exact instructions. ${lost.length} genuine lead${lost.length === 1 ? ' was' : 's were'} lost and ${upd.length} update${upd.length === 1 ? '' : 's'} silently dropped.`,
      impact_big: lost.length ? `${lost.length} real lead${lost.length === 1 ? '' : 's'} lost out of ${rowsA.length} emails` : 'No lead lost in this run',
      steps: [
        step('📧', 'Home Depot', `${rowsA.length} realistic emails arrive`, short(rowsA.map((x) => x.variant).join(' · '), 160), 'info'),
        step('🤖', 'AI', 'A real AI reads each one', `Said "not a lead" for ${rowsA.filter((x) => x.ai_said_is_lead === false).length} of ${rowsA.length}`, 'info'),
        step('⚙️', 'App', 'The app drops anything it cannot file', ex ? `e.g. "${short(ex.variant, 60)}" → ${ex.outcome}` : 'Every genuine lead was created', lost.length ? 'bad' : 'ok', 'Unclear emails should go to an admin, not the bin'),
        step('❌', 'Result', lost.length ? `${lost.length} genuine lead${lost.length === 1 ? '' : 's'} gone, nobody told` : 'All leads kept', upd.length ? `${upd.length} update/cancellation email${upd.length === 1 ? '' : 's'} also vanished` : '', lost.length || upd.length ? 'bad' : 'ok'),
      ],
    };
  },

  H24: (r) => {
    const dropped = (r.observed.match(/"[^"]+" → DROPPED/g) || []).map((x) => x.replace(' → DROPPED', ''));
    const wrong = (r.observed.match(/"[^"]+" → [^|]+\(should be [^)]+\)/g) || []);
    const total = grab(r.observed, /Problems: (\d+ of \d+)/, '?');
    return {
      headline: `16 believable Home Depot service names were sent in. ${total} go wrong: ${dropped.length} leads thrown away, ${wrong.length} filed under the wrong job type.`,
      impact_big: `${dropped.length} of 16 service names: lead thrown away on arrival`,
      steps: [
        step('📧', 'Home Depot', '16 lead emails, each with a different service name', 'e.g. "Tub to Shower Conversion", "Walk-in Tub Installation", "Shower Door Installation"', 'info'),
        step('🤖', 'AI', 'The AI reads every one correctly', 'All 16 read as leads', 'ok'),
        step('⚙️', 'App', 'The app matches the service against a short English word list', 'Order of the words decides the type', 'info'),
        step('🗑️', 'App', `${dropped.length} service names are not on the list: dropped`, short(dropped.join(', '), 150), dropped.length ? 'bad' : 'ok', 'Every one should become a lead'),
        step('📂', 'App', `${wrong.length} are filed under the wrong job type`, short(wrong[0] || '', 120), wrong.length ? 'warn' : 'ok', 'Filed under the type a sales rep would pick'),
      ],
    };
  },

  H26: (r) => {
    const e1 = mail(r, 0);
    const savedEmail = grab(r.observed, /Customer email saved as "([^"]+)"/, '?');
    const savedName = grab(r.observed, /Customer name saved as "([^"]+)"/, '?');
    return {
      headline: 'When Home Depot leaves out the customer\'s email or name, the app fills in Home Depot\'s own address and name instead.',
      impact_big: 'Quotes and messages go to Home Depot, not the customer',
      steps: [
        hdEmail(e1, 'Home Depot sends a lead with the customer email left empty'),
        step('⚙️', 'App', 'The app fills the gap with the sender\'s address', `Customer email: ${savedEmail}`, st(r), 'Leave it empty and flag it for the rep'),
        step('📧', 'Home Depot', 'A second lead arrives with no customer name', short(mail(r, 1)?.subject, 100), 'info'),
        step('⚙️', 'App', 'The app names the customer after the sender', `Customer name: ${savedName}`, st(r), 'Leave it empty and flag it'),
        step('❌', 'Result', 'Home Depot is now "the customer" on these leads', 'Quote, contract and follow-up emails would go to Home Depot', st(r)),
      ],
    };
  },

  H27: (r) => {
    const e1 = mail(r, 0);
    const savedB = grab(r.observed, /Saved booking_id=(\d+)/, '?');
    const real = grab(e1?.subject, /Booking ID No (\d+)/, '?');
    return {
      headline: `The customer wrote "measure" next to their phone number. The app took the phone number as the Booking ID (${savedB} instead of ${real}), so Home Depot's reminder made a second, duplicate lead.`,
      impact_big: 'Wrong booking number: Home Depot\'s follow-ups don\'t match',
      steps: [
        hdEmail(e1),
        step('💬', 'Customer', 'The customer\'s note mentions the measure and a cell number', `"measure ${savedB}"`, 'info'),
        step('⚙️', 'App', 'The app grabs the number after "measure" as the booking', `Saved booking ${savedB} (real one: ${real})`, st(r), `Keep Booking ID ${real} from the email`),
        step('📧', 'Home Depot', 'Home Depot sends a reminder for the real booking', short(mail(r, 1)?.subject, 100), 'info'),
        step('❌', 'Result', 'The reminder is not recognised: a second lead is made', grab(r.observed, /Leads now: (\d+)/, '?') + ' leads for one customer', st(r)),
      ],
    };
  },

  H11: (r) => {
    const e2 = mail(r, 1);
    const to = grab(r.observed, /BC lead assigned to (\S+@\S+?)\.(?:\s|$)/, '?');
    return {
      headline: `Two different customers share a phone number. The app links them as one client and gives the BC customer to the Ontario rep (${to}).`,
      impact_big: 'BC customer handed to the wrong province\'s rep',
      steps: [
        hdEmail(mail(r, 0), 'An Ontario lead arrives'),
        hdEmail(e2, 'A BC lead arrives with the same phone number'),
        step('⚙️', 'App', 'Same phone, so the app decides it is the same client', short(grab(r.observed, /matched existing lead [^"]*"[^"]*"/, 'Matched by "Same phone number"'), 110), st(r, 'warn'), 'A phone-only match across provinces should be checked by an admin'),
        step('👷', 'Rep', 'The BC lead goes to the Ontario rep', `Assigned to ${to}`, st(r), 'Should go to the BC store\'s rep'),
      ],
    };
  },

  H33: (r) => {
    const e2 = mail(r, 1);
    return {
      headline: 'A customer replies to the thread asking for a kitchen too, with a new phone number. The app calls it a duplicate and throws the reply away.',
      impact_big: 'Customer\'s new request and new phone number lost',
      steps: [
        hdEmail(mail(r, 0), 'The original lead arrives and is created'),
        step('💬', 'Customer', 'The customer replies with a new request', `"${short(e2?.subject, 60)}" · new phone, wants a kitchen too`, 'info'),
        aiRead(e2),
        step('⚙️', 'App', 'Same email address as a recent lead: "duplicate", skipped', grab(r.observed, /New records: \d+/, ''), st(r), 'Add the reply as a note on the lead or alert the rep'),
        step('❌', 'Result', 'The rep never sees the reply', `Phone on file still ${grab(r.observed, /Lead phone still (\S+);/, '?')} · rep emails: ${grab(r.observed, /Rep emails: (\d+)/, '?')}`, st(r)),
      ],
    };
  },

  H37: (r) => {
    const n = grab(r.observed, /Leads for booking \d+: (\d+)/, '?');
    const nums = grab(r.observed, /\(lead numbers ([^)]+)\)/, '?');
    return {
      headline: `The same email is picked up twice at the same moment (Outlook alert and the 5-minute check). Both copies become a lead: ${n} leads for one booking, lead numbers ${nums}.`,
      impact_big: 'Double leads with the same number, rep emailed twice',
      steps: [
        hdEmail(mail(r, 0)),
        step('🔔', 'App', 'The instant alert and the 5-minute check both pick it up', 'Both ask "does this booking exist yet?" before either saves', 'info'),
        step('⚙️', 'App', 'Both answer "no" and both create a lead', `Lead numbers: ${nums}`, st(r), 'Only one lead per booking'),
        step('❌', 'Result', `${n} leads for one customer`, `Rep emails: ${grab(r.observed, /Rep emails: (\d+)/, '?')}`, st(r)),
      ],
    };
  },
};

// ---------------------------------------------------------------- more lead-email stories (H..)
// 'bad' when confirmed, 'ok' when it works, 'warn' for owner-decision / worth-knowing results.
const soft = (r) => (r.result === 'Reproduced' ? 'bad' : r.result === 'Not reproduced' ? 'ok' : 'warn');
const booking = (e) => grab(e?.subject, /Booking ID No (\d+)/, '');
const lostEnd = (r, detail = '') => step('❌', 'Result', hit(r) ? LOST : 'The lead is kept', detail, st(r));

const moreH = {
  H04: (r) => {
    const e = mail(r);
    return {
      headline: `Kitchen leads are switched off. A Kitchen lead from Home Depot (booking ${booking(e) || 'in the email'}) is not put on hold: it is thrown away, and switching Kitchen back on more than an hour later does not bring it back.`,
      impact_big: 'Switched-off lead type = leads deleted, not paused',
      steps: [
        hdEmail(e),
        aiRead(e),
        step('🔕', 'App', 'Kitchen is switched off, so the app drops the email', grab(r.observed, /Records saved: \d+/, 'Records saved: 0'), st(r), 'Keep it "on hold" so it can be released later'),
        step('⏳', 'App', 'After one hour the email is never looked at again', 'Switching Kitchen back on does not recover it', st(r, 'warn')),
        lostEnd(r, grab(r.observed, /Emails\/alerts: \d+/, '')),
      ],
    };
  },

  H17: (r) => {
    const e2 = mail(r, 1);
    return {
      headline: hit(r)
        ? 'A returning customer books a second job at the same store. The app mistakes it for a repeat of the first email and throws the new job away.'
        : 'A returning customer books a second job at the same store. The app creates a second lead for the new job, linked to the first and kept with the same rep.',
      impact_big: hit(r) ? 'Returning customer\'s new job lost' : 'Works: repeat customers are not lost',
      steps: [
        hdEmail(mail(r, 0), 'First job arrives and becomes a lead'),
        hdEmail(e2, 'Same customer, new booking, a different job'),
        step('⚙️', 'App', 'New booking number, so it is not a repeat email: a second lead is made', `Second lead created: ${grab(r.observed, /Second lead created: (\w+)/, '?')}`, st(r), 'Create the second lead'),
        step('👷', 'Rep', 'The rep is told about the new job', `Emails: ${grab(r.observed, /Emails: (\d+)/, '?')}`, st(r)),
      ],
    };
  },

  H31: (r) => {
    const screen = grab(r.observed, /Screen after the click shows Kitchen: (\w+)/, 'off');
    const copies = grab(r.observed, /Kitchen copies \(newest change first\): ([^.]+)/, 'on, off');
    return {
      headline: 'The admin switches Kitchen leads back on and is told it worked, but Kitchen had been saved twice. The click changed one copy; the other copy, still off, is the one the app follows, so the next Kitchen lead is thrown away.',
      impact_big: hit(r) ? 'Kitchen switched on, but Kitchen leads are still thrown away' : 'Works: switching Kitchen on takes effect',
      steps: [
        step('🎚️', 'Settings', 'Kitchen is off, and it is saved twice', 'Two Kitchen settings, both off (e.g. two admins set it at the same moment)', 'warn', 'Only one setting per lead type'),
        step('👤', 'Admin', 'Clicks Kitchen ON and sees “Intake resumed — Kitchen”', `The click changed one copy. Copies now (newest change first): ${copies}`, 'info'),
        step('🖥️', 'Screen', `Kitchen shows ${screen} again`, 'The screen follows the copy changed longest ago, which is still off', screen === 'off' ? 'bad' : 'ok', 'Stay on'),
        hdEmail(mail(r)),
        step('⚙️', 'App', 'Follows the same old “off” copy and drops the lead', grab(r.observed, /^SKIPPED[^.]*/, ''), st(r), 'Create the lead: Kitchen was switched on'),
        lostEnd(r),
      ],
    };
  },

  H38: (r) => ({
    headline: 'Bathroom leads are switched off but Tub to Shower is not. The Tub to Shower lead still comes in; the Bathroom lead is not created, as set (it is thrown away, not held: see H04).',
    impact_big: hit(r) ? 'Wrong lead type blocked' : 'Works: each lead type has its own switch',
    steps: [
      step('🎚️', 'App', 'Bathroom is switched off; Tub to Shower stays on', '', 'info'),
      hdEmail(mail(r, 0), 'A Tub to Shower lead arrives'),
      step('✅', 'App', 'The Tub to Shower lead is created', short(grab(r.observed, /Tub to Shower: ([^.]+\))/, ''), 90), st(r), 'Create it'),
      hdEmail(mail(r, 1), 'A Bathroom lead arrives'),
      step('🔕', 'App', 'The Bathroom lead is not created, as switched', 'Bathroom is off in Lead Type Intake (the email is thrown away, see H04)', 'info'),
    ],
  }),

  H39: (r) => ({
    headline: 'In Lead Type Intake, Kitchen is off for the company but on for store 7001. The Kitchen lead from 7001 comes in; the one from 7002 is not created, as set.',
    impact_big: hit(r) ? 'Store setting ignored' : 'Works: per-store switch respected',
    steps: [
      step('🎚️', 'App', 'Kitchen off company-wide, on for store 7001', '', 'info'),
      hdEmail(mail(r, 0), 'Kitchen lead from store 7001'),
      step('✅', 'App', 'Store 7001 lead is created', grab(r.observed, /Store 7001: (LEAD CREATED)/, ''), st(r), 'Create it'),
      hdEmail(mail(r, 1), 'Kitchen lead from store 7002'),
      step('🔕', 'App', 'Store 7002 lead is not created', 'Kitchen is off there (the email is thrown away, see H04)', 'info'),
    ],
  }),

  H40: (r) => {
    const after = grab(r.observed, /After recovery: poll HTTP \d+, leads: (\d+)/, '?');
    const alerts = grab(r.observed, /Alerts or emails about the failure: (\d+)/, '?');
    return {
      headline: `The AI service is down when a lead arrives. The next 5-minute inbox check reads the email again and the lead is created once the AI is back (${after} lead), but nobody is told about the outage, and after an hour the email is no longer retried.`,
      impact_big: alerts === '0' ? 'No lead lost, but an outage goes unnoticed' : 'No lead lost',
      steps: [
        hdEmail(mail(r)),
        step('🤖', 'AI', 'The AI service fails', short(grab(r.observed, /error "([^"]+)"/, 'AI unavailable'), 80), 'warn'),
        step('🔁', 'App', 'Nothing is saved; the next inbox check reads the email again', `Leads during the outage: ${grab(r.observed, /Leads after the outage: (\d+)/, '?')}`, 'ok'),
        step('✅', 'App', 'When the AI is back, the lead is created', `Leads after recovery: ${after}`, after !== '0' ? 'ok' : 'bad'),
        step('🔔', 'App', 'Nobody is alerted about the outage', `Alerts: ${alerts}`, alerts === '0' ? 'warn' : 'ok', 'Alert an admin if the AI stays down'),
      ],
    };
  },

  H41: (r) => {
    const e = mail(r);
    return {
      headline: `A customer writes to the lead inbox in their own words, with no booking number or store. The app still creates a lead and gives it to a rep in their region.`,
      impact_big: /LEAD CREATED/.test(r.observed) ? 'Direct customer emails become leads' : 'Direct customer email lost',
      steps: [
        step('💬', 'Customer', 'A customer emails directly (not Home Depot)', `"${short(e?.subject, 60)}"`, 'info'),
        aiRead(e),
        step('⚙️', 'App', 'The app creates the lead', short(grab(r.observed, /LEAD CREATED (.*)/, ''), 110), /LEAD CREATED/.test(r.observed) ? 'ok' : 'bad', 'Create a lead'),
        step('👷', 'Rep', 'A rep in the customer\'s region gets it', `Assigned to ${grab(r.observed, /assigned to ([^.]+)\./, '?')}`, /assigned to/.test(r.observed) ? 'ok' : 'warn'),
      ],
    };
  },

  H42: (r) => {
    const rowsA = r.evidence?.rows || [];
    const n = num(r.observed, /Leads created: (\d+)/) ?? 0;
    return {
      headline: `A real AI read a Home Depot newsletter and an internal store email that landed in the lead inbox. Leads created from them: ${n}.`,
      impact_big: n ? `${n} junk email${n === 1 ? '' : 's'} turned into a lead` : 'Works: junk email is ignored',
      steps: [
        step('📧', 'Home Depot', 'Non-lead emails land in the lead inbox', short(rowsA.map((x) => x.email).join(' · '), 140), 'info'),
        step('🤖', 'AI', 'A real AI reads them', short(rowsA.map((x) => `${x.ai_is_lead === false ? 'not a lead' : x.ai_is_lead ? 'a lead' : 'no answer'}`).join(', '), 100), n ? 'bad' : 'ok', 'Say "not a lead" for newsletters and internal mail'),
        step(n ? '❌' : '✅', 'Result', n ? 'Junk became a lead for a rep' : 'No lead created', `Leads created: ${n}`, n ? 'bad' : 'ok'),
      ],
    };
  },

  H05: (r) => {
    const e = mail(r);
    const saved = grab(r.observed, /booking_id=(\d+)/, '?');
    return {
      headline: `The email has both a Booking ID (${booking(e) || '?'}) and an Order Number. The AI swaps them and the app saves the order number as the booking, without any check.`,
      impact_big: 'Lead filed under the wrong Home Depot number',
      steps: [
        hdEmail(e, 'Home Depot email with a Booking ID and an Order Number'),
        aiRead(e, { state: st(r, 'warn'), title: 'The AI mixes up the two numbers', should: 'Booking ID taken from the "Booking ID No" line' }),
        step('⚙️', 'App', 'The app saves it without checking', `Saved booking ${saved} (real one: ${booking(e) || '?'})`, st(r), 'Check the number really follows "Booking ID No"'),
        step('❌', 'Result', 'Duplicate checks and Home Depot matching now use the wrong number', 'Every later email for this booking will not match', st(r)),
      ],
    };
  },

  H06: (r) => {
    const e = mail(r);
    return {
      headline: 'The AI reads the Home Depot Order Number correctly, but the app never saves it on the lead.',
      impact_big: 'Home Depot order number lost on every lead',
      steps: [
        hdEmail(e, 'Home Depot email with an Order Number'),
        aiRead(e),
        step('⚙️', 'App', 'The app leaves the order number out when saving', `Order number on the lead: ${grab(r.observed, /order_number=(.+?)\.?$/, '?')}`, st(r), 'Save it on the lead'),
        step('❌', 'Result', 'Later matching on the order number cannot work', 'The app tries to match on it later', st(r, 'warn')),
      ],
    };
  },

  H16: (r) => {
    const e = mail(r);
    const missed = grab(r.observed, /never received: (.+?)\. A real/, '');
    return {
      headline: 'A long notice at the top of the email pushes the customer details past the first 3,000 characters, the only part the app sends to the AI.',
      impact_big: 'Customer name, phone and address never reach the AI',
      steps: [
        hdEmail(e, 'Home Depot email with a long notice at the top'),
        step('✂️', 'App', 'The app cuts the email at 3,000 characters', short((e?.diff?.items || []).map((x) => x.what)[0] || '', 100), st(r, 'warn'), 'Strip the notice or send the whole email'),
        step('🤖', 'AI', 'The AI never sees the customer details', short(missed, 120), st(r), 'The AI sees every lead detail'),
        step('❌', 'Result', 'A real AI would return blanks or guesses', 'See H22 for the real AI doing it', st(r)),
      ],
    };
  },

  H22: (r) => {
    let ans = {}; try { ans = JSON.parse(grab(r.observed, /AI answer: (\{.*\})/, '{}')); } catch {}
    const missing = ['customer_name', 'phone', 'email'].filter((k) => !ans[k]);
    const label = { customer_name: 'name', phone: 'phone', email: 'email' };
    const lead = r.evidence?.lead || {};
    const savedName = lead.customer_name || '?';
    const rep = lead.assigned_to_name || lead.assigned_to_email || 'nobody';
    return {
      headline: hit(r)
        ? `A real AI reads the long email but never sees the customer's details. The lead is created with no phone or address, named "${short(savedName, 40)}" (the Home Depot sender), and with no province it goes to ${rep}.`
        : 'A real AI reads the long email and the lead is created with the customer\'s details.',
      impact_big: hit(r) ? 'A lead nobody can call: no phone, no address, Home Depot\'s name as the customer' : 'Works: the customer\'s details are on the lead',
      steps: [
        hdEmail(mail(r), 'Home Depot email with a long notice at the top'),
        step('✂️', 'App', 'Only the first 3,000 characters go to the AI', 'The customer details come after the cut', 'warn', 'Send the lead details to the AI'),
        step('🤖', 'AI', `The AI finds no customer ${missing.map((k) => label[k]).join(', ') || 'details missing'}`, short(`Booking: ${ans.booking_id || '—'}, service: ${ans.service_name || '—'}, name: ${ans.customer_name || 'none'}, phone: ${ans.phone || 'none'}`, 120), missing.length ? 'bad' : 'ok', 'Return the customer name and phone'),
        step('⚙️', 'App', 'The app fills the gaps with the Home Depot sender', `Customer saved as "${short(savedName, 60)}"; phone: ${lead.phone || 'blank'}`, st(r), 'Leave them empty and flag the lead'),
        step('👷', 'Rep', `No province, so it goes to ${rep}`, `Region: ${lead.region || 'blank'}`, st(r, 'warn'), 'Go to a rep in the customer\'s province'),
      ],
    };
  },

  H29: (r) => {
    const saved = grab(r.observed, /Saved: ([^.]+)\./, '');
    return {
      headline: 'The AI answers the word "null" or "N/A" for empty fields, and the app saves those words as the customer\'s phone, email and booking number.',
      impact_big: 'Phone number saved as the word "null"',
      steps: [
        hdEmail(mail(r)),
        step('🤖', 'AI', 'The AI writes "null" / "N/A" instead of leaving blanks', 'A known AI habit (set by the test)', 'warn'),
        step('⚙️', 'App', 'The app saves the words as real data', short(saved, 130), st(r), 'Treat "null" / "N/A" as empty, as it already does for the service'),
        step('❌', 'Result', 'The rep sees "null" as the phone number', `Saved as words: ${grab(r.observed, /Saved as words: ([^.]+)\./, '?')}`, st(r)),
      ],
    };
  },

  H32: (r) => {
    const links = grabAll(r.observed, /(https?:\/\/\S+\.(?:png|gif|jpe?g)\S*)/).map((u) => u.split('/').pop().replace(/[.,]+$/, ''));
    return {
      headline: 'Home Depot\'s logo and an invisible tracking image in the email are saved on the lead as customer project photos.',
      impact_big: 'A Home Depot logo shows up as the customer\'s photo',
      steps: [
        hdEmail(mail(r), 'Home Depot email with a logo and a tracking image'),
        step('⚙️', 'App', 'The app saves every picture link as a project photo', short(links.join(', ') || 'logo + tracking image', 100), st(r), 'Only real customer photos'),
        step('❌', 'Result', 'Fake "photos" on the lead', `${links.length || '?'} photo link${links.length === 1 ? '' : 's'} on the lead`, st(r)),
      ],
    };
  },

  H43: (r) => {
    const live = /live link in the rep email: yes/.test(r.observed);
    return {
      headline: 'A customer comment contains a web link. The app pastes it into the rep\'s email as a real clickable link, so a fake "log in" page could be sent this way.',
      impact_big: 'Anyone who emails the lead inbox can put clickable links in staff emails',
      steps: [
        hdEmail(mail(r), 'Lead email whose comment contains a link'),
        step('⚙️', 'App', 'The comment goes into the rep email unchanged', `Raw link in the lead notes: ${grab(r.observed, /raw link: (\w+)/, '?')}`, st(r), 'Show the comment as plain text'),
        step('👷', 'Rep', live ? 'The rep sees a clickable link' : 'The rep sees plain text', `Live link in the rep email: ${live ? 'yes' : 'no'}`, live ? 'bad' : 'ok', 'Nothing in a customer comment is clickable'),
      ],
    };
  },

  H44: (r) => {
    const phone = grab(r.observed, /Lead phone: (\S+?)\.?\s/, '?');
    return {
      headline: 'Home Depot re-sends a booking with the customer\'s phone corrected. The app calls it a duplicate and ignores it; the lead keeps the old phone.',
      impact_big: 'Corrections from Home Depot are ignored',
      steps: [
        hdEmail(mail(r, 0), 'The original lead arrives and is created'),
        hdEmail(mail(r, 1), 'Home Depot sends an update with a corrected phone'),
        step('⚙️', 'App', 'Same booking, so the app skips it as a duplicate', 'Nothing updated', st(r), 'Update the lead or tell the rep about the change'),
        step('❌', 'Result', 'The rep still has the old phone number', `Phone on the lead: ${phone} · rep emails: ${grab(r.observed, /Rep emails: (\d+)/, '?')}`, st(r)),
      ],
    };
  },

  H07: (r) => {
    const nums = grab(r.observed, /Lead numbers: (.+?)\.?$/, '?');
    return {
      headline: `Two lead emails are handled at the same moment. Each takes "highest number so far + 1", so both get the same lead number (${nums}).`,
      impact_big: 'Two customers, one lead number',
      steps: [
        hdEmail(mail(r, 0), 'Lead email 1 arrives'),
        hdEmail(mail(r, 1), 'Lead email 2 arrives at the same moment'),
        step('🔢', 'App', 'Both work out the next number before either is saved', `Lead numbers: ${nums}`, st(r), 'Two different lead numbers'),
        step('❌', 'Result', 'Staff cannot tell the two leads apart by number', '', st(r)),
      ],
    };
  },

  H08: (r) => {
    const n = grab(r.observed, /New lead number: (\d+)/, '?');
    return {
      headline: `One lead has a 9-digit number (like a booking number). Every new lead now continues from it: the next lead is number ${n}.`,
      impact_big: 'Lead numbers jump and look like booking numbers',
      steps: [
        step('🔢', 'App', 'One existing lead has an odd 9-digit number', 'e.g. a booking number typed as the lead number', 'warn'),
        hdEmail(mail(r)),
        step('⚙️', 'App', 'The app continues from the highest number', `New lead number: ${n}`, st(r), 'Continue the normal sequence (1001, 1002, …)'),
        step('❌', 'Result', 'Lead numbers and booking numbers now look alike', '', st(r, 'warn')),
      ],
    };
  },

  H09: (r) => {
    const n = grab(r.observed, /AI calls: (\d+)/, '?');
    return {
      headline: `The inbox is checked every 5 minutes, but each check looks back a whole hour. One lead email went through the AI ${n} times.`,
      impact_big: `Customer details sent to the AI ${n} times for one lead`,
      steps: [
        hdEmail(mail(r)),
        step('🔁', 'App', 'Every 5-minute check re-reads the last hour', 'The email is not marked as done', st(r, 'warn'), 'Read each email once'),
        step('🤖', 'AI', `The AI reads the same email ${n} times`, 'Name, phone, email and address sent each time', st(r), 'One AI read per email'),
        step('✅', 'App', 'Only one lead is created', `Leads: ${grab(r.observed, /Leads created: (\d+)/, '?')} · rep emails: ${grab(r.observed, /Emails to the rep: (\d+)/, '?')}`, 'ok'),
      ],
    };
  },

  H10: (r) => {
    const n = grab(r.observed, /AI calls: (\d+)/, '?');
    return {
      headline: `A lead for a switched-off type is read by the AI ${n} times and thrown away ${n} times. No record of it is kept anywhere.`,
      impact_big: `Read ${n} times, kept 0 times`,
      steps: [
        hdEmail(mail(r)),
        step('🔁', 'App', 'Each 5-minute check re-reads the email', `AI calls: ${n}`, st(r, 'warn'), 'Read once'),
        step('🔕', 'App', 'Kitchen is switched off: dropped every time', `Leads: ${grab(r.observed, /Leads: (\d+)/, '?')}`, st(r), 'Hold it once, or reject it once and tell an admin'),
        lostEnd(r, `Records of any kind: ${grab(r.observed, /Records of any kind: (\d+)/, '?')}`),
      ],
    };
  },

  H15: (r) => {
    const to = grab(r.observed, /assigned to ([^;]+);/, '?');
    return {
      headline: `The email has no province and an unknown store. Instead of flagging it, the app gives the lead to whichever rep has the fewest leads (${to}).`,
      impact_big: 'Lead handed to a rep in a random province',
      steps: [
        hdEmail(mail(r), 'Lead email with no province, from an unknown store'),
        step('⚙️', 'App', 'Region unknown, so the app picks the least busy rep anywhere', `Region: ${grab(r.observed, /Region=([^;]+);/, '?')}`, st(r, 'warn'), 'Flag it to an admin or hold it'),
        step('👷', 'Rep', 'A rep who may be in another province gets it', `Assigned to ${to}`, st(r)),
      ],
    };
  },

  H12: (r) => ({
    headline: 'A new person at an address the app already knows is linked to the earlier customer and given that customer\'s rep. The owner needs to decide if that is the right rule.',
    impact_big: 'New homeowner treated as the old customer',
    steps: [
      hdEmail(mail(r, 0), 'Lead for the first customer at an address'),
      hdEmail(mail(r, 1), 'A different person at the same address'),
      step('⚙️', 'App', 'Same address, so the app links them as one client', `Linked: ${grab(r.observed, /linked: (\w+)/, '?')}`, soft(r), 'Owner decides: is the address alone enough?'),
      step('👷', 'Rep', 'The new person goes to the first customer\'s rep', `Assigned to ${grab(r.observed, /assigned to (\S+@\S+?)\.?$/, '?')}`, 'info'),
    ],
  }),

  H14: (r) => ({
    headline: `A lead comes from a store that is not set up in the app. It is still created and given to ${grab(r.observed, /Assigned to ([^;]+);/, 'a rep')}, but no admin is told a new store is sending leads.`,
    impact_big: 'New store sending leads: nobody notices',
    steps: [
      hdEmail(mail(r), 'Lead from a store the app does not know'),
      step('⚙️', 'App', 'The lead is created anyway', grab(r.observed, /LEAD CREATED/, ''), 'ok'),
      step('👷', 'Rep', 'It goes to a rep, no admin alert', `Assigned to ${grab(r.observed, /Assigned to ([^;]+);/, '?')}`, soft(r), 'Tell an admin a new store is sending leads'),
    ],
  }),

  H28: (r) => ({
    headline: 'A customer comes back for a Kitchen after a Bathroom. The app has a rule to send such "high-value repeat customers" to a Sales Manager, but it first spots the same email, files the lead as a "duplicate client" and keeps it with the first rep, so the rule never runs.',
    impact_big: 'Repeat customers never reach a Sales Manager',
    steps: [
      hdEmail(mail(r, 0), 'First job (Bathroom) becomes a lead'),
      hdEmail(mail(r, 1), 'Same customer, new Kitchen job'),
      step('⚙️', 'App', 'Same email, so it is filed as a "duplicate client" first', short(grab(r.observed, /subject: "([^"]+)"/, ''), 80), st(r, 'warn'), 'Mark it a high-value repeat customer'),
      step('👷', 'Rep', 'It goes to the normal rep, not the Sales Manager', `Assigned to ${grab(r.observed, /assigned to ([^;]+);/, '?')}`, st(r), 'Route it to the Sales Manager'),
    ],
  }),

  H30: (r) => ({
    headline: 'A lead comes from a store not set up in the app, so the rep is picked by province, matched by exact spelling. When the AI writes "ON" instead of "Ontario", no rep matches and the lead goes to nobody.',
    impact_big: 'A two-letter province = lead with no rep',
    steps: [
      hdEmail(mail(r), 'Lead email from Ontario, from a store not set up in the app'),
      step('🤖', 'AI', 'The AI writes the province as "ON"', 'A known AI habit (set by the test)', 'warn'),
      step('⚙️', 'App', 'No rep has the province "ON"', `The same email with "Ontario" went to ${grab(r.observed, /Region "Ontario" → ([^.]+?)\. /, '?')}`, st(r), 'Treat "ON" as Ontario'),
      step('❌', 'Result', 'The lead gets no rep', `"ON" → ${grab(r.observed, /Region "ON" → (.+?)\.?$/, '?')}`, st(r)),
    ],
  }),

  H34: (r) => ({
    headline: 'Any "Supply & Install" service becomes an INSTALL lead, and INSTALL leads always go to one staff address written into the code, even when the customer already has their own rep.',
    impact_big: 'One hard-coded person gets every install lead',
    steps: [
      hdEmail(mail(r, 0), 'Existing customer, normal lead with their rep'),
      hdEmail(mail(r, 1), 'Same customer, a "Supply & Install" job'),
      step('⚙️', 'App', 'The app sends it to the fixed address in the code', `Instead of the client's rep ${grab(r.observed, /client's rep ([^.]+)\./, '?')}`, soft(r), 'The install owner should be a setting, and a real user'),
      step('👤', 'App', 'Nothing checks that this person still works here', `Has a user account in this test: ${grab(r.observed, /test database: (\w+)/, '?')}. Check on live.`, 'warn', 'Pick the install owner from active staff'),
    ],
  }),

  H45: (r) => ({
    headline: 'An Alberta customer arrives, and there are no Alberta reps. The lead is saved with no rep, no email and no warning note. Nobody is told; the daily stale-lead email to sales managers only lists it after 5 days.',
    impact_big: 'Lead sits with nobody, and nobody is told when it arrives',
    steps: [
      hdEmail(mail(r), 'Lead from an Alberta store not set up in the app'),
      step('⚙️', 'App', 'No rep in that province', `Region ${grab(r.observed, /Region (\w+);/, '?')}`, 'info'),
      step('👷', 'Rep', 'Assigned to nobody', grab(r.observed, /assigned to (nobody)/, '?'), st(r), 'Tell an admin or use a named fallback person'),
      step('❌', 'Result', 'No email, no note', `Emails: ${grab(r.observed, /Emails: (\w+)\./, '?')}`, st(r)),
    ],
  }),

  H46: (r) => ({
    headline: 'The AI writes the store as "#7001" instead of "7001". The app looks for a store spelled exactly "#7001", finds none, and picks a rep by lead type instead of using store 7001\'s rep. Store-only intake settings are skipped too.',
    impact_big: 'Store\'s own rep skipped because of a "#"',
    steps: [
      hdEmail(mail(r)),
      step('🤖', 'AI', 'The AI writes the store as "#7001"', 'Set by the test', 'warn'),
      step('⚙️', 'App', 'No store is spelled "#7001", so store 7001\'s rep is not used', `Saved store "${grab(r.observed, /store_number "([^"]+)"/, '?')}"`, st(r), 'Match it to store 7001'),
      step('👷', 'Rep', 'The rep is picked by lead type instead', `Assigned to ${grab(r.observed, /assigned to ([^b]+?) by/, '?')}: the only Ontario rep set up in this test, so here it happens to be right`, st(r, 'warn')),
    ],
  }),

  H13: (r) => ({
    headline: 'The same customer\'s phone and name are written differently (+1(555)… vs (555)…, CAPS vs normal case). The app still recognises them as the same customer.',
    impact_big: hit(r) ? 'Same customer seen as a new customer' : 'Works: formatting differences don\'t fool it',
    steps: [
      hdEmail(mail(r), 'Lead email with the phone and name written differently'),
      step('⚙️', 'App', 'The app compares them ignoring the formatting', `Recognised: ${grab(r.observed, /Recognised: (\w+)/, '?')}`, st(r), 'Recognise the same customer'),
      step('👷', 'Rep', 'Kept with the customer\'s rep', `Assigned to ${grab(r.observed, /assigned to (\S+@\S+?)\.?$/, '?')}`, st(r)),
    ],
  }),

  H18: (r) => ({
    headline: 'Two different people both have Home Depot\'s placeholder email "na@noname.com". The app keeps them as two separate leads.',
    impact_big: hit(r) ? 'Two customers merged into one' : 'Works: placeholder emails are not used to merge',
    steps: [
      hdEmail(mail(r, 0), 'Lead 1 with the placeholder email'),
      hdEmail(mail(r, 1), 'Lead 2, another person, same placeholder email'),
      step('⚙️', 'App', 'The app ignores the placeholder when matching', `Leads created: ${grab(r.observed, /Leads created: (\d+)/, '?')}`, st(r), 'Two separate leads'),
    ],
  }),

  H25: (r) => ({
    headline: 'Two different customers are both called JOHN SMITH, with different phone, email and address. The app links them as the same client because the name and province match.',
    impact_big: 'Two different customers merged into one client',
    steps: [
      hdEmail(mail(r, 0), 'First JOHN SMITH becomes a lead'),
      hdEmail(mail(r, 1), 'A different JOHN SMITH from another store'),
      step('⚙️', 'App', 'Same name + same province = "same client"', short(grab(r.observed, /subject: "([^"]+)"/, ''), 80), st(r), 'A name match alone is not enough'),
      step('👷', 'Rep', 'The second one goes to the first one\'s rep', `Assigned to ${grab(r.observed, /assigned to ([^;]+);/, '?')}`, st(r), 'Go to store 7003\'s rep'),
    ],
  }),

  H35: (r) => ({
    headline: 'Home Depot sends the exact same lead email twice. The app creates one lead and emails the rep once.',
    impact_big: hit(r) ? 'Same lead created twice' : 'Works: exact repeats are caught',
    steps: [
      hdEmail(mail(r, 0)),
      hdEmail(mail(r, 1), 'The same email arrives again'),
      step('⚙️', 'App', 'The second copy is recognised as a repeat', `Leads for the booking: ${grab(r.observed, /Leads for the booking: (\d+)/, '?')}`, st(r), 'One lead'),
      step('👷', 'Rep', 'The rep is emailed once', `Rep emails: ${grab(r.observed, /Rep emails: (\d+)/, '?')}`, st(r)),
    ],
  }),

  H36: (r) => ({
    headline: 'The same booking comes back as a forward, with extra spaces and different capitals. The app still recognises it and creates no second lead.',
    impact_big: hit(r) ? 'Forwarded email made a second lead' : 'Works: small differences don\'t fool it',
    steps: [
      hdEmail(mail(r, 0)),
      hdEmail(mail(r, 1), 'The same booking arrives as a forward'),
      step('⚙️', 'App', 'Recognised as the same lead', `Leads now: ${grab(r.observed, /Leads now: (\d+)/, '?')}`, st(r), 'No second lead'),
    ],
  }),

  H19: (r) => ({
    headline: 'The "Email on New Lead" automation is set up to pass on none of the new lead\'s details, so the email step crashes and no "New Lead Added" email goes to head office. Whether live Base44 fills the details in anyway must be checked.',
    impact_big: 'Head office may never hear about new leads',
    steps: [
      hdEmail(mail(r)),
      step('⚙️', 'App', 'A new lead starts the head-office email automation', 'It is set up to pass on no lead details', 'warn', 'Pass the new lead\'s details'),
      step('💥', 'App', 'The email step crashes with nothing to work on', `As set up: ${grab(r.observed, /As configured \(\{\}\): (HTTP \d+)/, '?')} error, emails sent: ${grab(r.observed, /emails (\d+)\. With/, '?')}`, soft(r)),
      step('✅', 'App', 'With the lead details filled in, it works', `Emails: ${grab(r.observed, /emails (\d+) to/, '?')}`, 'ok'),
    ],
  }),

  H20: (r) => ({
    headline: 'With automatic AI calling on, every new Home Depot lead is queued for an AI phone call. The only "consent" recorded is the words "Home Depot".',
    impact_big: 'Customers queued for AI calls without real consent',
    steps: [
      hdEmail(mail(r)),
      step('⚙️', 'App', 'The lead is created', '', 'ok'),
      step('📞', 'App', 'It is queued for an AI phone call', `Queue: ${grab(r.observed, /status=(\w+)/, '?')}`, soft(r)),
      step('📝', 'App', 'Marked "consent to call", with "Home Depot" as the only proof', `Consent source: ${grab(r.observed, /consent_source=([^.]+)/, '?')}`, soft(r), 'Only queue leads with real consent for an automated call'),
    ],
  }),

  H21: (r) => {
    const parts = r.observed.split('|').map((x) => x.trim());
    return {
      headline: `A real AI read ${parts.length} Home Depot-style emails with capital names, +1 phones and both booking and order numbers. It read every field correctly.`,
      impact_big: hit(r) ? 'The real AI misread a lead' : 'Works: the real AI reads normal emails correctly',
      steps: [
        step('📧', 'Home Depot', `${parts.length} realistic lead emails`, 'CAPS names, +1 phones, booking + order numbers', 'info'),
        step('🤖', 'AI', 'A real AI (Claude Sonnet) reads each one', short(parts[0], 110), st(r), 'Every field right every time'),
        step('✅', 'Result', hit(r) ? 'Some fields were wrong' : 'Booking, order, store and region all right', short(parts.map((p) => grab(p, /booking=(\d+)/, '')).join(', '), 80), st(r)),
      ],
    };
  },
};

// ---------------------------------------------------------------- stage lead tests (L.., V..)
const http = (s, re) => grab(s, re, '?');
const row = (r, i = 0) => rows(r)[i] || {};
const findRow = (r, key, re) => rows(r).find((x) => re.test(String(x[key] ?? ''))) || {};
const outsider = (title, detail) => step('🕵️', 'Outsider', title, detail, 'info');

const moreLV = {
  L01: (r) => {
    const n = grab(r.observed, /lead number "([^"]*)"/, '');
    return {
      headline: `Home Depot sends a lead straight into the app (not by email). Requests without Home Depot’s key (from anyone on the internet who knows the app’s address) are refused and the lead is saved correctly, but it gets no lead number, so staff cannot find or refer to it by number.`,
      impact_big: 'Home Depot API leads have no lead number',
      steps: [
        step('🕵️', 'Anyone without the key', 'Requests without Home Depot’s key try to send leads', `Answers: ${http(r.observed, /Refusals: HTTP ([\d /]+),/)}`, 'info'),
        step('🔒', 'App', 'All of them are refused', `Saved: ${http(r.observed, /intake logs saved: (\d+)/)}`, 'ok'),
        step('📡', 'Home Depot', 'Home Depot sends a lead with the right key', `${row(r).customer_name || ''} · ${row(r).renovation_type || ''}`, 'info'),
        step('✅', 'App', 'The lead is saved and the rep is told', `${row(r).region || ''} · assigned to ${row(r).assigned_to_email || '?'}`, 'ok'),
        step('🔢', 'App', 'But the lead number is left blank', `Lead number: "${n}"`, st(r), 'A lead number like every other lead'),
      ],
    };
  },

  L02: (r) => {
    const rs = rows(r);
    return {
      headline: 'Leads sent by the Home Depot API ignore the store\'s rep list. They go to any non-admin staff member in the province with the fewest new leads, including a project manager.',
      impact_big: 'A project manager gets sales leads',
      steps: [
        step('🏬', 'App', 'Store 7001 is set up with its own rep', `Store 7001 reps: ${grab(r.observed, /Store 7001 reps: (.+?)\.?$/, '?')}`, 'info'),
        step('📡', 'Home Depot', `${rs.length || 2} leads for store 7001 arrive by API`, short(rs.map((x) => x.booking_id).join(', '), 60), 'info'),
        step('⚙️', 'App', 'The app ignores the store list and picks the least busy person', 'Any non-admin staff member in Ontario counts', st(r), 'Use the store\'s rep list, like email leads'),
        step('👷', 'Rep', 'Leads go to the wrong staff members', short(rs.map((x) => x.assigned_to_name).join(' · '), 90), st(r), 'Both to the store\'s rep'),
      ],
    };
  },

  L03: (r) => {
    const t = rows(r);
    const phone = t.find((x) => /phone/i.test(x.label) && /format|written|digits|differ/i.test(x.label)) || t[t.length - 1] || {};
    return {
      headline: 'The Home Depot API skips repeats and holds back switched-off lead types correctly, but the same phone number written differently creates a second lead.',
      impact_big: 'Same customer, two leads, because of phone formatting',
      steps: [
        step('📡', 'Home Depot', `${t.length || 6} leads sent by API`, 'repeats, a switched-off type, an unknown type', 'info'),
        step('✅', 'App', 'Repeats and switched-off types are held out', short(t.slice(0, 4).map((x) => `${x.got}`).join(', '), 80), 'ok'),
        step('📞', 'App', 'Same phone, written differently, is seen as new', short(`${phone.label || ''}: expected ${phone.want || '?'}, got ${phone.got || '?'}`, 110), st(r), 'Compare phone digits only'),
        step('❌', 'Result', 'A second lead for the same customer', `Leads in the app: ${grab(r.observed, /Leads in the app: ([^.]+)\./, '?')}`, st(r, 'warn')),
      ],
    };
  },

  L04: (r) => ({
    headline: 'Home Depot\'s second way of sending leads (XML) refuses a normal, complete lead message as "missing fields". Nothing is saved.',
    impact_big: 'Every XML lead from Home Depot is rejected',
    steps: [
      step('🕵️', 'Anyone without the key', 'A request with no key is refused', `HTTP ${http(r.observed, /No key: HTTP (\d+)/)}`, 'info'),
      step('📡', 'Home Depot', 'Home Depot sends a complete lead message', 'Booking ID, customer name and store all present', 'info'),
      step('⚙️', 'App', 'The app reads the message wrongly and finds no fields', short(row(r).error_message || grab(r.observed, /Failed "([^"]+)"/, ''), 110), st(r), 'Read the fields and save the lead'),
      step('❌', 'Result', 'Lead refused; Home Depot is told "Failure"', `HTTP ${http(r.observed, /With key: HTTP (\d+)/)} · leads saved: ${http(r.observed, /Leads saved: (\d+)/)}`, st(r)),
    ],
  }),

  L05: (r) => ({
    headline: 'Facebook/Instagram leads are imported with a key check and repeats are skipped. But the import ignores the lead-type switches: Tub to Shower is off, and the lead is saved anyway.',
    impact_big: 'Switching a lead type off doesn\'t stop Meta leads',
    steps: [
      step('🕵️', 'Anyone without the key', 'Requests with no key or a wrong key', `HTTP ${http(r.observed, /No key set: HTTP (\d+)/)} / ${http(r.observed, /Wrong key: HTTP (\d+)/)}`, 'info'),
      step('🎚️', 'App', 'Tub to Shower is switched off', '', 'info'),
      step('📱', 'Customer', 'A Meta lead form for Tub to Shower arrives', `${row(r).customer_name || ''} · ${row(r).renovation_type || ''}`, 'info'),
      step('⚙️', 'App', 'Saved anyway: the import never checks the switch', `First: HTTP ${http(r.observed, /First: HTTP (\d+)/)}; repeat skipped: ${/"duplicate":true/.test(r.observed) ? 'yes' : 'no'}`, soft(r), 'Hold it like the other routes, or the owner confirms Meta is exempt'),
    ],
  }),

  L06: (r) => ({
    headline: 'A rep can claim only a lead they created themselves. Claims on another rep’s lead or on a Home Depot lead are refused.',
    impact_big: hit(r) ? 'Reps can grab other reps\' leads' : 'Works: reps can\'t take each other\'s leads',
    steps: [
      step('🕵️', 'No login', 'A request with no login tries to claim', `HTTP ${http(r.observed, /No sign-in: (\d+)/)}`, 'info'),
      step('👷', 'Rep', 'Rep 2 tries to claim Rep 1\'s lead and a Home Depot lead', `${http(r.observed, /rep2 on rep1's lead: (\d+)/)} / ${http(r.observed, /rep2 on automated lead: (\d+)/)}`, st(r), 'Refused'),
      step('✅', 'Rep', 'Rep 1 claims their own lead', `HTTP ${http(r.observed, /rep1: (\d+)/)} → ${grab(r.observed, /assigned to (\S+@\S+?),/, '?')}`, 'ok'),
    ],
  }),

  L08: (r) => {
    const s = sent(r)[0];
    return {
      headline: 'Anyone on the internet who knows the app’s address and a lead’s id — no login needed — can make the app send a "lead reassigned" email and get a copy of it, with the customer’s phone and address.',
      impact_big: 'No login needed to get customers’ phone and address',
      steps: [
        step('🕵️', 'No login needed', 'A stranger sends a hand-made "lead reassigned" request, naming themselves as the sender', 'Anyone on the internet who knows the app’s address and a lead id', 'info'),
        step('⚙️', 'App', 'The app has no login check', `HTTP ${http(r.observed, /Outsider call: HTTP (\d+)/)}`, st(r), 'Refuse requests with no login'),
        step('📧', 'App', 'It sends the email and copies the stranger', s ? `"${short(s.subject, 50)}" cc outsider@example.test` : '', st(r)),
        step('❌', 'Result', 'The stranger receives the customer’s details', `Phone: ${grab(r.observed, /contains the phone: (\w+)/, '?')} · address: ${grab(r.observed, /the address: (\w+)/, '?')}`, st(r)),
      ],
    };
  },

  L15: (r) => {
    const a = row(r, 0), b = row(r, 1);
    return {
      headline: 'Anyone on the internet who knows the app’s address — no login needed — can add their own email to a store’s list of reps and then receive that store’s new leads. A leave cover saved with no end date is never removed.',
      impact_big: 'With no login, a stranger can route a store’s leads to themselves',
      steps: [
        step('🕵️', 'No login needed', 'A stranger sends a hand-made "leave cover" request with their own email', 'Anyone on the internet who knows the app’s address (not staff, not a customer)', 'info'),
        step('⚙️', 'App', 'The app accepts it', `HTTP ${http(r.observed, /Outsider call: HTTP (\d+)/)}`, st(r), 'Refuse requests with no login; only an admin or a data admin may add cover'),
        step('🏬', 'App', 'The stranger is now one of the store’s reps', short(`Store 7001 reps: ${a.reps || '?'}`, 100), st(r)),
        step('🗓️', 'App', 'The daily clean-up keeps a cover with no end date', short(`After clean-up: ${b.covers || b.reps || '?'}`, 100), st(r, 'warn'), 'Refuse or flag covers with no end date'),
      ],
    };
  },

  L07: (r) => {
    const leak = findRow(r, 'customer', /SAM/);
    return {
      headline: 'A rep can read a colleague\'s private lead notes by asking for them together with one of their own leads.',
      impact_big: 'Reps can read each other\'s private notes',
      steps: [
        step('👷', 'Rep', 'Rep 1 asks for a colleague\'s lead notes alone', `Refused: HTTP ${http(r.observed, /SAM alone: (\d+)/)}`, 'ok'),
        step('👷', 'Rep', 'Rep 1 asks for their own lead and the colleague\'s together', '', 'info'),
        step('⚙️', 'App', 'The app checks only that one of them is theirs', `HTTP ${http(r.observed, /\[PAT, SAM\]: (\d+)/)}`, st(r), 'Return only notes on the rep\'s own leads'),
        step('❌', 'Result', 'The colleague\'s private note is shown', short(`"${leak.notes || '?'}"`, 80), st(r)),
      ],
    };
  },

  L09: (r) => {
    const victim = sent(r).find((e) => /victim/.test(String(e.to)));
    return {
      headline: 'Anyone on the internet who knows the app’s address and a lead id — no login needed — can make the app send company-branded email to any address, choosing the author, the text and their own clickable links.',
      impact_big: 'No login needed to send "official" company email with fake links',
      steps: [
        step('🕵️', 'No login needed', 'A stranger sends a hand-made "new activity on lead" request with their own text and an outside address', 'Anyone on the internet who knows the app’s address and a lead id', 'info'),
        step('⚙️', 'App', 'The app sends it with no login check', `HTTP ${http(r.observed, /^HTTP (\d+)/)}`, st(r), 'Refuse requests with no login'),
        step('📧', 'App', 'A company email reaches the outside address', victim ? `"${short(victim.subject, 50)}" → ${victim.to}` : 'No outside email', victim ? 'bad' : 'ok', 'Only staff can be mentioned'),
        step('🔗', 'Customer', 'The planted link is clickable', `Live link: ${grab(r.observed, /Live link inside the victim's email: (\w+)/, '?')}`, st(r), 'Show the text as plain text'),
      ],
    };
  },

  L10: (r) => ({
    headline: 'Logging a call on a New lead moves it to In Progress automatically. Logging a text message does not, so a lead followed up by text stays "New".',
    impact_big: 'Leads followed up by text look untouched',
    steps: [
      step('📞', 'Rep', 'Rep logs a phone call', `Status: ${grab(r.observed, /"previous_status":"(\w+)"/, '?')} → ${grab(r.observed, /"new_status":"([^"]+)"/, '?')}`, 'ok'),
      step('💬', 'Rep', 'Rep logs a text message', /not started/.test(grab(r.observed, /text: ([^;]+);/, '')) ? 'The status-update automation does not start for a text' : `Automation: ${grab(r.observed, /text: ([^;]+);/, '?')}`, soft(r), 'A text counts as contact too'),
      step('📋', 'App', 'Lead statuses afterwards', short(grab(r.observed, /Statuses after: ([^.]+)\./, ''), 80), soft(r)),
    ],
  }),

  L11: (r) => ({
    headline: 'The 24-hour follow-up reminder reaches the right rep once. But anyone on the internet who knows the app’s address — no login needed — can ask the same function to list waiting leads with customer names and rep emails.',
    impact_big: 'No login needed to list waiting customers',
    steps: [
      step('🕵️', 'No login needed', 'A stranger sends a hand-made request for a "trial run" list', 'Anyone on the internet who knows the app’s address', 'info'),
      step('⚙️', 'App', 'The app returns the waiting leads', short(`HTTP ${http(r.observed, /Dry run without sign-in: HTTP (\d+)/)}: ${grab(r.observed, /"customer_name":"([^"]+)"/, '?')} → ${grab(r.observed, /"assigned_to_email":"([^"]+)"/, '?')}`, 100), st(r), 'Refuse callers who are not signed in'),
      step('📧', 'Rep', 'The real reminder goes to the rep once', short(sentLine(r, 1), 90), 'ok'),
      step('✅', 'App', 'A second run sends nothing', `Nudged: ${grab(r.observed, /Run 2: .*"nudged":(\d+)/, '?')}`, 'ok'),
    ],
  }),

  L12: (r) => ({
    headline: 'Stale-lead alerts work: the manager hears about leads stuck in "New" for 5+ days, reps about leads untouched for 48 hours or 3 days, and switching the rule off stops it.',
    impact_big: hit(r) ? 'Stale-lead alerts broken' : 'Works: stuck leads are flagged to the right people',
    steps: [
      step('⏳', 'App', 'Some leads are stuck', '5+ days New; 48 h and 3 days without update', 'info'),
      step('📧', 'App', 'The manager is alerted', short(sent(r)[0]?.subject || '', 80), st(r)),
      step('🔕', 'App', 'With the rule off, nothing is sent', `Emails: ${grab(r.observed, /With rule off: .*?emails (\d+)/, '?')}`, st(r)),
      step('👷', 'Rep', 'Each rep gets their own reminder', short(sent(r).slice(1, 3).map((e) => e.subject).join(' · '), 100), st(r)),
    ],
  }),

  L13: (r) => {
    const run2 = (r.observed.split('Run 2')[1] || '').match(/Monthly Reminder/g)?.length ?? 0;
    return {
      headline: 'The monthly "clean up your leads" email cannot be switched off. An admin disables the rule, and the emails still go out to every rep.',
      impact_big: 'Admins can\'t turn off the monthly email',
      steps: [
        step('📧', 'App', 'Monthly reminder goes to reps with open leads', short(sent(r).slice(0, 2).map((e) => `${e.to}: ${e.subject}`).join(' · '), 130), 'ok'),
        step('🔕', 'Admin', 'An admin switches the reminder rule off', 'The rule is also missing from the Notification Rules page', 'info'),
        step('⚙️', 'App', 'The app sends the email to every rep anyway', `Emails after switching off: ${run2} (the app reads “rule lets nobody through” as “rule not set up”)`, st(r), 'No emails when the rule is off'),
      ],
    };
  },

  L14: (r) => ({
    headline: 'Each morning the data admins get a list of leads that look like the same client. The same phone written two ways is caught, and only data admins get the email.',
    impact_big: hit(r) ? 'Duplicate clients missed' : 'Works: duplicates flagged to the right people',
    steps: [
      step('👥', 'App', 'Leads with the same phone, written two ways', 'and a generic Home Depot email on two others', 'info'),
      step('⚙️', 'App', 'The daily check groups them by digits only', `Groups: ${grab(r.observed, /"group_count":(\d+)/, '?')}`, st(r), 'One group'),
      step('📧', 'App', 'Only data admins are emailed', short(sentLine(r, 1), 100), st(r)),
    ],
  }),

  L16: (r) => ({
    headline: 'Anyone on the internet who knows the app’s address — no login needed — can read any rep’s commission rate and pricing settings. The "leads the AI did not call" report, by contrast, is correctly limited to sales managers, admins and data admins.',
    impact_big: 'Rep pay rates readable with no login',
    steps: [
      step('🕵️', 'No login needed', 'A stranger sends a hand-made request for a rep’s settings', 'Anyone on the internet who knows the app’s address', 'info'),
      step('⚙️', 'App', 'The app hands them over', `Commission rate: ${((c) => (c ? `${Math.round(c * 1000) / 10}%` : '?'))(num(r.observed, /"commission_rate":([\d.]+)/))} · price adjustment: ${grab(r.observed, /"service_price_adjustment_pct":([\d.]+)/, '?')}%`, st(r), 'Refuse requests with no login, and reps asking about other reps'),
      step('✅', 'App', 'The uncalled-leads report refuses reps', `Rep: ${http(r.observed, /rep (\d{3})/)} · sales manager gets the list`, 'ok'),
    ],
  }),

  L17: (r) => ({
    headline: 'An admin runs the repair tool for customers whose lead was deleted. SAM EXAMPLE matches a live lead by name, so the tool should leave SAM for an admin to check; it looks for the name in the wrong place, misses the match and wipes SAM’s lead link.',
    impact_big: 'Repair tool wipes links it should keep',
    steps: [
      step('🔢', 'Admin', 'Lead-number backfill fills the gaps', `Updated: ${grab(r.observed, /"updated_count":(\d+)/, '?')} (AL ${grab(r.observed, /AL (\d+)/, '?')}, BO ${grab(r.observed, /BO (\d+)/, '?')})`, 'ok'),
      step('🔗', 'Admin', 'Customer-link repair runs', `Plan: ${grab(r.observed, /dry run \{"relinked":(\d+)/, '?')} re-linked, ${grab(r.observed, /dry run \{[^}]*"cleared":(\d+)/, '?')} cleared, ${grab(r.observed, /dry run \{[^}]*"review":(\d+)/, '?')} for review`, 'info'),
      step('⚙️', 'App', 'A name-only match is cleared instead of flagged', short(`SAM: link "${findRow(r, 'name', /SAM/).lead_id ?? '?'}" (live lead exists)`, 100), st(r), 'Leave it and flag it for review'),
    ],
  }),

  L18: (r) => ({
    headline: 'Address suggestions and map look-ups give nothing without a login to the app (any role works) and don’t look up the same address twice. But every customer address typed in is sent to OpenStreetMap, a free public map service outside the company.',
    impact_big: 'Customer addresses go to a public map service',
    steps: [
      step('🕵️', 'No login', 'A request with no login tries the three address tools', `Look-ups made: ${grab(r.observed, /OpenStreetMap look-ups made for them: (\d+)/, '?')}`, 'info'),
      step('✅', 'App', 'Any login (here a rep): suggestions and map points work, repeats come from the cache', `Repeat look-ups: ${grab(r.observed, /look-ups on the repeat call: (\d+)/, '?')}`, 'ok'),
      step('🌍', 'App', 'The customer address is sent to OpenStreetMap', short(grab(r.observed, /Address as sent to OpenStreetMap: (.+?)\.?$/, '?'), 80), soft(r), 'Owner decides if sending addresses to a public service is acceptable'),
    ],
  }),

  L21: (r) => {
    const t = rows(r);
    return {
      headline: 'Before looking up an address, the app expands every "St" to "street" and every "E" to "east", even inside place names and unit letters.',
      impact_big: '"St. Catharines" searched as "street Catharines"',
      steps: [
        step('⌨️', 'Rep', 'A rep types an address', short(t.map((x) => x.typed).join(' · '), 110), 'info'),
        step('⚙️', 'App', 'The app expands short words everywhere', short(t.map((x) => x.sent).join(' · '), 110), st(r), 'Only expand street words like "Rd" and "Ave"'),
        step('🗺️', 'App', 'The map search gets the wrong text', 'How much worse the results are needs a live check', st(r, 'warn')),
      ],
    };
  },

  L19: (r) => {
    const v = rows(r).find((x) => /victim/.test(x.to)) || {};
    return {
      headline: 'Anyone on the internet who knows the app’s address — no login needed — can make the app send a "New Lead Assigned" email, with their own clickable links, to any address. Switching the new-lead rule off does not stop it.',
      impact_big: 'No login needed to send official-looking company email',
      steps: [
        step('🕵️', 'No login needed', 'A stranger sends a hand-made, made-up "new lead" with any address', 'Anyone on the internet who knows the app’s address', 'info'),
        step('⚙️', 'App', 'The app trusts it without checking', `HTTP ${http(r.observed, /^HTTP (\d+)/)}`, st(r), 'Only the platform\'s own automation may call it'),
        step('📧', 'App', 'A company email goes to the address the stranger chose', short(`"${v.subject || '?'}" from ${v.from || '?'} → ${v.to || '?'}`, 120), st(r)),
        step('🔗', 'Customer', 'The planted link is clickable', `Link: ${v.link || '?'} · rule off: ${grab(r.observed, /new_lead rule off: (\w+)/, '?')}`, st(r), 'Escape the text; obey the rule switch'),
      ],
    };
  },

  L20: (r) => ({
    headline: 'To switch on instant alerts for new lead emails, Microsoft sends the app an empty test message and expects a code back. The app fails with an error on the empty message, so the alerts cannot be set up and leads wait for the slower inbox check.',
    impact_big: 'Instant lead alerts from Outlook can\'t be set up',
    steps: [
      step('🔔', 'Outlook', 'Microsoft sends its empty set-up request', '', 'info'),
      step('💥', 'App', 'The app fails on the empty request', short(`HTTP ${http(r.observed, /Empty body: HTTP (\d+)/)} ${grab(r.observed, /"error":"([^"]+)"/, '')}`, 80), st(r), 'Answer 200 and return the code'),
      step('✅', 'App', 'A request with content works', `HTTP ${http(r.observed, /Body "\{\}": HTTP (\d+)/)}`, 'ok'),
    ],
  }),

  V01: (r) => ({
    headline: 'The AI phone service\'s updates are refused unless they carry the shared secret. Fake updates change nothing; the real one marks the lead Do Not Call.',
    impact_big: hit(r) ? 'Fake call results accepted' : 'Works: fake call results are refused',
    steps: [
      step('🕵️', 'Anyone without the secret', 'Fake call updates with no secret or a wrong one', `HTTP ${http(r.observed, /No secret: HTTP (\d+)/)} / ${http(r.observed, /Wrong secret: HTTP (\d+)/)}`, 'info'),
      step('🔒', 'App', 'Nothing changes', `Do Not Call: ${grab(r.observed, /Do Not Call = (\w+), call log/, '?')}`, st(r), 'Refused'),
      step('📞', 'AI', 'The real update (with the secret) is accepted', `HTTP ${http(r.observed, /Right secret: HTTP (\d+)/)} · Do Not Call: yes`, 'ok'),
    ],
  }),

  V02: (r) => {
    const t = row(r);
    return {
      headline: 'Anyone on the internet who knows the app’s address and a lead id — no login needed — can read a consultant’s free times and book a site visit, and the app sends the customer and the rep confirmation emails.',
      impact_big: 'No login needed to book fake site visits',
      steps: [
        step('🕵️', 'No login needed', 'A stranger sends a hand-made request for free times on a lead', `HTTP ${http(r.observed, /Check availability directly: HTTP (\d+)/)}: ${short(grab(r.observed, /slots ([^.]+)\./, ''), 60)}`, 'info'),
        step('⚙️', 'App', 'The app answers with no login or secret check', 'Consultant name and free times returned', st(r), 'Only the AI phone service (Vapi) on a live call for that lead'),
        step('📅', 'No login needed', 'The stranger books a visit', `${t.site_visit_date || '?'} at ${t.site_visit_start_time || '?'}`, st(r)),
        step('📧', 'Customer', 'Customer and rep get confirmations', short(sentLine(r, 2), 120), st(r)),
      ],
    };
  },

  V03: (r) => {
    const at10 = grab(r.observed, /Visits at 10:00 that day: ([^.]+)\./, '?');
    return {
      headline: 'The AI booking moves a clashing time to a free slot. But when the consultant\'s day is full, it books a second visit on top of an existing one.',
      impact_big: 'Two customers booked for the same hour',
      steps: [
        step('📞', 'Customer', 'Customer 1 asks for 10:00 (taken)', `Booked ${grab(r.observed, /ALEX: requested [\d:]+, booked ([\d:]+)/, '?')} instead`, 'ok'),
        step('📞', 'Customer', 'Customer 2 asks for 10:00 on a full day', '', 'info'),
        step('⚙️', 'App', 'The app books it anyway', `Booked ${grab(r.observed, /SAM: requested [\d:]+, booked ([\d-]+ [\d:-]+)/, '?')}`, st(r), 'Refuse or offer another day'),
        step('❌', 'Result', 'Two visits at 10:00, both confirmed', at10, st(r)),
      ],
    };
  },

  V04: (r) => ({
    headline: 'Anyone on the internet who knows the app’s address — no login needed — can make the AI phone a customer outside calling hours by adding a "force" option.',
    impact_big: 'Customers can be called by the AI at any hour',
    steps: [
      step('🕵️', 'No login needed', 'A stranger sends a hand-made request to start an AI call', `Normal: ${grab(r.observed, /"reason":"([^"]+)"/, '?')}`, 'info'),
      step('🕐', 'App', 'Outside calling hours: refused', '', 'ok'),
      step('⚙️', 'App', 'With "force", the call goes ahead', `Phone service asked to call ${grab(r.observed, /call to (\+\d+)/, '?')}`, st(r), 'Refuse requests with no login; never call outside hours'),
      step('📞', 'Customer', 'The customer\'s phone rings', `Queue: ${row(r).status || '?'}, attempts ${row(r).attempts ?? '?'}`, st(r)),
    ],
  }),

  V05: (r) => ({
    headline: 'The 10-minute call processor only calls leads that are due and callable, and frees a call that was stuck.',
    impact_big: hit(r) ? 'Wrong customers called' : 'Works: only the right customers are called',
    steps: [
      step('📋', 'App', 'Five leads in the call queue', 'One due, others paused, maxed out, not yet due, or stuck', 'info'),
      step('⚙️', 'App', 'The processor picks only the due one', `Calls made: ${grab(r.observed, /"processed":(\d+)/, '?')}`, st(r), 'Call only ALEX'),
      step('🔁', 'App', 'The stuck call is released and rescheduled', short(grab(r.observed, /JORDAN row ([^.]+)/, '?'), 80), 'ok'),
    ],
  }),

  V06: (r) => ({
    headline: 'A lead comes due for its AI call outside calling hours. It is put on pause and never called later.',
    impact_big: 'Lead never gets its call',
    steps: [
      step('🕐', 'App', 'The lead is due outside calling hours', '', 'info'),
      step('⏸️', 'App', 'The processor pauses it', `Run 1: row "${grab(r.observed, /Run 1: .*?row "(\w+)"/, '?')}"`, st(r, 'warn'), 'Keep it waiting for the next calling window'),
      step('⚙️', 'App', 'The next run skips paused rows', `Run 2: row "${grab(r.observed, /Run 2: .*?row "(\w+)"/, '?')}"`, st(r), 'Call it in the next window'),
      step('❌', 'Result', 'The customer is never called', `Calls made: ${grab(r.observed, /Calls sent to Vapi: (\d+)/, '?')}`, st(r)),
    ],
  }),

  V07: (r) => ({
    headline: 'With AI calling on, each new lead is queued for an AI phone call marked "consent to call: yes", although no customer was ever asked. The owner must decide what counts as consent.',
    impact_big: 'Consent recorded that was never given',
    steps: [
      step('🎚️', 'App', 'AI calling off: nothing queued', /automatic_calling_disabled/.test(r.observed) ? 'Not queued: automatic calling is off' : short(grab(r.observed, /OFF: (\{[^}]+\})/, ''), 60), 'ok'),
      step('🎚️', 'App', 'AI calling on: the lead is queued', `Consultant: ${grab(r.observed, /"consultant_name":"([^"]+)"/, '?')}`, 'info'),
      step('📝', 'App', 'Consent is set to "yes", source "Home Depot"', `Consent: ${row(r).consent_to_call === true ? 'yes' : row(r).consent_to_call === false ? 'no' : '?'} · source: ${row(r).consent_source || '?'}`, soft(r), 'Record real consent, or hold the call until confirmed'),
    ],
  }),

  V08: (r) => {
    const g = (re) => findRow(r, 'who', re);
    return {
      headline: 'A customer who says "stop calling me" is missed when the phone service reports in its standard format. And a keen customer is marked Do Not Call because the AI itself said the words.',
      impact_big: 'Customer who said "stop" is not marked Do Not Call',
      steps: [
        step('📞', 'Customer', 'Customer asks to stop (standard report format)', short(g(/RILEY/).who, 70), 'info'),
        step('⚙️', 'App', 'The request is missed', `Do Not Call: ${g(/RILEY/).dnc ?? '?'} · outcome ${g(/RILEY/).outcome || '?'}`, g(/RILEY/).dnc === 'false' ? 'bad' : 'ok', 'Mark Do Not Call'),
        step('📞', 'Customer', 'A keen customer; only the AI said "do not call"', short(g(/JAMIE/).who, 70), 'info'),
        step('⚙️', 'App', 'The keen customer is marked Do Not Call', `Do Not Call: ${g(/JAMIE/).dnc ?? '?'}`, g(/JAMIE/).dnc === 'true' ? 'bad' : 'ok', 'Only the customer\'s own words count'),
      ],
    };
  },

  V09: (r) => ({
    headline: 'The phone service reports the end of one call twice. The consultant gets two alerts, two emails and two timeline entries for one call.',
    impact_big: 'Every AI call result arrives twice',
    steps: [
      step('📞', 'AI', 'One call ends; two end-of-call reports arrive', `HTTP ${http(r.observed, /^HTTP ([\d, ]+)\./)}`, 'info'),
      step('⚙️', 'App', 'Both are handled as new results', '', st(r), 'One outcome; the second only fills gaps'),
      step('👷', 'Rep', 'The consultant is alerted twice', `Notifications: ${grab(r.observed, /Notifications to rep1: (\d+)/, '?')} · emails: ${grab(r.observed, /Emails to rep1: (\d+)/, '?')}`, st(r)),
    ],
  }),

  V10: (r) => ({
    headline: 'The Retry button says the call is re-queued, but the processor never makes those calls. Anyone on the internet who knows the app’s address can also trigger it — no login needed — and it even re-queues a Do Not Call customer.',
    impact_big: 'Retry says "done", no call is ever made',
    steps: [
      step('🔁', 'No login needed', 'A retry with "force" is sent as a hand-made request, no login', `Rows: ${rows(r).map((x) => `${x.customer_name} "${x.status}"`).join(', ')}`, st(r), 'Refuse requests with no login; refuse Do Not Call'),
      step('⚙️', 'App', 'The processor runs', `Considered ${grab(r.observed, /"considered":(\d+)/, '?')}, called ${grab(r.observed, /"processed":(\d+)/, '?')}`, st(r)),
      step('❌', 'Result', 'No customer is called', `Calls made: ${grab(r.observed, /Calls sent to Vapi: (\d+)/, '?')}`, st(r), 'When Retry says ok, the call is made'),
    ],
  }),

  V11: (r) => ({
    headline: 'Anyone on the internet who knows the app’s address — no login needed — can clear the AI call queue, delete its rows and mark customers Do Not Call.',
    impact_big: 'No login needed to wipe the call queue',
    steps: [
      step('🕵️', 'No login needed', 'A stranger clears the queue with a hand-made request', `Cleared: ${grab(r.observed, /"cleared":(\d+)/, '?')}`, 'info'),
      step('🗑️', 'No login needed', 'The stranger deletes queue rows', `Deleted: ${grab(r.observed, /"deleted":(\d+)/, '?')}`, st(r), 'Only admins and data admins may delete'),
      step('🚫', 'No login needed', 'The stranger marks a customer Do Not Call', `${row(r).customer_name || '?'}: ${row(r).status || '?'}`, st(r), 'Refuse requests with no login'),
      step('❌', 'Result', 'Rows left in the queue', grab(r.observed, /Rows left: (\d+)/, '?'), st(r)),
    ],
  }),

  V12: (r) => {
    const rep1 = findRow(r, 'who', /rep1/);
    return {
      headline: 'On screen, only sales managers, admins and data admins can hear AI call recordings. But the database permission on the stored call record lets the assigned consultant read all of it, including the recording link and the full transcript.',
      impact_big: 'Consultants can reach recordings they should not',
      steps: [
        step('🔒', 'App', 'Requests with no login and other reps are refused', short(rows(r).slice(0, 2).map((x) => `${x.who}: ${x.details}`).join(' · '), 100), 'ok'),
        step('👷', 'Rep', 'The consultant is refused in the app', `Recording: ${rep1.rec ?? '?'} · listen: ${rep1.listen ?? '?'}`, 'ok'),
        step('📄', 'Rep', 'But the database permission gives them the whole record', String(rep1.rule || '').startsWith('yes') ? 'Allowed: recording link and full transcript included' : short(String(rep1.rule || '?'), 90), st(r), 'Only sales managers, admins and data admins can reach recordings and transcripts'),
      ],
    };
  },

  V13: (r) => ({
    headline: 'Only admins can change the AI calling settings, and the store allow-list then stops calls to leads from other stores.',
    impact_big: hit(r) ? 'Non-admins can change AI calling' : 'Works: only admins control AI calling',
    steps: [
      step('🔒', 'App', 'A rep, a sales manager and a request with no login are refused', `${http(r.observed, /Settings: rep (\d+)/)} / ${http(r.observed, /manager (\d+)/)} / ${http(r.observed, /signed out (\d+)/)}`, st(r), 'Refused'),
      step('⚙️', 'Admin', 'An admin saves the settings', `Allowed stores: ${(row(r).allowed_store_numbers || []).join(', ')}`, 'ok'),
      step('🏬', 'App', 'A lead from another store is not queued', short(grab(r.observed, /Queue BC lead: \{[^}]*"reason":"([^"]+)"/, '?'), 80), st(r)),
    ],
  }),

  V14: (r) => {
    const fm = findRow(r, 'field', /firstMessage/).value || '';
    return {
      headline: 'The AI\'s opening line on a call does not say it is an AI or that the call is recorded. When recording is set to "off", that setting is never passed to the phone service.',
      impact_big: 'Customers aren\'t told they\'re talking to a recorded AI',
      steps: [
        step('🎚️', 'Admin', 'Recording is switched off', `Saved: ${grab(r.observed, /recording_enabled = (\w+)/, '?')}`, 'info'),
        step('📞', 'AI', 'The call starts with this opening', short(`"${fm}"`, 140), st(r), 'Say it is an AI and that the call is recorded'),
        step('⚙️', 'App', 'The "recording off" setting is not sent', `Recording setting in the request: ${grab(r.observed, /any recording setting in the request: (\w+)/, '?')}`, st(r), 'Tell the phone service not to record'),
      ],
    };
  },

  V15: (r) => ({
    headline: 'The AI calling dashboard and analytics are for sales managers, admins and data admins only, and their counts match the calls in the test.',
    impact_big: hit(r) ? 'Dashboard wrong, or open to reps or to no login' : 'Works: managers see correct call numbers',
    steps: [
      step('🔒', 'App', 'A rep and a request with no login are refused', `Rep: ${http(r.observed, /Rep: dashboard (\d+)/)} · signed out: ${http(r.observed, /Signed out: (\d+)/)}`, st(r)),
      step('📊', 'Sales manager', 'The sales manager sees the summary', `Waiting ${row(r).waiting_to_call ?? '?'} · in progress ${row(r).in_progress ?? '?'} · answered ${row(r).answered ?? '?'} · qualified ${row(r).qualified ?? '?'}`, st(r)),
    ],
  }),

  V16: (r) => ({
    headline: 'Anyone on the internet who knows the app’s address and a call id — no login needed — can trigger "urgent callback needed" alerts to a consultant through the live-transfer function.',
    impact_big: 'Consultants can be flooded with fake urgent alerts',
    steps: [
      step('🕵️', 'No login needed', 'A stranger sends the transfer request by hand 3 times', 'Anyone on the internet who knows the app’s address and a call id', 'info'),
      step('⚙️', 'App', 'Each call raises an urgent alert', short(grab(r.observed, /On, 3 calls: ([^.]+)\./, '?'), 80), st(r), 'Refuse requests with no login that do not come from the AI phone service (Vapi)'),
      step('👷', 'Rep', 'The consultant gets the alerts', `Notifications: ${grab(r.observed, /Notifications to rep1: (\d+)/, '?')}`, st(r)),
    ],
  }),

  V17: (r) => {
    const g = (re) => findRow(r, 'customer', re);
    return {
      headline: 'The AI call scoring reads a budget range like "$1,000 to $2,000" as one huge number, so it beats a $5k budget. And "No leaks" sends a call to human review.',
      impact_big: 'Small budgets scored as hot leads',
      steps: [
        step('💬', 'Customer', 'Low budget: "between $1,000 and $2,000"', `Score ${g(/LOW/).score ?? '?'} · ${g(/LOW/).outcome || '?'}`, st(r), 'Score lower than the $5k customer'),
        step('💬', 'Customer', 'Higher budget: "$5k"', `Score ${g(/BIG/).score ?? '?'} · ${g(/BIG/).outcome || '?'}`, 'info'),
        step('💬', 'Customer', '"No leaks, the tub is just old"', `Outcome: ${g(/NO LEAK/).outcome || '?'}`, g(/NO LEAK/).outcome === 'Human Review Required' ? 'bad' : 'ok', '"No leaks" is not a leak'),
      ],
    };
  },

  V18: (r) => {
    const g = (re) => findRow(r, 'customer', re);
    return {
      headline: 'A personal voicemail greeting ("You have reached the Test family…") is recorded as an answered call, so the lead is not tried again.',
      impact_big: 'Voicemail counted as a real conversation',
      steps: [
        step('📞', 'AI', 'The AI reaches a personal voicemail', short(g(/VOICEMAIL/).transcript, 90), 'info'),
        step('⚙️', 'App', 'Recorded as answered', `Status: ${g(/VOICEMAIL/).status || '?'} · queue: ${g(/VOICEMAIL/).queue || '?'}`, st(r), 'Record voicemail and try again'),
        step('📞', 'AI', 'A standard machine greeting is handled right', `Status: ${g(/MACHINE/).status || '?'} · queue: ${g(/MACHINE/).queue || '?'}`, 'ok'),
      ],
    };
  },

  V19: (r) => ({
    headline: 'On an AI call the customer asks for a site visit, the booking does not go through, and neither the consultant nor a manager is told.',
    impact_big: 'Customer wants a visit, no consultant follows up',
    steps: [
      step('📞', 'Customer', 'The customer asks for a site visit', `Visit requested: ${findRow(r, 'field', /appointment_requested/).value || '?'}`, 'info'),
      step('📅', 'AI', 'No visit gets booked', `Booking: ${findRow(r, 'field', /appointment_id/).value || '?'}`, 'warn'),
      step('⚙️', 'App', 'The call is closed', `Outcome ${grab(r.observed, /Outcome "([^"]+)"/, '?')}, score ${grab(r.observed, /score (\d+)/, '?')}`, st(r), 'Tell the consultant a visit is wanted'),
      step('👷', 'Rep', 'The consultant hears nothing', `Notifications: ${grab(r.observed, /Notifications to rep1: (\d+)/, '?')} · emails: ${grab(r.observed, /Emails to rep1: (\d+)/, '?')}`, st(r)),
    ],
  }),

  V20: (r) => {
    const e = findRow(r, 'customer', /EXT/), s = findRow(r, 'customer', /SHORT/);
    return {
      headline: `A phone number with an extension ("${e.typed || '?'}") is dialled as an international number (${e.dialled || '?'}). A 7-digit number is dialled too.`,
      impact_big: 'AI calls go to wrong, international numbers',
      steps: [
        step('📇', 'Customer', 'Phone with an extension', e.typed || '?', 'info'),
        step('⚙️', 'App', 'Turned into an overseas number', `Dialled: ${e.dialled || '?'}`, st(r), 'Drop the extension or refuse the number'),
        step('⚙️', 'App', 'A 7-digit number is dialled as is', `${s.typed || '?'} → ${s.dialled || '?'}`, st(r), 'Refuse it'),
      ],
    };
  },

  V21: (r) => ({
    headline: 'Internal lead notes, including other customers\' names and lockbox codes, are sent to the AI phone service, and the AI is told to confirm access details.',
    impact_big: 'Lockbox codes shared with an outside phone AI',
    steps: [
      step('📝', 'Rep', 'The lead has internal notes', 'Another customer\'s name and a lockbox code', 'info'),
      step('⚙️', 'App', 'The notes go into the AI\'s instructions', short(findRow(r, 'place', /System/).has || grab(r.observed, /Notes in the AI instructions: (\w+)/, '?'), 80), st(r), 'Send only first name, project type and store'),
      step('📞', 'AI', 'The AI is told to confirm access details', short(findRow(r, 'place', /confirm/).has || '?', 80), st(r)),
    ],
  }),

  V22: (r) => {
    const bc = findRow(r, 'customer', /^BC/), full = findRow(r, 'customer', /BRITISH/);
    return {
      headline: 'A lead with region "BC" is called on Toronto time, outside Vancouver calling hours. The same lead written "British Columbia" is correctly not called.',
      impact_big: 'BC customers called outside their calling hours',
      steps: [
        step('🕐', 'App', 'It is outside calling hours in Vancouver', '', 'info'),
        step('📞', 'App', 'Region "BC": the call goes ahead', `Called: ${bc.called || '?'}`, bc.called === 'yes' ? 'bad' : 'ok', 'Use Vancouver time for "BC"'),
        step('✅', 'App', 'Region "British Columbia": not called', `Called: ${full.called || '?'}`, full.called === 'no' ? 'ok' : 'bad'),
      ],
    };
  },

  V23: (r) => ({
    headline: `When no sales consultant is free, the AI offers the customer a site visit with staff who do not do sales visits (here ${row(r).consultant || '?'}, a ${row(r).role || '?'}) instead.`,
    impact_big: 'Customers offered visits with a subcontractor',
    steps: [
      step('📅', 'App', 'No sales consultant has a free slot', '', 'info'),
      step('⚙️', 'App', 'The app offers a non-sales staff member’s time', `${row(r).date || '?'} ${row(r).start || ''} with ${row(r).consultant || '?'} (${row(r).role || '?'})`, st(r), 'Offer no slot; a consultant calls back'),
      step('📞', 'AI', 'The AI offers it to the customer', short(grab(r.observed, /Message: "([^"]+)/, ''), 90), st(r)),
    ],
  }),

  V24: (r) => ({
    headline: 'The AI still phones a customer who already has a booked site visit and a quote.',
    impact_big: 'Customers already in progress get a sales call',
    steps: [
      step('📅', 'Customer', 'The customer already has a visit and a quote', '', 'info'),
      step('⚙️', 'App', 'The call processor does not check', `Calls made: ${grab(r.observed, /Calls sent to Vapi: (\d+)/, '?')}`, st(r), 'Skip the call and close the queue row'),
      step('📞', 'Customer', 'The customer is called again', `Queue: ${row(r).status || '?'}, attempt ${row(r).attempts ?? '?'}`, st(r)),
    ],
  }),
};


// Lead type lists (lab/stages/leads-types.mjs)
const types = {
  L22: (r) => ({
    headline: 'The app keeps its list of lead types in several places that should match. The screens and the email rules use 12 types; the lead’s own definition allows only 10, so Tub to Shower Conversion and Renos for Realtors leads carry a type the lead is not allowed to have.',
    impact_big: hit(r) ? 'Two lead types the app hands out are not allowed on a lead' : 'Works: the lead-type lists agree',
    steps: [
      step('🖥️', 'Screens', 'Intake Controls and the lead form offer 12 lead types', 'Including Tub to Shower Conversion and Renos for Realtors', 'info'),
      step('📧', 'Email rules', 'Home Depot emails are given one of these types by keyword', 'e.g. “tub to shower” → Tub to Shower Conversion', 'info'),
      step('📄', 'Lead definition', 'The lead’s list of allowed types has only 10', grab(r.observed, /not allowed by the lead definition: ([^.]+)/, ''), st(r), 'Allow the same 12 types everywhere'),
    ],
  }),
  L23: (r) => ({
    headline: 'A Tub to Shower lead and a Renos for Realtors lead arrive by email. The app saves both with a lead type the lead’s own definition does not allow. The lab accepts that; whether the live system refuses them (and loses the leads) needs a check.',
    impact_big: r.result === 'Needs a live check' ? 'If the live system enforces the list, these leads are lost' : 'Works: the saved types are allowed',
    steps: [
      step('📧', 'Home Depot', 'A Tub to Shower lead and a Renos for Realtors lead arrive', 'Both types are switched on', 'info'),
      step('⚙️', 'App', 'Each lead gets that type and is saved', grab(r.observed, /Tub to Shower Conversion: ([^.]+)/, ''), 'warn', 'Only save types the lead allows'),
      step('❔', 'Live system', 'Would Base44 refuse a type the lead does not allow?', 'Check: search live Leads for these two types', 'warn'),
    ],
  }),
};

export default { ...base, ...moreH, ...moreLV, ...types };
