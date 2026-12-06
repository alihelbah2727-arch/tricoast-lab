// Stage 9: Warranty & Support — security review findings (WX tests). Company-branded
// emails that a request with no login, or any login, can make the app send.
// Merged into the Warranty & Support stage (same key).

const F = (n) => `base44/functions/${n}/entry.ts`;
const PIN = F('notifyPinLockout');
const ONBOARD = F('sendOnboardingEmail');
const GATE = 'src/pages/PasscodeGate.jsx';

// ---- Small helpers for this file (not in the kit) ----

function snip(t, file, re, before, after, label) {
  const at = t.findLines(file, re)[0];
  if (!at) throw new Error(`code pattern ${re} not found in ${file}`);
  return t.codeAt(file, at - before, at + after, label);
}
const toList = (v) => (Array.isArray(v) ? v : v ? [v] : []);
/** Lab admin accounts (the owner's logins) survive resets; never show their addresses. */
const shown = (e) => (/@example\.(test|com)$/i.test(String(e)) ? e : '(a lab admin account)');
const short = (v, n = 400) => { const s = JSON.stringify(v); return s && s.length > n ? `${s.slice(0, n)}…` : s; };

/** These senders read RESEND_API_KEY at call time; set a lab placeholder around the call (live has the key). */
async function withResendKey(t, fn) {
  const env = t.platform.env;
  env.setSecret('RESEND_API_KEY', 'lab-placeholder-not-a-real-key');
  try { return await fn(); } finally { env.setSecret('RESEND_API_KEY', undefined); }
}

export default {
  key: 'after',
  cases: [
    // ------------------------------------------------------------------ WX01
    {
      id: 'WX01', area: 'Security', severity: 'High',
      title: 'Anyone on the internet who knows the app’s address, no login needed, can send every admin a fake "Security Alert: User Locked Out" email with their own links, as often as they like',
      plain: 'When a staff member types the wrong PIN too many times, the app emails every admin a red "Account Lockout Alert" from Tri Coast Renovations. The step that sends it has no login check and takes every detail (email, name, role, attempts) from the request, unescaped. Anyone on the internet who knows the app’s address, no login needed, can make it send admins a real company security email containing their own "unlock" link, as many times as they like.',
      why: 'Admins have the most power in the app (roles, all data). A genuine company security alert with a fake "Unlock account" button is a very believable phishing email aimed exactly at them. Repeated fake alerts also bury real lockouts.',
      see: 'Email Logs: several "Security Alert: User Locked Out – x@example.test" emails to every admin within seconds; the body has a clickable link to a site that is not Tri Coast’s.',
      impact: 'Targeted phishing of admin accounts using the company’s own sender, plus alert fatigue so real lockouts are ignored.',
      reproduce: [
        '(developer) Without signing in, call notifyPinLockout with {user_email: "x@example.test", user_name: "<a href=\\"https://marker.example.test/lab\\">LAB LINK</a>", failed_attempts: 5, locked_until: "2026-12-01T00:00:00Z"}.',
        'Repeat it two more times.',
        'Log in as admin, open Email Logs: three lockout alerts to each admin, with the LAB LINK inside.',
      ],
      register: [],
      async run(t) {
        const env = t.platform.env;
        await t.user('admin.lab@example.test', 'admin', { full_name: 'Lab Admin' });
        const admins = (await t.all('User')).filter((u) => u.role === 'admin' && u.email);
        const link = 'https://marker.example.test/lab';
        const payload = { user_email: 'x@example.test', user_name: `<a href="${link}">LAB LINK</a>`, user_role: 'admin', failed_attempts: 5, locked_until: '2026-12-01T00:00:00Z' };
        const iMark = env.integrationCalls('SendEmail').length;
        const answers = [];
        for (let i = 0; i < 3; i++) answers.push(await t.call('notifyPinLockout', payload));
        const mails = env.integrationCalls('SendEmail').slice(iMark).map((c) => ({ to: toList(c.args?.to), subject: c.args?.subject, from_name: c.args?.from_name, body: String(c.args?.body || '') }));
        const perAdmin = admins.map((a) => ({ admin: shown(a.email), emails: mails.filter((m) => m.to.includes(a.email)).length, subject: mails.find((m) => m.to.includes(a.email))?.subject || '—', link: mails.some((m) => m.to.includes(a.email) && m.body.includes(`href="${link}"`)) ? 'yes' : 'no' }));
        const ok = answers.every((a) => a.status === 200) && perAdmin.length && perAdmin.every((r) => r.emails === 3 && r.link === 'yes');
        return t.result({
          result: ok ? t.YES : t.NO,
          steps: [
            `The test database has ${admins.length} admin account(s), including admin.lab@example.test.`,
            `With no login, notifyPinLockout is called three times with a made-up locked-out user x@example.test whose "name" is a link to ${link} labelled "LAB LINK".`,
            'The emails the app tried to send are read (they are blocked in the lab).',
          ],
          expected: 'A request with no login is refused. The lockout alert is sent only by the server when a real lockout happens, once per lockout, with every value escaped (shown as text, not as a link).',
          observed: `Answers: ${answers.map((a) => `HTTP ${a.status} ${short(a.json)}`).join('; ')}. Emails sent: ${mails.length}, from "${mails[0]?.from_name || '—'}", subject "${mails[0]?.subject || '—'}". Per admin: ${perAdmin.map((r) => `${r.admin}: ${r.emails} email(s), clickable "LAB LINK" link to ${link}: ${r.link}`).join('; ')}.`,
          code: {
            says: 'No login check. Every field comes from the request. All admins are looked up with full access and each gets the alert. user_email goes into the subject, and email, name, role and attempts go into the HTML as they are, so a link in "name" becomes a real link. Nothing limits how often it can be sent.',
            excerpts: [
              t.codeAt(PIN, 4, 17, 'No caller check; admins looked up with full access'),
              snip(t, PIN, /const subject = `Security Alert/, 0, 0, 'Subject from the request'),
              snip(t, PIN, /<td style="padding:8px 12px;">\$\{user_email\}<\/td>/, 0, 1, 'Values put into the HTML unescaped'),
              snip(t, PIN, /await Promise\.all\(adminEmails\.map/, 0, 7, 'Sent to every admin as Tri Coast Renovations'),
              snip(t, GATE, /base44\.functions\.invoke\('notifyPinLockout'/, 0, 6, 'The PIN screen sends the details from the browser'),
            ],
          },
          table: { title: 'Fake lockout alerts per admin', columns: [['admin', 'Admin'], ['emails', 'Emails'], ['subject', 'Subject'], ['link', 'Planted link in body']], rows: perAdmin, highlight: ['emails', 'link'] },
          where: `${PIN}:7,14-17,33-46,57-64`,
          related: 'Security review V-C-02; related S2, S10, S20, NEW-LEFT-1.',
          note: 'Live check: the "pin_lockout" Notification Rule must not be switched off on live; if it is, admins get nothing, but the open request is still there. The lab calls the function with no login, as the internet reaches it on live.',
          evidence: { answers: answers.map((a) => a.json), emails: mails.length, sample_body_has_link: mails.some((m) => m.body.includes(`href="${link}"`)) },
        });
      },
    },

    // ------------------------------------------------------------------ WX02
    {
      id: 'WX02', area: 'Security', severity: 'Low',
      title: 'Anyone with a login to the app, whatever their role, including subcontractor accounts, can send a Tri Coast-branded email with any content to any address through the onboarding sender',
      plain: 'The subcontractor and HR onboarding screens send a welcome email through a step called sendOnboardingEmail. That step only checks that the caller is logged in. Any login, a subcontractor’s included, can send it any recipient, subject and HTML, and it goes out from the company’s sending address (noreply@tricoast-os.com) under the caller’s name.',
      why: 'It is one more way to send phishing from the company’s own mail domain, separate from the other email relays already reported; fixing those leaves this one open.',
      see: 'Email Logs: a "general" email "Onboarding email sent directly to …" to victim@example.test, sent by the subcontractor account.',
      impact: 'Phishing from Tri Coast’s own domain by any account holder, and a risk to the domain’s mail reputation (spam lists).',
      reproduce: [
        'Log in as a subcontractor account.',
        '(developer) Call sendOnboardingEmail with {to: "victim@example.test", subject: "LAB-MARKER", body: "<p>LAB-MARKER</p><a href=\\"https://marker.example.test/lab\\">LAB LINK</a>"}.',
        'Log in as admin, open Email Logs: the email went out; victim@example.test receives it from noreply@tricoast-os.com with the LAB LINK.',
      ],
      register: [],
      async run(t) {
        const env = t.platform.env;
        await t.user('sub.lab@example.test', 'subcontractor', { full_name: 'Example Plumbing Ltd' });
        const body = '<p>LAB-MARKER</p><a href="https://marker.example.test/lab">LAB LINK</a>';
        const fMark = env.fetchCalls(/api\.resend\.com\/emails/).length;
        const r = await withResendKey(t, () => t.callAs('sub.lab@example.test', 'sendOnboardingEmail', { to: 'victim@example.test', subject: 'LAB-MARKER', body }, 'subcontractor'));
        const anon = await withResendKey(t, () => t.call('sendOnboardingEmail', { to: 'victim@example.test', subject: 'LAB-MARKER', body }));
        const sends = env.fetchCalls(/api\.resend\.com\/emails/).slice(fMark).filter((c) => c.method === 'POST' && c.json);
        const s = sends[0]?.json || {};
        const logs = (await t.all('EmailLog')).filter((l) => l.subject === 'LAB-MARKER');
        const relayed = r.status === 200 && sends.length >= 1 && s.html === body && toList(s.to).includes('victim@example.test');
        return t.result({
          result: relayed ? t.YES : t.NO,
          steps: [
            'A subcontractor account sub.lab@example.test (name "Example Plumbing Ltd") exists.',
            'Signed in as that subcontractor, sendOnboardingEmail is called with recipient victim@example.test, subject "LAB-MARKER" and an HTML body with a link.',
            'The same request is sent with no login, for comparison.',
            'What the app handed to the mail provider (Resend, blocked in the lab) is read.',
          ],
          expected: 'Only HR or admin roles may send onboarding emails, and only the fixed onboarding template with the recipient’s name filled in (escaped), not any HTML.',
          observed: `As subcontractor: HTTP ${r.status} ${short(r.json)}. Handed to the mail provider: from "${s.from || '—'}", to ${toList(s.to).join(', ') || '—'}, cc ${toList(s.cc).join(', ') || 'none'}, subject "${s.subject || '—'}", HTML unchanged: ${s.html === body ? 'yes' : 'no'}. Email Log entries: ${logs.length}. With no login: HTTP ${anon.status} ${short(anon.json)} (the login check works).`,
          code: {
            says: 'The only check is that someone is logged in. to, subject and body come from the request; the body is sent as the email’s HTML unchanged, from "<caller’s name> <noreply@tricoast-os.com>". There is no role check and no limit.',
            excerpts: [
              t.codeAt(ONBOARD, 8, 16, 'Login only; any role'),
              t.codeAt(ONBOARD, 27, 34, 'Any recipient, subject and HTML, from the company address'),
            ],
          },
          where: `${ONBOARD}:9-33`,
          related: 'Security review V-D-07; related R11, S19, S5.',
          note: 'A request with no login is refused here (the lab answers 500 "You must be logged in"). The sender gets a copy (cc). If public sign-up is open on live (S21: new accounts get the sales-rep role), anyone who signs up has a login and can use this too.',
          evidence: { status: r.status, sent: { from: s.from, to: s.to, cc: s.cc, subject: s.subject, html_unchanged: s.html === body }, no_login_status: anon.status },
        });
      },
    },
  ],
};
