/*
 * The one demo queue for the Inbox agent concept (PLAN.md 5.1, 5.2). Demo data only.
 *
 * Every number the agent says comes from this list, never from copy:
 *   26 open DCRs for alexander.kirsanov: 22 routine, 4 flagged
 *   14 new since yesterday · 2 due today
 *   7 change only a country code (US to USA): 6 high confidence, 1 needs review
 *
 * The Groton-Mystic DCR is the one from the Figma file (window.DEMO in data.js); its reasons use the message patterns.
 * Everything else here was written for this prototype, so reasoning copy is draftCopy: true.
 * Signals follow the confidence logic in the handover: format-only or matching another
 * source = high; high-impact or conflicting = review; nothing to compare = notvalidated.
 */
(function () {
  const D = window.DEMO;
  const ME = D.user.reviewer;

  // Every reason comes from a message pattern in messages.js (D47): the pattern sets the signal and
  // writes the sentence, so a change to any attribute reads the same way.
  const W = window.MSG.why;
  // Groton-Mystic is the DCR from the Figma file. Its values stay as designed; its reasons now come
  // from the message patterns too (decided 28 Nov: the agentic prototype follows the patterns, not Figma).
  const GROTON = {
    companyType: W.highImpact(),
    phone: W.related("the 860 area code matches the Groton, CT address"),
    taxId: W.deletion(),
    address: W.reference("the address service", "a standard postal address in Groton, CT"),
    city: W.related("the street address and the phone's 860 area code are both in Groton"),
    country: W.format("the country is now written in full"),
    website: W.related("the new domain matches the company name, Groton-Mystic Falcons"),
    employees: W.range("a rise from 240 to 310 in a year is typical for an organisation of this size"),
  };
  D.fields.forEach((f) => { const w = GROTON[f.id]; if (w) Object.assign(f, { confidence: w.confidence, rule: w.rule, reasoning: w.make(f), draftCopy: true }); });
  const F = (id, label, change, original, proposed, why) => {
    const f = { id, label, change, original, proposed, confidence: why.confidence, rule: why.rule, draftCopy: true };
    f.reasoning = why.make(f);
    return f;
  };

  const country = (why = W.format("the country is now a three-letter code")) => [F("country", "Country", "edited", "US", "USA", why)];
  const street = (from, to, why = W.format("the street type is now written in full")) => F("address", "Address Line 1", "edited", from, to, why);
  const zip4 = (from, to) => F("postal", "Postal Code", "edited", from, to, W.format("the four-digit extension is added"));
  const SPANISH = W.match(["D&B"]);

  // [id, entity, entityId, priority, status, createdBy, createdOn, due, isNew, group, fields, script?]
  const dcrs = [
    // The Figma DCR. Due today; created long ago (Figma dates kept).
    ["3nfvPH35", "Groton-Mystic Falcons Ltd", "0KY7eHf", "High", "In Review", "vyacheslav.kovyazin", "2025-01-13T14:18", "2026-11-13", false, null, D.fields],

    // Country code US to USA: 7, all new. One flagged; one changes between plan and apply.
    ["Kq7RtL21", "Harbor Point Logistics LLC", "4HbPq2X", "High", "In Review", "Sarah Mitchell", "2026-11-12T16:42", "2026-11-17", true, "country-code", country()],
    ["Wm3ZpA58", "Cedar Ridge Dental Group", "9CdRg7T", "Medium", "In Review", "James Carter", "2026-11-12T16:30", "2026-11-18", true, "country-code", country()],
    ["Tn8VcE04", "Northwind Analytics Inc", "2NwAn5K", "Medium", "Open", "Sarah Mitchell", "2026-11-12T15:55", "2026-11-18", true, "country-code", country()],
    ["Pb5HsJ77", "Bluegate Supply Co", "7BgSp3M", "Low", "In Review", "Emily Nguyen", "2026-11-12T15:12", "2026-11-19", true, "country-code", country(), { changesMidRun: true }],
    ["Gx2LqN36", "Pinecrest Senior Living", "5PcSl8R", "Medium", "Open", "James Carter", "2026-11-12T14:48", "2026-11-19", true, "country-code", country()],
    ["Rd9MwF63", "Ironwood Fabrication Inc", "3IwFb6D", "Low", "In Review", "David Kowalski", "2026-11-12T14:05", "2026-11-20", true, "country-code", country()],
    ["Yc4KbV19", "Lakeshore Credit Union", "8LsCu1V", "High", "In Review", "Sarah Mitchell", "2026-11-12T13:20", "2026-11-17", true, "country-code",
      country(W.conflict("the address service", "CA (Canada)"))],

    // Address changes: 5, all new, all routine ("Summarise these 5 address changes").
    ["Hs6NdQ42", "Riverside Medical Partners", "6RmPt4H", "Medium", "In Review", "Emily Nguyen", "2026-11-12T12:40", "2026-11-18", true, "address", [street("45 Oak St.", "45 Oak Street")]],
    ["Lv1QeT85", "Summit Peak Outfitters", "1SpOf9L", "Low", "Open", "James Carter", "2026-11-12T11:58", "2026-11-19", true, "address", [zip4("80202", "80202-1503")]],
    ["Jp3XaG27", "Copperline Telecom", "4ClTc2J", "Medium", "In Review", "Sarah Mitchell", "2026-11-12T11:16", "2026-11-18", true, "address",
      [street("1200 Market St Ste 400", "1200 Market Street, Suite 400"), zip4("94102", "94102-4801")]],
    ["Bz7FuW50", "Greenfield Organic Farms", "7GoFm5B", "Low", "In Review", "David Kowalski", "2026-11-12T10:34", "2026-11-20", true, "address",
      [street("Rte 9", "Route 9", W.match(["D&B", "Salesforce"]))]],
    ["Ue2CyH91", "Meridian Hotel Group", "2MhGr8U", "High", "In Review", "Emily Nguyen", "2026-11-12T09:50", "2026-11-17", true, "address",
      [street("88 W Lake Ave", "88 West Lake Avenue", W.match(["D&B", "Salesforce"]))]],

    // Spanish address tasks: 4, routine, not new (for "Assign the Spanish address tasks to Maria").
    ["Ea5GmR13", "Grupo Alameda SL", "3GaEs7A", "Medium", "Open", "Emily Nguyen", "2026-11-10T15:22", "2026-11-20", false, "spanish-address", [street("C/ Mayor 12", "Calle Mayor, 12", SPANISH)]],
    ["Ob8TrK66", "Bodegas Rioval SA", "6BrEs2O", "Low", "Open", "Emily Nguyen", "2026-11-10T14:40", "2026-11-20", false, "spanish-address", [street("Avda. de la Paz 3", "Avenida de la Paz, 3", SPANISH)]],
    ["Ci4WsP08", "Hotel Mirador Costa SL", "9HmEs4C", "Medium", "Open", "James Carter", "2026-11-10T13:05", "2026-11-23", false, "spanish-address", [street("Pº Marítimo 45", "Paseo Marítimo, 45", SPANISH)]],
    ["Nf9JzD32", "Farmacia Santa Lucía", "1FsEs6N", "Low", "Open", "Emily Nguyen", "2026-11-10T11:48", "2026-11-23", false, "spanish-address", [street("Pza. España 7", "Plaza de España, 7", SPANISH)]],

    // Other routine: 7. One due today; two new; one already resolved by Arjun Rao; one fails mid-run.
    ["Vt6RbM45", "Westbrook Capital Partners", "5WcCp3V", "High", "In Review", "Sarah Mitchell", "2026-11-10T10:12", "2026-11-13", false, null,
      [F("phone", "Phone", "edited", "3125550182", "+1 312 555 0182", W.format("the number is now in international format"))]],
    ["Mk1DhX78", "Halcyon Biotech Inc", "8HbIn1M", "Medium", "Open", "David Kowalski", "2026-11-12T17:05", "2026-11-19", true, null,
      [F("website", "Website", "edited", "halcyonbio.com", "https://www.halcyonbio.com", W.format("the domain is now a full web address"))]],
    ["Ag3PvC24", "Orchard Lane Bakery", "2OlBk9A", "Low", "Open", "James Carter", "2026-11-12T17:31", "2026-11-20", true, null,
      [F("email", "Email", "edited", "Orders@OrchardLane.com", "orders@orchardlane.com", W.format("the email address is now in lower case"))]],
    ["Iw7YnS59", "Tidewater Marine Services", "6TmSv2I", "Medium", "In Review", "Sarah Mitchell", "2026-11-09T16:20", "2026-11-18", false, null,
      [F("email", "Email", "edited", "Info@TidewaterMarine.com", "info@tidewatermarine.com", W.format("the email address is now in lower case"))], { resolvedBy: "arjun.rao" }],
    ["Sq5UjB82", "Brightpath Learning Centers", "4BlCn7S", "Low", "Open", "Emily Nguyen", "2026-11-09T14:02", "2026-11-23", false, null,
      [F("phone", "Phone", "edited", "(617) 555-0134", "+1 617 555 0134", W.format("the number is now in international format"))]],
    ["Xe2NgZ16", "Kingsley & Rowe LLP", "3KrLp5X", "Medium", "In Review", "James Carter", "2026-11-09T11:37", "2026-11-19", false, null,
      [F("website", "Website", "edited", "kingsleyrowe.com", "https://kingsleyrowe.com", W.match(["D&B", "Salesforce"]))]],
    ["Fo8LcY47", "Sterling Freight Lines", "7SfLn3F", "Medium", "Open", "David Kowalski", "2026-11-09T09:15", "2026-11-20", false, null, [zip4("60607", "60607-2214")], { failsMidRun: true }],

    // Other flagged: 2. Crestview is a company name change (always Needs review, D42) with a routine
    // website change in the same DCR, so it can't join a plan (D34) and shows Resubmit in 5C (D40).
    ["Cm6HrT29", "Crestview Holdings Inc", "4CvHd2C", "Medium", "In Review", "Emily Nguyen", "2026-11-11T16:10", "2026-11-19", false, null, [
      F("name", "Name", "edited", "Crestview Holdings Inc", "Crestview Meridian Holdings Inc", W.highImpact("The website in this request changes with it.")),
      F("website", "Website", "edited", "crestviewholdings.com", "crestviewmeridian.com", W.match(["D&B"], "Salesforce")),
    ]],
    ["Zr4QxA71", "Aurora Wellness Collective", "5AwCl8Z", "Medium", "Open", "Sarah Mitchell", "2026-11-11T15:44", "2026-11-19", false, null,
      [F("industry", "Industry", "added", null, "Health and wellness", W.newValue())]],
  ].map(([id, entity, entityId, priority, status, createdBy, createdOn, due, isNew, group, fields, script]) => ({
    id, type: "dcr", entity, entityId, entityType: "Organisation", priority, status, createdBy, createdOn, due,
    assignee: ME, isNew, group, step: "DCR Review", fields,
    script: { changesMidRun: false, resolvedBy: null, failsMidRun: false, ...script },
  }));

  // The Figma DCR keeps its own header copy (entity name, DCR ID, requester) from data.js.
  dcrs[0].meta = D.dcr;

  // Other task types, kept from the original Inbox rows so the agent's scope is visible.
  // The agent doesn't act on them (DCRs only). Dates moved into the demo week.
  const others = [
    ["pm",   "Acme Corporation", 2, "High",   "Sarah Mitchell", "2026-11-12T15:42", "Open",             "2026-11-24"],
    ["auth", "GlobalTech Inc",   0, "Medium", "James Carter",   "2026-11-12T11:30", "Pending Approval", "2026-11-21"],
    ["rdm",  "Product SKU-4502", 1, "Medium", "Sarah Mitchell", "2026-11-11T16:55", "Open",             "2026-11-25"],
    ["rfd",  "John D. Williams", 1, "High",   "David Kowalski", "2026-11-11T15:20", "Open",             "2026-11-24"],
    ["pm",   "Person A",         3, "Medium", "James Carter",   "2026-11-10T21:45", "Open",             "2026-11-26"],
    ["auth", "Nexus Healthcare", 0, "Medium", "James Carter",   "2026-11-10T16:05", "Open",             "2026-11-27"],
  ].map(([type, entity, more, priority, createdBy, createdOn, status, due], i) => ({
    id: `T${i + 1}`, type, entity, more, priority, createdBy, createdOn, status, due, assignee: ME, isNew: false, group: null,
  }));

  // Evidence behind some changes, for the evidence card (D41 to D43). Demo data, written for this
  // prototype. Outside checks are a concept: no real lookup happens. A change without an entry here
  // says "Not in this demo" rather than inventing evidence.
  const evidence = {
    "3nfvPH35": { system: "Reltio UI, Suggesting mode", fields: {
      companyType: {
        sources: [{ name: "D&B", value: "Limited Liability Company (LLC)", updated: "Aug 2026" }, { name: "Salesforce", value: "Limited Liability Company (LLC)", updated: "Sep 2026" }],
        validation: [{ rule: "Legal type is in the reference list", ok: false, detail: "\u201cGreen Corporation\u201d isn't a legal type in the reference list." }],
        outside: { source: "Company registry lookup", date: "13 Nov 2026", found: "No registry record for Green Corporation at this address.", matched: "Nothing matched" },
      },
      taxId: {
        sources: [{ name: "D&B", value: "06-1234567", updated: "Aug 2026" }],
        validation: [{ rule: "Tax ID format", ok: true }],
      },
    } },
    "Yc4KbV19": { system: "Salesforce", fields: {
      country: {
        sources: [{ name: "Address service", value: "CA", updated: "Oct 2026" }],
        validation: [{ rule: "Country agrees with the address", ok: false, detail: "The address service has CA (Canada) for this address." }],
      },
    } },
    "Cm6HrT29": { system: "Salesforce", note: "Renamed after the merger with Meridian Partners. The press release is linked in the request.", fields: {
      name: {
        sources: [{ name: "D&B", value: "Crestview Holdings Inc", updated: "Jun 2026" }],
        validation: [{ rule: "Name format", ok: true }],
        outside: { source: "News page", date: "4 Nov 2026", found: "Crestview Holdings and Meridian Partners announced a merger under the name Crestview Meridian Holdings.", matched: "The company name and the D-U-N-S number on this profile" },
      },
      website: {
        sources: [{ name: "D&B", value: "crestviewmeridian.com", updated: "Nov 2026" }, { name: "Marketing list", value: "crestviewholdings.com", updated: "Mar 2026" }],
        validation: [{ rule: "Web address format", ok: true }],
      },
    } },
  };

  window.QUEUE = {
    evidence,
    // Each customer ranks its sources once (D42, concept setting). Lower number = more trusted.
    ranking: { by: "your governance lead", on: "3 Nov 2026", order: ["D&B", "Salesforce", "Address service", "Reltio UI, Suggesting mode", "Marketing list"] },
    demoToday: "2026-11-13",
    reviewer: ME,
    // The repo's team plus the two people the agent's demo needs (PLAN.md D25)
    team: [...D.profile.workflow.users, "maria", "arjun.rao"],
    names: { maria: "Maria", "arjun.rao": "Arjun Rao" },
    types: { dcr: "Data Change Request Review", pm: "Potential Match Review", auth: "Authoring", rdm: "RDM Data Change Request Review", rfd: "Recommend for Delete" },
    groups: { "country-code": "Country code US to USA", address: "Address changes", "spanish-address": "Spanish address tasks" },
    // How the agent's brief and plans talk about each group
    groupText: { "country-code": "only change a country code", address: "change an address", "spanish-address": "change a Spanish address" },
    groupNoun: { "country-code": "country code change", address: "address change", "spanish-address": "Spanish address change" },
    tasks: [...dcrs, ...others],
  };
})();
