/*
 * The agent's message patterns (PLAN.md D47). One pattern per situation, filled from the data,
 * so a change to any attribute gets the same clear sentence. The research plan's "Message guide"
 * tab lists the same patterns with their rules and test cases: keep the two in step.
 *
 * Wording rules for every pattern:
 *   1. Name the source, never just "a source".
 *   2. Show the values the reviewer needs to compare.
 *   3. Say what to do next when there's something to do.
 *   4. Never say "verified" or "confirmed" about the agent's own checks.
 *   5. One or two short sentences. No system words ("validation", "conflict", "resolved").
 */
(function () {
  const list = (a) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);
  const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);
  // A field's label as it reads mid-sentence: "the tax ID", "the company type", "the street address"
  const SPOKEN = { "Address Line 1": "street address", Phone: "phone number", Name: "company name", Email: "email address" };
  const spoken = (f) => SPOKEN[f.label] || f.label.split(" ").map((w) => (/^[A-Z]{2,}$/.test(w) ? w : w.toLowerCase())).join(" ");
  const the = (f) => `the ${spoken(f)}`;
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const val = (x) => (x == null || x === "" ? "empty" : String(x));

  // Why a change gets its signal. Each pattern carries its own signal, so the chip and the reason
  // can never disagree. make(field) writes the sentence.
  const why = {
    // S1 · High confidence · only the format changes
    format: (how) => ({ rule: "S1", confidence: "high",
      make: () => `Only the format changes: ${how}.` }),
    // S2 · High confidence · other sources on the profile already hold the new value. A source only
    // counts if it ranks at or above the system that sent the change (D42).
    match: (sources, sender) => ({ rule: "S2", confidence: "high",
      make: (f) => `${cap(list(sources))} on this profile already ${sources.length > 1 ? "have" : "has"} this ${spoken(f)}${sender ? `, and ${sources.length > 1 ? "they rank" : "it ranks"} above ${sender}, which sent the change` : ""}.` }),
    // S3 · Needs review · another source disagrees
    conflict: (source, theirs) => ({ rule: "S3", confidence: "review",
      make: (f) => `${cap(source)} on this profile says ${the(f)} is ${theirs}, not ${val(f.proposed)}. Check which is right before approving.` }),
    // S4 · Needs review, always · the field is on the customer's high-impact list (names, legal type, Tax ID, ownership)
    highImpact: (extra) => ({ rule: "S4", confidence: "review",
      make: (f) => `${cap(the(f))} is on your high-impact list, so it always needs your review.${extra ? ` ${extra}` : ""}` }),
    // S5 · Not enough signal · a new value with nothing to compare
    newValue: () => ({ rule: "S5", confidence: "notvalidated",
      make: (f) => `No other source on this profile has ${the(f)}, so I have nothing to compare it with. Check the requester's note, or ask them.` }),
    // S6 · Not enough signal · a removal
    deletion: () => ({ rule: "S6", confidence: "notvalidated",
      make: (f) => `This removes ${the(f)}, and I can't check a removal. Make sure the requester says why.` }),
    // S8 · High confidence · agrees with other details on the same record (from the Figma reasons, 28 Nov)
    related: (detail) => ({ rule: "S8", confidence: "high",
      make: () => `This agrees with other details on this profile: ${detail}.` }),
    // S9 · High confidence · an outside reference lists the new value (checked from outside, not held on the profile)
    reference: (ref, what) => ({ rule: "S9", confidence: "high",
      make: (f) => `${cap(ref)} lists ${val(f.proposed)} as ${what}.` }),
    // S10 · Needs review · an outside reference disagrees
    referenceConflict: (ref, theirs) => ({ rule: "S10", confidence: "review",
      make: (f) => `${cap(ref)} lists ${the(f)} as ${theirs}, not ${val(f.proposed)}. Check which is right before approving.` }),
    // S11 · High confidence · within the usual range for this kind of record
    range: (detail) => ({ rule: "S11", confidence: "high",
      make: (f) => `${cap(the(f))} is within the usual range: ${detail}.` }),
    // S7 · Needs review · edited after the plan was prepared, and the new value has a problem
    editedAfterPlan: (problem) => ({ rule: "S7", confidence: "review",
      make: () => `The requester edited this after I prepared your plan. ${problem}` }),
  };

  // What happened to one item in a run. Shown after "Not approved:" (or "Not rejected:", "Not sent back:").
  const outcome = {
    // O2 · the request changed between the plan and applying it
    edited: () => "the requester edited it after I prepared this plan. Open it to review the new version.",
    // O3 · someone else decided it first
    decidedBy: (who) => `${who} already decided it.`,
    decided: () => "it was already decided.",
    // O4 · saving failed
    failed: () => "it couldn't be saved. Try again.",
    // O5 · the plan was stopped first
    notStarted: () => "you stopped the plan before I reached it.",
  };

  window.MSG = { why, outcome, the, spoken, cap };
})();
