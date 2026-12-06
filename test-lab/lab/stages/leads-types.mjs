// Stage 1: Leads — lead type lists. The app keeps its list of lead types in several
// places (screens, keyword rules, the lead's data definition). These tests compare
// them and show what a real lead email saves when they disagree.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCode, codeMissing } from '../kit.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../repo');
const MAP = 'src/lib/leadTypeMap.js';
const MAPPER = 'base44/shared/leadTypeMapper.ts';
const LEAD_DEF = 'base44/entities/Lead.jsonc';
const QUOTE_DEF = 'base44/entities/Quote.jsonc';
const TPL_DEF = 'base44/entities/QuoteTemplate.jsonc';
const PARSE = 'base44/functions/parseOutlookLeadEmail/entry.ts';

// Reads go through the kit: a file or list that is gone is recorded as an out-of-date
// pointer ("code drift") instead of crashing the test or being read as "empty".
const read = (f) => readCode(f);
const jsonc = (f) => { const s = read(f); try { return JSON.parse(s.replace(/^\s*\/\/.*$/gm, '')); } catch { codeMissing(f, 'readable JSON'); return {}; } };
const enumOf = (f, prop) => { const p = jsonc(f).properties?.[prop]; const e = p?.enum || p?.items?.enum || null; if (!e) codeMissing(f, `list of values for ${prop}`); return e; };
/** The array literal assigned to `export const NAME = [ ... ];` in a JS file. */
function arrayOf(file, name) {
  const m = read(file).match(new RegExp(`export const ${name} = \\[([\\s\\S]*?)\\];`));
  if (!m) codeMissing(file, `export const ${name} = [...]`);
  return m ? [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]) : [];
}
/** Every lead type the keyword rules can give a lead email. */
const mapperOutputs = () => { const out = [...new Set([...read(MAPPER).matchAll(/lead_type: '([^']+)'/g)].map((x) => x[1]))]; if (!out.length) codeMissing(MAPPER, "lead_type: '...' rules"); return out; };
const lineOf = (t, file, re) => t.findLines(file, re)[0] || 1;
const yn = (b) => (b ? 'yes' : 'NO');

export default {
  key: 'leads',
  cases: [
    {
      id: 'L22', area: 'Lead types', severity: 'Medium',
      title: 'The app’s lists of lead types disagree: two types the app uses are missing from the lead’s allowed list',
      plain: 'The app keeps its lead types in several places: the list the screens use, the keyword rules that read Home Depot emails, and the lead’s data definition (the list of values a lead’s type is allowed to have). They should be the same list. They are not.',
      why: '“Tub to Shower Conversion” and “Renos for Realtors” are on the screens and in the keyword rules, so new leads get them, but the lead’s data definition does not allow them. If Base44 enforces that list, those leads cannot be saved.',
      see: 'Lead Automation → Intake Controls shows 12 lead types, including Tub to Shower Conversion and Renos for Realtors. The lead’s data definition (Base44 dashboard → Data → Lead → lead_type) allows only 10.',
      impact: 'Depending on Base44, every Tub to Shower and Renos for Realtors lead is either refused when it is saved (lost) or saved with a value its own definition does not allow (works, but untidy). Adding a new lead type later means changing four places, and missing one breaks it the same way.',
      reproduce: [
        '(developer) Open src/lib/leadTypeMap.js: LEAD_TYPES has 12 entries.',
        '(developer) Open base44/shared/leadTypeMapper.ts: the keyword rules can return “Tub to Shower Conversion” and “Renos for Realtors”.',
        '(developer) Open base44/entities/Lead.jsonc: lead_type allows only 10 values; those two are missing.',
      ],
      register: [],
      async run(t) {
        const screens = arrayOf(MAP, 'LEAD_TYPES');
        const rules = mapperOutputs();
        const leadDef = enumOf(LEAD_DEF, 'lead_type') || [];
        const all = [...new Set([...screens, ...rules, ...leadDef])];
        const rows = all.map((x) => ({ type: x, screens: yn(screens.includes(x)), rules: yn(rules.includes(x)), lead_def: yn(leadDef.includes(x)) }));
        const missing = all.filter((x) => (screens.includes(x) || rules.includes(x)) && !leadDef.includes(x));
        // Renovation types: the screens' list vs the data definitions that have a fixed list.
        const renoScreens = arrayOf(MAP, 'RENOVATION_TYPES');
        const renoDefs = { Lead: enumOf(LEAD_DEF, 'renovation_type') || [], Quote: enumOf(QUOTE_DEF, 'renovation_type') || [], 'Quote template': enumOf(TPL_DEF, 'renovation_type') || [] };
        const renoGaps = Object.entries(renoDefs).flatMap(([name, list]) => renoScreens.filter((x) => !list.includes(x)).map((x) => `${name} definition is missing renovation type “${x}”`));
        return t.result({
          result: missing.length || renoGaps.length ? t.YES : t.NO,
          steps: [
            'Read the lead-type list the screens use (src/lib/leadTypeMap.js, LEAD_TYPES).',
            'Read every lead type the keyword rules can give a Home Depot email (base44/shared/leadTypeMapper.ts).',
            'Read the values the lead’s data definition allows (base44/entities/Lead.jsonc, lead_type).',
            'Do the same for renovation types (the screens’ list vs the Lead, Quote and Quote template definitions).',
          ],
          expected: 'One list: every lead type the screens offer and the keyword rules hand out is also allowed by the lead’s data definition.',
          observed: `Screens: ${screens.length} lead types. Keyword rules: ${rules.length}. Lead data definition: ${leadDef.length}. Used by the app but not allowed by the lead definition: ${missing.length ? missing.map((x) => `“${x}”`).join(', ') : 'none'}. Renovation types: ${renoGaps.length ? renoGaps.join('; ') : 'all lists agree'}.`,
          code: {
            says: 'The screens and the keyword rules know 12 lead types; the lead’s data definition lists 10.',
            excerpts: [
              t.codeAt(MAP, lineOf(t, MAP, /export const LEAD_TYPES/), lineOf(t, MAP, /export const LEAD_TYPES/) + 13, 'The list the screens use'),
              t.codeAt(LEAD_DEF, lineOf(t, LEAD_DEF, /"lead_type": \{/), lineOf(t, LEAD_DEF, /"lead_type": \{/) + 16, 'The values a lead’s type is allowed to have'),
              t.codeAt(MAPPER, lineOf(t, MAPPER, /tub to shower/), lineOf(t, MAPPER, /renos for realtors/) + 2, 'The keyword rules hand out both types'),
            ],
          },
          table: { title: 'Where each lead type is listed', columns: [['type', 'Lead type'], ['screens', 'Screens'], ['rules', 'Keyword rules'], ['lead_def', 'Lead data definition']], rows, highlight: ['lead_def'] },
          where: `${LEAD_DEF}:${lineOf(t, LEAD_DEF, /"lead_type": \{/)} vs ${MAP}:${lineOf(t, MAP, /export const LEAD_TYPES/)}`,
          related: 'New. L23 shows what a real lead email saves.',
          evidence: { screens, rules, lead_definition: leadDef, missing, renovation_gaps: renoGaps },
        });
      },
    },
    {
      id: 'L23', area: 'Lead types', severity: 'Medium',
      title: 'Tub to Shower and Renos for Realtors leads are saved with a type their own definition does not allow',
      plain: 'Two Home Depot lead emails arrive: a Tub to Shower Conversion and a Renos for Realtors booking. Both types are switched on. The app gives each lead that type and saves it, although the lead’s data definition does not list either type.',
      why: 'The lab saves the leads because it does not check the allowed list. Whether the live system (Base44) refuses them is the open question: if it does, these leads are lost.',
      see: 'Leads page: two new leads, types “Tub to Shower Conversion” and “Renos for Realtors”. On live, search the Leads page for these types to see whether any exist.',
      impact: 'If Base44 enforces the allowed list, every Tub to Shower and Renos for Realtors lead from a Home Depot email fails to save and is lost, with no alert. If it does not, nothing breaks.',
      reproduce: [
        'In Lead Automation → Intake Controls, make sure Tub to Shower Conversion and Renos for Realtors are switched on.',
        '(developer) Send two lead emails to the lead mailbox: booking 701002301, service line “Tub to Shower Conversion”, TUB TYPE, l23.tub@example.test; booking 701002302, service line “Renos for Realtors”, REALTOR TYPE, l23.realtor@example.test.',
        'Wait for the 5-minute inbox check.',
        'On the live system, open Leads and search for each booking: a lead with that type means Base44 accepts it; no lead means it was refused.',
      ],
      register: [],
      async run(t) {
        const A = t.A;
        const leadDef = enumOf(LEAD_DEF, 'lead_type') || [];
        const sent = [
          { booking_id: '701002301', service_name: 'Tub to Shower Conversion', customer_name: 'TUB TYPE', email: 'l23.tub@example.test', phone: '+1(555)012-2301', address: '2301 TYPE ROAD' },
          { booking_id: '701002302', service_name: 'Renos for Realtors', customer_name: 'REALTOR TYPE', email: 'l23.realtor@example.test', phone: '+1(555)012-2302', address: '2302 TYPE ROAD' },
        ];
        const rows = [];
        for (const f of sent) {
          const { id } = A.deliver(f);
          const call = await A.parseEmail(id);
          const lead = (await A.leads()).find((l) => String(l.booking_id) === f.booking_id);
          rows.push({ booking: f.booking_id, service: f.service_name, outcome: A.verdictOf(call), lead_type: lead?.lead_type || '—', allowed: lead ? yn(leadDef.includes(lead.lead_type)) : '—' });
        }
        const outside = rows.filter((r) => r.lead_type !== '—' && r.allowed === 'NO');
        return t.result({
          result: outside.length ? t.LIVE : t.NO,
          steps: [
            'Both lead types are switched on in Lead Type Intake.',
            'A Tub to Shower Conversion lead email and a Renos for Realtors lead email arrive (fake customers).',
            'Each is read by the app as on live; the saved lead’s type is compared with the lead data definition’s allowed list.',
          ],
          expected: 'Every lead type the app hands out is on the lead’s allowed list, so the lead saves the same way in the lab and on live.',
          observed: `${rows.map((r) => `${r.service}: ${r.outcome}, saved lead type “${r.lead_type}”, on the allowed list: ${r.allowed}`).join('. ')}. The lab does not check the allowed list, so it saved them; Base44 may not.`,
          code: {
            says: 'The keyword rules give these leads a type the lead’s data definition does not list, and the lead is then created with it.',
            excerpts: [
              t.codeAt(MAPPER, lineOf(t, MAPPER, /tub to shower/), lineOf(t, MAPPER, /renos for realtors/) + 2, 'Keyword rules'),
              t.codeAt(PARSE, lineOf(t, PARSE, /Lead\.create\(leadData\)/) - 2, lineOf(t, PARSE, /Lead\.create\(leadData\)/) + 1, 'The lead is created with that type'),
            ],
          },
          table: { title: 'What each email saved', columns: [['booking', 'Booking'], ['service', 'Service line'], ['outcome', 'Outcome'], ['lead_type', 'Saved lead type'], ['allowed', 'On the allowed list']], rows, highlight: ['allowed'] },
          where: `${LEAD_DEF}:${lineOf(t, LEAD_DEF, /"lead_type": \{/)}`,
          related: 'New. Same root cause as L22.',
          note: 'Live check: search the live Leads page for lead type “Tub to Shower Conversion” or “Renos for Realtors”. If such leads exist, Base44 accepts them and this is only a tidy-up.',
          evidence: { rows, allowed: leadDef },
        });
      },
    },
  ],
};
