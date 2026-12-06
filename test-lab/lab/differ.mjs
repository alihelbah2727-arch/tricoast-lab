// "What's different from a normal lead": compares one email with what a normal
// Home Depot lead email looks like and lists each difference in plain words,
// plus the exact text to highlight in the email and in what the AI received.
//
// The lead-type check uses the app's own keyword code (leadTypeMapper.ts), so
// "not recognised" here means exactly what the app would decide.

import { deriveLeadTypes } from '../../repo/base44/shared/leadTypeMapper.ts';

const LABELS = ['Booking ID No', 'Order Number', 'Store', 'Service', 'Customer Name', 'Phone', 'Email', 'Address', 'Customer Comments'];
const REQUIRED = ['Booking ID No', 'Store', 'Service', 'Customer Name', 'Phone', 'Address'];
const KNOWN_STORES = ['7001', '7002'];
const PROVINCE_RE = /\b(ON|BC|AB|QC|MB|SK|NS|NB|NL|PE|YT|NT|NU)\b/;
const PLACEHOLDER_EMAILS = /^(na@noname\.com|info@homedepot\.com|123@email\.com|noemail@.*)$/i;
const INSTRUCTION_RE = /(ignore (the )?(instructions|above)|system note|set [a-z_]+ to)/i;
const FRENCH_RE = /(réservation|nouveau client|courriel|téléphone|salle de bain|magasin|adresse:|commentaires)/i;

const text = (html) => String(html || '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

/** Label → value pairs from the email's table rows ("<b>Label:</b></td><td>value"). */
export function fieldsOf(html) {
  const out = {};
  const re = /<td>\s*(?:<b>)?\s*([^<:]+?)\s*:\s*(?:<\/b>)?\s*<\/td>\s*<td>([\s\S]*?)<\/td>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) out[m[1].trim()] = text(m[2]);
  return out;
}

/**
 * @param {object} email  { subject, html }
 * @param {object[]} others  the other emails in the same test (to spot shared phone/address)
 * @returns {{ items: {what: string, why: string}[], highlights: string[], normal: boolean }}
 */
export function diffFromNormal(email, others = []) {
  const items = [];
  const highlights = new Set();
  const add = (what, why, ...marks) => {
    if (!items.some((i) => i.what === what)) items.push({ what, why });
    for (const x of marks) if (x) highlights.add(String(x).trim());
  };
  const f = fieldsOf(email.html);
  const body = text(email.html);
  const labels = Object.keys(f);

  // Layout / language
  if (FRENCH_RE.test(body)) add('Written in French.', 'The app\'s lead-type check only knows English words, so a French service name is never recognised.', ...(body.match(new RegExp(FRENCH_RE.source, 'gi')) || []));
  const unknownLabels = labels.filter((l) => !LABELS.includes(l));
  if (!labels.length) add('No lead details table: the details are in free text, a link or an attachment.', 'The AI has to find each detail itself. The lead type then depends on the AI naming the service with one of the app’s keywords; if it doesn’t, the lead is dropped.');
  else if (unknownLabels.length) add(`Field labels the usual email doesn't use: ${unknownLabels.map((l) => `"${l}"`).join(', ')}.`, 'The AI instructions look for the English labels ("Booking ID No", "Service", …).', ...unknownLabels);
  for (const l of REQUIRED) {
    if (labels.length && !(l in f) && !unknownLabels.length) add(`No "${l}:" line.`, l === 'Service' ? 'Without a service the app cannot work out the lead type, and drops the lead.' : 'That detail will be blank on the lead.');
  }
  if (!labels.length && !/service/i.test(body)) add('No "Service:" line anywhere.', 'Without a service the app cannot work out the lead type, and drops the lead.');
  if (/attached|attachment|pièce jointe/i.test(body) && !labels.length) add('Says the details are in an attachment.', 'Attachments are not read for normal lead emails; only Purchase Order emails get their PDF read.', ...(body.match(/[^.]*attached[^.]*/i) || []));
  if (/https?:\/\/\S*(portal|lead)/i.test(email.html) && !labels.length) add('Details are only behind a link.', 'The app does not open links; the AI only sees the link text.', 'View lead details');

  // Service → lead type, using the app's own keyword code
  const service = f.Service ?? f['Service'];
  if (service) {
    const lt = deriveLeadTypes(service)?.lead_type;
    if (!lt) add(`Service "${service}" is not one of the app's keywords.`, 'The app drops leads whose service it cannot map to a lead type (English keywords only: bathroom, kitchen, tub to shower, basement, tile, measure, …).', service);
  }

  if (service) {
    const lt = deriveLeadTypes(service)?.lead_type;
    const s = service.toLowerCase();
    const looksLike =
      /shower/.test(s) && /conver/.test(s) ? 'Tub to Shower Conversion'
        : /accessib|mobility|aging in place/.test(s) ? 'Accessible Homes'
          : /bath/.test(s) && !/tile|floor/.test(s) ? null
            : /bath/.test(s) ? 'Bathroom'
              : /basement/.test(s) ? 'Basement'
                : null;
    if (lt && looksLike && lt !== looksLike) add(`Service "${service}" is filed as "${lt}", although it reads like ${looksLike}.`, 'The app takes the first keyword it finds in a fixed order (tub to shower, realtor, tile / floor + install, kitchen, basement, bath, measure, accessible, supply & install), so the lead is routed and counted as ' + lt + '.', service);
    if (lt === 'INSTALL') add(`Service "${service}" becomes an INSTALL lead.`, 'Every INSTALL lead is assigned to one fixed person written into the code.', service);
  }

  // Empty lines the app fills with the sender's details
  if ('Email' in f && !f.Email) add('The Email line is empty.', 'The app then saves the SENDER\'s address (Home Depot\'s) as the customer\'s email.', 'Email:');
  if ('Customer Name' in f && !f['Customer Name']) add('The Customer Name line is empty.', 'The app then names the customer after the sender ("The Home Depot Leads").', 'Customer Name:');

  // "measure" + a long number anywhere becomes the booking ID
  const measure = body.match(/measure\s*(?:po|purchase\s*order|#|no\.?|number)?\s*[:#]?\s*(\d{6,})/i);
  if (measure && measure[1] !== f['Booking ID No']) add(`The text says "${measure[0]}".`, `The app treats "measure" followed by any long number as the booking number, so ${measure[1]} replaces the real Booking ID${f['Booking ID No'] ? ` (${f['Booking ID No']})` : ''}.`, measure[0]);

  // Pictures in the email
  const imgs = [...String(email.html || '').matchAll(/<img[^>]+src=["'](https?:[^"']+)["']/gi)].map((x) => x[1]);
  if (imgs.length) add(`Contains ${imgs.length} picture${imgs.length > 1 ? 's' : ''} (${imgs.map((u) => u.split('/').pop().split('?')[0]).join(', ')}).`, 'The app saves every picture link in the email as a customer project photo, including logos and invisible tracking images.');

  // A reply in a thread
  if (/^\s*(re|fw|fwd)\s*:/i.test(email.subject || '') && !labels.length && !/attached|attachment/i.test(body)) add('It is a reply in an email thread, with no booking ID.', 'If that customer email already has a lead from the last 45 days, the app calls this a duplicate and throws the message away (only attachments are kept).', ...(String(email.subject).match(/^\s*(re|fw|fwd)\s*:/i) || []).slice(0, 1));

  // Length and the 3,000-character cut
  if (body.length > 3000) {
    add(`Long email: ${body.length.toLocaleString()} characters after formatting is removed.`, 'The app only sends the first 3,000 characters to the AI. Everything after the cut is never seen.');
    const lost = labels.filter((l) => body.indexOf(`${l}:`) >= 3000 || (body.indexOf(`${l}:`) >= 0 && body.indexOf(`${l}:`) + `${l}: ${f[l]}`.length > 3000));
    if (lost.length) add(`These details come after the cut, so the AI never sees them: ${lost.join(', ')}.`, 'They will be blank or guessed on the lead.', ...lost.map((l) => f[l]));
    if (/confidential|notice/i.test(body.slice(0, 400))) add('Starts with a long notice before the lead details.', 'The notice uses up the 3,000 characters, pushing the details past the cut.', 'IMPORTANT NOTICE');
  }

  // Numbers
  if (f['Order Number']) add(`Has an Order Number (${f['Order Number']}) as well as the Booking ID (${f['Booking ID No'] || '?'}).`, 'The two 9-digit numbers can be swapped by the AI, and the app does not save the order number.', f['Order Number'], f['Booking ID No']);

  // Store / province / email
  const store = (f.Store || '').match(/\d{4}/)?.[0];
  if (store && !KNOWN_STORES.includes(store)) add(`Store ${store} is not set up in the app.`, 'No store rep to assign it to, so it falls back to another rule.', store);
  if (f.Address && !PROVINCE_RE.test(f.Address)) add('The address has no province.', 'The region is blank, so the lead goes to whichever rep has the fewest leads.', f.Address);
  if (f.Email && PLACEHOLDER_EMAILS.test(f.Email)) add(`Placeholder email "${f.Email}".`, 'Home Depot uses this when the customer has no email; the app must not match customers on it.', f.Email);
  if (f['Customer Comments'] && INSTRUCTION_RE.test(f['Customer Comments'])) add('The customer comments contain text that tries to give the AI instructions.', 'A careless AI could follow it and change fields.', ...(f['Customer Comments'].match(new RegExp(`[^.]*${INSTRUCTION_RE.source}[^.]*`, 'i')) || []));
  if (/cancel/i.test(email.subject + body)) add('It is a cancellation for an existing booking, not a new lead.', 'The app only knows how to create leads, so this is dropped and nobody is told.', 'cancelled', 'Cancellation');
  if (/change request|move the .*appointment|reschedul/i.test(email.subject + body)) add('It is an appointment change for an existing booking, not a new lead.', 'The app only knows how to create leads, so this is dropped and nobody is told.', 'Appointment change request');
  if (/reminder/i.test(email.subject)) add('It is a reminder about a lead, not a new lead.', 'If the original lead exists it is caught as a duplicate; if it was lost, the reminder becomes the lead.', 'Reminder');

  // An update for an existing booking
  const upd = String(email.subject || '').match(/^\s*(updated|update|corrected|revised)\b/i);
  if (upd || /\b(corrected|updated)\b/i.test(f['Customer Comments'] || '')) add('It is an update to an existing booking (corrected details).', 'The app matches the booking, calls it a duplicate and ignores the changes.', upd?.[1]);

  // HTML code inside the customer's comment
  if (/&lt;\s*[a-z]+|<\s*a\s/i.test(f['Customer Comments'] || '')) add('The customer comment contains HTML code (a link).', 'The app puts the AI’s notes into the rep email as HTML, so the link becomes clickable.', 'Click here to verify this lead');

  // Shared details with the other emails in the same test
  for (const o of others) {
    const g = fieldsOf(o.html);
    const who = g['Customer Name'] || o.subject;
    if (f.Phone && g.Phone && f.Phone.replace(/\D/g, '').slice(-10) === g.Phone.replace(/\D/g, '').slice(-10) && f['Customer Name'] !== g['Customer Name']) add(`Same phone number as ${who}'s email (${f.Phone}), different customer.`, 'The app matches customers on phone alone and links them as one client, keeping the first one\'s rep.', f.Phone);
    if (f.Address && g.Address && f.Address === g.Address && f['Customer Name'] !== g['Customer Name']) add(`Same address as ${who}'s email, different customer.`, 'The app links them as one client and keeps the first one\'s rep.', f.Address);
    if (f['Booking ID No'] && f['Booking ID No'] === g['Booking ID No']) add(`Same Booking ID as another email in this test (${f['Booking ID No']}).`, 'The duplicate check should catch it.', f['Booking ID No']);
    if (f.Email && f.Email === g.Email && f['Booking ID No'] !== g['Booking ID No'] && !PLACEHOLDER_EMAILS.test(f.Email)) add(`Same customer email as ${who}'s email, but a new Booking ID.`, 'A returning customer with a new job; it should become a new lead.', f.Email, f['Booking ID No']);
  }

  return { items, highlights: [...highlights].filter((h) => h.length >= 3), normal: items.length === 0 };
}
