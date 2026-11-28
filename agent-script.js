/*
 * The Inbox agent's scripted brain (PLAN.md section 7). Concept, demo only.
 *
 * Each intent: id, phrases (matched in order against the lower-cased input), an optional
 * chip label (shown as a suggestion under the input), its level, and a handler.
 * Handlers get `ctx` from agent.js and answer with cards. Buttons on cards name an intent id.
 * Anything that matches nothing gets the fallback: "I can't do that in this demo yet."
 * Every number is counted from the queue when it's said, never written into the copy.
 *
 * Built so far: brief (stage 2); where to start, plain-words filters and "which do you mean?"
 * (stage 3); summaries with the evidence card (stage 4); plan a look-alike group and approve or
 * reject it (5A); open a field (5B); send one change back (5C); stop; the agent says no to
 * "approve everything"; assign with Change back, a message to the requester, "where is it?" and
 * the wrap-up (stage 6 and 7).
 */
(function () {
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const verbFor = (n, one, many) => (n === 1 ? one : many);

  // The look-alike group with the most open DCRs
  function topGroup(ctx) {
    const open = ctx.h.openDcrs();
    return Object.keys(ctx.queue.groups).map((g) => ({ g, ids: open.filter((t) => t.group === g).map((t) => t.id) }))
      .sort((a, b) => b.ids.length - a.ids.length)[0];
  }
  const dueBy = (ctx) => ctx.h.openDcrs().filter((t) => t.due <= ctx.app.today()); // urgent = due today or overdue (D16)

  // ---------- Stage 2: the brief ----------
  function brief(ctx, opts) {
    const { h } = ctx, open = h.openDcrs();
    const fresh = open.filter((t) => t.isNew).length;
    const due = dueBy(ctx), overdue = due.filter((t) => t.due < ctx.app.today()).length;
    const top = topGroup(ctx);
    const routine = top.ids.filter((id) => h.signalOf(id) === "high").length, flagged = top.ids.length - routine;
    const dueText = overdue ? "due today or overdue" : "due today";
    const facts = [
      { n: fresh, text: plural(fresh, "new task").replace(/^\d+ /, "") },
      { n: due.length, text: dueText },
    ];
    if (top.ids.length > 1) facts.push({ n: top.ids.length, text: `DCRs ${ctx.queue.groupText[top.g]}. `,
      strong: `${routine} ${verbFor(routine, "looks", "look")} routine${flagged ? `, ${flagged} ${verbFor(flagged, "needs", "need")} review` : ""}.` });
    const buttons = [];
    if (due.length) buttons.push({ label: `Review the ${due.length} ${dueText}`, intent: "due-today" });
    if (top.ids.length > 1) buttons.push({ label: `Handle the ${top.ids.length} together`, intent: "plan-group", arg: top.g });
    buttons.push({ label: "Show all", intent: "show-all" });
    ctx.say({ kind: "brief", title: "Since yesterday", facts, buttons,
      how: "I counted your open data change requests: new since yesterday, due by today, and changes that look alike. Nothing was changed." }, opts);
  }

  // ---------- Stage 5A: a plan for a look-alike group ----------
  function planGroup(ctx, g) {
    const { h, queue } = ctx;
    g = g || topGroup(ctx).g;
    const ids = h.openDcrs().filter((t) => t.group === g).map((t) => t.id);
    const ready = ids.filter((id) => h.signalOf(id) === "high").slice(0, h.CAP), flagged = ids.filter((id) => h.signalOf(id) !== "high");
    if (!ready.length) {
      ctx.say({ kind: "status", title: "Nothing routine left here", body: `None of the open ${queue.groups[g].toLowerCase()} tasks can go in a plan. ${flagged.length ? "The rest need your review." : ""}`.trim(),
        how: "Only high-confidence changes can go in a plan.", buttons: ctx.canDo() });
      return;
    }
    const f = h.fieldsOf(ready[0])[0];
    const same = ready.every((id) => { const x = h.fieldsOf(id); return x.length === 1 && x[0].label === f.label && x[0].original === f.original && x[0].value === f.value; });
    const meta = same ? `Each changes only ${f.label}, from ${f.original} to ${f.value}.` : "Similar changes, grouped together.";
    const p = ctx.makePlan({ title: `${queue.groups[g]}: ${plural(ids.length, "task")}`, meta, noun: queue.groupNoun[g],
      reasonWhy: same ? `each changes only ${f.label}, from ${f.original} to ${f.value}` : "they make the same kind of change",
      ids: ready, flagged, filter: { group: g } });
    ctx.showPlan(p);
  }

  // ---------- The agent says no ----------
  function approveAll(ctx) {
    const { h } = ctx, open = h.openDcrs();
    const routine = open.filter((t) => h.signalOf(t.id) === "high").map((t) => t.id);
    const flagged = open.filter((t) => h.signalOf(t.id) !== "high").map((t) => t.id);
    const chunks = [];
    for (let i = 0; i < routine.length; i += h.CAP) chunks.push(routine.slice(i, i + h.CAP));
    const plans = chunks.map((ids, i) => ctx.makePlan({
      title: chunks.length > 1 ? `Routine changes: plan ${i + 1} of ${chunks.length}` : "Routine changes",
      meta: "Every change in this plan is high confidence.", noun: "routine change",
      reasonWhy: "every change in it is high confidence", ids, flagged: [] }));
    const body = [
      routine.length ? `I can approve the ${routine.length} routine ${verbFor(routine.length, "change", "changes")}${chunks.length > 1 ? `, in ${chunks.length} plans because a plan holds ${h.CAP} at most` : ", in one plan"}.` : "",
      flagged.length ? `${flagged.length} ${verbFor(flagged.length, "needs", "need")} your judgment, so I'll open ${verbFor(flagged.length, "it", "those")} for you instead.` : "",
    ].filter(Boolean).join(" ");
    ctx.say({ kind: "list", title: "I won't approve everything in one go", body,
      how: "Approvals can't be undone, so I never put a change that needs review into a plan, and I never offer one button for everything.",
      sections: flagged.length ? [{ title: `Need your judgment · ${flagged.length}`, rows: flagged.map((id) => ({ id, flag: true, line: h.why(id) })) }] : [],
      buttons: plans.map((p, i) => ({ label: chunks.length > 1 ? `Show plan ${i + 1} of ${chunks.length} · ${plural(p.ids.length, "task")}` : `Show the plan · ${plural(p.ids.length, "task")}`, intent: "show-plan", arg: p.id })) });
  }

  // ---------- Finding what the reviewer means ----------
  // An open DCR is named by its first word ("groton", "crestview", "lakeshore").
  const firstWord = (t) => t.entity.toLowerCase().split(/[\s-]+/)[0].replace(/[^a-z0-9]/g, "");
  function tasksNamed(ctx, text) {
    return ctx.h.openDcrs().filter((t) => { const w = firstWord(t); return w.length >= 4 && new RegExp(`\\b${w}\\b`).test(text); });
  }
  // Fields by label, in the given tasks: "tax id", "company type", "address" (for Address Line 1)
  function fieldsNamed(ctx, text, ids) {
    const out = [];
    ids.forEach((id) => ctx.h.fieldsOf(id).forEach((f) => {
      const l = f.label.toLowerCase(), short = l.replace(/ line 1$/, "");
      if (new RegExp(`\\b(${l}|${short})\\b`).test(text)) out.push({ id, fid: f.id, f });
    }));
    return out;
  }
  // Prefer flagged changes when a label matches many tasks ("the tax id change")
  const byRisk = (ctx, list) => [...list].sort((a, b) => (a.f.confidence === "high") - (b.f.confidence === "high"));
  const GROUP_WORDS = [["spanish", "spanish-address"], ["country code", "country-code"], ["address", "address"]];
  const groupIn = (text) => (GROUP_WORDS.find(([w]) => text.includes(w)) || [])[1] || null;
  const flaggedIds = (ctx) => ctx.h.openDcrs().filter((t) => ctx.h.signalOf(t.id) !== "high").map((t) => t.id);

  // ---------- Stage 3: where to start ----------
  function triage(ctx) {
    const { h, queue } = ctx, due = dueBy(ctx).map((t) => t.id);
    const judge = flaggedIds(ctx).filter((id) => !due.includes(id));
    const groups = Object.keys(queue.groups).map((g) => ({ g, ids: h.openDcrs().filter((t) => t.group === g && !due.includes(t.id)).map((t) => t.id) })).filter((x) => x.ids.length > 1);
    const sections = [];
    if (due.length) sections.push({ title: `1 · Due today · ${due.length}`, rows: due.map((id) => ({ id, flag: h.signalOf(id) !== "high", chip: h.signalOf(id), line: h.changeLine(id, h.riskiest(id)), reason: "Due today, so it comes first." })) });
    if (judge.length) sections.push({ title: `${sections.length + 1} · Need your judgment · ${judge.length}`, rows: judge.map((id) => ({ id, flag: true, chip: h.signalOf(id), line: h.changeLine(id, h.riskiest(id)) })) });
    if (groups.length) sections.push({ title: `${sections.length + 1} · Can go in a plan`, rows: groups.map((x) => {
      const r = x.ids.filter((id) => h.signalOf(id) === "high").length;
      return { id: x.ids[0], name: queue.groups[x.g], noOpen: true, line: `${plural(x.ids.length, "task")}, ${r} routine` };
    }) });
    const buttons = [];
    if (due.length) buttons.push({ label: `Review the ${due.length} due today`, intent: "due-today" });
    groups.forEach((x) => buttons.push({ label: `Plan the ${queue.groups[x.g].toLowerCase()}`, intent: "plan-group", arg: x.g }));
    ctx.say({ kind: "list", title: "Where I'd start", body: "What's due first, then the changes that need your judgment, then routine groups as plans.",
      how: "Due today or overdue comes first, then anything flagged, then groups of look-alike routine changes. Priority orders tasks within each step. You can start anywhere.",
      sections, buttons });
  }
  function needJudgment(ctx) {
    const { h } = ctx, ids = flaggedIds(ctx);
    ctx.say({ kind: "list", title: `${plural(ids.length, "task")} need your judgment`, body: ids.length ? "None of these can go in a plan. Open one, or ask me to summarise it." : "Nothing is flagged right now.",
      how: "These have at least one change marked Needs review or Not enough signal.",
      sections: ids.length ? [{ title: "Needs your judgment", rows: ids.map((id) => ({ id, flag: true, chip: h.signalOf(id), line: h.changeLine(id, h.riskiest(id)), reason: h.riskiest(id).reasoning })) }] : [] });
  }

  // ---------- Stage 3: plain words set the Inbox's own filters ----------
  function filter(ctx, text) {
    const F = {}, said = [], left = [];
    const pr = text.match(/\b(high|medium|low)[- ]?priority\b/); if (pr) { F.priority = cap(pr[1]); said.push(`Priority: ${cap(pr[1])}`); }
    if (/\boverdue\b/.test(text)) { F.due = "overdue"; said.push("Overdue"); }
    else if (/\bdue today\b/.test(text)) { F.due = "today"; said.push("Due today"); }
    else if (/\b(this|next) week\b|\bnext 7 days\b/.test(text)) { F.due = "week"; said.push("Due in the next 7 days"); }
    const g = groupIn(text); if (g) { F.group = g; said.push(ctx.queue.groups[g]); }
    if (/\bdcrs?\b|data change/.test(text)) { F.type = "dcr"; said.push("Data change requests"); }
    const named = tasksNamed(ctx, text);
    if (named.length === 1) { F.q = named[0].entity; said.push(named[0].entity); }
    if (/\b(us|usa|american|uk|spanish|german) (entities|companies|customers)\b/.test(text)) left.push("an entity's country");
    if (!said.length) return clarify(ctx, text);
    ctx.app.setInboxFilters(F);
    const n = ctx.app.visibleTasks().length;
    ctx.say({ kind: "status", title: "I've filtered your Inbox",
      body: `${said.join(" · ")}. ${plural(n, "task")} ${n === 1 ? "matches" : "match"}.${left.length ? ` I can't filter by ${left.join(" or ")} in this demo, so I left that out.` : ""}`,
      how: "I set the Inbox's own filters, shown as chips above the list. You can change or clear them like any filter. Nothing in your tasks changed.",
      buttons: [{ label: "Clear filters", intent: "show-all" }] });
  }
  function filterGroup(ctx, g) {
    ctx.app.setInboxFilters({ group: g });
    const n = ctx.app.visibleTasks().length;
    ctx.say({ kind: "status", title: "I've filtered your Inbox", body: `${ctx.queue.groups[g]}. ${plural(n, "task")} ${n === 1 ? "matches" : "match"}.`,
      how: "I set the Inbox's own group filter. Nothing in your tasks changed.",
      buttons: [{ label: `Handle the ${n} together`, intent: "plan-group", arg: g }, { label: "Clear filters", intent: "show-all" }] });
  }
  // "The US ones": ask instead of guessing (Review Flow, stage 3)
  function clarify(ctx) {
    const { queue } = ctx;
    ctx.say({ kind: "clarify", title: "Which tasks do you mean?", body: "I'd rather ask than guess. Pick one, or say it another way.",
      how: "Your request could match more than one set of tasks, so nothing was changed.",
      buttons: [...Object.keys(queue.groups).map((g) => ({ label: queue.groups[g], intent: "filter-group", arg: g })), { label: "Everything due today", intent: "due-today" }] });
  }

  // ---------- Stage 4: what changes, and how sure ----------
  function sentence(f) {
    if (f.confidence === "review") return `${f.label} needs review.`;
    const what = f.change === "deleted" ? "deletion" : f.change === "added" && f.original == null ? "addition" : "change";
    return `The ${f.label} ${what} has not enough signal.`;
  }
  function summarise(ctx, text) {
    const { h, queue } = ctx;
    let ids = tasksNamed(ctx, text).map((t) => t.id);
    let g = ids.length ? null : groupIn(text);
    if (!ids.length && !g && /\b(these|this group|them)\b/.test(text)) g = ctx.app.state().inboxFilter.group !== "all" ? ctx.app.state().inboxFilter.group : null;
    if (!ids.length && !g && ctx.app.selection().length) ids = ctx.app.selection().filter((id) => h.task(id) && h.task(id).type === "dcr" && h.isOpen(id));
    if (g) ids = h.openDcrs().filter((t) => t.group === g).map((t) => t.id);
    if (!ids.length) {
      ctx.say({ kind: "clarify", title: "Which tasks should I summarise?", body: "Name a company, a group, or select rows in the Inbox first.",
        how: "Nothing matched, so I asked instead of guessing.",
        buttons: [{ label: "Summarise Groton-Mystic", intent: "summarise-task", arg: "3nfvPH35" }, ...Object.keys(queue.groups).map((x) => ({ label: `Summarise ${queue.groups[x].toLowerCase()}`, intent: "summarise-group", arg: x }))] });
      return;
    }
    const items = ids.flatMap((id) => h.fieldsOf(id).map((f) => ({ id, fid: f.id, f })));
    const flagged = items.filter((x) => x.f.confidence !== "high"), routine = items.length - flagged.length;
    const one = ids.length === 1, t = h.task(ids[0]);
    const body = [
      one ? flagged.map((x) => sentence(x.f)).join(" ") : flagged.length ? `${plural(flagged.length, "change")} ${flagged.length === 1 ? "needs" : "need"} your judgment.` : "",
      flagged.length ? `The other ${routine} ${routine === 1 ? "looks" : "look"} routine.` : routine === 1 ? "It looks routine." : `All ${routine} changes look routine.`,
    ].filter(Boolean).join(" ");
    const failed = items.filter((x) => h.failedChecks(x.id, x.fid).length).length;
    const buttons = [];
    if (g && !flagged.length) buttons.push({ label: `Put the ${ids.length} in a plan`, intent: "plan-group", arg: g });
    ctx.say({ kind: "summary", title: one ? `${plural(items.length, "change")} in ${t.entity}` : `${plural(ids.length, "task")}: ${g ? queue.groups[g].toLowerCase() : "your selection"}`,
      body: `${body}${failed ? ` ${plural(failed, "change")} failed a check.` : ""}`, multi: !one,
      items: [...flagged, ...items.filter((x) => x.f.confidence === "high")].map(({ id, fid }) => ({ id, fid })),
      how: "Each line is copied from the request, with its confidence signal and reason. Evidence shows what's behind it. Outside checks are a concept in this demo, on demo data.",
      buttons });
  }
  function explain(ctx, text) {
    const { h } = ctx;
    const scope = tasksNamed(ctx, text).map((t) => t.id);
    const hits = byRisk(ctx, fieldsNamed(ctx, text, scope.length ? scope : h.openDcrs().map((t) => t.id)));
    if (!hits.length) return summarise(ctx, text);
    const x = hits[0];
    const state = { review: "needs review", notvalidated: "has not enough signal", high: "is high confidence" }[x.f.confidence];
    ctx.say({ kind: "summary", title: `Why ${x.f.label} in ${h.task(x.id).entity} ${state}`, body: x.f.reasoning, multi: false,
      items: [{ id: x.id, fid: x.fid }], open: new Set([`${x.id}:${x.fid}`]),
      how: "The reason is the one stored with the change. The evidence below is what it rests on." });
  }

  // ---------- 5B: open the change in the Review DCR panel ----------
  function openField(ctx, text) {
    const { h } = ctx;
    const scope = tasksNamed(ctx, text).map((t) => t.id);
    const hits = byRisk(ctx, fieldsNamed(ctx, text, scope.length ? scope : h.openDcrs().map((t) => t.id)));
    if (!hits.length && scope.length === 1) return ctx.openField(scope[0]);
    if (!hits.length) return clarify(ctx);
    const x = hits[0];
    const c = ctx.say({ kind: "status", title: `Opened ${x.f.label} in ${h.task(x.id).entity}`, body: "It's highlighted in the review panel. Decide it there. I'm in the rail on the right.",
      how: "I only navigate here. The decision happens in the screen built for it." }, { quiet: true });
    ctx.openField(x.id, x.fid, c.id);
  }

  // ---------- 5C: send one change back, with a drafted comment ----------
  function draftFor(f) {
    if (f.change === "deleted") return `Please attach a document that confirms ${f.label} should be removed, then resubmit. I can't approve deleting it without one.`;
    if (f.label === "Name") return "The new name doesn't match the registered name for this company yet. Please attach the merger or registration document, then resubmit.";
    return `Please check ${f.label}. ${String(f.reasoning || "").split(". ")[0].replace(/\.$/, "")}. Attach a source that confirms the new value, then resubmit.`;
  }
  function sendBack(ctx, text) {
    const { h } = ctx;
    const scope = tasksNamed(ctx, text).map((t) => t.id);
    const hits = byRisk(ctx, fieldsNamed(ctx, text, scope.length ? scope : h.openDcrs().map((t) => t.id)));
    if (!hits.length) return clarify(ctx);
    const x = hits[0];
    ctx.say({ kind: "reject", taskId: x.id, fieldId: x.fid, comment: draftFor(x.f), state: "open",
      title: `Send ${x.f.label} back to the requester?`,
      how: "The comment is an AI draft. Nothing is sent until you send it. Sending works like Resubmit in the Review DCR panel: the change goes back with your comment, and the request's other changes are applied." });
  }

  const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);

  // ---------- Stage 6: assign ----------
  const teammates = (ctx) => ctx.queue.team.filter((u) => u !== ctx.queue.reviewer);
  const personIn = (ctx, text) => teammates(ctx).find((u) => new RegExp(`\\b${u.split(".")[0]}\\b`).test(text)) || null;
  // Which tasks a request means: a company, a group, due today, or the rows ticked in the Inbox
  function tasksMeant(ctx, text) {
    const { h } = ctx;
    const named = tasksNamed(ctx, text).map((t) => t.id); if (named.length) return named;
    const g = groupIn(text); if (g) return h.openDcrs().filter((t) => t.group === g).map((t) => t.id);
    if (/\bdue today\b/.test(text)) return dueBy(ctx).map((t) => t.id);
    if (/\b(flagged|risky|need (my )?(review|judgment))\b/.test(text)) return flaggedIds(ctx);
    const sel = ctx.app.selection().filter((id) => h.isOpen(id));
    if (sel.length) return sel;
    const f = ctx.app.state().inboxFilter.group;
    if (/\b(these|them|those)\b/.test(text) && f && f !== "all") return h.openDcrs().filter((t) => t.group === f).map((t) => t.id);
    return [];
  }
  function assign(ctx, text, user, ids) {
    const { h, queue } = ctx;
    ids = ids || tasksMeant(ctx, text); user = user || personIn(ctx, text);
    if (!ids.length) {
      ctx.say({ kind: "clarify", title: user ? `Which tasks should go to ${h.person(user)}?` : "Which tasks should I assign?", body: "Name a company or a group, or tick rows in the Inbox first.",
        how: "Nothing matched, so I asked instead of guessing.",
        buttons: Object.keys(queue.groups).map((g) => ({ label: queue.groups[g], intent: "assign-pick", arg: `${user || ""}|${h.openDcrs().filter((t) => t.group === g).map((t) => t.id).join(",")}` })) });
      return;
    }
    if (!user) {
      ctx.say({ kind: "clarify", title: `Who should get ${ids.length === 1 ? "it" : `these ${ids.length}`}?`, body: "Pick someone on your team.",
        how: "You didn't name anyone, so I asked.",
        buttons: teammates(ctx).slice(0, 6).map((u) => ({ label: h.person(u), intent: "assign-pick", arg: `${u}|${ids.join(",")}` })) });
      return;
    }
    ctx.say({ kind: "assign", title: `Assign ${plural(ids.length, "task")} to ${h.person(user)}?`, ids, user, state: "open",
      how: "Assigning can be changed back, so I only show a light preview. Balancing work across the team isn't part of this concept." });
  }

  // ---------- Stage 6: a message to the requester ----------
  const firstName = (ctx, id) => { const n = ctx.h.person(ctx.h.requester(id).replace(/@.*/, "")).split(" ")[0]; return n.length > 1 ? n : ""; };
  function draftMessage(ctx, id) {
    const { h } = ctx, t = h.task(id), d = ctx.app.state().dcrs[id], hi = firstName(ctx, id) ? `Hi ${firstName(ctx, id)}, ` : "Hi, ";
    if (d.resolved && d.resolved.kind === "resubmitted") {
      const back = d.fields.filter((f) => f.status === "rejected").map((f) => MSG.the(f)).join(" and ");
      return `${hi}a quick reminder about ${t.entity}: I sent ${back} back to you with a comment. Could you update it and resubmit when you can?`;
    }
    const f = h.riskiest(id);
    if (f.rule === "S5") return `${hi}could you share where the new ${MSG.spoken(f)} for ${t.entity} comes from? No other source on the profile has it, so a link or a document would help me approve it.`;
    if (f.rule === "S6") return `${hi}could you tell me why ${MSG.the(f)} for ${t.entity} should be removed? A short note or a document would help me decide.`;
    if (f.rule === "S3" || f.rule === "S10") return `${hi}about your request for ${t.entity}: ${f.reasoning.charAt(0).toLowerCase() + f.reasoning.slice(1).replace(/ Check which is right before approving\.$/, "")} Could you confirm which value is right?`;
    return `${hi}I have a question about your request for ${t.entity}. Could you confirm the change to ${MSG.the(f)} and share a source if you have one?`;
  }
  function message(ctx, text, id) {
    const { h } = ctx;
    if (!id) {
      const all = ctx.app.tasks().filter((t) => t.type === "dcr");
      const named = all.filter((t) => { const w = firstWord(t); return w.length >= 4 && new RegExp(`\\b${w}\\b`).test(text); });
      id = named.length ? named[0].id : (tasksMeant(ctx, text)[0] || null);
    }
    if (!id) {
      ctx.say({ kind: "clarify", title: "Which request is it about?", body: "Name the company, for example \u201cask the requester about Aurora\u201d.", how: "Nothing matched, so I asked instead of guessing.",
        buttons: flaggedIds(ctx).slice(0, 4).map((x) => ({ label: h.task(x).entity, intent: "message-task", arg: x })) });
      return;
    }
    ctx.say({ kind: "message", title: `Message to ${h.person(h.requester(id).replace(/@.*/, ""))}`, taskId: id, to: h.person(h.requester(id).replace(/@.*/, "")), text: draftMessage(ctx, id), state: "open",
      how: "The message is an AI draft based on the request and its signal. Nothing is sent until you send it. In this demo, sending adds it to the task and to Activity." });
  }

  // ---------- Stage 6: where is it? ----------
  function whereIs(ctx, text) {
    const { h } = ctx, st = ctx.app.state();
    const all = ctx.app.tasks().filter((t) => t.type === "dcr");
    const t = all.find((x) => { const w = firstWord(x); return w.length >= 4 && new RegExp(`\\b${w}\\b`).test(text); });
    if (!t) { ctx.say({ kind: "clarify", title: "Which request do you mean?", body: "Name the company, for example \u201cwhere is the Crestview request?\u201d", how: "Nothing matched, so I asked instead of guessing." }); return; }
    const d = st.dcrs[t.id], r = d.resolved, lines = [];
    const by = (u) => ctx.queue.names[u] || h.person(u);
    if (r && r.by) lines.push(`${by(r.by)} already decided it.`);
    else if (r && r.kind === "resubmitted") lines.push(`You sent it back to ${h.person(h.requester(t.id).replace(/@.*/, ""))}: ${plural(r.rejected, "change")} went back, ${r.applied} ${r.applied === 1 ? "was" : "were"} applied. It's waiting for them to resubmit.`);
    else if (r && r.kind === "rejected") lines.push(`You rejected it. It went back to ${h.person(h.requester(t.id).replace(/@.*/, ""))} with your comment.`);
    else if (r) lines.push(`You approved it${r.via ? " with the Inbox agent" : ""}${r.plan ? `, in the plan \u201c${r.plan}\u201d` : ""}.`);
    else {
      const who = ctx.app.assigneeOf(t.id);
      if (who !== ctx.queue.reviewer) lines.push(`It's assigned to ${h.person(who)}, under Team in your Inbox.`);
      else lines.push(`It's open in your Inbox, due ${new Date(`${t.due}T12:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}.`);
      if (d.changed) lines.push("The requester edited it after your plan, so it needs your review.");
      else lines.push(h.riskiest(t.id).reasoning);
    }
    ctx.app.messagesOf(t.id).forEach((m) => lines.push(`You messaged ${m.to}: \u201c${m.text.length > 80 ? `${m.text.slice(0, 80)}\u2026` : m.text}\u201d`));
    ctx.say({ kind: "list", title: `Where ${t.entity} is`, body: lines.join(" "),
      how: "This comes from the task's own history in this demo: decisions, assignments and messages.",
      sections: r ? [] : [{ title: "The request", rows: [{ id: t.id, flag: h.signalOf(t.id) !== "high", chip: h.signalOf(t.id), line: h.changeLine(t.id, h.riskiest(t.id)) }] }] });
  }

  // ---------- Stage 7: wrap up ----------
  function wrapUp(ctx) {
    const { h } = ctx, st = ctx.app.state(), me = ctx.queue.reviewer;
    const dcrs = ctx.app.tasks().filter((t) => t.type === "dcr");
    const mine = (k) => dcrs.filter((t) => { const r = st.dcrs[t.id].resolved; return r && !r.by && r.kind === k; });
    const approved = mine("approved"), rejected = mine("rejected"), back = mine("resubmitted");
    const assigned = Object.keys(st.assigned).filter((id) => st.assigned[id] !== me);
    const messaged = Object.keys(st.messages);
    const left = h.openDcrs(), flagged = left.filter((t) => h.signalOf(t.id) !== "high");
    const done = [[approved.length, "approved"], [rejected.length, "rejected"], [back.length, "sent back"], [assigned.length, "assigned to others"], [messaged.length, "messaged"]]
      .filter(([n]) => n).map(([n, w]) => `${n} ${w}`).join(" · ");
    const waiting = [...rejected, ...back].map((t) => ({ id: t.id, line: `Waiting for ${h.person(h.requester(t.id).replace(/@.*/, ""))} to resubmit` }))
      .concat(messaged.filter((id) => h.isOpen(id)).map((id) => ({ id, line: "You asked the requester a question" })));
    ctx.say({ kind: "list", title: "Your session so far", body: `${done || "Nothing decided yet."}. ${left.length ? `${plural(left.length, "task")} still yours, ${flagged.length} of them flagged.` : "Your Inbox is clear."}`,
      how: "Counted from what happened in this demo session, with you or through me. Everything is also in Activity.",
      sections: [
        ...(waiting.length ? [{ title: `Waiting on requesters · ${waiting.length}`, rows: waiting }] : []),
        ...(flagged.length ? [{ title: `Still yours, flagged · ${flagged.length}`, rows: flagged.map((t) => ({ id: t.id, flag: true, chip: h.signalOf(t.id), line: h.changeLine(t.id, h.riskiest(t.id)) })) }] : []),
      ],
      buttons: [{ label: "See it all in Activity", intent: "activity" }, ...(left.length - flagged.length > 1 ? [{ label: "Plan the routine ones", intent: "approve-all" }] : [])] });
  }

  const intents = [
    {
      id: "stop", level: "prepare",
      phrases: [/^stop\b/, /\bstop (the|this) (run|plan)\b/],
      run(ctx) {
        const r = ctx.stopAll();
        ctx.say({ kind: "status", title: r.length ? "Stopping after the current item" : "Nothing is running", body: r.length ? "I'll finish the item I'm on, then list what was applied and what wasn't started." : "There's no plan running right now.",
          how: "Stop never leaves an item half done." });
      },
    },
    {
      id: "brief", level: "prepare", chip: "What's new?",
      phrases: [/\bwhat(s| is) new\b/, /\bwhat came in\b/, /\bbrief\b/, /\bovernight\b/, /\bsince yesterday\b/],
      run: (ctx) => brief(ctx),
    },
    {
      id: "due-today", level: "prepare",
      phrases: [/\bdue today\b/, /\burgent\b/, /\boverdue\b/, /\bwhat(s| is) due\b/],
      run(ctx) {
        const { h } = ctx, due = dueBy(ctx);
        ctx.app.setInboxFilters({ due: "today" });
        ctx.say({ kind: "list", title: `${plural(due.length, "task")} due today`,
          body: due.length ? "I've filtered your Inbox to them." : "Nothing is due today.",
          how: "In this demo, due today or overdue counts as urgent. Priority orders tasks but doesn't make them urgent.",
          sections: due.length ? [{ title: "Due today", rows: due.map((t) => ({ id: t.id, flag: h.signalOf(t.id) !== "high", chip: h.signalOf(t.id), line: h.changeLine(t.id, h.riskiest(t.id)) })) }] : [] });
      },
    },
    {
      id: "plan-group", level: "plan",
      phrases: [/\bhandle (the )?(\d+ |seven )?(together|of them)\b/, /\bcountry codes?\b/, /\bapprove the (\d+|six|seven)\b/],
      run: (ctx, g) => planGroup(ctx, g),
    },
    {
      id: "approve-all", level: "plan",
      phrases: [/\bapprove (everything|all|them all|every)\b/, /\bapprove it all\b/],
      run: (ctx) => approveAll(ctx),
    },
    {
      id: "send-back", level: "propose",
      phrases: [/\b(reject|send back|return)\b/],
      run: (ctx, arg, text) => sendBack(ctx, text || ""),
    },
    {
      id: "open-field", level: "prepare",
      phrases: [/^(open|go to|jump to|take me to)\b/],
      run: (ctx, arg, text) => openField(ctx, text || ""),
    },
    {
      id: "explain", level: "prepare",
      phrases: [/^why\b/, /\bwhy (is|was|does)\b/],
      run: (ctx, arg, text) => explain(ctx, text || ""),
    },
    {
      id: "summarise", level: "prepare", chip: "Summarise Groton-Mystic",
      phrases: [/\bsummar(y|i[sz]e)\b/, /\bwhat(s| is) risky\b/, /\bwhat changes\b/, /\bevidence\b/, /\btell me about\b/],
      run: (ctx, arg, text) => summarise(ctx, text || "groton"),
    },
    { id: "summarise-task", level: "prepare", phrases: [], run: (ctx, id) => summarise(ctx, firstWord(ctx.h.task(id))) },
    { id: "summarise-group", level: "prepare", phrases: [], run: (ctx, g) => summarise(ctx, GROUP_WORDS.find(([, x]) => x === g)[0]) },
    {
      id: "clarify", level: "prepare",
      phrases: [/\bthe (us|usa|american) (ones|tasks|changes)\b/, /\b(approve|handle|do) (those|these|them)\b/],
      run: (ctx) => clarify(ctx),
    },
    {
      id: "triage", level: "prepare", chip: "Where should I start?",
      phrases: [/\bwhere (do|should) i (start|begin)\b/, /\bwhat should i (look at|do|start with)( first)?\b/, /\bprioriti[sz]e\b/, /\bwhat order\b/, /\bfirst\b/],
      run: (ctx) => triage(ctx),
    },
    {
      id: "need-judgment", level: "prepare",
      phrases: [/\bneeds? (my )?(review|judgment|judgement|attention)\b/, /\bflagged\b/, /\brisky ones\b/],
      run: (ctx) => needJudgment(ctx),
    },
    {
      id: "filter", level: "prepare",
      phrases: [/^(show|filter|find|list|give)\b.*\b(priority|overdue|this week|next week|country code|address|spanish|dcrs?|everything for|all for)\b/, /\b(high|medium|low)[- ]?priority\b/, /^(show|find) (me )?(everything|all) for\b/],
      run: (ctx, arg, text) => filter(ctx, text || ""),
    },
    { id: "filter-group", level: "prepare", phrases: [], run: (ctx, g) => filterGroup(ctx, g) },
    {
      id: "assign", level: "propose",
      phrases: [/\b(assign|reassign|give|hand|pass)\b.*\bto\b/, /^assign\b/],
      run: (ctx, arg, text) => assign(ctx, text || ""),
    },
    { id: "assign-pick", level: "propose", phrases: [], run: (ctx, arg) => { const [u, ids] = arg.split("|"); assign(ctx, "", u || null, ids ? ids.split(",") : []); } },
    {
      id: "message", level: "propose",
      phrases: [/\b(ask|message|email|write to|chase|nudge|remind)\b.*\b(requester|about|them)\b/, /\bfollow up with\b/],
      run: (ctx, arg, text) => message(ctx, text || ""),
    },
    { id: "message-task", level: "propose", phrases: [], run: (ctx, id) => message(ctx, "", id) },
    {
      id: "where-is", level: "prepare",
      phrases: [/\bwhere is\b/, /\bwhat happened (to|with)\b/, /\bstatus of\b/],
      run: (ctx, arg, text) => whereIs(ctx, text || ""),
    },
    {
      id: "wrap-up", level: "prepare", chip: "Wrap up",
      phrases: [/\bwrap(ping)?( it)? up\b/, /\bim done\b/, /\bwhat did i do\b/, /\bend of (the )?(day|session)\b/, /\bmy (day|session)\b/],
      run: (ctx) => wrapUp(ctx),
    },
    {
      id: "show-plan", level: "plan", phrases: [],
      run(ctx, planId) {
        const p = ctx.plans()[planId]; if (!p) return;
        if (p.cardId) { ctx.say({ kind: "status", title: "That plan is already open", body: "Scroll up to it, or ask for a new one.", how: "Each plan appears once." }); return; }
        ctx.showPlan(p);
      },
    },
    {
      id: "show-all", level: "prepare", chip: "Show all tasks",
      phrases: [/\bshow (me )?all\b/, /\ball (my )?tasks\b/, /\bclear (the |all )?filters?\b/, /\breset (the )?filters?\b/],
      run(ctx) {
        ctx.app.clearInboxFilters();
        const n = ctx.app.myTasks().length;
        ctx.say({ kind: "status", title: "Showing all your tasks", body: `The Inbox now lists all ${plural(n, "open task")}, with no filters.`,
          how: "I cleared the Inbox filters. Nothing in your tasks changed." });
      },
    },
    {
      id: "activity", level: "prepare",
      phrases: [/\bactivity\b/, /\bwhat (did|have) you (do|done)\b/, /\bwhat ran\b/],
      run(ctx) { ctx.showTab("activity"); },
    },
    {
      id: "matches", level: "prepare",
      phrases: [/\bpotential match/, /\bmatches\b/, /\bmerge\b/, /\bnot a match\b/, /\bduplicates?\b/],
      run(ctx) {
        ctx.say({ kind: "status", title: "Not in this demo", body: "Potential matches aren't in this demo yet. It covers data change requests only.",
          how: "This demo is scripted and only covers data change requests.", buttons: ctx.canDo() });
      },
    },
  ];

  // What the fallback offers: the things this build can do, as buttons
  const offers = [
    { label: "What's new?", intent: "brief" },
    { label: "Where should I start?", intent: "triage" },
    { label: "Summarise Groton-Mystic", intent: "summarise-task", arg: "3nfvPH35" },
    { label: "Show all tasks", intent: "show-all" },
    { label: "Open Activity", intent: "activity" },
  ];

  function fallback(ctx) {
    ctx.say({ kind: "fallback", title: "I can't do that in this demo yet",
      body: "This demo is scripted, so it only understands a set list of requests. Try one of these.",
      how: "Your words didn't match any request this demo knows. Nothing was changed.", buttons: ctx.canDo() });
  }

  const normalise = (s) => s.toLowerCase().replace(/[“”"'’.!?]/g, "").replace(/\s+/g, " ").trim();
  // Specific requests are matched before broad ones ("summarise the country code changes" is a summary, not a plan)
  const ORDER = ["stop", "wrap-up", "where-is", "assign", "message", "approve-all", "send-back", "open-field", "explain", "summarise", "clarify", "triage", "need-judgment", "filter"];
  const ordered = [...intents].sort((a, b) => (ORDER.includes(a.id) ? ORDER.indexOf(a.id) : 99) - (ORDER.includes(b.id) ? ORDER.indexOf(b.id) : 99));
  const match = (text) => { const t = normalise(text); return ordered.find((i) => i.phrases.some((p) => p.test(t))) || null; };

  window.AGENT_SCRIPT = { intents, offers, fallback, match, normalise, byId: (id) => intents.find((i) => i.id === id), greet: (ctx) => brief(ctx, { quiet: true }) };
})();
