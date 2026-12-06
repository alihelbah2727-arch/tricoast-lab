// Issue hunt for the Home Depot lead-email step (parseOutlookLeadEmail and the
// 5-minute inbox poll), plus the two automations that fire on every new lead.
//
// Every scenario starts from an empty LOCAL test database with the standard test
// setup, uses invented data only, and records: what we did, what should happen,
// what happened, the evidence, and where in the code. Nothing reaches the live
// system: emails, AI phone calls and Outlook calls are blocked and logged.

import { MISS_VARIANTS } from './emails.mjs';
import { runMore } from './hunt-more.mjs';
import { runMore2, MORE2_CATALOG } from './hunt-more2.mjs';
import { attachFlow } from './flows/index.mjs';

const PARSE = 'base44/functions/parseOutlookLeadEmail/entry.ts';
const POLL = 'base44/functions/pollOutlookInboxForLeads/entry.ts';

const YES = 'Reproduced';
const NO = 'Not reproduced';
const CONFIRM = 'Behaviour to confirm';
const INFO = 'Observation';
const LIVE = 'Needs a live check';

// Plain-language list for the test page (order = display order).
// plain = what it means; why = why it matters; see = what to look for in the app;
// focus = which lead (by booking) and which columns to highlight.
export const LEAD_CATALOG = [
  { id: 'H01', area: 'Baseline', title: 'A normal Home Depot lead email',
    plain: 'The everyday case: Home Depot emails a bathroom lead, the app reads it and creates the lead.',
    why: 'Shows what "working correctly" looks like, to compare the other tests against.',
    see: 'One new lead, numbered 1001, assigned to Test Rep One, origin "Automated", one email to the rep.',
    impact: 'Every Home Depot job starts here. If this regressed, no email lead would reach a rep and every job from Home Depot would go unquoted. Here it works.',
    reproduce: [
      '(developer) Send this email to the lead mailbox: subject “New Lead - Booking ID No 701000001 - Bathroom Renovation Services”, service line “Bathroom Renovation Services”, store 7001 - TESTVILLE, customer PAT EXAMPLE, pat.example@example.test, +1(555)010-0101, 12 TEST STREET, TESTVILLE, ON.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'In the app at http://127.0.0.1:5173, open Leads and look for booking 701000001.',
      'Check: lead number 1001, assigned to Test Rep One, origin “Automated”; the rep got one “new lead” email.',
    ],
    register: [],
    focus: { booking: '701000001', fields: ['lead_number', 'assigned_to_name', 'created_by'] } },
  { id: 'H02', area: 'Leads lost', title: 'AI wrongly says "not a lead" and the lead disappears',
    plain: 'If the AI misreads a real lead email as "not a lead", the app throws it away. Nothing is saved and nobody is told. Here the AI’s wrong answer is simulated on a normal email; H23 shows which real emails make a real AI do it.',
    why: 'A real customer is lost and nobody can find out it happened.',
    see: 'No new lead in the Leads list. Nothing in the app shows the email ever arrived.',
    impact: 'A genuine Home Depot customer is never called and the whole job is never quoted. There is no record, alert or held email, so nobody can notice or recover it; only one server log line remains.',
    reproduce: [
      '(developer) In the Test Lab, script the AI to answer “not a lead” for the next email (scenario H02 does this).',
      '(developer) Send a normal lead email to the lead mailbox: booking 701000021, service line “Bathroom Renovation Services”, h02@example.test, +1(555)010-0221, 21 LOST LANE.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'In the app at http://127.0.0.1:5173, open Leads and search for 701000021: there is no lead, no alert and no held record.',
    ],
    register: [], severity: 'High' },
  { id: 'H23', area: 'Leads lost', title: 'Which real emails make a real AI say "not a lead"',
    plain: 'Eight realistic kinds of email that can land in the lead inbox (portal-link only, French, forwarded by a store, details in an attachment, reminders, reschedules, cancellations) are read by Claude Sonnet with the app’s exact instructions.',
    why: 'Shows how H02 really happens: most genuine leads are lost at the lead-type step (H03), and reschedules and cancellations vanish.',
    see: 'Which of the eight became leads. The result shows each email, what the AI received and what it answered.', sonnet: true,
    impact: 'Genuine leads in a different layout (French, forwarded, portal-only) are dropped, so those jobs are never quoted. Reschedules and cancellations for existing bookings are thrown away, so the rep turns up or calls on wrong information.',
    reproduce: [
      '(developer) Send each of the eight sample emails in lab/emails.mjs (MISS_VARIANTS) to the lead mailbox, e.g. subject “Nouveau client potentiel - No de réservation 701000303 - Rénovation de salle de bain” and “Booking ID No 701000308 - Cancellation”.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'In the app at http://127.0.0.1:5173, open Leads and search for bookings 701000301 to 701000308.',
      'Check which bookings have a lead; the French, portal-only and forwarded emails, and the reschedule and cancellation, leave no trace.',
    ],
    register: ['NEW-LEAD-1', 'NEW-LEAD-2'] },
  { id: 'H03', area: 'Leads lost', title: 'Home Depot uses a service name the app doesn’t know',
    plain: 'The app works out the lead type from English keywords in the service name. A service like "Window Covering Installation" has no keyword, so the lead is thrown away.',
    why: 'A new or renamed Home Depot service silently stops all those leads.',
    see: 'No new lead, no alert.',
    impact: 'Every lead for that service is lost with no trace, so those jobs are never quoted. Nobody finds out until Home Depot asks why the customers were never called.',
    reproduce: [
      '(developer) Send this email to the lead mailbox: subject “New Lead - Booking ID No 701000031 - Window Covering Installation”, service line “Window Covering Installation”, h03@example.test, +1(555)010-0231, 31 BLIND STREET.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'In the app at http://127.0.0.1:5173, open Leads and search for 701000031: no lead, no alert, nothing held.',
    ],
    register: ['NEW-LEAD-1'] },
  { id: 'H04', area: 'Leads lost', title: 'Lead type switched off: the lead is dropped, not held',
    plain: 'When a lead type (e.g. Kitchen) is switched off in Lead Type Intake, its leads are thrown away instead of being kept on hold, although the app’s own log message says "holding lead out of intake".',
    why: 'Switching the type back on more than an hour later does not bring those customers back.',
    see: 'No lead. Nothing is waiting to be released.',
    impact: 'Pausing a lead type for a busy week permanently loses every customer who booked in that time. Once the email is older than the poll’s 60-minute window it is never read again.',
    reproduce: [
      'In the app at http://127.0.0.1:5173, open Lead Type Intake and switch Kitchen off.',
      '(developer) Send this email to the lead mailbox: subject “New Lead - Booking ID No 701000041 - Kitchen Renovation Services”, service line “Kitchen Renovation Services”, h04@example.test, 41 PAUSED ROAD.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'Open Leads: there is no lead for 701000041 and nothing on hold.',
      'Switch Kitchen back on and wait over an hour: the lead never appears.',
    ],
    register: [], severity: 'High' },
  { id: 'H17', area: 'Leads lost', title: 'Returning customer books a second job at the same store',
    plain: 'Checks that a second booking (kitchen) from the same customer is not mistaken for a duplicate of their first (bathroom).',
    why: 'Repeat customers are valuable; losing their second job would hurt.',
    see: 'Two leads for GALE RETURNING (701000171 and 701000172); the second is marked as the same client and stays with Test Rep One. This one works correctly.',
    impact: 'If this regressed, a repeat customer’s second job would be dropped as a duplicate and never quoted. Here it works: both bookings become leads.',
    reproduce: [
      '(developer) Send a bathroom lead email to the lead mailbox: booking 701000171, service line “Bathroom Renovation Services”, GALE RETURNING, h17@example.test, +1(555)010-0371, 171 AGAIN ROAD.',
      '(developer) Then send a second one for the same customer: booking 701000172, service line “Kitchen Renovation Services”.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'In the app at http://127.0.0.1:5173, open Leads: GALE RETURNING has two leads (701000171 and 701000172).',
    ],
    register: [],
    focus: { booking: '701000172', fields: ['booking_id'] } },
  { id: 'H24', area: 'Leads lost', title: '16 real-sounding service names: which ones the app drops or files wrong',
    plain: 'The app decides the lead type from a short list of English keywords, checked in a fixed order. This sends 16 believable Home Depot service names through and shows what each becomes.',
    why: 'A name with no keyword is dropped. A name with two keywords is filed under whichever comes first (e.g. "Bathroom Tile" becomes Tiles), which changes the rep, the intake switch and the reports.',
    see: 'The leads that were created and their Lead Type. Compare with the table in the result.',
    impact: 'Leads such as “Walk-in Tub Installation” or “Shower Door Installation” are lost, so those jobs are never quoted. Mis-filed leads go to the wrong rep, are blocked by the wrong intake switch and skew the lead-type reports.',
    reproduce: [
      '(developer) Send 16 lead emails to the lead mailbox, bookings 701002401 to 701002416, each with one service line from lab/hunt-more.mjs SERVICE_NAMES (e.g. “Walk-in Tub Installation”, “Bathroom Tile Installation”, “Vanity Supply & Install”).',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'In the app at http://127.0.0.1:5173, open Leads and search for SERVICE TEST.',
      'Compare each lead’s Lead Type with the service name: some bookings have no lead, some are filed under the wrong type.',
    ],
    register: ['NEW-LEAD-1'],
    focus: { fields: ['project_type', 'lead_type', 'assigned_to_name'] } },
  { id: 'H31', area: 'Leads lost', title: 'Kitchen saved twice: switching it on does not work',
    plain: 'Lead Type Intake should hold one on/off setting per lead type. If Kitchen gets saved twice (two admins switching it at the same moment each save a new one), the screen and the app both follow the copy that was changed longest ago. Clicking the switch changes that copy, and the other copy then takes over, so the click has no effect.',
    why: 'The admin turns Kitchen back on and sees “Intake resumed”, but the other Kitchen copy is still off, so kitchen leads keep being dropped.',
    see: 'Lead Automation → Lead Type Intake: Kitchen flips back to off after you switch it on, and there is no lead for booking 701000311.',
    impact: 'Kitchen leads keep being dropped with no trace even though the admin switched Kitchen on and was told it worked. The admin has to click it a second time without knowing why.',
    reproduce: [
      '(developer) In Lead Type Intake data, save two Kitchen settings with no store number, both off.',
      'In the app at http://127.0.0.1:5173, open Lead Automation → Lead Type Intake and switch Kitchen ON. Note the “Intake resumed” message, then that Kitchen shows off again.',
      '(developer) Send this email to the lead mailbox: booking 701000311, service line “Kitchen Renovation Services”, KIT SWITCH, h31@example.test, 311 TOGGLE ROAD.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'Open Leads: there is no lead for 701000311.',
    ],
    register: [], severity: 'Medium' },
  { id: 'H33', area: 'Leads lost', title: 'Customer replies with new information: the reply is thrown away',
    plain: 'A customer replies to the thread with a new request (a kitchen) and a new phone number. The app sees a recent lead with the same email, calls it a duplicate and discards the message.',
    why: 'The rep never hears about the extra job or the new phone number.',
    see: 'One lead only, still with the old phone number, no note about the kitchen.',
    impact: 'The rep keeps calling a phone that no longer works and never quotes the extra kitchen job the customer asked for.',
    reproduce: [
      '(developer) Send a normal lead email to the lead mailbox: booking 701000331, QUINN REPLY, h33@example.test, +1(555)012-3301, 331 THREAD ROAD.',
      'Wait for the 5-minute inbox check; the lead appears.',
      '(developer) Send a reply from h33@example.test, subject “RE: Your bathroom renovation”, saying they also want a kitchen quote and their new cell is 555-012-3309.',
      'Wait for the next inbox check.',
      'In the app at http://127.0.0.1:5173, open the lead for 701000331: phone is still +1(555)012-3301 and there is no note about the kitchen.',
    ],
    register: [], severity: 'Medium',
    focus: { booking: '701000331', fields: ['phone', 'notes'] } },
  { id: 'H05', area: 'Wrong details saved', title: 'AI mixes up the Booking ID and the Order Number',
    plain: 'If the AI swaps the two numbers, the lead is saved under the order number. Nothing checks that the booking ID looks right.',
    why: 'Duplicate checks and Home Depot matching use the wrong number from then on.',
    see: 'PAT EXAMPLE’s Booking # is 618000051 (the order number) instead of 701000051.',
    focus: { booking: '618000051', fields: ['booking_id'] },
    impact: 'The lead is filed under the wrong booking, so later Home Depot emails about the real booking are not matched and create a second lead, and reconciling with Home Depot’s records fails.',
    reproduce: [
      '(developer) In the Test Lab, script the AI to swap the booking and order numbers (scenario H05 does this).',
      '(developer) Send this email to the lead mailbox: booking 701000051, Order Number 618000051, h05@example.test, 51 SWAP STREET.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'In the app at http://127.0.0.1:5173, open Leads: the lead’s Booking # is 618000051, not 701000051.',
    ],
    register: [], severity: 'Medium' },
  { id: 'H06', area: 'Wrong details saved', title: 'Order Number is read, then thrown away',
    plain: 'The AI reads the Order Number correctly, but the app does not save it: a lead has no place to store an order number.',
    why: 'A later Home Depot email that quotes only the order number is not matched and creates a second lead.',
    see: 'The lead has no order number anywhere, although the email had one.',
    impact: 'Follow-up Home Depot emails quoting only the order number create duplicate leads, so two reps may call the same customer and the job is counted twice.',
    reproduce: [
      '(developer) Send this email to the lead mailbox: booking 701000061, Order Number 618000061, h06@example.test, 61 ORDER AVENUE.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'In the app at http://127.0.0.1:5173, open the lead for 701000061: 618000061 appears nowhere on it.',
    ],
    register: ['NEW-INT-1'] },
  { id: 'H16', area: 'Wrong details saved', title: 'Long email: details cut off before the AI sees them',
    plain: 'The app only sends the first 3,000 characters of an email to the AI. A long confidentiality notice at the top pushes the customer details past that point.',
    why: 'The AI never sees the name, phone or address.',
    see: 'The result lists exactly which details the AI never received.',
    impact: 'The lead is created without the customer’s phone or address and named after the Home Depot sender (H22 shows this with a real AI), so the rep cannot reach the customer. Any Home Depot layout change that adds text at the top would do this to every lead.',
    reproduce: [
      '(developer) Send a lead email to the lead mailbox with a long notice at the top (“IMPORTANT NOTICE: This message … confidential …” repeated 30 times) before the details: booking 701000161, h16@example.test, 161 LONG STREET.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'In the app at http://127.0.0.1:5173, open Leads and look for 701000161: customer name, phone, email and address are blank or wrong.',
    ],
    register: [], severity: 'Medium' },
  { id: 'H22', area: 'Wrong details saved', title: 'Same long email with the real AI: a lead with no customer details',
    plain: 'The H16 email read by a real AI (Claude Sonnet). The lead is created, but the AI never saw the customer’s details, so it has no phone or address, and the app fills the name and email with the Home Depot sender’s (as in H26).',
    why: 'A rep gets a lead with nobody to call. With no province either, it can go to a rep in any province (as in H15).',
    see: 'The lead for 701000221 is named after the Home Depot sender, has no phone, no address and no region, and is assigned to Test Rep BC.', sonnet: true,
    focus: { booking: '701000221', fields: ['customer_name'] },
    impact: 'The rep has nobody to call, so the job is effectively lost even though a lead exists.',
    reproduce: [
      '(developer) Send the H16 long email to the lead mailbox with booking 701000221, h22@example.test, 221 LONG ROAD.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'In the app at http://127.0.0.1:5173, open Leads and look for 701000221: the customer is named after the Home Depot sender, and phone, address and region are blank.',
    ],
    register: [], severity: 'Medium' },
  { id: 'H26', area: 'Wrong details saved', title: 'Missing customer email or name is filled with Home Depot’s',
    plain: 'When the lead email has no customer email, the app saves the sender’s address (Home Depot’s) as the customer’s email. When the name is missing, the customer is named after the sender.',
    why: 'Quotes, reminders and contracts for that customer would be emailed to Home Depot, and the other lead shows Home Depot’s sender name as the customer.',
    see: 'Two leads: one whose email is the Home Depot sender address, one named after the sender.',
    focus: { fields: ['customer_name', 'email'] },
    impact: 'The customer never gets their quote or contract, and their personal and pricing details are sent to Home Depot’s mailbox instead (a privacy breach). The customer may also be emailed under the wrong name.',
    reproduce: [
      '(developer) Send a lead email to the lead mailbox with an empty Email line: booking 701000261, ELLIS NOMAIL, +1(555)012-2601, 261 BLANK ROAD.',
      '(developer) Send a second one with an empty Customer Name line: booking 701000262, h26.noname@example.test, 262 NAMELESS ROAD.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'In the app at http://127.0.0.1:5173, open Leads: lead 701000261 has the Home Depot sender address as its email; lead 701000262 is named after the sender.',
    ],
    register: [], severity: 'High' },
  { id: 'H27', area: 'Wrong details saved', title: 'The word "measure" plus a phone number replaces the Booking ID',
    plain: 'The app treats "measure" followed by any 6+ digit number, anywhere in the email, as the booking number. A customer note like "book the measure 5550110271 is my cell" turns the phone number into the Booking ID.',
    why: 'The lead is filed under the wrong booking. When Home Depot emails about the real booking again, it is not recognised.',
    see: 'Lead with Booking ID 5550110271 (the phone number). The real booking 701000271 is not saved anywhere, and Home Depot’s reminder for it creates a second lead.',
    focus: { booking: '5550110271', fields: ['booking_id', 'order_number'] },
    impact: 'The real booking number is lost, Home Depot reminders create duplicate leads, and matching the job against Home Depot’s records fails.',
    reproduce: [
      '(developer) Send a lead email to the lead mailbox: booking 701000271, MORGAN MEASURE, h27@example.test, with Customer Comments “Please call to book the measure 5550110271 is my cell, after 5pm works best.”',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'In the app at http://127.0.0.1:5173, open Leads: the lead’s Booking ID is 5550110271.',
      '(developer) Send “Reminder: Booking ID No 701000271 not yet contacted” for the same customer and wait for the next check: a second lead appears.',
    ],
    register: [], severity: 'Medium' },
  { id: 'H29', area: 'Wrong details saved', title: 'AI writes the word "null" or "N/A": saved as if it were real',
    plain: 'AIs sometimes answer the text "null" or "N/A" instead of leaving a field empty. The app only cleans this up for the service fields, so the rest is saved as the words.',
    why: 'Leads with phone "null", email "n/a" and booking "N/A" look filled in, so nobody notices the details are missing.',
    see: 'A lead whose phone, email, city and booking show the words null / n/a.',
    focus: { booking: 'N/A', fields: ['phone', 'email', 'city', 'postal_code', 'booking_id'] },
    impact: 'Reps cannot call or email the customer, and because the fields look filled in, nobody notices the details are missing. Home Depot’s later emails about the real booking will not match booking "N/A".',
    reproduce: [
      '(developer) In the Test Lab, script the AI to answer phone "null", email "N/A", city "null", postal code "n/a", booking "N/A" (scenario H29 does this).',
      '(developer) Send a lead email to the lead mailbox: booking 701000291, NOEL NULL, h29@example.test, 291 VOID ROAD.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'In the app at http://127.0.0.1:5173, open Leads and find NOEL NULL: phone, email, city and booking show the words null / N/A.',
    ],
    register: [], severity: 'Medium' },
  { id: 'H32', area: 'Wrong details saved', title: 'Home Depot’s logo and tracking image saved as project photos',
    plain: 'The app saves every picture link in the email as a customer project photo. A logo or an invisible tracking image in Home Depot’s email becomes a "photo" on the lead.',
    why: 'Reps see fake project photos; real photos are mixed in with logos.',
    see: 'Open the lead for 701000321: next to “Project Photos” are links “Photo 1” and “Photo 2”, which open the Home Depot logo and the tracking image.',
    focus: { booking: '701000321', fields: ['project_photo_urls'] },
    impact: 'Reps waste time on fake photos and may miss real ones. Opening the tracking image tells the sender the lead was viewed.',
    reproduce: [
      '(developer) Send a lead email to the lead mailbox (booking 701000321, PIXEL PHOTO, h32@example.test) whose HTML has a logo image at the top (homedepot.ca/static/images/hd-logo.png) and a 1x1 tracking image at the bottom.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'In the app at http://127.0.0.1:5173, open the lead for 701000321: its project photos include the logo and the tracking image.',
    ],
    register: [], severity: 'Low' },
  { id: 'H07', area: 'Lead numbers', title: 'Two emails at the same moment get the same lead number',
    plain: 'Lead numbers are worked out as "highest so far + 1". Two leads created together both get the same number.',
    why: 'Two different customers share one lead number.',
    see: 'Two leads both numbered 1001.', focus: { fields: ['lead_number'] },
    impact: 'Staff and Home Depot refer to the wrong customer by lead number; quotes, calls and notes get attached to the wrong person.',
    reproduce: [
      '(developer) Send two lead emails to the lead mailbox at the same moment: booking 701000071 (ALEX FIRST, h07a@example.test) and 701000072 (BLAKE SECOND, h07b@example.test).',
      'Wait for the 5-minute inbox check (both are read in the same pass, or one by the Outlook alert and one by the poll).',
      'In the app at http://127.0.0.1:5173, open Leads: both leads show lead number 1001.',
    ],
    register: ['D11'] },
  { id: 'H08', area: 'Lead numbers', title: 'One odd lead number makes every new number jump',
    plain: 'If any lead has a 9-digit number (like a booking ID), every new lead continues from there.',
    why: 'Lead numbers and booking IDs look alike and get confused. The live system already shows this.',
    see: 'New lead numbered 701999999, next to an old lead numbered 701999998.',
    focus: { booking: '701000081', fields: ['lead_number'] },
    impact: 'Staff mix up lead numbers and Home Depot booking IDs, so the wrong lead is opened or a booking is matched to the wrong customer.',
    reproduce: [
      'In the app at http://127.0.0.1:5173, create or import a lead with lead number 701999998 (customer OLD RECORD, status Lost).',
      '(developer) Send a normal lead email to the lead mailbox: booking 701000081, h08@example.test, 81 JUMP STREET.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'Open Leads: the new lead is numbered 701999999.',
    ],
    register: ['D11'] },
  { id: 'H09', area: 'Read too many times', title: 'One email is read by the AI 12 times',
    plain: 'The inbox is checked every 5 minutes, but each check looks back a whole hour, and nothing remembers which emails were done. So every email goes through the AI about 12 times.',
    why: 'The customer’s details are sent to the AI 12 times, at 12 times the cost and 12 chances of a different answer.',
    see: 'One lead in the app, but the result shows 12 AI calls.',
    impact: 'AI cost for leads is about 12 times what it should be, customer personal data goes to the AI vendor 12 times, and any pass where the AI answers differently can create a duplicate lead.',
    reproduce: [
      '(developer) Send a normal lead email to the lead mailbox: booking 701000091, h09@example.test, 91 POLL ROAD.',
      'Let the 5-minute inbox check run for an hour (12 checks).',
      '(developer) Count the AI extraction calls for that email in the function logs: about 12.',
      'In the app at http://127.0.0.1:5173, open Leads: only one lead for 701000091.',
    ],
    register: ['D10', 'AI-P1'] },
  { id: 'H10', area: 'Read too many times', title: 'A switched-off lead type is read 12 times and dropped 12 times',
    plain: 'H04 and H09 together: the same email is read again and again, and thrown away each time.',
    why: 'AI cost and personal data sent out, with nothing to show for it.',
    see: 'No lead; 12 AI calls in the result.',
    impact: 'The business pays for 12 AI reads of a lead it then loses, and sends the customer’s details to the AI vendor 12 times for nothing.',
    reproduce: [
      'In the app at http://127.0.0.1:5173, open Lead Type Intake and switch Kitchen off.',
      '(developer) Send this email to the lead mailbox: booking 701000101, service line “Kitchen Renovation Services”, h10@example.test, 101 PAUSED AVENUE.',
      'Let the 5-minute inbox check run for an hour (12 checks).',
      '(developer) Count the AI calls for that email in the function logs: about 12. Leads shows nothing for 701000101.',
    ],
    register: ['D10', 'AI-P1'] },
  { id: 'H11', area: 'Wrong rep', title: 'Shared phone number: a BC customer gets the Ontario rep',
    plain: 'Two different customers share a phone number. The app treats them as the same client and gives the BC customer the Ontario customer’s rep.',
    why: 'The lead goes to a rep in the wrong province.',
    see: 'DREW PACIFIC (BC, store 7002) assigned to Test Rep One (Ontario) instead of Test Rep BC.',
    focus: { booking: '701000112', fields: ['assigned_to_name', 'region'] },
    impact: 'The BC customer waits for a call from an Ontario rep who cannot do the job, so the lead is likely lost; the two customers’ records are also tied together.',
    reproduce: [
      '(developer) Send a lead email to the lead mailbox: booking 701000111, CASEY ONTARIO, h11a@example.test, +1(555)010-0311, store 7001, ON.',
      '(developer) Send a second one: booking 701000112, DREW PACIFIC, h11b@example.test, same phone +1(555)010-0311, 112 OCEAN DRIVE, TESTBURG, BC, store 7002.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'In the app at http://127.0.0.1:5173, open the lead for 701000112: assigned to Test Rep One (Ontario), with a “DUPLICATE CLIENT” note naming CASEY ONTARIO.',
    ],
    register: [], severity: 'Medium' },
  { id: 'H15', area: 'Wrong rep', title: 'No province in the address: given to any rep',
    plain: 'When the email has no province and the store is not set up in the app, the lead goes to a rep picked from the whole company (the one with the fewest open leads), in any province.',
    why: 'An Ontario customer can end up with a BC rep, with no warning.',
    see: 'A lead with blank region, assigned to Test Rep BC.',
    focus: { booking: '701000151', fields: ['region', 'assigned_to_name'] },
    impact: 'The lead goes to a rep in another province who cannot do the job, and nobody is warned, so the customer may never be called.',
    reproduce: [
      '(developer) Send a lead email to the lead mailbox with no province or postal code and store 7999 - UNKNOWN: booking 701000151, h15@example.test, 151 NOPROV STREET.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'In the app at http://127.0.0.1:5173, open the lead for 701000151: region blank, assigned to Test Rep BC.',
    ],
    register: [], severity: 'Medium' },
  { id: 'H12', area: 'Wrong rep', title: 'Different person, same address: linked as the same client',
    plain: 'A new person at an address the app already knows is linked to the earlier customer and kept with their rep.',
    why: 'Could be right (a spouse) or wrong (a new owner). The owner needs to decide the rule.',
    see: 'FRANKIE NEWOWNER marked as a duplicate of EVAN OWNER.',
    focus: { booking: '701000122', fields: ['notes', 'assigned_to_name'] },
    impact: 'If the house was sold, the new owner’s lead goes to the old owner’s rep and their records are tied to the old owner’s; the note also shows one customer’s name on another’s lead.',
    reproduce: [
      '(developer) Send a lead email to the lead mailbox: booking 701000121, EVAN OWNER, h12a@example.test, +1(555)010-0321, 121 SHARED STREET.',
      '(developer) Send a second one: booking 701000122, FRANKIE NEWOWNER, h12b@example.test, +1(555)010-0322, same address 121 SHARED STREET.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'In the app at http://127.0.0.1:5173, open the lead for 701000122: a “DUPLICATE CLIENT” note links it to EVAN OWNER and it is kept with the same rep.',
    ],
    register: [], severity: 'Low' },
  { id: 'H14', area: 'Wrong rep', title: 'Lead from a store that isn’t set up in the app',
    plain: 'Checks who gets a lead from a store number (7999) that is not in the Store Catalog.',
    why: 'New stores should not quietly send leads to a random rep.',
    see: 'The lead from store 7999 is assigned to Test Rep One, an Ontario rep who takes that lead type. Nobody else is emailed.',
    focus: { booking: '701000141', fields: ['store_number', 'assigned_to_name'] },
    impact: 'Leads from a newly opened store still reach a rep in the right province. But no admin is told a new store is sending leads, so nobody knows to set it up.',
    reproduce: [
      '(developer) Send a lead email to the lead mailbox from store 7999 - UNKNOWN: booking 701000141, h14@example.test, 141 NOWHERE ROAD, ON.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'In the app at http://127.0.0.1:5173, open the lead for 701000141 and check who it is assigned to (an Ontario rep) and that the rep was emailed.',
    ],
    register: [] },
  { id: 'H28', area: 'Wrong rep', title: 'Repeat customer routing to a Sales Manager never happens',
    plain: 'The app has a rule: a customer coming back for a different kind of job is a "high-value repeat customer" and goes to a Sales Manager. But the app first sees the same email address, files the lead as a "duplicate client" kept with the first rep, and the repeat-customer rule is skipped.',
    why: 'The repeat-customer rule the business asked for does not work for email leads.',
    see: 'The second lead (kitchen) is a "duplicate client" kept with the first rep, not "Repeat Customer" with the Sales Manager.',
    focus: { booking: '701000282', fields: ['source', 'assigned_to_name'] },
    impact: 'High-value repeat customers are handled as ordinary leads by the original rep instead of a Sales Manager, so the business rule meant to win more repeat work never runs.',
    reproduce: [
      '(developer) Make sure a Sales Manager (Ontario) exists.',
      '(developer) Send a bathroom lead email to the lead mailbox: booking 701000281, DANA REPEAT, h28@example.test, +1(555)012-2801, 281 LOYAL LANE.',
      '(developer) Then send a kitchen lead for the same customer: booking 701000282, service line “Kitchen Renovation Services”.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'In the app at http://127.0.0.1:5173, open the lead for 701000282: source “Home Depot”, assigned to Test Rep One, rep email “Duplicate Client Lead”, not the Sales Manager.',
    ],
    register: ['NEW-INT-2'] },
  { id: 'H30', area: 'Wrong rep', title: 'AI writes the province as "ON" instead of "Ontario": a lead from a new store gets no rep',
    plain: 'When the store is not set up in the app, the rep is picked by province, matched by exact spelling. If the AI answers "ON" instead of "Ontario", no rep matches. (A lead from a known store still goes to that store’s rep.)',
    why: 'The lead is created with nobody assigned, and no rep is emailed.',
    see: 'Two leads from an unknown store: one with region "Ontario", one with "ON", and who got each.',
    focus: { fields: ['region', 'assigned_to_name'] },
    impact: 'The lead sits unassigned and nobody is emailed when it arrives. The only catch is the daily “stale lead” email to sales managers, which lists it after 5 days, so the customer may wait days or never be called.',
    reproduce: [
      '(developer) In the Test Lab, script the AI to return region "ON" (scenario H30 does this).',
      '(developer) Send a lead email to the lead mailbox from store 7999 - NEWSTORE: booking 701000302, ROWAN ABBREV, h30.02@example.test, 3002 REGION ROAD (repeat with booking 701000301, ROWAN FULLNAME and region “Ontario” to compare).',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'In the app at http://127.0.0.1:5173, open Leads: the lead with region “ON” has nobody assigned; the same email with “Ontario” goes to Test Rep One.',
    ],
    register: [], severity: 'Medium' },
  { id: 'H34', area: 'Wrong rep', title: 'INSTALL leads always go to one person named in the code',
    plain: 'Any service containing "Supply & Install" becomes an INSTALL lead, and INSTALL leads are always assigned to one fixed staff address written into the code, even for an existing client with their own rep.',
    why: 'If that person leaves, is away, or the address changes, every INSTALL lead goes nowhere useful, and only a code change fixes it.',
    see: 'The INSTALL lead assigned to the fixed address, not to the client’s rep.',
    focus: { booking: '701000342', fields: ['lead_type', 'assigned_to_email'] },
    impact: 'All INSTALL leads depend on one person; if they leave or are away, those customers are not called. The client’s own rep is not told about their customer’s new job.',
    reproduce: [
      '(developer) Send a bathroom lead email to the lead mailbox: booking 701000341, SKYLER INSTALL, h34@example.test, +1(555)012-3401, 341 VANITY ROAD.',
      '(developer) Then send one for the same customer: booking 701000342, service line “Vanity Supply & Install”.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'In the app at http://127.0.0.1:5173, open the lead for 701000342: Lead Type INSTALL, assigned to the fixed staff address from the code, not Test Rep One.',
    ],
    register: [], severity: 'Medium' },
  { id: 'H13', area: 'Customer matching', title: 'Same customer, phone and name written differently',
    plain: 'Checks that "+1(555)…" and "(555) …", and CAPS vs normal case, are recognised as the same customer.',
    why: 'Home Depot formats details differently from staff.',
    see: 'The new lead for 701000131 has a “DUPLICATE CLIENT” note naming Taylor Case (same phone number) and stays with Test Rep Two. This one works correctly.',
    focus: { booking: '701000131', fields: ['source', 'assigned_to_name'] },
    impact: 'If this regressed, returning customers would be treated as new customers and given a new rep each time. Here it works.',
    reproduce: [
      'In the app at http://127.0.0.1:5173, create a Sold lead for Taylor Case, phone (555) 010-0330, 130 Format Street, Testville, Ontario.',
      '(developer) Send a lead email to the lead mailbox: booking 701000131, TAYLOR CASE, other.address@example.test, +1(555)010-0330, 130 FORMAT ST, service line “Kitchen Renovation Services”.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'Open the lead for 701000131: it is recognised as the returning customer.',
    ],
    register: [] },
  { id: 'H18', area: 'Customer matching', title: 'Two customers with Home Depot’s placeholder email',
    plain: 'Checks that two different people with "na@noname.com" (Home Depot’s placeholder) are not merged.',
    why: 'Home Depot uses placeholder emails when the customer has none.',
    see: 'Two separate leads. This one works correctly.',
    impact: 'If this regressed, every customer without an email would be merged into one client and their leads dropped or given to one rep. Here it works.',
    reproduce: [
      '(developer) Send a lead email to the lead mailbox: booking 701000181, HUNTER ONE, na@noname.com, +1(555)010-0381, 181 FIRST AVENUE.',
      '(developer) Send a second one: booking 701000182, IVY TWO, na@noname.com, +1(555)010-0382, 182 SECOND AVENUE.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'In the app at http://127.0.0.1:5173, open Leads: two separate leads, not linked.',
    ],
    register: [] },
  { id: 'H25', area: 'Customer matching', title: 'Two different people with a common name are merged',
    plain: 'Two different customers called JOHN SMITH, same province, different phone, email and address. The app links them as the same client because the name matches and the region is the same.',
    why: 'The second customer is kept with the first one’s rep, from a different store, and both records are tied together.',
    see: 'The second JOHN SMITH marked as a duplicate client and given Test Rep One instead of Test Rep Two.',
    focus: { booking: '701000252', fields: ['parent_lead_id', 'assigned_to_name', 'store_number'] },
    impact: 'Customers with common names go to the wrong store’s rep and their records are linked to another customer’s, so one customer’s details can appear on another’s lead.',
    reproduce: [
      '(developer) Set up store 7003 TESTFORD (Ontario) with Test Rep Two.',
      '(developer) Send a lead email to the lead mailbox: booking 701000251, JOHN SMITH, h25.first@example.test, +1(555)012-2501, 251 MAPLE AVENUE, TESTVILLE, store 7001.',
      '(developer) Send a second one: booking 701000252, JOHN SMITH, h25.second@example.test, +1(555)012-2502, 9 RIVERSIDE DRIVE, TESTFORD, store 7003.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'In the app at http://127.0.0.1:5173, open the lead for 701000252: linked to the first JOHN SMITH and assigned to Test Rep One, not Test Rep Two.',
    ],
    register: [], severity: 'Medium' },
  { id: 'H19', area: 'After the lead is created', title: '"Email on New Lead" automation gets no lead details',
    plain: 'The “Email on New Lead” automation, which emails head office about each new lead, is set up to pass on none of the lead’s details. Run that way, the email step crashes.',
    why: 'The "New Lead Added" email may never be sent. Check this automation’s run history on live.',
    see: 'The result shows the email step crashing when run as set up, and sending one email when the lead’s details are passed in.',
    impact: 'Head office may never be told about new leads, so a lead the rep ignores goes unnoticed. Needs a live check: Base44 may add the event to the empty input.',
    reproduce: [
      '(developer) Send a normal lead email to the lead mailbox: booking 701000191, h19@example.test, 191 NOTIFY ROAD.',
      'Wait for the 5-minute inbox check (or the Outlook alert); the lead appears in Leads at http://127.0.0.1:5173.',
      '(developer) Open the “Email on New Lead” automation’s run history: the notifyNewLeadOrSoldQuote run fails (“Cannot read properties of undefined (reading ’type’)”).',
      'Check the head-office inbox: no “New Lead Added” email for that lead.',
    ],
    register: [], severity: 'Medium' },
  { id: 'H20', area: 'After the lead is created', title: 'Every Home Depot lead is queued for an AI phone call',
    plain: 'With automatic AI calling on, every new lead is queued for an AI voice call and marked “consent to call: yes”. The only proof of consent recorded is the lead source ("Home Depot").',
    why: 'Privacy and telemarketing rules: automated calls may need recorded prior consent.',
    see: 'An AI call queue entry for the lead (AI Calling screen), consent source “Home Depot”.',
    impact: 'Customers get automated AI calls with no recorded consent, a legal and reputational risk for the company with Home Depot and regulators.',
    reproduce: [
      'In the app at http://127.0.0.1:5173, open AI Calling settings and turn automatic calling on.',
      '(developer) Send a normal lead email to the lead mailbox: booking 701000201, h20@example.test, +1(555)010-0401, 201 CALL STREET.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'Open the AI Calling screen: the lead is queued for a call, consent source “Home Depot”.',
    ],
    register: ['NEW-AIX-6', 'N4'] },
  { id: 'H21', area: 'Real AI check', title: 'Real AI reads three Home Depot-style emails',
    plain: 'Claude Sonnet reads three emails with CAPS names, +1 phone numbers, and both booking and order numbers.',
    why: 'Shows whether the app’s AI instructions are clear enough for a real AI.',
    see: 'Three correct leads. This one works correctly.', sonnet: true,
    impact: 'If the instructions stopped working, booking and order numbers would be mixed up (H05) and leads lost or misfiled. Here a real AI reads them correctly; live uses Base44’s own model, which may differ.',
    reproduce: [
      '(developer) Send three lead emails to the lead mailbox: bookings 701000210 to 701000212, Order Numbers 618000210 to 618000212, h21.0@example.test to h21.2@example.test.',
      'Wait for the 5-minute inbox check (or the Outlook alert).',
      'In the app at http://127.0.0.1:5173, open Leads: three leads with the right booking, store 7001 and region Ontario.',
    ],
    register: [] },
];

// Place the third batch after the last entry of its area.
for (const [area, entries] of Object.entries(MORE2_CATALOG)) {
  let at = -1;
  LEAD_CATALOG.forEach((c, i) => { if (c.area === area) at = i; });
  LEAD_CATALOG.splice(at < 0 ? LEAD_CATALOG.length : at + 1, 0, ...entries.map((e) => ({ area, ...e })));
}

/** Run the whole hunt (or only `ids`). Each scenario starts from an empty test database. */
export async function runHunt(A, platform, { withSonnet = false, ids = null, resetAfter = true, log = () => {}, snap = null } = {}) {
  const results = [];
  // snap(label): picture of the app (only when Reproduce asks for one). 'before' = right after the reset.
  const fresh = async (opts) => { await A.clearTestData(); await A.setupBasics(opts); if (snap) await snap('before'); };
  const byBooking = async (b) => (await A.leads()).find((l) => String(l.booking_id) === String(b));
  const add = (r) => { results.push(r); log(`[hunt] ${r.id} ${r.result}: ${r.title}`); };
  const wanted = (id) => !ids || ids.includes(id);

  async function scenario(id, fn) {
    if (!wanted(id)) return;
    const aiMark = platform.aiLogMark();
    const count = results.length;
    try { await fn(); } catch (err) {
      add({ id, title: `Scenario ${id} could not run`, result: 'Test error', observed: String(err?.stack || err).slice(0, 1200), expected: '', steps: [], evidence: {} });
    }
    // Attach the emails this scenario sent and exactly what the AI saw and answered.
    const r = results[results.length - 1];
    if (results.length > count && r && !r.emails) r.emails = A.emailsWithAi(aiMark);
    if (results.length > count && r) await attachFlow('leads', r, { id });
  }

  // ------------------------------------------------------------------ H01
  await scenario('H01', async () => {
    await fresh();
    const m = await A.mark();
    const { id } = A.deliver({});
    const call = await A.parseEmail(id);
    const d = await A.since(m);
    const lead = (d.created.Lead || [])[0] || {};
    add({
      id: 'H01', area: 'Baseline', title: 'Normal Home Depot lead email (baseline)', result: INFO,
      steps: ['Empty database + standard test setup (2 stores, 3 reps, all lead types on).', 'One normal bathroom lead email, AI reads it perfectly.'],
      expected: 'One lead, numbered 1001, assigned to the store rep, rep emailed once, origin "Automated".',
      observed: `${A.verdictOf(call)}. Lead number: ${lead.lead_number || '(blank)'}; assigned to ${lead.assigned_to_email || '(nobody)'}; origin created_by=${lead.created_by || '(blank)'}; emails sent: ${d.emails.length} (${d.emails.map((e) => e.to).join('; ')}); AI calls: ${d.ai.length}. Customer name saved as "${lead.customer_name}".`,
      evidence: { lead: pick(lead), emails: d.emails },
      note: 'Name and city are saved exactly as Home Depot sends them (ALL CAPS), so they appear in capitals on emails, quotes and contracts.',
    });
  });

  // ------------------------------------------------------------------ H02
  await scenario('H02', async () => {
    await fresh();
    const m = await A.mark();
    const { id } = A.deliver({ booking_id: '701000021', email: 'h02@example.test', phone: '+1(555)010-0221', address: '21 LOST LANE' }, { behaviour: 'not_a_lead' });
    const call = await A.parseEmail(id);
    const d = await A.since(m);
    const saved = Object.values(d.created).flat().length;
    add({
      id: 'H02', area: 'Silent loss', title: 'AI wrongly decides a real lead email is "not a lead": the lead disappears with no trace',
      result: saved === 0 && d.emails.length === 0 ? YES : NO,
      steps: ['A normal Home Depot lead email.', 'The AI answers is_lead=false (simulates one wrong AI answer).'],
      expected: 'The email is kept somewhere visible (e.g. a "needs review" list) or an admin is alerted, so a real customer is not lost.',
      observed: `${A.verdictOf(call)} Records saved: ${saved}. Emails/alerts: ${d.emails.length}. Only trace: one line in the server console log.`,
      where: `${PARSE}:471-474 (if (!extracted?.is_lead) … continue)`,
      related: 'New. Linked to the unpinned AI model ("Automatic") finding.',
      evidence: { function_response: call.json },
    });
  });

  // ------------------------------------------------------------------ H03
  await scenario('H03', async () => {
    await fresh();
    const m = await A.mark();
    const { id } = A.deliver({ booking_id: '701000031', service_name: 'Window Covering Installation', email: 'h03@example.test', phone: '+1(555)010-0231', address: '31 BLIND STREET' });
    const call = await A.parseEmail(id);
    const d = await A.since(m);
    const saved = Object.values(d.created).flat().length;
    add({
      id: 'H03', area: 'Silent loss', title: 'Service name the app does not recognise: the lead is dropped with no trace',
      result: saved === 0 && /unrecognized|not_allowed/.test(JSON.stringify(call.json)) ? YES : NO,
      steps: ['A Home Depot lead email whose Service is "Window Covering Installation" (not in the app\'s keyword list).'],
      expected: 'Held for review or flagged to an admin, not discarded.',
      observed: `${A.verdictOf(call)} Records saved: ${saved}. Emails/alerts: ${d.emails.length}.`,
      where: `${PARSE}:483-487 (lead_type_unrecognized → continue); keyword list in base44/shared/leadTypeMapper.ts`,
      related: 'New.',
      evidence: { function_response: call.json },
    });
  });

  // ------------------------------------------------------------------ H04
  await scenario('H04', async () => {
    await fresh({ disabledTypes: ['Kitchen'] });
    const m = await A.mark();
    const { id } = A.deliver({ booking_id: '701000041', service_name: 'Kitchen Renovation Services', email: 'h04@example.test', phone: '+1(555)010-0241', address: '41 PAUSED ROAD' });
    const call = await A.parseEmail(id);
    const d = await A.since(m);
    const saved = Object.values(d.created).flat().length;
    add({
      id: 'H04', area: 'Silent loss', title: 'Lead type switched off in Lead Type Intake: the lead is dropped, not held, and cannot be recovered later',
      result: saved === 0 ? YES : NO,
      steps: ['Kitchen switched off in Lead Type Intake.', 'A Home Depot kitchen lead email arrives.'],
      expected: 'If "switched off" means "hold", the lead should be stored as held so it can be released when Kitchen is switched back on. If it means "reject", an admin should be told Home Depot sent it.',
      observed: `${A.verdictOf(call)} Records saved: ${saved}. Emails/alerts: ${d.emails.length}. Once the email is older than the poll's 60-minute window it is never read again, so switching Kitchen back on does not bring it back.`,
      where: `${PARSE}:488-492; ${POLL} (60-minute look-back)`,
      related: 'New. The code comment says "holding lead out of intake", but nothing is held.',
      evidence: { function_response: call.json },
    });
  });

  // ------------------------------------------------------------------ H05
  await scenario('H05', async () => {
    await fresh();
    const { id } = A.deliver({ booking_id: '701000051', order_number: '618000051', email: 'h05@example.test', phone: '+1(555)010-0251', address: '51 SWAP STREET' }, { behaviour: 'swap_numbers' });
    const call = await A.parseEmail(id);
    await A.since(await A.mark());
    const lead = (await A.leads())[0] || {};
    add({
      id: 'H05', area: 'Wrong data', title: 'AI mixes up Booking ID and Order Number: the lead is saved under the wrong booking ID, nothing catches it',
      result: lead.booking_id === '618000051' ? YES : NO,
      steps: ['Email with Booking ID No 701000051 and Order Number 618000051.', 'The AI returns them swapped.'],
      expected: 'A check that the booking ID appears next to "Booking ID No" in the email, or a warning on the lead.',
      observed: `${A.verdictOf(call)} Lead saved with booking_id=${lead.booking_id}. Duplicate checks, Home Depot matching and the Lead ID column all use the wrong number from now on.`,
      where: `${PARSE}:441-449 (only a "measure" number is cross-checked against the text)`,
      related: 'New.',
      evidence: { lead: pick(lead) },
    });
  });

  // ------------------------------------------------------------------ H06
  await scenario('H06', async () => {
    await fresh();
    const { id } = A.deliver({ booking_id: '701000061', order_number: '618000061', email: 'h06@example.test', phone: '+1(555)010-0261', address: '61 ORDER AVENUE' });
    await A.parseEmail(id);
    await A.since(await A.mark());
    const lead = (await A.leads())[0] || {};
    add({
      id: 'H06', area: 'Wrong data', title: 'Order Number is read from the email but thrown away when the lead is saved',
      result: !lead.order_number ? YES : NO,
      steps: ['Email with both Booking ID No and Order Number; AI reads both correctly.'],
      expected: 'Lead keeps the order number (the code later tries to match on it).',
      observed: `Lead saved with order_number=${lead.order_number ?? '(not saved)'}.`,
      where: `${PARSE}:~715-755 (leadData has no order_number)`,
      related: 'Existing NEW-INT-1 (confirmed end to end).',
      evidence: { lead: pick(lead) },
    });
  });

  // ------------------------------------------------------------------ H07
  await scenario('H07', async () => {
    await fresh();
    const a = A.deliver({ booking_id: '701000071', customer_name: 'ALEX FIRST', email: 'h07a@example.test', phone: '+1(555)010-0271', address: '71 RACE ROAD' });
    const b = A.deliver({ booking_id: '701000072', customer_name: 'BLAKE SECOND', email: 'h07b@example.test', phone: '+1(555)010-0272', address: '72 RACE ROAD' });
    await Promise.all([A.parseEmail(a.id), A.parseEmail(b.id)]);
    await A.since(await A.mark());
    const ls = await A.leads();
    const nums = ls.map((l) => l.lead_number);
    add({
      id: 'H07', area: 'Lead numbers', title: 'Two lead emails processed at the same moment get the same lead number',
      result: nums.length === 2 && nums[0] && nums[0] === nums[1] ? YES : NO,
      steps: ['Two different Home Depot lead emails processed at the same time (as happens when the poll and the instant trigger overlap, or two emails arrive together).'],
      expected: 'Two different lead numbers.',
      observed: `Lead numbers: ${nums.map((n) => n || '(blank)').join(' and ')}.`,
      where: 'base44/functions/generateLeadNumber/entry.ts (highest existing number + 1; not atomic)',
      related: 'Existing D11 (collision part, now shown end to end).',
      evidence: { leads: ls.map(pick) },
    });
  });

  // ------------------------------------------------------------------ H08
  await scenario('H08', async () => {
    await fresh();
    await A.svc().Lead.create({ customer_name: 'OLD RECORD', booking_id: '701999998', lead_number: '701999998', status: 'Lost', source: 'Home Depot', region: 'Ontario' });
    const { id } = A.deliver({ booking_id: '701000081', email: 'h08@example.test', phone: '+1(555)010-0281', address: '81 JUMP STREET' });
    await A.parseEmail(id);
    await A.since(await A.mark());
    const lead = await byBooking('701000081');
    add({
      id: 'H08', area: 'Lead numbers', title: 'One lead with a booking-ID-sized lead number makes every new lead number jump to that range',
      result: lead?.lead_number === '701999999' ? YES : NO,
      steps: ['One existing lead whose lead_number holds a 9-digit, booking-ID-sized value (701999998).', 'A new lead email arrives.'],
      expected: 'The new lead continues the normal sequence (e.g. 1001…).',
      observed: `New lead number: ${lead?.lead_number || '(blank)'}. Lead numbers and booking IDs now look alike.`,
      where: 'base44/functions/generateLeadNumber/entry.ts (max of every lead_number + 1); lead_number is also editable in LeadDetailDialog.jsx and set by imports',
      related: 'Existing D11. Matches what a live lead record shows today: a 9-digit lead number starting 7017….',
      evidence: { lead: pick(lead || {}) },
    });
  });

  // ------------------------------------------------------------------ H09
  await scenario('H09', async () => {
    await fresh();
    A.deliver({ booking_id: '701000091', email: 'h09@example.test', phone: '+1(555)010-0291', address: '91 POLL ROAD' });
    const m = await A.mark();
    for (let i = 0; i < 12; i++) await A.poll();
    const d = await A.since(m);
    const ls = await A.leads();
    add({
      id: 'H09', area: 'Repeated processing', title: 'The 5-minute poll re-reads the same email about 12 times: 12 AI calls with the customer\'s details for one lead',
      result: d.ai.length >= 12 ? YES : NO,
      steps: ['One lead email in the inbox.', 'The poll runs 12 times (one hour of 5-minute runs; each looks back 60 minutes).'],
      expected: 'The email is read once (e.g. marked as processed, or the look-back matches the 5-minute interval).',
      observed: `AI calls: ${d.ai.length}. Leads created: ${ls.length}. Emails to the rep: ${d.emails.length}. The duplicate check stopped extra leads this time, but every pass sends the customer's name, phone, email and address to the AI again.`,
      where: `${POLL} (60-minute look-back on a 5-minute schedule, nothing marks a message as processed)`,
      related: 'Existing D10 and AI-P1 (confirmed end to end). Privacy: P3.',
      evidence: { ai_calls: d.ai.length, leads: ls.map(pick) },
    });
  });

  // ------------------------------------------------------------------ H10
  await scenario('H10', async () => {
    await fresh({ disabledTypes: ['Kitchen'] });
    A.deliver({ booking_id: '701000101', service_name: 'Kitchen Renovation Services', email: 'h10@example.test', phone: '+1(555)010-0301', address: '101 PAUSED AVENUE' });
    const m = await A.mark();
    for (let i = 0; i < 12; i++) await A.poll();
    const d = await A.since(m);
    add({
      id: 'H10', area: 'Repeated processing', title: 'A held-out lead type is re-read by AI 12 times and still dropped every time',
      result: d.ai.length >= 12 && !(d.created.Lead || []).length ? YES : NO,
      steps: ['Kitchen switched off.', 'One kitchen lead email; the poll runs 12 times.'],
      expected: 'Read once, then held or rejected once.',
      observed: `AI calls: ${d.ai.length}. Leads: ${(d.created.Lead || []).length}. Records of any kind: ${Object.values(d.created).flat().length}.`,
      where: `${POLL}; ${PARSE}:488-492`,
      related: 'Combines H04 and D10.',
      evidence: { ai_calls: d.ai.length },
    });
  });

  // ------------------------------------------------------------------ H11
  await scenario('H11', async () => {
    await fresh();
    const a = A.deliver({ booking_id: '701000111', customer_name: 'CASEY ONTARIO', email: 'h11a@example.test', phone: '+1(555)010-0311', address: '111 FIRST STREET' });
    await A.parseEmail(a.id);
    const b = A.deliver({ booking_id: '701000112', customer_name: 'DREW PACIFIC', email: 'h11b@example.test', phone: '+1(555)010-0311', address: '112 OCEAN DRIVE', city: 'TESTBURG', province: 'BC', store_number: '7002', store_name: 'TESTBURG' });
    await A.parseEmail(b.id);
    await A.since(await A.mark());
    const lead = await byBooking('701000112');
    add({
      id: 'H11', area: 'Wrong assignment', title: 'A different customer in another province who shares a phone number is linked as "same client" and given the first customer\'s rep',
      result: lead?.assigned_to_email === 'rep1@example.com' ? YES : NO,
      steps: ['Ontario lead (store 7001, rep1).', 'Then a BC lead: different name, email and address, store 7002, but the same phone number (e.g. a shared business line, a contractor, a family member).'],
      expected: 'The BC lead goes to the BC store\'s rep (rep.bc); a phone-only match across provinces is flagged for review, not trusted.',
      observed: `BC lead assigned to ${lead?.assigned_to_email || '(nobody)'}. The app's note on the lead says: "${String(lead?.notes || '').split('\n')[0].split(' Please verify')[0]}"`,
      where: `${PARSE}:~606-640 and 736 ("kept with the original assigned rep"); base44/shared/duplicateClientMatch.ts (phone match)`,
      related: 'New. Related to NEW-INT-2.',
      evidence: { lead: pick(lead || {}) },
    });
  });

  // ------------------------------------------------------------------ H12
  await scenario('H12', async () => {
    await fresh();
    const a = A.deliver({ booking_id: '701000121', customer_name: 'EVAN OWNER', email: 'h12a@example.test', phone: '+1(555)010-0321', address: '121 SHARED STREET' });
    await A.parseEmail(a.id);
    const b = A.deliver({ booking_id: '701000122', customer_name: 'FRANKIE NEWOWNER', email: 'h12b@example.test', phone: '+1(555)010-0322', address: '121 SHARED STREET' });
    await A.parseEmail(b.id);
    await A.since(await A.mark());
    const lead = await byBooking('701000122');
    add({
      id: 'H12', area: 'Wrong assignment', title: 'A different person at the same address is linked as "same client" and kept with the earlier rep',
      result: /DUPLICATE CLIENT/.test(lead?.notes || '') ? CONFIRM : NO,
      steps: ['Lead A at 121 SHARED STREET.', 'Lead B: different name, phone and email, same address (could be a spouse, or a new owner/tenant).'],
      expected: 'Business rule to confirm with the owner: is same address alone enough to link two people and reuse the rep?',
      observed: `Lead B linked: ${/DUPLICATE CLIENT/.test(lead?.notes || '') ? 'yes' : 'no'}; assigned to ${lead?.assigned_to_email || '(nobody)'}.`,
      where: 'base44/shared/duplicateClientMatch.ts (same service address rule)',
      related: 'Business-rule question.',
      evidence: { lead: pick(lead || {}) },
    });
  });

  // ------------------------------------------------------------------ H13
  await scenario('H13', async () => {
    await fresh();
    await A.svc().Lead.create({ customer_name: 'Taylor Case', phone: '(555) 010-0330', email: 'h13@example.test', address: '130 Format Street', city: 'Testville', region: 'Ontario', status: 'Sold', booking_id: '701000130', store_number: '7001', assigned_to_email: 'rep2@example.com', assigned_to_name: 'Test Rep Two', renovation_type: '3PC Bathroom', source: 'Home Depot' });
    const { id } = A.deliver({ booking_id: '701000131', customer_name: 'TAYLOR CASE', email: 'other.address@example.test', phone: '+1(555)010-0330', address: '130 FORMAT ST', service_name: 'Kitchen Renovation Services' });
    await A.parseEmail(id);
    await A.since(await A.mark());
    const lead = await byBooking('701000131');
    const linked = /DUPLICATE CLIENT|REPEAT/i.test(`${lead?.notes || ''} ${lead?.source || ''}`);
    add({
      id: 'H13', area: 'Matching', title: 'Same customer, phone written differently (+1(555)… vs (555) …), CAPS vs normal case',
      result: linked ? NO : YES,
      steps: ['Existing lead typed by staff: "Taylor Case", (555) 010-0330, "130 Format Street".', 'New Home Depot email: "TAYLOR CASE", +1(555)010-0330, "130 FORMAT ST", new kitchen job.'],
      expected: 'Recognised as the same customer despite formatting.',
      observed: `Recognised: ${linked ? 'yes' : 'no'}; source=${lead?.source}; assigned to ${lead?.assigned_to_email || '(nobody)'}.`,
      where: 'base44/shared/duplicateClientMatch.ts (compares last 10 digits, normalises case and street suffixes)',
      related: linked ? 'No issue: formatting differences are handled.' : 'New.',
      evidence: { lead: pick(lead || {}) },
    });
  });

  // ------------------------------------------------------------------ H14
  await scenario('H14', async () => {
    await fresh();
    const m = await A.mark();
    const { id } = A.deliver({ booking_id: '701000141', store_number: '7999', store_name: 'UNKNOWN', email: 'h14@example.test', phone: '+1(555)010-0341', address: '141 NOWHERE ROAD' });
    const call = await A.parseEmail(id);
    const d = await A.since(m);
    const lead = (d.created.Lead || [])[0];
    add({
      id: 'H14', area: 'Assignment', title: 'Lead from a store number that is not in the Store Catalog',
      result: !lead?.assigned_to_email ? YES : INFO,
      steps: ['Lead email from store 7999, which is not set up in the app.'],
      expected: 'Assigned to a regional rep, or an admin is alerted that a new store is sending leads.',
      observed: `${A.verdictOf(call)} Assigned to ${lead?.assigned_to_email || '(nobody)'}; emails: ${d.emails.map((e) => e.to).join('; ') || 'none'}.`,
      where: 'base44/shared/autoAssignRep.ts',
      related: lead?.assigned_to_email ? 'Handled by the regional fallback.' : 'New: unassigned lead with nobody told.',
      evidence: { lead: pick(lead || {}), emails: d.emails },
    });
  });

  // ------------------------------------------------------------------ H15
  await scenario('H15', async () => {
    await fresh();
    const m = await A.mark();
    const { id } = A.deliver({ booking_id: '701000151', province: '', postal_code: '', store_number: '7999', store_name: 'UNKNOWN', email: 'h15@example.test', phone: '+1(555)010-0351', address: '151 NOPROV STREET' });
    const call = await A.parseEmail(id);
    const d = await A.since(m);
    const lead = (d.created.Lead || [])[0];
    add({
      id: 'H15', area: 'Assignment', title: 'Lead with no province and an unknown store: who gets it?',
      result: !lead?.region ? YES : INFO,
      steps: ['Lead email with no province in the address (city TESTVILLE, which is in Ontario in this test), from an unknown store.'],
      expected: 'Flagged to an admin, or held, because the region (and so the right rep) is unknown.',
      observed: `${A.verdictOf(call)} Region=${lead?.region || '(blank)'}; assigned to ${lead?.assigned_to_email || '(nobody)'}; emails: ${d.emails.map((e) => e.to).join('; ') || 'none'}.`,
      where: 'base44/shared/autoAssignRep.ts',
      related: lead?.assigned_to_email ? `New: with no region, the lead went to whichever rep had the fewest open leads in the whole company (${lead.assigned_to_email}), with no warning.` : 'New: unassigned lead with nobody told.',
      evidence: { lead: pick(lead || {}), emails: d.emails },
    });
  });

  // ------------------------------------------------------------------ H16
  await scenario('H16', async () => {
    await fresh();
    const preamble = 'IMPORTANT NOTICE: This message and any attachments are confidential and intended only for the named recipient. '.repeat(30);
    const m = await A.mark();
    const { id } = A.deliver({ booking_id: '701000161', preamble, email: 'h16@example.test', phone: '+1(555)010-0361', address: '161 LONG STREET' });
    await A.parseEmail(id);
    const d = await A.since(m);
    const prompt = d.ai[0]?.prompt || '';
    const missing = ['Customer Name', 'PAT EXAMPLE', '0361', 'h16@example.test', '161 LONG STREET', 'Customer Comments'].filter((s) => !prompt.includes(s));
    add({
      id: 'H16', area: 'Wrong data', title: 'Long email: everything after the first 3,000 characters is cut off before the AI sees it',
      result: missing.length ? YES : NO,
      steps: ['A lead email that starts with a ~3,300-character confidentiality notice, then the lead details.'],
      expected: 'The AI sees the lead details (strip boilerplate, or send the whole body).',
      observed: missing.length ? `The AI never received: ${missing.join(', ')}. A real AI would return blanks or guesses for these.` : 'All details reached the AI.',
      where: `${PARSE}:379 (.substring(0, 3000))`,
      related: 'New.',
      evidence: { prompt_tail: prompt.slice(-400) },
    });
  });

  // ------------------------------------------------------------------ H17
  await scenario('H17', async () => {
    await fresh();
    const a = A.deliver({ booking_id: '701000171', customer_name: 'GALE RETURNING', email: 'h17@example.test', phone: '+1(555)010-0371', address: '171 AGAIN ROAD' });
    await A.parseEmail(a.id);
    const m = await A.mark();
    const b = A.deliver({ booking_id: '701000172', customer_name: 'GALE RETURNING', email: 'h17@example.test', phone: '+1(555)010-0371', address: '171 AGAIN ROAD', service_name: 'Kitchen Renovation Services' });
    const call = await A.parseEmail(b.id);
    const d = await A.since(m);
    const second = await byBooking('701000172');
    add({
      id: 'H17', area: 'Silent loss', title: 'Returning customer, new job at the same store: is the second booking kept?',
      result: !second ? YES : NO,
      steps: ['Customer has a bathroom lead (booking 701000171) at store 7001.', 'Home Depot sends a NEW booking (701000172) for a kitchen job, same customer email, same store.'],
      expected: 'A second lead (or a repeat-customer lead) for the new booking. The code comment says returning customers with a new job should flow through.',
      observed: `${A.verdictOf(call)} Second lead created: ${second ? 'yes' : 'no'}. Emails: ${d.emails.length}.`,
      where: `${PARSE}:~519-565 (email + store match counts as a duplicate even with a different booking ID)`,
      related: second ? 'No issue.' : 'New.',
      evidence: { function_response: call.json, second: pick(second || {}) },
    });
  });

  // ------------------------------------------------------------------ H18
  await scenario('H18', async () => {
    await fresh();
    const a = A.deliver({ booking_id: '701000181', customer_name: 'HUNTER ONE', email: 'na@noname.com', phone: '+1(555)010-0381', address: '181 FIRST AVENUE' });
    await A.parseEmail(a.id);
    const b = A.deliver({ booking_id: '701000182', customer_name: 'IVY TWO', email: 'na@noname.com', phone: '+1(555)010-0382', address: '182 SECOND AVENUE' });
    await A.parseEmail(b.id);
    await A.since(await A.mark());
    const ls = await A.leads();
    add({
      id: 'H18', area: 'Matching', title: 'Two different customers with Home Depot\'s placeholder email (na@noname.com)',
      result: ls.length === 2 ? NO : YES,
      steps: ['Two leads, different people, both with the placeholder email na@noname.com.'],
      expected: 'Two separate leads.',
      observed: `Leads created: ${ls.length}.`,
      where: 'base44/shared/genericEmail.ts',
      related: ls.length === 2 ? 'No issue: placeholder emails are ignored for matching.' : 'New.',
      evidence: { leads: ls.map(pick) },
    });
  });

  // ------------------------------------------------------------------ H19
  await scenario('H19', async () => {
    await fresh();
    const { id } = A.deliver({ booking_id: '701000191', email: 'h19@example.test', phone: '+1(555)010-0391', address: '191 NOTIFY ROAD' });
    await A.parseEmail(id);
    await A.since(await A.mark());
    const lead = (await A.leads())[0];
    const m1 = await A.mark();
    const asConfigured = await A.callFunction('notifyNewLeadOrSoldQuote', {});
    const d1 = await A.since(m1);
    const m2 = await A.mark();
    const withEvent = await A.callFunction('notifyNewLeadOrSoldQuote', { event: { type: 'create', entity_name: 'Lead', entity_id: lead?.id }, data: lead });
    const d2 = await A.since(m2);
    add({
      id: 'H19', area: 'Follow-on automation', title: '"Email on New Lead" automation passes the function no lead details',
      result: asConfigured.status >= 400 ? LIVE : NO,
      steps: ['A lead is created.', 'Run notifyNewLeadOrSoldQuote with the input the workflow is configured to send ({}), then with the lead event filled in.'],
      expected: 'One "New Lead Added" email per new lead.',
      observed: `As configured ({}): HTTP ${asConfigured.status} ${asConfigured.json?.error ? `"${asConfigured.json.error}"` : ''}, emails ${d1.emails.length}. With the event filled in: HTTP ${withEvent.status}, emails ${d2.emails.length} to ${d2.emails.map((e) => (/@example.(test|com)$/i.test(e.to) ? e.to : 'the company office inbox written into the app code (address hidden)')).join('; ') || 'nobody'}.`,
      where: 'base44/workflows/Email on New Lead.jsonc ("args": {}); base44/functions/notifyNewLeadOrSoldQuote/entry.ts:10',
      related: 'New. Live check: does Base44 add the trigger event to an empty args object? Look at this workflow\'s run history for failures.',
      evidence: { as_configured: asConfigured.json, with_event_emails: d2.emails },
    });
  });

  // ------------------------------------------------------------------ H20
  await scenario('H20', async () => {
    await fresh();
    await A.svc().AICallingSettings.create({ automatic_calling_enabled: true });
    const { id } = A.deliver({ booking_id: '701000201', email: 'h20@example.test', phone: '+1(555)010-0401', address: '201 CALL STREET' });
    await A.parseEmail(id);
    await A.since(await A.mark());
    const lead = (await A.leads())[0];
    const m = await A.mark();
    const r = await A.callFunction('enqueueLeadForAICall', { lead_id: lead?.id, source: 'automatic' });
    const d = await A.since(m);
    const q = (d.created.AICallQueue || [])[0];
    add({
      id: 'H20', area: 'Follow-on automation', title: 'With automatic AI calling on, every Home Depot email lead is queued for an AI phone call',
      result: q ? INFO : NO,
      steps: ['AI calling settings: automatic calling on.', 'A Home Depot lead email creates a lead.', 'Run the "Auto-Enqueue New Lead for AI Call" step for it.'],
      expected: 'Only leads with valid consent for an automated call are queued (privacy findings P2, N4, N5).',
      observed: `Result: ${JSON.stringify(r.json).slice(0, 200)}. Queue entry: ${q ? `status=${q.status}, consent_source=${q.consent_source}` : 'none'}.`,
      where: 'base44/functions/enqueueLeadForAICall/entry.ts:26-120 (consent_source = lead.source)',
      related: 'Existing P2, N4, N5. "consent_source" is just the lead source ("Home Depot"), not a recorded consent.',
      evidence: { queue: q || null },
    });
  });

  // ------------------------------------------------------------------ H24–H34
  await runMore(A, platform, { scenario, fresh, add, pick, byBooking });
  await runMore2(A, platform, { scenario, fresh, add, pick, byBooking, withSonnet });

  // ------------------------------------------------------------------ Sonnet
  if (withSonnet) {
    await scenario('H21', async () => {
      await fresh();
      const answers = [];
      for (let i = 0; i < 3; i++) {
        const m = await A.mark();
        const { id } = A.deliver({ booking_id: `70100021${i}`, email: `h21.${i}@example.test`, phone: `+1(555)010-05${10 + i}`, address: `21${i} CONSISTENT ROAD`, order_number: `61800021${i}` }, { mode: 'sonnet' });
        await A.parseEmail(id);
        const d = await A.since(m);
        const a = d.ai[0] || {};
        answers.push({ booking: a.answer?.booking_id, order: a.answer?.order_number, store: a.answer?.store_number, region: a.answer?.region, service: a.answer?.service_name, is_lead: a.answer?.is_lead, model: a.meta?.model, error: a.error });
      }
      const ok = answers.every((x, i) => x.is_lead === true && x.booking === `70100021${i}` && x.order === `61800021${i}` && x.store === '7001' && x.region === 'Ontario');
      add({
        id: 'H21', area: 'Real AI (Claude Sonnet)', title: 'Real AI reads three Home Depot-style emails (CAPS, +1 phones, booking + order numbers)',
        result: ok ? NO : YES,
        steps: ['Three HD-style emails with booking and order numbers, read by Claude Sonnet with the app\'s exact instructions.'],
        expected: 'Every field read correctly every time.',
        observed: answers.map((x, i) => `#${i + 1}: lead=${x.is_lead} booking=${x.booking} order=${x.order} store=${x.store} region=${x.region}${x.error ? ` ERROR ${x.error}` : ''}`).join(' | '),
        where: `${PARSE}:63-127 (AI instructions)`,
        related: 'Tests the instructions, not Base44\'s own "Automatic" model.',
        evidence: { answers },
      });
    });
    await scenario('H23', async () => {
      await fresh();
      const rows = [];
      for (const v of MISS_VARIANTS) {
        const built = v.build(v.booking);
        const m = await A.mark();
        const { id } = A.deliverRaw({ subject: built.subject, html: built.body.content }, { mode: 'sonnet' });
        const call = await A.parseEmail(id);
        const d = await A.since(m);
        const r0 = (call.json?.results || [])[0] || {};
        const a = d.ai[0] || {};
        const outcome = r0.created ? 'lead created' : r0.skipped ? `dropped (${r0.reason})` : (call.status >= 400 || r0.error) ? `error: ${r0.error || call.json?.error || call.status}` : 'no result';
        rows.push({ variant: v.label, kind: v.kind, outcome, ai_said_is_lead: a.answer?.is_lead ?? null, ai_service_name: a.answer?.service_name ?? null, ai_error: a.error || null });
      }
      const lostLeads = rows.filter((x) => x.kind === 'lead' && !/created/.test(x.outcome));
      const lostUpdates = rows.filter((x) => x.kind === 'update' && /dropped/.test(x.outcome));
      add({
        id: 'H23', area: 'Leads lost', title: 'Which real Home Depot-style emails make a real AI say "not a lead"',
        result: lostLeads.length || lostUpdates.length ? YES : NO,
        steps: [`${rows.length} invented emails of the kinds that can reach the lead inbox, each read by Claude Sonnet with the app's exact instructions.`, 'Each email is shown below with exactly what the AI received and what it answered.'],
        expected: 'Every genuine lead is created. Updates and cancellations for existing bookings reach an admin or the rep instead of vanishing.',
        observed: rows.map((x) => `${x.variant} → ${x.outcome} (AI: ${x.ai_said_is_lead === false ? 'not a lead' : 'a lead'}; service "${x.ai_service_name ?? '—'}")`).join(' | ')
          + `. Genuine leads lost: ${lostLeads.length}, and the AI called ${lostLeads.filter((x) => x.ai_said_is_lead !== false).length} of them a lead: they were dropped by the lead-type step because the service was missing or not in English. Updates/cancellations silently dropped: ${lostUpdates.length}.`,
        where: `${PARSE}:63-127 (AI instructions), 471-474 (drop when is_lead is false), 483-487 (drop when no lead type); base44/shared/leadTypeMapper.ts (English keywords only)`,
        related: 'Shows how leads are really lost: mostly through the lead-type step (H03), not the AI. Live AI is Base44\'s unknown "Automatic" model, so results there may differ.',
        evidence: { rows },
      });
    });

    await scenario('H22', async () => {
      await fresh();
      const preamble = 'IMPORTANT NOTICE: This message and any attachments are confidential and intended only for the named recipient. '.repeat(30);
      const m = await A.mark();
      const { id } = A.deliver({ booking_id: '701000221', preamble, email: 'h22@example.test', phone: '+1(555)010-0521', address: '221 LONG ROAD' }, { mode: 'sonnet' });
      const call = await A.parseEmail(id);
      const d = await A.since(m);
      const lead = (d.created.Lead || [])[0];
      const a = d.ai[0] || {};
      add({
        id: 'H22', area: 'Real AI (Claude Sonnet)', title: 'Real AI given a long email cut at 3,000 characters (H16 with a real AI)',
        result: !lead || !lead.phone || !lead.customer_name ? YES : NO,
        steps: ['Same long email as H16, read by Claude Sonnet.'],
        expected: 'Lead with the customer’s own name, phone, email and address.',
        observed: `${A.verdictOf(call)} Lead saved with customer "${lead?.customer_name ?? '(none)'}", email ${lead?.email || '(blank)'}, phone ${lead?.phone || '(blank)'}, address ${lead?.address || '(blank)'}, region ${lead?.region || '(blank)'}, assigned to ${lead?.assigned_to_name || '(nobody)'}. AI answer: ${JSON.stringify(a.answer || a.error || null).slice(0, 300)}`,
        where: `${PARSE}:381 (.substring(0, 3000)) and ~714-715 (missing name and email filled with the sender’s)`,
        related: 'Shows what H16 does to a real lead.',
        evidence: { answer: a.answer || null, lead: { ...pick(lead || {}), email: lead?.email ?? null, phone: lead?.phone ?? null, address: lead?.address ?? null, assigned_to_name: lead?.assigned_to_name ?? null } },
      });
    });
  }

  if (resetAfter) {
    await A.clearTestData();
    await A.setupBasics();
  }
  return results;
}

function pick(l) {
  const keys = ['lead_number', 'customer_name', 'booking_id', 'order_number', 'store_number', 'region', 'lead_type', 'renovation_type', 'source', 'assigned_to_email', 'status', 'created_by'];
  return Object.fromEntries(keys.filter((k) => l && l[k] !== undefined).map((k) => [k, l[k]]));
}
