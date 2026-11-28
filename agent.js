/*
 * Inbox agent panel (PLAN.md 5.3, 6, D26 to D31). Concept, scripted, demo data only.
 *
 * The agent's state lives in the app's one state object (APP.state().agent) and the panel is
 * rendered from it. agent.js never touches the Inbox DOM; it goes through window.APP.
 *   view: "panel" (docked, or a bottom sheet on small screens) | "rail" (while a task is open) | "closed"
 * What the agent says is decided in agent-script.js; this file renders cards and runs plans.
 * Every card carries an AI label that opens "How this was made". Plans go plan → confirm → run →
 * result; runs go item by item, can be stopped, and end in the Activity log.
 */
(function () {
  "use strict";

  const APP = window.APP, SCRIPT = window.AGENT_SCRIPT, QUEUE = window.QUEUE, icon = window.icon;
  const NAME = "Inbox agent"; // working name (D14)
  const CAP = 20;             // a plan holds at most 20 tasks (D7)
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  const small = window.matchMedia("(max-width: 900px)");
  const STEP_MS = 700; // one item per step, so the reviewer can follow and stop a run

  const KIND = { status: "Answer", fallback: "Answer", list: "Answer", brief: "Brief", plan: "Plan", confirm: "Confirm", run: "Run", summary: "Summary", reject: "Send back", clarify: "Question", assign: "Assign", message: "Message", wrap: "Wrap up" };
  const RUN_STATE = { working: "Working", "needs-you": "Needs you", done: "Done", failed: "Failed", stopped: "Stopped" };
  const OUTCOME = { pending: "Waiting", working: "Working", applied: "Applied", skipped: "Skipped", failed: "Failed", "not-started": "Not started" };
  const SIGNAL = { high: "High confidence", review: "Needs review", notvalidated: "Not enough signal" };
  const RISK = { high: 0, review: 1, notvalidated: 2 };
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const clock = () => new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

  const root = $("#agent"), toggle = $("#ag-toggle"), scrim = $("#ag-scrim");
  const S = () => APP.state().agent;
  let seq = 0;

  const fresh = () => ({ view: small.matches ? "closed" : "panel", railAuto: false, tab: "chat", thread: [], runs: {}, activity: [], plans: {}, returnTo: null });

  // ---------- Reading the queue (live review state, so a changed task reads as changed) ----------
  const task = (id) => APP.tasks().find((t) => t.id === id);
  const fieldsOf = (id) => APP.state().dcrs[id].fields;
  const riskiest = (id) => fieldsOf(id).reduce((a, f) => (RISK[f.confidence] > RISK[a.confidence] ? f : a));
  const signalOf = (id) => riskiest(id).confidence;
  const openDcrs = () => APP.myTasks().filter((t) => t.type === "dcr");
  const isOpen = (id) => !APP.state().dcrs[id].resolved;
  const fmtVal = (v) => (v == null || v === "" ? "none" : v);
  // One task's change in a line. `lead` puts a given field first (a flagged row leads with its riskiest field).
  // One field's change in words. Values are copied from the DCR, never reworded (D41).
  const fieldLine = (f) => f.change === "deleted" ? `${f.label}: delete ${fmtVal(f.original)}` : f.change === "added" && f.original == null ? `${f.label}: add ${fmtVal(f.value)}` : `${f.label}: ${fmtVal(f.original)} → ${fmtVal(f.value)}`;
  function changeLine(id, lead) {
    const fs = fieldsOf(id), f = lead || fs[0];
    const one = fieldLine(f);
    return fs.length > 1 ? `${one}, and ${plural(fs.length - 1, "more change")}` : one;
  }
  const why = (id) => { const f = riskiest(id); return `${SIGNAL[f.confidence]}: ${f.label}`; };
  // Tasks that make exactly the same single change, in first-seen order: [{ line, ids }]
  function sameChangeGroups(ids) {
    const out = [], byLine = {};
    ids.forEach((id) => {
      const key = fieldsOf(id).length === 1 ? changeLine(id) : `#${id}`;
      if (!byLine[key]) { byLine[key] = { line: changeLine(id), ids: [] }; out.push(byLine[key]); }
      byLine[key].ids.push(id);
    });
    return out;
  }
  // Evidence (D41 to D43): demo data from queue.js; anything missing says so instead of being invented
  const taskEv = (id) => QUEUE.evidence[id] || {};
  const evOf = (id, fid) => (taskEv(id).fields || {})[fid] || null;
  const failedChecks = (id, fid) => ((evOf(id, fid) || {}).validation || []).filter((v) => !v.ok);
  const rankOf = (name) => QUEUE.ranking.order.indexOf(name) + 1;
  const fieldOf = (id, fid) => fieldsOf(id).find((f) => f.id === fid);
  const requester = (id) => { const t = task(id); return (t.meta && t.meta.createdBy) || t.createdBy; };
  // A username as a person's name: "anita.raghavan" → "Anita Raghavan"
  const person = (u) => QUEUE.names[u] || String(u).split(/[.\s]/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
  const helpers = { person, requester: (id) => requester(id), task, fieldsOf, fieldOf, riskiest, signalOf, openDcrs, isOpen, changeLine, fieldLine, why, failedChecks, SIGNAL, CAP, plural };

  // ---------- Static frame ----------
  root.innerHTML = `
    <div class="ag__grab" aria-hidden="true"></div>
    <div class="ag__panel" id="ag-panel">
      <header class="ag__head">
        <span class="ag__mark" aria-hidden="true">${icon("ai", 18)}</span>
        <h2 class="ag__title" id="ag-title" tabindex="-1">${NAME}</h2>
        <span class="ag__tag">Concept</span>
        <span class="ag__sp"></span>
        <button type="button" class="icon-btn" id="ag-close" aria-label="Close ${NAME}">${icon("close", 20)}</button>
      </header>
      <div class="panel__tabs ag__tabs" role="tablist" aria-label="${NAME}">
        <button type="button" class="panel-tab" role="tab" id="ag-tab-chat" aria-controls="ag-chat" data-tab="chat">Chat</button>
        <button type="button" class="panel-tab" role="tab" id="ag-tab-activity" aria-controls="ag-activity" data-tab="activity">Activity<span class="ag__count" id="ag-act-n"></span></button>
      </div>
      <section class="ag__pane" id="ag-chat" role="tabpanel" aria-labelledby="ag-tab-chat">
        <p class="ag__scope">I read, sort and prepare plans. You approve every change. I don't learn from your changes by myself.</p>
        <div class="ag__thread" id="ag-thread" tabindex="-1" aria-label="Conversation"></div>
        <div class="ag__foot">
          <div class="ag-sugg" id="ag-sugg" role="group" aria-label="Suggestions"></div>
          <form class="rail__input" id="ag-form" autocomplete="off">
            <label class="sr-only" for="ag-input">Ask the ${NAME}</label>
            <input type="text" id="ag-input" placeholder="Ask about your tasks" enterkeyhint="send">
            <button type="submit" class="send-btn" aria-label="Send">${icon("send", 14)}</button>
          </form>
        </div>
      </section>
      <section class="ag__pane ag__pane--activity" id="ag-activity" role="tabpanel" aria-labelledby="ag-tab-activity" tabindex="0" hidden></section>
    </div>
    <div class="ag-rail" id="ag-rail" hidden>
      <button type="button" class="ag-rail__mark" data-act="open" aria-label="Open ${NAME}">${icon("ai", 20)}</button>
      <p class="ag-rail__state" id="ag-rail-state" hidden></p>
      <button type="button" class="ag-rail__back" id="ag-rail-back" data-act="back" hidden></button>
    </div>`;
  const thread = $("#ag-thread"), input = $("#ag-input");

  // ---------- View: panel, rail, sheet, closed ----------
  const INERT_WHEN_SHEET = [".app-header", ".sidebar", "#main", "#review-panel", ".proto-chip"];
  function applyView() {
    const ag = S(), isSmall = small.matches;
    const sheet = isSmall && ag.view === "panel";
    const rail = !isSmall && ag.view === "rail";
    root.hidden = ag.view === "closed" || (isSmall && ag.view === "rail");
    root.classList.toggle("is-rail", rail);
    root.classList.toggle("is-sheet", sheet);
    $("#ag-panel").hidden = rail;
    $("#ag-rail").hidden = !rail;
    document.body.classList.toggle("has-ag-rail", rail);
    scrim.hidden = !sheet;
    if (sheet) { root.setAttribute("role", "dialog"); root.setAttribute("aria-modal", "true"); }
    else { root.removeAttribute("role"); root.removeAttribute("aria-modal"); }
    INERT_WHEN_SHEET.forEach((s) => { const el = $(s); if (el) el.inert = sheet; });
    toggle.setAttribute("aria-expanded", String(ag.view === "panel"));
  }
  function open({ focus = true } = {}) {
    const ag = S();
    if (APP.taskOpen()) APP.closeTask(); // the full panel and a task's review panel never share the screen
    ag.view = "panel"; ag.railAuto = false;
    render();
    const r = ag.returnTo, back = r && $(`#t-${r.planId ? ag.plans[r.planId].cardId : r.cardId}`);
    ag.returnTo = null; renderRail();
    if (back) { back.scrollIntoView({ block: "start" }); back.focus({ preventScroll: true }); return; }
    if (focus) (ag.tab === "chat" ? input : $("#ag-tab-activity")).focus();
  }
  function close() {
    S().view = "closed";
    render();
    toggle.focus();
  }

  // ---------- Thread ----------
  function say(card, { quiet = false } = {}) {
    const c = { id: `c${++seq}`, at: clock(), howOpen: false, ...card };
    S().thread.push(c);
    renderThread(c.kind === "user" ? null : c.id);
    if (c.kind !== "user" && !quiet) APP.announce(`${NAME}: ${c.title}.${c.body ? ` ${c.body}` : ""}`);
    return c;
  }
  function you(text) { say({ kind: "user", text }); }
  const cardOf = (id) => S().thread.find((x) => x.id === id);

  function ask(text) {
    const t = text.trim(); if (!t) return;
    you(t);
    const intent = SCRIPT.match(t);
    intent ? intent.run(ctx, undefined, SCRIPT.normalise(t)) : SCRIPT.fallback(ctx);
  }
  function runIntent(id, label, arg) {
    const intent = SCRIPT.byId(id); if (!intent) return;
    you(label);
    intent.run(ctx, arg);
  }

  // ---------- Card pieces ----------
  const confChip = (c) => `<span class="conf conf--${c}">${icon("ai", 12)}${SIGNAL[c]}</span>`;
  const openBtn = (id, planId) => `<button type="button" class="link-btn ag-item__open" data-open-task="${id}"${planId ? ` data-plan="${planId}"` : ""} data-k="open-${id}">Open<span class="sr-only"> ${esc(task(id).entity)}</span></button>`;
  // A task row: name and Open on top, a short line, an optional reason. Flagged rows are tinted.
  const rowHTML = (r) => `
    <li class="ag-item ag-item--row${r.flag ? " ag-item--flag" : ""}">
      <span class="ag-item__top"><span class="ag-item__name">${esc(r.name || task(r.id).entity)}</span>${r.button || r.noOpen ? "" : openBtn(r.id, r.planId)}</span>
      <span class="ag-item__line">${r.chip ? confChip(r.chip) : ""}<span>${esc(r.line)}</span></span>
      ${r.reason ? `<span class="ag-item__why">${esc(r.reason)}</span>` : ""}
      ${r.button ? `<button type="button" class="btn btn--outline" data-open-task="${r.id}"${r.planId ? ` data-plan="${r.planId}"` : ""} data-k="review-${r.id}">${esc(r.button)}</button>` : ""}
    </li>`;
  const sectionHTML = (s) => `
    <div class="ag-sec"><p class="ag-sec__h"><span>${esc(s.title)}</span>${s.note ? `<span class="ag-sec__note">${esc(s.note)}</span>` : ""}</p>
      <ul class="ag-items">${s.rows.map(rowHTML).join("")}</ul></div>`;

  function cardHTML(c) {
    if (c.kind === "user") return `<p class="ag-you" id="card-${c.id}"><span class="sr-only">You said: </span>${esc(c.text)}</p>`;
    const run = c.runId ? S().runs[c.runId] : null;
    const plan = c.planId ? S().plans[c.planId] : null;
    let inner = "";
    if (c.kind === "brief") inner = `<ul class="ag-facts">${c.facts.map((f) =>
      `<li class="ag-fact"><span class="ag-fact__n">${f.n}</span><span class="ag-fact__t">${esc(f.text)}${f.strong ? `<b>${esc(f.strong)}</b>` : ""}</span></li>`).join("")}</ul>`;
    if (c.kind === "plan") inner = planHTML(plan);
    if (c.kind === "summary") inner = `<ul class="ag-items">${c.items.map((it) => summaryRow(c, it)).join("")}</ul>`;
    if (c.kind === "reject") inner = rejectHTML(c);
    if (c.kind === "assign") inner = assignHTML(c);
    if (c.kind === "message") inner = messageHTML(c);
    if (c.kind === "confirm") inner = confirmHTML(c, plan);
    if (run) inner += runHTML(run);
    if (c.sections) inner += c.sections.map(sectionHTML).join("");
    return `
      <article class="ag-card ag-card--${c.kind}" id="card-${c.id}" aria-labelledby="t-${c.id}">
        <div class="ag-card__head">
          <button type="button" class="ag-ai" data-how="${c.id}" data-k="how" aria-expanded="${c.howOpen}" aria-controls="how-${c.id}">${icon("ai", 12)}AI<span class="sr-only">: how this was made</span></button>
          <span class="ag-card__kind">${KIND[c.kind] || "Answer"}</span>
          <span class="ag-card__time">${esc(c.at)}</span>
        </div>
        <p class="ag-how" id="how-${c.id}" ${c.howOpen ? "" : "hidden"}>${esc(c.how || "")}</p>
        <h3 class="ag-card__title" id="t-${c.id}" tabindex="-1">${esc(c.title)}</h3>
        ${c.body ? `<p class="ag-card__body">${esc(c.body)}</p>` : ""}
        ${inner}
        ${c.buttons && c.buttons.length ? `<div class="ag-actions">${c.buttons.map((b, i) =>
          `<button type="button" class="btn btn--outline" data-intent="${esc(b.intent)}"${b.arg ? ` data-arg="${esc(b.arg)}"` : ""} data-k="btn-${i}">${esc(b.label)}</button>`).join("")}</div>` : ""}
      </article>`;
  }
  const syncSome = (scope) => scope.querySelectorAll("input[data-some]").forEach((cb) => { cb.indeterminate = cb.dataset.some === "true"; });
  function renderThread(focusCard) {
    // P6: if focus was inside the thread (a button on a card), don't drop it on the page when the
    // thread re-renders: move it to the new card's title, or back to the same control.
    const had = thread.contains(document.activeElement) ? document.activeElement : null;
    const hadCard = had && had.closest(".ag-card"), hadK = had && had.dataset.k;
    thread.innerHTML = S().thread.length ? S().thread.map(cardHTML).join("")
      : `<p class="ag-empty">Ask about your tasks, or pick a suggestion below.</p>`;
    syncSome(thread);
    if (had) {
      const fresh = focusCard && cardOf(focusCard) && cardOf(focusCard).kind !== "user" && $(`#t-${focusCard}`);
      const same = hadCard && ((hadK && $(`#${hadCard.id} [data-k="${hadK}"]`)) || $(`#${hadCard.id} .ag-card__title`));
      (fresh || same || input).focus({ preventScroll: true });
    }
    const el = focusCard && $(`#card-${focusCard}`);
    if (el) thread.scrollTop = el.offsetTop - thread.offsetTop - 8; // a new card starts at the top of view
    else thread.scrollTop = thread.scrollHeight;
  }
  // Re-render one card in place, keeping focus on the same control (data-k) where it still exists
  function updateCard(id) {
    const el = $(`#card-${id}`); if (!el) return;
    const had = el.contains(document.activeElement) ? document.activeElement : null;
    const k = had && had.dataset.k;
    el.outerHTML = cardHTML(cardOf(id));
    syncSome($(`#card-${id}`));
    if (had) { const n = $(`#card-${id}`); ((k && n.querySelector(`[data-k="${k}"]`)) || $(`#t-${id}`)).focus({ preventScroll: true }); }
  }

  // ---------- Stage 4: summary rows and the evidence card (D41 to D43) ----------
  // A row per change: failed check first (D41), then the signal and the change; Evidence opens the card.
  function summaryRow(c, { id, fid }) {
    const f = fieldOf(id, fid), key = `${id}:${fid}`, open = c.open && c.open.has(key), fails = failedChecks(id, fid);
    return `
      <li class="ag-item ag-item--row${f.confidence !== "high" ? " ag-item--flag" : ""}">
        <span class="ag-item__top"><span class="ag-item__name">${c.multi ? `${esc(task(id).entity)} · ` : ""}${esc(f.label)}</span>
          <button type="button" class="link-btn ag-item__open" data-ev="${c.id}" data-key="${key}" data-k="ev-${key}" aria-expanded="${!!open}" aria-controls="ev-${c.id}-${id}-${fid}">${open ? "Hide evidence" : "Evidence"}<span class="sr-only"> for ${esc(f.label)}</span></button></span>
        ${fails.map((v) => `<span class="ag-ev__fail">${icon("error_outline", 14)}<span>Failed check: ${esc(v.rule)}</span></span>`).join("")}
        <span class="ag-item__line">${confChip(f.confidence)}<span>${esc(fieldLine(f))}</span></span>
        ${open ? `<div class="ag-ev" id="ev-${c.id}-${id}-${fid}">${evidenceHTML(id, f, c.id)}</div>` : ""}
      </li>`;
  }
  function evidenceHTML(id, f, cardId) {
    const t = task(id), te = taskEv(id), e = evOf(id, f.id) || {};
    const fails = (e.validation || []).filter((v) => !v.ok);
    const nd = `<span class="ag-ev__nd">Not in this demo</span>`;
    const src = (e.sources || []).map((x) => `<li>${esc(x.name)} <span class="ag-ev__rank">rank ${rankOf(x.name)}</span>: ${esc(fmtVal(x.value))}${x.updated ? `, updated ${esc(x.updated)}` : ""}</li>`).join("");
    const checks = (e.validation || []).map((v) => `<li class="${v.ok ? "is-ok" : "is-fail"}">${icon(v.ok ? "done" : "error_outline", 14)}<span>${esc(v.rule)}${v.ok ? ": passed" : `: failed. ${esc(v.detail || "")}`}</span></li>`).join("");
    return `
      ${fails.map((v) => `<p class="ag-ev__fail ag-ev__fail--lead">${icon("error_outline", 16)}<span><b>Failed check: ${esc(v.rule)}.</b> ${esc(v.detail || "")}</span></p>`).join("")}
      <dl class="ag-ev__list">
        <dt>Change</dt><dd>${esc(fieldLine(f))}</dd>
        <dt>Signal</dt><dd>${confChip(f.confidence)}<span>${esc(f.reasoning || "")}</span></dd>
        <dt>Other sources</dt><dd>${src ? `<ul class="ag-ev__ul">${src}</ul><span class="ag-ev__meta">Source ranking set by ${esc(QUEUE.ranking.by)} on ${esc(QUEUE.ranking.on)}. A concept setting.</span>` : nd}</dd>
        <dt>Sent from</dt><dd>${te.system ? `${esc(te.system)} <span class="ag-ev__rank">rank ${rankOf(te.system)}</span>` : nd}</dd>
        <dt>Requester</dt><dd>${esc(requester(id))}${te.note ? `: “${esc(te.note)}”` : te.system ? ". No note." : ""}</dd>
        <dt>Checks</dt><dd>${checks ? `<ul class="ag-ev__ul ag-ev__ul--checks">${checks}</ul>` : nd}</dd>
        <dt>Outside check</dt><dd>${e.outside ? `<span class="tag tag--concept">Concept</span> ${esc(e.outside.source)}, ${esc(e.outside.date)}: ${esc(e.outside.found)} <span class="ag-ev__meta">What it matched: ${esc(e.outside.matched)}. Read the page before you rely on it.</span>` : `<span class="ag-ev__nd">None for this change</span>`}</dd>
      </dl>
      ${isOpen(id) ? `<button type="button" class="btn btn--outline" data-open-task="${id}" data-field="${f.id}" data-card="${cardId}" data-k="open-${id}-${f.id}">Open in Review DCR</button>` : ""}`;
  }

  // ---------- 5C: send one change back (D40, the Review DCR design's Resubmit) ----------
  function rejectHTML(c) {
    const f = fieldOf(c.taskId, c.fieldId), t = { createdBy: requester(c.taskId) };
    const others = fieldsOf(c.taskId).filter((x) => x.id !== c.fieldId && x.status !== "rejected");
    const blockers = others.filter((x) => x.confidence !== "high");
    const line = `<p class="ag-item__line">${confChip(f.confidence)}<span>${esc(fieldLine(f))}</span></p>`;
    if (c.state === "done") return `${line}<p class="ag-note">Sent. ${esc(f.label)} went back to ${esc(t.createdBy)}, and the other ${plural(others.length, "change")} ${others.length === 1 ? "was" : "were"} applied. It's in Activity.</p>`;
    if (c.state === "back") return `${line}<p class="ag-note">You left this. Nothing was sent.</p>`;
    if (blockers.length) {
      const names = blockers.map((x) => x.label).join(" and ");
      return `${line}
        <p class="ag-final ag-final--warn">${icon("error_outline", 16)}<span>${esc(names)} ${blockers.length === 1 ? "still needs" : "still need"} your review. Sending ${esc(f.label)} back applies every change you don't send back, so decide ${blockers.length === 1 ? "it" : "them"} first.</span></p>
        <div class="ag-decide">${blockers.map((x) => `<button type="button" class="btn btn--outline" data-open-task="${c.taskId}" data-field="${x.id}" data-card="${c.id}" data-k="open-${x.id}">Open ${esc(x.label)}</button>`).join("")}
          <button type="button" class="btn btn--outline" data-rej-act="back" data-rej-id="${c.id}" data-k="back">Go back</button></div>`;
    }
    return `${line}
      <div class="ag-comment"><label class="field__label" for="rc-${c.id}">Comment for ${esc(t.createdBy)} <span class="ag-draft">AI draft. Edit before sending</span></label>
        <textarea class="comment-dlg__input ag-comment__input" id="rc-${c.id}" data-rcomment="${c.id}" data-k="comment" rows="4">${esc(c.comment)}</textarea></div>
      <div class="ag-sec"><p class="ag-sec__h"><span>What happens if you send it</span></p>
        <ul class="ag-plain">
          <li>${esc(f.label)} goes back to ${esc(t.createdBy)} with your comment, to fix and resubmit.</li>
          ${others.length === 1 ? `<li>The other change in this request, ${esc(others[0].label)}, is applied now.</li>` : others.length ? `<li>The other ${others.length} changes in this request are applied now: ${esc(others.map((x) => x.label).join(", "))}.</li>` : ""}
        </ul></div>
      ${others.length ? `<p class="ag-final">${icon("error_outline", 16)}<span>This is final. Applied changes can't be undone.</span></p>` : ""}
      <div class="ag-decide">
        <button type="button" class="btn btn--outline" data-rej-act="back" data-rej-id="${c.id}" data-k="back">Go back</button>
        <button type="button" class="btn btn--reject" data-rej-act="go" data-rej-id="${c.id}" data-k="go" ${c.comment.trim() ? "" : 'aria-disabled="true"'}>${others.length ? `Send back and apply ${others.length}` : "Send back"}</button>
      </div>`;
  }
  function rejectAct(c, act) {
    if (act === "back") { c.state = "back"; updateCard(c.id); return; }
    if (!c.comment.trim()) { APP.announce("Add a comment for the requester first."); $(`#rc-${c.id}`).focus(); return; }
    const f = fieldOf(c.taskId, c.fieldId), t = task(c.taskId);
    c.state = "done"; updateCard(c.id);
    startRun({ title: `Sending ${f.label} back`, verb: "sent back",
      how: "The request is checked again just before it's sent. You can stop at any time.",
      items: [{ id: c.taskId, label: t.entity }], step: (it) => APP.resubmit(it.id, c.fieldId, c.comment.trim()) });
  }

  // ---------- Stage 6: assign, with a light preview and Change back ----------
  function logEntry(title, line, items) {
    S().activity.unshift({ at: clock(), title, by: `${APP.reviewer()} with the ${NAME}`, state: "done", line, verb: "", items });
    renderActivity();
  }
  function assignHTML(c) {
    const who = person(c.user), n = c.ids.length;
    const rows = `<ul class="ag-items">${c.ids.map((id) => `
      <li class="ag-item ag-item--row${signalOf(id) !== "high" ? " ag-item--flag" : ""}">
        <span class="ag-item__top"><span class="ag-item__name">${esc(task(id).entity)}</span>${openBtn(id)}</span>
        <span class="ag-item__line">${confChip(signalOf(id))}<span>${esc(changeLine(id, riskiest(id)))}</span></span>
      </li>`).join("")}</ul>`;
    if (c.state === "done") return `${rows}<p class="ag-note">Assigned. ${n === 1 ? "It's" : "They're"} in ${esc(who)}'s Inbox now, and under Team in yours. ${esc(who)} gets a notification.</p>
      <div class="ag-decide"><button type="button" class="btn btn--outline" data-as-act="back" data-as-id="${c.id}" data-k="back">Change back</button></div>`;
    if (c.state === "back") return `${rows}<p class="ag-note">Changed back. ${n === 1 ? "It's" : "They're"} in your Inbox again.</p>`;
    if (c.state === "cancel") return `${rows}<p class="ag-note">Nothing was assigned.</p>`;
    return `${rows}<p class="ag-note">${esc(who)} gets a notification. You can change it back afterwards.</p>
      <div class="ag-decide">
        <button type="button" class="btn btn--outline" data-as-act="cancel" data-as-id="${c.id}" data-k="cancel">Cancel</button>
        <button type="button" class="btn btn--primary" data-as-act="go" data-as-id="${c.id}" data-k="go">Assign ${n}</button>
      </div>`;
  }
  function assignAct(c, act) {
    const who = person(c.user);
    if (act === "cancel") c.state = "cancel";
    if (act === "go") {
      c.done = APP.assign(c.ids, c.user); c.state = "done";
      logEntry(`Assigned ${plural(c.done.length, "task")} to ${who}`, `${c.done.length} assigned`, c.done.map(({ id }) => ({ label: task(id).entity, label2: `Assigned to ${who}` })));
      APP.announce(`Assigned ${plural(c.done.length, "task")} to ${who}. Change back is available.`);
    }
    if (act === "back") {
      APP.unassign(c.done); c.state = "back";
      logEntry(`Changed back ${plural(c.done.length, "task")} from ${who}`, `${c.done.length} back with you`, c.done.map(({ id }) => ({ label: task(id).entity, label2: "Back in your Inbox" })));
      APP.announce("Changed back. The tasks are in your Inbox again.");
    }
    updateCard(c.id); renderRail();
  }

  // ---------- Stage 6: a message to the requester, drafted by the agent, sent by the reviewer ----------
  function messageHTML(c) {
    const t = task(c.taskId);
    const head = `<p class="ag-item__line"><span><b>To</b> ${esc(c.to)} · <b>About</b> ${esc(t.entity)}</span></p>`;
    if (c.state === "done") return `${head}<p class="ag-note">Sent to ${esc(c.to)}. It's on the task, and in Activity.</p>`;
    if (c.state === "back") return `${head}<p class="ag-note">You left this. Nothing was sent.</p>`;
    return `${head}
      <div class="ag-comment"><label class="field__label" for="mc-${c.id}">Message <span class="ag-draft">AI draft. Edit before sending</span></label>
        <textarea class="comment-dlg__input ag-comment__input" id="mc-${c.id}" data-mtext="${c.id}" data-k="msg" rows="5">${esc(c.text)}</textarea></div>
      <div class="ag-decide">
        <button type="button" class="btn btn--outline" data-msg-act="back" data-msg-id="${c.id}" data-k="back">Go back</button>
        <button type="button" class="btn btn--primary" data-msg-act="go" data-msg-id="${c.id}" data-k="go" ${c.text.trim() ? "" : 'aria-disabled="true"'}>Send</button>
      </div>`;
  }
  function messageAct(c, act) {
    if (act === "go") {
      if (!c.text.trim()) { APP.announce("Write a message first."); $(`#mc-${c.id}`).focus(); return; }
      APP.message(c.taskId, c.to, c.text.trim()); c.state = "done";
      logEntry(`Message to ${c.to}`, "1 sent", [{ label: task(c.taskId).entity, label2: "Sent", reason: c.text.trim().slice(0, 90) + (c.text.trim().length > 90 ? "…" : "") }]);
      APP.announce(`Sent to ${c.to}.`);
    } else c.state = "back";
    updateCard(c.id);
  }

  // ---------- Plans (D29): ready ones ticked, flagged ones apart and never ticked ----------
  // makePlan({ title, meta, noun, ids, flagged, filter }) → plan; showPlan(plan) adds its card.
  function makePlan(o) {
    const p = { id: `p${++seq}`, status: "draft", ticked: new Set(o.ids), ...o };
    S().plans[p.id] = p;
    return p;
  }
  function showPlan(p) {
    if (p.filter) APP.setInboxFilters(p.filter); // the Inbox shows the same tasks as the plan
    const c = say({ kind: "plan", planId: p.id, title: p.title,
      how: `I grouped these because ${p.reasonWhy || "they make the same kind of change"}. Only high-confidence changes are ticked. ${p.flagged.length ? "Anything flagged is listed apart and can't be ticked." : ""}`.trim() });
    p.cardId = c.id;
    return c;
  }
  function planHTML(p) {
    const draft = p.status === "draft";
    const n = draft ? [...p.ticked].filter(isOpen).length : p.ticked.size; // a task resolved elsewhere drops out
    const ready = p.ids.filter((id) => isOpen(id) || p.status !== "draft");
    const flagged = p.flagged.filter(isOpen);
    const tickBox = (id) => `<label class="cb"><input type="checkbox" data-tick="${p.id}" data-id="${id}" data-k="tick-${id}" ${p.ticked.has(id) ? "checked" : ""} ${draft ? "" : "disabled"}
          aria-label="Include ${esc(task(id).entity)}"><span class="cb__box" aria-hidden="true"></span></label>`;
    const one = (id, line = true) => `
      <li class="ag-item">
        ${tickBox(id)}
        <span class="ag-item__name">${esc(task(id).entity)}</span>${openBtn(id, p.id)}
        ${line ? `<span class="ag-item__chg">${esc(changeLine(id))}</span>` : ""}
      </li>`;
    // D35: identical changes share one line with a count; each DCR is one click away
    const rows = sameChangeGroups(ready).map((g, gi) => {
      if (g.ids.length < 2) return one(g.ids[0]);
      const on = g.ids.filter((id) => p.ticked.has(id)).length, open = p.open && p.open.has(gi);
      return `
      <li class="ag-item ag-item--group">
        <label class="cb"><input type="checkbox" data-tick-group="${p.id}" data-ids="${g.ids.join(",")}" data-k="gtick-${gi}" ${on === g.ids.length ? "checked" : ""} ${draft ? "" : "disabled"}
          data-some="${on > 0 && on < g.ids.length}" aria-label="Include all ${g.ids.length}: ${esc(g.line)}"><span class="cb__box" aria-hidden="true"></span></label>
        <span class="ag-item__name">${esc(g.line)}</span>
        <button type="button" class="link-btn ag-item__open" data-expand="${p.id}" data-group="${gi}" data-k="exp-${gi}" aria-expanded="${!!open}" aria-controls="grp-${p.id}-${gi}">${open ? "Hide" : "Show"}<span class="sr-only"> the ${g.ids.length} tasks</span></button>
        <span class="ag-item__chg">${plural(g.ids.length, "DCR")}, the same change${on < g.ids.length ? ` · ${on} included` : ""}</span>
        <ul class="ag-items ag-items--nested" id="grp-${p.id}-${gi}" ${open ? "" : "hidden"}>${g.ids.map((id) => one(id, false)).join("")}</ul>
      </li>`;
    }).join("");
    const status = { confirming: "Waiting for you to confirm below.", running: "Running below.", done: "Done. The result is below.", cancelled: "You left this plan." }[p.status];
    return `
      <p class="ag-meta">${esc(p.meta)} <b>Approvals are final.</b> A plan holds up to ${CAP} tasks.</p>
      ${ready.length ? `<div class="ag-sec"><p class="ag-sec__h"><span>Ready to approve · ${ready.length}</span>${draft ? `<span class="ag-sec__note">Untick any to leave it out</span>` : ""}</p>
        <ul class="ag-items">${rows}</ul></div>` : ""}
      ${flagged.length ? sectionHTML({ title: `Needs your review · ${flagged.length}`, note: "Not in this plan",
        rows: flagged.map((id) => ({ id, planId: p.id, flag: true, chip: signalOf(id), line: changeLine(id, riskiest(id)), reason: riskiest(id).reasoning, button: "Review this myself" })) }) : ""}
      ${draft && ready.some((id) => !p.ticked.has(id)) ? `<p class="ag-note ag-note--feedback">Anything you leave out stays in your Inbox. Your choice goes to your governance lead's monthly review of the rules. I don't learn from it by myself.</p>` : ""}
      ${draft ? `<p class="ag-count" aria-live="polite">${n} selected</p>
        <div class="ag-decide">
          <button type="button" class="btn btn--reject" data-plan-act="reject" data-plan-id="${p.id}" data-k="reject" ${n ? "" : 'aria-disabled="true"'}>Reject ${n}</button>
          <button type="button" class="btn btn--approve" data-plan-act="approve" data-plan-id="${p.id}" data-k="approve" ${n ? "" : 'aria-disabled="true"'}>Approve ${n}</button>
        </div>` : `<p class="ag-note">${status}</p>`}`;
  }
  function decidePlan(p, verb) {
    const ids = p.ids.filter((id) => p.ticked.has(id) && isOpen(id)); // keep the plan's order
    if (!ids.length || p.status !== "draft") return;
    p.status = "confirming";
    updateCard(p.cardId);
    const c = say({ kind: "confirm", planId: p.id, verb, ids, comment: "", state: "open",
      title: `${verb === "approved" ? "Approve" : "Reject"} these ${plural(ids.length, "change")}?`,
      how: "Nothing has changed yet. This lists exactly what will happen if you confirm." });
    p.confirmId = c.id;
    $(`#t-${c.id}`).focus({ preventScroll: true });
  }
  function confirmHTML(c, p) {
    const approve = c.verb === "approved", n = c.ids.length;
    const names = `<ol class="ag-names">${c.ids.map((id) => `<li>${esc(task(id).entity)}<span>${esc(changeLine(id))}</span></li>`).join("")}</ol>`;
    if (c.state !== "open") return `${names}<p class="ag-note">${c.state === "back" ? "You went back to the plan." : `You confirmed. ${approve ? "Approving" : "Rejecting"} below.`}</p>`;
    return `
      ${approve ? `<p class="ag-final">${icon("error_outline", 16)}<span>This is final. Approved changes can't be undone.</span></p>`
        : `<p class="ag-note">Each request goes back to its requester with your comment.</p>`}
      ${names}
      ${approve ? "" : `<div class="ag-comment"><label class="field__label" for="cm-${c.id}">Comment for the requesters (required)</label>
        <textarea class="comment-dlg__input ag-comment__input" id="cm-${c.id}" data-comment="${c.id}" data-k="comment" rows="3" placeholder="Say what needs to change">${esc(c.comment)}</textarea></div>`}
      <p class="ag-note">I'll check each one again just before ${approve ? "applying" : "sending"} it and skip any that changed.</p>
      <div class="ag-decide">
        <button type="button" class="btn btn--outline" data-confirm-act="back" data-confirm-id="${c.id}" data-k="back">Go back</button>
        <button type="button" class="btn ${approve ? "btn--approve" : "btn--reject"}" data-confirm-act="go" data-confirm-id="${c.id}" data-k="go"
          ${approve || c.comment.trim() ? "" : 'aria-disabled="true"'}>${approve ? "Approve" : "Reject"} ${n}</button>
      </div>`;
  }
  function confirmAct(c, act) {
    const p = S().plans[c.planId];
    if (act === "back") {
      c.state = "back"; p.status = "draft";
      updateCard(c.id); updateCard(p.cardId);
      $(`#t-${p.cardId}`).focus();
      return;
    }
    if (c.verb === "rejected" && !c.comment.trim()) { APP.announce("Add a comment for the requesters first."); $(`#cm-${c.id}`).focus(); return; }
    c.state = "done"; p.status = "running";
    updateCard(c.id); updateCard(p.cardId);
    const approve = c.verb === "approved";
    startRun({
      title: `${approve ? "Approving" : "Rejecting"} ${plural(c.ids.length, p.noun)}`,
      verb: c.verb, planId: p.id,
      how: `Each task is checked again just before it's ${approve ? "applied" : "sent"}. If one changed, or someone already decided it, I don't ${approve ? "approve" : "reject"} it and I tell you why. You can stop at any time.`,
      items: c.ids.map((id) => ({ id, label: task(id).entity })),
      step: (it) => APP.decide(it.id, c.verb, c.comment.trim(), p.title),
      comment: c.comment.trim(), plan: p.title,
      onEnd: (run) => {
        p.status = "done";
        if (S().returnTo && S().returnTo.planId === p.id) S().returnTo = null;
        const left = run.items.filter((it) => it.outcome === "failed" || (it.outcome === "skipped" && it.code !== "decided"))
          .map((it) => ({ id: it.id, flag: true, line: MSG.cap(it.reason) }));
        const flagged = p.flagged.filter(isOpen).map((id) => ({ id, flag: true, line: why(id) }));
        run.follow = [...left, ...flagged];
        run.note = approve ? `Each approved task's history reads "Approved by ${APP.reviewer()} with the ${NAME}". It's all in Activity.` : "Each rejected request went back to its requester with your comment. It's all in Activity.";
        updateCard(p.cardId);
      },
    });
  }

  // ---------- Runs: one item at a time, stoppable, logged ----------
  function startRun({ title, how, items, step, verb = "applied", onEnd, planId, plan, comment }) {
    const ag = S();
    const run = { id: `r${++seq}`, title, verb, planId, plan, comment, step, how, onEnd, state: "working", stop: false, at: 0,
      items: items.map((it) => ({ ...it, outcome: "pending", reason: "" })) };
    ag.runs[run.id] = run;
    const card = say({ kind: "run", runId: run.id, title, how: how || "Each item is checked again just before it's applied. You can stop at any time." });
    run.cardId = card.id;
    const tick = (i) => {
      if (S() !== ag) return; // the demo was reset
      if (i >= run.items.length || run.stop) return finish(run, i);
      run.at = i; run.items[i].outcome = "working";
      updateCard(run.cardId); renderRail();
      setTimeout(() => {
        if (S() !== ag) return;
        Object.assign(run.items[i], { outcome: "applied", reason: "" }, step ? step(run.items[i]) : null);
        tick(i + 1);
      }, STEP_MS);
    };
    tick(0);
    return run;
  }
  const counts = (run) => run.items.reduce((m, it) => ({ ...m, [it.outcome]: (m[it.outcome] || 0) + 1 }), {});
  function countLine(run) {
    const c = counts(run);
    return [["applied", run.verb], ["skipped", `not ${run.verb}`], ["failed", "couldn't be saved"], ["not-started", "not started"]]
      .filter(([k]) => c[k]).map(([k, l]) => `${c[k]} ${l}`).join(" · ");
  }
  function finish(run, i) {
    // O5: the reason shows once, on the first item not started, so the list doesn't repeat it
    let said = false;
    run.items.slice(i).forEach((it) => { if (it.outcome === "pending" || it.outcome === "working") { Object.assign(it, { outcome: "not-started", reason: said ? "" : MSG.outcome.notStarted() }); said = true; } });
    const c = counts(run);
    run.state = run.stop ? "stopped" : !c.applied && c.failed ? "failed" : "done";
    if (run.onEnd) run.onEnd(run);
    S().activity.unshift({ at: clock(), title: run.title, plan: run.plan, by: `${APP.reviewer()} with the ${NAME}`, state: run.state, line: countLine(run), verb: run.verb,
      items: run.items.map((it) => ({ label: it.label, outcome: it.outcome, reason: it.reason, label2: outcomeLabel(run, it) })) });
    updateCard(run.cardId); renderActivity(); renderRail();
    APP.announce(`${run.title}: ${RUN_STATE[run.state]}. ${countLine(run)}.`);
  }
  // "Approved", "Not approved: <why>", "Not started: <why>" (D47 outcome patterns)
  const outcomeLabel = (run, it) => (it.outcome === "applied" ? cap(run.verb) : it.outcome === "skipped" || it.outcome === "failed" ? `Not ${run.verb}` : OUTCOME[it.outcome]);
  function runHTML(run) {
    const done = run.items.filter((it) => !["pending", "working"].includes(it.outcome)).length;
    return `
      <div class="ag-run ag-run--${run.state}">
        <p class="ag-run__state"><span class="ag-run__dot" aria-hidden="true"></span><span>${RUN_STATE[run.state]}</span>
          <span class="ag-run__count">${run.state === "working" ? `${done} of ${run.items.length}` : esc(countLine(run))}</span></p>
        <ol class="ag-run__items">${run.items.map((it) => `
          <li class="ag-run__item is-${it.outcome}"><span class="ag-run__label">${esc(it.label)}</span>
            <span class="ag-run__outcome">${outcomeLabel(run, it)}${it.reason ? `: ${esc(it.reason)}` : ""}</span></li>`).join("")}</ol>
        ${run.state === "working" ? `<button type="button" class="btn btn--outline ag-stop" data-stop="${run.id}" data-k="stop" ${run.stop ? 'aria-disabled="true"' : ""}>${run.stop ? "Stopping after this one" : "Stop"}</button>` : ""}
        ${run.note ? `<p class="ag-note">${esc(run.note)}</p>` : ""}
        ${run.follow && run.follow.length ? `<div class="ag-follow">${sectionHTML({ title: "Still yours to decide", rows: run.follow })}</div>` : ""}
        ${run.state !== "working" && failedOf(run).length && !run.retried ? `<button type="button" class="btn btn--outline" data-retry="${run.id}" data-k="retry">Retry the ${plural(failedOf(run).length, "failed one")}</button>` : ""}
      </div>`;
  }
  const failedOf = (run) => run.items.filter((it) => it.outcome === "failed" && isOpen(it.id));
  // D38: retry the items that failed, with the decision you already confirmed; each is rechecked again
  function retryRun(id) {
    const run = S().runs[id]; if (!run) return;
    const items = failedOf(run); if (!items.length) return;
    run.retried = true; updateCard(run.cardId);
    const again = startRun({ title: `Retrying ${plural(items.length, "failed item")}`, verb: run.verb, planId: run.planId, plan: run.plan, comment: run.comment,
      how: "You already confirmed these. I'm trying again with the same decision, and checking each one first.",
      items: items.map((it) => ({ id: it.id, label: it.label })), step: run.step });
    $(`#t-${again.cardId}`).focus({ preventScroll: true });
  }
  function stopRun(id) {
    const run = S().runs[id]; if (!run || run.state !== "working" || run.stop) return;
    run.stop = true;
    updateCard(run.cardId);
    APP.announce("Stopping after the current item.");
  }

  // ---------- Activity ----------
  function renderActivity() {
    const log = S().activity;
    $("#ag-act-n").textContent = log.length ? ` (${log.length})` : "";
    $("#ag-activity").innerHTML = log.length ? `<ol class="ag-log">${log.map((e) => `
      <li class="ag-log__item">
        <p class="ag-log__head"><strong>${esc(e.title)}</strong><span>${esc(e.at)}</span></p>
        <p class="ag-log__by">${RUN_STATE[e.state]} · confirmed by ${esc(e.by)}</p>
        ${e.plan ? `<p class="ag-log__line">From the plan “${esc(e.plan)}”</p>` : ""}
        <p class="ag-log__line">${esc(e.line)}</p>
        <ul class="ag-log__items">${e.items.map((it) => `<li>${esc(it.label)}: ${esc(it.label2)}${it.reason ? `: ${esc(it.reason)}` : ""}</li>`).join("")}</ul>
      </li>`).join("")}</ol>`
      : `<div class="ag-empty ag-empty--log"><p class="ag-empty__title">Nothing has run yet</p>
          <p>Every approval, rejection or assignment you confirm here is listed, with who confirmed it and anything skipped.</p></div>`;
  }
  function setTab(tab, focus) {
    const ag = S(); ag.tab = tab;
    if (focus && ag.view !== "panel") open({ focus: false }); // asked for a tab: show the panel
    [["chat", "#ag-tab-chat", "#ag-chat"], ["activity", "#ag-tab-activity", "#ag-activity"]].forEach(([id, t, p]) => {
      const on = id === tab;
      $(t).setAttribute("aria-selected", String(on)); $(t).tabIndex = on ? 0 : -1; $(t).classList.toggle("is-active", on);
      $(p).hidden = !on;
    });
    if (focus) $(tab === "chat" ? "#ag-tab-chat" : "#ag-tab-activity").focus();
  }

  // ---------- Rail ----------
  function renderRail() {
    const live = Object.values(S().runs).find((r) => r.state === "working" || r.state === "needs-you");
    const st = $("#ag-rail-state");
    st.hidden = !live;
    if (live) { st.className = `ag-rail__state ag-run--${live.state}`; st.innerHTML = `<span class="ag-run__dot" aria-hidden="true"></span><span>${RUN_STATE[live.state]}</span>`; }
    const back = $("#ag-rail-back"), r = S().returnTo, p = r && r.planId && S().plans[r.planId];
    back.hidden = !r;
    if (p) back.textContent = `Back to your plan · ${[...p.ticked].filter(isOpen).length} ready`;
    else if (r) back.textContent = "Back to the agent";
  }

  // ---------- Suggestions ----------
  function renderSugg() {
    const first = ["brief", "triage", "summarise", "wrap-up", "show-all"];
    $("#ag-sugg").innerHTML = SCRIPT.intents.filter((i) => i.chip).sort((a, b) => first.indexOf(a.id) - first.indexOf(b.id)).map((i) =>
      `<button type="button" class="ag-chip" data-intent="${i.id}">${esc(i.chip)}</button>`).join("");
  }

  function render() { applyView(); setTab(S().tab); renderThread(); renderActivity(); renderRail(); renderSugg(); }

  // What agent-script.js handlers get
  const ctx = { app: APP, queue: QUEUE, h: helpers, say, canDo: () => SCRIPT.offers, showTab: (t) => setTab(t, true), startRun, makePlan, showPlan, plans: () => S().plans,
    stopAll: () => Object.values(S().runs).filter((r) => r.state === "working").map((r) => (stopRun(r.id), r)),
    openField: (id, fieldId, cardId) => { if (cardId) S().returnTo = { cardId }; APP.openTask(id, { fieldId }); renderRail(); } };

  // ---------- Events ----------
  toggle.addEventListener("click", () => (S().view === "panel" ? close() : open()));
  scrim.addEventListener("click", close);
  $("#ag-form").addEventListener("submit", (e) => { e.preventDefault(); const v = input.value; input.value = ""; ask(v); });
  root.addEventListener("click", (e) => {
    const t = e.target.closest("[data-intent], [data-how], [data-stop], [data-retry], [data-expand], [data-ev], [data-rej-act], [data-as-act], [data-msg-act], [data-tab], [data-act], [data-open-task], [data-plan-act], [data-confirm-act], #ag-close");
    if (!t || (t.getAttribute("aria-disabled") === "true" && !t.dataset.confirmAct && !t.dataset.rejAct && !t.dataset.msgAct)) return; // a blocked confirm explains itself
    if (t.id === "ag-close") return close();
    if (t.dataset.tab) return setTab(t.dataset.tab, true);
    if (t.dataset.stop) return stopRun(t.dataset.stop);
    if (t.dataset.retry) return retryRun(t.dataset.retry);
    if (t.dataset.rejAct) return rejectAct(cardOf(t.dataset.rejId), t.dataset.rejAct);
    if (t.dataset.asAct) return assignAct(cardOf(t.dataset.asId), t.dataset.asAct);
    if (t.dataset.msgAct) return messageAct(cardOf(t.dataset.msgId), t.dataset.msgAct);
    if (t.dataset.ev) {
      const c = cardOf(t.dataset.ev); c.open = c.open || new Set();
      c.open.has(t.dataset.key) ? c.open.delete(t.dataset.key) : c.open.add(t.dataset.key);
      return updateCard(c.id);
    }
    if (t.dataset.expand) {
      const p = S().plans[t.dataset.expand], gi = Number(t.dataset.group);
      p.open = p.open || new Set();
      p.open.has(gi) ? p.open.delete(gi) : p.open.add(gi);
      return updateCard(p.cardId);
    }
    if (t.dataset.act === "open" || t.dataset.act === "back") return open();
    if (t.dataset.how) {
      const c = cardOf(t.dataset.how);
      c.howOpen = !c.howOpen;
      t.setAttribute("aria-expanded", String(c.howOpen));
      $(`#how-${c.id}`).hidden = !c.howOpen;
      return;
    }
    if (t.dataset.openTask) {
      const p = t.dataset.plan && S().plans[t.dataset.plan];
      if (p && p.status === "draft") S().returnTo = { planId: p.id }; // the rail offers the way back
      else if (t.dataset.card) S().returnTo = { cardId: t.dataset.card };
      APP.openTask(t.dataset.openTask, { fieldId: t.dataset.field });
      renderRail();
      return;
    }
    if (t.dataset.planAct) return decidePlan(S().plans[t.dataset.planId], t.dataset.planAct === "approve" ? "approved" : "rejected");
    if (t.dataset.confirmAct) return confirmAct(cardOf(t.dataset.confirmId), t.dataset.confirmAct);
    if (t.dataset.intent) { runIntent(t.dataset.intent, t.textContent.trim(), t.dataset.arg); }
  });
  root.addEventListener("change", (e) => {
    const g = e.target.closest("input[data-tick-group]");
    if (g) {
      const p = S().plans[g.dataset.tickGroup];
      g.dataset.ids.split(",").forEach((id) => (g.checked ? p.ticked.add(id) : p.ticked.delete(id)));
      updateCard(p.cardId); renderRail();
      return;
    }
    const cb = e.target.closest("input[data-tick]"); if (!cb) return;
    const p = S().plans[cb.dataset.tick];
    cb.checked ? p.ticked.add(cb.dataset.id) : p.ticked.delete(cb.dataset.id);
    updateCard(p.cardId); renderRail();
  });
  root.addEventListener("input", (e) => {
    const mt = e.target.closest("textarea[data-mtext]");
    if (mt) {
      const c = cardOf(mt.dataset.mtext); c.text = mt.value;
      const go = $(`#card-${c.id} [data-msg-act="go"]`);
      if (go) c.text.trim() ? go.removeAttribute("aria-disabled") : go.setAttribute("aria-disabled", "true");
      return;
    }
    const rc = e.target.closest("textarea[data-rcomment]");
    if (rc) {
      const c = cardOf(rc.dataset.rcomment); c.comment = rc.value;
      const go = $(`#card-${c.id} [data-rej-act="go"]`);
      if (go) c.comment.trim() ? go.removeAttribute("aria-disabled") : go.setAttribute("aria-disabled", "true");
      return;
    }
    const ta = e.target.closest("textarea[data-comment]"); if (!ta) return;
    const c = cardOf(ta.dataset.comment); c.comment = ta.value;
    const go = $(`#card-${c.id} [data-confirm-act="go"]`);
    if (go) c.comment.trim() ? go.removeAttribute("aria-disabled") : go.setAttribute("aria-disabled", "true");
  });
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && root.classList.contains("is-sheet")) { e.stopPropagation(); close(); return; }
    const tab = e.target.closest('[role="tab"]');
    if (tab && (e.key === "ArrowRight" || e.key === "ArrowLeft")) { e.preventDefault(); setTab(S().tab === "chat" ? "activity" : "chat", true); }
  });
  document.addEventListener("app:panel", (e) => {
    const ag = S(); if (small.matches) return;
    if (e.detail.open && ag.view === "panel") { ag.view = "rail"; ag.railAuto = true; render(); }
    else if (!e.detail.open && ag.view === "rail" && ag.railAuto) { ag.view = "panel"; ag.railAuto = false; render(); }
  });
  function start() { APP.state().agent = fresh(); SCRIPT.greet(ctx); render(); }
  document.addEventListener("app:reset", start);
  small.addEventListener("change", () => { const ag = S(); ag.view = small.matches ? "closed" : "panel"; ag.railAuto = false; render(); });

  // For checks and later phases
  window.AGENT = { say, ask, runIntent, startRun, stopRun, open, close, state: S, showActivity: () => setTab("activity", true) };
  // P6: "Skip to the Inbox agent" jumps past the Inbox table straight to the message box
  document.getElementById("skip-agent").addEventListener("click", (e) => { e.preventDefault(); APP.showInbox(); setTab("chat"); open(); });

  // ---------- Boot: the brief is the agent's first message (stage 2) ----------
  start();
})();
