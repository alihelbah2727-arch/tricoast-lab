// Story strips for the Scheduling stage (S..). Recipient lists are shown as counts, never as addresses.
import { step, hit, st, grab, num, short, rows, sent } from './_lib.mjs';

const job = (r) => grab(r.observed, /\((Q-TEST-\d+)\)/, '') || grab(r.observed, /(Q-TEST-\d+)/, 'the job');
const nSent = (r) => sent(r).length;

export default {
  S01: (r) => {
    const to = rows(r)[0]?.user_email || grab(r.observed, /user_email "([^"]+)"/, '?');
    return {
      headline: `A sold job with deposit, signature and documents in place is marked ready, but the "ready to schedule" notice is addressed to "${to}" (a team name, not any staff member’s login), so no scheduler ever sees it in their bell.`,
      impact_big: 'Ready jobs wait: the scheduler is never told',
      steps: [
        step('✍️', 'Customer', 'Job sold: deposit paid, contract signed, photos in', job(r), 'ok'),
        step('⚙️', 'App', 'The app marks the job ready to schedule', `Ready: ${grab(r.observed, /is_ready = (\w+)/, '?') === 'true' ? 'yes' : 'no'}`, 'ok'),
        step('🔔', 'App', 'It posts a notice for the scheduling team', `Addressed to: "${to}"`, st(r), 'Address it to the scheduler(s) by their own login'),
        step('🗓️', 'Scheduler', hit(r) ? 'The scheduler\'s bell stays empty' : 'The scheduler sees the notice', hit(r) ? 'Only admin logins can read it' : '', st(r)),
      ],
    };
  },

  S02: (r) => {
    const miss = grab(r.observed, /missing = "([^"]+)"/, '?');
    return {
      headline: 'A job sold without deposit and signature is held back, and the rep is told exactly what is missing.',
      impact_big: hit(r) ? 'Unready job let through' : 'Works: unpaid jobs are held, rep told why',
      steps: [
        step('✍️', 'Rep', 'Job marked sold, no deposit, no signature', job(r), 'info'),
        step('⚙️', 'App', 'The app checks if it can be scheduled', `Missing: ${miss}`, hit(r) ? 'bad' : 'ok'),
        step('🔔', 'Rep', 'The rep gets a notice listing what is missing', short(grab(r.observed, /Notices: ([^:]+):/, '?'), 60), hit(r) ? 'bad' : 'ok'),
      ],
    };
  },

  S03: (r) => {
    const n = grab(r.observed, /(\d+) identical/, '?');
    return {
      headline: `On a job that is already ready, every photo added re-posts the same "ready to schedule" notice: ${n} identical notices for one job.`,
      impact_big: `${n} copies of the same notice: real alerts get buried`,
      steps: [
        step('✅', 'App', 'The job is already ready to schedule', job(r), 'ok'),
        step('📷', 'Rep', 'More photos are added to the job', 'Nothing about the job changes', 'info'),
        step('🔔', 'App', 'Each photo posts the notice again', `${n} identical notices`, st(r), 'Notify once; nothing new to say after the first'),
      ],
    };
  },

  S04: (r) => {
    const miss = grab(r.observed, /missing "([^"]+)"/, 'payment and signature');
    const nUsers = grab(r.observed, /Notified (\d+) eligible/, String(nSent(r)));
    return {
      headline: `The job is not ready (missing: ${miss}). Then the material list is completed, and a second automation marks it "ready for scheduling" anyway and tells ${nUsers} staff (schedulers, purchasing and admins).`,
      impact_big: 'Unpaid, unsigned job sent to scheduling',
      steps: [
        step('⚙️', 'App', 'The readiness check holds the job back', `Missing: ${miss}`, 'ok'),
        step('📦', 'Purchasing', 'Every material line gets a name, code and price', job(r), 'info'),
        step('⚙️', 'App', 'A second automation marks it ready, ignoring the deposit and signature', 'Ready for scheduling: yes', st(r), 'Stay not ready until the deposit is verified and the contract signed'),
        step('📧', 'App', `${nUsers} schedulers, purchasing and admins told "Ready for Scheduling"`, `${nSent(r)} emails, ${short(sent(r)[0]?.subject, 60)}`, st(r)),
      ],
    };
  },

  S05: (r) => {
    const n = grab(r.observed, /(\d+) recipient\(s\)/, String(nSent(r)));
    return {
      headline: `A photo taken at the site visit, before the job is even sold, emails ${n} schedulers and admins "Scope changed".`,
      impact_big: 'False "scope changed" alarms on unsold quotes',
      steps: [
        step('📷', 'Rep', 'The rep uploads a site-visit photo', `Quote status: ${grab(r.observed, /Quote status (\w+)/, '?')} (not sold)`, 'info'),
        step('⚙️', 'App', 'The app treats it as a change to a sold job\'s scope', short(grab(r.observed, /note "([^"]+)"/, ''), 80), st(r), 'Only flag scope changes on sold jobs'),
        step('📧', 'App', `${n} schedulers and admins get "Scope Changed"`, short(sent(r)[0]?.subject || '', 80), st(r)),
      ],
    };
  },

  S06: (r) => ({
    headline: 'The weekly warning about trades booked without a scope stops with "Unauthorized" when it runs on its own schedule with nobody signed in.',
    impact_big: 'Weekly safety alert may never run',
    steps: [
      step('⏰', 'App', 'The weekly alert starts on its timer', 'No one is signed in', 'info'),
      step('🔒', 'App', 'It refuses: "Unauthorized"', grab(r.observed, /HTTP \d+/, '?'), r.result === 'Not reproduced' ? 'ok' : 'bad', 'Scheduled runs should be allowed to run'),
      step('🗓️', 'Scheduler', 'No warning about the unsent Electrical scope', `Alerts created: ${grab(r.observed, /Alerts created: (\d+)/, '?')}`, r.result === 'Not reproduced' ? 'ok' : 'warn', 'Scheduling warned about the unsent scope'),
      step('🔎', 'Check', 'Needs a look at the live run history', 'Base44 may run it differently', 'info'),
    ],
  }),

  S07: (r) => {
    const alerts = grab(r.observed, /"alerts":(\d+)/, '?');
    const notes = grab(r.observed, /"notifications":(\d+)/, '?');
    return {
      headline: `The Plumbing scope of work had already been emailed to the plumber, but the weekly check still tells staff "Scope not sent for trade: Plumbing", next to the real warning for Electrical (${alerts} warnings instead of 1). False alarms like this every week teach staff to ignore it.`,
      impact_big: 'False alarms teach staff to ignore the real one',
      steps: [
        step('📤', 'Scheduler', 'Plumbing scope sent through the normal send queue', 'Logged as "sent", not "success"', 'info'),
        step('⚙️', 'App', 'The weekly alert only trusts "success"', `${alerts} alerts, ${notes} notices`, st(r), 'Count "sent" and "delivered" as sent'),
        step('🔔', 'Admins', 'Everyone is told Plumbing has no scope', short(rows(r)[0]?.message, 90), st(r)),
        step('⚡', 'App', 'The real missing scope (Electrical) is also reported', 'That part is right', 'ok'),
      ],
    };
  },

  S08: (r) => {
    const start = grab(r.observed, /starts ([A-Z][a-z]+ \d+, \d{4})/, '?');
    const by = grab(r.observed, /Order-by = ([^,]+, \d{4})/, '?');
    const day = grab(r.observed, /Order-by = [^,]+, \d{4}, a (\w+)/, '');
    return {
      headline: `The job starts ${start}. Purchasing is told to order materials by ${by}${day ? `, a ${day}` : ''}: always 3 calendar days before, weekends included.`,
      impact_big: day ? `Order deadline lands on a ${day}` : 'Order deadline ignores weekends',
      steps: [
        step('🗓️', 'Scheduler', 'The scheduler sets the job start date', start, 'ok'),
        step('⚙️', 'App', 'The app counts back 3 calendar days', `Order by ${by}${day ? ` (${day})` : ''}`, day && /Saturday|Sunday/.test(day) ? 'warn' : 'ok', 'Use the last working day before the start'),
        step('📧', 'Purchasing', 'Purchasing gets the email', short(sent(r)[0]?.subject, 90), 'ok'),
        step('👤', 'Owner', 'Owner decides: calendar days or working days?', 'The dates themselves are the right days', 'info'),
      ],
    };
  },

  S09: (r) => ({
    headline: 'The daily reminder emails the subcontractor once about a task due tomorrow, and does not repeat it the next run.',
    impact_big: hit(r) ? 'Reminder sent wrong' : 'Works: one reminder, no repeats',
    steps: [
      step('🔧', 'Subcontractor', 'A task ends tomorrow', rows(r)[0] ? `${rows(r)[0].name}, ends ${rows(r)[0].end_date}` : '', 'info'),
      step('⏰', 'App', 'Morning run: one reminder email', short(sent(r)[0]?.subject, 80), hit(r) ? 'bad' : 'ok'),
      step('⏰', 'App', 'Second run: nothing new sent', `Emails sent: ${grab(r.observed, /Run 2: \{"sent":(\d+)/, '?')}`, hit(r) ? 'bad' : 'ok'),
    ],
  }),

  S10: (r) => ({
    headline: 'The job is cancelled, but its crew task stays open, so the subcontractor still gets "please confirm you\'re on track".',
    impact_big: 'Crews chased for work on cancelled jobs',
    steps: [
      step('🚫', 'Customer', 'The job is cancelled', 'Its crew tasks stay open', 'info'),
      step('⏰', 'App', 'The daily reminder does not check if the job is cancelled', `Reminders sent: ${grab(r.observed, /"sent":(\d+)/, '?')}`, st(r), 'Skip tasks of cancelled jobs'),
      step('📧', 'Subcontractor', 'The tiler gets a reminder for a job that is off', short(sent(r)[0]?.subject, 80), st(r)),
    ],
  }),

  S11: (r) => {
    const pl = grab(r.observed, /Plumbing now ([\d-]+–[\d-]+)/, '?');
    const tile = grab(r.observed, /Tile ([\d-]+–[\d-]+)/, '?');
    return {
      headline: `The plumber moves their own task later (${pl}). Scheduling is alerted, but the tile task that depends on it stays at ${tile}, now before the plumbing is done.`,
      impact_big: 'Tiler booked before the plumbing is finished',
      steps: [
        step('🔧', 'Subcontractor', 'The plumber drags their task later', `Plumbing now ${pl}`, 'ok'),
        step('🔒', 'App', 'The plumber cannot move the tiler\'s task', 'That change was refused', 'ok'),
        step('🔔', 'App', 'Scheduling gets a reschedule alert', short(grab(r.observed, /Reschedule alerts: (.+)$/, ''), 80), 'ok'),
        step('🧱', 'App', 'The tile task is not moved or flagged', `Tile still ${tile}`, 'warn', 'Flag the tile task as now out of order'),
      ],
    };
  },

  S12: (r) => ({
    headline: 'When a rep’s time off is synced to lead routing, the app saves "on leave" and then crashes on a mistake in its own code. The HR screen ignores the error and shows success, so a sync that really failed would look fine too.',
    impact_big: hit(r) ? 'Leave is saved, but every sync errors and the error is hidden' : 'Works: leave synced without an error',
    steps: [
      step('🏖️', 'Admin', 'A rep’s vacation is synced to lead routing', rows(r)[0] ? `${rows(r)[0].leave_start_date} to ${rows(r)[0].leave_end_date}` : '', 'info'),
      step('💾', 'App', 'The rep is saved as on leave', `On leave: ${rows(r)[0]?.on_leave ? 'yes' : 'no'}`, rows(r)[0]?.on_leave ? 'ok' : 'bad'),
      step('💥', 'App', 'Then the app crashes on a misspelt name in its code', `Error: ${short(grab(r.observed, /"error":"([^"]+)"/, '?'), 70)}`, st(r), 'Finish without an error'),
      step('🙈', 'HR', 'The HR screen shows success anyway', 'It ignores any error from this step (from the screen’s code; the screen is not run here)', st(r, 'warn'), 'Show HR when the sync fails'),
    ],
  }),

  S13: (r) => ({
    headline: 'Scheduling changes are refused until the deposit is verified and the contract signed; an admin can override; only scheduling fields are saved.',
    impact_big: hit(r) ? 'The scheduling lock does not hold' : 'Works: no scheduling before deposit and signature',
    steps: [
      step('👷', 'Rep', 'A rep tries to set a start date on an unpaid job', short(grab(r.observed, /"(Scheduling locked[^"]*)"/, 'Refused'), 90), hit(r) ? 'bad' : 'ok'),
      step('🔑', 'Admin', 'An admin overrides the lock', `Start date set: ${grab(r.observed, /start date now ([\d-]+)/, '?')}`, 'ok'),
      step('🛡️', 'App', 'On a ready job, only the date is saved; price untouched', `Total ${grab(r.observed, /total (\d+)/, '?')}, status ${grab(r.observed, /status (\w+)\.?$/, '?')}`, hit(r) ? 'bad' : 'ok'),
    ],
  }),

  S14: (r) => {
    const start = grab(r.observed, /job now starts ([\d-]+)/, '?');
    return {
      headline: `A subcontractor's login rescheduled a customer's job to ${start}, changed its tile contractor and made themselves project manager. A purchasing login changed the delivery date too.`,
      impact_big: 'Any subcontractor can rebook any job',
      steps: [
        step('🔧', 'Subcontractor', 'A subcontractor changes another job\'s schedule', `Start ${start}; tile contractor "${grab(r.observed, /tile contractor "([^"]+)"/, '?')}"`, st(r), 'Only scheduling staff, managers and admins'),
        step('👤', 'Subcontractor', 'The subcontractor makes themselves PM', grab(r.observed, /project manager (\S+?)\.\s/, '?'), st(r)),
        step('📦', 'Purchasing', 'Purchasing changes the delivery date', `Delivery ${grab(r.observed, /delivery ([\d-]+)/, '?')}`, st(r, 'warn'), 'Only scheduling staff'),
        step('⚙️', 'App', 'The app has no role check here', `Allowed on the live rules too: subcontractor ${grab(r.observed, /subcontractor (yes|no)/, '?')}, purchasing ${grab(r.observed, /purchasing (yes|no)/, '?')}`, st(r)),
      ],
    };
  },

  S15: (r) => {
    const start = grab(r.observed, /Labour start date: ([A-Z][a-z]+ \d+, \d{4})/, '?');
    const po = grab(r.observed, /ordered by ([A-Z][a-z]+ \d+, \d{4}) \(3 days/, '?');
    const dlg = grab(r.observed, /Order materials by ([A-Z][a-z]+ \d+, \d{4}) \(2 days/, '?');
    return {
      headline: `Labour is booked for ${start}. Purchasing is told to order by ${po} (3 days before), while the booking screen tells the scheduler ${dlg} (2 days before).`,
      impact_big: 'Two different order deadlines for the same job',
      steps: [
        step('🗓️', 'Scheduler', 'The scheduler books the Labour start', start, 'ok'),
        step('🖥️', 'Scheduler', 'The booking screen says "order by"', `${dlg} (2 days before)`, st(r, 'warn'), 'One order date everyone agrees on'),
        step('📦', 'Purchasing', 'Purchasing is told a different date', `${po} (3 days before)`, st(r), 'A working day both screens show'),
        step('💳', 'Finance', 'Finance is asked to verify the 2nd payment', `${grab(r.observed, /HTTP 200, (\d+) notices/, '?')} notices in total`, 'ok'),
      ],
    };
  },

  S16: (r) => {
    const tot = grab(r.observed, /notices on the job after both: (\d+)/, '?');
    return {
      headline: `Saving the same Labour date twice sends every notice twice (${tot} notices on one job). Booking the Plumbing date tells nobody.`,
      impact_big: 'Repeats where nothing changed, silence where something did',
      steps: [
        step('🗓️', 'Scheduler', 'Labour date saved, then saved again unchanged', '', 'info'),
        step('🔔', 'App', 'All notices go out again', `${tot} notices; purchasing has ${grab(r.observed, /po1 has (\d+) identical/, '?')} identical ones`, st(r), 'One set of notices per date'),
        step('🔧', 'Scheduler', 'The Plumbing date is booked (no contractor assigned yet)', `Notices: ${grab(r.observed, /Plumbing: HTTP \d+, (\d+) notices/, '?')}`, st(r), 'Plumbing contractor or purchasing told'),
      ],
    };
  },

  S17: (r) => {
    const del = grab(r.observed, /customer delivery date \(([^)]+)\)/, '?');
    const orders = grab(r.observed, /Orders now: ([^.]+)\./, '?');
    return {
      headline: `The customer's delivery date (${del}) reaches purchasing with the start and order-by dates, and the job's material orders get the date.`,
      impact_big: hit(r) ? 'Delivery date not passed on' : 'Works: purchasing gets the delivery date',
      steps: [
        step('🗓️', 'Scheduler', 'The scheduler enters the customer\'s delivery date', del, 'info'),
        step('📧', 'Purchasing', 'Purchasing gets an email with all three dates', short(sent(r)[0]?.subject, 80), hit(r) ? 'bad' : 'ok'),
        step('📦', 'App', 'Material orders updated', orders, hit(r) ? 'bad' : 'ok'),
      ],
    };
  },

  S18: (r) => {
    const n = grab(r.observed, /Emails to po1: (\d+)/, String(nSent(r)));
    return {
      headline: `Re-saving the same delivery date in the scheduling grid emails purchasing again: ${n} identical emails.`,
      impact_big: 'Duplicate emails for a date that did not change',
      steps: [
        step('🗓️', 'Scheduler', 'Delivery date saved in the grid', '', 'info'),
        step('🗓️', 'Scheduler', 'Saved again, same date', 'Nothing changed', 'info'),
        step('📧', 'Purchasing', `Purchasing gets ${n} identical emails`, short(sent(r)[0]?.subject, 80), st(r), 'No new email when the date is the same'),
      ],
    };
  },

  S19: (r) => ({
    headline: `The Monday purchasing reminder lists only sold jobs with upcoming dates: ${grab(r.observed, /Jobs in the email: ([^.]+)\./, '?')}.`,
    impact_big: hit(r) ? 'Wrong jobs in the weekly reminder' : 'Works: the weekly list is right',
    steps: [
      step('⏰', 'App', 'Monday 9:00: the weekly reminder runs', '', 'info'),
      step('📋', 'App', 'It picks sold jobs with a delivery or start date ahead', grab(r.observed, /Jobs in the email: ([^.]+)\./, '?'), hit(r) ? 'bad' : 'ok'),
      step('📧', 'Purchasing', 'Purchasing and admins get the list', `${nSent(r)} emails; order-by shown: ${grab(r.observed, /shown: ([A-Z][a-z]+ \d+, \d{4})/, '?')}`, hit(r) ? 'bad' : 'ok'),
    ],
  }),

  S20: (r) => {
    const pos = grab(r.observed, /"orderNumbers":\[([^\]]+)\]/, '').replace(/"/g, '').replace(/,/g, ', ');
    return {
      headline: `A sales rep's login marked material orders as "arrived" and the app emailed the scheduling mailbox (${pos || 'two orders'}), including one that had arrived days before. No screen uses this feature, but anyone with a login to the app, whatever their role, can still call it.`,
      impact_big: 'Any logged-in user, any role, can mark materials arrived',
      steps: [
        step('👷', 'Rep', 'A sales rep calls "materials arrived"', 'Only a login is checked', st(r), 'Refuse: only purchasing or scheduling'),
        step('📦', 'App', 'The order is marked arrived today', short(grab(r.observed, /(PO-TEST-\d+ arrived date now [\d-]+)/, ''), 80), st(r)),
        step('📧', 'Scheduling', 'The scheduling mailbox is emailed', short(sent(r)[0]?.subject, 80), st(r)),
      ],
    };
  },

  S21: (r) => {
    const first = grab(r.observed, /First call: .*?options: (\S+)/, '?');
    const second = grab(r.observed, /Second call: .*?options: (\S+) \[(\w+)/, '?');
    const role2 = grab(r.observed, /Second call: .*?options: \S+ \[(\w+)/, '?');
    return {
      headline: `"Find best appointment" works without any login and, for an Ontario home, offers a BC rep (${first}). When no rep is free it offers a ${role2} staff member instead.`,
      impact_big: 'Site visits offered to out-of-province reps and office staff',
      steps: [
        step('🌐', 'No login needed', 'Anyone on the internet asks, with no login', `Answered, including the home's map location`, st(r), 'Refuse without a login'),
        step('🗺️', 'App', 'Ontario home, store rep busy: offers a BC rep', first, st(r), 'Only Ontario sales consultants'),
        step('🗺️', 'App', 'All reps away: offers office staff', `${second} (${role2})`, st(r), 'Say "no consultant free" clearly'),
      ],
    };
  },

  S22: (r) => ({
    headline: 'The appointment finder keeps a gap around booked visits, stops at 5 visits a day, and never offers weekends.',
    impact_big: hit(r) ? 'Clashing or weekend visits offered' : 'Works: no clashes, no overbooking, no weekends',
    steps: [
      step('🗓️', 'Rep', 'The rep has a visit booked in the morning', 'One-hour gap needed around it', 'info'),
      step('🗺️', 'App', 'Free times offered', short(grab(r.observed, /First call: rep1 options ([^;]+);/, '?'), 80), hit(r) ? 'bad' : 'ok'),
      step('🛑', 'App', 'Day full with 5 visits: next day offered', short(grab(r.observed, /Second call: rep1 options ([^.]+)\./, '?'), 60), hit(r) ? 'bad' : 'ok'),
      step('📅', 'App', 'No Saturday or Sunday', `Weekend options: ${grab(r.observed, /Weekend options in either call: (\d+)/, '?')}`, hit(r) ? 'bad' : 'ok'),
    ],
  }),

  S23: (r) => ({
    headline: 'When Outlook cannot be reached, the follow-up calendar shows no Outlook events at all, with no message saying why.',
    impact_big: 'Rep may think the day is free when it is not',
    steps: [
      step('🖥️', 'Rep', 'The rep opens the follow-up calendar', '', 'info'),
      step('📅', 'App', 'Outlook answers with an error', short(grab(r.observed, /rep1 calendar: (HTTP \d+ "[^"]+")/, '?'), 80), 'info'),
      step('⚙️', 'App', 'The screen turns the error into an empty list', 'No warning shown', 'warn', 'Tell the rep Outlook events could not be loaded'),
    ],
  }),

  S24: (r) => {
    const f = rows(r)[0] || {};
    return {
      headline: `An evening call in Toronto (${f.toronto || '?'}) shows on the next day (${f.filed || '?'}) in the follow-up calendar, and only ${grab(r.observed, /events returned: (\d+ of \d+)/, '?')} events are loaded.`,
      impact_big: 'Evening meetings on the wrong day; events missing',
      steps: [
        step('📅', 'Rep', 'A call is booked for the evening, Toronto time', `${f.title || 'Call'} on ${f.toronto || '?'}`, 'info'),
        step('⚙️', 'App', 'The app files it by world time, not Toronto time', `Shown on ${f.filed || '?'}`, st(r), `Show it on ${f.toronto || 'the Toronto date'}`),
        step('📚', 'App', 'Only the first page of events is loaded', `${grab(r.observed, /events returned: (\d+ of \d+)/, '?')} events`, st(r), 'Load every page'),
      ],
    };
  },

  S25: (r) => ({
    headline: `Two add-ons whose own first payment is not verified are marked "ready to schedule". The check looks at the parent job’s payment, or a single add-on flag, not each add-on’s own.`,
    impact_big: hit(r) ? 'Unpaid add-ons sent to scheduling' : 'Each add-on waits for its own payment',
    steps: [
      step('💳', 'Finance', 'The parent job’s deposit is verified', '', 'ok'),
      step('➕', 'Rep', 'Add-on 1 is sold, its own payment not verified', `Own payment verified: ${grab(r.observed, /payment records: verified (\w+)/, '?')}`, 'info'),
      step('⚙️', 'App', 'Add-on 1 is marked ready', `Ready: ${grab(r.observed, /A1: [^.]*scheduling_ready = (\w+)/, '?')}`, st(r), 'Missing: payment 1 verified'),
      step('➕', 'App', 'Add-on 2 (also unpaid) is marked ready too', `Ready: ${grab(r.observed, /A2: [^.]*scheduling_ready = (\w+)/, '?')}`, st(r), 'Missing: payment 1 verified'),
    ],
  }),

  S26: (r) => ({
    headline: `For a "3PC Bathroom" lead (a kind of bathroom job), "Find best appointment" does not recognise the store’s own Bathroom rep as the store’s rep, because "3PC Bathroom" and "Bathroom" are not the exact same words. The rep is offered only as a last resort (rule: ${grab(r.observed, /"3PC Bathroom" lead: rep1 rule (\w+)/, '?')}).`,
    impact_big: hit(r) ? 'Bathroom sub-types lose their store rep' : 'Sub-types match the store rep',
    steps: [
      step('🏬', 'App', 'The store’s rep takes Bathroom leads', '', 'info'),
      step('📇', 'Home Depot', '"Bathroom" lead: store rep ranked first', `Rule: ${grab(r.observed, /"Bathroom" lead: rep1 rule (\w+)/, '?')}`, 'ok'),
      step('❌', 'App', '"3PC Bathroom" lead: store rep only a fallback', `Rule: ${grab(r.observed, /"3PC Bathroom" lead: rep1 rule (\w+)/, '?')}`, st(r), '"3PC Bathroom" is a Bathroom lead: rank as store'),
    ],
  }),

  S27: (r) => {
    const x = rows(r)[0] || {};
    return {
      headline: 'An admin marked a rep on leave by hand in Rep Capacity. Another sales rep then ran the time-off sync for that colleague: it found no HR time-off request, cleared the leave, then showed an error. The rep on leave is back in line for new leads.',
      impact_big: hit(r) ? 'Rep on leave gets new leads' : 'Leave stays as set',
      steps: [
        step('🛠️', 'Admin', 'An admin marks a rep on leave by hand (no HR time-off request)', short(grab(r.steps?.[0], /\((\d{4}-\d\d-\d\d to \d{4}-\d\d-\d\d)\)/, ''), 40), 'info'),
        step('👤', 'Rep', 'Another sales rep runs the time-off sync for them', 'Not admin or HR', st(r, 'warn'), 'Refuse: only admins, HR or the employee’s own sync'),
        step('💥', 'App', 'The sync errors', `HTTP ${grab(r.observed, /HTTP (\d+)/, '?')}`, st(r, 'warn')),
        step('❌', 'Result', 'Leave wiped anyway', `On leave: ${x.on_leave ?? grab(r.observed, /on_leave = (\w+)/, '?')}, changed by the other rep`, st(r), 'The rep stays on leave'),
      ],
    };
  },

  S28: (r) => {
    const n = grab(r.observed, /(\d+ of \d+) runs failed/, '?');
    return {
      headline: `Each rough-material line saved (lumber, screws, valves) starts the "ready to schedule" re-check. Rough lines are not linked to a job, so the check fails every time (${n} runs failed), filling the automation’s history with errors.`,
      impact_big: hit(r) ? 'Error noise on every rough-material order' : 'Rough lines skipped quietly',
      steps: [
        step('🪵', 'PM', 'Rough materials are saved on an order', short(rows(r).map((x) => x.line).join(', '), 80), 'info'),
        step('⚙️', 'App', 'The readiness check runs for each line', 'Rough lines have no job link', st(r, 'warn'), 'Run only for finished-material lines with a job'),
        step('❌', 'Result', 'Each run fails', `${n}: HTTP ${(rows(r)[0] || {}).status ?? '?'}`, st(r)),
      ],
    };
  },
};
