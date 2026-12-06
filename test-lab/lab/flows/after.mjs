// Story strips for the Warranty & Support stage (W..).
import { step, hit, st, grab, short, sent } from './_lib.mjs';

const O = (r) => String(r.observed || '');
const subj = (r, i = 0) => short(sent(r)[i]?.subject || '', 90);
const to = (r, i = 0) => { const t = sent(r)[i]?.to; return Array.isArray(t) ? t.join(', ') : t || ''; };
const custSurveys = (r) => sent(r).filter((e) => /How did we do/.test(e.subject || '')).length;

export default {
  W01: (r) => ({
    headline: `Anyone on the internet who knows the app’s address — no login needed — can file a support ticket under a staff member's name (here ${grab(O(r), /reporter "([^"]+)"/, 'a rep')}), with a live link in it.`,
    impact_big: 'Fake tickets in a staff member\'s name, with live links',
    steps: [
      step('🌐', 'No login needed', 'A stranger on the internet posts a ticket as a staff member', 'No login, with a link in the message', 'info'),
      step('⚙️', 'App', 'The app saves it under that person', `Reporter "${grab(O(r), /reporter "([^"]+)"/, '?')}"`, st(r), 'Refuse without sign-in; take the reporter from the login'),
      step('📧', 'App', 'Tech support gets it with a clickable link', `"${subj(r)}"`, st(r), 'Show posted text as plain text'),
      step('❌', 'Rep', 'It shows in the staff member\'s own history', '', st(r)),
    ],
  }),

  W02: (r) => ({
    headline: 'A support ticket can be read only by the staff member who filed it and by admins, as it should. But the admins’ "internal notes" are saved on the same ticket, so the staff member who filed it can read them too.',
    impact_big: 'Staff can read admins\' internal notes on their ticket',
    steps: [
      step('🎫', 'Rep', 'A rep files a ticket; an admin answers', `"${subj(r)}"`, 'info'),
      step('📝', 'Admin', 'Admin adds an internal note on the same record', short(grab(O(r), /(Internal: [^"]+)/, '?'), 90), 'warn', 'Keep internal notes where the reporter cannot read them'),
      step('🔎', 'Live', 'Other reps seeing it: check on live', 'The lab does not apply access rules', 'info'),
    ],
  }),

  W03: (r) => ({
    headline: 'An admin\'s reply to a ticket reaches the reporter and is logged on the ticket; non-admins are refused.',
    impact_big: hit(r) ? 'Ticket replies go wrong' : 'This is what good looks like: replies reach the reporter',
    steps: [
      step('🚫', 'Rep', 'A rep tries to reply: refused', grab(O(r), /rep1: (HTTP \d+)/, '?'), st(r)),
      step('📧', 'Admin', 'The admin replies', `"${subj(r)}" to ${to(r)}`, st(r)),
      step('📝', 'App', 'Logged on the ticket', `Status ${grab(O(r), /status (\w+)/, '?')}`, st(r)),
    ],
  }),

  W04: (r) => ({
    headline: `The customer survey is requested again after it was already sent, and the customer gets a second survey (${custSurveys(r)} in total).`,
    impact_big: 'Customer surveyed twice for one job',
    steps: [
      step('📋', 'Rep', 'Survey requested and approved', 'Survey sent to the customer', 'ok'),
      step('🔁', 'Rep', 'Survey requested again', `Status reset to "${grab(O(r), /status reset to "([^"]+)"/, '?')}"`, st(r), 'Refuse: survey already sent'),
      step('📧', 'Customer', 'Customer gets the survey again', `Survey emails: ${custSurveys(r)}`, st(r)),
    ],
  }),

  W05: (r) => ({
    headline: 'A rep who is not on the job can request a customer survey for a cancelled job, and the customer is surveyed.',
    impact_big: 'Cancelled customers asked "How did we do?"',
    steps: [
      step('🚫', 'App', 'The job is cancelled', '', 'info'),
      step('📋', 'Rep', 'A rep not on the job asks for a survey', `Status now "${grab(O(r), /VOC status now "([^"]+)"/, '?')}"`, st(r), 'Refuse: job cancelled and rep not on it'),
      step('📧', 'Customer', 'After the PM clicks "Yes", the customer gets it', `Survey emails: ${custSurveys(r)}`, st(r)),
    ],
  }),

  W06: (r) => ({
    headline: 'Anyone on the internet who has a job’s id can send that customer the survey: no request, no login, no secret in the link.',
    impact_big: 'Anyone on the internet, with no login, can trigger customer emails',
    steps: [
      step('🌐', 'No login needed', 'A stranger "approves" a survey nobody asked for', 'No sign-in', 'info'),
      step('⚙️', 'App', 'The app accepts it', `Status "${grab(O(r), /VOC status "([^"]+)" -> "([^"]+)"/, '?')}" → approved`, st(r), 'Refuse: no review was requested'),
      step('📧', 'Customer', 'The customer gets the survey', `"${subj(r)}" to ${to(r)}`, st(r)),
    ],
  }),

  W07: (r) => ({
    headline: 'A forged "customer reply" without the mail provider\'s signature is refused; a properly signed one is saved.',
    impact_big: hit(r) ? 'Fake customer replies accepted' : 'This is what good looks like: forged replies refused',
    steps: [
      step('🌐', 'No login needed', 'A forged, unsigned reply arrives', grab(O(r), /Unsigned: (HTTP \d+)/, '?'), st(r)),
      step('🛡️', 'App', 'Nothing is saved', `Log entries ${grab(O(r), /Email Log entries (\d+)/, '?')}, notices ${grab(O(r), /notifications (\d+)/, '?')}`, st(r)),
      step('✅', 'App', 'A real signed reply is saved', grab(O(r), /Signed control: (HTTP \d+)/, '?'), 'ok'),
    ],
  }),

  W08: (r) => ({
    headline: 'The app has a second, older address for receiving customer email replies, and it does not check the message really came from the mail provider. Anyone on the internet who knows it (no login needed) can plant a fake customer reply in Email Logs (here: "please cancel my job and refund me").',
    impact_big: 'Fake "cancel and refund me" messages land in the job log',
    steps: [
      step('🌐', 'No login needed', 'A stranger posts a fake customer reply', short(grab(O(r), /subject "([^"]+)"/, '?'), 80), 'info'),
      step('⚙️', 'App', 'The old webhook accepts it with no signature', grab(O(r), /^(HTTP \d+)/, '?'), st(r), 'Refuse unsigned posts, or remove the old webhook'),
      step('❌', 'Result', 'Logged as a real customer email', `Entries created: ${grab(O(r), /Email Log entries created: (\d+)/, '?')}`, st(r)),
    ],
  }),

  W09: (r) => ({
    headline: 'The app forwards customer replies to the staff member named, in disguised form, inside the reply address. Anyone with an email address (no login needed) can write an outside address in there instead, and the app forwards their email to it from the company’s own mail system.',
    impact_big: 'The app can be used to send phishing emails',
    steps: [
      step('📧', 'Any email sender', 'An email arrives whose reply address names an outside address', 'The "reply+..." address is meant to name the staff member to forward to', 'info'),
      step('⚙️', 'App', 'The app forwards it to that address', `"${subj(r)}" to ${to(r)}`, st(r), 'Forward only to the job\'s staff'),
      step('❌', 'Result', 'Phishing-style email sent by the company system', '', st(r)),
    ],
  }),

  W20: (r) => ({
    headline: 'When a scheduler reloads a customer’s email reply that came in blank, the text is saved with symbols garbled: "&" is stored as "&amp;" and quotes as "&quot;", so the job history shows the customer’s words wrongly. Staff not on the email are refused, as they should be.',
    impact_big: 'Customer messages saved with garbled characters',
    steps: [
      step('🚫', 'Rep', 'A rep not allowed: refused', grab(O(r), /rep2: (HTTP \d+)/, '?'), 'ok'),
      step('📥', 'Scheduling', 'Scheduler re-reads the reply', grab(O(r), /Scheduler: (HTTP \d+)/, '?'), 'ok'),
      step('📝', 'App', 'Saved text', short(grab(O(r), /Saved text: "(.+)"\.?$/, '?').replace(/\\n/g, ' '), 90), st(r), 'Tom & Jerry say "yes" <3'),
    ],
  }),

  W10: (r) => {
    const left = grab(O(r), /Left behind: ([^.]+)\./, '');
    return {
      headline: `Deleting a lead removes the lead and quote but leaves the customer's details behind in ${left ? left.split(',').length : 'several'} other places.`,
      impact_big: 'Deleted customers are not really deleted',
      steps: [
        step('🗑️', 'Admin', 'A lead is deleted', `Leads deleted ${grab(O(r), /"leads_deleted":(\d+)/, '?')}, quotes deleted ${grab(O(r), /"quotes_deleted":(\d+)/, '?')}`, 'info'),
        step('⚙️', 'App', 'Other records about the customer remain', short(left.replace(/QuoteReport/g, 'payment record').replace(/LeadActivity/g, 'activity notes').replace(/EmailLog/g, 'email log').replace(/Notification/g, 'notifications').replace(/Customer/g, 'customer record').replace(/Warranty/g, 'warranty'), 120), st(r), 'Delete or anonymise every record about the customer'),
        step('✅', 'App', 'Other customers untouched', 'Control lead and quote kept', 'ok'),
      ],
    };
  },

  W11: (r) => ({
    headline: 'A rep deletes their own account from their profile. Their store still lists them as its rep, so new Home Depot leads for that store can be assigned to an account nobody reads.',
    impact_big: 'New leads go to a rep whose account is deleted',
    steps: [
      step('👤', 'Rep', 'A rep deletes their own account', grab(O(r), /^(HTTP \d+)/, '?'), 'info'),
      step('🏬', 'App', 'Stores still point at the deleted rep', short(grab(O(r), /pointing at rep1: ([^.]+)\./, '?').replace(/StoreCatalog/g, 'Stores page').replace(/StoreAssignment/g, 'store assignment'), 80), st(r), 'Reassign the stores or alert a manager first'),
      step('❌', 'Result', 'The next Home Depot lead for the store can go to the deleted account', 'Lead routing does not check the person still exists (from the code; no lead sent in this test)', st(r, 'warn')),
    ],
  }),

  W12: (r) => ({
    headline: 'Home Depot sends a "lead cancelled" status update, with the right key, in the format the app is built to read. The app misreads its own format, refuses the message, and the lead stays open.',
    impact_big: 'Home Depot\'s lead updates are lost',
    steps: [
      step('🔑', 'No login, no HD key', 'Without the key: refused', grab(O(r), /Without key: (HTTP \d+)/, '?'), 'ok'),
      step('📨', 'Home Depot', 'Home Depot sends "CANCELLED" for the lead, with the key', 'Reason: Customer cancelled', 'info'),
      step('⚙️', 'App', 'The app rejects the normal message', `${grab(O(r), /With key: (HTTP \d+)/, '?')} · ${grab(O(r), /Integration log: ([^.]+)\./, '?')}`, st(r), 'Accept it and update the lead'),
      step('❌', 'Result', 'Lead status unchanged', `Still "${grab(O(r), /Lead status now "([^"]+)"/, '?')}"`, st(r), '"No Opportunity", reason in the notes'),
    ],
  }),

  W13: (r) => ({
    headline: 'Undo Send works: only the sender can cancel, and a cancelled email is never sent, even after the window.',
    impact_big: hit(r) ? 'Cancelled emails still go out' : 'This is what good looks like: Undo really stops it',
    steps: [
      step('📤', 'Scheduling', 'An email is queued with a 30-second Undo', '', 'info'),
      step('🚫', 'Rep', 'Others try to cancel: refused', 'Rep and other scheduler: forbidden', st(r)),
      step('↩️', 'Scheduling', 'The sender cancels', short(grab(O(r), /draft subject "([^"]+)"/, '?'), 80), st(r)),
      step('✅', 'App', 'Nothing is ever sent', `Emails sent: ${grab(O(r), /Emails sent: (\d+)/, '?')}`, st(r)),
    ],
  }),

  W14: (r) => ({
    headline: 'A login with no role can queue emails, and the "raw" kind can send to a customer under any sender name and reply-to address, e.g. "Home Depot Canada" with refunds going elsewhere.',
    impact_big: 'Fake "Home Depot" refund emails sent to customers',
    steps: [
      step('🚫', 'Rep', 'A rep: refused', grab(O(r), /Rep: (HTTP \d+)/, '?'), 'ok'),
      step('👤', 'Account with no role', 'A login with no role gets through', grab(O(r), /Blank role: (HTTP \d+)/, '?'), st(r), 'Refused'),
      step('📧', 'Customer', 'Email sent with a chosen sender and reply-to', short(`"${subj(r)}" from ${grab(O(r), /from "([^"]+)"/, '?')}, reply-to ${grab(O(r), /reply-to (\S+?)\.?$/, '?')}`, 140), st(r), 'Sender and reply-to set by the app'),
    ],
  }),

  W15: (r) => ({
    headline: 'If the sender presses Undo while the email is being handed to the mail provider, they are told "cancelled, never submitted", but the email still reaches the customer.',
    impact_big: 'Staff told an email was stopped, but the customer got it',
    steps: [
      step('📤', 'Scheduling', 'The email starts sending', `"${subj(r)}"`, 'info'),
      step('↩️', 'Scheduling', 'The sender presses Undo at that moment', short(grab(O(r), /"message":"([^"]+)"/, '?'), 90), st(r), 'Say "already being sent"'),
      step('📧', 'Customer', 'The customer receives it anyway', `Handed to provider: ${grab(O(r), /handed to the provider: (\d+)/, '?')}`, st(r)),
    ],
  }),

  W16: (r) => ({
    headline: '"Send now" after the Undo window sends the email exactly once; repeat clicks and the background sender do not send it again.',
    impact_big: hit(r) ? 'Customers get duplicate emails' : 'This is what good looks like: sent exactly once',
    steps: [
      step('🚫', 'Scheduling', 'Another scheduler: refused', grab(O(r), /Other scheduler: (HTTP \d+)/, '?'), st(r)),
      step('📤', 'Scheduling', 'Send now', `"${subj(r)}"`, st(r)),
      step('🔁', 'App', 'Second send and sweep send nothing', `Emails: ${grab(O(r), /Emails: (\d+)/, '?')}`, st(r)),
    ],
  }),

  W17: (r) => ({
    headline: 'The 5-minute safety check that sends emails stuck in the Undo Send queue refuses to run unless an admin is signed in. When it runs on its timer with no admin, it is refused, so stuck customer emails may never go out. Needs a check on live.',
    impact_big: 'Check on live: queued emails may never send',
    steps: [
      step('⏰', 'App', 'Scheduled run (service account): refused', grab(O(r), /Service account: (HTTP \d+)/, '?'), 'warn', 'Allow the scheduled run'),
      step('📭', 'App', 'Email still waiting', `Record "${grab(O(r), /Record after both: "([^"]+)"/, '?')}"`, 'warn'),
      step('👤', 'Admin', 'Only an admin run sends it', `Due ${grab(O(r), /Admin: \{"due":(\d+)/, '?')}, sent ${grab(O(r), /Admin: \{"due":\d+,"sent":(\d+)/, '?')}`, 'info'),
    ],
  }),

  W18: (r) => ({
    headline: 'With a backlog of queued emails, the sweep sends the newest one first and leaves the oldest waiting.',
    impact_big: 'Oldest customer emails wait longest',
    steps: [
      step('📬', 'App', 'Two emails overdue: an old and a new one', '', 'info'),
      step('⚙️', 'App', 'Sweep sends the newest', `Sent: "${subj(r)}"`, st(r), 'Oldest goes first'),
      step('⏳', 'App', 'The old one still waits', `OLD now "${grab(O(r), /OLD now "([^"]+)"/, '?')}"`, st(r)),
    ],
  }),

  W19: (r) => ({
    headline: 'The delivery-status webhook refuses unsigned posts, but a later spam complaint flips "Delivered" to "Failed", and a 3-day-old replay is accepted.',
    impact_big: 'Email delivery status can be wrong',
    steps: [
      step('🚫', 'No login needed', 'Unsigned post: refused', grab(O(r), /Unsigned: (HTTP \d+)/, '?'), 'ok'),
      step('✅', 'App', 'Delivered', '"delivered"', 'ok'),
      step('⚠️', 'App', 'A complaint marks it failed', `→ "${grab(O(r), /Complained: HTTP \d+ -> "([^"]+)"/, '?')}"`, st(r), 'Stay Delivered'),
      step('🔁', 'Old Resend notice resent', 'A 3-day-old event is accepted', `→ "${grab(O(r), /replay: HTTP \d+ -> "([^"]+)"/, '?')}"`, st(r), 'Refuse old replays'),
    ],
  }),

  W21: (r) => ({
    headline: 'Home Depot sends a "shipped" update for a material order, with the right key, in the format the app is built to read. The app refuses it, so the order never shows as shipped.',
    impact_big: 'Material shipping updates from Home Depot are lost',
    steps: [
      step('🔑', 'No login, no HD key', 'No key or wrong key: refused', `${grab(O(r), /No key: (HTTP \d+)/, '?')} / ${grab(O(r), /Wrong key: (HTTP \d+)/, '?')}`, 'ok'),
      step('📨', 'Home Depot', 'Home Depot sends "SHIPPED" with the key', '', 'info'),
      step('⚙️', 'App', 'The app rejects the normal message', short(grab(O(r), /Right key: (HTTP \d+, reply Failure: "[^"]+")/, '?'), 100), st(r), 'Accept it and update the order'),
      step('❌', 'Result', 'Order unchanged', `Status "${grab(O(r), /status "([^"]+)"/, '?')}"`, st(r), 'SHIPPED, with the Home Depot order number'),
    ],
  }),

  W22: (r) => ({
    headline: 'Home Depot sends a customer survey questionnaire, with the right key, in the format the app is built to read. The app says it contains no questions, refuses it and stores nothing.',
    impact_big: 'Home Depot survey questions are lost',
    steps: [
      step('🔑', 'No login, wrong HD key', 'Wrong key: refused', grab(O(r), /Wrong key: (HTTP \d+)/, '?'), 'ok'),
      step('📨', 'Home Depot', 'Home Depot sends two survey questions', '', 'info'),
      step('⚙️', 'App', 'The app rejects the message', grab(O(r), /Right key: (HTTP \d+)/, '?'), st(r), 'Store both questions'),
      step('❌', 'Result', 'Nothing stored', `Questions stored: ${grab(O(r), /Survey questions stored: (\d+)/, '?')}`, st(r)),
    ],
  }),

  W23: (r) => ({
    headline: 'The feature that sends material orders to Home Depot (not used by any screen yet) needs no login once it is switched on, breaks the order when a customer name contains "&", and sends Home Depot’s secret key to whatever web address is set.',
    impact_big: hit(r) ? 'Once switched on, anyone on the internet could send orders to Home Depot in our name, no login needed' : 'Orders to Home Depot need a login',
    steps: [
      step('🌐', 'No login needed', 'Order sent with no login', `Status "${grab(O(r), /Active: HTTP \d+, status "([^"]+)"/, '?')}"`, st(r), 'Login or system required'),
      step('📄', 'App', 'Customer name goes in unescaped', short(grab(O(r), /customer (<CustomerName>[^<]+<\/CustomerName>)/, '?'), 80), st(r), 'Escape "&" and other characters'),
      step('🔑', 'App', 'Home Depot\'s key is attached', `Key in the request: ${grab(O(r), /HD_API_Key value: (\w+)/, '?') === 'true' ? 'yes' : 'no'}`, st(r, 'warn'), 'Credentials only for this endpoint'),
    ],
  }),

  W24: (r) => ({
    headline: `The PM approved a customer survey, but the job had no customer email. The send failed, yet the job was marked "${grab(O(r), /VOC status then "([^"]+)"/, '?')}". After the email was added, the retry said "already responded" and no survey was ever sent.`,
    impact_big: hit(r) ? 'Customer never gets the survey' : 'Retry sends the survey',
    steps: [
      step('👷', 'PM', 'The PM approves the survey', `${grab(O(r), /First: (HTTP \d+)/, '?')}: no customer email`, 'info'),
      step('⚙️', 'App', 'The job is marked approved anyway', `Status "${grab(O(r), /VOC status then "([^"]+)"/, '?')}"`, st(r), 'Leave it unchanged, or mark it failed'),
      step('📧', 'PM', 'The email is added; the PM approves again', `"${grab(O(r), /Retry: HTTP \d+ "([^"]+)"/, '?')}"`, st(r), 'Send the survey'),
      step('🔕', 'Customer', 'No survey', `Emails: ${grab(O(r), /Survey emails to the customer: (\d+)/, '?')}`, st(r)),
    ],
  }),

  W25: (r) => ({
    headline: `A note from Home Depot that contains special characters is changed on the way in: text meant to be shown as written ("&lt;b&gt;") becomes a real web-page formatting code ("<b>"). The app stores ${grab(O(r), /Notes = (".*")\.?$/, '?')}. Dormant until Home Depot messages are accepted (W12).`,
    impact_big: hit(r) ? 'Home Depot notes altered on arrival' : 'Notes stored as sent',
    steps: [
      step('📨', 'Home Depot', 'A message with a note containing special characters', 'The note should read: "Use code &lt;b&gt; here &amp; there"', 'info'),
      step('⚙️', 'App', 'The app un-escapes the note twice instead of once', 'Escaped text turns into a live "<b>" code', st(r, 'warn')),
      step('❌', 'Result', 'Stored note', short(grab(O(r), /Notes = (".*")\.?$/, '?'), 80), st(r), '"Use code &lt;b&gt; here &amp; there"'),
    ],
  }),

  W26: (r) => {
    const t = r?.table?.rows || [];
    const g = (k) => t.find((x) => String(x.sender).includes(k)) || {};
    return {
      headline: `With the emergency "stop all email" switch on, the general sender is held, but a support ticket email (${g('notifySupportRequest').sent ?? '?'}) and a customer survey (${g('processVocResponse').sent ?? '?'}) still go out.`,
      impact_big: hit(r) ? 'Customers still emailed during an email stop' : 'No email while the switch is on',
      steps: [
        step('🛑', 'Admin', 'An admin turns the email kill switch on', grab(O(r), /Arm: (HTTP \d+)/, '?'), 'info'),
        step('✋', 'App', 'General email: held', `HTTP ${g('sendEmail').status ?? '?'}, ${g('sendEmail').sent ?? '?'} sent`, 'ok'),
        step('📧', 'App', 'Support ticket email: sent anyway', `${g('notifySupportRequest').sent ?? '?'} email`, st(r), 'Hold it'),
        step('📧', 'Customer', 'Customer survey: sent anyway', short(subj(r, 1), 70), st(r), 'Hold it'),
      ],
    };
  },

  W27: (r) => ({
    headline: 'The emergency "stop all email" switch is saved as on, but the saved setting is cut short (as a half-finished save would leave it). The app cannot read it, assumes the switch is off, and emails the customer anyway.',
    impact_big: hit(r) ? 'An unreadable setting silently turns the kill switch off' : 'An unreadable setting counts as on',
    steps: [
      step('🛑', 'Admin', 'The switch is saved as on, but the setting is cut short', 'Simulated by the test', 'info'),
      step('⚙️', 'App', 'The app cannot read it and assumes off', '', st(r), 'Treat an unreadable switch as on'),
      step('📧', 'Customer', 'The email is sent', `${grab(O(r), /sendEmail: (HTTP \d+)/, '?')}, ${sent(r).length} email`, st(r), 'Refuse the send'),
    ],
  }),
};
