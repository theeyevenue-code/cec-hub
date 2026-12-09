/* CEC Hub frontend — plain JS, hash routing, no build step.
   Server-parsed SOP block HTML is trusted (the server escapes it);
   everything else goes through esc() before touching the page. */

"use strict";

const view = document.getElementById("view");

function esc(s) {
    return String(s == null ? "" : s)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;")
        .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

async function getJSON(url) {
    const res = await fetch(url);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Something went wrong.");
    return data;
}

function errorPanel(message) {
    return `<div class="error-panel">${esc(message)}<br>
        <small>Try again, or close this tab and double-click START.bat.
        Still stuck? Ask Mark.</small></div>`;
}

/* --- Who's using this? (cookie only, for the Hub's own log lines) ------- */

function getStaff() {
    const m = document.cookie.match(/(?:^|;\s*)hub_staff=([^;]*)/);
    return m ? decodeURIComponent(m[1]) : "";
}

function setStaff(name) {
    document.cookie = "hub_staff=" + encodeURIComponent(name) +
        "; max-age=31536000; path=/; SameSite=Lax";
}

async function initStaffPicker() {
    const picker = document.getElementById("staff-picker");
    try {
        const data = await getJSON("/api/staff");
        (data.staff || []).forEach((name) => {
            const opt = document.createElement("option");
            opt.value = name;
            opt.textContent = name;
            picker.appendChild(opt);
        });
        picker.value = getStaff();
    } catch (e) { /* the picker is optional — never block the Hub on it */ }
    picker.addEventListener("change", () => {
        setStaff(picker.value);
        if (location.hash === "" || location.hash === "#/") renderHome();
        if (location.hash === "#/queue") { wq.owner = null; renderWorkQueue(); }   // Yes / Not now depend on who is picked
    });
}

/* --- Router -------------------------------------------------------------- */

const routes = [
    { re: /^#?\/?$/, fn: renderHome },
    { re: /^#\/sops$/, fn: renderSopList },
    { re: /^#\/sop\/([A-Za-z0-9._-]+)$/, fn: (m) => renderSop(m[1]) },
    { re: /^#\/reviews$/, fn: renderReviews },
    { re: /^#\/invoices$/, fn: renderInvoices },
    { re: /^#\/followups$/, fn: renderFollowups },
    { re: /^#\/letters$/, fn: renderLetters },
    { re: /^#\/todo$/, fn: renderTodo },
    { re: /^#\/queue$/, fn: () => renderWorkQueue() },
    { re: /^#\/panel$/, fn: renderPanel },
    { re: /^#\/credits$/, fn: renderCredits },
    { re: /^#\/stock$/, fn: renderStock },
    { re: /^#\/lenses$/, fn: renderLenses },
    { re: /^#\/recalls$/, fn: renderRecalls },
    { re: /^#\/healthfund$/, fn: renderHealthFund },
    { re: /^#\/medicare$/, fn: renderMedicare },
    { re: /^#\/checkin$/, fn: renderCheckin },
    { re: /^#\/checkin\/([0-9a-f]{32})$/, fn: (m) => renderCheckinCheck(m[1]) },
    { re: /^#\/sendguide$/, fn: renderSendGuide },
    { re: /^#\/lensoptions$/, fn: renderLensOptions },
    { re: /^#\/picklens$/, fn: renderPickLens },           // hidden: static/picklens.js, no tile yet (Mark, 8 Nov 2026)
    { re: /^#\/stocktake$/, fn: renderStocktakeList },
    { re: /^#\/stocktake\/(\d{8}-\d{4}-[0-9a-f]{4})$/, fn: (m) => renderStocktake(m[1]) },
    { re: /^#\/notag$/, fn: renderNoTag },                  // Frame has no tag (Mark 7 Dec 2026)
    { re: /^#\/jobs-arrived$/, fn: renderJobsArrived },
    { re: /^#\/scanner$/, fn: renderScanner },
    { re: /^#\/scanner-settings$/, fn: renderScanner },   // old link, same page
    { re: /^#\/scanner-help$/, fn: renderScannerHelp },
    { re: /^#\/print(\/open)?$/, fn: (m) => renderPrint(!!m[1]) },   // /open = single price sheets shown
];

/* Stale-tab guard (4 Nov 2026: staff had to refresh the Hub before Jobs arrived would text). A tab
   keeps running the code it opened with, however old. When the Hub's code has changed since, the
   next page change reloads it - never mid-task: only on navigation, or on coming back to the tab
   while it shows Home or an empty Jobs arrived list. */
let hubCodeTag = null;
async function hubCodeChanged() {
    try {
        const r = await fetch("/app.js", { method: "HEAD", cache: "no-store" });
        const tag = r.ok ? (r.headers.get("ETag") || r.headers.get("Last-Modified") || "") : "";
        if (!tag) return false;
        if (hubCodeTag === null) { hubCodeTag = tag; return false; }
        return tag !== hubCodeTag;
    } catch (e) { return false; }
}
function reloadIfHubChanged() { hubCodeChanged().then((changed) => { if (changed) location.reload(); }); }
document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    const h = location.hash || "#/";
    if (h === "#/" || (h === "#/jobs-arrived" && !ja.lines.size)) reloadIfHubChanged();
});

function route() {
    reloadIfHubChanged();
    const hash = location.hash || "#/";
    // panel-mode = the slim companion window; strips the Hub chrome (see CSS)
    document.body.classList.toggle("panel-mode", hash === "#/panel");
    // lens-mono = the Lens Finder's white, monochrome page (see .lens-page CSS)
    document.body.classList.toggle("lens-mono", hash === "#/lenses" || hash === "#/lensoptions");
    // print-wide = the Print page uses the whole width of a big screen, so its previews can be large
    document.body.classList.toggle("print-wide", hash === "#/print" || hash === "#/print/open");
    for (const r of routes) {
        const m = hash.match(r.re);
        if (m) { r.fn(m); window.scrollTo(0, 0); return; }
    }
    renderHome();
}

window.addEventListener("hashchange", route);

/* --- Home ---------------------------------------------------------------- */

async function renderHome() {
    view.innerHTML = `<div class="loading-panel">Opening the Hub…</div>`;
    let data;
    let attn = {};
    try {
        // attention is best-effort: the home page must render even if it fails
        const [tilesData, attnData, asstData] = await Promise.all([
            getJSON("/api/tiles"),
            getJSON("/api/attention").catch(() => ({ tiles: {} })),
            getJSON("/api/assistant/status").catch(() => null),
        ]);
        data = tilesData;
        attn = attnData.tiles || {};
        asst.status = asstData;
    } catch (e) {
        view.innerHTML = errorPanel(e.message);
        return;
    }
    const who = getStaff();
    const hello = who ? `Hello ${esc(who)} — what do you need?`
                      : "What do you need?";

    const all = data.tiles || [];
    // needs-attention tiles live in their own compact 2-across block BELOW the
    // everyday tools (Mark, 13 Oct 2026: "I use them way more than the 6 big boxes")
    const hot = all.filter((t) => attn[t.id] && attn[t.id].count > 0)
        .sort((x, y) => ((x.id === "todo" ? -1 : 0) - (y.id === "todo" ? -1 : 0)) ||
                        (attn[y.id].alert - attn[x.id].alert) ||
                        (attn[y.id].count - attn[x.id].count));
    const quiet = all.filter((t) => !hot.includes(t));

    const hotTile = (t) => {
        const a = attn[t.id];
        return `<a class="tile tile-attn${a.alert ? " tile-alert" : ""}" href="${esc(t.link)}">
            <span class="tile-badge">${a.count > 9 ? "9+" : a.count}</span>
            <span class="tile-icon" aria-hidden="true">${esc(t.icon)}</span>
            <span class="tile-name">${esc(t.name)}</span>
            <ul class="tile-attn-items">
                ${(a.todos || []).map((td) => `<li>
                    <span class="todo-do">${esc(td.do)}</span>
                    <span class="todo-how">${esc(td.how)}</span>
                </li>`).join("")}
            </ul>
            <span class="tile-more">open →</span>
        </a>`;
    };
    const quietTile = (t, i) => {
        const external = !!t.external;
        const target = external ? ` target="_blank" rel="noopener"` : "";
        const editBtns = homeEdit ? `<span class="tile-editbar">
            <button data-move="-1" data-id="${esc(t.id)}" title="Move earlier">←</button>
            <button data-move="1" data-id="${esc(t.id)}" title="Move later">→</button>
            <button data-hide="${esc(t.id)}" title="Hide this tile">hide</button>
        </span>` : "";
        return `<a class="tile${homeEdit ? " tile-editing" : ""}" href="${homeEdit ? "#" : esc(t.link)}"${target}>
            ${editBtns}
            <span class="tile-icon" aria-hidden="true">${esc(t.icon)}</span>
            <span class="tile-name">${esc(t.name)}</span>
            <span class="tile-desc">${esc(t.description)}</span>
            ${external && !homeEdit ? `<span class="tile-external">Opens in a new tab</span>` : ""}
        </a>`;
    };

    view.innerHTML = `
        <div class="greeting">${hello}
            <button class="btn btn-quiet home-edit-btn" id="home-edit">
                ${homeEdit ? "✔ Done" : "✏ Edit layout"}</button>
        </div>
        ${homeEdit ? "" : asstHomePanel()}
        ${hot.length && quiet.length ? `<div class="attn-head attn-head-quiet attn-head-first">Everything else</div>` : ""}
        <div class="tile-grid">${quiet.map(quietTile).join("")}</div>
        ${hot.length ? `<div class="attn-head attn-head-after">Needs attention</div>
            <div class="attn-grid">${hot.map(hotTile).join("")}</div>` : ""}
        ${homeEdit && (data.hidden || []).length ? `<div class="hidden-bar">
            Hidden: ${(data.hidden || []).map((h) =>
                `<button class="chip" data-show="${esc(h)}">${esc(h)} — show</button>`).join(" ")}
        </div>` : ""}
        ${sysMapPanel()}`;

    asstWireHome();
    document.getElementById("home-edit").addEventListener("click", () => {
        homeEdit = !homeEdit;
        renderHome();
    });
    if (homeEdit) {
        const order = all.map((t) => t.id);
        const save = async (newOrder, newHidden) => {
            await postJSON("/api/tilelayout", {
                order: newOrder || order,
                hidden: newHidden || (data.hidden || []),
            }).catch((e) => alert(e.message));
            renderHome();
        };
        view.querySelectorAll("[data-move]").forEach((b) => b.addEventListener("click", (ev) => {
            ev.preventDefault(); ev.stopPropagation();
            const id = ev.target.dataset.id;
            const d = parseInt(ev.target.dataset.move, 10);
            const i = order.indexOf(id);
            const j = i + d;
            if (i < 0 || j < 0 || j >= order.length) return;
            [order[i], order[j]] = [order[j], order[i]];
            save(order);
        }));
        view.querySelectorAll("[data-hide]").forEach((b) => b.addEventListener("click", (ev) => {
            ev.preventDefault(); ev.stopPropagation();
            save(order, [...(data.hidden || []), ev.target.dataset.hide]);
        }));
        view.querySelectorAll("[data-show]").forEach((b) => b.addEventListener("click", (ev) => {
            ev.preventDefault();
            save(order, (data.hidden || []).filter((h) => h !== ev.target.dataset.show));
        }));
    }
}

let homeEdit = false;

/* --- System map: what keeps the always-on tools running -------------------- */
/* A quiet, collapsed reference at the bottom of the home view. Its whole job is
   to answer the recurring worry: "if I close Claude, do the tools stop?" No —
   each tool is owned by its own Windows Scheduled Task, not by Claude. */
function sysMapPanel() {
    const tools = [
        { icon: "📝", name: "Referral generator", port: "5678", owner: "CEC Referral Watchdog" },
        { icon: "👁", name: "SightTrack",          port: "5681", owner: "CEC SightTrack Watchdog" },
        { icon: "🧭", name: "CEC Hub (this page)",  port: "5680", owner: "CEC Hub Watchdog" },
    ];
    const card = (t) => `<div class="sysmap-tool">
        <span class="sysmap-tool-icon" aria-hidden="true">${t.icon}</span>
        <span class="sysmap-tool-name">${esc(t.name)}</span>
        <span class="sysmap-tool-port">port ${esc(t.port)}</span>
        <span class="sysmap-tool-owner">kept alive by<br><b>${esc(t.owner)}</b></span>
    </div>`;
    return `<details class="sysmap">
        <summary><span class="sysmap-sum-icon">🔧</span> How the tools stay running
            <span class="sysmap-sum-hint">— why closing Claude is safe</span></summary>
        <div class="sysmap-body">
            <div class="sysmap-owner-row">Windows Task Scheduler starts &amp; babysits each tool</div>
            <div class="sysmap-arrows" aria-hidden="true">▼&nbsp;&nbsp;&nbsp;&nbsp;▼&nbsp;&nbsp;&nbsp;&nbsp;▼</div>
            <div class="sysmap-tools">${tools.map(card).join("")}</div>
            <div class="sysmap-safe">✓ Claude is <b>not</b> in this chain. Closing or restarting
                Claude does <b>not</b> stop these tools — the Scheduled Tasks do.</div>
            <div class="sysmap-restart">
                <b>When a tool needs a restart</b> (e.g. after new code): don't launch it from
                Claude directly — that ties it to Claude and it dies when Claude closes. Instead
                ask Claude to <i>trigger the watchdog task</i>, or run in PowerShell:
                <code>Start-ScheduledTask -TaskName 'CEC&nbsp;Referral&nbsp;Watchdog'</code>
                (swap in the tool's task name from above).
            </div>
        </div>
    </details>`;
}

/* --- SOP list -------------------------------------------------------------- */

let sopCategory = "All";

async function renderSopList() {
    view.innerHTML = `<div class="loading-panel">Getting the guides…</div>`;
    let data;
    try {
        data = await getJSON("/api/sops");
    } catch (e) {
        view.innerHTML = errorPanel(e.message);
        return;
    }
    const sops = data.sops || [];
    const cats = ["All", ...new Set(sops.map((s) => s.category))];
    if (!cats.includes(sopCategory)) sopCategory = "All";

    view.innerHTML = `
        <a class="btn btn-quiet btn-back" href="#/">← Home</a>
        <h1 class="page-title">How-To Guides</h1>
        <p class="page-sub">Tap a guide and follow the steps. Use the search box if you know what you're after.</p>
        <div class="sops-layout">
            <nav class="cat-sidebar" aria-label="Guide categories">
                ${cats.map((c) => `<button class="cat-btn${c === sopCategory ? " active" : ""}"
                    data-cat="${esc(c)}">${esc(c)}</button>`).join("")}
            </nav>
            <div class="sops-main">
                <input class="search-box" id="sop-search" type="search"
                    placeholder="Search the guides… (e.g. paper, HYLO, scorecard)"
                    autocomplete="off" aria-label="Search the guides">
                <div id="sop-results"></div>
            </div>
        </div>`;

    const resultsEl = document.getElementById("sop-results");
    const searchEl = document.getElementById("sop-search");

    function showList() {
        const visible = sopCategory === "All"
            ? sops : sops.filter((s) => s.category === sopCategory);
        if (!visible.length) {
            resultsEl.innerHTML = `<div class="empty-panel">No guides in this category yet.</div>`;
            return;
        }
        resultsEl.innerHTML = visible.map((s) => `
            <a class="sop-card" href="#/sop/${esc(s.slug)}">
                <div class="sop-card-title">${esc(s.title)}</div>
                <div class="sop-card-summary">${esc(s.summary)}</div>
                <div class="sop-card-meta">
                    <span class="chip">${esc(s.category)}</span>
                    ${s.updated ? `<span class="chip">Updated ${esc(s.updated)}</span>` : ""}
                    ${s.owner ? `<span class="chip">Owner: ${esc(s.owner)}</span>` : ""}
                    ${s.mark_count ? `<span class="chip chip-amber">Some details still being confirmed</span>` : ""}
                </div>
            </a>`).join("");
    }

    let timer = null;
    searchEl.addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(async () => {
            const q = searchEl.value.trim();
            if (!q) { showList(); return; }
            try {
                const found = await getJSON("/api/sop-search?q=" + encodeURIComponent(q));
                const results = found.results || [];
                resultsEl.innerHTML = results.length
                    ? results.map((r) => `
                        <a class="sop-card" href="#/sop/${esc(r.slug)}">
                            <div class="sop-card-title">${esc(r.title)}</div>
                            <div class="sop-card-summary">${esc(r.snippet)}</div>
                            <div class="sop-card-meta"><span class="chip">${esc(r.category)}</span></div>
                        </a>`).join("")
                    : `<div class="empty-panel">Nothing found for “${esc(q)}”.
                        Try a different word, or browse the categories on the left.</div>`;
            } catch (e) {
                resultsEl.innerHTML = errorPanel(e.message);
            }
        }, 250);
    });

    view.querySelectorAll(".cat-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
            sopCategory = btn.dataset.cat;
            searchEl.value = "";
            view.querySelectorAll(".cat-btn").forEach((b) =>
                b.classList.toggle("active", b === btn));
            showList();
        });
    });

    showList();
}

/* --- SOP detail ------------------------------------------------------------ */

function blockHTML(b) {
    switch (b.type) {
        case "heading":
            return `<h2>${esc(b.text)}</h2>`;
        case "para":
            return `<p>${b.html}</p>`;
        case "bullets":
            return `<ul>${b.items.map((i) => `<li>${i}</li>`).join("")}</ul>`;
        case "image":
            return `<img src="${esc(b.src)}" alt="${esc(b.alt)}">`;
        case "note":
            return `<div class="note-box">${b.html}</div>`;
        case "branch":
            return `<div class="branch">
                <span class="branch-label">DECISION</span>
                <div class="branch-q">If ${b.condition} …</div>
                <div class="branch-row"><span class="branch-yesno branch-yes">YES</span>
                    <span>${b.action}</span></div>
                <div class="branch-row"><span class="branch-yesno branch-no">NO</span>
                    <span>Carry on to the next step.</span></div>
            </div>`;
        case "step":
            return `<div class="step" role="checkbox" aria-checked="false" tabindex="0">
                <span class="step-tick" aria-hidden="true">✓</span>
                <span class="step-text"><span class="step-number">${esc(b.number)}.</span>
                    ${b.html}</span>
            </div>`;
        default:
            return "";
    }
}

async function renderSop(slug) {
    view.innerHTML = `<div class="loading-panel">Opening the guide…</div>`;
    let sop;
    try {
        sop = await getJSON("/api/sops/" + encodeURIComponent(slug));
    } catch (e) {
        view.innerHTML = `${errorPanel(e.message)}
            <p style="text-align:center;margin-top:18px">
                <a class="btn" href="#/sops">Back to the guides</a></p>`;
        return;
    }
    const meta = sop.meta || {};
    view.innerHTML = `
        <a class="btn btn-quiet btn-back" href="#/sops">← All guides</a>
        <div class="sop-header">
            <div>
                <h1 class="sop-title">${esc(sop.title)}</h1>
                <div class="sop-meta">
                    ${meta.category ? `<span class="chip">${esc(meta.category)}</span>` : ""}
                    ${meta.updated ? `<span class="chip">Updated ${esc(meta.updated)}</span>` : ""}
                    ${meta.owner ? `<span class="chip">Owner: ${esc(meta.owner)}</span>` : ""}
                    ${(sop.mark_flags || []).length
                        ? `<span class="chip chip-amber">Some details still being confirmed — ask Mark if unsure</span>` : ""}
                </div>
            </div>
            <button class="btn btn-quiet" id="print-btn">🖨️ Print this guide</button>
        </div>
        <p class="tick-hint">Tap each step as you do it. Ticks are just for you — they reset when you leave the page.</p>
        <div class="sop-blocks">${(sop.blocks || []).map(blockHTML).join("")}</div>`;

    document.getElementById("print-btn").addEventListener("click", () => window.print());

    view.querySelectorAll(".step").forEach((step) => {
        const toggle = (e) => {
            if (e.target.closest("a")) return;  // links inside steps still work
            step.classList.toggle("done");
            step.setAttribute("aria-checked", step.classList.contains("done"));
        };
        step.addEventListener("click", toggle);
        step.addEventListener("keydown", (e) => {
            if (e.key === " " || e.key === "Enter") { e.preventDefault(); toggle(e); }
        });
    });
}

/* --- Reviews ---------------------------------------------------------------- */

async function renderReviews() {
    view.innerHTML = `<div class="loading-panel">Checking the review numbers…</div>`;
    let data;
    try {
        data = await getJSON("/api/reviews/status");
    } catch (e) {
        view.innerHTML = errorPanel(e.message);
        return;
    }
    const head = `
        <a class="btn btn-quiet btn-back" href="#/">← Home</a>
        <h1 class="page-title">Google Reviews</h1>
        <p class="page-sub">The review helper texts happy patients a link to leave us a Google review.</p>`;

    if (!data.connected) {
        view.innerHTML = head + `<div class="empty-panel">${esc(data.message)}</div>`;
        return;
    }
    const n = data.sent_last_7_days;
    view.innerHTML = head + `
        ${data.alert ? `<div class="confirm-strip review-alert">
            <p>⚠ ${esc(data.alert)}</p></div>` : ""}
        <div class="card stat-card${data.alert ? " stat-card-warn" : ""}">
            <div class="stat-number">${n == null ? "—" : esc(n)}</div>
            <div class="stat-label">review invitations sent in the last 7 days</div>
            <div class="stat-foot">
                ${data.bot_enabled === true ? `<span class="chip chip-on">Helper is ON</span>` : ""}
                ${data.bot_enabled === false ? `<span class="chip chip-off">Helper is switched OFF</span>` : ""}
                ${data.last_run ? `&nbsp; Last run ${esc(data.last_run)}${data.last_result ? ` — ${esc(data.last_result)}` : ""}` : ""}
            </div>
        </div>
        <div class="card">
            <h2>What this page tells you</h2>
            <p>Nothing to do here day-to-day — it's just a window. If a patient mentions
            they got a review text, this is where it came from.</p>
            <p>You don't have to watch the number: if the helper stops running, gets
            switched off, or hits errors, this page says so in amber at the top. If you
            see that, tell Mark — otherwise it's working.</p>
        </div>`;
}

/* --- Scanner (pages read live from the Second Brain clone) -------------------- */

// Both pages are ready-made HTML (their own <style> + one scoped <div>) from files in
// Mark's Second Brain repo — trusted the same way the SOP files on disk are. Their CSS
// is scoped in both directions, so they neither restyle the Hub nor pick up its
// heading colours. `which` = "card" (the five staff fixes) or "settings" (the
// scanner's setting barcodes, scanned off the screen - open to everyone, Mark 22 Sep).
async function renderScannerPage(which, head, foot, wide) {
    view.innerHTML = `<div class="loading-panel">Opening the scanner page…</div>`;
    let data;
    try {
        data = await getJSON("/api/scanner-card/" + which);
    } catch (e) {
        // A Hub backend from before this page (not restarted yet) has no
        // /api/scanner-card: fail soft with the standard panel, not a blank page.
        view.innerHTML = errorPanel(e.message);
        return;
    }
    if (!data.connected) {
        view.innerHTML = head + `<div class="empty-panel">${esc(data.message)}</div>`;
        return;
    }
    // The pages follow the PC's dark-mode setting unless the page says otherwise;
    // the Hub is always light, and pale text on the white panel would vanish.
    document.documentElement.dataset.theme = "light";
    view.innerHTML = head + `
        <div class="scanner-card-host${wide ? " wide" : ""}">${data.html}</div>
        <p class="scanner-card-foot${wide ? " wide" : ""}">Updated ${esc(data.updated)} · ${foot}</p>`;
    // Click a setting code and its table row stacks so the code can go full size (for
    // one the scanner won't read at table size). The page's own script is stripped
    // from the partial; this is it.
    view.querySelectorAll(".cec-scanner-settings img").forEach((img) =>
        img.addEventListener("click", () => img.closest("tr").classList.toggle("zoom")));
}

// The Scanner page IS the setting codes (Mark, 22 Sep: "the point of the page is to
// list key settings in an easy-to-reach area"); the five quick fixes are one button away.
function renderScanner() {
    return renderScannerPage("settings",
        `<div class="scanner-head">
            <a class="btn btn-quiet btn-back" href="#/">← Home</a>
            <a class="btn btn-quiet btn-back" href="#/scanner-help">Not working? Quick fixes</a>
        </div>`,
        "every code is the maker's own, from the NETUM manual", true);
}

function renderScannerHelp() {
    return renderScannerPage("card",
        `<a class="btn btn-quiet btn-back" href="#/scanner">← Scanner codes</a>`,
        "this card comes from Mark's notes, so it changes when they do", false);
}

/* --- Print (Mark, 3 Dec 2026: "a 'print' section with commonly printed stuff") ------
   One table of the sheets staff print most. Print sends the sheet from the synced Drive
   folder straight to the printer box; Open on Drive is there for when it can't. */

async function renderPrint(openNest = false) {
    view.innerHTML = `<div class="loading-panel">Opening Print…</div>`;
    let d;
    try { d = await getJSON("/api/print"); } catch (e) { view.innerHTML = errorPanel(e.message); return; }
    // One white tile per sheet; the whole tile is the button. Print = blue pill; Open = blue text + arrow.
    const tile = (r, groupSides) => {
        const open = r.action === "open";
        const label = `${open ? "Open" : "Print"} ${r.name}${r.sides || groupSides ? ", double-sided" : ""}`;
        // Preview: page 1 of the sheet (made on this PC). "Open" tiles have no sheet here, so no preview.
        const prev = r.thumb
            ? `<span class="pr-tile__prev"><img src="${esc(r.thumb)}" alt="" loading="lazy" onerror="this.parentNode.remove()"></span>` : "";
        const inner = prev + `<span class="pr-tile__name">${esc(r.name)}</span>`
            + (r.note ? `<span class="pr-tile__note">${esc(r.note)}</span>` : "")
            + (r.sides || groupSides ? `<span class="pr-tile__sides">${esc(r.sides || groupSides)}</span>` : "")
            + `<span class="pr-tile__act">${open ? "Open" : "Print"}</span>`;
        const ext = r.external ? ` target="_blank" rel="noopener"` : "";
        if (open) return `<a class="pr-tile pr-tile--open" href="${esc(r.url)}"${ext} aria-label="${esc(label)}">${inner}</a>`;
        if (r.external) return `<a class="pr-tile" href="${esc(r.url)}"${ext} aria-label="${esc(label)}">${inner}</a>`;
        return `<button class="pr-tile" type="button" data-src="${esc(r.url)}" aria-label="${esc(label)}">${inner}</button>`;
    };
    const span = (n) => `--n4:${Math.min(n, 4)}`;
    // A plain group: a heading over its tiles.
    const plain = (g) => `
        <section class="pr-group" style="${span(g.rows.length)}">
            <header class="pr-group__head"><h2 class="pr-group__name">${esc(g.name)}</h2>${g.note ? `<p class="pr-group__note">${esc(g.note)}</p>` : ""}</header>
            <ul class="pr-tiles">${g.rows.map((r) => `<li>${tile(r, g.sides)}</li>`).join("")}</ul>
        </section>`;
    // A nested group (Mark, 3 Dec 2026: "price list- combine into clickable nested stuff"): one tile for
    // the full set (Print prints the set), and Pick one opens the single sheets in a row underneath.
    const nested = (g, gi) => {
        const [set, ...each] = g.rows;
        const prev = set.thumb ? `<span class="pr-tile__prev pr-tile__prev--stack"><img src="${esc(set.thumb)}" alt="" loading="lazy" onerror="this.parentNode.remove()"></span>` : "";
        const print = set.external
            ? `<a class="pr-tile__act" href="${esc(set.url)}" target="_blank" rel="noopener">Print</a>`
            : `<button class="pr-tile__act" type="button" data-src="${esc(set.url)}" aria-label="Print ${esc(set.name)}, double-sided">Print</button>`;
        return `
        <section class="pr-group" style="${span(1)}">
            <header class="pr-group__head"><h2 class="pr-group__name">${esc(g.name)}</h2></header>
            <ul class="pr-tiles"><li><div class="pr-tile pr-tile--set">
                ${prev}<span class="pr-tile__name">${esc(set.name)}</span>
                ${g.sides ? `<span class="pr-tile__sides">${esc(g.sides)}</span>` : ""}
                <span class="pr-set__acts">${print}<button class="pr-pick" type="button" aria-expanded="false" aria-controls="pr-nest-${gi}">Pick one</button></span>
            </div></li></ul>
        </section>
        <div class="pr-nest" id="pr-nest-${gi}" hidden style="--each:${each.length}">
            <h3 class="pr-nest__name">${esc(g.name)}, one at a time</h3>
            <ul class="pr-tiles">${each.map((r) => `<li>${tile(r, g.sides)}</li>`).join("")}</ul>
        </div>`;
    };
    const group = (g, gi) => (g.nest && g.rows.length > 1 ? nested(g, gi) : plain(g));
    view.innerHTML = `
        <a class="btn btn-quiet btn-back" href="#/">← Home</a>
        <div class="pr-page">
            <header class="pr-head">
                <h1 class="pr-title">Print</h1>
                <p class="pr-intro">Where it says <span class="pr-double">Double-sided</span>, choose double-sided in the printer box.</p>
            </header>
            ${d.folder_ok ? "" : `<p class="pr-notice" role="status"><strong>The Hub can't reach the print folder.</strong>Print will open each sheet on Google Drive. Print it from there.</p>`}
            <div class="pr-grid">${d.groups.map((g, gi) => group(g, gi)).join("")}</div>
        </div>`;
    view.querySelectorAll("[data-src]").forEach((b) =>
        b.addEventListener("click", () => printPdf(b.dataset.src, b)));
    const pick = (b) => {
        const panel = document.getElementById(b.getAttribute("aria-controls"));
        const open = panel.hidden;
        panel.hidden = !open;
        b.setAttribute("aria-expanded", String(open));
        b.textContent = open ? "Hide" : "Pick one";
    };
    view.querySelectorAll(".pr-pick").forEach((b) => {
        b.addEventListener("click", () => pick(b));
        if (openNest) pick(b);
    });
}

// Print a PDF without leaving the Hub: load it in a hidden frame and open the printer box.
// iPad / phone browsers can't print a framed PDF, so they open it in a new tab instead.
function printPdf(src, button) {
    const touch = matchMedia("(pointer: coarse)").matches;
    if (touch) { window.open(src, "_blank", "noopener"); return; }
    const old = document.getElementById("pr-frame");
    if (old) old.remove();
    const f = document.createElement("iframe");
    f.id = "pr-frame";
    f.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0";
    const face = button.querySelector(".pr-tile__act") || button;   // a tile keeps its name; only the pill changes
    const label = face.textContent;
    face.textContent = "Opening…";
    button.disabled = true;
    const done = () => { face.textContent = label; button.disabled = false; };
    f.onload = () => {
        setTimeout(() => {
            try { f.contentWindow.focus(); f.contentWindow.print(); }
            catch (e) { window.open(src, "_blank", "noopener"); }
            done();
        }, 400);
    };
    f.src = src;
    document.body.appendChild(f);
    setTimeout(done, 8000);
}

/* --- Invoices (the supplier-invoice helper) ------------------------------------ */

const SUPPLIER_NAMES = {
    HOY: "Hoya (lenses)", COOPER: "CooperVision (contact lenses)",
    MEN: "Menicon (ortho-K)", EYECU: "Eye CU (lens lab)",
    ALC: "Alcon (contact lenses)", INN: "Innovatus / Innovative Contacts",
    L4E: "Little 4 Eyes (frames)", AVIV: "Aviva Mann (frames)",
    BOLLE: "Bolle (safety eyewear)", SOS: "SOS Eyewear",
    SUN: "Sunshades (sunglasses)", CZ: "Carl Zeiss (lenses)",
    INTAKE: "📥 To sort", HEALTH: "🩺 System check",
    FRAMECHK: "🕶 Frame eInvoices to click", WATCHDOG: "🐕 Watchdog",
};

async function renderInvoices() {
    view.innerHTML = `<div class="loading-panel">Checking the invoice helper…</div>`;
    let data;
    try {
        data = await getJSON("/api/invoices/status");
    } catch (e) {
        view.innerHTML = errorPanel(e.message);
        return;
    }
    const head = `
        <a class="btn btn-quiet btn-back" href="#/">← Home</a>
        <h1 class="page-title">Supplier Invoices</h1>
        <p class="page-sub">Invoices enter Optomate by themselves overnight.
        This page only lists the few that need a person.</p>`;

    if (!data.connected) {
        view.innerHTML = head + `<div class="empty-panel">${esc(data.message)}</div>`;
        return;
    }

    // sort every waiting item into ONE of three simple piles
    const frames = [];
    const markPile = [];
    (data.suppliers || []).forEach((s) => (s.needs_human || []).forEach((n) => {
        if (s.supplier === "FRAMECHK") {
            // "MAUIJIM: frame invoice 9116575311 (~$473.00) not in Optomate — ..."
            const m = n.match(/^([A-Z0-9]+):\s*frame invoice\s+(\S+)\s*(\(~?\$[\d,.]+\))?/);
            frames.push(m ? `${SUPPLIER_NAMES[m[1]] || m[1]} — invoice ${m[2]} ${m[3] || ""}`.trim() : n);
        } else {
            markPile.push(`${SUPPLIER_NAMES[s.supplier] || s.supplier}: ${n}`);
        }
    }));
    const broken = data.alert && /error|hasn't|TRIAL/.test(data.alert);

    view.innerHTML = head + `
        ${broken ? `<div class="card" style="border-left:6px solid #b05252">
            <h2>🚨 Tell Mark</h2><p>${esc(data.alert)}</p></div>` : ""}
        ${!frames.length && !markPile.length && !broken ? `
        <div class="card" style="border-left:6px solid #438F73">
            <h2>✅ Nothing to do</h2>
            <p>Every invoice is entered. Come back tomorrow.</p>
        </div>` : ""}
        ${frames.length ? `
        <div class="card">
            <h2>🕶 Click ${frames.length} frame invoice${frames.length === 1 ? "" : "s"} in</h2>
            <ol>
                <li>Open Optomate → the <strong>ProAccounts</strong> button</li>
                <li>Click each invoice below → choose <strong>Invoice</strong>
                    (or <strong>Consignment Invoice</strong> for consignment) → Save</li>
                <li>If it says <em>"item missing from eCat"</em> →
                    press <strong>Report missing items to ProVision</strong></li>
            </ol>
            <ul class="plain-list">${frames.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>
        </div>` : ""}
        ${markPile.length ? `
        <div class="card">
            <h2>🧑‍⚕️ Mark's pile (${markPile.length}) — nothing for staff</h2>
            <div class="log-text">${markPile.map(esc).join("\n")}</div>
        </div>` : ""}
        <p class="details-toggle"><button class="btn btn-quiet" id="inv-details">Show the detail (for Mark)</button></p>
        <div id="inv-detail-panel" style="display:none"></div>`;

    document.getElementById("inv-details").addEventListener("click", () => {
        const panel = document.getElementById("inv-detail-panel");
        const NOT_SUPPLIERS = new Set(["INTAKE", "HEALTH", "FRAMECHK", "WATCHDOG"]);
        const rows = (data.suppliers || [])
            .filter((s) => !NOT_SUPPLIERS.has(s.supplier)).map((s) => `<tr>
                <td><strong>${esc(SUPPLIER_NAMES[s.supplier] || s.supplier)}</strong></td>
                <td>${s.live ? "Entering" : "Trial only"}</td>
                <td>${s.written} invoice${s.written === 1 ? "" : "s"}</td>
                <td>$${s.value.toFixed(2)}</td>
                <td>${esc(s.last_run || "—")}</td>
            </tr>`).join("");
        panel.innerHTML = `<div class="card">
            <h2>📋 Last run — each supplier</h2>
            ${data.last_run ? `<div class="updated-line">Last checked ${esc(data.last_run)}</div>` : ""}
            <table class="lens-table">
                <thead><tr><th>Supplier</th><th>Mode</th><th>Entered</th><th>Value</th><th>Last run</th></tr></thead>
                <tbody>${rows}</tbody>
            </table>
            <p>Suppliers email invoices → the helper reads and enters them overnight,
            checks its own sums, and once a month reconciles against the suppliers'
            statements. Anything unclear lands on this page instead of being guessed.</p>
        </div>`;
        panel.style.display = panel.style.display === "none" ? "" : "none";
    });
}

/* --- Revenue follow-ups ---------------------------------------------------------- */

async function renderFollowups() {
    view.innerHTML = `<div class="loading-panel">Getting the follow-up list…</div>`;
    let data;
    try {
        data = await getJSON("/api/revenue/status");
    } catch (e) {
        view.innerHTML = errorPanel(e.message);
        return;
    }
    const head = `
        <a class="btn btn-quiet btn-back" href="#/">← Home</a>
        <h1 class="page-title">Payment follow-ups</h1>
        <p class="page-sub">Once a month the helper checks every recent sale against the
        payments received. Patients whose sale is still unpaid after ${data.grace_days || 30}
        days end up here — a short, friendly follow-up list, not a debt chase.</p>`;

    if (!data.connected) {
        view.innerHTML = head + `<div class="empty-panel">${esc(data.message)}</div>`;
        return;
    }

    const chase = data.chase || [];
    const banner = data.alert
        ? `<div class="card" style="border-left:6px solid #b8860b">
             <h2>⚠️ Needs a look</h2><p>${esc(data.alert)}</p></div>`
        : (chase.length === 0
            ? `<div class="card" style="border-left:6px solid #438F73">
                 <h2>✅ Nothing to follow up</h2>
                 <p>Every recent sale is either paid or too new to worry about.</p></div>`
            : "");

    const rows = chase.map((e) => `<tr>
        <td><strong>${esc(e.name)}</strong></td>
        <td>$${Number(e.owed).toFixed(2)}</td>
        <td>${esc(e.since)}</td>
        <td>${e.days} days</td>
    </tr>`).join("");

    view.innerHTML = head + banner + `
        ${chase.length ? `
        <div class="card">
            <h2>💰 To follow up (${chase.length} — $${Number(data.chase_value).toFixed(2)})</h2>
            ${data.last_run ? `<div class="updated-line">List refreshed ${esc(data.last_run)}</div>` : ""}
            <table class="lens-table">
                <thead><tr><th>Patient</th><th>Owing</th><th>Sale date</th><th>How long</th></tr></thead>
                <tbody>${rows}</tbody>
            </table>
            <p>A gentle "just confirming how you'd like to settle the balance" when they're
            next in (or when their order is collected) is all this needs.
            <strong>If something looks wrong — e.g. you know they paid — tell Mark</strong>;
            the payment may have been keyed against the wrong record.</p>
        </div>` : ""}
        <div class="card">
            <h2>❓ What is this?</h2>
            <p>Sales are entered in Optomate at the consult, but payment often happens
            later (deposits, pay-on-collection). Almost always that sorts itself out —
            this list only shows the few that didn't: ${data.fully_paid || 0} recent patients
            are fully paid, ${data.fresh_unpaid || 0} are simply not due yet.</p>
        </div>`;
}

/* --- Specialist letters ----------------------------------------------------------- */

async function renderLetters() {
    view.innerHTML = `<div class="loading-panel">Checking for specialist letters…</div>`;
    let data;
    try {
        data = await getJSON("/api/letters/status");
    } catch (e) {
        view.innerHTML = errorPanel(e.message);
        return;
    }
    const head = `
        <a class="btn btn-quiet btn-back" href="#/">← Home</a>
        <h1 class="page-title">Specialist letters</h1>
        <p class="page-sub">When a specialist emails us a report about a patient, the helper
        saves it, works out whose it is, and lists it here. You just link it into their file.</p>`;

    if (!data.connected) {
        view.innerHTML = head + `<div class="empty-panel">${esc(data.message)}</div>`;
        return;
    }

    const matched = data.matched || [];
    const unmatched = data.unmatched || [];
    const banner = (!matched.length && !unmatched.length)
        ? `<div class="card" style="border-left:6px solid #438F73">
             <h2>✅ Nothing waiting</h2><p>Every letter received has been dealt with.</p></div>`
        : "";

    view.innerHTML = head + banner + `
        ${matched.length ? `
        <div class="card">
            <h2>📄 To link into the patient's file (${matched.length})</h2>
            ${data.last_run ? `<div class="updated-line">Last checked ${esc(data.last_run)}</div>` : ""}
            <p>Each file below is in <strong>C:\\CEC\\letters-inbox</strong>, already named
            <em>Surname_First_patientnumber</em>. For each one:</p>
            <ol>
                <li>Open that patient in Optomate → <strong>Docs</strong> tab</li>
                <li>Click <strong>[…]</strong> next to Document, pick the file from
                    <strong>letters-inbox</strong>, then <strong>Add</strong></li>
                <li>Delete the file from letters-inbox once it's linked</li>
            </ol>
            <div class="log-text">${matched.map((f) => esc(f)).join("\n")}</div>
        </div>` : ""}
        ${unmatched.length ? `
        <div class="card">
            <h2>❓ Couldn't tell whose these are (${unmatched.length})</h2>
            <p>The helper couldn't confidently match a patient — open the file and check
            the name yourself. <strong>Never guess</strong>; ask Mark if unsure.</p>
            <div class="log-text">${unmatched.map((f) => esc(f)).join("\n")}</div>
        </div>` : ""}
        <div class="card">
            <h2>❓ What is this?</h2>
            <p>Ophthalmologists and clinics email reports about our patients to info@.
            They used to sit in the inbox until someone found, downloaded, renamed and
            filed them. The helper now does all of that — Optomate just needs a person
            to do the final "Add" so the document is properly registered on the file.</p>
        </div>`;
}

/* --- To-do list ------------------------------------------------------------------ */

async function postJSON(url, body) {
    const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Something went wrong.");
    return data;
}

async function renderTodo() {
    view.innerHTML = `<div class="loading-panel">Getting the list…</div>`;
    let data;
    try {
        data = await getJSON("/api/tasks");
    } catch (e) {
        view.innerHTML = errorPanel(e.message);
        return;
    }
    const tasks = data.tasks || [];
    const open = tasks.filter((t) => !t.done);
    const done = tasks.filter((t) => t.done);

    const row = (t) => `<li class="todo-row${t.done ? " todo-done" : ""}" data-id="${esc(t.id)}">
        <button class="todo-tick" data-act="toggle" title="${t.done ? "Not done after all" : "Done!"}">
            ${t.done ? "✅" : "⬜"}</button>
        <span class="todo-text">${esc(t.text)}${dueChip(t)}${repeatChip(t)}</span>
        <span class="todo-meta">${esc(t.by || "")}${t.done ? " · done" : ""}</span>
        <button class="todo-x" data-act="delete" title="Remove">✕</button>
    </li>`;

    view.innerHTML = `
        <a class="btn btn-quiet btn-back" href="#/">← Home</a>
        <h1 class="page-title">To-do list</h1>
        <p class="page-sub">Shared between everyone. Add it here and it can't be forgotten —
        open items show on the Hub's front page until someone ticks them. Give it a due date
        or make it repeat, and it rolls over each day until it's ticked.</p>
        <div class="card">
            <form id="todo-add" class="todo-addbar">
                <input id="todo-input" type="text" maxlength="200" autocomplete="off"
                       placeholder="Type a task — e.g. Order more contact lens solution">
                <label class="todo-opt">Due
                    <input id="todo-due" type="date"></label>
                <label class="todo-opt">Repeat
                    <select id="todo-repeat">
                        <option value="">No</option>
                        <option value="daily">Every day</option>
                        <option value="weekdays">Mon–Fri</option>
                        <option value="weekly">Weekly</option>
                    </select></label>
                <button class="btn" type="submit">Add</button>
            </form>
            <ul class="todo-list">${open.map(row).join("") ||
                `<li class="todo-empty">Nothing to do — lovely.</li>`}</ul>
        </div>
        ${done.length ? `<div class="card">
            <h2>Done (${done.length})</h2>
            <ul class="todo-list">${done.slice(0, 20).map(row).join("")}</ul>
        </div>` : ""}`;

    document.getElementById("todo-add").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const inp = document.getElementById("todo-input");
        if (!inp.value.trim()) return;
        const body = { action: "add", text: inp.value };
        const due = document.getElementById("todo-due").value;
        const rep = document.getElementById("todo-repeat").value;
        if (due) body.due = due;
        if (rep) body.repeat = { kind: rep };
        try { await postJSON("/api/tasks", body); renderTodo(); }
        catch (e) { alert(e.message); }
    });
    view.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", async (ev) => {
        ev.preventDefault();
        const id = ev.target.closest(".todo-row").dataset.id;
        const act = ev.target.dataset.act;
        if (act === "delete" && !confirm("Remove this task?")) return;
        try { await postJSON("/api/tasks", { action: act, id }); renderTodo(); }
        catch (e) { alert(e.message); }
    }));
}

/* --- Companion panel (slim corner window: tabbed compact Hub tools) ----------------
   A small always-in-the-corner window that hosts several Hub tools behind a tiny
   tab bar (To-do, Credits, …). Each tool renders a compact view into #p-body.
   All money/clinical numbers come straight from the API — never computed here. */

let panelTab = "todo";
const PANEL_TABS = [
    { id: "todo", label: "To-do", fn: panelTodo },
    { id: "credits", label: "Credits", fn: panelCredits },
    { id: "check", label: "Check", fn: panelCheck },
];

async function renderPanel() {
    view.innerHTML = `<div class="p-wrap">
        <div class="p-head">
            <div class="p-tabs">${PANEL_TABS.map((t) =>
                `<button class="p-tab${t.id === panelTab ? " on" : ""}" data-tab="${t.id}">${esc(t.label)}</button>`).join("")}</div>
            <select id="panel-staff" class="p-staff" title="Who's using this?">
                <option value="">— you —</option>
            </select>
            <button id="panel-refresh" class="p-refresh" title="Refresh">⟳</button>
        </div>
        <div class="p-body" id="p-body"><div class="p-empty">Loading…</div></div>
    </div>`;

    // shared staff picker (attribution — the topbar one is hidden in panel mode)
    const staffSel = document.getElementById("panel-staff");
    try {
        (((await getJSON("/api/staff")).staff) || []).forEach((name) => {
            const o = document.createElement("option");
            o.value = name; o.textContent = name; staffSel.appendChild(o);
        });
        staffSel.value = getStaff();
    } catch (e) { /* optional */ }
    staffSel.addEventListener("change", () => setStaff(staffSel.value));
    document.getElementById("panel-refresh").addEventListener("click", renderPanel);
    view.querySelectorAll(".p-tab").forEach((b) => b.addEventListener("click", () => {
        panelTab = b.dataset.tab; renderPanel();
    }));

    const body = document.getElementById("p-body");
    const tab = PANEL_TABS.find((t) => t.id === panelTab) || PANEL_TABS[0];
    try { await tab.fn(body); }
    catch (e) { body.innerHTML = `<p class="p-err">${esc(e.message)}</p>`; }
}

async function panelTodo(body) {
    const tasks = (await getJSON("/api/tasks")).tasks || [];
    const open = tasks.filter((t) => !t.done);
    const done = tasks.filter((t) => t.done);
    const row = (t) => `<li class="p-row${t.done ? " p-done" : ""}" data-id="${esc(t.id)}">
        <button class="p-tick" data-act="toggle" aria-label="${t.done ? "undo" : "done"}">${t.done ? "✅" : "⬜"}</button>
        <span class="p-text">${esc(t.text)}${dueChip(t)}${repeatChip(t)}</span>
        <button class="p-x" data-act="delete" aria-label="remove">✕</button>
    </li>`;
    body.innerHTML = `
        <form id="panel-add" class="p-add">
            <input id="panel-input" type="text" maxlength="200" autocomplete="off" placeholder="Add a task…">
            <div class="p-add-opts">
                <input id="panel-due" type="date" title="Due date">
                <select id="panel-repeat" title="Repeat">
                    <option value="">once</option><option value="daily">daily</option>
                    <option value="weekdays">Mon–Fri</option><option value="weekly">weekly</option>
                </select>
                <button class="btn p-add-btn" type="submit">Add</button>
            </div>
        </form>
        <ul class="p-list">${open.map(row).join("") || `<li class="p-empty">Nothing to do 🎉</li>`}</ul>
        ${done.length ? `<details class="p-done-wrap"><summary>Done (${done.length})</summary>
            <ul class="p-list">${done.slice(0, 15).map(row).join("")}</ul></details>` : ""}`;

    document.getElementById("panel-add").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const inp = document.getElementById("panel-input");
        if (!inp.value.trim()) return;
        const payload = { action: "add", text: inp.value };
        const due = document.getElementById("panel-due").value;
        const rep = document.getElementById("panel-repeat").value;
        if (due) payload.due = due;
        if (rep) payload.repeat = { kind: rep };
        try { await postJSON("/api/tasks", payload); renderPanel(); } catch (e) { alert(e.message); }
    });
    body.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", async (ev) => {
        ev.preventDefault();
        const id = ev.target.closest(".p-row").dataset.id;
        const act = ev.target.dataset.act;
        if (act === "delete" && !confirm("Remove this task?")) return;
        try { await postJSON("/api/tasks", { action: act, id }); renderPanel(); } catch (e) { alert(e.message); }
    }));
}

async function panelCredits(body) {
    const data = await getJSON("/api/credits");
    const creds = data.credits || [];
    const sup = data.suppliers || {};
    const active = creds.filter((c) => c.status !== "done");
    const money = (n) => `$${Number(n).toFixed(2)}`;
    const outstanding = active.reduce((s, c) => s + (Number(c.amount) || 0), 0);
    const overdue = active.filter((c) => c.overdue).length;

    // status/age straight from the API (nightly watcher sets arrived/possible)
    const statusChip = (c) => {
        if (c.status === "arrived") return `<span class="p-chip p-chip-ok">✓ arrived — check statement, then tick</span>`;
        if (c.status === "possible") return `<span class="p-chip p-chip-warn">possible — check</span>`;
        if (c.overdue) return `<span class="p-chip p-chip-crit">⚠ chase — ${c.days_open}d</span>`;
        if (typeof c.days_open === "number") return `<span class="p-chip">waiting ${c.days_open}d</span>`;
        return "";
    };
    const row = (c) => `<li class="p-row" data-id="${esc(c.id)}">
        <button class="p-tick" data-act="done" title="On our statement — tick off">⬜</button>
        <span class="p-text"><strong>${esc(sup[c.supplier] || c.supplier)}</strong> — ${esc(c.text)}
            ${Number(c.amount) ? `<span class="p-chip p-chip-amt">${money(c.amount)}</span>` : ""}
            ${statusChip(c)}</span>
        <button class="p-x" data-act="delete" aria-label="remove">✕</button>
    </li>`;
    body.innerHTML = `
        <div class="p-owed"><strong>${money(outstanding)}</strong> owed · ${active.length} credit${active.length === 1 ? "" : "s"}${overdue ? ` · <span class="p-owed-chase">${overdue} to chase</span>` : ""}</div>
        <form id="credit-add" class="p-add">
            <input id="credit-input" type="text" maxlength="200" autocomplete="off" placeholder="Who / what — e.g. Mr Smith, scratched lens back">
            <div class="p-add-opts">
                <select id="credit-sup">${Object.entries(sup).map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join("")}</select>
                <input id="credit-amount" type="text" inputmode="decimal" autocomplete="off" placeholder="$" style="max-width:5.5em">
                <button class="btn p-add-btn" type="submit">Watch</button>
            </div>
        </form>
        <ul class="p-list">${active.map(row).join("") || `<li class="p-empty">No credits outstanding 🎉</li>`}</ul>`;

    document.getElementById("credit-add").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const txt = document.getElementById("credit-input").value.trim();
        if (!txt) return;
        const payload = { action: "add", supplier: document.getElementById("credit-sup").value,
                          text: txt, amount: document.getElementById("credit-amount").value };
        try { await postJSON("/api/credits", payload); renderPanel(); } catch (e) { alert(e.message); }
    });
    body.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", async (ev) => {
        ev.preventDefault();
        const id = ev.target.closest(".p-row").dataset.id;
        const act = ev.target.dataset.act;
        if (act === "delete" && !confirm("Remove this credit?")) return;
        try { await postJSON("/api/credits", { action: act, id }); renderPanel(); } catch (e) { alert(e.message); }
    }));
}

// Order checker: scan/type an order number -> the speccheck engine's verdict.
// The Hub only proxies; the numbers come from the engine (see hub/ordercheck.py).
const OC_CHECK_LABEL = { expiry: "Rx expiry", script: "Script match", type: "Lens type" };
const OC_VCLASS = { GREEN: "oc-ok", ISSUE: "oc-crit", UNVERIFIED: "oc-warn" };
const OC_MARK = { GREEN: "✓", ISSUE: "✕", UNVERIFIED: "?" };

function ocRender(data) {
    if (!data.connected) return `<div class="oc-msg">${esc(data.message || "Not connected.")}</div>`;
    if (data.error) return `<div class="oc-msg oc-msg-warn">${esc(data.error)}</div>`;
    const r = data.result;
    if (!r) return `<div class="oc-msg">No result.</div>`;
    const lines = Object.entries(r.checks || {}).map(([k, c]) => `
        <div class="oc-line">
            <span class="oc-k">${esc(OC_CHECK_LABEL[k] || k)}</span>
            <span class="oc-badge ${OC_VCLASS[c.status] || ""}">${esc(c.status)}${c.shadow ? " · shadow" : ""}</span>
            ${c.reason ? `<div class="oc-reason">${esc(c.reason)}</div>` : ""}
        </div>`).join("");
    return `<div class="oc-card ${OC_VCLASS[r.verdict] || ""}">
        <div class="oc-verdict">${OC_MARK[r.verdict] || ""} ${esc(r.verdict)} <span class="oc-order">· order ${esc(r.order)}</span></div>
        ${lines}
    </div>`;
}

async function panelCheck(body) {
    body.innerHTML = `
        <form id="oc-form" class="p-add">
            <input id="oc-order" type="text" inputmode="numeric" autocomplete="off"
                   placeholder="Scan or type an order number…">
            <div class="p-add-opts">
                <button class="btn p-add-btn" type="submit" style="flex:1">Check order</button>
            </div>
        </form>
        <div id="oc-result" class="oc-result">
            <div class="oc-hint">Scan an order barcode or type the number, then Check.</div>
        </div>`;
    const input = document.getElementById("oc-order");
    const out = document.getElementById("oc-result");
    input.focus();

    document.getElementById("oc-form").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const order = input.value.trim();
        if (!order) return;
        out.innerHTML = `<div class="oc-hint">Checking order ${esc(order)}…</div>`;
        try {
            const data = await getJSON(`/api/order-check?order=${encodeURIComponent(order)}`);
            out.innerHTML = ocRender(data);
        } catch (e) {
            out.innerHTML = `<div class="oc-msg oc-msg-warn">${esc(e.message)}</div>`;
        }
        input.select();   // ready for the next scan
    });
}

/* --- Credits watch-list ------------------------------------------------------------ */

async function renderCredits() {
    view.innerHTML = `<div class="loading-panel">Getting the credits list…</div>`;
    let data;
    try {
        data = await getJSON("/api/credits");
    } catch (e) {
        view.innerHTML = errorPanel(e.message);
        return;
    }
    const creds = data.credits || [];
    const sup = data.suppliers || {};
    const active = creds.filter((c) => c.status !== "done");
    const settled = creds.filter((c) => c.status === "done");

    const money = (n) => `$${Number(n).toFixed(2)}`;
    // Total dollars still owed to us (everything not yet ticked off).
    const outstanding = active.reduce((s, c) => s + (Number(c.amount) || 0), 0);
    const overdueCount = active.filter((c) => c.overdue).length;

    const amountChip = (c) => Number(c.amount)
        ? `<span class="chip chip-on">${money(c.amount)}</span>` : "";

    // How long it's been waiting — red + "chase" once overdue.
    const ageBadge = (c) => {
        const d = c.days_open;
        if (c.overdue) {
            return `<span class="chip" style="background:var(--danger-bg);border-color:var(--danger-ink);color:var(--danger-ink)"
                >⚠ chase — waiting ${d} days</span>`;
        }
        if (typeof d === "number") return `<span class="chip">waiting ${d} day${d === 1 ? "" : "s"}</span>`;
        return `<span class="chip">waiting since ${esc(c.added || "")}</span>`;
    };

    const badge = (c) => c.status === "arrived"
        ? `<span class="chip chip-green">✓ arrived${c.matched && c.matched.value ? ` — ${money(c.matched.value)}` : ""} — check your statement, then tick</span>`
        : c.status === "possible"
            ? `<span class="chip chip-amber">possible match — check</span> ${ageBadge(c)}`
            : ageBadge(c);

    const row = (c) => `<li class="todo-row" data-id="${esc(c.id)}">
        <button class="todo-tick" data-act="done" title="On our statement — tick off">⬜</button>
        <span class="todo-text"><strong>${esc(sup[c.supplier] || c.supplier)}</strong> — ${esc(c.text)}
            ${amountChip(c)}
            ${badge(c)}
            ${c.matched && c.matched.cn ? `<span class="todo-meta">credit note ${esc(c.matched.cn)}</span>` : ""}
        </span>
        <span class="todo-meta">${esc(c.by || "")}</span>
        <button class="todo-x" data-act="delete" title="Remove">✕</button>
    </li>`;

    view.innerHTML = `
        <a class="btn btn-quiet btn-back" href="#/">← Home</a>
        <h1 class="page-title">Credits we're owed</h1>
        <p class="page-sub">Add it the moment you send something back. Every night the helper
        watches Optomate for the supplier's credit — when it lands, the entry turns
        <strong>✓ arrived</strong> by itself. Confirm it's on your statement, then tick it off.
        Anything <strong style="color:var(--danger-ink)">⚠ chasing</strong> has been waiting over 4 weeks.</p>
        <div class="card">
            <div class="page-sub" style="margin-top:0">
                <strong>${money(outstanding)}</strong> owed to us across ${active.length} credit${active.length === 1 ? "" : "s"}${overdueCount ? ` · <strong style="color:var(--danger-ink)">${overdueCount} to chase</strong>` : ""}.
            </div>
            <form id="credit-add" class="todo-addbar">
                <select id="credit-sup">${Object.entries(sup).map(([k, v]) =>
                    `<option value="${esc(k)}">${esc(v)}</option>`).join("")}</select>
                <input id="credit-input" type="text" maxlength="200" autocomplete="off"
                       placeholder="Who / what — e.g. Mr John Smith, scratched lens returned">
                <input id="credit-amount" type="text" inputmode="decimal" autocomplete="off"
                       style="max-width:8em" placeholder="$ amount">
                <button class="btn" type="submit">Watch for this credit</button>
            </form>
            <ul class="todo-list">${active.map(row).join("") ||
                `<li class="todo-empty">No credits outstanding.</li>`}</ul>
        </div>
        ${settled.length ? `<div class="card">
            <h2>Settled (${settled.length})</h2>
            <ul class="todo-list">${settled.slice(0, 20).map((c) => `
                <li class="todo-row todo-done"><span class="todo-tick">✅</span>
                <span class="todo-text">${esc(sup[c.supplier] || c.supplier)} — ${esc(c.text)}</span>
                <span class="todo-meta">${esc(c.done_date || "")}</span></li>`).join("")}</ul>
        </div>` : ""}`;

    document.getElementById("credit-add").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const inp = document.getElementById("credit-input");
        const supSel = document.getElementById("credit-sup");
        const amt = document.getElementById("credit-amount");
        if (!inp.value.trim()) return;
        try {
            await postJSON("/api/credits", { action: "add", text: inp.value,
                supplier: supSel.value, amount: amt.value });
            renderCredits();
        } catch (e) { alert(e.message); }
    });
    view.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", async (ev) => {
        ev.preventDefault();
        const id = ev.target.closest(".todo-row").dataset.id;
        const act = ev.target.dataset.act;
        if (act === "delete" && !confirm("Remove this credit entry?")) return;
        try { await postJSON("/api/credits", { action: act, id }); renderCredits(); }
        catch (e) { alert(e.message); }
    }));
}

/* --- Stock ---------------------------------------------------------------------- */

async function renderStock() {
    view.innerHTML = `<div class="loading-panel">Getting the stock proposals…</div>`;
    let data;
    try {
        data = await getJSON("/api/stock/proposals");
    } catch (e) {
        view.innerHTML = errorPanel(e.message);
        return;
    }
    const head = `
        <a class="btn btn-quiet btn-back" href="#/">← Home</a>
        <h1 class="page-title">Stock Orders</h1>
        <p class="page-sub">Suggested stock orders, one file each. Approving just flags it —
        <strong>nothing is ordered or entered automatically.</strong></p>`;

    if (!data.connected) {
        view.innerHTML = head + `<div class="empty-panel">${esc(data.message)}</div>`;
        return;
    }
    const proposals = data.proposals || [];
    if (!proposals.length) {
        view.innerHTML = head + `<div class="empty-panel">No stock proposals waiting right now. All clear.</div>`;
        return;
    }

    view.innerHTML = head + proposals.map((p, i) => {
        const table = p.error
            ? `<p class="status-msg error">${esc(p.error)}</p>`
            : `<div class="table-scroll"><table class="stock-table">
                 <thead><tr>${p.headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
                 <tbody>${p.rows.map((r) =>
                     `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}
                 </tbody></table></div>
               ${p.truncated ? `<p class="updated-line">Showing the first rows — the full file has ${esc(p.row_count)} lines.</p>` : ""}`;
        const actions = p.approved
            ? `<div class="approved-banner">✓ Approved — Mark/Claude will enter this into Optomate.</div>`
            : `<div class="stock-actions">
                 <button class="btn" data-approve="${esc(p.filename)}" data-idx="${i}">
                     ✓ Approved — mark for entry</button>
               </div>
               <div id="confirm-${i}"></div>`;
        return `<div class="card">
            <h2>${esc(p.filename)}</h2>
            ${p.updated ? `<div class="updated-line">File date ${esc(p.updated)} · ${esc(p.row_count)} line${p.row_count === 1 ? "" : "s"}</div>` : ""}
            ${table}
            ${actions}
        </div>`;
    }).join("");

    view.querySelectorAll("[data-approve]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const filename = btn.dataset.approve;
            const holder = document.getElementById("confirm-" + btn.dataset.idx);
            holder.innerHTML = `<div class="confirm-strip">
                <p>This tells Mark the list is checked and OK. Nothing is sent or ordered by itself.</p>
                <button class="btn" data-yes="1">Yes, approve it</button>
                <button class="btn btn-quiet" data-no="1">Go back</button>
                <div class="status-msg" data-msg></div>
            </div>`;
            holder.querySelector("[data-no]").addEventListener("click", () => {
                holder.innerHTML = "";
            });
            holder.querySelector("[data-yes]").addEventListener("click", async (e) => {
                const msg = holder.querySelector("[data-msg]");
                e.target.disabled = true;
                try {
                    const res = await fetch("/api/stock/approve", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ filename }),
                    });
                    const out = await res.json().catch(() => ({}));
                    if (!res.ok) throw new Error(out.error || "Something went wrong.");
                    renderStock();
                } catch (err) {
                    e.target.disabled = false;
                    msg.className = "status-msg error";
                    msg.textContent = err.message;
                }
            });
        });
    });
}

/* --- Lens Finder ------------------------------------------------------------------- */

function fmtPower(v) { return (v >= 0 ? "+" : "") + Number(v).toFixed(2); }
function fmtMoney(v) { return "$" + Number(v).toFixed(2); }
function fmtMM(v) { return parseFloat(v) + "mm"; }
function fmtDue(iso) {
    // "today" / "tomorrow" / "yesterday", else "Fri 1 Aug". iso = YYYY-MM-DD.
    const parts = String(iso).split("-").map(Number);
    if (parts.length !== 3) return iso;
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    const now = new Date();
    const t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const days = Math.round((d - t0) / 86400000);
    if (days === 0) return "today";
    if (days === 1) return "tomorrow";
    if (days === -1) return "yesterday";
    return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

const REPEAT_LABEL = { daily: "every day", weekdays: "Mon–Fri",
                       weekly: "weekly", every: "repeats" };
function dueChip(t) {
    if (!t.due) return "";
    const cls = t.overdue ? "todo-due todo-overdue" : "todo-due";
    const label = t.overdue ? "overdue " + fmtDue(t.due) : "due " + fmtDue(t.due);
    return `<span class="${cls}">${esc(label)}</span>`;
}
function repeatChip(t) {
    return t.repeat
        ? `<span class="todo-repeat">🔁 ${esc(REPEAT_LABEL[t.repeat.kind] || "repeats")}</span>` : "";
}

// Supplier chip + price-basis chip, shared by the finder and the library.
const ZEISS_LOGO = `<img class="zeiss-logo" src="/img/zeiss-logo.svg" alt="ZEISS">`;
function supplierChip(s) {
    if (!s) return "";
    if (/^zeiss$/i.test(s)) return ZEISS_LOGO;
    const cls = /synchrony/i.test(s) ? "chip-sync" : "chip-other";
    return `<span class="chip chip-sup ${cls}">${esc(s)}</span>`;
}
// The supplier cell of a table row: the logo for ZEISS, the word for the rest.
function supplierCell(s) {
    if (/^zeiss$/i.test(s || "")) return ZEISS_LOGO;
    return esc(s || "");
}
let PROMO_UNTIL = "";   // filled from /api/lenses
function fmtDateLong(iso) {
    // "2027-03-11" -> "11 Mar 2027"
    const p = String(iso || "").split("-").map(Number);
    if (p.length !== 3 || !p[0]) return iso || "";
    return new Date(p[0], p[1] - 1, p[2]).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
}
function basisChip(basis) {
    if (!basis) return "";
    if (basis === "deal") return `<span class="chip chip-basis chip-deal">deal price</span>`;
    if (basis === "promo") return `<span class="chip chip-basis chip-promo">promo${PROMO_UNTIL ? " to " + esc(fmtDateLong(PROMO_UNTIL)) : ""}</span>`;
    return `<span class="chip chip-basis">${esc(basis)} book</span>`;
}
function tierBadge(t) {
    return t ? `<span class="chip chip-tier">${esc(t)}</span>` : "";
}

// --- The answer card ------------------------------------------------------------
// Built from the pick itself (options[0] with best=true) so the facts staff need
// at the bench are big: STOCK or GRIND, the lens, its blank, cost and sell price.
// The engine's verdict sentence — the reasoning — sits underneath in small type.
// The engine's verdict sentence, as bullets: one per sentence, brackets unwrapped.
function whyBullets(text) {
    return String(text || "").replace(/\s+/g, " ").split(/(?<=[.!?)])\s+(?=[A-Z⚠(])/)
        .map((t) => t.trim().replace(/^\((.*)\)$/, "$1").replace(/[.]$/, ""))
        .filter(Boolean).map((t) => `<li>${esc(t)}</li>`).join("");
}

function answerCardHTML(data, sells) {
    const options = data.options || [];
    const best = options.find((o) => o.best);
    const hoya = data.supplier === "hoya";
    const tag = hoya ? `<div class="ans-tag">Hoya · old supplier · comparison only</div>` : "";
    if (!best) {
        return `<div class="answer answer-none ${hoya ? "answer-hoya" : ""}">${tag}
            <div class="ans-line"><span class="ans-verdict">No fit</span> nothing loaded covers this Rx</div>
            <ul class="ans-why">${whyBullets(data.verdict)}</ul></div>`;
    }
    const stock = best.type === "stock";
    const alt = options.find((o) => o !== best && o.orderable && o.type !== best.type
        && !o.hard_under && o.standard_coating && o.price_now != null);
    const row = (l, cls) => {
        const sellPrice = sellFor(sells, l);
        const supCls = /zeiss$/i.test(l.supplier) ? "sup-zeiss" : /synchrony/i.test(l.supplier) ? "sup-sync" : "sup-other";
        const diff = l !== best && best.price_now != null && l.price_now != null ? l.price_now - best.price_now : null;
        return `<tr class="${cls} opt-${l.type}">
            <td class="c-verdict">${l === best ? (stock ? "Stock" : "Grind") : `<small>or ${l.type}</small>`}</td>
            <td class="c-lens">${lensLabelHTML(l, l === best)}<span class="lens-sub">${esc([coatShort(l.coating), l.code ? "code " + l.code : ""].filter(Boolean).join(" · "))}</span></td>
            <td class="c-sup ${supCls}">${supplierCell(l.supplier)}</td>
            <td class="c-blank">${l.blank_mm != null ? esc(fmtMM(l.blank_mm)) : "to size"}</td>
            <td class="c-cost">${l.price_now != null ? esc(fmtMoney(l.price_now)) : "—"}${basisChip(l.basis)}${diff != null ? `<span class="cost-diff">${diff > 0 ? "+" : "−"}${esc(fmtMoney(Math.abs(diff)))}</span>` : ""}</td>
            <td class="c-sell">${sellPrice != null ? "$" + esc(sellPrice) : "—"}</td>
        </tr>`;
    };
    const notes = (best.warnings || []).map((w) => `<li>${esc(w)}</li>`).join("")
        + (best.under_index ? `<li>One step thicker than ideal for this power</li>` : "");
    return `<div class="answer ${stock ? "answer-stock" : "answer-grind"} ${hoya ? "answer-hoya" : ""}">
        ${tag}
        ${rangeHeadHTML(data, best)}
        <table class="opt-table ans-table"><thead><tr>
            <th class="c-verdict"></th><th class="c-lens">Lens</th><th class="c-sup">Supplier</th>
            <th class="c-blank">Blank</th><th class="c-cost">Cost / lens</th><th class="c-sell">Sells / pair</th></tr></thead>
        <tbody>${row(best, "ans-pick")}${alt ? row(alt, "ans-alt-row") : ""}</tbody></table>
        ${notes ? `<ul class="ans-notes">${notes}</ul>` : ""}
        <details class="ans-more"><summary>Why</summary><ul class="ans-why">${whyBullets(data.verdict)}</ul></details>
    </div>`;
}

// The first thing on the card, biggest: the power range the pick is judged on.
// Both lines are the ENGINE's strings (data.headline, option.band_text /
// range_text) — the same ones the table prints — so the card and the table
// can never show different numbers.
function rangeHeadHTML(data, best) {
    const stock = best.type === "stock";
    const head = data.headline || "";
    const sub = stock
        ? (best.band && best.band.unproven ? "Blank size not confirmed — see the note below" : (best.pick_why || ""))
        : `Grind lens: ${fmtIndex(best.index)} ${String(best.name || "").replace(/\s+1\.\d\d$/, "")} · ${best.band_text || ""}`;
    const left = data.rx_left && best.band_text_l
        ? `<div class="ans-range-sub">Left ${esc(data.rx_left.display)}: ${esc(best.band_text_l)}</div>` : "";
    const poss = (data.possible || []).filter((p) => !p.eye || p.eye === "right" || p.eye === "left");
    const possHTML = poss.length ? `<div class="ans-possible">
        <div class="ans-possible-head">Not confirmed as stock — confirm with ZEISS</div>
        <ul>${poss.map((p) => `<li><b>${esc(fmtIndex(p.index))} ${esc(p.name)}${p.blank_mm ? " · " + esc(fmtMM(p.blank_mm)) : ""}</b>${p.eye === "left" ? " (left eye)" : ""} — ${esc(p.why)}</li>`).join("")}</ul>
    </div>` : "";
    return `<div class="ans-range ${stock ? "ans-range-stock" : "ans-range-grind"}">
        <div class="ans-range-main">${esc(head)}</div>
        ${sub ? `<div class="ans-range-sub">${esc(sub)}</div>` : ""}${left}
    </div>${possHTML}`;
}

// A lens as staff say it: "1.74 · Single vision · ClearView FSV". The index leads
// in bold; the product name loses its trailing index and a repeated "Single Vision".
function lensLabelHTML(l, big) {
    const cat = l.category || "Single vision";
    let name = String(l.name || "").replace(/\s+1\.\d\d$/, "");
    if (/^single vision$/i.test(cat)) name = name.replace(/\s*single vision\s*/i, " ").replace(/\s{2,}/g, " ").trim();
    return `<span class="lbl ${big ? "lbl-big" : ""}"><b class="lbl-idx">${esc(fmtIndex(l.index))}</b>` +
        `<span class="lbl-cat">${esc(cat)}</span><span class="lbl-name">${esc(name)}</span></span>`;
}

// --- The options table: fixed columns, index first, one lens per row ---------------
const OPT_TABLE_HEAD = `<tr>
    <th class="c-lens">Lens</th><th class="c-sup">Supplier</th>
    <th class="c-type">Stock / grind</th><th class="c-blank">Blank</th><th class="c-range">Power range</th>
    <th class="c-cost">Cost / lens</th><th class="c-sell">Sells / pair</th></tr>`;

function optionRowHTML(g, best, sells) {
    const l = g.lead;
    const sellPrice = sellFor(sells, l);
    const blanks = g.blanks.size ? [...g.blanks].sort((a, b) => a - b).map((b) => parseFloat(b)).join(" / ") + "mm"
        : (l.type === "grind" ? "to size" : "—");
    const seenCoat = new Set([l.coating]);
    const otherCoats = g.others.filter((o) => !seenCoat.has(o.coating) && seenCoat.add(o.coating));
    const sub = [
        coatShort(l.coating),
        l.material && !/^clear$/i.test(l.material) ? l.material : "",
        l.code ? "code " + l.code : "",
        otherCoats.length ? "also " + otherCoats.map((o) =>
            `${coatShort(o.coating)} ${o.price_now != null ? fmtMoney(o.price_now) : "—"}`).join(", ") : "",
    ].filter(Boolean).join(" · ");
    const flags = [
        l.best ? `<span class="chip chip-pick">pick</span>` : "",
        l.under_index ? `<span class="chip chip-amber">thicker than ideal</span>` : "",
        !l.orderable ? `<span class="chip chip-off">not ordered</span>` : "",
    ].join("");
    const warn = (l.warnings || []).filter((w) => !/no longer ordered/.test(w))
        .concat(l.notes && /RANGE DIFFERS/.test(l.notes) ? [l.notes.replace(/^.*RANGE DIFFERS — /, "").replace(/;.*$/, "")] : [])
        .map((w) => `<div class="warn-note">${esc(w)}</div>`).join("");
    const diff = best && best.price_now != null && l.price_now != null && !l.best ? l.price_now - best.price_now : null;
    const supCls = /zeiss$/i.test(l.supplier) ? "sup-zeiss" : /synchrony/i.test(l.supplier) ? "sup-sync" : "sup-other";
    return `<tr class="opt-row opt-${l.type} ${l.best ? "opt-best" : ""} ${l.under_index ? "opt-thick" : ""} ${!l.orderable ? "opt-retired" : ""}">
        <td class="c-lens">${lensLabelHTML(l)} ${flags}<span class="lens-sub">${esc(sub)}</span>${warn}</td>
        <td class="c-sup ${supCls}">${supplierCell(l.supplier)}</td>
        <td class="c-type">${l.type === "stock" ? "Stock" : "Grind"}</td>
        <td class="c-blank">${esc(blanks)}</td>
        <td class="c-range">${esc(l.range_text || "not in file")}${l.band_text_l ? `<div class="cell-sub">left: ${esc(l.band_text_l)}</div>` : ""}</td>
        <td class="c-cost">${l.price_now != null ? esc(fmtMoney(l.price_now)) : "—"}
            ${basisChip(l.basis)}${diff != null && diff !== 0 ? `<span class="cost-diff">${diff > 0 ? "+" : "−"}${esc(fmtMoney(Math.abs(diff)))}</span>` : ""}</td>
        <td class="c-sell">${sellPrice != null ? "$" + esc(sellPrice) : "—"}</td>
    </tr>`;
}

function optionTableHTML(groups, best, sells) {
    return `<div class="table-scroll opt-scroll"><table class="opt-table">
        <thead>${OPT_TABLE_HEAD}</thead>
        <tbody>${groups.map((g) => optionRowHTML(g, best, sells)).join("")}</tbody></table></div>`;
}

// Fold the flat option rows into one per lens-as-ordered: same supplier,
// name, type, material and blank; the first row (already sorted: standard
// coating first) leads, the rest are "other coatings".
function sameLens(a, b) {
    return a.supplier === b.supplier && a.name === b.name && a.type === b.type
        && (a.material || "") === (b.material || "");
}
function groupOptions(options) {
    const groups = [], byKey = {};
    for (const o of options) {
        // A grind is made to size, so its blank bands are one lens; stock
        // bands are real different blanks.
        // Two stock blanks with the same range and price are one line ("70 / 75mm").
        const key = [o.supplier, o.name, o.type, o.material || "",
                     o.type === "stock" ? [o.sph_min, o.sph_max, o.cyl_max].join(",") : ""].join("|");
        let g = byKey[key];
        if (!g) { g = byKey[key] = { lead: o, others: [], blanks: new Set() }; groups.push(g); }
        else if (o.coating === g.lead.coating) { /* same coating, another blank */ }
        else g.others.push(o);
        if (o.blank_mm != null) g.blanks.add(o.blank_mm);
    }
    return groups;
}

function lensCatalogHTML(cat) {
    if (cat.message) {
        return `<div class="card"><h2>Lens library</h2>
            <div class="empty-panel">${esc(cat.message)}</div></div>`;
    }
    const files = (cat.files || []).map((f) => `
        <span class="chip">${esc(f.filename)} · ${esc(f.count)} price line${f.count === 1 ? "" : "s"}</span>`).join(" ");
    const errors = (cat.files || []).flatMap((f) => f.errors || []);
    return `<div class="card"><h2>Lens library</h2>
        <p class="lens-note">Sell = our price per pair. Cost = lab price per lens. Promo prices run
        ${PROMO_UNTIL ? `until ${esc(fmtDateLong(PROMO_UNTIL))}` : "for the launch period"}. Grey = no longer ordered.</p>
        <div class="lens-filters">
            <select id="lf-sup" class="lens-select" aria-label="Supplier"></select>
            <select id="lf-cat" class="lens-select" aria-label="Lens type"></select>
            <select id="lf-index" class="lens-select" aria-label="Index"></select>
            <select id="lf-stock" class="lens-select" aria-label="Stock or grind"></select>
            <select id="lf-coat" class="lens-select" aria-label="Coating"></select>
        </div>
        <input class="search-box" id="lens-lookup" type="search" autocomplete="off"
            placeholder="…or type a name, code or index (e.g. clearview · 1.67 · superb)"
            aria-label="Search lenses">
        <div id="lens-lookup-results"></div>
        <div class="sop-card-meta" style="margin:14px 0 0">${files}</div>
        ${errors.length ? `<div class="confirm-strip"><p>Some rows couldn't be read:</p>
            ${errors.map((e) => `<div class="warn-note">⚠ ${esc(e)}</div>`).join("")}</div>` : ""}
    </div>`;
}

// One skimmable row per product; the coating <select> drives the price cell.
const LIB_TABLE_HEAD = `<tr><th>Lens</th><th>Index</th><th>Type</th><th>Power</th>
    <th>Blank</th><th>Coating</th><th>Price</th></tr>`;

// Staff shorthand for the coatings, front and centre. Anything not listed
// keeps its name minus the brand-tier prefix.
const COATING_SHORT = {
    "DuraVision Plus Platinum UV": "Platinum",
    "DuraVision Platinum UV": "Platinum",
    "DuraVision Plus Gold UV": "Gold",
    "DuraVision Gold UV": "Gold",
    "DuraVision Plus Chrome UV": "Chrome",
    "DuraVision Chrome UV": "Chrome",
    "DuraVision Plus Sun UV": "Sun (tinted only)",
    "DSHC hard coat": "hard coat (DSHC)",
    "HC hard coat": "hard coat (HC)",
    "Hardcoat UV": "hard coat",
    "HMC+ Back Surface Multi-Coat": "HMC+ back (polarised)",
    "Hi-Vision ViewProtect": "VP",
    "ViewProtect BlueControl": "VP BlueControl",
    "Diamond Finish": "DF",
    "Diamond Finish UV Control": "DF",
    "Diamond Finish UV BlueControl": "DF BlueControl",
    "Diamond Finish BlueControl": "DF BlueControl",
    "Full Control": "FC",
    "Hard Diamond Finish": "Hard DF",
    "MiyoSmart STX Full Control": "MiyoSmart FC",
};
function coatShort(c) {
    if (!c) return "";
    return COATING_SHORT[c] || c.replace(/^Hi-Vision\s+/, "").replace(/^DuraVision (Plus )?/, "");
}

function fmtIndex(v) { return v != null ? Number(v).toFixed(2) : "—"; }

// Power + Blank for a chosen coating, as aligned per-band lines so you can
// read off which blank a given power comes on. Made-to-order designs show
// the ADD range beside their one power line.
function bandCells(p, coat) {
    const bands = (coat && coat.bands) ? coat.bands : [];
    const hasSph = bands.some((b) => b.sph_min != null);
    if (hasSph) {
        const power = bands.map((b) =>
            `<div class="band">${esc(fmtPower(b.sph_min))} to ${esc(fmtPower(b.sph_max))}${
                b.cyl_max != null ? ` <span class="cell-sub">cyl −${Number(b.cyl_max).toFixed(2)}</span>` : ""
            }</div>`).join("") + (p.add_range ? `<div class="band"><span class="add-tag">ADD</span> ${esc(p.add_range.replace(/^Add\s+/i, ""))}</div>` : "");
        const blank = bands.map((b) =>
            `<div class="band">${b.blank != null ? esc(fmtMM(b.blank)) : (p.type === "grind" ? "made to size" : "—")}</div>`).join("");
        return { power, blank };
    }
    const power = p.add_range
        ? `<span class="add-tag">ADD</span> ${esc(p.add_range.replace(/^Add\s+/i, ""))}`
        : `<span class="cell-sub">not in file</span>`;
    const dias = [...new Set(bands.map((b) => b.blank).filter((v) => v != null))]
        .sort((a, b) => a - b);
    const blank = dias.length ? dias.map((d) => esc(fmtMM(d))).join(" / ")
        : (p.type === "grind" ? "made to size" : "—");
    return { power, blank };
}

function typeChip(t) {
    return t === "stock"
        ? `<span class="type-chip type-stock">Stock</span>`
        : `<span class="type-chip type-grind">Grind</span>`;
}

// Concord's selling price for the chosen coating (per pair), or nothing.
function cecHTML(coat) {
    return coat && coat.cec_price != null
        ? `$${esc(coat.cec_price)}<span class="unit"> /pr sell</span>` : "";
}
function costHTML(coat) {
    if (!coat || coat.price_now == null) return "no price yet";
    return `${esc(fmtMoney(coat.price_now))} ${basisChip(coat.basis)}`;
}

function productRowHTML(p, preCoat, idx) {
    const coats = p.coatings || [];
    // Default to the filtered coating if the user picked one, else cheapest.
    let sel = 0;
    if (preCoat) {
        const i = coats.findIndex((c) => c.coating === preCoat);
        if (i >= 0) sel = i;
    }
    const priceTxt = (c) => c && c.price_now != null ? fmtMoney(c.price_now) : "no price yet";
    const catWord = (p.category && p.category !== "Single vision")
        ? ` <span class="cell-sub">${esc(p.category)}</span>` : "";
    const cells = bandCells(p, coats[sel]);

    let coatCell;
    if (coats.length <= 1) {
        coatCell = coats[0] ? `${esc(coatShort(coats[0].coating))}` : "—";
    } else {
        coatCell = `<select class="lens-select coat-pick">
            ${coats.map((c, i) => `<option value="${i}" title="${esc(c.coating)}"
                ${i === sel ? "selected" : ""}>${esc(coatShort(c.coating))} — ${esc(priceTxt(c))}</option>`).join("")}
        </select>`;
    }
    const code = (coats[sel] && coats[sel].code) || p.code;

    return `<tr data-pidx="${idx}" class="${p.preferred ? "pref-row" : ""} ${p.orderable === false ? "retired-row" : ""}">
        <td>${supplierChip(p.supplier)} <strong>${esc(p.name)}</strong>
            ${p.preferred ? `<span class="chip chip-pref">★ we use</span>` : ""}${tierBadge(p.tier)}
            ${p.orderable === false ? `<span class="chip chip-off">not ordered any more</span>` : ""}${catWord}
            ${p.material && !/^clear$/i.test(p.material) ? `<div class="cell-sub">${esc(p.material)}</div>` : ""}
            ${p.min_fh_mm ? `<div class="cell-sub">min fitting height ${esc(p.min_fh_mm)}mm</div>` : ""}
            <div class="cell-sub code-sub">${code ? "order code " + esc(code) : ""}</div></td>
        <td><span class="idx-cell">${esc(fmtIndex(p.index))}</span></td>
        <td>${typeChip(p.type)}</td>
        <td class="power-cell">${cells.power}</td>
        <td class="blank-cell">${cells.blank}</td>
        <td>${coatCell}</td>
        <td><strong class="cec-price">${cecHTML(coats[sel])}</strong>
            <div class="hoya-cost"><span class="price-now">${costHTML(coats[sel])}</span><span class="unit"> /lens cost</span></div></td>
    </tr>`;
}

const JOB_STATUS_CHIP = {
    stock: `<span class="chip chip-on">✅ Stock covers it</span>`,
    grind: `<span class="chip">🛠 Grind job</span>`,
    check: `<span class="chip chip-amber">⚠ Worth a look</span>`,
    none: `<span class="chip chip-amber">⚠ Outside the loaded ranges</span>`,
    no_rx: `<span class="chip chip-off">No Rx on the job</span>`,
};

async function renderLensJobs() {
    const holder = document.getElementById("lens-jobs");
    if (!holder) return;
    let data;
    try {
        data = await getJSON("/api/lenses/jobs");
    } catch (e) {
        return; // the panel is optional — never break the page over it
    }
    if (!data.connected || !(data.jobs || []).length) return;

    holder.innerHTML = `<div class="card">
        <h2>Recent lens jobs from Optomate</h2>
        <p class="updated-line">Each job entered in Optomate, checked against the loaded
            price files.${data.updated ? ` Last updated ${esc(data.updated)}.` : ""}
            Nothing is changed or sent — this is a second pair of eyes only.</p>
        ${data.jobs.map((j) => {
            const c = j.check || {};
            const eyes = ["right", "left"].filter((s) => (c.eyes || {})[s])
                .map((s) => `${s === "right" ? "R" : "L"} ${esc(c.eyes[s].rx)}`)
                .join(" · ");
            const chosenNotes = ((c.chosen || {}).notes || []).map((n) =>
                `<div class="warn-note">⚠ ${esc(n)}</div>`).join("");
            return `<div class="job-row">
                <div class="job-head">
                    <strong>Job ${esc(j.job || "?")}</strong>
                    ${JOB_STATUS_CHIP[c.status] || ""}
                    ${j.supplier ? `<span class="chip">${esc(j.supplier)}</span>` : ""}
                    ${j.code ? `<span class="chip">${esc(j.code)}</span>` : ""}
                    ${j.entered ? `<span class="updated-line" style="margin:0">${esc(j.entered)}</span>` : ""}
                </div>
                ${eyes ? `<div class="job-rx">${eyes}${c.min_blank ? ` · blank ≥ ${esc(c.min_blank)}mm` : ""}</div>` : ""}
                <div class="job-verdict">${esc(c.headline || "")}</div>
                ${chosenNotes}
            </div>`;
        }).join("")}
    </div>`;
}

// Photochromic goes by many names across suppliers (Photochromic, PhotoFusion,
// Transitions, Sensity) and staff type it many ways ("photochromatic", "transition",
// "photo"). Any of those words finds every photochromic lens (Mark, 3 Nov 2026).
const PHOTO_WORD = /^(photo|transition|sensity|pfx|adaptivesun|light.?react|reactolite)/;
const PHOTO_HAY = /photo|transition|sensity|pfx|adaptivesun/;
function lookupWordHits(hay, w) {
    if (PHOTO_WORD.test(w)) return PHOTO_HAY.test(hay);
    return hay.includes(w);
}

const LOOKUP_LIMIT = 80;
const CAT_ORDER = ["Single vision", "Progressive", "Anti-fatigue", "Occupational", "Bifocal"];

function wireLensLookup(cat) {
    const box = document.getElementById("lens-lookup");
    const out = document.getElementById("lens-lookup-results");
    const supEl = document.getElementById("lf-sup");
    const catEl = document.getElementById("lf-cat");
    const idxEl = document.getElementById("lf-index");
    const stockEl = document.getElementById("lf-stock");
    const coatEl = document.getElementById("lf-coat");
    if (!box || !out || !catEl) return;
    let lastHits = [];

    const rows = (cat.products || []).map((p) => ({
        prod: p,
        // Search hay: supplier/name/code/category/tier/material/notes, the
        // index in both "1.6" and "1.60" forms, plain-word type, and every
        // coating name — so "clearview 1.67", "superb bluepro" or "grind
        // 1.60" all narrow the way you'd expect.
        hay: [p.supplier, p.brand, p.name, p.code, p.category, p.tier, p.material, p.notes,
              p.index, fmtIndex(p.index), (p.type === "stock" ? "stock" : "grind"),
              (p.orderable === false ? "retired" : ""),
              ...(p.coatings || []).flatMap((c) => [c.coating, coatShort(c.coating), c.code]),
             ].join(" ").toLowerCase(),
    }));

    function fill(el, allLabel, values) {
        el.innerHTML = `<option value="">${esc(allLabel)}</option>` +
            values.map(([v, label]) =>
                `<option value="${esc(v)}">${esc(label)}</option>`).join("");
    }
    fill(supEl, "All suppliers",
         [...new Set(rows.map((r) => r.prod.supplier).filter(Boolean))].sort().map((s) => [s, s]));
    fill(catEl, "All lens types",
         CAT_ORDER.filter((c) => rows.some((r) => r.prod.category === c))
             .map((c) => [c, c]));
    fill(idxEl, "Any index",
         [...new Set(rows.map((r) => r.prod.index).filter((v) => v != null))]
             .sort((a, b) => a - b).map((v) => [String(v), fmtIndex(v)]));
    fill(stockEl, "Stock & grind",
         [["stock", "Stock only"], ["grind", "Grind only"]]);
    fill(coatEl, "Any coating",
         [...new Set(rows.flatMap((r) => (r.prod.coatings || [])
             .map((c) => c.coating)).filter(Boolean))].sort().map((c) => [c, coatShort(c)]));

    function apply() {
        const cSup = supEl.value, cCat = catEl.value, cIdx = idxEl.value,
              cStock = stockEl.value, cCoat = coatEl.value;
        const words = box.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        if (!(cSup || cCat || cIdx || cStock || cCoat || words.length)) {
            out.innerHTML = `<div class="empty-panel">Pick a supplier, type, index, stock/grind or
                coating above, or start typing a lens name or index.</div>`;
            return;
        }
        lastHits = rows.filter((r) => {
            const p = r.prod;
            if (cSup && p.supplier !== cSup) return false;
            if (cCat && p.category !== cCat) return false;
            if (cIdx && String(p.index) !== cIdx) return false;
            if (cStock && p.type !== cStock) return false;
            if (cCoat && !(p.coatings || []).some((c) => c.coating === cCoat)) return false;
            return words.every((w) => lookupWordHits(r.hay, w));
        }).map((r) => r.prod);
        if (!lastHits.length) {
            out.innerHTML = `<div class="empty-panel">Nothing loaded matches those filters.
                Try widening them, or it may be a lens we don't have a price file for yet.</div>`;
            return;
        }
        out.innerHTML = `
            <div class="updated-line" style="margin-top:12px">${lastHits.length}
                lens${lastHits.length === 1 ? "" : "es"}${lastHits.length > LOOKUP_LIMIT
                ? ` — showing the first ${LOOKUP_LIMIT}` : ""}</div>
            <div class="table-scroll"><table class="stock-table lib-table">
                <thead>${LIB_TABLE_HEAD}</thead>
                <tbody>${lastHits.slice(0, LOOKUP_LIMIT)
                    .map((p, i) => productRowHTML(p, cCoat, i)).join("")}</tbody>
            </table></div>`;
    }
    // Coating picker updates its own row: price AND the power/blank bands
    // (which blank a power comes on can differ between coatings).
    out.addEventListener("change", (e) => {
        const pick = e.target.closest(".coat-pick");
        if (!pick) return;
        const tr = pick.closest("tr");
        const p = lastHits[+tr.dataset.pidx];
        if (!p) return;
        const coat = (p.coatings || [])[+pick.value];
        const cells = bandCells(p, coat);
        tr.querySelector(".price-now").innerHTML = costHTML(coat);
        tr.querySelector(".cec-price").innerHTML = cecHTML(coat);
        tr.querySelector(".power-cell").innerHTML = cells.power;
        tr.querySelector(".blank-cell").innerHTML = cells.blank;
        const codeEl = tr.querySelector(".code-sub");
        if (codeEl) codeEl.textContent = (coat && coat.code) || p.code ? "order code " + ((coat && coat.code) || p.code) : "";
    });
    [supEl, catEl, idxEl, stockEl, coatEl].forEach((el) => el.addEventListener("change", apply));
    let timer = null;
    box.addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(apply, 150);
    });
}

// Sell prices + tier per product, so finder rows can show what a lens sells
// for beside what it costs. Keyed on supplier|name|index|type|material: each
// material (Clear, BluePro, PhotoFusion X, Polarised) has its own sheet price
// (Mark, 8 Nov 2026). The key without the material is kept only when every
// material of the lens sells at the same prices. Same rule as
// hub/lensoptions.py sell_index(). A coating stored as null has no price.
function sellIndex(cat) {
    const idx = {}, plain = {};
    for (const p of cat.products || []) {
        const byCoating = {};
        for (const c of p.coatings || []) byCoating[c.coating] = c.cec_price != null ? c.cec_price : null;
        const k4 = [p.supplier, p.name, fmtIndex(p.index), p.type].join("|");
        const entry = { tier: p.tier || "", byCoating, any: p.cec_price };
        idx[k4 + "|" + (p.material || "")] = entry;
        (plain[k4] = plain[k4] || []).push(entry);
    }
    const same = (a, b) => a.any === b.any && JSON.stringify(a.byCoating) === JSON.stringify(b.byCoating);
    for (const [k4, list] of Object.entries(plain)) {
        if (list.every((e) => same(e, list[0]))) idx[k4] = list[0];
    }
    return idx;
}

// One finder row's sell price per pair (its own material and coating), or null.
function sellFor(sells, l) {
    const k4 = [l.supplier, l.name, fmtIndex(l.index), l.type].join("|");
    const sell = sells[k4 + "|" + (l.material || "")] || sells[k4];
    if (!sell) return null;
    return Object.prototype.hasOwnProperty.call(sell.byCoating, l.coating) ? sell.byCoating[l.coating] : sell.any;
}

async function renderLenses() {
    view.innerHTML = `<div class="loading-panel">Getting the lens catalogue…</div>`;
    let cat;
    try {
        cat = await getJSON("/api/lenses");
    } catch (e) {
        view.innerHTML = errorPanel(e.message);
        return;
    }
    PROMO_UNTIL = (cat.pricing || {}).promo_until || "";
    const sells = sellIndex(cat);

    view.innerHTML = `<div class="lens-page">
        <a class="btn btn-quiet btn-back" href="#/">← Home</a>
        <h1 class="page-title">Lens Finder</h1>

        <div class="card">
            <h2>Find the lens</h2>
            <div class="lens-form">
                <div class="field"><label for="lf-sph">Sphere</label>
                    <input id="lf-sph" inputmode="text" placeholder="-2.75" autocomplete="off"></div>
                <div class="field"><label for="lf-cyl">Cyl (optional)</label>
                    <input id="lf-cyl" inputmode="text" placeholder="-1.25" autocomplete="off"></div>
                <div class="field"><label for="lf-lsph">Left sphere (optional)</label>
                    <input id="lf-lsph" inputmode="text" placeholder="same lens both eyes" autocomplete="off"></div>
                <div class="field"><label for="lf-lcyl">Left cyl</label>
                    <input id="lf-lcyl" inputmode="text" placeholder="-0.75" autocomplete="off"></div>
                <div class="field"><label for="lf-blank">Min blank (optional)</label>
                    <input id="lf-blank" inputmode="numeric" placeholder="e.g. 68" autocomplete="off"></div>
                <label class="lf-check"><input type="checkbox" id="lf-tint"> Tint</label>
                <button class="btn" id="lf-go">Find</button>
            </div>
            <div class="lf-supplier" role="radiogroup" aria-label="Which supplier">
                <label class="lf-radio"><input type="radio" name="lf-sup" value="current" checked><span><span class="lf-sup-name">${ZEISS_LOGO} + Synchrony</span><small>current</small></span></label>
                <label class="lf-radio"><input type="radio" name="lf-sup" value="hoya"><span>Hoya<small>old, to compare</small></span></label>
                <label class="lf-radio"><input type="radio" name="lf-sup" value="all"><span>Both</span></label>
            </div>
            <details class="blank-helper">
                <summary>Work out the blank size</summary>
                <div class="helper-row">
                    <div class="field"><label for="lf-a">Frame eye size (A)</label>
                        <input id="lf-a" inputmode="numeric" placeholder="52"></div>
                    <div class="field"><label for="lf-dbl">Bridge (DBL)</label>
                        <input id="lf-dbl" inputmode="numeric" placeholder="18"></div>
                    <div class="field"><label for="lf-pd">Patient PD</label>
                        <input id="lf-pd" inputmode="numeric" placeholder="62"></div>
                    <div class="field"><label for="lf-ed">Longest axis (ED), optional</label>
                        <input id="lf-ed" inputmode="numeric" placeholder="58"></div>
                    <div class="helper-out" id="lf-suggest"></div>
                </div>
                <p class="helper-note">Rough rule: eye size (or longest axis, if you have it) + (frame PD − patient PD) + a few mm
                spare. Big decentration or a wide ED frame needs more — when in doubt, size up.</p>
            </details>
            <div id="lens-results"></div>
        </div>

        <div id="lens-jobs"></div>

        <div id="lens-catalog">${lensCatalogHTML(cat)}</div></div>`;

    wireLensLookup(cat);
    renderLensJobs();  // fills #lens-jobs only when the agent file exists

    const sphEl = document.getElementById("lf-sph");
    const cylEl = document.getElementById("lf-cyl");
    const blankEl = document.getElementById("lf-blank");
    const tintEl = document.getElementById("lf-tint");
    const resultsEl = document.getElementById("lens-results");
    const supplierPick = () => (document.querySelector('input[name="lf-sup"]:checked') || {}).value || "current";

    async function runFind() {
        const params = new URLSearchParams();
        params.set("sph", sphEl.value.trim());
        params.set("kind", "Single vision");     // the finder is the stock-vs-grind question
        params.set("supplier", supplierPick());
        if (cylEl.value.trim()) params.set("cyl", cylEl.value.trim());
        const lsphEl = document.getElementById("lf-lsph");
        const lcylEl = document.getElementById("lf-lcyl");
        if (lsphEl && lsphEl.value.trim()) {
            params.set("lsph", lsphEl.value.trim());
            if (lcylEl && lcylEl.value.trim()) params.set("lcyl", lcylEl.value.trim());
        }
        if (blankEl.value.trim()) params.set("blank", blankEl.value.trim());
        if (tintEl.checked) params.set("tint", "1");
        resultsEl.innerHTML = `<div class="loading-panel">Checking the catalogue…</div>`;
        let data;
        try {
            data = await getJSON("/api/lenses/find?" + params.toString());
        } catch (e) {
            resultsEl.innerHTML = errorPanel(e.message);
            return;
        }
        if (data.catalog_message) {
            resultsEl.innerHTML = `<div class="empty-panel">${esc(data.catalog_message)}</div>`;
            return;
        }
        const supWord = { current: `${ZEISS_LOGO} + Synchrony`, hoya: "Hoya", all: "all suppliers" }[data.supplier] || "";
        const rxLine = (data.rx_left ? "R " : "") + `<strong>${esc(data.rx.display)}</strong>` +
            (data.rx_left ? ` · L <strong>${esc(data.rx_left.display)}</strong>` : "") +
            (supWord ? ` · ${supWord}` : "") +
            (data.rx.tint ? ` · tinted` : "") +
            (data.rx.transposed ? ` <span class="chip chip-amber">plus cyl transposed</span>` : "") +
            (data.min_blank != null ? ` · blank ≥ ${esc(fmtMM(data.min_blank))}` : "") +
            (data.rec_index ? ` · ideal index <strong>${esc(fmtIndex(data.rec_index))}</strong>` : "");
        const options = data.options || [];
        const misses = data.misses || [];
        const best = options.find((o) => o.best) || null;
        // The table holds the pick as its first row, then the rest in the
        // engine's order (still-ordered, right thickness, stock first, price).
        const live = groupOptions(options.filter((o) => o.orderable));
        const retired = groupOptions(options.filter((o) => !o.orderable));
        const SHOW = 8;
        const shown = live.slice(0, SHOW);
        const rest = live.slice(SHOW);
        resultsEl.innerHTML = `
            <div class="rx-line">${rxLine}</div>
            ${answerCardHTML(data, sells)}
            ${shown.length ? `<div class="opts-head">All that fit, best first</div>
                ${optionTableHTML(shown, best, sells)}` : ""}
            ${rest.length ? `<details class="miss-details">
                <summary>${rest.length} more</summary>
                ${optionTableHTML(rest, best, sells)}
            </details>` : ""}
            ${retired.length ? `<details class="miss-details">
                <summary>${retired.length} no longer ordered</summary>
                ${optionTableHTML(retired.slice(0, 20), best, sells)}
            </details>` : ""}
            <div class="colour-key"><span class="key-stock">stock</span><span class="key-grind">grind · thicker than ideal</span><span class="key-zeiss">${ZEISS_LOGO}</span><span class="key-sync">Synchrony</span><span class="key-hoya">Hoya</span><span class="key-price">price note</span></div>
            ${misses.length ? `<details class="miss-details">
                <summary>${misses.length} don't fit — why</summary>
                ${groupOptions(misses).slice(0, 60).map((g) => `<div class="miss-item">
                    ${supplierChip(g.lead.supplier)} <strong>${esc(g.lead.name)}</strong>
                    <span class="cell-sub">${esc(coatShort(g.lead.coating))}${g.lead.blank_mm ? " · " + esc(fmtMM(g.lead.blank_mm)) : ""}</span> —
                    ${esc((g.lead.reasons || []).join("; "))}</div>`).join("")}
            </details>` : ""}`;
    }

    document.getElementById("lf-go").addEventListener("click", runFind);
    [sphEl, cylEl, blankEl, document.getElementById("lf-lsph"), document.getElementById("lf-lcyl")]
        .filter(Boolean).forEach((el) => el.addEventListener("keydown", (e) => {
        if (e.key === "Enter") runFind();
    }));
    // Switching supplier re-runs the same Rx, so a comparison is one click.
    document.querySelectorAll('input[name="lf-sup"]').forEach((el) =>
        el.addEventListener("change", () => { if (sphEl.value.trim()) runFind(); }));

    // Blank-size helper: (ED, else eye size + 2) + total decentration + 2mm spare.
    const aEl = document.getElementById("lf-a");
    const dblEl = document.getElementById("lf-dbl");
    const pdEl = document.getElementById("lf-pd");
    const edEl = document.getElementById("lf-ed");
    const suggestEl = document.getElementById("lf-suggest");
    function suggest() {
        const a = parseFloat(aEl.value), dbl = parseFloat(dblEl.value),
              pd = parseFloat(pdEl.value);
        if (!(a > 0) || !(dbl >= 0) || !(pd > 0)) { suggestEl.innerHTML = ""; return; }
        // Optional ED (frame effective diameter) replaces eye size + 2; ignored unless 30-90 mm.
        const ed = parseFloat(edEl.value);
        const base = (ed >= 30 && ed <= 90) ? ed : a + 2;
        const size = Math.ceil(base + Math.max(a + dbl - pd, 0) + 2);
        suggestEl.innerHTML = `<span>Suggested: <strong>${esc(size)}mm</strong></span>
            <button class="btn btn-quiet" id="lf-usesize" type="button">Use it</button>`;
        document.getElementById("lf-usesize").addEventListener("click", () => {
            blankEl.value = size;
        });
    }
    [aEl, dblEl, pdEl, edEl].forEach((el) => el.addEventListener("input", suggest));
}

/* --- Recalls (v1: look only — nothing can be sent from here) ----------------------- */

// T+6 goes out about six weeks after the due month, so Mark routinely wants last
// month's cohort as well as this one. No T-4 early reminder (Mark, 15 Oct 2026:
// patients respond to being late, not early) - recalls are T0, T+6, then a call.
const RECALL_TOUCHES = [
    { code: "T0", label: "Due now" },
    { code: "T+6", label: "Overdue nudge — about six weeks after they were due" },
];

function recallMonthOptions(selected) {
    const now = new Date();
    const opts = [];
    // 12 months back so overdue patients can be caught up with a T+6 batch
    // (Mark, 28 Sep 2026: online-booking patients switched off "Exclude").
    for (let d = -12; d <= 2; d++) {
        const dt = new Date(now.getFullYear(), now.getMonth() + d, 1);
        const val = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
        const name = dt.toLocaleString("en-AU", { month: "long", year: "numeric" });
        const tag = d === 0 ? " (this month)" : (d === -1 ? " (last month)"
            : (d === 1 ? " (next month)" : ""));
        opts.push(`<option value="${val}"${val === selected ? " selected" : ""}>${esc(name)}${tag}</option>`);
    }
    return opts.join("");
}

function renderRecalls() {
    const now = new Date();
    const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    view.innerHTML = `
        <a class="btn btn-quiet btn-back" href="#/">← Home</a>
        <h1 class="page-title">Recalls</h1>
        <p class="page-sub">Everyone who would get a recall text, shown in full before
        anything is sent. Un-tick anyone who shouldn't get one.</p>

        <div class="card" style="border-left:6px solid #438F73">
            <h2>✅ Nothing sends by itself</h2>
            <p>Texts only go out when Mark presses the send button at the bottom —
            and that button stays switched off until he turns sending on. Un-ticking
            someone is remembered, so they'll be left out when the batch is sent.</p>
        </div>

        <p><a class="btn btn-quiet" href="#/healthfund">Health fund texts (Nov / Dec) →</a></p>

        ${contactLogCardHtml()}

        <div class="card">
            <div class="lens-form" style="gap:10px;flex-wrap:wrap">
                <label>Due month
                    <select id="rc-month">${recallMonthOptions(thisMonth)}</select>
                </label>
                <label>Which reminder
                    <select id="rc-touch">
                        ${RECALL_TOUCHES.map((t) => `<option value="${t.code}"${t.code === "T0" ? " selected" : ""}>${esc(t.code)} — ${esc(t.label)}</option>`).join("")}
                    </select>
                </label>
            </div>
            ${optionalFilterBoxes("rc")}
            <div id="rc-out" style="margin-top:12px">
                <div class="loading-panel">Working out who is due…</div>
            </div>
        </div>

        <div class="card">
            <h2>📈 Did the recalls work?</h2>
            <p style="color:#55636b;font-size:13px;margin:0 0 8px">
                How many texted patients went on to book an appointment.
                <label style="margin-left:8px">Period
                    <select id="rc-succ-months">
                        <option value="all">everything so far</option>
                        <option value="3">last 3 months</option>
                        <option value="6">last 6 months</option>
                        <option value="12">last 12 months</option>
                    </select></label></p>
            <div id="rc-success"><div class="loading-panel">Working out the numbers…</div></div>
        </div>

        <div class="card">
            <h2>📨 What's been sent</h2>
            <p style="color:#55636b;font-size:13px;margin:0 0 8px">Every recall text that
            has gone out, by month — and a lookup so you can check any patient before
            worrying about double-texting. (The system skips anyone already texted this
            round automatically; this is that record, visible.)</p>
            <div id="rc-history"><div class="loading-panel">Checking the send record…</div></div>
        </div>

        <div class="card">
            <h2>☎️ Phone recall list</h2>
            <p>The people due that month who were texted but still haven't booked —
            most overdue first, grouped by family, with a box to tick off each call.
            Prints on A4.</p>
            <p style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
                <label>Month
                    <select id="rc-chase-month">${recallMonthOptions(thisMonth)}</select>
                </label>
                <button class="btn" id="rc-chase-refresh">Make the list</button>
                <a class="btn btn-quiet" id="rc-chase-open" href="/recall-chase-sheet"
                   target="_blank">Open the last one</a>
                <span id="rc-chase-note" style="color:#55636b;font-size:13px"></span>
            </p>
        </div>`;

    wireContactLog();

    const out = document.getElementById("rc-out");
    const load = () => loadRecallBatch(out);
    document.getElementById("rc-month").addEventListener("change", load);
    document.getElementById("rc-touch").addEventListener("change", load);
    wireOptionalFilterBoxes("rc", load);
    load();   // full list from the start — no extra click

    loadRecallHistory(document.getElementById("rc-history"));

    const succBox = document.getElementById("rc-success");
    const succSel = document.getElementById("rc-succ-months");
    const loadSucc = () => loadRecallSuccess(succBox, succSel.value);
    succSel.addEventListener("change", loadSucc);
    loadSucc();

    const chaseBtn = document.getElementById("rc-chase-refresh");
    const chaseNote = document.getElementById("rc-chase-note");
    const chaseMonth = document.getElementById("rc-chase-month");
    const chaseOpen = document.getElementById("rc-chase-open");
    const syncOpenLink = () => {
        chaseOpen.href = "/recall-chase-sheet?month="
            + encodeURIComponent(chaseMonth.value);
    };
    chaseMonth.addEventListener("change", syncOpenLink);
    syncOpenLink();
    chaseBtn.addEventListener("click", async () => {
        chaseBtn.disabled = true;
        chaseNote.textContent = "Making the list — takes about a minute…";
        try {
            const r = await postJSON("/api/recall/chasesheet",
                { month: chaseMonth.value });
            chaseNote.textContent = r.patients !== undefined
                ? `Done — ${r.patients} people to call.`
                : "Done.";
            window.open("/recall-chase-sheet?month="
                + encodeURIComponent(chaseMonth.value), "_blank");
        } catch (e) {
            chaseNote.textContent = e.message;
        }
        chaseBtn.disabled = false;
    });
}

async function loadRecallBatch(out, quiet = false) {
    const month = document.getElementById("rc-month").value;
    const touch = document.getElementById("rc-touch").value;
    const filters = optionalFilterState("rc");   // the send uses exactly these
    if (!quiet) {
        out.innerHTML = `<div class="loading-panel">Working out who is due…
            <br><span style="font-size:12px;color:#55636b">First look of the day takes
            up to a minute; after that it's quick.</span></div>`;
    }
    let d;
    try {
        d = await postJSON("/api/recall/preview", { month, touch, filters });
    } catch (e) {
        out.innerHTML = errorPanel(e.message);
        return;
    }
    if (d.connected === false) {
        out.innerHTML = `<div class="empty-panel">${esc(d.message)}</div>`;
        return;
    }
    if (d.error) {
        out.innerHTML = `<div class="empty-panel">${esc(d.error)}</div>`;
        return;
    }

    const rows = d.rows || [];
    const seg = Object.entries(d.by_segment || {})
        .map(([k, v]) => `${esc(k)}: ${v}`).join(" · ") || "—";
    const sample = rows.find((r) => !r.household && !r.deselected);
    const hhSample = rows.find((r) => r.household && !r.deselected);

    const fmtD = (iso) => {
        const [y, m, dd] = iso.split("-");
        return `${Number(dd)}/${Number(m)}/${y.slice(2)}`;
    };
    // Hover any row to read that person's exact message.
    const tableRows = rows.map((r) => `
        <tr data-pid="${r.pid}" class="${r.deselected ? "rc-off" : ""}"
            title="${esc(r.message)}">
            <td><input type="checkbox" class="rc-tick" data-pid="${r.pid}"
                 ${r.deselected ? "" : "checked"}></td>
            <td><strong>${esc(r.name)}</strong></td>
            <td>${esc(r.mobile)}</td>
            <td>${fmtD(r.last_exam)}</td>
            <td>${fmtD(r.due)}</td>
            <td>${esc(r.optom || "")}</td>
            <td>${r.household ? `👨‍👩‍👧 one text for ${r.household_size}` : ""}</td>
        </tr>`).join("");

    const freshness = d.data_age_seconds > 90
        ? ` · numbers from ${Math.round(d.data_age_seconds / 60)} min ago`
        : " · numbers are current";

    out.innerHTML = `
        ${recallSentBeforeBanner(d)}
        <h2>${d.to_send} ${d.to_send === 1 ? "person" : "people"} · ${d.messages_to_send}
            text message${d.messages_to_send === 1 ? "" : "s"}</h2>
        <div class="updated-line">${esc(d.month_label)} · reminder ${esc(d.touch)} · ${seg}${freshness}</div>
        <p style="color:#55636b;font-size:13px;margin:4px 0 0">Hover a row to read that
        person's exact text. Un-tick anyone who shouldn't get one — it saves itself.</p>
        <p style="color:#55636b;font-size:13px">
            ${d.due_in_month} due that month. Left out automatically:
            ${d.skipped_no_mobile} no mobile ·
            ${d.skipped_opted_out} asked for no recalls ·
            ${d.skipped_already_sent} already texted this round
            ${d.optomate_texted_days ? ` · ${d.skipped_optomate_texted || 0} Optomate texted in last ${d.optomate_texted_days} days` : ""}
            ${optionalSkippedText(d.optional_filters, d.skipped_vision_australia, d.skipped_tests_no_purchase)}
            ${d.deselected ? ` · <strong>${d.deselected} un-ticked by you</strong>` : ""}</p>
        ${d.optomate_check_error ? `<p class="warn" style="color:#b26a00;font-weight:600">${esc(d.optomate_check_error)}</p>` : ""}
        ${sample ? `<p style="margin:6px 0 2px"><strong>The message:</strong></p>
            <p style="font-family:Consolas,monospace;font-size:13px;background:#f6f8f9;
               padding:8px 10px;border:1px solid #dde5e9">${esc(sample.message)}</p>` : ""}
        ${hhSample ? `<p style="margin:6px 0 2px"><strong>Families sharing a mobile get one
            combined text instead:</strong></p>
            <p style="font-family:Consolas,monospace;font-size:13px;background:#f6f8f9;
               padding:8px 10px;border:1px solid #dde5e9">${esc(hhSample.message)}</p>` : ""}
        <table class="lens-table" style="margin-top:10px">
            <thead><tr><th>Send?</th><th>Patient</th><th>Mobile</th><th>Last exam</th>
            <th>Due</th><th>Optometrist</th><th></th></tr></thead>
            <tbody>${tableRows}</tbody>
        </table>
        <p style="margin-top:8px">
            <a class="btn btn-quiet" target="_blank"
               href="/recall-preview/${encodeURIComponent(d.month)}/${encodeURIComponent(d.touch)}">
               Print-friendly copy</a></p>
        ${renderRecallSendArea(d)}`;

    wireRecallSendButton(out, d, month, touch, filters);

    // Un-tick = saved immediately, then the counts refresh in place (the row
    // greys out straight away so it never feels stuck).
    out.querySelectorAll(".rc-tick").forEach((box) => {
        box.addEventListener("change", async () => {
            box.closest("tr").classList.toggle("rc-off", !box.checked);
            out.querySelectorAll(".rc-tick").forEach((b) => { b.disabled = true; });
            const unticked = [...out.querySelectorAll(".rc-tick")]
                .filter((b) => !b.checked).map((b) => Number(b.dataset.pid));
            try {
                await postJSON("/api/recall/deselect", { month, touch, pids: unticked });
            } catch (e) {
                out.insertAdjacentHTML("afterbegin", errorPanel(e.message));
            }
            loadRecallBatch(out, true);   // quiet refresh — table stays visible
        });
    });
}

async function loadRecallSuccess(box, months) {
    box.innerHTML = `<div class="loading-panel">Working out the numbers…</div>`;
    let s;
    try {
        s = await getJSON("/api/recall/success?months=" + encodeURIComponent(months));
    } catch (e) {
        box.innerHTML = errorPanel(e.message);
        return;
    }
    if (s.connected === false || s.error) {
        box.innerHTML = `<div class="empty-panel">${esc(s.message || s.error)}</div>`;
        return;
    }
    if (!s.sent) {
        box.innerHTML = `<p>${esc(s.message || "Nothing sent in this period yet.")}</p>`;
        return;
    }
    const young = s.newest_batch_age_days !== null && s.newest_batch_age_days < 14
        ? `<p style="background:#fff4e5;border-left:4px solid #b8860b;padding:8px 12px">
             <strong>Too early to judge.</strong> The newest batch is only
             ${s.newest_batch_age_days} day${s.newest_batch_age_days === 1 ? "" : "s"} old —
             most bookings come in within a fortnight, so this figure will rise.</p>` : "";
    const timing = s.median_days !== null
        ? `<p style="color:#55636b;font-size:13px">Typically booked
             <strong>${s.median_days} days</strong> after the text ·
             ${s.within_7_days} within a week · ${s.within_14_days} within a fortnight.</p>`
        : "";
    const rows = s.batches.map((b) => `<tr>
        <td><strong>${esc(b.month_label)}</strong></td>
        <td>${esc(b.touch)}</td>
        <td>${b.sent}</td>
        <td>${b.booked}</td>
        <td><strong>${b.pct}%</strong></td>
    </tr>`).join("");
    const byTouch = s.touches.map((t) =>
        `${esc(t.touch)}: <strong>${t.pct}%</strong>`).join(" &nbsp;·&nbsp; ");

    box.innerHTML = `
        <p style="font-size:22px;margin:2px 0 2px">
            <strong>${s.booked} of ${s.sent}</strong> booked
            <span style="color:#438F73"><strong>(${s.pct}%)</strong></span></p>
        ${young}${timing}
        <p style="color:#55636b;font-size:13px">By reminder — ${byTouch}</p>
        <table class="lens-table" style="margin-top:6px">
            <thead><tr><th>Due month</th><th>Reminder</th><th>Texted</th>
            <th>Booked</th><th>Rate</th></tr></thead>
            <tbody>${rows}</tbody>
        </table>
        <p style="color:#55636b;font-size:12px;margin-top:8px">"Booked" = the patient has
        an appointment dated on or after the day we texted them. A fair guide, not proof
        the text caused it — and it counts bookings, not attendance.</p>`;
}

async function loadRecallHistory(box) {
    let h;
    try {
        h = await getJSON("/api/recall/history");
    } catch (e) {
        box.innerHTML = errorPanel(e.message);
        return;
    }
    if (h.connected === false || h.error) {
        box.innerHTML = `<div class="empty-panel">${esc(h.message || h.error)}</div>`;
        return;
    }
    if (!h.batches || !h.batches.length) {
        box.innerHTML = `<p>No recall texts have been sent yet.</p>`;
        return;
    }
    const batchRows = h.batches.map((b) => `<tr>
        <td><strong>${esc(b.month_label)}</strong></td>
        <td>${esc(b.touch)}</td>
        <td>${b.people} people</td>
        <td>${esc(b.dates.join(", "))}</td>
    </tr>`).join("");
    box.innerHTML = `
        <table class="lens-table">
            <thead><tr><th>Due month</th><th>Reminder</th><th>Texted</th>
            <th>Sent on</th></tr></thead>
            <tbody>${batchRows}</tbody>
        </table>
        <p style="margin:12px 0 4px"><label><strong>Check a patient:</strong>
            <input id="rc-hist-q" type="text" placeholder="start typing a name…"
                   style="margin-left:6px;padding:4px 8px;min-width:220px"></label></p>
        <div id="rc-hist-out" style="color:#55636b;font-size:13px">
            ${h.patients.length} texts on record.</div>`;

    const q = document.getElementById("rc-hist-q");
    const out2 = document.getElementById("rc-hist-out");
    q.addEventListener("input", () => {
        const s = q.value.trim().toLowerCase();
        if (s.length < 2) {
            out2.innerHTML = `${h.patients.length} texts on record.`;
            return;
        }
        const hits = h.patients.filter((p) => p.name.toLowerCase().includes(s));
        if (!hits.length) {
            out2.innerHTML = `Nobody matching "${esc(s)}" has been sent a recall text.`;
            return;
        }
        out2.innerHTML = `<table class="lens-table"><thead>
            <tr><th>Patient</th><th>Reminder</th><th>For due month</th><th>Sent</th></tr>
            </thead><tbody>` + hits.slice(0, 30).map((p) => `<tr>
                <td><strong>${esc(p.name)}</strong></td>
                <td>${esc(p.touch)}</td>
                <td>${esc(p.month_label)}</td>
                <td>${esc(p.sent)}</td>
            </tr>`).join("") + `</tbody></table>`
            + (hits.length > 30 ? `<p>…and ${hits.length - 30} more — keep typing.</p>` : "");
    });
}

// Mark, 3 Nov 2026: warn loudly when this month + reminder has already gone out,
// so nobody sends the same batch twice. (The sender still skips anyone already
// texted; this makes it visible before anyone presses Send.)
function recallSentBeforeText(d) {
    const s = d.sent_before;
    if (!s || !s.people) return "";
    const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const when = s.dates.map((iso) => {
        const [y, m, day] = String(iso).split("-").map(Number);
        return `${day} ${MON[m - 1]} ${y}`;
    }).join(", ");
    return `ALREADY SENT: ${d.month_label} ${d.touch} went to ${s.people} ` +
        `${s.people === 1 ? "person" : "people"} on ${when}.`;
}

function recallSentBeforeBanner(d) {
    const t = recallSentBeforeText(d);
    if (!t) return "";
    const rest = d.to_send
        ? `Only the ${d.to_send} not texted yet are listed below (newly due, or un-ticked last time).`
        : "Everyone due has been texted. Nothing more to send.";
    return `<div style="margin:0 0 12px;padding:12px 14px;border:2px solid #b3261e;
        border-radius:8px;background:#fdf1f0;font-size:18px"><strong style="color:#b3261e">${esc(t)}</strong>
        <div style="font-size:15px;margin-top:4px">${esc(rest)}</div></div>`;
}

function renderRecallSendArea(d) {
    const n = d.messages_to_send;
    if (!d.live_enabled) {
        return `
        <div style="margin-top:14px;padding:12px;border:2px solid #c9d2d8;border-radius:8px">
            <button class="btn" disabled>Send these ${n} text messages</button>
            <span style="font-size:13px;color:#55636b;margin-left:8px">
                Sending is <strong>switched off</strong>. It stays off until Mark
                turns it on (two settings in the recall engine).</span>
        </div>`;
    }
    const label = d.pilot_next
        ? `Send a test run first (up to 25 of the ${n} messages)`
        : `Send these ${n} text messages now`;
    const hint = d.pilot_next
        ? "First live send is a small test — check they arrive, then press again for the rest."
        : "Sends the exact list above, minus anyone un-ticked.";
    return `
        <div style="margin-top:14px;padding:12px;border:2px solid #b3261e;border-radius:8px">
            <button class="btn" id="rc-send"
                style="background:#b3261e;border-color:#b3261e">${label}</button>
            <span id="rc-send-note" style="font-size:13px;color:#55636b;margin-left:8px">
                ${hint}</span>
        </div>`;
}

function wireRecallSendButton(out, d, month, touch, filters) {
    const sendBtn = document.getElementById("rc-send");
    if (!sendBtn) return;   // sending switched off — nothing to wire
    const note = document.getElementById("rc-send-note");
    sendBtn.addEventListener("click", async () => {
        const what = d.pilot_next
            ? `Send a TEST RUN now (up to 25 real text messages)?`
            : `Send ${d.messages_to_send} text messages now?`;
        const before = recallSentBeforeText(d);
        const warn = before ? `${before}\n\nThis sends only to the ${d.to_send} not texted yet.\n\n` : "";
        if (!window.confirm(`${warn}${what} This cannot be undone.`)) return;
        sendBtn.disabled = true;
        note.textContent = "Sending…";
        try {
            const r = await postJSON("/api/recall/send",
                { month, touch, hash: d.batch_hash, filters });
            note.textContent = r.error ? r.error
                : `Done: ${r.sent} sent, ${r.failed || 0} failed`
                  + (r.held_uncertain ? `, ${r.held_uncertain} held for checking` : "")
                  + `.` + (r.note ? ` ${r.note}` : "");
            window.alert(note.textContent);
        } catch (e) {
            note.textContent = e.message;
        }
        loadRecallBatch(out, true);
    });
}

/* --- Who got what (Mark, 20 Oct 2026) ------------------------------------------------ */
/* One patient, every text and email we sent them, from every lane, plus Optomate's own
   texts. Read-only. POST so the name never sits in a URL. */

const CL_LANES = ["recall", "healthfund", "review", "optomate", "orders", "lapsed", "desk"];
const CL_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function clDate(d) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || "");
    return m ? `${Number(m[3])} ${CL_MONTHS[Number(m[2]) - 1]} ${m[1]}` : "—";
}

function clChip(lane, label) {
    return `<span class="cl-chip cl-${esc(lane)}">${esc(label)}</span>`;
}

function contactLogCardHtml() {
    return `
        <div class="card cl-card">
            <h2>Who got what</h2>
            <p class="cl-how">Type surname and first name. Shows every text and email we sent them.</p>
            <form id="cl-form" class="cl-form" autocomplete="off">
                <input id="cl-q" type="search" maxlength="60" placeholder="e.g. Smith John"
                       aria-label="Patient name">
                <button class="btn" type="submit">Find</button>
            </form>
            <div id="cl-results"></div>
            <div id="cl-out"></div>
        </div>`;
}

function wireContactLog() {
    const form = document.getElementById("cl-form");
    if (!form) return;
    const qBox = document.getElementById("cl-q");
    const results = document.getElementById("cl-results");
    const out = document.getElementById("cl-out");
    form.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        out.innerHTML = "";
        results.innerHTML = `<div class="loading-panel">Looking…</div>`;
        let d;
        try {
            d = await postJSON("/api/contactlog/search", { q: qBox.value });
        } catch (e) {
            results.innerHTML = errorPanel(e.message);
            return;
        }
        if (d.connected === false) { results.innerHTML = `<p class="cl-note">${esc(d.message)}</p>`; return; }
        if (d.error) { results.innerHTML = errorPanel(d.error); return; }
        const rows = d.results || [];
        if (!rows.length) {
            results.innerHTML = `<p class="cl-note">${esc(d.note || "No patient by that name.")}</p>`;
            return;
        }
        results.innerHTML = `
            <ul class="cl-pick">${rows.map((r) => `
                <li><button type="button" class="cl-pick-btn" data-pid="${Number(r.id)}"
                        data-name="${esc(r.name)}">
                    <strong>${esc(r.surname)}${r.given ? ", " + esc(r.given) : ""}</strong>
                    <span>${r.dob_year ? "born " + esc(r.dob_year) : ""}${r.mobile_last3 ? " · mobile …" + esc(r.mobile_last3) : ""}</span>
                </button></li>`).join("")}
            </ul>
            ${d.more ? `<p class="cl-note">More than ${rows.length} match — add the first name to narrow it.</p>` : ""}`;
        results.querySelectorAll(".cl-pick-btn").forEach((b) => b.addEventListener("click", () => {
            results.querySelectorAll(".cl-pick-btn").forEach((x) => x.classList.toggle("on", x === b));
            loadContactTimeline(out, Number(b.dataset.pid), b.dataset.name);
        }));
        if (rows.length === 1) results.querySelector(".cl-pick-btn").click();
    });
}

async function loadContactTimeline(out, pid, name) {
    out.innerHTML = `<div class="loading-panel">Gathering every text and email…</div>`;
    let d;
    try {
        d = await postJSON("/api/contactlog/timeline", { pid });
    } catch (e) {
        out.innerHTML = errorPanel(e.message);
        return;
    }
    if (d.connected === false) { out.innerHTML = `<p class="cl-note">${esc(d.message)}</p>`; return; }
    if (d.error || !d.ok) { out.innerHTML = errorPanel(d.error || "The lookup failed."); return; }
    const lanes = d.lanes || {};
    const events = d.events || [];
    const sources = d.sources || {};
    const used = CL_LANES.filter((k) => (d.counts || {})[k]);
    const key = used.length > 1
        ? `<p class="cl-key">${used.map((k) => clChip(k, lanes[k] || k)).join(" ")}</p>` : "";
    const table = events.length ? `
        <div class="table-scroll"><table class="cl-table">
            <thead><tr><th>Date</th><th>Lane</th><th>What</th><th>Detail</th></tr></thead>
            <tbody>${events.map((e) => `
                <tr class="${e.failed ? "cl-failed" : ""}${e.draft ? " cl-draft" : ""}">
                    <td class="cl-date">${esc(clDate(e.date))}</td>
                    <td>${clChip(e.lane, e.lane_label || lanes[e.lane] || e.lane)}</td>
                    <td>${esc(e.what)}</td>
                    <td>${e.detail ? `<div>${esc(e.detail)}</div>` : ""}${e.text ? `<div class="cl-text">“${esc(e.text)}”</div>` : ""}</td>
                </tr>`).join("")}
            </tbody></table></div>`
        : `<p class="cl-note">Nothing on record for this patient.</p>`;
    const missing = CL_LANES.filter((k) => sources[k] && !sources[k].available);
    const notes = CL_LANES.filter((k) => sources[k] && sources[k].available && sources[k].note);
    out.innerHTML = `
        <p class="cl-who">${esc(name || "")}</p>
        <p class="cl-answer">${esc(d.summary || "")}</p>
        ${key}
        ${table}
        ${(missing.length || notes.length) ? `<ul class="cl-sources">
            ${notes.map((k) => `<li><strong>${esc(lanes[k] || k)}:</strong> ${esc(sources[k].note)}</li>`).join("")}
            ${missing.map((k) => `<li><strong>${esc(lanes[k] || k)}:</strong> not available — ${esc(sources[k].note)}</li>`).join("")}
        </ul>` : ""}`;
}

/* --- Optional leave-outs (Mark, 3 Nov 2026) ------------------------------------------ */
/* Off by default, per list run. Ticking re-previews; the send carries the same switches,
   and the agent refuses if they differ from the list that was reviewed. Clinical
   patients (glaucoma, diabetes, ortho-K, short recalls...) are never left out. */

function optionalFilterBoxes(prefix) {
    return `<div style="display:flex;gap:18px;flex-wrap:wrap;margin-top:10px;font-size:15px">
        <label><input type="checkbox" id="${prefix}-f-va"> Leave out Vision Australia patients</label>
        <label><input type="checkbox" id="${prefix}-f-tnp"> Leave out 4+ tests, nothing bought in 4 years</label>
    </div>`;
}

function optionalFilterState(prefix) {
    const on = (id) => Boolean(document.getElementById(id) && document.getElementById(id).checked);
    return { filter_vision_australia: on(`${prefix}-f-va`),
             filter_tests_no_purchase: on(`${prefix}-f-tnp`) };
}

function wireOptionalFilterBoxes(prefix, load) {
    [`${prefix}-f-va`, `${prefix}-f-tnp`].forEach((id) =>
        document.getElementById(id).addEventListener("change", load));
}

function optionalSkippedText(on, va, tnp) {
    const f = on || [];
    return (f.includes("vision_australia") ? ` · ${va || 0} Vision Australia` : "")
        + (f.includes("tests_no_purchase") ? ` · ${tnp || 0} lots of tests, no purchases` : "");
}

/* --- Health fund texts (end-of-year "use your optical extras") ---------------------- */
/* Same pattern as Recalls: the whole list first, tick boxes, send exactly what was
   reviewed. The agent refuses a changed list, caps each run and starts with a pilot. */

const HF_TOUCHES = [
    { code: "HF1", label: "From 27 Oct - first reminder" },
    { code: "HF2", label: "Mid Nov - last reminder" },
];

function renderHealthFund() {
    const nowD = new Date();
    const dec = nowD.getMonth() === 10 && nowD.getDate() >= 14;   // from mid-Nov show the last reminder
    view.innerHTML = `
        <a class="btn btn-quiet btn-back" href="#/recalls">← Recalls</a>
        <h1 class="page-title">Health fund texts</h1>
        <p class="page-sub">Patients with a health fund who haven't bought glasses or
        contacts this year. Shown in full before anything is sent.</p>
        <div class="card">
            <label>Which text
                <select id="hf-touch">${HF_TOUCHES.map((t) =>
                    `<option value="${t.code}"${(t.code === "HF2") === dec ? " selected" : ""}>${esc(t.label)}</option>`).join("")}
                </select></label>
            ${optionalFilterBoxes("hf")}
            <div id="hf-out" style="margin-top:12px">
                <div class="loading-panel">Working out who qualifies…</div></div>
        </div>`;
    const out = document.getElementById("hf-out");
    const load = () => loadHealthFund(out);
    document.getElementById("hf-touch").addEventListener("change", load);
    wireOptionalFilterBoxes("hf", load);
    load();
}

async function loadHealthFund(out, quiet = false) {
    const touch = document.getElementById("hf-touch").value;
    const filters = optionalFilterState("hf");   // the send uses exactly these
    if (!quiet) out.innerHTML = `<div class="loading-panel">Working out who qualifies… (about 20 seconds)</div>`;
    let d;
    try {
        d = await postJSON("/api/fundsms/preview", { touch, filters });
    } catch (e) {
        out.innerHTML = errorPanel(e.message);
        return;
    }
    if (d.connected === false || d.error) {
        out.innerHTML = `<div class="empty-panel">${esc(d.message || d.error)}</div>`;
        return;
    }
    const rows = d.rows || [];
    const sk = d.skipped || {};
    const one = rows.find((r) => r.household_size === 1 && !r.deselected);
    const fam = rows.find((r) => r.household_size > 1 && !r.deselected);
    const funds = Object.entries(d.by_fund || {}).slice(0, 5)
        .map(([k, v]) => `${esc(k)} ${v}`).join(" · ");
    const msgBox = (m) => `<p style="font-family:Consolas,monospace;font-size:14px;background:#f6f8f9;
        padding:8px 10px;border:1px solid #dde5e9">${esc(m)}</p>`;
    out.innerHTML = `
        <h2>${d.messages} texts · ${d.people} people</h2>
        <div class="updated-line">${esc(d.label)} · ${funds}</div>
        <p style="color:#55636b;font-size:14px">Left out automatically:
            ${sk.bought_this_year || 0} bought glasses or contacts this year ·
            ${sk.booked || 0} already booked (next 8 weeks) ·
            ${sk.opted_out || 0} asked for no marketing ·
            ${sk.reset_1_july || 0} on funds that reset 1 July ·
            ${sk.other_practitioner || 0} another practitioner's patients ·
            ${sk.no_mobile || 0} no mobile ·
            ${sk.already_sent || 0} already sent this text
            ${d.optomate_texted_days ? ` · ${sk.optomate_texted || 0} Optomate texted in last ${d.optomate_texted_days} days` : ""}
            ${optionalSkippedText(d.optional_filters, sk.vision_australia, sk.tests_no_purchase)}
            ${d.deselected ? ` · <strong>${d.deselected} un-ticked by you</strong>` : ""}</p>
        ${d.optomate_check_error ? `<p class="warn" style="color:#b26a00;font-weight:600">${esc(d.optomate_check_error)}</p>` : ""}
        ${one ? `<p style="margin:6px 0 2px"><strong>The text:</strong></p>${msgBox(one.message)}` : ""}
        ${fam ? `<p style="margin:6px 0 2px"><strong>Families on one mobile get one text:</strong></p>${msgBox(fam.message)}` : ""}
        <table class="lens-table" style="margin-top:10px">
            <thead><tr><th>Send?</th><th>Patient</th><th>Mobile</th><th>Fund</th><th></th></tr></thead>
            <tbody>${rows.map((r) => `
                <tr class="${r.deselected ? "rc-off" : ""}" title="${esc(r.message)}">
                    <td><input type="checkbox" class="hf-tick" data-pid="${r.pid}" ${r.deselected ? "" : "checked"}></td>
                    <td><strong>${esc(r.name)}</strong></td>
                    <td>${esc(r.mobile)}</td>
                    <td>${esc(r.fund)}</td>
                    <td>${r.household_size > 1 ? `one text for ${r.household_size}` : ""}</td>
                </tr>`).join("")}</tbody>
        </table>
        ${renderHealthFundSend(d)}`;

    const year = Number(String(d.generated || "").slice(0, 4)) || new Date().getFullYear();
    out.querySelectorAll(".hf-tick").forEach((box) => {
        box.addEventListener("change", async () => {
            box.closest("tr").classList.toggle("rc-off", !box.checked);
            out.querySelectorAll(".hf-tick").forEach((b) => { b.disabled = true; });
            const pids = [...out.querySelectorAll(".hf-tick")].filter((b) => !b.checked)
                .map((b) => Number(b.dataset.pid));
            try {
                await postJSON("/api/fundsms/deselect", { touch, year, pids });
            } catch (e) {
                out.insertAdjacentHTML("afterbegin", errorPanel(e.message));
            }
            loadHealthFund(out, true);
        });
    });

    const btn = document.getElementById("hf-send");
    if (!btn) return;
    const note = document.getElementById("hf-send-note");
    btn.addEventListener("click", async () => {
        const n = Math.max(1, Math.min(Number(document.getElementById("hf-limit").value) || 0, d.messages));
        if (!window.confirm(`Send ${n} real text messages now? This cannot be undone.`)) return;
        btn.disabled = true;
        note.textContent = "Sending…";
        try {
            const r = await postJSON("/api/fundsms/send", { touch, hash: d.batch_hash, limit: n, filters });
            note.textContent = r.error ? r.error
                : (r.dry_run ? `Dry run: ${r.would_send} texts would go. Nothing sent.`
                   : `Done: ${r.sent} sent, ${r.failed || 0} failed. ${r.note || ""}`);
            window.alert(note.textContent);
        } catch (e) {
            note.textContent = e.message;
        }
        loadHealthFund(out, true);
    });
}

function renderHealthFundSend(d) {
    if (!d.messages) return "";
    if (!d.live_enabled) {
        return `<div style="margin-top:14px;padding:12px;border:2px solid #c9d2d8;border-radius:8px">
            <button class="btn" disabled>Send</button>
            <span style="font-size:14px;color:#55636b;margin-left:8px">Sending is
            <strong>switched off</strong> until Mark turns on live health-fund sends.</span></div>`;
    }
    if (!d.can_send_now) {
        return `<div style="margin-top:14px;padding:12px;border:2px solid #c9d2d8;border-radius:8px">
            <span style="font-size:14px;color:#55636b">These texts only go out from 27 Oct to 30 Nov.</span></div>`;
    }
    const chunk = Math.min(d.messages, d.max_sends_per_run || 400);
    return `<div style="margin-top:14px;padding:12px;border:2px solid #b3261e;border-radius:8px">
        <label>Send the first <input id="hf-limit" type="number" min="1" max="${chunk}" value="${chunk}"
            style="width:80px"> of ${d.messages} texts</label>
        <button class="btn" id="hf-send" style="background:#b3261e;border-color:#b3261e;margin-left:8px">Send</button>
        <span id="hf-send-note" style="font-size:14px;color:#55636b;margin-left:8px">
            Up to ${d.max_sends_per_run || 400} per press. The very first live send is a 25-text test.</span>
    </div>`;
}

/* --- Check-in (iPad registration form) ---------------------------------------------- */
/* Patient details show on these screens (practice network only, like the rest of
   the Hub) but are never kept in the browser: no localStorage, no cookies, no
   names in a URL. Searches go in a POST body. */

async function ciCall(url, body) {
    const res = await fetch(url, body === undefined ? { cache: "no-store" } : {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
}

/* Staff guard (Codex #1): a computer other than the server unlocks Check-in once
   with the staff code; the server sets an HttpOnly cookie. The iPad never can. */
function ciLocked(r) {
    return r && r.status === 403 && r.data && r.data.staff_needed;
}

function ciUnlockPanel(d, after, title = "Check-in") {
    view.innerHTML = `
        <a class="btn btn-quiet btn-back" href="#/">← Home</a>
        <h1 class="page-title">${esc(title)}</h1>
        <div class="card ci-unlock">
            <h2>Unlock ${esc(title)} on this computer</h2>
            ${d.code_set === false
                ? `<p>No staff code is set up yet. Ask Mark, or use the Hub on the server.</p>`
                : `<p>Type the staff code once. This computer then stays unlocked.</p>
                   <form id="ci-unlock" class="ci-find">
                       <input id="ci-code" type="password" autocomplete="off" aria-label="Staff code" placeholder="Staff code">
                       <button class="btn" type="submit">Unlock</button>
                   </form>`}
            <div id="ci-unlock-msg" class="ci-muted"></div>
        </div>`;
    const f = document.getElementById("ci-unlock");
    if (!f) return;
    document.getElementById("ci-code").focus();
    f.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const r = await ciCall("/api/checkin/staff/unlock", { code: document.getElementById("ci-code").value });
        if (r.status === 200 && r.data.ok) { after(); return; }
        document.getElementById("ci-unlock-msg").textContent = r.data.error || "That didn't work.";
    });
}

function ciBanner(d) {
    if (d && d.dry_run === false) return "";
    return `<div class="ci-banner">Test mode - nothing is saved to Optomate${
        d && d.fixture ? " <span class=\"ci-banner-sub\">· fake ZZTEST patients</span>" : ""}</div>`;
}

const CI_CHIP = { "Not sent": "ci-chip-none", "On the iPad": "ci-chip-ipad", "Paused": "ci-chip-ready",
                  "Ready to check": "ci-chip-ready", "Saved": "ci-chip-saved", "Saved (test)": "ci-chip-saved" };

/* Why a form is waiting for a person (self check-in auto-save, 13 Oct 2026). */
function ciWhy(a) {
    const why = a.check_reasons || [];
    return why.length ? `<div class="ci-why">${why.map(esc).join(" · ")}</div>` : "";
}

function ciChip(status) {
    return `<span class="ci-chip ${CI_CHIP[status] || "ci-chip-none"}">${esc(status)}</span>`;
}

function ciFormSelect(id, audience) {
    return `<select class="ci-form" data-form-for="${esc(id)}" aria-label="Which form">
        <option value="adult"${audience === "adult" ? " selected" : ""}>Adult</option>
        <option value="child"${audience === "child" ? " selected" : ""}>Child</option></select>`;
}

let ciTimer = null;

async function ciSend(payload, note) {
    let r = await ciCall("/api/checkin/send", payload);
    if (r.status === 409 && r.data.busy) {
        const who = r.data.name || "someone";
        const q = r.data.state === "filling"
            ? `${who} is filling in the form on the iPad right now.\n\nReplace it? Their answers so far will be lost.`
            : r.data.state === "paused"
                ? `${who}'s form is paused (the iPad was left untouched).\n\nReplace it? Their answers so far will be lost.`
                : `The iPad is waiting for ${who}.\n\nReplace it?`;
        if (!window.confirm(q)) return false;
        r = await ciCall("/api/checkin/send", { ...payload, replace: true });
    }
    if (r.status !== 200 || r.data.error) {
        note.innerHTML = errorPanel(r.data.error || "That didn't send.");
        return false;
    }
    note.innerHTML = `<div class="ci-note">Sent to the iPad: <strong>${esc(r.data.name)}</strong></div>`;
    return true;
}

function renderCheckin() {
    view.innerHTML = `
        <a class="btn btn-quiet btn-back" href="#/">← Home</a>
        <div id="ci-banner"></div>
        <h1 class="page-title">Check-in</h1>
        <p class="page-sub">Patients check in on the iPad themselves. Only forms marked Check need you.</p>
        <div id="ci-slot"></div>
        <div id="ci-note"></div>
        <div class="card">
            <form id="ci-find" class="ci-find">
                <input id="ci-q" type="text" autocomplete="off" spellcheck="false"
                       placeholder="Surname and first name" aria-label="Find a patient: surname and first name">
                <button class="btn" type="submit">Find</button>
                <button class="btn btn-quiet" type="button" id="ci-new">New patient</button>
            </form>
            <div id="ci-newpick" class="ci-newpick" hidden>
                New patient - which form?
                <button class="btn" data-new="adult">Adult</button>
                <button class="btn" data-new="child">Child</button>
            </div>
            <div id="ci-found"></div>
        </div>
        <div class="card"><h2>Today</h2><div id="ci-today"><div class="loading-panel">Getting today's appointments…</div></div></div>
        <div id="ci-waiting"></div>`;

    const note = document.getElementById("ci-note");
    const found = document.getElementById("ci-found");

    document.getElementById("ci-find").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const q = document.getElementById("ci-q").value;
        found.innerHTML = `<div class="ci-muted">Searching…</div>`;
        const r = await ciCall("/api/checkin/search", { q });
        if (ciLocked(r)) { ciUnlockPanel(r.data, renderCheckin); return; }
        if (r.status !== 200 || r.data.error) {
            found.innerHTML = `<div class="ci-muted">${esc(r.data.error || "Search didn't work.")}</div>`;
            return;
        }
        const ps = r.data.patients || [];
        if (!ps.length) { found.innerHTML = `<div class="ci-muted">Nobody found. Check the spelling, or use New patient.</div>`; return; }
        found.innerHTML = `<table class="ci-table">
            <thead><tr><th>Patient</th><th>Born</th><th>Suburb</th><th>Form</th><th></th></tr></thead>
            <tbody>${ps.map((p) => `<tr>
                <td><strong>${esc(p.surname)}</strong>, ${esc(p.given)}</td>
                <td class="ci-num">${esc(p.dob)}</td><td>${esc(p.suburb)}</td>
                <td>${ciFormSelect("p" + p.id, p.is_child ? "child" : "adult")}</td>
                <td><button class="btn ci-send" data-pid="${esc(p.id)}">Send to iPad</button></td></tr>`).join("")}
            </tbody></table>
            ${r.data.more ? `<div class="ci-more">More matches - type more of the name</div>` : ""}`;
        found.querySelectorAll("[data-pid]").forEach((b) => b.addEventListener("click", async () => {
            const sel = found.querySelector(`[data-form-for="p${b.dataset.pid}"]`);
            b.disabled = true;
            if (await ciSend({ kind: "patient", patient_id: Number(b.dataset.pid), audience: sel.value }, note)) {
                found.innerHTML = "";
                document.getElementById("ci-q").value = "";
                ciLoadToday();
            }
            b.disabled = false;
        }));
    });

    const pick = document.getElementById("ci-newpick");
    document.getElementById("ci-new").addEventListener("click", () => { pick.hidden = !pick.hidden; });
    pick.querySelectorAll("[data-new]").forEach((b) => b.addEventListener("click", async () => {
        if (await ciSend({ kind: "new", audience: b.dataset.new }, note)) {
            pick.hidden = true;
            ciLoadToday();
        }
    }));

    ciLoadToday();
    clearInterval(ciTimer);
    ciTimer = setInterval(() => {
        if (location.hash !== "#/checkin") { clearInterval(ciTimer); return; }
        // don't redraw under someone choosing a form
        if (document.activeElement && document.activeElement.tagName === "SELECT") return;
        ciLoadToday(true);
    }, 10000);
}

/* No age sum here: Adult / Child comes from the engine's one rule (under 16 on
   the visit date = child form; checkin/plan.py CHILD_UNDER), as is_child. */

async function ciLoadToday(quiet) {
    const box = document.getElementById("ci-today");
    if (!box) return;
    let r;
    try { r = await ciCall("/api/checkin/today"); } catch (e) {
        if (!quiet) box.innerHTML = errorPanel("The Hub didn't answer.");
        return;
    }
    if (ciLocked(r)) { clearInterval(ciTimer); ciUnlockPanel(r.data, renderCheckin); return; }
    const d = r.data || {};
    document.getElementById("ci-banner").innerHTML = ciBanner(d);
    if (d.connected === false) { box.innerHTML = `<div class="empty-panel">${esc(d.message || d.error)}</div>`; return; }
    if (d.error) { box.innerHTML = `<div class="empty-panel">${esc(d.error)}</div>`; return; }

    const slot = document.getElementById("ci-slot");
    slot.innerHTML = !d.ipad_ready
        ? `<div class="ci-slot ci-slot-warn">The iPad isn't set up yet: no device key in config\\integrations.json (README, "iPad setup").</div>`
        : d.ipad && d.ipad.state === "paused"
            ? `<div class="ci-slot ci-slot-paused"><span><strong>${esc(d.ipad.name)}</strong>: the iPad was left untouched, so the form is hidden. Answers are kept.</span>
                <button class="btn" data-resume="${esc(d.ipad.token)}">Resume on the iPad</button>
                <button class="btn btn-quiet ci-small" data-off="${esc(d.ipad.token)}">Take it off the iPad</button></div>`
        : d.ipad
            ? `<div class="ci-slot">On the iPad now: <strong>${esc(d.ipad.name)}</strong>
                ${d.ipad.state === "filling" ? "- filling in the form" : "- waiting to start"}
                <button class="btn btn-quiet ci-small" data-off="${esc(d.ipad.token)}">Take it off the iPad</button></div>`
            : `<div class="ci-slot">The iPad is free.</div>`;

    const rows = d.appointments || [];
    box.innerHTML = rows.length ? `<table class="ci-table">
        <thead><tr><th>Time</th><th>Patient</th><th>Form</th><th>Status</th><th></th></tr></thead>
        <tbody>${rows.map((a) => {
            const form = a.status === "Not sent" ? ciFormSelect("a" + a.appointment_id, a.audience)
                : (a.audience === "child" ? "Child" : "Adult");
            let btn = "";
            if (a.status === "Not sent") btn = `<button class="btn ci-send" data-aid="${esc(a.appointment_id)}">Send to iPad</button>`;
            else if (a.status === "Ready to check" && a.token) btn = `<a class="btn" href="#/checkin/${esc(a.token)}">Check</a>`;
            else if (a.status === "Saved (test)" && a.token) btn = `<a class="btn btn-quiet ci-small" href="#/checkin/${esc(a.token)}">View</a>`;
            else if (a.status === "On the iPad" && a.token) btn = `<button class="btn btn-quiet ci-small" data-off="${esc(a.token)}">Take it off</button>`;
            else if (a.status === "Paused" && a.token) btn = `<button class="btn" data-resume="${esc(a.token)}">Resume on the iPad</button>`;
            return `<tr class="${a.status === "Saved" || a.status === "Saved (test)" ? "ci-row-done" : ""}">
                <td class="ci-num"><strong>${esc(a.time)}</strong></td>
                <td>${esc(a.name)}${a.has_exam_today ? ` <span class="ci-muted">· exam open</span>` : ""}</td>
                <td>${form}</td><td>${ciChip(a.status)}${ciWhy(a)}</td><td>${btn}</td></tr>`;
        }).join("")}</tbody></table>`
        : `<div class="ci-muted">No appointments today.</div>`;

    const waiting = d.waiting || [];
    document.getElementById("ci-waiting").innerHTML = waiting.length ? `<div class="card">
        <h2>Also waiting to check (${waiting.length})</h2>
        <table class="ci-table"><tbody>${waiting.map((w) => `<tr>
            <td class="ci-num">${esc(ciWhen(w.submitted))}</td>
            <td>${esc(w.name)}</td><td>${w.audience === "child" ? "Child" : "Adult"}</td>
            <td>${ciChip("Ready to check")}${ciWhy(w)}</td>
            <td><a class="btn" href="#/checkin/${esc(w.token)}">Check</a></td></tr>`).join("")}
        </tbody></table></div>` : "";

    const note = document.getElementById("ci-note");
    box.querySelectorAll("[data-aid]").forEach((b) => b.addEventListener("click", async () => {
        const sel = box.querySelector(`[data-form-for="a${b.dataset.aid}"]`);
        b.disabled = true;
        await ciSend({ kind: "appointment", appointment_id: Number(b.dataset.aid),
                       audience: sel ? sel.value : "" }, note);
        ciLoadToday(true);
    }));
    view.querySelectorAll("[data-off]").forEach((b) => b.addEventListener("click", async () => {
        if (!window.confirm("Take this form off the iPad? Anything typed so far is lost.")) return;
        await ciCall(`/api/checkin/session/${b.dataset.off}/discard`, {});
        ciLoadToday(true);
    }));
    view.querySelectorAll("[data-resume]").forEach((b) => b.addEventListener("click", async () => {
        b.disabled = true;
        const rr = await ciCall(`/api/checkin/session/${b.dataset.resume}/resume`, {});
        if (rr.status !== 200) window.alert(rr.data.error || "That didn't work.");
        ciLoadToday(true);
    }));
}

function ciWhen(iso) {
    const t = iso ? new Date(iso) : null;
    if (!t || isNaN(t)) return "";
    const today = new Date().toDateString() === t.toDateString();
    const hm = t.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" });
    return today ? hm : `${t.toLocaleDateString("en-AU")} ${hm}`;
}

/* --- Check screen ------------------------------------------------------------------ */

const CI_BOXES = [["complaint", "Reason for visit"], ["general_health", "General health"],
                  ["past_ocular", "Past ocular history"], ["family_ocular", "Family ocular history"]];

let ciChooseOptom = false;

/* "Last exam here: 14 Mar 2024" (read from Optomate - a returning patient is
   not asked) and which extra question screens the form opened (v5 modules). */
function ciVisitLine(plan) {
    const parts = [];
    if (plan.last_exam_here) parts.push(`Last exam here: <strong>${esc(plan.last_exam_here.text)}</strong>`);
    else if (!plan.is_new_patient) parts.push("No exam here before");
    const mods = (plan.modules || []).map((m) => esc(m.name));
    if (mods.length) parts.push(`Extra questions: ${mods.join(", ")}`);
    return parts.length ? `<p class="ci-visit">${parts.join(" · ")}</p>` : "";
}

function ciHeadline(plan) {
    if (!plan.can_save) return "Can't save yet.";
    const parts = [];
    const n = (plan.patient_changes || []).filter((c) => c.accepted).length;
    const ex = (plan.exam || {}).action;
    if (!n && !plan.is_new_patient && ex === "none" && !plan.notes_append) return "Nothing to change.";
    if (plan.is_new_patient) parts.push("A new patient record will be made.");
    else if (n) parts.push(`${n} change${n === 1 ? "" : "s"} to the patient record.`);
    else parts.push("No changes to the patient record.");
    if (ex === "create") parts.push("Exam history will be added.");
    if (ex === "exists") parts.push("Exam already open - copy the history in by hand.");
    if (plan.notes_append) parts.push("A dated note is added.");
    return parts.join(" ");
}

function ciCopy(text, btn) {
    const done = () => { btn.textContent = "Copied"; setTimeout(() => { btn.textContent = "Copy"; }, 1500); };
    if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text).then(done, () => ciCopyFallback(text, done));
    } else {
        ciCopyFallback(text, done);
    }
}

function ciCopyFallback(text, done) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); done(); } catch (e) { window.alert("Select the text and copy it by hand."); }
    ta.remove();
}

function ciWouldSave(plan) {
    const w = plan.writes || {};
    const labels = {};
    (plan.patient_changes || []).forEach((c) => { labels[c.optomate_field] = c.label; });
    const name = (f) => f === "GENERAL_NOTES" ? "Patient notes (dated block)" : (labels[f] || f);
    const items = [];
    if (w.post_patient) items.push(`Make a new patient record: ${Object.keys(w.post_patient)
        .filter((f) => labels[f]).map(name).join(", ")}`);
    if (w.patch_patient) items.push(`Update the patient record: ${Object.keys(w.patch_patient).map(name).join(", ")}`);
    if (w.patch_untested) items.push(`Then, separately: ${Object.keys(w.patch_untested).map(name).join(", ")}`);
    if (w.post_exam) items.push("Create today's exam with the history boxes shown above");
    else if ((plan.exam || {}).action === "exists") items.push("Leave today's exam alone (already open)");
    return items;
}

// Mark, 4 Oct 2026: Touch starts a NEW exam when the optometrist opens one, even when
// today's exam already exists. Staff rule: open the exam check-in created.
const CI_EXAM_RULE = "Open today's exam in Touch - don't start a new one.";

async function renderCheckinCheck(token, flash) {
    if (flash === undefined) ciChooseOptom = false;     // fresh visit from the router
    if (flash === undefined) view.innerHTML = `<div class="loading-panel">Getting the form…</div>`;
    const y = window.scrollY;
    const r = await ciCall(`/api/checkin/session/${token}`);
    if (ciLocked(r)) { ciUnlockPanel(r.data, () => renderCheckinCheck(token)); return; }
    const d = r.data || {};
    const back = `<a class="btn btn-quiet btn-back" href="#/checkin">← Check-in</a>`;
    if (r.status !== 200 || d.connected === false) {
        view.innerHTML = `${back}${errorPanel(d.error || d.message || "That form isn't here.")}`;
        return;
    }
    const s = d.session || {};
    if (s.state !== "submitted") {
        view.innerHTML = `${back}${ciBanner(d)}<h1 class="page-title">${esc(s.name)}</h1>
            <div class="empty-panel">This form is still on the iPad.</div>`;
        return;
    }
    if (d.error || !d.plan) {
        view.innerHTML = `${back}${ciBanner(d)}<h1 class="page-title">${esc(s.name)}</h1>${errorPanel(d.error || "No plan.")}`;
        return;
    }
    const plan = d.plan;
    const optoms = d.optometrists || [];
    const optom = optoms.find((o) => o.id === s.optometrist_id);
    const changes = plan.patient_changes || [];
    const unchanged = plan.unchanged || [];
    const exam = plan.exam || {};
    const blockers = plan.blockers || [];
    const warnings = (plan.warnings || []).filter((w) => !blockers.includes(w));
    const live = d.dry_run === false;

    const optomHTML = (!s.optometrist_id || ciChooseOptom)
        ? `<div class="ci-optom">Optometrist
            <select id="ci-optom"><option value="">Pick…</option>${optoms.map((o) =>
                `<option value="${esc(o.id)}"${o.id === s.optometrist_id ? " selected" : ""}>${esc(o.name)}</option>`).join("")}
            </select></div>`
        : `<div class="ci-optom">Optometrist: <strong>${esc(optom ? optom.name : "#" + s.optometrist_id)}</strong>
            <button class="btn btn-quiet ci-small" id="ci-optom-change">Change</button></div>`;

    const dupes = plan.duplicates || [];
    const confirmed = !!(s.overrides || {}).confirm_new_patient;
    const dupHTML = dupes.length ? `<div class="card ci-dupes">
        <h2>This person may already be in Optomate</h2>
        <table class="ci-table"><tbody>${dupes.map((p) => `<tr>
            <td class="ci-num"><strong>${esc(p.id)}</strong></td>
            <td><strong>${esc(p.surname)}</strong>, ${esc(p.given)}</td>
            <td class="ci-num">${esc(p.dob)}</td><td>${esc(p.suburb)}</td>
            <td><button class="btn" data-use="${esc(p.id)}">Use this record</button></td></tr>`).join("")}
        </tbody></table>
        <p class="ci-dupe-new">${confirmed ? "You chose: make a new patient."
            : `<button class="btn btn-quiet" id="ci-create-new">Create a new patient</button>`}</p></div>` : "";

    const changeRows = changes.map((c) => `<tr class="ci-changed${c.accepted ? "" : " ci-kept"}">
        <td><strong>${esc(c.label)}</strong>${c.untested_write ? ` <span class="ci-tag">untested</span>` : ""}</td>
        <td>${esc(c.old) || `<span class="ci-muted">blank</span>`}</td>
        <td><input class="ci-edit" data-field="${esc(c.field)}" value="${esc(c.new)}" aria-label="New ${esc(c.label)}"></td>
        <td class="ci-tick"><input type="checkbox" data-accept="${esc(c.field)}"${c.accepted ? " checked" : ""}
            aria-label="Save ${esc(c.label)}"></td></tr>`).join("");

    const examHTML = exam.action === "none"
        ? `<p class="ci-muted">Nothing for the exam history.</p>`
        : `${exam.action === "exists"
            ? `<p class="ci-warnline">An exam is already open for today, so the history will NOT be written. Copy each box in by hand.</p>`
            : `<p class="ci-muted">Added to today's exam exactly like this:</p>`}
           <div class="ci-boxes">${CI_BOXES.map(([k, label]) => {
               const text = (exam.notes || {})[k] || "";
               return `<div class="ci-box"><div class="ci-box-head">${esc(label)}
                   ${exam.action === "exists" && text ? `<button class="btn btn-quiet ci-small" data-copy="${k}">Copy</button>` : ""}</div>
                   <div class="ci-box-text">${text ? esc(text) : `<span class="ci-muted">nothing</span>`}</div></div>`;
           }).join("")}</div>`;

    view.innerHTML = `${back}${ciBanner(d)}
        ${flash ? `<div class="ci-flash">${esc(flash)}</div>` : ""}
        <h1 class="page-title">${esc(s.name)}${plan.is_new_patient ? ` <span class="ci-tag">new patient</span>` : ""}</h1>
        ${ciVisitLine(plan)}
        <div class="ci-top">
            <div>
                <div class="ci-answer${plan.can_save ? "" : " ci-answer-stop"}">${esc(ciHeadline(plan))}</div>
                ${blockers.length ? `<ul class="ci-blockers">${blockers.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : ""}
            </div>
            ${warnings.length ? `<div class="ci-checkthese"><h2>Check these</h2><ul class="ci-warnings">${warnings.map((w) =>
                `<li>${esc(w)}</li>`).join("")}</ul></div>` : ""}
        </div>
        ${optomHTML}
        ${dupHTML}
        <div class="card">
            <h2>Patient record</h2>
            ${changes.length ? `<table class="ci-table ci-diff">
                <thead><tr><th>Field</th><th>In Optomate now</th><th>From the form</th><th>Save?</th></tr></thead>
                <tbody>${changeRows}</tbody></table>
                <p class="ci-muted ci-hint">Untick to keep what Optomate has. Edit the new value if it's wrong.</p>`
                : `<p class="ci-muted">No changes from the form.</p>`}
            ${unchanged.length ? `<details class="ci-fold"><summary>No change (${unchanged.length})</summary>
                <table class="ci-table"><tbody>${unchanged.map((u) => `<tr><td>${esc(u.label)}</td>
                    <td>${esc(u.value) || `<span class="ci-muted">blank</span>`}</td></tr>`).join("")}</tbody></table>
                </details>` : ""}
        </div>
        <div class="card"><h2>Today's exam history</h2>${examHTML}</div>
        ${plan.notes_append ? `<div class="card"><details class="ci-fold ci-notes-fold">
            <summary>Patient notes added to the end (consent, who sent it, form reference)</summary>
            <div class="ci-box-text ci-notes">${esc(plan.notes_append)}</div></details></div>` : ""}
        <div id="ci-result">${s.test_saved && !live ? `<p class="ci-muted">Test-saved at ${esc(ciWhen(s.test_saved))}. Nothing was written.</p>` : ""}</div>
        <div class="ci-savebar" role="region" aria-label="Save">
            <span class="ci-savebar-what">${esc(ciHeadline(plan))}</span>
            <button class="btn btn-quiet" id="ci-discard">Discard this form</button>
            <button class="btn ci-save" id="ci-save"${plan.can_save ? "" : " disabled"}>
                ${live ? "Save to Optomate" : "Test save (nothing is written)"}</button>
        </div>`;
    window.scrollTo(0, flash ? 0 : y);

    const override = async (body) => {
        const yy = window.scrollY;
        const rr = await ciCall(`/api/checkin/session/${token}/override`, body);
        if (rr.status !== 200 || rr.data.error) {
            window.alert(rr.data.error || "That didn't work.");
        }
        await renderCheckinCheck(token, "");
        window.scrollTo(0, yy);
    };

    view.querySelectorAll("[data-accept]").forEach((b) => b.addEventListener("change", () =>
        override({ action: b.checked ? "accept" : "reject", field: b.dataset.accept })));
    view.querySelectorAll(".ci-edit").forEach((inp) => inp.addEventListener("change", () =>
        override({ action: "edit", field: inp.dataset.field, value: inp.value })));
    const sel = document.getElementById("ci-optom");
    if (sel) sel.addEventListener("change", () => {
        if (!sel.value) return;
        ciChooseOptom = false;
        override({ action: "optometrist", optometrist_id: Number(sel.value) });
    });
    const ch = document.getElementById("ci-optom-change");
    if (ch) ch.addEventListener("click", () => { ciChooseOptom = true; renderCheckinCheck(token, ""); });
    view.querySelectorAll("[data-use]").forEach((b) => b.addEventListener("click", () =>
        override({ action: "use_record", patient_id: Number(b.dataset.use) })));
    const cn = document.getElementById("ci-create-new");
    if (cn) cn.addEventListener("click", () => override({ action: "create_new" }));
    view.querySelectorAll("[data-copy]").forEach((b) => b.addEventListener("click", () =>
        ciCopy((exam.notes || {})[b.dataset.copy] || "", b)));

    document.getElementById("ci-discard").addEventListener("click", async () => {
        if (!window.confirm("Discard this form? The answers are deleted. Nothing goes into Optomate.")) return;
        await ciCall(`/api/checkin/session/${token}/discard`, {});
        location.hash = "#/checkin";
    });

    const saveBtn = document.getElementById("ci-save");
    saveBtn.addEventListener("click", async () => {
        if (live && !window.confirm("Save this form into Optomate now? This writes to the patient's record.")) return;
        saveBtn.disabled = true;
        const out = document.getElementById("ci-result");
        out.innerHTML = `<p class="ci-muted">${live ? "Saving…" : "Test saving…"}</p>`;
        const rr = await ciCall(`/api/checkin/session/${token}/save`, { hash: plan.hash });
        const res = rr.data || {};
        if (rr.status === 409 && res.changed) {
            renderCheckinCheck(token, "The record changed - check it again. The screen now shows what Optomate holds.");
            return;
        }
        if (res.dry_run === true && res.would_save) {
            const items = ciWouldSave(res.would_save);
            out.innerHTML = `<div class="card ci-done">
                <h2>Test save done - nothing was written to Optomate.</h2>
                <p>A real save would:</p>
                <ul>${items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>
                ${(res.would_save.exam || {}).action === "create" ? `<p class="ci-exam-rule">${esc(CI_EXAM_RULE)}</p>` : ""}</div>`;
            saveBtn.disabled = false;
            return;
        }
        if (res.dry_run === false && res.saved) {
            // Mark, 4 Oct 2026: Touch starts a NEW exam when the optometrist opens one, even
            // when today's already exists - so staff open the exam this save created.
            const examMade = (res.steps || []).some((st) => st.step === "post_exam" && st.ok);
            view.innerHTML = `${back}<h1 class="page-title">Saved to Optomate.</h1>
                ${examMade ? `<p class="ci-exam-rule">${esc(CI_EXAM_RULE)}</p>` : ""}
                ${(res.warnings || []).length ? `<div class="card"><h2>Check these</h2><ul class="ci-warnings">${
                    res.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul></div>` : ""}
                <p><a class="btn" href="#/checkin">Back to today</a></p>`;
            return;
        }
        out.innerHTML = errorPanel(res.error || "The save didn't finish. Check the patient in Optomate.")
            + (res.dry_run === false ? `<p style="margin-top:12px"><button class="btn" id="ci-recheck">Check it again</button></p>` : "");
        const rc = document.getElementById("ci-recheck");
        if (rc) rc.addEventListener("click", () => renderCheckinCheck(token, "Checked again against Optomate."));
        saveBtn.disabled = !plan.can_save || res.dry_run === false;
    });
}

/* --- Medicare rejections ------------------------------------------------------------ */
/* Karen's Tuesday list (Mark, 9 Oct 2026; Codex review applied the same day). ONE "Do now"
   list; everything else folded with totals. Mark's review shows only when the name picked
   is Mark; Accept / Not eligible / undoing either need his 4-digit PIN. Nothing is ever
   written off or accepted automatically. Given name + surname initial only. */

const MC_FOLDED = [
    { id: "waiting", title: "Waiting for Medicare", note: "Resubmitted in Optomate. Moves to Paid only when Medicare's report shows it paid." },
    { id: "written_off", title: "Written off", note: "Amber: written off on the Hub only. Do it in Optomate too." },
    { id: "expired", title: "Expired", note: "Past the time limit (2 yrs before 5 Sep 2025, 1 yr after). Medicare won't pay." },
    { id: "recovered", title: "Paid since", note: "Medicare's report shows it paid. Nothing to do." },
];
const MC_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MC_URGENT_DAYS = 31;
const MC_RESUBMIT_CONFIRM = "Has Optomate confirmed the resubmission?\n\n"
    + "Press OK only after Optomate shows the claim was sent. It then moves to Waiting for payment.";

function mcDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
    return m ? `${+m[3]} ${MC_MONTHS[+m[2] - 1]} ${m[1]}` : "";
}
function mcMoney(n) {
    return "$" + Number(n || 0).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function mcText(t) {   // ISO dates inside agent sentences read as "27 May 2025"
    return String(t || "").replace(/(\d{4}-\d{2}-\d{2})/g, (m) => mcDate(m));
}
function mcPlural(n, word) { return `${n} ${word}${n === 1 ? "" : "s"}`; }
function mcSum(d, ids) {
    return ids.reduce((a, id) => {
        const s = (d.summary || {})[id] || { n: 0, amount: 0 };
        return { n: a.n + s.n, amount: a.amount + s.amount };
    }, { n: 0, amount: 0 });
}
function mcUrgent(i) { return i.days_left !== null && i.days_left <= MC_URGENT_DAYS; }

/* Codex #5: ONE count everywhere: "6 awaiting Mark: 5 item reviews + 1 other decision". */
function mcAwaiting(d) {
    const rv = ((d.summary || {}).review || {}).n || 0;
    const ot = ((d.summary || {}).mark || {}).n || 0;
    const parts = [];
    if (rv) parts.push(mcPlural(rv, "item review"));
    if (ot) parts.push(mcPlural(ot, "other decision"));
    return { n: rv + ot, rv, ot, amount: mcSum(d, ["review", "mark"]).amount,
        parts: parts.join(" + "),
        text: `${rv + ot} awaiting Mark` + (parts.length ? `: ${parts.join(" + ")}` : "") };
}

/* Codex #1: the answer first. Stale reports -> pull first; otherwise the claims to fix. */
function mcAnswerHTML(d) {
    const now = mcSum(d, ["do_now"]);
    const ago = d.days_since_pull === 0 ? "today" : mcPlural(d.days_since_pull, "day") + " ago";
    let html;
    if (!d.last_report_pull) {
        html = `<div class="mc-answer mc-late">Pull reports in Optomate first
            <span class="mc-answer-sub">No Medicare reports pulled yet.</span></div>`;
    } else if (d.pull_overdue) {
        html = `<div class="mc-answer mc-late">Pull reports in Optomate first
            <span class="mc-answer-sub">Last pulled ${esc(mcDate(d.last_report_pull))}, ${esc(ago)}.</span></div>`;
    } else {
        html = `<div class="mc-answer">${now.n ? `${mcPlural(now.n, "claim")} to fix · ${mcMoney(now.amount)}` : "Nothing to fix"}
            <span class="mc-answer-sub">Reports pulled ${esc(mcDate(d.last_report_pull))}, ${esc(ago)}.</span></div>`;
    }
    const u = d.unreported_claims || {};
    const unrep = u.count
        ? `<p class="mc-unrep">${mcPlural(u.count, "claim")} lodged, no report yet (oldest ${mcPlural(u.oldest_days, "day")}).
            <span class="mc-small">Pull the reports in Optomate. Still missing after 2 weeks? Tell Mark.</span></p>`
        : "";
    return html + unrep;
}

/* 21 Oct 2026: Optomate vs the Hub. Red = act on it; amber = a reminder. One line per patient. */
const MC_LANE_WORD = { do_now: "Do now", waiting: "Waiting", written_off: "Written off", expired: "Expired",
    recovered: "Paid", mark: "Mark", review: "Mark" };
function mcCheckList(i) {
    return (i.checks || []).map((c) => `<span class="mc-check mc-check-${c.level === "red" ? "red" : "amber"}">${esc(mcText(c.text))}</span>`).join("");
}
function mcOptText(o) {
    return `Optomate: ${o.what} · ${mcDate(o.at)}${o.at.length > 10 ? " " + o.at.slice(11, 16) : ""} · login ${o.who || o.login}`;
}
function mcChecksHTML(d) {
    const rows = (d.items || []).filter((i) => (i.checks || []).length);
    const red = (i) => ((i.checks || []).some((c) => c.level === "red") ? 1 : 0);
    const left = (i) => (i.days_left === null || i.days_left === undefined ? 99999 : i.days_left);
    rows.sort((a, b) => (red(b) - red(a)) || (left(a) - left(b)));
    const err = d.optomate_error ? `<p class="mc-check-err">${esc(d.optomate_error)}</p>` : "";
    if (!rows.length) return err;
    const nRed = rows.filter(red).length;
    const nAmb = rows.length - nRed;
    const sum = [nRed ? `${nRed} red` : "", nAmb ? mcPlural(nAmb, "reminder") : ""].filter(Boolean).join(" · ");
    return `${err}<section class="mc-checks" id="mc-checks">
        <h2 class="mc-h2">Check these first <span class="mc-g-sum">${esc(sum)}</span></h2>
        <p class="mc-instr">Optomate and the Hub don't agree on these. Red: fix it in Optomate.</p>
        <div class="mc-scroll"><table class="mc-table mc-check-t">
        <thead><tr><th>Patient</th><th>Visit</th><th class="mc-num">Item</th><th>Check</th><th>List</th></tr></thead><tbody>
        ${rows.map((i) => `<tr>
            <td class="mc-pt"><strong>${esc(i.patient_label)}</strong></td>
            <td class="mc-date">${esc(mcDate(i.service_date))}</td>
            <td class="mc-num"><strong>${esc(i.item)}</strong></td>
            <td class="mc-check-cell">${mcCheckList(i)}${i.optomate ? `<span class="mc-opt">${esc(mcOptText(i.optomate))}</span>` : ""}</td>
            <td class="mc-small-cell">${esc(MC_LANE_WORD[i.action_group] || "")}</td></tr>`).join("")}
        </tbody></table></div></section>`;
}
/* Neutral wording, for Mark and Karen only (the server sends it to nobody else). */
function mcLoginNoteHTML(d) {
    const n = d.login_note;
    if (!n) return "";
    const login = n.login_name ? `${n.login} (${n.login_name})` : n.login;
    return `<p class="mc-login-note">${n.n} Medicare changes in the last ${n.days} days were saved under Optomate login ${esc(login)}
        while ${esc(n.hub_name)} was ticking this list. <span class="mc-small">Logging in as yourself keeps Optomate's record of who did what accurate.</span></p>`;
}

/* Tiles, zero ones hidden. Each one leads somewhere on the page. */
function mcChipsHTML(d) {
    const now = mcSum(d, ["do_now"]);
    const aw = mcAwaiting(d);
    const wait = mcSum(d, ["waiting"]);
    const chip = (cls, jump, big, small) =>
        `<a class="mc-chip ${cls}" href="#/medicare" data-jump="${jump}">
            <span class="mc-chip-amt">${esc(big)}</span>
            <span class="mc-chip-n">${esc(small)}</span></a>`;
    const markJump = "do_now";   /* one list: Mark's lines sit in their batch */
    const tiles = [
        now.n ? chip("mc-c-now", "do_now", `Do now · ${mcMoney(now.amount)}`, mcPlural(now.n, "claim")) : "",
        aw.n ? chip("mc-c-mark", markJump, `${aw.n} awaiting Mark`, aw.parts) : "",
        (d.checks || {}).red ? chip("mc-c-check", "checks", `${d.checks.red} to check`, "Optomate vs Hub") : "",
        wait.n ? chip("mc-c-wait", "waiting", `${wait.n} waiting for Medicare`, mcMoney(wait.amount)) : "",
    ].join("");
    return tiles ? `<div class="mc-chips">${tiles}</div>` : "";
}

function mcLeft(i) {
    if (i.days_left === null) return "";
    if (i.days_left < 0) return `${mcPlural(-i.days_left, "day")} ago`;
    return i.days_left === 0 ? "today" : `${mcPlural(i.days_left, "day")} left`;
}

/* Decisions are Mark's: a PIN button (disabled until his PIN is set). */
function mcPinBtn(status, label, quiet, d, note) {
    return `<button class="btn${quiet ? " btn-quiet" : ""} mc-btn" data-mc="${esc(status)}" data-pin="1"${
        note ? ` data-note="${esc(note)}"` : ""}${d.pin_set ? "" : " disabled"}>${esc(label)}</button>`;
}

function mcButtons(i, d) {
    const g = i.action_group;
    if (g === "recovered" || g === "review") return "";
    const st = i.status || {};
    const who = st.by ? `<span class="mc-who">${esc(st.by)} · ${esc(mcDate(st.at))}</span>` : "";
    if (g === "waiting" || g === "written_off") {
        return st.status ? `${who}<button class="btn btn-quiet mc-btn" data-mc="open">Undo</button>` : "";
    }
    if (g === "expired") return `<button class="btn btn-quiet mc-btn" data-mc="written_off">Written off</button>`;
    const writeOff = (i.code === "" && !i.item_change) || st.status === "not_eligible";
    const main = writeOff
        ? `<button class="btn mc-btn" data-mc="written_off">Written off</button>`
        : `<button class="btn mc-btn" data-mc="resubmitted" title="Press only after Optomate confirms the resubmission">Resubmitted</button>`;
    const off = g === "mark" ? `<button class="btn btn-quiet mc-btn" data-mc="written_off">Written off</button>` : "";
    let undo = "";
    if (d.is_mark && /^accepted_/.test(st.status || "")) undo = mcPinBtn("open", "Undo accept", true, d);
    if (d.is_mark && st.status === "not_eligible") undo = mcPinBtn("open", "Undo not eligible", true, d);
    return `${main}${off}${undo}`;
}

/* Codex #6 / #8: action first; service date + claim visible; code and detail behind
   "Details". Phone: patient + item, then deadline + amount, then action and button. */
function mcRowHTML(i, d) {
    const live = ["do_now", "mark", "review"].includes(i.action_group);
    const urgent = live && mcUrgent(i);
    const item = i.item_change ? `${esc(i.item)} → ${esc(i.item_change)}` : esc(i.item);
    const details = [
        i.code ? `Medicare code ${esc(i.code)}: ${esc(i.meaning)}` : esc(i.meaning),
        i.fact ? esc(mcText(i.fact)) : "",
    ].filter(Boolean);
    const cls = [urgent ? "mc-urgent" : "", i.action_group === "expired" ? "mc-expired" : ""].filter(Boolean).join(" ");
    return `<tr class="${cls}" data-key="${esc(i.key)}">
        <td class="mc-pt"><strong>${esc(i.patient_label)}</strong></td>
        <td class="mc-num mc-item"><strong>${item}</strong></td>
        <td class="mc-date"><strong>${esc(mcDate(i.deadline)) || "—"}</strong>
            <span class="mc-small${urgent ? " mc-red" : ""}">${esc(mcLeft(i))}</span></td>
        <td class="mc-num mc-amt">${mcMoney(i.amount)}</td>
        <td class="mc-todo"><span class="mc-step">${esc(mcText(i.steps))}</span>
            ${i.claim_note ? `<span class="mc-note">Claim note: “${esc(i.claim_note)}”</span>` : ""}
            ${i.flag ? `<span class="mc-flag">${esc(mcText(i.flag))}</span>` : ""}
            ${mcCheckList(i)}
            ${i.optomate ? `<span class="mc-opt">${esc(mcOptText(i.optomate))}</span>` : ""}
            <span class="mc-small">Seen ${esc(mcDate(i.service_date))} · Claim ${esc(i.claim)}</span>
            ${details.length ? `<details class="mc-more"><summary>Details</summary>${details.map((x) => `<span class="mc-small">${x}</span>`).join("")}</details>` : ""}</td>
        <td class="mc-act">${mcButtons(i, d)}</td>
    </tr>`;
}

function mcTableHTML(rows, d) {
    return `<div class="mc-scroll"><table class="mc-table">
        <thead><tr><th>Patient</th><th class="mc-num">Item</th><th>Resubmit by</th>
        <th class="mc-num">$</th><th>What to do</th><th></th></tr></thead>
        <tbody>${rows.map((i) => mcRowHTML(i, d)).join("")}</tbody></table></div>`;
}

function mcFoldedHTML(g, d) {
    const rows = (d.items || []).filter((i) => i.action_group === g.id);
    if (!rows.length) return "";
    const s = (d.summary || {})[g.id] || { n: rows.length, amount: 0 };
    return `<details class="mc-group mc-g-${g.id}" id="mc-${g.id}">
        <summary><span class="mc-g-title">${esc(g.title)}</span>
        <span class="mc-g-sum">${mcPlural(s.n, "item")} · ${mcMoney(s.amount)}</span></summary>
        ${g.note ? `<p class="mc-g-note">${esc(g.note)}</p>` : ""}${mcTableHTML(rows, d)}</details>`;
}

/* Karen's worklist, grouped by claim batch (Mark, 13 Oct 2026: "the biggest barrier ... is
   to know what to change the item into"). Matches her Optomate path: Adjust Batch -> claim
   number -> line -> Change MBS Code. Oldest batch first; one tick per line (= Resubmitted,
   or Written off for a write-off line, with the same confirm as before). Printable. */
const MC_WRITE_OFF_CONFIRM = "Have you written this off in Optomate?\n\nIt moves to Written off.";

/* ONE list, grouped by claim batch (Mark, 13 Oct 2026). OPTION C: "find out yourself from the
   consult notes and give suggestions to Karen. If there's nothing, build it as a 10918." No
   approval step and no PIN: every line carries a suggested item (or write off) and a <=6-word
   cue; Karen may pick another allowed item from the dropdown, then ticks once Optomate confirms.
   Each tick records suggested vs used, who and when (agent log). Matches her Optomate path:
   Adjust Batch -> claim number -> line -> Change MBS Code. Oldest batch first. */
function mcItemName(to) { return to === "write_off" ? "Write off" : to === "same" ? "same" : to; }

function mcBatches(rows) {
    const by = new Map();
    rows.forEach((i) => {
        const k = i.claim || "-";
        if (!by.has(k)) by.set(k, { claim: k, date: i.claim_date || "", first: i.service_date, rows: [] });
        const b = by.get(k);
        b.rows.push(i);
        if (i.service_date < b.first) b.first = i.service_date;
        if (!b.date && i.claim_date) b.date = i.claim_date;
    });
    const list = [...by.values()];
    list.forEach((b) => b.rows.sort((a, c) => (a.service_date < c.service_date ? -1 : a.service_date > c.service_date ? 1 : 0)));
    return list.sort((a, c) => ((a.date || a.first) < (c.date || c.first) ? -1 : (a.date || a.first) > (c.date || c.first) ? 1 : a.claim < c.claim ? -1 : 1));
}

function mcNoteFor(f, to) { return ((f || {}).notes || {})[to] || ""; }

function mcRowHTMLOne(i, d) {
    const f = i.fix || { to: "same", why: "", options: ["same"], notes: {} };
    const opts = f.options || [f.to];
    const urgent = mcUrgent(i);
    const pick = opts.length > 1
        ? `<select class="mc-to-pick${f.to === "write_off" ? " mc-to-off" : ""}" aria-label="Change ${esc(i.item)} to">${opts.map((o) =>
            `<option value="${esc(o)}"${o === f.to ? " selected" : ""}>${esc(mcItemName(o))}</option>`).join("")}</select>`
        : `<strong class="mc-to${f.to === "write_off" ? " mc-to-off" : ""}">${esc(mcItemName(f.to))}</strong>`;
    const note = mcNoteFor(f, f.to) || i.claim_note;
    const st = (i.status || {}).status || "";
    const undo = d.is_mark && (/^accepted_/.test(st) || st === "not_eligible")
        ? `<span class="mc-undo-one">${mcPinBtn("open", "Undo Mark's approval", true, d)}</span>` : "";
    const more = [
        esc(mcText(i.steps)),
        i.flag ? `<span class="mc-red">${esc(mcText(i.flag))}</span>` : "",
        `Resubmit by ${esc(mcDate(i.deadline)) || "—"}${mcLeft(i) ? ` (${esc(mcLeft(i))})` : ""}`,
        i.code ? `Medicare code ${esc(i.code)}: ${esc(i.meaning)}` : esc(i.meaning),
        i.fact ? esc(mcText(i.fact)) : "",
    ].filter(Boolean);
    return `<tr class="mc-row${urgent ? " mc-urgent" : ""}" data-key="${esc(i.key)}" data-label="${esc(i.patient_label)}" data-to="${esc(f.to)}">
        <td class="mc-tick"><input type="checkbox" class="mc-bt-tick" aria-label="Done: ${esc(i.patient_label)}"></td>
        <td class="mc-pt"><strong>${esc(i.patient_label)}</strong></td>
        <td class="mc-date">${esc(mcDate(i.service_date))}</td>
        <td class="mc-chg"><span class="mc-from">${esc(i.item)}</span> → ${pick}
            <span class="mc-small mc-cn"${note ? "" : " hidden"}>Note: “<span class="mc-cn-text">${esc(note)}</span>”</span></td>
        <td class="mc-num">${mcMoney(i.amount)}</td>
        <td class="mc-why">${esc(mcText(f.why))}
            <span class="mc-left${urgent ? " mc-red" : ""}">${esc(mcLeft(i))}</span>${mcCheckList(i)}
            <details class="mc-fold"><summary aria-label="Details">▸</summary>${more.map((x) => `<span class="mc-small">${x}</span>`).join("")}${undo}</details></td>
    </tr>`;
}

function mcDoNowHTML(d) {
    const rows = (d.items || []).filter((i) => i.action_group === "do_now");
    const batches = mcBatches(rows);
    const amt = rows.reduce((a, i) => a + (i.amount || 0), 0);
    const body = batches.map((b) => {
        const total = b.rows.reduce((a, i) => a + (i.amount || 0), 0);
        return `<tbody class="mc-bt-group" data-claim="${esc(b.claim)}">
            <tr class="mc-bt-head"><th colspan="6"><span class="mc-bt-claim">${esc(b.claim)}</span>
                <span class="mc-bt-meta">${b.date ? `Claimed ${esc(mcDate(b.date))} · ` : ""}${mcPlural(b.rows.length, "line")} · ${mcMoney(total)}</span>
                ${b.rows.length > 1 ? `<span class="mc-bt-btns"><button class="btn btn-quiet mc-btn mc-bt-all" type="button">Tick all in ${esc(b.claim)}</button></span>` : ""}</th></tr>
            ${b.rows.map((i) => mcRowHTMLOne(i, d)).join("")}</tbody>`;
    }).join("");
    return `<section class="mc-now mc-batch" id="mc-do_now">
        <div class="mc-bt-top"><h2 class="mc-h2">Fix in Optomate, by batch
            <span class="mc-g-sum">${batches.length} ${batches.length === 1 ? "batch" : "batches"} · ${mcPlural(rows.length, "line")} · ${mcMoney(amt)}</span></h2>
            ${rows.length ? `<button class="btn btn-quiet mc-btn" id="mc-print" type="button">Print</button>` : ""}</div>
        <p class="mc-instr">Adjust Batch → claim number → line → Change MBS Code. Change the item if you need to, then tick when Optomate confirms.</p>
        <p class="mc-print-only">Medicare fixes by batch · printed ${esc(mcDate(new Date().toISOString().slice(0, 10)))}</p>
        ${rows.length ? `<div class="mc-scroll"><table class="mc-table mc-bt">
            <thead><tr><th class="mc-tick">Done</th><th>Patient</th><th>Visit</th><th>Item → Change to</th>
            <th class="mc-num">$</th><th>Why</th></tr></thead>${body}</table></div>`
            : `<div class="empty-panel">Nothing to do. All clear.</div>`}
    </section>`;
}

/* Codex #7 / #9: one action line per patient, the earlier item/date underneath; and say
   so when today's check couldn't run, rather than hiding the box. */
function mcTodayHTML(d) {
    if (d.today_error) {
        return `<section class="mc-today" id="mc-today">
            <h2 class="mc-h2">Today: check before billing</h2>
            <p class="mc-today-err">Today's billing checks unavailable - check in Optomate</p>
        </section>`;
    }
    const rows = d.today || [];
    if (!rows.length) return "";
    return `<section class="mc-today" id="mc-today">
        <h2 class="mc-h2">Today: check before billing</h2>
        <div class="mc-scroll"><table class="mc-table mc-today-t"><tbody>
        ${rows.map((t) => `<tr><td class="mc-date"><strong>${esc(t.time)}</strong></td>
            <td class="mc-pt"><strong>${esc(t.patient_label)}</strong></td>
            <td class="mc-tcheck">${t.lines.map((l) => `<span class="mc-tline">${esc(l.text)}</span>${l.sub ? `<span class="mc-small">${esc(l.sub)}</span>` : ""}`).join("")}</td></tr>`).join("")}
        </tbody></table></div>
        <p class="mc-g-note">Our own claims only. A visit elsewhere can still use the limit.</p>
    </section>`;
}

/* Mark's PIN for Accept / Not eligible / undoing either. Not a login: one 4-digit box.
   send(pin) -> true (saved) or an error message to show in the box. */
function mcAskPin(title, send) {
    return new Promise((resolve) => {
        let dlg = document.getElementById("mc-pin");
        if (!dlg) {
            dlg = document.createElement("dialog");
            dlg.id = "mc-pin";
            dlg.className = "mc-pin";
            document.body.appendChild(dlg);
        }
        dlg.innerHTML = `<form class="mc-pin-form">
            <p class="mc-pin-title">${esc(title)}</p>
            <label class="mc-pin-label">Mark's PIN
                <input class="mc-pin-input" type="password" inputmode="numeric" maxlength="4"
                    autocomplete="off"></label>
            <p class="mc-pin-err" aria-live="polite"></p>
            <div class="mc-pin-btns"><button type="submit" class="btn mc-btn">Confirm</button>
            <button type="button" class="btn btn-quiet mc-btn" data-cancel="1">Cancel</button></div></form>`;
        const input = dlg.querySelector("input");
        const err = dlg.querySelector(".mc-pin-err");
        const ok = dlg.querySelector("button[type=submit]");
        let settled = false;
        const finish = (v) => { if (settled) return; settled = true; if (dlg.open) dlg.close(); resolve(v); };
        dlg.querySelector("[data-cancel]").addEventListener("click", () => finish(false));
        dlg.addEventListener("cancel", () => finish(false), { once: true });
        dlg.querySelector("form").addEventListener("submit", async (ev) => {
            ev.preventDefault();
            const pin = input.value.trim();
            input.value = "";
            if (!/^\d{4}$/.test(pin)) { err.textContent = "Enter your 4-digit PIN."; input.focus(); return; }
            ok.disabled = true;
            err.textContent = "Saving…";
            const res = await send(pin);
            ok.disabled = false;
            if (res === true) finish(true);
            else { err.textContent = res; input.focus(); }
        });
        dlg.showModal();
        input.focus();
    });
}

async function renderMedicare() {
    const y = window.scrollY;
    const again = !!view.querySelector(".mc-page");
    const openNow = again ? [...view.querySelectorAll("details.mc-group")].filter((x) => x.open).map((x) => x.id) : null;
    if (!again) {
        view.innerHTML = `<div class="loading-panel">Reading the Medicare reports from Optomate…</div>`;
    }
    let d;
    try {
        d = await getJSON("/api/medicare");
    } catch (e) {
        view.innerHTML = errorPanel(e.message);
        return;
    }
    if (!d.connected) {
        view.innerHTML = `<a class="btn btn-quiet btn-back" href="#/">← Home</a>
            <div class="empty-panel">${esc(d.message || "Not connected.")}</div>`;
        return;
    }
    if (d.error) {
        view.innerHTML = `<a class="btn btn-quiet btn-back" href="#/">← Home</a>` + errorPanel(d.error);
        return;
    }
    view.innerHTML = `<div class="mc-page">
        <a class="btn btn-quiet btn-back" href="#/">← Home</a>
        <h1 class="page-title">Medicare${d.fixture ? ` <span class="chip chip-amber">Test data, not real patients</span>` : ""}</h1>
        ${mcAnswerHTML(d)}
        ${mcLoginNoteHTML(d)}
        ${mcChipsHTML(d)}
        ${mcChecksHTML(d)}
        ${mcDoNowHTML(d)}
        ${mcTodayHTML(d)}
        ${MC_FOLDED.map((g) => mcFoldedHTML(g, d)).join("")}
        <p class="mc-foot">Read from Optomate ${esc(d.generated_at)}. Red date: resubmit within a month. Status follows Optomate; Paid follows Medicare's report.</p>
    </div>`;
    if (openNow) {
        view.querySelectorAll("details.mc-group").forEach((x) => { x.open = openNow.includes(x.id); });
        window.scrollTo(0, y);
    }

    view.querySelectorAll("[data-jump]").forEach((a) => a.addEventListener("click", (ev) => {
        ev.preventDefault();
        const box = document.getElementById("mc-" + a.dataset.jump);
        if (box) { if (box.tagName === "DETAILS") box.open = true; box.scrollIntoView({ behavior: "smooth", block: "start" }); }
    }));
    view.querySelectorAll("[data-mc]").forEach((b) => b.addEventListener("click", async () => {
        if (!getStaff()) { alert("Pick your name at the top first."); return; }
        const status = b.dataset.mc;
        const holder = b.closest("[data-key]");
        const body = { key: holder.dataset.key, status };
        if (b.dataset.pin) {
            const who = holder.dataset.label ? ` for ${holder.dataset.label}` : "";
            const label = b.textContent.trim();
            const title = status === "not_eligible" ? `Not eligible${who}? Karen then writes it off in Optomate.`
                : status === "open" ? `${label}?`
                : `${label}${who}? Karen then changes the item and resubmits.`;
            if (b.dataset.note) body.claim_note = b.dataset.note;
            const saved = await mcAskPin(title, async (pin) => {
                try {
                    await postJSON("/api/medicare/mark", Object.assign({}, body, { pin }));
                    return true;
                } catch (e) {
                    return e.message;
                }
            });
            if (saved) renderMedicare();
            return;
        }
        if (status === "written_off" &&
            !confirm("Have you written this off in Optomate?\n\nIt moves to Written off.")) return;
        /* Mark, 11 Oct 2026: the likeliest slip is ticking before the resubmission went through. */
        if (status === "resubmitted" && !confirm(MC_RESUBMIT_CONFIRM)) return;
        holder.querySelectorAll("button").forEach((x) => { x.disabled = true; });
        b.textContent = "Saving…";
        try {
            await postJSON("/api/medicare/mark", body);
        } catch (e) {
            alert(e.message);
        }
        renderMedicare();
    }));
    mcBindList(d);
}

/* The list: change the item, tick one line or a whole batch, Print. Option C: no PIN. */
function mcBindList(d) {
    const box = document.getElementById("mc-do_now");
    if (!box) return;
    const fixes = Object.fromEntries((d.items || []).map((i) => [i.key, i.fix || {}]));
    const chosen = (r) => { const s = r.querySelector(".mc-to-pick"); return s ? s.value : r.dataset.to; };
    const statusOf = (to) => (to === "write_off" ? "written_off" : "resubmitted");
    const what = (to) => (to === "write_off" ? "written off" : to === "same" ? "resubmitted" : `changed to ${to} and resubmitted`);
    box.querySelectorAll("tr.mc-row").forEach((r) => {
        const s = r.querySelector(".mc-to-pick");
        if (!s) return;
        s.addEventListener("change", () => {
            r.classList.toggle("mc-changed", s.value !== r.dataset.to);
            s.classList.toggle("mc-to-off", s.value === "write_off");
            const notes = ((fixes[r.dataset.key]) || {}).notes || {};
            const cn = r.querySelector(".mc-cn");
            cn.hidden = !notes[s.value];
            cn.querySelector(".mc-cn-text").textContent = notes[s.value] || "";
        });
    });
    const send = async (rows) => {
        try {
            await postJSON("/api/medicare/tick", { lines: rows.map((r) => ({ key: r.dataset.key, to: chosen(r) })) });
        } catch (e) { alert(e.message); }
        renderMedicare();
    };
    box.querySelectorAll(".mc-bt-tick").forEach((t) => t.addEventListener("change", async () => {
        const row = t.closest("tr");
        if (!t.checked) return;
        if (!getStaff()) { t.checked = false; alert("Pick your name at the top first."); return; }
        const to = chosen(row);
        const msg = statusOf(to) === "written_off" ? MC_WRITE_OFF_CONFIRM
            : `${MC_RESUBMIT_CONFIRM}\n\n${row.dataset.label}: ${what(to)}.`;
        if (!confirm(msg)) { t.checked = false; return; }
        t.disabled = true;
        await send([row]);
    }));
    box.querySelectorAll(".mc-bt-all").forEach((b) => b.addEventListener("click", async () => {
        if (!getStaff()) { alert("Pick your name at the top first."); return; }
        const group = b.closest("tbody");
        const rows = [...group.querySelectorAll("tr.mc-row")];
        const lines = rows.map((r) => `${r.dataset.label}: ${what(chosen(r))}`).join("\n");
        if (!confirm(`Tick all ${rows.length} in ${group.dataset.claim}?\n\n${lines}\n\nPress OK only after Optomate shows the claim was sent (and write-offs are done).`)) return;
        b.disabled = true;
        b.textContent = "Saving…";
        await send(rows);
    }));
    const pr = document.getElementById("mc-print");
    if (pr) pr.addEventListener("click", () => {
        document.body.classList.add("mc-print-batch");
        const done = () => { document.body.classList.remove("mc-print-batch"); window.removeEventListener("afterprint", done); };
        window.addEventListener("afterprint", done);
        window.print();
    });
}

/* --- Send guide (email approved guides from info@) ----------------------------------- */
/* Pick a patient, tick guides, press Send. The panel on the same screen shows exactly
   what will happen; there is no confirm box (Mark, 1 Nov 2026). Nothing about the
   patient is kept in the browser: no storage, no names in a URL, searches in a POST
   body. Each Send carries a one-off key so a double click makes ONE email. */

const sg = { patient: null, guides: new Set(), key: "", seq: 0, live: false, busy: false };

function sgNewKey() {
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);              // works on plain-http LAN pages too
    sg.key = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

function sgReset() {
    sg.patient = null;
    sg.guides = new Set();
    sgNewKey();
}

function sgSendLabel() {
    return sg.live ? "Send email" : "Make draft in info@";
}

function renderSendGuide() {
    sgReset();
    view.innerHTML = `
        <a class="btn btn-quiet btn-back" href="#/">← Home</a>
        <div id="sg-banner"></div>
        <h1 class="page-title">Send guide</h1>
        <p class="page-sub">Pick the patient, tick the guides, press Send. One email from info@.</p>
        <div id="sg-note"></div>
        <div class="sg-grid">
            <div>
                <div class="card">
                    <h2>1 · Patient</h2>
                    <form id="sg-find" class="ci-find">
                        <input id="sg-q" type="text" autocomplete="off" spellcheck="false"
                               placeholder="Surname and first name" aria-label="Find a patient: surname and first name">
                        <button class="btn" type="submit">Find</button>
                    </form>
                    <div id="sg-found"></div>
                    <h3 class="sg-h3">Today</h3>
                    <div id="sg-today"><div class="ci-muted">Getting today's appointments…</div></div>
                </div>
            </div>
            <div>
                <div class="card">
                    <h2>2 · Guides</h2>
                    <div id="sg-guides"><div class="ci-muted">Loading…</div></div>
                </div>
                <div class="card sg-review-card">
                    <h2>3 · Check, then send</h2>
                    <div id="sg-review"></div>
                    <button class="btn sg-send" id="sg-send" disabled>${esc(sgSendLabel())}</button>
                    <div id="sg-send-msg" class="sg-send-msg"></div>
                </div>
            </div>
        </div>`;
    sgReview();
    sgLoadSetup();
    sgLoadToday();

    const found = document.getElementById("sg-found");
    document.getElementById("sg-find").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        found.innerHTML = `<div class="ci-muted">Searching…</div>`;
        const r = await ciCall("/api/sendguide/search", { q: document.getElementById("sg-q").value });
        if (ciLocked(r)) { ciUnlockPanel(r.data, renderSendGuide, "Send guide"); return; }
        if (r.status !== 200 || r.data.error) {
            found.innerHTML = `<div class="ci-muted">${esc(r.data.error || "Search didn't work.")}</div>`;
            return;
        }
        const ps = r.data.patients || [];
        found.innerHTML = ps.length ? `<table class="ci-table">
            <thead><tr><th>Patient</th><th>Born</th><th></th></tr></thead>
            <tbody>${ps.map((p) => `<tr>
                <td><strong>${esc(p.surname)}</strong>, ${esc(p.given)}</td>
                <td class="ci-num">${esc(p.dob)}</td>
                <td><button class="btn" data-pick="${esc(p.id)}" data-name="${esc(p.given + " " + p.surname)}">Pick</button></td></tr>`).join("")}
            </tbody></table>
            ${r.data.more ? `<div class="ci-more">More matches - type more of the name</div>` : ""}`
            : `<div class="ci-muted">Nobody found. Check the spelling.</div>`;
        sgWirePicks(found);
    });
    document.getElementById("sg-send").addEventListener("click", sgSend);
}

async function sgLoadSetup() {
    const r = await ciCall("/api/sendguide/setup");
    if (ciLocked(r)) { ciUnlockPanel(r.data, renderSendGuide, "Send guide"); return; }
    const d = r.data || {};
    sg.live = !!d.live;
    document.getElementById("sg-banner").innerHTML = sg.live ? "" :
        `<div class="ci-banner">Draft mode - Send makes a draft in info@, nothing is emailed${
            d.fixture ? ` <span class="ci-banner-sub">· fake ZZTEST patients</span>` : ""}</div>`;
    document.getElementById("sg-send").textContent = sgSendLabel();
    const box = document.getElementById("sg-guides");
    const gs = d.guides || [];
    if (!gs.length) { box.innerHTML = `<div class="ci-muted">No approved guides yet. Ask Mark.</div>`; return; }
    // One box per program (Mark 9 Dec 2026: "each of these types grouped and in its own little
    // box"). The box comes from the manifest's "family", in the order a family first appears, so a
    // new program (Atropine, MiSight ...) shows up as a new box from the manifest alone. Inside a
    // box: one row per guide, the stage first, then the English and Chinese copies side by side.
    // A translation shares its English guide's row ("orthok-program-zh" beside "orthok-program").
    const SG_LANG_WORD = { en: "English", zh: "中文", ko: "한국어" };
    const SG_STAGE_ORDER = ["Deciding", "Collecting", "General", "Instructions"];
    const langs = [...new Set(gs.map((g) => g.language))].sort((a, b) => (a === "en" ? -1 : b === "en" ? 1 : a.localeCompare(b)));
    const langWord = (l) => SG_LANG_WORD[l] || (gs.find((g) => g.language === l) || {}).language_name || l;
    const stageRank = (st) => { const i = SG_STAGE_ORDER.indexOf(st); return i < 0 ? SG_STAGE_ORDER.length : i; };
    const families = [];
    gs.forEach((g) => {
        const name = g.family || "Other guides";
        let fam = families.find((f) => f.name === name);
        if (!fam) { fam = { name, rows: [] }; families.push(fam); }
        const key = (g.print_only ? "p:" : "s:") + (g.pair || g.id);
        let row = fam.rows.find((r) => r.key === key);
        if (!row) { row = { key, print_only: g.print_only, by: {}, pos: fam.rows.length }; fam.rows.push(row); }
        row.by[g.language] = g;
    });
    // The row's name: the English title, else the translation's title without "(Chinese)".
    const rowTitle = (r) => r.by.en ? r.by.en.title
        : Object.values(r.by)[0].title.replace(/\s*\([^)]*\)$/, "");
    const rowStage = (r) => (r.by.en || Object.values(r.by)[0]).stage;
    // Send cells keep their tick box; "Print" is a separate link OUTSIDE the label so it never
    // toggles the box. Print-only items have no box at all (never emailed).
    const sgPrintLink = (g) => g.can_print
        ? `<a class="sg-print" href="/api/sendguide/print/${encodeURIComponent(g.id)}" target="_blank" rel="noopener"
              aria-label="Print ${esc(g.title)}">Print</a>` : "";
    const sgCell = (r, l) => {
        const g = r.by[l];
        if (!g) return `<div class="sg-cell sg-cell-none">No ${esc(langWord(l))}</div>`;
        const pick = g.print_only
            ? `<span class="sg-pick sg-pick-print${g.can_print ? "" : " sg-pick-off"}">${esc(langWord(l))}</span>`
            : `<label class="sg-pick${g.ok ? "" : " sg-pick-off"}">
                   <input type="checkbox" value="${esc(g.id)}"${g.ok ? "" : " disabled"} aria-label="${esc(g.title)}">
                   <span>${esc(langWord(l))}</span>
               </label>`;
        return `<div class="sg-cell">${pick}${sgPrintLink(g)}</div>`;
    };
    const sgRow = (r) => {
        const problems = Object.values(r.by).filter((g) => (g.print_only ? !g.can_print : !g.ok) && g.problem)
            .map((g) => `<div class="sg-problem">${esc(langWord(g.language))}: ${esc(g.problem)}</div>`).join("");
        return `<div class="sg-row" style="--sg-langs:${langs.length}">
            <div class="sg-row-name">${r.print_only
                ? `<span class="sg-row-stage">${esc(rowTitle(r))}</span>`
                : `<span class="sg-row-stage">${esc(rowStage(r))}</span><span class="sg-row-title">${esc(rowTitle(r))}</span>`}</div>
            ${langs.map((l) => sgCell(r, l)).join("")}
            ${problems}
        </div>`;
    };
    const byStage = (a, b) => stageRank(rowStage(a)) - stageRank(rowStage(b)) || a.pos - b.pos;
    box.innerHTML = `<div class="sg-fams">${families.map((f) => {
        const send = f.rows.filter((r) => !r.print_only).sort(byStage);
        const print = f.rows.filter((r) => r.print_only).sort(byStage);
        return `<section class="sg-fam" aria-label="${esc(f.name)} guides">
            <h3 class="sg-fam-name">${esc(f.name)}</h3>
            ${send.map(sgRow).join("")}
            ${print.length ? `<div class="sg-fam-sub">Print only - never emailed</div>${print.map(sgRow).join("")}` : ""}
        </section>`;
    }).join("")}</div>`;
    box.querySelectorAll("input[type=checkbox]").forEach((c) => c.addEventListener("change", () => {
        if (c.checked) sg.guides.add(c.value); else sg.guides.delete(c.value);
        sgNewKey();
        sgReview();
    }));
}

async function sgLoadToday() {
    const box = document.getElementById("sg-today");
    const r = await ciCall("/api/sendguide/today");
    if (ciLocked(r)) return;
    const d = r.data || {};
    if (d.connected === false || d.error) {
        box.innerHTML = `<div class="ci-muted">${esc(d.message || d.error)}</div>`;
        return;
    }
    const rows = d.appointments || [];
    box.innerHTML = rows.length ? `<table class="ci-table"><tbody>${rows.map((a) => `<tr>
        <td class="ci-num"><strong>${esc(a.time)}</strong></td><td>${esc(a.name)}</td>
        <td><button class="btn btn-quiet ci-small" data-pick="${esc(a.patient_id)}" data-name="${esc(a.name)}">Pick</button></td></tr>`).join("")}
        </tbody></table>` : `<div class="ci-muted">No appointments today.</div>`;
    sgWirePicks(box);
}

function sgWirePicks(root) {
    root.querySelectorAll("[data-pick]").forEach((b) => b.addEventListener("click", () => {
        sg.patient = { id: Number(b.dataset.pick), name: b.dataset.name };
        sgNewKey();
        document.getElementById("sg-note").innerHTML = "";
        sgReview();
        document.querySelector(".sg-review-card").scrollIntoView({ behavior: "smooth", block: "nearest" });
    }));
}

function sgRow(label, html) {
    return `<tr><th scope="row">${esc(label)}</th><td>${html}</td></tr>`;
}

async function sgReview() {
    const box = document.getElementById("sg-review");
    const btn = document.getElementById("sg-send");
    if (!box) return;
    btn.disabled = true;
    const ids = Array.from(sg.guides);
    if (!sg.patient) {
        box.innerHTML = `<div class="ci-muted sg-empty">Pick a patient${ids.length ? "" : " and tick a guide"}.</div>`;
        return;
    }
    const seq = ++sg.seq;
    box.innerHTML = `<div class="ci-muted">Checking ${esc(sg.patient.name)} in Optomate…</div>`;
    const r = await ciCall("/api/sendguide/review", { patient_id: sg.patient.id, guide_ids: ids });
    if (seq !== sg.seq) return;                     // a newer pick replaced this one
    if (ciLocked(r)) { ciUnlockPanel(r.data, renderSendGuide, "Send guide"); return; }
    const d = r.data || {};
    if (r.status !== 200 || d.error) { box.innerHTML = errorPanel(d.error || "Couldn't check the patient."); return; }
    const p = d.patient || {};
    const guides = d.guides || [];
    box.innerHTML = `<table class="sg-panel"><tbody>
        ${sgRow("Patient", `<strong class="sg-big">${esc(p.name)}</strong><div class="sg-sub">Born ${esc(p.dob || "not recorded")}${p.age != null ? ` · age ${esc(p.age)}` : ""}</div>`)}
        ${sgRow("Email to", d.to && d.to.email
            ? `<strong class="sg-big sg-email">${esc(d.to.email)}</strong><div><span class="sg-chip${p.minor ? " sg-chip-parent" : ""}">${esc(d.to.label)}</span></div>`
            : `<span class="sg-none">No email to send to</span>`)}
        ${sgRow("Guides", guides.length
            ? `<ul class="sg-list">${guides.map((g) => `<li>${esc(g.title)}${g.language && g.language !== "en" ? ` <strong>(${esc(g.language_name)})</strong>` : ""}${g.version ? ` <span class="sg-sub">· ${esc(g.version)}</span>` : ""}</li>`).join("")}</ul>`
            : `<span class="sg-none">Tick at least one guide</span>`)}
        </tbody></table>
        ${(d.repeats || []).length ? `<div class="sg-warn"><strong>Already sent in the last 30 days:</strong>
            <ul class="sg-list">${d.repeats.map((x) => `<li>${esc(x.title)} - ${esc(x.when)}${
                x.outcome === "draft" ? " (draft)" : x.outcome === "unknown" ? " (not sure it went)" : ""}</li>`).join("")}</ul>
            Only send again if they asked for it.</div>` : ""}
        ${(d.blocks || []).length ? `<div class="sg-block"><strong>Can't send:</strong>
            <ul class="sg-list">${d.blocks.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}`;
    btn.disabled = !d.can_send;
    if (d.live !== undefined) { sg.live = !!d.live; btn.textContent = sgSendLabel(); }
}

async function sgSend() {
    const btn = document.getElementById("sg-send");
    const msg = document.getElementById("sg-send-msg");
    if (sg.busy || !sg.patient || !sg.guides.size) return;
    sg.busy = true;
    btn.disabled = true;
    msg.innerHTML = `<div class="ci-muted">${sg.live ? "Sending…" : "Making the draft…"}</div>`;
    let r;
    try {
        r = await ciCall("/api/sendguide/send", {
            idempotency_key: sg.key, patient_id: sg.patient.id, guide_ids: Array.from(sg.guides) });
    } catch (e) {
        // Same key on purpose: pressing Send again returns the first result, never a second email.
        msg.innerHTML = errorPanel("The Hub didn't answer. Press the button again - it won't send twice.");
        sg.busy = false; btn.disabled = false;
        return;
    }
    sg.busy = false;
    if (ciLocked(r)) { ciUnlockPanel(r.data, renderSendGuide, "Send guide"); return; }
    const d = r.data || {};
    if (d.ok) {
        const who = sg.patient.name;
        renderSendGuide();              // clears the patient and the ticks
        document.getElementById("sg-note").innerHTML =
            `<div class="sg-done"><strong>${esc(who)}:</strong> ${esc(d.message)}</div>`;
        return;
    }
    msg.innerHTML = errorPanel(d.error || d.message || "That didn't go through.");
    if (d.outcome) sgNewKey();          // a final answer: the next press is a new, deliberate send
    if (d.review) sgReview(); else btn.disabled = false;
}

/* --- Lens options (click a patient, see the lenses for their saved Rx) ---------------- */
/* Mark, 3 Nov 2026. The last three patients whose spectacle Rx was saved today, plus a
   name search. Pick one: their SAVED spectacle Rx (Optomate SPECTACLE_RX) runs through the
   Lens Finder for every lens type it can make; the type written on the Rx leads. Nothing
   about the patient is kept in the browser and names never go in a URL. */

const lo = { seq: 0, data: null, rx: 0, tab: "", pid: 0, chat: null, chatSession: null, frame: null };

function renderLensOptions() {
    lo.data = null; lo.rx = 0; lo.tab = ""; lo.chatSession = null; lo.frame = null;
    view.innerHTML = `<div class="lens-page lo-page">
        <a class="btn btn-quiet btn-back" href="#/">← Home</a>
        <h1 class="page-title">Lens options</h1>
        <p class="page-sub">Pick the patient. Their saved Rx shows the lenses to offer.</p>
        <div class="card lo-pick">
            <h2 class="lo-h2">Rx saved today</h2>
            <div id="lo-recent"><div class="ci-muted">Getting today's Rx…</div></div>
            <form id="lo-find" class="ci-find lo-find">
                <input id="lo-q" type="text" autocomplete="off" spellcheck="false"
                       placeholder="Or search: surname and first name" aria-label="Find a patient: surname and first name">
                <button class="btn" type="submit">Find</button>
            </form>
            <div id="lo-found"></div>
        </div>
        <div id="lo-typed-box"></div>
        <div id="lo-result"></div>
    </div>`;
    loLoadRecent();
    document.getElementById("lo-find").addEventListener("submit", loSearch);
    loChatStatus();
}

async function loChatStatus() {
    const r = await ciCall("/api/assistant/status");
    lo.chat = r.status === 200 ? r.data : null;
    const box = document.getElementById("lo-typed-box");
    if (!box) return;
    box.innerHTML = cmpTypedCard();
    cmpWire(box);
    if (lo.data) loDraw();
}

async function loLoadRecent() {
    const box = document.getElementById("lo-recent");
    const r = await ciCall("/api/lensoptions/recent");
    if (ciLocked(r)) { ciUnlockPanel(r.data, renderLensOptions, "Lens options"); return; }
    const d = r.data || {};
    if (d.error) { box.innerHTML = `<div class="ci-muted">${esc(d.error)}</div>`; return; }
    const ps = d.patients || [];
    const dayNote = d.test_day ? `<div class="lo-sub">Test copy: showing ${esc(d.date)}, not today</div>` : "";
    box.innerHTML = (ps.length ? `<div class="lo-recent">${ps.map((p) => `
        <button class="lo-person" type="button" data-pick="${esc(p.id)}">
            <span class="lo-person-name">${esc(p.name)}</span>
            <span class="lo-person-time">saved ${esc(p.saved)}</span>
        </button>`).join("")}</div>` : `<div class="ci-muted">No spectacle Rx saved today yet.</div>`)
        + (d.fixture ? `<div class="lo-sub">Fake ZZTEST patients</div>` : "") + dayNote;
    loWirePicks(box);
}

async function loSearch(ev) {
    ev.preventDefault();
    const found = document.getElementById("lo-found");
    found.innerHTML = `<div class="ci-muted">Searching…</div>`;
    const r = await ciCall("/api/lensoptions/search", { q: document.getElementById("lo-q").value });
    if (ciLocked(r)) { ciUnlockPanel(r.data, renderLensOptions, "Lens options"); return; }
    if (r.status !== 200 || r.data.error) {
        found.innerHTML = `<div class="ci-muted">${esc(r.data.error || "Search didn't work.")}</div>`;
        return;
    }
    const ps = r.data.patients || [];
    found.innerHTML = ps.length ? `<table class="ci-table lo-table">
        <thead><tr><th>Patient</th><th>Born</th><th>Last Rx</th><th></th></tr></thead>
        <tbody>${ps.map((p) => `<tr>
            <td><strong>${esc(p.name)}</strong></td>
            <td class="ci-num">${esc(p.dob)}</td>
            <td class="ci-num">${esc(p.last_rx)}</td>
            <td><button class="btn" type="button" data-pick="${esc(p.id)}">Show lenses</button></td></tr>`).join("")}
        </tbody></table>
        ${r.data.more ? `<div class="ci-more">More matches - type more of the name</div>` : ""}`
        : `<div class="ci-muted">Nobody with a saved spectacle Rx by that name. Check the spelling.</div>`;
    loWirePicks(found);
}

function loWirePicks(root) {
    root.querySelectorAll("[data-pick]").forEach((b) => b.addEventListener("click", () => loLoad(Number(b.dataset.pick))));
}

// The Rx exactly as saved: verbatim strings, one row per eye.
function loRxTable(rx) {
    const row = (label, e) => e ? `<tr>
        <th scope="row">${label}</th>
        <td>${esc(e.sph || "—")}</td><td>${esc(e.cyl || "")}</td><td>${esc(e.axis || "")}</td>
        <td>${esc(e.add || "")}</td><td>${esc(e.intadd || "")}</td><td>${esc(e.pd || "")}</td>
        <td>${esc(e.prism || "")}</td></tr>` : `<tr><th scope="row">${label}</th><td colspan="7" class="lo-sub">not on this Rx</td></tr>`;
    return `<table class="lo-rx"><thead><tr><th></th><th>Sphere</th><th>Cyl</th><th>Axis</th>
        <th>Add</th><th>Int add</th><th>PD</th><th>Prism</th></tr></thead>
        <tbody>${row("Right", rx.right)}${row("Left", rx.left)}</tbody></table>`;
}

function loMoney(v) { return v != null ? "$" + Number(v).toFixed(2) : "—"; }

function loLensName(l) {
    return `<b class="lbl-idx">${esc(l.index)}</b> <span class="lo-cat">${esc(l.category)}</span> ${esc(l.name)}`;
}

function loSupplier(s) {
    return /^zeiss$/i.test(s || "") ? ZEISS_LOGO : `<span class="lo-supword">${esc(s || "")}</span>`;
}

/* The options as a grid (Mark, 4 Nov 2026): one row per index, thinnest-last (1.50 down to 1.74),
   one column per supplier (Synchrony, ZEISS, then any other). In each cell stock comes before grind,
   then cheapest. Green = fits this frame, grey = made to order, red = stock blank too small. The
   suggested index is a quiet note on its row - an option, not a pick. */
const LO_SUPPLIER_ORDER = ["synchrony", "zeiss"];
function loGrid(list, rec) {
    const idx = [...new Set(list.map((o) => o.index))].sort((x, y) => parseFloat(x) - parseFloat(y));
    const sups = [...new Set(list.map((o) => o.supplier))].sort((x, y) => {
        const r = (s) => { const i = LO_SUPPLIER_ORDER.indexOf(String(s).toLowerCase()); return i < 0 ? 99 : i; };
        return r(x) - r(y) || String(x).localeCompare(String(y));
    });
    const rank = (o) => (o.fits === false ? 2 : o.type === "Stock" ? 0 : 1);
    const item = (o) => {
        const cls = o.fits === false ? "lo-it-nofit" : o.type === "Stock" ? "lo-it-stock" : "lo-it-grind";
        const fit = o.fits === false ? o.blank_line.replace(/\. .*$/, "")
            : o.type === "Stock" ? (o.blank_line || "Stock") : "Made to order";
        return `<div class="lo-it ${cls}"><div class="lo-it-top"><span class="lo-it-kind">${esc(o.type)}</span>
            <span class="lo-it-name">${esc(o.name.toLowerCase() === o.type.toLowerCase() ? o.category : o.name)}</span>
            <span class="lo-it-price">${o.sell != null ? loMoney(o.sell) : "—"}</span></div>
            <div class="lo-it-sub">${esc(fit)} · ${esc(coatShort(o.coating))} · cost ${loMoney(o.cost)}${o.code ? " · " + esc(o.code) : ""}</div></div>`;
    };
    const cell = (i, s) => {
        const xs = list.filter((o) => o.index === i && o.supplier === s)
            .sort((p, q) => rank(p) - rank(q) || (p.sell ?? 1e9) - (q.sell ?? 1e9));
        return xs.length ? xs.map(item).join("") : `<div class="lo-it-none">Not for this Rx</div>`;
    };
    return `<div class="lo-k lo-alt-head">Lenses for this Rx · per pair · <span class="lo-key"><span class="lo-it-stock">fits</span> <span class="lo-it-grind">made to order</span> <span class="lo-it-nofit">blank too small</span></span></div>
    <div class="table-scroll"><table class="lo-grid"><thead><tr><th>Index</th>${sups.map((s) => `<th>${loSupplier(s)}</th>`).join("")}</tr></thead>
    <tbody>${idx.map((i) => `<tr><th class="lo-grid-idx"><b class="lbl-idx">${esc(i)}</b>${rec && i === rec ? `<div class="lo-sugg">suggested for this power</div>` : ""}</th>
        ${sups.map((s) => `<td>${cell(i, s)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}

/* Mark, 4 Nov 2026: offer the options, don't push one. Every lens that covers the Rx, cheapest
   first; a lower index than the Lens Finder suggests is listed too, marked "thicker". */
function loAnswer(m) {
    if (m.unavailable) return `<div class="lo-unavail">${esc(m.unavailable)}</div>`;
    const a = m.answer;
    const opts = (a && a.options) || [];
    if (opts.length) {
        const rec = a.rec_index ? fmtIndex(a.rec_index) : "";
        // only lenses on our price sheet can be quoted; the rest fold away
        const priced = opts.filter((o) => o.sell != null);
        const unpriced = opts.filter((o) => o.sell == null);
        const table = (list) => `<div class="table-scroll"><table class="lo-alts lo-list"><thead><tr>
            <th>Lens</th><th>Supplier</th><th>Blank</th><th class="lo-num">Sells / pair</th><th class="lo-num">Cost / lens</th></tr></thead>
            <tbody>${list.map((o) => `<tr class="${o.fits === false ? "lo-row-nofit" : o.type === "Stock" ? "lo-row-stock" : "lo-row-grind"}">
                <td>${loLensName(o)}<div class="lo-sub">${esc(o.type)} · ${esc(coatShort(o.coating))}${o.code ? " · code " + esc(o.code) : ""}${o.thicker ? ` · <span class="lo-thick">thicker${rec ? " than " + esc(rec) : ""}</span>` : ""}</div></td>
                <td>${loSupplier(o.supplier)}</td>
                <td class="lo-blankcell">${esc(o.blank_line || (o.blank_mm != null ? fmtMM(o.blank_mm) : "to size"))}</td>
                <td class="lo-num lo-sell">${o.sell != null ? loMoney(o.sell) : `<span class="lo-u">not on price sheet</span>`}</td>
                <td class="lo-num">${loMoney(o.cost)}${o.basis === "deal" || o.basis === "promo" ? ` <span class="chip chip-basis chip-${esc(o.basis)}">${esc(o.basis)}</span>` : ""}</td></tr>`).join("")}</tbody></table></div>`;
        const main = priced.length ? priced : unpriced;
        return `${a.blank_note && !/leads/.test(a.blank_note) ? `<div class="lo-note">${esc(a.blank_note)}</div>` : ""}
        ${loGrid(main, rec)}
        ${priced.length && unpriced.length ? `<details class="lo-why"><summary>${unpriced.length} more not on our price sheet</summary>${table(unpriced)}</details>` : ""}
        <details class="lo-why"><summary>Lens Finder notes</summary><ul>${whyBullets(a.verdict)}</ul></details>`;
    }
    if (!a || !a.best) {
        return `<div class="lo-answer lo-none"><div class="lo-big">No lens we order covers this Rx</div>
            ${a ? `<details class="lo-why"><summary>Why</summary><ul>${whyBullets(a.verdict)}</ul></details>` : ""}</div>`;
    }
    const b = a.best;
    const stock = b.type === "Stock";
    const facts = [
        ["Sells", b.sell != null ? `${loMoney(b.sell)} <span class="lo-u">a pair</span>` : `<span class="lo-u">not on our price sheet</span>`],
        ["Cost", `${loMoney(b.cost)} <span class="lo-u">a lens</span>${b.basis === "deal" || b.basis === "promo" ? ` <span class="chip chip-basis chip-${esc(b.basis)}">${esc(b.basis)}</span>` : ""}`],
        [stock ? "Stock" : "Grind", stock ? (b.blank_mm != null ? `${esc(fmtMM(b.blank_mm))} blank` : "stock") : "made to order"],
    ];
    const warn = (b.warnings || []).concat(b.thicker ? ["One step thicker than ideal for this power"] : []);
    return `${a.blank_note ? `<div class="lo-note">${esc(a.blank_note)}</div>` : ""}
    <div class="lo-answer ${stock ? "lo-stock" : "lo-grind"}">
        <div class="lo-k">Best lens</div>
        <div class="lo-big">${loLensName(b)}</div>
        <div class="lo-supline">${loSupplier(b.supplier)} <span class="lo-sub">${esc(coatShort(b.coating))}${b.code ? " · code " + esc(b.code) : ""}</span></div>
        <div class="lo-facts">${facts.map(([k, v]) => `<div class="lo-fact"><div class="lo-k">${esc(k)}</div><div class="lo-v">${v}</div></div>`).join("")}</div>
        ${b.blank_line ? `<div class="lo-fitline">${esc(b.blank_line)}</div>` : ""}
        ${warn.length ? `<ul class="lo-warn">${warn.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}
    </div>
    ${(a.others || []).length ? `<div class="lo-k lo-alt-head">Other lenses, cheapest that fits first</div>
    <div class="table-scroll"><table class="lo-alts"><thead><tr>
        <th>Lens</th><th>Supplier</th><th>Blank</th><th class="lo-num">Cost / lens</th><th class="lo-num">Sells / pair</th></tr></thead>
        <tbody>${a.others.map((o) => `<tr class="${o.fits === false ? "lo-row-nofit" : o.type === "Stock" ? "lo-row-stock" : "lo-row-grind"}">
            <td>${loLensName(o)}<div class="lo-sub">${esc(o.type)} · ${esc(coatShort(o.coating))}${o.thicker ? " · thicker than ideal" : ""}</div></td>
            <td>${loSupplier(o.supplier)}</td>
            <td class="lo-blankcell">${esc(o.blank_line || (o.blank_mm != null ? fmtMM(o.blank_mm) : "to size"))}</td>
            <td class="lo-num">${loMoney(o.cost)}${o.dearer_by ? `<div class="lo-sub">${o.dearer_by > 0 ? "+" : "−"}${esc(loMoney(Math.abs(o.dearer_by)))}</div>` : ""}</td>
            <td class="lo-num">${loMoney(o.sell)}</td></tr>`).join("")}</tbody></table></div>
    ${a.more ? `<div class="lo-sub">${esc(a.more)} more in the Lens Finder</div>` : ""}` : ""}
    <details class="lo-why"><summary>Lens Finder notes</summary><ul>${whyBullets(a.verdict)}</ul></details>`;
}

async function loLoad(pid, frame) {
    const out = document.getElementById("lo-result");
    const seq = ++lo.seq;
    const keepTab = frame ? lo.tab : "";
    const keepRx = frame ? lo.rx : 0;
    out.innerHTML = `<div class="loading-panel">Reading the Rx and checking the lenses…</div>`;
    if (!frame) out.scrollIntoView({ behavior: "smooth", block: "start" });
    const body = { patient_id: pid };
    if (frame) body.frame = frame;
    const r = await ciCall("/api/lensoptions/rx", body);
    if (seq !== lo.seq) return;                    // a newer pick replaced this one
    if (ciLocked(r)) { ciUnlockPanel(r.data, renderLensOptions, "Lens options"); return; }
    const d = r.data || {};
    if (r.status !== 200 || d.error) { out.innerHTML = errorPanel(d.error || "Couldn't read the Rx."); return; }
    if (pid !== lo.pid) lo.chatSession = null;     // chat context never crosses patients
    lo.frame = frame || null;
    lo.data = d; lo.pid = pid; lo.rx = keepRx; lo.tab = keepTab;
    loDraw();
}

// Frame numbers for the blank estimate: filled from the last spectacle order when
// there is one, always editable. "Estimate" is said wherever the result shows.
function loFrameForm(f) {
    f = f || {};
    const v = (x) => (x != null ? esc(x) : "");
    const src = f.source === "order"
        ? `From the last spectacle order${f.order_date ? " (" + esc(f.order_date) + ")" : ""} - change it if the frame is new.`
        : f.source === "typed" ? "Typed in." : "No frame on file - type the frame's numbers (on the temple arm).";
    return `<form id="lo-frame" class="lo-frame">
        <div class="lo-k">Frame, for the blank size estimate</div>
        <div class="lo-frame-row">
            <label>Eye size (A)<input id="lo-a" inputmode="decimal" value="${v(f.a)}" placeholder="52"></label>
            <label>Bridge (DBL)<input id="lo-dbl" inputmode="decimal" value="${v(f.dbl)}" placeholder="18"></label>
            <label>Diagonal (ED), optional<input id="lo-ed" inputmode="decimal" value="${v(f.ed)}" placeholder="57"></label>
            <button class="btn" type="submit">Check blank</button>
        </div>
        <div class="lo-sub">${src}</div>
    </form>`;
}

function loBlank(b) {
    if (!b) return "";
    // Mark, 3 Nov 2026: the size needed AND the stock size to ask for.
    const stock = b.min_stock != null
        ? ` <span class="lo-k">Minimum</span> <strong>${esc(fmtMM(b.min_stock))} blank</strong>`
        : (b.stock_sizes && b.stock_sizes.length
            ? ` <span class="lo-sub">no stock blank big enough for this Rx: grind</span>` : "");
    return `<details class="lo-blankest"><summary><span class="lo-k">Needs</span>
        <strong>${esc(b.value)}mm</strong>${b.approx ? ` <span class="lo-sub">approximate</span>` : ""}${stock}
        <span class="lo-sub">· ${esc(b.inputs)}</span></summary>
        <div class="lo-working">${b.working.map(esc).join("<br>")}</div>
        <ul class="lo-sub">${b.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></details>`;
}

/* Mark, 4 Nov 2026: a red flag when the frame's rough blank estimate and the stock blank sizes
   don't match - which stock lenses are too small, and the biggest each comes in. */
function loBlankWarning(w) {
    if (!w || !(w.lenses || []).length) return "";
    const head = w.none_fit
        ? `No stock blank is big enough: frame needs about ${esc(w.need)}`
        : `Frame needs about ${esc(w.need)}: ${w.lenses.length} stock lens${w.lenses.length === 1 ? " is" : "es are"} too small`;
    return `<div class="lo-blankwarn" role="alert"><div class="lo-blankwarn-head">${head}</div>
        <ul>${w.lenses.map((x) => `<li><b>${esc(fmtIndex(x.index))}</b> ${esc(x.supplier)} ${esc(x.name)}${x.largest ? ` <span class="lo-blankwarn-mm">largest ${esc(x.largest)}</span>` : ""}</li>`).join("")}</ul>
        <div class="lo-blankwarn-foot">${w.none_fit ? "Grind" : "Use a stock lens that fits (green), grind"}, or choose a smaller frame. Rough estimate: check the blank before ordering.</div></div>`;
}

function loPart(part, many) {
    return `<div class="lo-part">
        ${many ? `<div class="lo-parttitle">${esc(part.title)}</div>` : `<div class="lo-modelong">${esc(part.title)}</div>`}
        ${(part.working || []).length ? `<div class="lo-working">${part.working.map(esc).join("<br>")}</div>` : ""}
        ${(part.notes || []).length ? `<div class="lo-sub">${part.notes.map(esc).join(" ")}</div>` : ""}
        ${loBlank(part.blank)}
        ${loBlankWarning(part.answer && part.answer.blank_warning)}
        ${loAnswer(part)}
        ${part.unavailable ? "" : cmpPanel("p-" + part.key, part.key)}
    </div>`;
}

/* --- Compare (no AI) + Lens Finder chat (Mark-only trial) --------------------------
   Mark, 3 Nov 2026. Compare runs the server's one comparison engine (hub/compare.py):
   every number on screen is the lens files' own, added up on the server. The chat
   sends the server a patient id or typed numbers only; the server checks the typed
   question locally before anything leaves the practice. */

const CMP_OPTS = {
    feature: [["any", "Any"], ["photochromic", "Photochromic"], ["polarised", "Polarised"], ["clear", "Clear"], ["blue", "Blue filter"]],
    colour: [["any", "Any"], ["brown", "Brown"], ["grey", "Grey"], ["green", "Green"], ["pioneer", "Pioneer"], ["burgundy", "Burgundy"], ["black", "Black"], ["blue", "Blue"]],
    index: [["any", "Any"], ["1.50", "1.50"], ["1.53", "1.53"], ["1.56", "1.56"], ["1.59", "1.59"], ["1.60", "1.60"], ["1.67", "1.67"], ["1.74", "1.74"]],
    coating: [["any", "Any"], ["platinum", "Platinum"], ["gold", "Gold"], ["silver", "Silver"], ["bluepro", "BluePro"], ["hmc+", "HMC+"], ["hmc blue", "HMC Blue"], ["hard coat", "Hard coat"]],
    type: [["any", "Any"], ["stock", "Stock"], ["grind", "Grind"]],
};
const CMP_LABELS = { feature: "Lens", colour: "Colour", index: "Index", coating: "Coating", type: "Stock / grind" };

function cmpPanel(id, part) {
    const sel = (k) => `<label>${esc(CMP_LABELS[k])}<select name="${k}">${CMP_OPTS[k].map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join("")}</select></label>`;
    const chat = lo.chat && lo.chat.show ? `<div class="lo-chat">
        <div class="lo-k">Ask <span class="lo-sub">Mark only</span></div>
        ${lo.chat.available ? `<form class="lo-chat-form"><input name="q" maxlength="300" autocomplete="off" spellcheck="false"
            placeholder="e.g. brown photochromic, stock if it can be"><button class="btn" type="submit">Ask</button></form>
        <div class="lo-sub">${asstBudgetLine(lo.chat)}</div>
        <div class="lo-chat-out"></div>` : `<div class="lo-note">${esc(lo.chat.why || "Chat is off.")}</div>`}
    </div>` : "";
    return `<div class="lo-compare" id="${esc(id)}" data-part="${esc(part || "")}">
        <div class="lo-k lo-alt-head">Compare brands and prices</div>
        <form class="lo-cmp-form">${Object.keys(CMP_OPTS).map(sel).join("")}
            <button class="btn" type="submit">Compare</button></form>
        <div class="lo-cmp-out"></div>
        ${chat}
    </div>`;
}

function cmpFilters(box) {
    const f = {};
    box.querySelectorAll(".lo-cmp-form select").forEach((s) => { f[s.name] = s.value; });
    return f;
}

function cmpSource(box) {
    if (box.dataset.part) {
        const b = { patient_id: lo.pid, rx: lo.rx, part: box.dataset.part };
        if (lo.frame) b.frame = lo.frame;
        return b;
    }
    const v = (n) => (box.closest(".lo-typed").querySelector(`[name="${n}"]`) || {}).value || "";
    return { typed: { right: { sph: v("rs"), cyl: v("rc") }, left: { sph: v("ls"), cyl: v("lc") },
        kind: v("kind"), add: v("add"), min_blank: v("blank") } };
}

function cmpWire(root) {
    root.querySelectorAll(".lo-compare").forEach((box) => {
        box.querySelector(".lo-cmp-form").addEventListener("submit", (ev) => { ev.preventDefault(); cmpRun(box); });
        const cf = box.querySelector(".lo-chat-form");
        if (cf) cf.addEventListener("submit", (ev) => { ev.preventDefault(); chatAsk(box); });
    });
}

async function cmpRun(box) {
    const out = box.querySelector(".lo-cmp-out");
    out.innerHTML = `<div class="ci-muted">Comparing…</div>`;
    const r = await ciCall("/api/lenscompare", { ...cmpSource(box), filters: cmpFilters(box) });
    if (ciLocked(r)) { ciUnlockPanel(r.data, renderLensOptions, "Lens options"); return; }
    if (r.status !== 200 || r.data.error) { out.innerHTML = `<div class="lo-note">${esc(r.data.error || "Compare didn't work.")}</div>`; return; }
    out.innerHTML = cmpTable(r.data);
}

// Right eye first, always (JSON key order is alphabetical).
function cmpEyes(o) { return ["R", "L"].filter((s) => o && s in o).map((s) => [s, o[s]]); }

function cmpFit(f) {
    return cmpEyes(f).map(([s, v]) => `<span class="${v === "verified" ? "cmp-ok" : "cmp-no"}">${esc(s)} ${v === "verified" ? "fits" : "not verified"}</span>`).join(" ");
}

function cmpRows(rows) {
    return `<div class="table-scroll"><table class="lo-alts cmp-table"><thead><tr>
        <th>Lens</th><th>Brand</th><th>Stock / blank</th><th>Range</th>
        <th class="lo-num">Cost / lens</th><th class="lo-num">Pair cost</th><th class="lo-num">vs lowest</th>
        <th class="lo-num">Sells / pair</th><th>Price source</th></tr></thead>
        <tbody>${rows.map((x) => `<tr class="${!x.verified ? "cmp-unver" : x.type === "Stock" ? "lo-row-stock" : "lo-row-grind"}">
            <td><b class="lbl-idx">${esc(x.index)}</b> ${esc(x.product)}${x.material && x.material !== "Clear" ? ` <span class="lo-sub">${esc(x.material)}</span>` : ""}
                <div class="lo-sub">${esc(coatShort(x.coating))}${x.other_coatings ? ` · ${esc(x.other_coatings)} other coating${x.other_coatings > 1 ? "s" : ""}` : ""}${x.thicker ? " · thicker than the index estimate" : ""}</div>
                ${(x.missing || []).length ? `<div class="cmp-miss">${x.missing.map(esc).join("<br>")}</div>` : ""}</td>
            <td>${loSupplier(x.brand)}</td>
            <td>${esc(x.type)}<div class="lo-sub">${esc(x.blank)}</div></td>
            <td>${cmpFit(x.fit)}${(x.fit_why || []).length ? `<div class="lo-sub">${x.fit_why.map(esc).join("<br>")}</div>` : ""}</td>
            <td class="lo-num">${cmpEyes(x.cost).map(([s, c]) => `${esc(s)} ${esc(c || "—")}`).join("<br>")}</td>
            <td class="lo-num"><strong>${esc(x.pair_total)}</strong></td>
            <td class="lo-num">${esc(x.vs_lowest || "")}</td>
            <td class="lo-num">${esc(x.sell_pair || "—")}</td>
            <td class="lo-sub">${esc(x.basis)}<br>${esc(x.source)} · ${esc(x.source_date)}<br>${esc(x.gst)}</td></tr>`).join("")}
        </tbody></table></div>`;
}

function cmpTable(d) {
    const low = (d.rows || []).find((x) => x.id === d.lowest_id);
    const lead = low ? `<div class="lo-answer ${low.type === "Stock" ? "lo-stock" : "lo-grind"}">
            <div class="lo-k">${esc(d.lowest_words)}</div>
            <div class="lo-big">${esc(low.label)}</div>
            <div class="lo-supline">${loSupplier(low.brand)} <span class="lo-sub">${esc(low.type)} · ${esc(coatShort(low.coating))}</span></div>
            <div class="lo-facts"><div class="lo-fact"><div class="lo-k">Pair cost</div><div class="lo-v">${esc(low.pair_total)}</div></div>
                <div class="lo-fact"><div class="lo-k">Sells</div><div class="lo-v">${esc(low.sell_pair || "not on our price sheet")}</div></div></div>
        </div>` : `<div class="lo-answer lo-none"><div class="lo-big">No priced, verified lens matches</div></div>`;
    return `${lead}
        <div class="lo-sub">Matching: ${esc((d.requirements || []).join(" · "))} · ${esc(d.counts.matching)} lenses, ${esc(d.counts.verified)} verified</div>
        ${d.index_estimate ? `<div class="lo-sub">${esc(d.index_estimate)}</div>` : ""}
        ${(d.rows || []).length ? cmpRows(d.rows) : ""}
        ${d.more ? `<div class="lo-sub">${esc(d.more)} more - narrow it with the boxes above</div>` : ""}
        <ul class="lo-sub">${(d.notes || []).map((n) => `<li>${esc(n)}</li>`).join("")}</ul>`;
}

async function chatAsk(box) {
    const out = box.querySelector(".lo-chat-out");
    const input = box.querySelector(".lo-chat-form input");
    const q = input.value.trim();
    if (!q) return;
    out.innerHTML = `<div class="ci-muted">Checking the question, then asking…</div>`;
    const r = await ciCall("/api/assistant/ask", { ...cmpSource(box), filters: cmpFilters(box), question: q, session: lo.chatSession });
    if (ciLocked(r)) { ciUnlockPanel(r.data, renderLensOptions, "Lens options"); return; }
    const d = r.data || {};
    if (r.status !== 200 || d.error) { out.innerHTML = `<div class="lo-note">${esc(d.error || "The chat didn't answer.")}</div>`; return; }
    lo.chatSession = d.session || null;
    out.innerHTML = asstAnswer(d);
    if (!d.blocked) input.value = "";
}

/* --- Hub assistant: one endpoint for the home box and the Lens Finder box -------------
   Mark, 3 Nov 2026 (phase 1a: lens compare, prices, ranges; Mark only). The browser sends
   the question (and, on Lens options, the picked patient id or typed numbers); the server
   checks the question before anything leaves the practice and renders every number. */

const asst = { status: null, session: null };

function asstBudgetLine(st) {
    if (!st) return "";
    return `Lens words only - no names, dates or ID numbers. ${esc(st.left || "")} left of ${esc(st.cap || "")} this month${st.resets ? " · resets " + esc(st.resets) : ""}`;
}

function asstHomePanel() {
    const st = asst.status;
    if (!st || !st.show) return "";
    return `<div class="lens-page lo-page asst-home"><div class="card asst-card">
        <div class="lo-k">Ask about lenses <span class="lo-sub">Mark only</span></div>
        ${st.available ? `<form class="lo-chat-form" id="asst-form"><input id="asst-q" maxlength="300" autocomplete="off" spellcheck="false"
            aria-label="Ask about lens prices or ranges" placeholder="e.g. what does ClearView FSV cost, or its power range"><button class="btn" type="submit">Ask</button></form>
        <div class="lo-sub">${asstBudgetLine(st)}</div>` : `<div class="lo-note">${esc(st.why || "The assistant is off.")}</div>
        <div class="lo-sub">Lens options and the Lens Finder still work without it.</div>`}
        <div id="asst-out"></div>
    </div></div>`;
}

function asstWireHome() {
    const f = document.getElementById("asst-form");
    if (!f) return;
    f.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const input = document.getElementById("asst-q");
        const out = document.getElementById("asst-out");
        const q = input.value.trim();
        if (!q) return;
        out.innerHTML = `<div class="ci-muted">Checking the question, then asking…</div>`;
        const r = await ciCall("/api/assistant/ask", { question: q, session: asst.session });
        const d = r.data || {};
        if (r.status !== 200 || d.error) { out.innerHTML = `<div class="lo-note">${esc(d.error || "The assistant didn't answer.")}</div>`; return; }
        asst.session = d.session || null;
        out.innerHTML = asstAnswer(d);
        if (!d.blocked) input.value = "";
    });
}

// One answer, any tool: cards first (biggest), then reasons, the note, the fallback.
function asstAnswer(d) {
    if (d.blocked) {
        return `<div class="lo-note">${esc(d.message)}</div>${d.compare ? cmpTable(d.compare) : ""}`;
    }
    return `${(d.cards || []).map(asstCard).join("")}
        <div class="cmp-reasons">${(d.reasons || []).map((t) => `<span class="chip">${esc(t)}</span>`).join(" ")}</div>
        ${d.note ? `<div class="lo-comment"><span class="lo-k">Note</span> ${esc(d.note)}</div>` : ""}`;
}

function asstCard(c) {
    if (c.kind === "compare") {
        return `${cmpRows(c.rows || [])}
            <details class="lo-why"><summary>All options matching these requirements</summary>${cmpTable(c.compare)}</details>`;
    }
    const L = c.lead;
    const rows = c.rows || [];
    const lead = L ? `<div class="lo-answer ${rows[0] && rows[0].cls === "stock" ? "lo-stock" : "lo-grind"}">
            <div class="lo-k">${esc(c.title)}</div>
            <div class="lo-big">${esc(L.label)}</div>
            <div class="lo-supline">${loSupplier(L.brand)}</div>
            <div class="lo-facts">${(L.facts || []).map(([k, v]) => `<div class="lo-fact"><div class="lo-k">${esc(k)}</div><div class="lo-v">${esc(v)}</div></div>`).join("")}</div>
        </div>` : "";
    const num = new Set(c.num_cols || []);
    const cell = (v, i, r) => `<td${num.has(i) ? ` class="lo-num"` : ""}>${i === 0 && v ? `<b>${esc(v)}</b>` : esc(v)}${i === 0 && (r.missing || []).length ? `<div class="cmp-miss">${r.missing.map(esc).join("<br>")}</div>` : ""}</td>`;
    return `${lead}<div class="table-scroll"><table class="lo-alts cmp-table"><thead><tr>
        ${(c.columns || []).map((h, i) => `<th${num.has(i) ? ` class="lo-num"` : ""}>${esc(h)}</th>`).join("")}</tr></thead>
        <tbody>${rows.map((r) => `<tr class="${r.cls === "stock" ? "lo-row-stock" : "lo-row-grind"}">${r.cells.map((v, i) => cell(v, i, r)).join("")}</tr>`).join("")}
        </tbody></table></div>
        <ul class="lo-sub asst-notes">${(c.notes || []).map((n) => `<li>${esc(n)}</li>`).join("")}</ul>`;
}

// No patient picked: type the numbers and compare (no AI needed).
function cmpTypedCard() {
    const f = (n, ph, label) => `<label>${esc(label)}<input name="${n}" inputmode="decimal" placeholder="${esc(ph)}"></label>`;
    return `<details class="card lo-typed"><summary class="lo-h2">No patient? Type the Rx and compare</summary>
        <div class="lo-frame-row">${f("rs", "+3.25", "Right sphere")}${f("rc", "-1.25", "Right cyl")}${f("ls", "+3.25", "Left sphere")}${f("lc", "-1.25", "Left cyl")}</div>
        <div class="lo-frame-row"><label>Lens type<select name="kind"><option value="sv">Single vision</option>
            <option value="progressive">Multifocal</option><option value="office">Office</option><option value="bifocal">Bifocal</option></select></label>
            ${f("add", "+2.00", "Add (multifocal)")}${f("blank", "65", "Blank needed (mm), optional")}</div>
        ${cmpPanel("t-cmp", "")}
    </details>`;
}

function loDraw() {
    const out = document.getElementById("lo-result");
    const d = lo.data;
    if (!d) { out.innerHTML = ""; return; }
    const p = d.patient || {};
    const head = `<div class="lo-patient"><span class="lo-pname">${esc(p.name)}</span>
        ${p.dob ? `<span class="lo-sub">born ${esc(p.dob)}</span>` : ""}
        ${d.fixture ? `<span class="chip chip-amber">fake test patient</span>` : ""}</div>`;
    if (!(d.rxs || []).length) {
        out.innerHTML = `<div class="card">${head}<div class="lo-unavail">${esc(d.empty || "No spectacle Rx saved.")}</div></div>`;
        return;
    }
    const rx = d.rxs[lo.rx] || d.rxs[0];
    const tabs = rx.tabs || [];
    const tab = tabs.find((t) => t.key === lo.tab) || tabs.find((t) => t.key === rx.default_tab) || tabs[0];
    lo.tab = tab.key;
    const several = d.rxs.length > 1 ? `<div class="lo-several"><div class="lo-note">${esc(d.several)}</div>
        <div class="lo-tabs">${d.rxs.map((x, i) => `<button type="button" class="lo-tab ${i === lo.rx ? "lo-tab-on" : ""}" data-rx="${i}">
            Rx ${i + 1} · ${esc(x.saved)}${x.type_words && x.type_words.length ? " · " + esc(x.type_words.join(", ")) : ""}</button>`).join("")}</div></div>` : "";
    const comment = [rx.comment, rx.practice_comment].filter(Boolean);
    const many = tab.parts.length > 1;
    out.innerHTML = `<div class="card lo-card">
        ${head}
        <div class="lo-sub lo-saved">Spectacle Rx saved ${esc(rx.saved_date)} ${esc(rx.saved)}${rx.rx_date && rx.rx_date !== rx.saved_date ? ` · Rx date ${esc(rx.rx_date)}` : ""}${rx.optom ? ` · ${esc(rx.optom)}` : ""}</div>
        ${several}
        ${loRxTable(rx)}
        ${comment.length ? `<div class="lo-comment"><span class="lo-k">Rx note</span> ${comment.map((c) => esc(c)).join(" · ")}</div>` : ""}
        ${rx.type_note ? `<div class="lo-note">${esc(rx.type_note)}</div>` : ""}
        ${(rx.flags || []).length ? `<ul class="lo-flags">${rx.flags.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>` : ""}
        ${loFrameForm(d.frame)}
        ${rx.blank_note ? `<div class="lo-sub">${esc(rx.blank_note)}</div>` : ""}
        <div class="lo-k lo-tabhead">Lens type - tap to switch</div>
        <div class="lo-tabs lo-modes" role="tablist">${tabs.map((t) => `<button type="button" role="tab"
            class="lo-tab ${t.key === tab.key ? "lo-tab-on" : ""}" data-tab="${esc(t.key)}"
            aria-selected="${t.key === tab.key}">${esc(t.label)}${t.written ? ` <span class="lo-onrx">on Rx</span>` : ""}</button>`).join("")}</div>
        <div class="lo-mode">${tab.parts.map((pt) => loPart(pt, many)).join("")}</div>
    </div>`;
    out.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => { lo.tab = b.dataset.tab; loDraw(); }));
    out.querySelectorAll("[data-rx]").forEach((b) => b.addEventListener("click", () => { lo.rx = Number(b.dataset.rx); lo.tab = ""; lo.chatSession = null; loDraw(); }));
    cmpWire(out);
    document.getElementById("lo-frame").addEventListener("submit", (ev) => {
        ev.preventDefault();
        const val = (id) => document.getElementById(id).value.trim();
        loLoad(lo.pid, { a: val("lo-a"), dbl: val("lo-dbl"), ed: val("lo-ed") });
    });
}

/* --- Frame stocktake (#/stocktake) --------------------------------------------------
   TEST MODE: counts only. The scanner types the barcode + Enter into the big box, which
   keeps focus. Each scan is saved on the server first, then the row shows what Optomate
   says. Nothing on this page changes Optomate. */

function stWhen(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    return isNaN(d) ? "" : d.toLocaleString("en-AU", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

function stMoney(v) { return v == null || v === "" ? "" : "$" + Number(v).toFixed(2); }

async function renderStocktakeList() {
    view.innerHTML = `<div class="loading-panel">Getting the counts…</div>`;
    let d;
    try { d = await getJSON("/api/stocktake/sessions"); } catch (e) { view.innerHTML = errorPanel(e.message); return; }
    const rows = (d.sessions || []).map((s) => `<tr>
        <td class="st-num">${esc(s.frames + s.unlabelled)}</td>
        <td><a href="#/stocktake/${esc(s.id)}">${esc(s.name)}</a></td>
        <td>${esc(stWhen(s.updated))}</td></tr>`).join("");
    view.innerHTML = `
        <a class="btn btn-quiet btn-back" href="#/">← Home</a>
        <h1 class="page-title">Stocktake</h1>
        <p class="page-sub">Scan every frame on the shelves. Counting only — Optomate is not changed.
            A frame with no tag: <a href="#/notag">Frame has no tag</a>.</p>
        <div class="card">
            <h2>Start a count</h2>
            <div class="st-new">
                <input id="st-name" class="st-input" maxlength="60" placeholder="Name, e.g. Frames Oct 2026">
                <button class="btn" id="st-start">Start</button>
            </div>
            <div class="status-msg" id="st-msg"></div>
        </div>
        ${rows ? `<div class="card"><h2>Carry on a count</h2><div class="table-scroll"><table class="st-table">
            <thead><tr><th class="st-num">Frames</th><th>Count</th><th>Last scan</th></tr></thead>
            <tbody>${rows}</tbody></table></div></div>` : ""}`;
    document.getElementById("st-start").addEventListener("click", async () => {
        const msg = document.getElementById("st-msg");
        try {
            const r = await postJSON("/api/stocktake/sessions", { name: document.getElementById("st-name").value });
            location.hash = "#/stocktake/" + r.id;
        } catch (e) { msg.className = "status-msg error"; msg.textContent = e.message; }
    });
}

const ST = { sid: null, rows: [], queue: Promise.resolve(), busy: 0 };

function stArea() { const a = document.getElementById("st-area"); return a ? a.value.trim() : ""; }

function stFocus() {
    const box = document.getElementById("st-scan");
    if (!box) return;
    const a = document.activeElement;
    // leave the area box and the unlabelled form alone while someone is typing there
    if (a && a !== box && a.closest && a.closest(".st-keepfocus")) return;
    box.focus();
}

function stSaveArea(sid, area) { try { localStorage.setItem("st-area-" + sid, area); } catch (e) { /* optional */ } }
function stLoadArea(sid) { try { return localStorage.getItem("st-area-" + sid) || ""; } catch (e) { return ""; } }

function stRowClass(r) {
    if (r.state === "unknown") return "st-unknown";
    if (r.state === "offline") return "st-offline";
    return "";
}

function stNote(r) {
    if (r.state === "unknown") return `<span class="chip chip-amber">Not in Optomate</span>`;
    if (r.kind === "sunglass") return `<span class="chip st-chip-note">Sunglass</span>`;
    if (r.status && r.status !== "C") return `<span class="chip st-chip-note">Not current (${esc(r.status)})</span>`;
    return "";
}

function stRowsHTML() {
    if (!ST.rows.length) return `<tr><td colspan="7" class="st-empty">Nothing scanned yet.</td></tr>`;
    return ST.rows.map((r) => `<tr class="${stRowClass(r)}" data-bc="${esc(r.barcode)}">
        <td class="st-num st-count">${esc(r.count)}</td>
        <td><span class="st-desc">${esc(r.state === "unknown" ? "" : r.description || "")}</span> ${stNote(r)}<br>
            <span class="st-bc">${esc(r.barcode)}</span></td>
        <td>${esc(r.supplier || "")}</td>
        <td class="st-num">${esc(stMoney(r.sell))}</td>
        <td class="st-num">${r.qoh == null ? "" : esc(r.qoh)}</td>
        <td>${esc((r.areas || []).join(", "))}</td>
        <td class="st-pm"><button class="st-btn" data-d="-1" aria-label="One less">−1</button>
            <button class="st-btn" data-d="1" aria-label="One more">+1</button></td></tr>`).join("");
}

function stDraw(d) {
    if (d) {
        document.getElementById("st-total").textContent = d.totals.frames + d.totals.unlabelled;
        document.getElementById("st-undo").disabled = !d.can_undo;
    }
    document.getElementById("st-rows").innerHTML = stRowsHTML();
}

function stLast(r, err) {
    const box = document.getElementById("st-last");
    if (err) {
        box.className = "st-last st-last-err";
        box.innerHTML = `<b>${esc(err)}</b>`;
        return;
    }
    box.className = "st-last " + (r.state === "ok" ? "st-last-ok" : r.state === "unknown" ? "st-last-unknown" : "st-last-offline");
    const opt = r.state === "ok" ? ` · Optomate ${esc(r.qoh)} · ${esc(stMoney(r.sell))}` : "";
    box.innerHTML = `<span class="st-last-count">${esc(r.count)}</span>
        <span><b>${esc(r.description || "")}</b><br><small>${esc(r.barcode)} ${esc(r.supplier || "")}${opt}</small></span>`;
}

function stUpsert(r) {
    const i = ST.rows.findIndex((x) => x.barcode === r.barcode);
    const old = i >= 0 ? ST.rows.splice(i, 1)[0] : { areas: [] };
    const areas = old.areas || [];
    const area = stArea() || "No area";
    if (!areas.includes(area)) areas.push(area);
    ST.rows.unshift({ ...old, ...r, areas });
}

function stScan(code) {
    const sid = ST.sid;
    ST.busy++;
    ST.queue = ST.queue.then(async () => {
        try {
            const r = await postJSON(`/api/stocktake/session/${sid}/scan`, { barcode: code, area: stArea() });
            if (ST.sid !== sid) return;
            stUpsert(r);
            stLast(r);
            document.getElementById("st-total").textContent = r.totals.frames + r.totals.unlabelled;
            document.getElementById("st-undo").disabled = false;
            stDraw();
        } catch (e) {
            if (ST.sid === sid) stLast(null, `Not saved: ${code} — ${e.message} Scan it again.`);
        } finally { ST.busy--; }
    });
}

async function stReload() {
    const d = await getJSON(`/api/stocktake/session/${ST.sid}`);
    ST.rows = d.rows || [];
    stDraw(d);
    stDrawSide(d);
    return d;
}

function stDrawSide(d) {
    document.getElementById("st-areas").innerHTML = (d.areas || []).map((a) =>
        `<tr><td class="st-num">${esc(a.frames)}</td><td><button class="st-linkbtn" data-area="${esc(a.area)}">${esc(a.area)}</button></td>
         <td>${esc(stWhen(a.last))}</td></tr>`).join("") || `<tr><td colspan="3" class="st-empty">No areas yet.</td></tr>`;
    document.getElementById("st-ul-rows").innerHTML = (d.unlabelled || []).map((u) =>
        `<tr><td class="st-num">${esc(u.qty)}</td><td>${esc([u.supplier, u.model, u.colour, u.size].filter(Boolean).join(" · "))}</td>
         <td>${esc(u.area)}</td><td><button class="st-linkbtn" data-ul="${esc(u.id)}">Remove</button></td></tr>`).join("")
        || `<tr><td colspan="4" class="st-empty">None yet.</td></tr>`;
    const c = d.catalogue || {};
    document.getElementById("st-cat").textContent = c.error
        ? c.error : `Optomate frame list read ${stWhen(c.loaded)} (${c.frames} items).`;
}

async function renderStocktake(sid) {
    ST.sid = sid;
    ST.rows = [];
    view.innerHTML = `
        <a class="btn btn-quiet btn-back" href="#/stocktake">← All counts</a>
        <h1 class="page-title" id="st-title">Stocktake</h1>
        <div class="card st-top">
            <div class="st-bar">
                <label class="st-keepfocus st-arealabel">Area
                    <input id="st-area" class="st-input" maxlength="40" placeholder="Wall 1"></label>
                <label class="st-scanlabel">Scan
                    <input id="st-scan" class="st-input st-scan" autocomplete="off" spellcheck="false"
                        placeholder="Scan a frame…" aria-label="Scan a frame barcode"></label>
                <div class="st-totalbox"><span id="st-total">0</span><small>counted</small></div>
            </div>
            <div id="st-last" class="st-last"><span class="st-hint">Each scan adds one. Same frame twice = 2.</span></div>
            <div class="st-actions">
                <button class="btn btn-quiet" id="st-undo" disabled>Undo last scan</button>
                <button class="btn btn-quiet" id="st-refresh">Refresh from Optomate</button>
                <span class="st-cat" id="st-cat"></span>
            </div>
        </div>
        <p class="st-key"><span class="chip chip-amber">Not in Optomate</span> check the label
            <span class="chip st-chip-note">Sunglass / Not current</span> counted, but note it</p>
        <div class="card"><div class="table-scroll"><table class="st-table">
            <thead><tr><th class="st-num">Count</th><th>Frame</th><th>Supplier</th><th class="st-num">Sell</th>
            <th class="st-num">Optomate</th><th>Area</th><th></th></tr></thead>
            <tbody id="st-rows"><tr><td colspan="7" class="st-empty">Loading…</td></tr></tbody></table></div></div>
        <div class="card st-keepfocus">
            <h2>No label? Add it here</h2>
            <div class="st-ulform">
                <label>Supplier<input id="st-ul-supplier" class="st-input" list="st-suppliers" maxlength="60"></label>
                <label>Model<input id="st-ul-model" class="st-input" maxlength="60"></label>
                <label>Colour<input id="st-ul-colour" class="st-input" maxlength="60"></label>
                <label>Size<input id="st-ul-size" class="st-input" maxlength="20" placeholder="52-18"></label>
                <label>Qty<input id="st-ul-qty" class="st-input" type="number" min="1" max="99" value="1"></label>
                <button class="btn" id="st-ul-add">Add</button>
            </div>
            <datalist id="st-suppliers"></datalist>
            <div class="status-msg" id="st-ul-msg"></div>
            <div class="table-scroll"><table class="st-table"><thead><tr><th class="st-num">Qty</th><th>Frame</th><th>Area</th><th></th></tr></thead>
                <tbody id="st-ul-rows"></tbody></table></div>
        </div>
        <div class="card"><h2>Areas</h2><p class="st-small">Tap an area to carry on counting it.</p>
            <div class="table-scroll"><table class="st-table"><thead><tr><th class="st-num">Frames</th><th>Area</th><th>Last scan</th></tr></thead>
            <tbody id="st-areas"></tbody></table></div></div>`;

    const scan = document.getElementById("st-scan");
    const area = document.getElementById("st-area");
    let d;
    try {
        d = await stReload();
    } catch (e) { view.innerHTML = errorPanel(e.message); return; }
    document.getElementById("st-title").textContent = d.name || "Stocktake";
    area.value = stLoadArea(sid) || ((d.areas || [])[0] || {}).area || "";
    if (!ST.clickWired) {
        // a click on empty page space puts the cursor back in the scan box
        ST.clickWired = true;
        document.addEventListener("click", (e) => {
            if (!location.hash.startsWith("#/stocktake/")) return;
            if (e.target.closest("input, select, textarea, a, label")) return;
            setTimeout(stFocus, 0);
        });
    }

    scan.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== "Tab") return;
        e.preventDefault();
        const code = scan.value.trim();
        scan.value = "";
        if (code) stScan(code);
    });
    scan.addEventListener("blur", () => setTimeout(() => {
        const a = document.activeElement;
        if (location.hash === "#/stocktake/" + sid && (!a || a === document.body)) stFocus();
    }, 200));
    area.addEventListener("change", () => stSaveArea(sid, area.value.trim()));
    area.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); stSaveArea(sid, area.value.trim()); scan.focus(); }
    });
    document.getElementById("st-undo").addEventListener("click", async () => {
        await ST.queue;
        try {
            const r = await postJSON(`/api/stocktake/session/${sid}/undo`, {});
            stLast(null, `Undone: one scan of ${r.barcode}`);
            await stReload();
        } catch (e) { stLast(null, e.message); }
        stFocus();
    });
    document.getElementById("st-refresh").addEventListener("click", async (e) => {
        e.target.disabled = true;
        document.getElementById("st-cat").textContent = "Reading Optomate…";
        try { await postJSON("/api/stocktake/refresh", {}); await stReload(); }
        catch (err) { document.getElementById("st-cat").textContent = err.message; }
        e.target.disabled = false;
        stFocus();
    });
    document.getElementById("st-rows").addEventListener("click", async (e) => {
        const b = e.target.closest("button[data-d]");
        if (!b) return;
        const bc = b.closest("tr").dataset.bc;
        await ST.queue;
        try {
            const r = await postJSON(`/api/stocktake/session/${sid}/adjust`, { barcode: bc, area: stArea(), delta: Number(b.dataset.d) });
            const row = ST.rows.find((x) => x.barcode === bc);
            if (row) row.count = r.count;
            document.getElementById("st-total").textContent = r.totals.frames + r.totals.unlabelled;
            stDraw();
        } catch (err) { stLast(null, err.message); }
        stFocus();
    });
    document.getElementById("st-areas").addEventListener("click", (e) => {
        const b = e.target.closest("button[data-area]");
        if (!b) return;
        area.value = b.dataset.area;
        stSaveArea(sid, area.value);
        stFocus();
        window.scrollTo(0, 0);
    });
    document.getElementById("st-ul-rows").addEventListener("click", async (e) => {
        const b = e.target.closest("button[data-ul]");
        if (!b || !confirm("Remove this unlabelled frame from the count?")) return;
        try { await postJSON(`/api/stocktake/session/${sid}/unlabelled-remove`, { id: b.dataset.ul }); await stReload(); }
        catch (err) { document.getElementById("st-ul-msg").textContent = err.message; }
    });
    document.getElementById("st-ul-add").addEventListener("click", async () => {
        const msg = document.getElementById("st-ul-msg");
        const val = (id) => document.getElementById(id).value;
        try {
            await postJSON(`/api/stocktake/session/${sid}/unlabelled`, {
                supplier: val("st-ul-supplier"), model: val("st-ul-model"), colour: val("st-ul-colour"),
                size: val("st-ul-size"), qty: val("st-ul-qty"), area: stArea() });
            msg.className = "status-msg ok";
            msg.textContent = "Added.";
            ["st-ul-model", "st-ul-colour", "st-ul-size"].forEach((id) => { document.getElementById(id).value = ""; });
            document.getElementById("st-ul-qty").value = "1";
            await stReload();
        } catch (err) { msg.className = "status-msg error"; msg.textContent = err.message; }
        scan.focus();
    });
    try {
        const s = await getJSON("/api/stocktake/suppliers");
        document.getElementById("st-suppliers").innerHTML = (s.suppliers || []).map((x) =>
            `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("");
    } catch (e) { /* the list is a convenience only */ }
    stFocus();
}

/* --- Frame has no tag (#/notag) ------------------------------------------------------------
   Mark, 7 Dec 2026: "Sure build A". Staff type what is on the temple arm, pick the frame from a live
   list of Optomate records and press "Add to print list". Only records that are surely the same frame
   (same brand, model, colour code and words, size and price) share a row (Fable review 7 Dec 2026);
   discontinued records show greyed. The count page's No-label entries show in the print list too. Nothing here changes Optomate: the page saves a small
   file the frame-invoices job reads every 15 minutes (test mode until Mark turns the labels on). */

const NT = { rows: [], list: [], open: new Set(), shown: 40, timer: null };

function ntWords(q) { return q.toUpperCase().split(/\s+/).map((w) => w.replace(/[^A-Z0-9.\-]/g, "")).filter(Boolean); }

function ntHay(r) { return [r.br, r.s, r.m, r.cc, r.cd, r.z, r.d, (r.bs || []).join(" ")].join(" ").toUpperCase(); }

/* highlight every typed word inside one field (escaped first, so nothing typed becomes HTML) */
function ntHl(text, words) {
    const t = String(text == null ? "" : text);
    if (!words.length || !t) return esc(t);
    const re = new RegExp("(" + words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")", "gi");
    return t.split(re).map((part, i) => (i % 2 ? `<mark>${esc(part)}</mark>` : esc(part))).join("");
}

function ntMoney(r) { return r.p == null ? "" : stMoney(r.p); }

function ntMatches(q) {
    const words = ntWords(q);
    if (!words.length) return { words, rows: [] };
    const out = [];
    for (const r of NT.rows) {
        if (!r._h) r._h = ntHay(r);
        if (words.every((w) => r._h.includes(w))) out.push(r);
    }
    return { words, rows: out };
}

function ntRowsHTML(q) {
    const { words, rows } = ntMatches(q);
    if (!words.length) return `<tr><td colspan="7" class="st-empty">Type what is printed on the arm: model, colour, size.</td></tr>`;
    if (!rows.length) return `<tr><td colspan="7" class="st-empty">No frame matches. Try fewer words, or press "It's not in the list".</td></tr>`;
    const more = rows.length > NT.shown ? `<tr><td colspan="7" class="st-empty">${rows.length - NT.shown} more - type another word to narrow it.</td></tr>` : "";
    return rows.slice(0, NT.shown).map((r) => {
        const waiting = (r.w || 0) > 0;
        const listed = (r.bs || []).some((b) => NT.open.has(b));
        const btn = waiting ? `<span class="chip chip-off">Label already waiting</span>`
            : listed ? `<span class="chip chip-on">On the print list</span>`
            : `<input class="st-input nt-qty" type="number" min="1" max="20" value="1" aria-label="How many">
               <button class="btn nt-add" data-b="${esc(r.b)}">Add to print list</button>`;
        const many = (r.bs || []).length > 1 ? `<br><span class="st-bc">${r.bs.length} records look the same</span>` : "";
        const old = r.old ? `<br><span class="st-bc">Discontinued</span>` : "";
        return `<tr data-key="${esc(r.key)}"${r.old ? ` class="nt-old"` : ""}>
            <td><b>${ntHl(r.br || r.s, words)}</b>${r.k === "s" ? ` <span class="chip st-chip-note">Sunglass</span>` : ""}${old}</td>
            <td>${ntHl(r.m || r.d, words)}</td>
            <td>${ntHl(r.cc, words)}${r.cd ? `<br><span class="st-bc">${ntHl(r.cd, words)}</span>` : ""}</td>
            <td class="st-num">${ntHl(r.z, words)}</td>
            <td class="st-num">${esc(ntMoney(r))}</td>
            <td class="st-bc">${ntHl(r.b, words)}${many}</td>
            <td class="nt-act">${btn}</td></tr>`;
    }).join("") + more;
}

const NT_CHIP = { "Waiting": "chip-off", "Label ready": "chip-on", "Needs Mark": "chip-amber", "New frame": "chip-amber",
    "Already done": "chip-off", "Which one is it?": "chip-amber", "Not in Optomate any more": "chip-amber", "Expired": "chip-off" };

function ntListHTML() {
    if (!NT.list.length) return `<tr><td colspan="6" class="st-empty">Nothing on the print list today.</td></tr>`;
    return NT.list.map((r) => {
        let extra = "";
        if (r.state === "check") {
            extra = `<div class="nt-pick">${(r.candidates || []).map((c) =>
                `<button class="btn btn-quiet nt-this" data-id="${esc(r.id)}" data-b="${esc(c.b)}">This one: ${esc(c.b)} ${esc(c.d)} ${esc(stMoney(c.p))}</button>`).join("")}
                <button class="btn btn-quiet nt-none" data-id="${esc(r.id)}">None of these</button></div>`;
        }
        const canRemove = r.can_remove !== false && !["already", "answered", "expired"].includes(r.state);
        return `<tr>
            <td>${esc(stWhen(r.t))}<br><span class="st-bc">${esc(r.by || "")}</span></td>
            <td><b>${esc(r.what || r.barcode)}</b>${r.barcode ? `<br><span class="st-bc">${esc(r.barcode)}</span>` : ""}${r.from_count ? `<br><span class="st-bc">From the count</span>` : ""}</td>
            <td class="st-num">${esc(r.qty)}</td>
            <td><span class="chip ${NT_CHIP[r.label] || "chip-off"}">${esc(r.label)}</span></td>
            <td>${esc(r.note || "")}${extra}</td>
            <td>${canRemove ? `<button class="st-linkbtn nt-remove" data-id="${esc(r.id)}">Remove</button>` : ""}</td></tr>`;
    }).join("");
}

async function ntLoadList() {
    const d = await getJSON("/api/notag/list");
    NT.list = d.reports || [];
    if (d.error) { const m = document.getElementById("nt-msg"); if (m) { m.className = "status-msg error"; m.textContent = d.error; } }
    NT.open = new Set(NT.list.filter((r) => !["already", "printed", "answered"].includes(r.state)).map((r) => r.barcode).filter(Boolean));
    const el = document.getElementById("nt-list");
    if (el) el.innerHTML = ntListHTML();
    const mode = document.getElementById("nt-mode");
    if (mode) mode.hidden = d.mode === "live";
}

function ntDraw() {
    const box = document.getElementById("nt-q");
    if (box) document.getElementById("nt-rows").innerHTML = ntRowsHTML(box.value);
}

async function renderNoTag() {
    view.innerHTML = `
        <a class="btn btn-quiet btn-back" href="#/">← Home</a>
        <h1 class="page-title">Frame has no tag</h1>
        <p class="page-sub">Find the frame, press Add to print list. An email tells you when the label is ready.</p>
        <div id="nt-who" class="ja-banner" hidden>Pick your name at the top first.</div>
        <div id="nt-mode" class="ja-banner ja-banner-test" hidden>Test mode: labels are not queued yet. Your list is still saved.</div>
        <div class="card">
            <label class="nt-findlabel" for="nt-q">Type what is on the arm (model, colour, size)</label>
            <input id="nt-q" class="st-input st-scan" autocomplete="off" spellcheck="false" placeholder="e.g. jota sblk 52">
            <div class="st-actions"><span class="st-cat" id="nt-cat">Getting the frame list…</span>
                <button class="btn btn-quiet" id="nt-refresh">Refresh from Optomate</button></div>
            <div class="table-scroll"><table class="st-table nt-table">
                <thead><tr><th>Brand</th><th>Model</th><th>Colour</th><th class="st-num">Size</th><th class="st-num">Price</th><th>Barcode</th><th></th></tr></thead>
                <tbody id="nt-rows"></tbody></table></div>
            <div class="status-msg" id="nt-msg"></div>
            <p><button class="st-linkbtn nt-big" id="nt-notlisted">It's not in the list</button></p>
            <div id="nt-form" class="st-ulform nt-form" hidden>
                <label>Brand<input id="nt-brand" class="st-input" maxlength="40" required></label>
                <label>Model<input id="nt-model" class="st-input" maxlength="40" required></label>
                <label>Colour<input id="nt-colour" class="st-input" maxlength="40" required></label>
                <label>Size<input id="nt-size" class="st-input" maxlength="20" placeholder="52-18" required></label>
                <label>How many<input id="nt-tqty" class="st-input" type="number" min="1" max="20" value="1"></label>
                <button class="btn" id="nt-send">Send</button>
            </div>
        </div>
        <div class="card"><h2>Print list today</h2>
            <div class="table-scroll"><table class="st-table">
                <thead><tr><th>Added</th><th>Frame</th><th class="st-num">How many</th><th>State</th><th></th><th></th></tr></thead>
                <tbody id="nt-list"><tr><td colspan="6" class="st-empty">Loading…</td></tr></tbody></table></div></div>`;
    const q = document.getElementById("nt-q");
    const msg = document.getElementById("nt-msg");
    const say = (text, ok) => { msg.className = "status-msg " + (ok ? "ok" : "error"); msg.textContent = text; };
    // every change needs a name (never saved as "someone"): the same prompt as the other pages
    const named = () => { if (getStaff()) return true; alert("Pick your name at the top first."); return false; };
    document.getElementById("nt-who").hidden = !!getStaff();
    const loadFrames = async () => {
        try {
            const d = await getJSON("/api/notag/frames");
            NT.rows = d.rows || [];
            document.getElementById("nt-cat").textContent = d.error && !NT.rows.length
                ? d.error : `Optomate frame list read ${stWhen(d.loaded)} (${NT.rows.length} frames).`;
        } catch (e) { document.getElementById("nt-cat").textContent = e.message; }
        ntDraw();
    };
    q.addEventListener("input", ntDraw);
    document.getElementById("nt-refresh").addEventListener("click", async (e) => {
        e.target.disabled = true;
        document.getElementById("nt-cat").textContent = "Reading Optomate…";
        try { await postJSON("/api/notag/refresh", {}); } catch (err) { /* the list says why */ }
        await loadFrames();
        e.target.disabled = false;
    });
    document.getElementById("nt-rows").addEventListener("click", async (e) => {
        const b = e.target.closest("button.nt-add");
        if (!b || !named()) return;
        const qty = b.parentElement.querySelector(".nt-qty").value;
        b.disabled = true;
        try {
            const r = await postJSON("/api/notag/add", { barcode: b.dataset.b, qty });
            say(`Added: ${r.report.what || r.report.barcode}. On the print list below.`, true);
            await ntLoadList();
            ntDraw();
        } catch (err) { say(err.message, false); b.disabled = false; }
    });
    document.getElementById("nt-notlisted").addEventListener("click", () => {
        const f = document.getElementById("nt-form");
        f.hidden = !f.hidden;
        if (!f.hidden) document.getElementById("nt-brand").focus();
    });
    document.getElementById("nt-send").addEventListener("click", async () => {
        if (!named()) return;
        const val = (id) => document.getElementById(id).value;
        const gaps = [["nt-brand", "brand"], ["nt-model", "model"], ["nt-colour", "colour"], ["nt-size", "size"]]
            .filter(([id]) => !val(id).trim()).map(([, w]) => w);
        if (gaps.length) { say("Type all four as printed on the arm. Missing: " + gaps.join(", ") + ".", false); return; }
        try {
            await postJSON("/api/notag/typed", { brand: val("nt-brand"), model: val("nt-model"), colour: val("nt-colour"),
                size: val("nt-size"), qty: val("nt-tqty") });
            say("Sent. It's on the print list below.", true);
            ["nt-model", "nt-colour", "nt-size"].forEach((id) => { document.getElementById(id).value = ""; });
            document.getElementById("nt-tqty").value = "1";
            await ntLoadList();
        } catch (err) { say(err.message, false); }
    });
    document.getElementById("nt-list").addEventListener("click", async (e) => {
        const b = e.target.closest("button");
        if (!b || !named()) return;
        try {
            if (b.classList.contains("nt-remove")) {
                if (!confirm("Remove this frame from the print list?")) return;
                await postJSON("/api/notag/remove", { id: b.dataset.id });
            } else if (b.classList.contains("nt-this")) {
                await postJSON("/api/notag/answer", { id: b.dataset.id, barcode: b.dataset.b });
            } else if (b.classList.contains("nt-none")) {
                await postJSON("/api/notag/none", { id: b.dataset.id });
            } else return;
            await ntLoadList();
            ntDraw();
        } catch (err) { say(err.message, false); }
    });
    try { await ntLoadList(); } catch (e) { document.getElementById("nt-list").innerHTML = `<tr><td colspan="6">${esc(e.message)}</td></tr>`; }
    await loadFrames();
    // the states change every 15 minutes: reload the print list every minute while this page is open
    clearInterval(NT.timer);
    NT.timer = setInterval(() => {
        if (!document.getElementById("nt-list")) { clearInterval(NT.timer); return; }
        ntLoadList().catch(() => {});
    }, 60000);
    q.focus();
}

/* --- Jobs arrived (scan job cards, confirm once) ------------------------------------ */
/* Mark, 3 Nov 2026. The NETUM scanner types the job number + Enter into the box; each scan
   adds a line (type, job, patient, lens, ordered). Same card twice = one line. Grey = already
   received; red = cancelled / not found / not a number. ONE Confirm: the agent marks each
   order received in Optomate and texts "ready" - as far as its switches allow
   (orders\jobscan_config.json). Nothing is kept in the browser; names never go in a URL.
   GLASSES or CONTACTS: contact lens cards carry the same bare number as glasses job cards and
   the two share numbers (agent quirk #87). A scan finds whichever order is OPEN; only when an
   open glasses job AND an open contacts order share the number does the line ask "which card?"
   (pick buttons). Every line carries a big type label; Confirm sends the typed key (G35144 /
   C5100), so the agent never has to guess. The agent sends ONE text per patient and names the
   patient's other open orders; each line shows them ("patient has another open order ...").
   REPLACEMENT LENSES (Mark, 4 Nov 2026): a switch on each glasses line for own-frame jobs where the
   patient kept the frame - that job gets the "bring in your glasses" text. Optomate's own-frame tick
   is only a hint ("Own frame in Optomate"): it is also ticked when the frame was left with us. */

/* DON'T TEXT + NOT TEXTED YET (Karen via Mark, 25 Nov 2026: "build all 3"). Each ready line has a
   "Don't text" tick; ticking it asks for ONE reason from the agent's fixed list (status gives it) and
   Confirm waits until it is picked. The job is still marked received; the summary says
   "Marked received - not texted: <reason>". Below the scan list, "Not texted yet" lists every order
   received in the last 30 days that is not collected and has no delivered ready text, newest first,
   with the reason. "Text now" previews the exact text, then sends it through the agent's resend (same
   gates, dedupe and checks as Confirm); "No text needed" + a reason takes the row off (logged with who/why/when, 3 Dec 2026). */
/* OLDER JOBS (Mark, 3 Dec 2026: "rescan old one and able to sms now ... or even better reminder system where a
   related job comes up (same address, family group, etc) then prompt comes up to send sms now"). A rescanned job
   that is already received but was never texted comes back state "old" ("Received 12 Sep - never texted"); every
   scanned job brings "related": other received, never-texted jobs of the same patient, family group, mobile or
   home address. They show under the list ("Also waiting for a text") with Add; an added one becomes an "old"
   line. Confirm sends old lines as `also`: the agent re-checks each and texts it with the same approved text and
   checks as every other job - one text per patient, nothing written to its received date. Shown only when the
   agent says old_texts (switched on, or test mode). */
const ja = { lines: new Map(), own: new Set(), framed: new Set(), gates: null, words: "", busy: false, seq: 0,
             texts: new Map(), pvSeq: 0, pvTimer: null, pvFor: "", hold: new Map(), holdReasons: [],
             nt: null, ntBusy: "", ntOpen: new Map(), oldOn: false, removeReasons: [], ntWhy: "" };
const JA_STATE = {
    ok: ["✓ Marks received on Confirm", "ja-ok"], received: ["Already received - skipped", "ja-grey"],
    looking: ["Checking…", "ja-wait"], cancelled: ["Cancelled - skipped", "ja-red"],
    notfound: ["Not found - skipped", "ja-red"], bad: ["Not a job number - skipped", "ja-red"],
    error: ["Couldn't check - skipped", "ja-red"], pick: ["Glasses or contacts?", "ja-wait"],
    old: ["Never texted - texts on Confirm", "ja-old"],
};
const JA_TYPE = { glasses: ["GLASSES", "ja-type-g"], contacts: ["CONTACTS", "ja-type-c"] };

function renderJobsArrived() {
    reloadIfHubChanged();      // empty list: nothing to lose
    ja.lines = new Map(); ja.own = new Set(); ja.framed = new Set(); ja.busy = false; ja.seq += 1;
    ja.texts = new Map(); ja.pvFor = ""; clearTimeout(ja.pvTimer);
    ja.hold = new Map(); ja.nt = null; ja.ntBusy = ""; ja.ntOpen = new Map();
    view.innerHTML = `<div class="ja-page">
        <a class="btn btn-quiet btn-back" href="#/">← Home</a>
        <h1 class="page-title">Jobs arrived</h1>
        <div id="ja-mode"></div>
        <div id="ja-ntcount"></div>
        <p class="ja-how">Scan each job card - glasses or contacts. Then press Confirm once.</p>
        <form id="ja-scan" class="ja-scan" autocomplete="off">
            <input id="ja-in" type="text" inputmode="numeric" autocomplete="off" spellcheck="false"
                   placeholder="Scan a job card" aria-label="Job number">
            <button class="btn btn-quiet" type="submit">Add</button>
        </form>
        <div id="ja-list"></div>
        <section id="ja-rel" aria-label="Also waiting for a text"></section>
        <div id="ja-foot"></div>
        <section id="ja-nt" class="ja-nt-wrap" aria-label="Not texted yet"></section>
    </div>`;
    const input = document.getElementById("ja-in");
    document.getElementById("ja-scan").addEventListener("submit", (ev) => {
        ev.preventDefault();
        const v = input.value.trim();
        input.value = "";
        if (v) jaAdd(v);
        input.focus();
    });
    // keep the scanner's box focused: a tap anywhere that isn't a button goes back to it
    document.querySelector(".ja-page").addEventListener("click", (ev) => {
        if (!ev.target.closest("button, a, input, select, label, #ja-nt")) input.focus();
    });
    input.focus();
    jaDraw();
    jaLoadMode();
    jaLoadNotTexted();
}

async function jaLoadMode() {
    const seq = ja.seq;
    const r = await ciCall("/api/jobscan/status");
    if (seq !== ja.seq) return;
    if (ciLocked(r)) { ciUnlockPanel(r.data, renderJobsArrived, "Jobs arrived"); return; }
    const d = r.data || {};
    const box = document.getElementById("ja-mode");
    if (!d.ok) { box.innerHTML = `<div class="ja-banner ja-banner-red">${esc(d.error || "Not connected.")}</div>`; return; }
    ja.gates = d.gates; ja.words = d.mode_words || "";
    ja.holdReasons = Array.isArray(d.hold_reasons) ? d.hold_reasons : [];
    ja.oldOn = !!d.old_texts;
    ja.removeReasons = Array.isArray(d.remove_reasons) ? d.remove_reasons : [];
    jaDraw();
    box.innerHTML = d.gates.dry_run
        ? `<div class="ja-banner ja-banner-test"><strong>TEST MODE</strong> - nothing will be changed or texted${d.fixture ? " (fake ZZTEST jobs)" : ""}</div>`
        : `<div class="ja-banner">${esc(ja.words)}</div>`;
}

/* a scan -> "35144"; a picked / typed one -> "G35144" or "C5100"; anything else -> cleaned text */
function jaKey(v) {
    const m = /^(?:(G|C|CL)[:-]?)?(\d{1,9})$/i.exec(v);
    if (!m) return { raw: v.replace(/[^\w-]/g, "").slice(0, 20), ok: false };
    return { raw: (m[1] ? m[1][0].toUpperCase() : "") + String(parseInt(m[2], 10)), ok: true };
}

function jaHas(key) { return ja.lines.has(key); }

async function jaAdd(raw) {
    const k = jaKey(raw);
    if (!k.raw) return;
    if (!k.ok) {
        if (!jaHas(k.raw)) ja.lines.set(k.raw, { key: k.raw, id: k.raw, state: "bad", reason: "Not a job number" });
        jaDraw(); return;
    }
    // typed key already on the list, or the same number waiting to be picked
    if (/^[GC]/.test(k.raw) && jaHas(k.raw)) { jaFlash(k.raw); return; }
    if (jaHas("?" + k.raw.replace(/^[GC]/, ""))) { jaFlash("?" + k.raw.replace(/^[GC]/, "")); return; }
    const tmp = "…" + k.raw;
    if (jaHas(tmp)) return;
    ja.lines.set(tmp, { key: tmp, id: k.raw.replace(/^[GC]/, ""), state: "looking" });
    jaDraw();
    const seq = ja.seq;
    let r;
    try { r = await ciCall("/api/jobscan/lookup", { ids: [k.raw] }); } catch (e) { r = { status: 0, data: {} }; }
    if (seq !== ja.seq || !ja.lines.has(tmp)) return;
    if (ciLocked(r)) { ciUnlockPanel(r.data, renderJobsArrived, "Jobs arrived"); return; }
    const d = r.data || {};
    const line = d.ok && (d.lines || [])[0];
    if (line && line.state === "old" && line.own) ja.own.add(line.key);      // the frame answer saved at Confirm
    jaReplace(tmp, line
        ? (line.state === "pick" ? { ...line, key: "?" + line.id } : line)
        : { key: "!" + k.raw, id: k.raw, state: "error", reason: d.error || "The Hub didn't answer - scan it again." });
}

/* swap one line for another, keeping its place; a duplicate just flashes the existing one */
function jaReplace(oldKey, line) {
    const entries = [...ja.lines.entries()];
    if (line.key !== oldKey && ja.lines.has(line.key)) {
        ja.lines.delete(oldKey); jaDraw(); jaFlash(line.key); return;
    }
    ja.lines = new Map(entries.map(([k, v]) => (k === oldKey ? [line.key, line] : [k, v])));
    jaDraw();
}

function jaFlash(key) {
    const row = document.querySelector(`[data-ja-row="${CSS.escape(key)}"]`);
    if (!row) return;
    row.classList.remove("ja-flash"); void row.offsetWidth; row.classList.add("ja-flash");
}

/* a flagged own-frame glasses job nobody has answered yet: Confirm waits for it */
function jaNeedsFrame(l) {
    return l.state === "ok" && l.type === "glasses" && l.own_frame && !ja.framed.has(l.key) && !ja.hold.has(l.key);
}

/* a "Don't text" tick without a reason yet: Confirm waits for it */
function jaNeedsReason(l) { return l.state === "ok" && ja.hold.has(l.key) && !ja.hold.get(l.key); }

function jaHoldLabel(code) { const r = ja.holdReasons.find((x) => x.code === code); return r ? r.label : ""; }

function jaHoldBox(l) {
    if (!ja.holdReasons.length || !/^[GC]\d+$/.test(l.key)) return "";     // older agent: no hold
    const on = ja.hold.has(l.key);
    const code = ja.hold.get(l.key) || "";
    const pick = on ? `<select class="ja-hold-why${code ? "" : " ja-hold-need"}" data-ja-holdwhy="${esc(l.key)}" aria-label="Why not text job ${esc(l.id)}">
            <option value="">Pick a reason…</option>${ja.holdReasons.map((r) => `<option value="${esc(r.code)}"${r.code === code ? " selected" : ""}>${esc(r.label)}</option>`).join("")}</select>` : "";
    return `<div class="ja-hold"><label class="ja-hold-tick"><input type="checkbox" data-ja-hold="${esc(l.key)}"${on ? " checked" : ""}> Don't text</label>${pick}</div>`;
}

function jaReady() { return [...ja.lines.values()].filter((l) => l.state === "ok" && /^[GC]\d+$/.test(l.key)); }

/* older jobs on the list (rescanned or added from the prompt): texted on Confirm, nothing written */
function jaOld() { return ja.oldOn ? [...ja.lines.values()].filter((l) => l.state === "old" && /^[GC]\d+$/.test(l.key)) : []; }

/* "Also waiting for a text": every scanned line's related jobs, once each, not already on the list */
function jaRelated() {
    if (!ja.oldOn) return [];
    const seen = new Map();
    for (const l of ja.lines.values()) {
        for (const x of l.related || []) {
            if (!ja.lines.has(x.key) && !seen.has(x.key)) seen.set(x.key, { ...x, via: l.name || "" });
        }
    }
    return [...seen.values()];
}

function jaAddOld(key) {
    const x = jaRelated().find((y) => y.key === key);
    if (!x) return;
    ja.lines.set(x.key, { key: x.key, id: String(x.job), type: x.type, name: x.name, lens: x.what, ordered: "",
                          state: "old", reason: `Received ${x.received} - never texted`, received: x.received, relation: x.relation,
                          own: !!x.own });
    if (x.own) ja.own.add(x.key);
    jaDraw();
    document.getElementById("ja-in").focus();
}

function jaDrawRelated() {
    const box = document.getElementById("ja-rel");
    if (!box) return;
    const rel = jaRelated();
    if (!rel.length) { box.innerHTML = ""; return; }
    box.innerHTML = `<div class="ja-rel">
        <h2 class="ja-rel-title">${rel.length} more ${rel.length === 1 ? "job is" : "jobs are"} waiting for a text</h2>
        <p class="ja-rel-how">Arrived earlier, never texted. Find each one on the shelf first.</p>
        <table class="ja-table ja-rel-table">
            <thead><tr><th></th><th>Job</th><th>Patient</th><th>What</th><th class="ja-num">Arrived</th><th></th></tr></thead>
            <tbody>${rel.map((x) => `<tr>
                <td><span class="ja-chip ja-rel-chip">${esc(x.relation)}</span></td>
                <td class="ja-job">${esc(x.job)}</td>
                <td class="ja-name">${esc(x.name)}</td>
                <td>${esc(x.what)}</td>
                <td class="ja-num ja-nt-date">${esc(x.received)}</td>
                <td class="ja-nt-btns"><button type="button" class="btn ja-rel-add" data-ja-add="${esc(x.key)}">On the shelf - add</button></td>
            </tr>`).join("")}</tbody></table></div>`;
    box.querySelectorAll("[data-ja-add]").forEach((b) => b.addEventListener("click", () => jaAddOld(b.dataset.jaAdd)));
}

function jaTypeCell(type) {
    const t = JA_TYPE[type];
    return t ? `<span class="ja-type ${t[1]}">${t[0]}</span>` : `<span class="ja-type ja-type-q">?</span>`;
}

function jaRow(l) {
    if (l.state === "pick") {
        return `<tr class="ja-wait" data-ja-row="${esc(l.key)}">
            <td>${jaTypeCell("")}</td>
            <td class="ja-job">${esc(l.id)}</td>
            <td colspan="4"><div class="ja-pickq">Glasses job AND contacts order - which card is this?</div>
                <div class="ja-picks">${(l.options || []).map((o) => {
                    const t = JA_TYPE[o.type] || ["?", ""];
                    const st = (JA_STATE[o.state] || JA_STATE.error)[0];
                    return `<button type="button" class="ja-pick ${t[1]}" data-ja-pick="${esc(l.key)}" data-ja-opt="${esc(o.key)}">
                        <strong>${t[0]}</strong> · ${esc(o.name || "")}<span>${esc(o.lens || "")}${o.ordered ? " · ordered " + esc(o.ordered) : ""} · ${esc(st)}</span></button>`;
                }).join("")}</div></td>
            <td><button class="btn btn-quiet ja-x" type="button" data-ja-remove="${esc(l.key)}" aria-label="Remove job ${esc(l.id)}">Remove</button></td>
        </tr>`;
    }
    const [word0, cls] = JA_STATE[l.state] || JA_STATE.error;
    // an older job: the chip carries its one new fact, the arrival date (Fable pass, 3 Dec 2026)
    const word = l.state === "old" ? `Arrived ${l.received || "?"} - never texted` : word0;
    const extra = [];
    if (l.call) extra.push(`<span class="ja-chip ja-call">${esc(l.call)}</span>`);
    if (l.trial) extra.push(`<span class="ja-chip ja-plain">Trial</span>`);
    if (l.state === "ok" && l.type === "glasses") {
        // Mark 24 Nov 2026: one plain question instead of a "Replacement lenses" switch + hint. Optomate's own-frame
        // tick is only a hint (also ticked when the frame was left with us), so it asks; other jobs get a quiet link.
        const on = ja.own.has(l.key);
        const answered = ja.framed.has(l.key);
        const btn = (v, label, sel) => `<button type="button" class="ja-ans${sel ? " ja-ans-on" : ""}" data-ja-frame="${esc(l.key)}" data-v="${v}" aria-pressed="${sel}">${sel ? "✓ " : ""}${label}</button>`;
        if (l.own_frame || on) {
            extra.push(`<div class="ja-q${answered ? "" : " ja-q-open"}">Where is the frame?${answered ? "" : " Pick one"}</div>
                <div class="ja-ans-row">${btn("here", "Frame is here", answered && !on)}${btn("patient", "Patient has the frame", answered && on)}</div>`);
        } else {
            extra.push(`<div><button type="button" class="ja-link" data-ja-frame="${esc(l.key)}" data-v="patient">Change: patient has the frame</button></div>`);
        }
    }
    if (l.state === "old") {
        if (l.relation) extra.push(`<div class="ja-old-when">${esc(l.relation)}</div>`);
        extra.push(jaTextPreview(l.key));
        if (l.type === "glasses") {
            const on = ja.own.has(l.key);
            extra.push(`<div><button type="button" class="ja-link" data-ja-frame="${esc(l.key)}" data-v="${on ? "here" : "patient"}">${on ? "Change: frame is here" : "Change: patient has the frame"}</button></div>`);
        }
    }
    if (l.state === "ok") {
        extra.push(jaHoldBox(l));
        if (ja.hold.has(l.key)) {
            const code = ja.hold.get(l.key);
            extra.push(code ? `<div class="ja-sms ja-sms-held">Marked received - not texted: ${esc(jaHoldLabel(code))}</div>`
                            : `<div class="ja-sms ja-sms-wait">Pick why this one isn't texted</div>`);
        } else {
            extra.push(jaNeedsFrame(l) ? `<div class="ja-sms ja-sms-wait">Text: pick where the frame is first</div>` : jaTextPreview(l.key));
        }
    }
    const why = [l.state !== "bad" && l.state !== "old" && l.reason ? l.reason : "", l.note || "",
                 l.state === "received" && l.old_why ? l.old_why : ""].filter(Boolean);
    const others = (l.state === "old" ? [] : l.others || []).map((o) => o.old   // older job: said once, on the new job's row
        ? `<div class="ja-other ja-other-old">Old open job - check: ${esc(o.what)}, job ${esc(o.job)} (ordered ${esc(o.ordered || "?")})</div>`
        : `<div class="ja-other">Patient has another open order: ${esc(o.what)}, job ${esc(o.job)}</div>`).join("");
    return `<tr class="${cls}${others ? " ja-has-others" : ""}" data-ja-row="${esc(l.key)}">
        <td>${jaTypeCell(l.type)}</td>
        <td class="ja-job">${esc(l.id)}</td>
        <td class="ja-name">${esc(l.name || "")}</td>
        <td>${esc(l.lens || "")}</td>
        <td class="ja-num">${esc(l.ordered || "")}</td>
        <td><span class="ja-chip">${esc(word)}</span>${extra.join("")}${why.map((w) => `<div class="ja-why">${esc(w)}</div>`).join("")}</td>
        <td><button class="btn btn-quiet ja-x" type="button" data-ja-remove="${esc(l.key)}" aria-label="Remove job ${esc(l.id)}">Remove</button></td>
    </tr>${others ? `<tr class="${cls} ja-others-row"><td></td><td colspan="6">${others}</td></tr>` : ""}`;
}

/* What this job's patient would be texted if Confirm were pressed now (agent dry run). */
function jaTextPreview(key) {
    const t = ja.texts.get(key);
    if (!t) return `<div class="ja-sms ja-sms-wait">Text: checking…</div>`;
    if (t.message) {
        const to = /mobile ending (\d+)/.exec(t.text || "");
        // one text covering two lines (same patient): show it once, so it never reads as two texts
        const first = [...ja.texts.values()].find((y) => y.message === t.message && y.text === t.text && ja.lines.has(y.key));
        if (first && first.key !== key) return `<div class="ja-sms ja-sms-held">Same text as job ${esc(first.key.slice(1))}</div>`;
        return `<div class="ja-sms"><span class="ja-sms-to">Text to ${to ? "…" + esc(to[1]) : "the patient"}:</span><br>“${esc(t.message)}”</div>`;
    }
    return `<div class="ja-why">${esc(t.text || "No text")}</div>`;
}

/* "G35144:knows" for every ready job ticked Don't text WITH a reason (no reason = Confirm waits) */
function jaHoldList(ids) { return ids.filter((k) => ja.hold.get(k)).map((k) => `${k}:${ja.hold.get(k)}`); }

/* re-ask the agent whenever the ready list or the switches change (debounced) */
function jaPreviewSoon() {
    const ready = jaReady();
    const ids = ready.map((l) => l.key);
    const also = jaOld().map((l) => l.key);
    const own = ids.concat(also).filter((k) => ja.own.has(k));
    const hold = jaHoldList(ids);
    const sig = ids.join(",") + "|" + own.join(",") + "|" + hold.join(",") + "|" + also.join(",");
    if (sig === ja.pvFor) return;
    ja.pvFor = sig;
    ja.texts = new Map();
    clearTimeout(ja.pvTimer);
    if (!ids.length && !also.length) return;
    const seq = ++ja.pvSeq;
    ja.pvTimer = setTimeout(async () => {
        let r;
        try { r = await ciCall("/api/jobscan/preview", { ids, own, hold, also }); } catch (e) { r = { status: 0, data: {} }; }
        if (seq !== ja.pvSeq) return;
        const d = r.data || {};
        ja.texts = new Map((d.ok ? d.texts || [] : []).map((t) => [t.key, t]));
        if (!d.ok) ids.concat(also).forEach((k) => ja.texts.set(k, { key: k, text: "Couldn't preview the text - Confirm still checks everything", message: "" }));
        jaDraw();
    }, 500);
}

function jaDraw() {
    const list = document.getElementById("ja-list");
    const foot = document.getElementById("ja-foot");
    if (!list) return;
    const rows = [...ja.lines.values()];
    list.innerHTML = rows.length ? `<table class="ja-table">
        <thead><tr><th>Type</th><th>Job</th><th>Patient</th><th>Lens</th><th>Ordered</th><th>Status</th><th></th></tr></thead>
        <tbody>${rows.map(jaRow).join("")}</tbody></table>`
        : `<div class="ja-empty">No jobs scanned yet.</div>`;
    list.querySelectorAll("[data-ja-remove]").forEach((b) => b.addEventListener("click", () => {
        ja.lines.delete(b.dataset.jaRemove); ja.hold.delete(b.dataset.jaRemove); jaDraw(); document.getElementById("ja-in").focus();
    }));
    list.querySelectorAll("[data-ja-hold]").forEach((b) => b.addEventListener("change", () => {
        const k = b.dataset.jaHold;
        if (b.checked) ja.hold.set(k, ja.hold.get(k) || ""); else ja.hold.delete(k);
        jaDraw();
        const sel = document.querySelector(`[data-ja-holdwhy="${CSS.escape(k)}"]`);
        if (sel) sel.focus();
    }));
    list.querySelectorAll("[data-ja-holdwhy]").forEach((s) => s.addEventListener("change", () => {
        ja.hold.set(s.dataset.jaHoldwhy, s.value || ""); jaDraw(); document.getElementById("ja-in").focus();
    }));
    list.querySelectorAll("[data-ja-frame]").forEach((b) => b.addEventListener("click", () => {
        const k = b.dataset.jaFrame;
        if (b.dataset.v === "patient") ja.own.add(k); else ja.own.delete(k);
        ja.framed.add(k);
        jaDraw(); document.getElementById("ja-in").focus();
    }));
    list.querySelectorAll("[data-ja-pick]").forEach((b) => b.addEventListener("click", () => {
        const l = ja.lines.get(b.dataset.jaPick);
        const opt = l && (l.options || []).find((o) => o.key === b.dataset.jaOpt);
        if (opt) jaReplace(b.dataset.jaPick, { ...opt });
        document.getElementById("ja-in").focus();
    }));
    jaPreviewSoon();
    jaDrawRelated();
    if (ja.nt) jaDrawNotTexted();
    const ready = jaReady();
    const n = ready.length;
    const no = jaOld().length;
    const nc = ready.filter((l) => l.type === "contacts").length;
    const waiting = rows.some((l) => l.state === "looking");
    const picks = rows.filter((l) => l.state === "pick").length;
    const frames = rows.filter(jaNeedsFrame).length;
    const reasons = rows.filter(jaNeedsReason).length;
    const what = nc && nc < n ? `${n - nc} glasses + ${nc} contacts` : `${n} ${nc ? "contacts order" : "job"}${n === 1 ? "" : "s"}`;
    const olds = `${no} older job${no === 1 ? "" : "s"}`;
    const label = reasons ? `Pick a reason for ${reasons} "Don't text" job${reasons === 1 ? "" : "s"} first`
        : frames ? `Answer ${frames} frame question${frames === 1 ? "" : "s"} first`
        : n && no ? `Confirm ${what} + text ${olds}` : no ? `Text ${olds}` : `Confirm ${what}`;
    foot.innerHTML = `${picks ? `<div class="ja-banner ja-banner-test">${picks} line${picks === 1 ? "" : "s"} need${picks === 1 ? "s" : ""} Glasses or Contacts picked first - ${picks === 1 ? "it is" : "they are"} left out until then.</div>` : ""}
        <button id="ja-go" class="btn ja-go" type="button" ${(n || no) && !waiting && !ja.busy && !frames && !reasons ? "" : "disabled"}>
        ${label}</button><div id="ja-msg"></div>`;
    document.getElementById("ja-go").addEventListener("click", jaConfirm);
}

function jaDialogText(ready, old) {
    const g = ja.gates || { dry_run: true };
    const n = ready.length;
    const no = (old || []).length;
    const nc = ready.filter((l) => l.type === "contacts").length;
    const ng = n - nc;
    const ncall = ready.filter((l) => l.call).length;
    const jobs = `${n + no} order${n + no === 1 ? "" : "s"}`;
    if (g.dry_run) return `TEST MODE: show what would happen for ${jobs}.\n\nNothing will be changed in Optomate and no texts will be sent.`;
    const parts = [];
    if (ng) parts.push(g.write_live ? `GLASSES: mark ${ng} job${ng === 1 ? "" : "s"} received in Optomate (tilt and wrap become 0; the old values go in the job's comments).`
                                    : `GLASSES: Optomate will NOT be changed (writes are switched off).`);
    if (nc) parts.push(g.cl_write_live ? `CONTACTS: mark ${nc} order${nc === 1 ? "" : "s"} received in Optomate.`
                                       : `CONTACTS: Optomate will NOT be changed (contacts writes are switched off).`);
    // older jobs: texted now; a glasses job also gets the usual text-result note; its received date is not changed
    if (no) parts.push(`OLDER JOBS: text ${no} job${no === 1 ? "" : "s"} already marked received (glasses jobs get the usual note saying if the text went; the received date is not changed):\n` +
        old.map((l) => `  ${l.id} ${l.name || ""} - arrived ${l.received || "?"}`).join("\n"));
    if (g.sms === "live") {
        parts.push(`TEXTS: one text per patient, covering all their orders marked received here and naming their other open orders (no mobile or already texted = skipped).`);
        if (nc && g.cl_sms !== "live") parts.push(`Contacts orders are left out of texts (contacts texts are switched off).`);
    } else if (g.sms === "test") parts.push(`Texts go to the test phone only, not to patients.`);
    else parts.push(`No texts will be sent (texts are switched off).`);
    const nown = ready.filter((l) => ja.own.has(l.key) && !ja.hold.has(l.key)).length;
    if (nown) parts.push(`${nown} replacement-lens job${nown === 1 ? " gets" : "s get"} the "bring in your glasses" text.`);
    const held = ready.filter((l) => ja.hold.get(l.key));
    if (held.length) parts.push(`DON'T TEXT: ${held.length} order${held.length === 1 ? " is" : "s are"} marked received with NO text:\n` +
        held.map((l) => `  ${l.id} ${l.name || ""} - ${jaHoldLabel(ja.hold.get(l.key))}`).join("\n"));
    const sibs = ready.filter((l) => !ja.hold.has(l.key) && (ja.texts.get(l.key) || {}).code === "other_held");
    if (sibs.length) parts.push(`ALSO NOT TEXTED: ${sibs.map((l) => l.id).join(", ")} - same patient as a "Don't text" job. Text it later from Not texted yet.`);
    if (ncall) parts.push(`${ncall} ortho-K / scleral order${ncall === 1 ? " gets" : "s get"} NO text - call ${ncall === 1 ? "that patient" : "those patients"}.`);
    if (g.write_live || g.sms === "live" || no) parts.push(`This can't be undone.`);
    return parts.join("\n\n");
}

async function jaConfirm() {
    const ready = jaReady();
    const old = jaOld();
    if (ja.busy || !(ready.length || old.length)) return;
    if ([...ja.lines.values()].some(jaNeedsFrame)) return;     // a frame question is still open
    if ([...ja.lines.values()].some(jaNeedsReason)) return;    // a Don't text tick has no reason yet
    const asked = Date.now();
    if (!window.confirm(jaDialogText(ready, old))) {
        // a "No" faster than anyone can read = the browser blocked the box, not staff
        if (Date.now() - asked < 80) document.getElementById("ja-msg").innerHTML =
            errorPanel("The browser didn't show the confirm box. Refresh the page (F5), scan again, then Confirm.");
        document.getElementById("ja-in").focus(); return;
    }
    ja.busy = true;
    const btn = document.getElementById("ja-go");
    btn.disabled = true;
    document.getElementById("ja-msg").innerHTML = `<div class="ci-muted">Working… don't close this page.</div>`;
    const ids = ready.map((l) => l.key);           // typed: G35144 / C5100 - never a bare number
    let r;
    const own = ids.filter((k) => ja.own.has(k));
    const hold = jaHoldList(ids);
    const also = old.map((l) => l.key);            // older jobs: re-checked and texted by the agent, nothing written
    own.push(...also.filter((k) => ja.own.has(k)));
    try { r = await ciCall("/api/jobscan/confirm", { ids, expected: ids.length + also.length, own, hold, also }); }
    catch (e) { r = { status: 0, data: { error: "The Hub didn't answer. Scan the cards again: finished jobs show grey." } }; }
    ja.busy = false;
    if (ciLocked(r)) { ciUnlockPanel(r.data, renderJobsArrived, "Jobs arrived"); return; }
    const d = r.data || {};
    if (!d.ok) { document.getElementById("ja-msg").innerHTML = errorPanel(d.error || "That didn't go through."); jaDraw(); return; }
    jaResults(d);
}

const JA_OUT = { done: ["Done", "ja-ok"], would: ["Would do", "ja-wait"], skipped: ["Skipped", "ja-grey"], failed: ["Failed", "ja-red"] };

function jaResults(d) {
    const c = d.counts || {};
    const calls = (d.results || []).filter((x) => x.call).length;
    const head = d.nothing_changed
        ? `<div class="ja-banner ja-banner-test"><strong>TEST MODE - nothing was changed</strong></div>
           <div class="ja-answer">${c.would || 0} would be marked received${c.old ? ` · ${c.old} older job${c.old === 1 ? "" : "s"}` : ""}</div>`
        : `<div class="ja-answer">${c.done || c.old ? "" : "0 marked received · "}${c.done ? `${c.done} marked received · ` : ""}${c.old ? `${c.old} older job${c.old === 1 ? "" : "s"} · ` : ""}${d.texted || 0} texted${d.held ? ` · ${d.held} not texted (Don't text)` : ""}${c.failed ? ` · <span class="ja-bad">${c.failed} failed</span>` : ""}${calls ? ` · <span class="ja-callword">${calls} to call</span>` : ""}</div>`;
    view.innerHTML = `<div class="ja-page">
        <a class="btn btn-quiet btn-back" href="#/">← Home</a>
        <h1 class="page-title">Jobs arrived</h1>
        ${head}
        <table class="ja-table ja-results">
            <thead><tr><th>Type</th><th>Job</th><th>Patient</th><th>Result</th><th>Optomate</th><th>Text</th></tr></thead>
            <tbody>${(d.results || []).map((x) => {
                // an older job's result is its text: Texted / Would text / Not texted (Fable pass, 3 Dec 2026)
                const [word, cls] = x.outcome === "old"
                    ? (x.sms_id ? ["Texted", "ja-ok"] : d.nothing_changed || /^(Would|Test) text/.test(x.text || "") ? ["Would text", "ja-wait"] : ["Not texted", "ja-grey"])
                    : JA_OUT[x.outcome] || JA_OUT.failed;
                return `<tr class="${cls}">
                    <td>${jaTypeCell(x.type)}</td>
                    <td class="ja-job">${esc(x.id)}</td>
                    <td class="ja-name">${esc(x.name)}${(x.old ? [] : x.others || []).map((o) => `<div class="ja-other${o.old ? " ja-other-old" : ""}">${o.old ? "Old open job - check" : "Still open"}: ${esc(o.what)}, job ${esc(o.job)}</div>`).join("")}</td>
                    <td><span class="ja-chip">${esc(word)}</span></td>
                    <td>${esc(x.write)}</td>
                    <td>${x.summary ? `<div class="ja-summary">${esc(x.summary)}</div>` : x.own ? `<span class="ja-chip ja-plain">Patient has the frame</span> ` : ""}${x.summary ? "" : x.call ? `<span class="ja-chip ja-call">${esc(x.text)}</span>` : esc(x.text)}${x.message ? `<div class="ja-sms">“${esc(x.message)}”</div>` : ""}${x.job_note ? `<div class="ja-why">${esc(x.job_note)}</div>` : ""}</td>
                </tr>`; }).join("")}</tbody></table>
        <button class="btn ja-go" type="button" id="ja-again">Scan more jobs</button>
        <section id="ja-nt" class="ja-nt-wrap" aria-label="Not texted yet"></section>
    </div>`;
    jaLoadNotTexted();
    document.getElementById("ja-again").addEventListener("click", renderJobsArrived);
}

/* --- Not texted yet (25 Nov 2026) -------------------------------------------------------- */
const JA_NT_RED = new Set(["undelivered", "failed", "uncertain", "never_confirmed"]);
const JA_NT_GREY = new Set(["held", "not_on_page", "other_held"]);

function jaNtTone(code) { return JA_NT_RED.has(code) ? "ja-nt-red" : JA_NT_GREY.has(code) ? "ja-nt-grey" : "ja-nt-amber"; }

async function jaLoadNotTexted(msg) {
    const box = document.getElementById("ja-nt");
    if (!box) return;
    const seq = ja.seq;
    if (!ja.nt) box.innerHTML = `<h2 class="ja-nt-title">Not texted yet</h2><div class="ci-muted">Checking…</div>`;
    let r;
    try { r = await ciCall("/api/jobscan/nottexted"); } catch (e) { r = { status: 0, data: {} }; }
    if (seq !== ja.seq || !document.getElementById("ja-nt")) return;
    if (ciLocked(r)) return;            // the scan panel above already asks to unlock
    const d = r.data || {};
    if (!d.ok) {
        // an agent without the list (not merged yet) or Optomate down: say so, never break the scan page
        document.getElementById("ja-nt").innerHTML = `<h2 class="ja-nt-title">Not texted yet</h2><div class="ja-why">${esc(d.error || "The list isn't available.")}</div>`;
        return;
    }
    ja.nt = d;
    jaDrawNotTexted(msg);
}

function jaDrawNotTexted(msg) {
    const box = document.getElementById("ja-nt");
    const d = ja.nt;
    if (!box || !d) return;
    // a job already added above as an older job is texted by Confirm: not offered a second way here
    const onList = document.getElementById("ja-list") ? new Set(jaOld().map((l) => l.key)) : new Set();
    const rows = (d.rows || []).filter((x) => !onList.has(x.key));
    const test = d.gates && d.gates.dry_run;
    const row = (x) => {
        const open = ja.ntOpen.get(x.key);
        const busy = ja.ntBusy === x.key;
        let panel = "";
        if (open && open.state === "loading") panel = `<div class="ja-sms ja-sms-wait">Getting the text…</div>`;
        else if (open && open.state === "preview") {
            panel = open.message
                ? `${jaNtCovers(x.key, open)}<div class="ja-sms"><span class="ja-sms-to">Text to ${open.tail ? "…" + esc(open.tail) : "the patient"}:</span><br>“${esc(open.message)}”</div>
                   <div class="ja-nt-acts"><button type="button" class="btn ja-nt-send" data-nt-send="${esc(x.key)}"${busy ? " disabled" : ""}>${busy ? "Sending…" : "Send this text"}</button>
                   <button type="button" class="btn btn-quiet" data-nt-cancel="${esc(x.key)}">Cancel</button></div>`
                : `${jaNtCovers(x.key, open)}<div class="ja-why">${esc(open.text || "No text")}</div><div class="ja-nt-acts"><button type="button" class="btn btn-quiet" data-nt-cancel="${esc(x.key)}">Close</button></div>`;
        }
        return `<tr class="${jaNtTone(x.code)}" data-nt-row="${esc(x.key)}">
            <td class="ja-num ja-nt-date">${esc(x.received)}</td>
            <td class="ja-job">${esc(x.job)}<div>${jaTypeCell(x.type)}</div></td>
            <td class="ja-name">${esc(x.name)}</td>
            <td>${esc(x.what)}</td>
            <td><span class="ja-nt-reason">${esc(x.reason)}</span>${panel}${ja.ntWhy === x.key ? jaNtWhyBox(x.key) : ""}</td>
            <td class="ja-nt-btns">${x.can_text && !open ? `<button type="button" class="btn btn-quiet" data-nt-text="${esc(x.key)}">Text now</button>` : ""}
                ${ja.ntWhy === x.key ? "" : `<button type="button" class="btn btn-quiet" data-nt-remove="${esc(x.key)}">No text needed</button>`}</td>
        </tr>`;
    };
    const n = Math.max(0, (d.total || 0) - ((d.rows || []).length - rows.length));
    const span = (d.days || 30) >= 365 ? "the last year" : `the last ${d.days || 30} days`;
    jaNtCount(n);
    box.innerHTML = `<h2 class="ja-nt-title">Not texted yet <span class="ja-nt-n">${n}</span></h2>
        <p class="ja-how">Arrived in ${esc(span)}, not collected, no text delivered. A job leaves once it's texted, or when you pick why no text is needed.${test ? " TEST MODE - nothing is sent or saved." : ""}</p>
        ${msg ? `<div class="ja-nt-msg">${esc(msg)}</div>` : ""}
        ${rows.length ? `<div class="ja-nt-key"><span class="ja-nt-red">Text didn't reach them</span><span class="ja-nt-amber">Call or check</span><span class="ja-nt-grey">Staff chose / done in Optomate</span></div>
        <table class="ja-table ja-nt">
            <thead><tr><th>Received</th><th>Job</th><th>Patient</th><th>What</th><th>Reason</th><th></th></tr></thead>
            <tbody>${rows.map(row).join("")}</tbody></table>
        ${d.more ? `<div class="ja-why">${d.more} more not shown - the oldest. Clear the ones above first.</div>` : ""}`
        : `<div class="ja-empty">Everyone who arrived in ${esc(span)} has had their text.</div>`}`;
    box.querySelectorAll("[data-nt-text]").forEach((b) => b.addEventListener("click", () => jaNtPreview(b.dataset.ntText)));
    box.querySelectorAll("[data-nt-cancel]").forEach((b) => b.addEventListener("click", () => { ja.ntOpen.delete(b.dataset.ntCancel); jaDrawNotTexted(); }));
    box.querySelectorAll("[data-nt-send]").forEach((b) => b.addEventListener("click", () => jaNtSend(b.dataset.ntSend)));
    box.querySelectorAll("[data-nt-remove]").forEach((b) => b.addEventListener("click", () => { ja.ntWhy = b.dataset.ntRemove; jaDrawNotTexted(); }));
    box.querySelectorAll("[data-nt-why]").forEach((b) => b.addEventListener("click", () => jaNtRemove(b.dataset.ntWhy, b.dataset.why)));
    box.querySelectorAll("[data-nt-whycancel]").forEach((b) => b.addEventListener("click", () => { ja.ntWhy = ""; jaDrawNotTexted(); }));
    box.querySelectorAll("[data-nt-own]").forEach((b) => b.addEventListener("click", () => {
        const p = ja.ntOpen.get(b.dataset.ntOwn);
        if (!p) return;
        const own = new Set(p.own || []);
        if (own.has(b.dataset.ntJob)) own.delete(b.dataset.ntJob); else own.add(b.dataset.ntJob);
        jaNtPreview(b.dataset.ntOwn, own);                  // re-preview: the text changes with the answer
    }));
}

function jaNtRow(key) { return ((ja.nt && ja.nt.rows) || []).find((x) => x.key === key); }

/* Text now, step 1: the exact text (agent dry run - nothing sent). The agent's ONE text covers every job
   of that patient still on this list ("covers"); each glasses job shows whether the patient has the frame
   (the answer saved at Confirm), and staff can change it here before sending (review, 25 Nov 2026). */
async function jaNtPreview(key, own) {
    const prev = ja.ntOpen.get(key);
    ja.ntOpen.set(key, { ...(prev || {}), state: "loading" }); jaDrawNotTexted();
    let r;
    const body = own ? { key, own: [...own] } : { key };
    try { r = await ciCall("/api/jobscan/textnow", body); } catch (e) { r = { status: 0, data: {} }; }
    const d = r.data || {};
    const all = d.ok ? (d.results || []) : [];
    const res = all.find((x) => x.message) || all[0];
    const tail = res && /mobile ending (\d+)/.exec(res.text || "");
    const covers = d.covers || [];
    ja.ntOpen.set(key, res ? { state: "preview", message: res.message || "", text: res.text || res.write || "",
                               tail: tail ? tail[1] : "", covers, own: new Set(covers.filter((c) => c.own).map((c) => c.key)) }
                           : { state: "preview", message: "", text: d.error || "Couldn't get the text - try again.", covers: [], own: new Set() });
    jaDrawNotTexted();
}

function jaNtCovers(key, p) {
    if (!p.covers || !p.covers.length) return "";
    const many = p.covers.length > 1;
    return `<div class="ja-nt-covers">${many ? `<strong>One text for ${p.covers.length} jobs:</strong>` : ""}${p.covers.map((c) =>
        `<div class="ja-nt-cover">Job ${esc(c.job)} · ${esc(c.what)}${c.type === "glasses"
            ? ` <button type="button" class="ja-ans${p.own.has(c.key) ? " ja-ans-on" : ""}" data-nt-own="${esc(key)}" data-nt-job="${esc(c.key)}" aria-pressed="${p.own.has(c.key)}">${p.own.has(c.key) ? "✓ " : ""}Patient has the frame</button>` : ""}</div>`).join("")}</div>`;
}

/* Text now, step 2: send it - the confirm box shows the exact text and says it can't be undone */
async function jaNtSend(key) {
    const p = ja.ntOpen.get(key);
    const x = jaNtRow(key);
    if (!p || !p.message || ja.ntBusy) return;
    const test = ja.nt && ja.nt.gates && ja.nt.gates.dry_run;
    const jobs = (p.covers || []).map((c) => c.job).join(", ") || (x ? x.job : key);
    const ask = test ? `TEST MODE: show what would happen for job ${jobs}.\n\nNothing will be sent.`
        : `Send this ONE text to the mobile ending ${p.tail || "?"} (job ${jobs})?\n\n“${p.message}”\n\nThis can't be undone.`;
    if (!window.confirm(ask)) return;
    ja.ntBusy = key; jaDrawNotTexted();
    let r;
    try { r = await ciCall("/api/jobscan/textnow", { key, send: true, own: [...(p.own || [])] }); }
    catch (e) { r = { status: 0, data: {} }; }
    ja.ntBusy = "";
    const d = r.data || {};
    const res = d.ok && ((d.results || []).find((y) => y.key === key) || (d.results || [])[0]);
    ja.ntOpen.delete(key);
    const said = res ? `Job ${jobs}: ${res.text || res.write || "done"}${res.job_note ? " · " + res.job_note : ""}`
                     : (d.error || "That didn't go through - refresh the list before trying again.");
    jaLoadNotTexted(said);
}

/* "No text needed" (Mark, 3 Dec 2026: a running reminder - a job leaves once texted, or once staff say why it needs
   no text). One question, the answers are the buttons; the reason, name and time are logged by the agent. */
function jaNtWhyBox(key) {
    const rs = ja.removeReasons.length ? ja.removeReasons : [{ code: "called", label: "Called them" }];
    return `<div class="ja-nt-why"><div class="ja-q">Why no text?</div><div class="ja-ans-row">${rs.map((r) =>
        `<button type="button" class="ja-ans" data-nt-why="${esc(key)}" data-why="${esc(r.code)}">${esc(r.label)}</button>`).join("")}
        <button type="button" class="ja-link" data-nt-whycancel="1">Cancel</button></div></div>`;
}

/* the box's count at the top of the page: nobody scrolls to a list nobody mentions */
function jaNtCount(n) {
    const el = document.getElementById("ja-ntcount");
    if (!el) return;
    el.innerHTML = n ? `<button type="button" class="ja-ntcount">${n} job${n === 1 ? "" : "s"} arrived but not texted - see the list below</button>` : "";
    const b = el.querySelector("button");
    if (b) b.addEventListener("click", () => document.getElementById("ja-nt").scrollIntoView({ behavior: "smooth", block: "start" }));
}

async function jaNtRemove(key, why) {
    const x = jaNtRow(key);
    ja.ntWhy = "";
    let r;
    try { r = await ciCall("/api/jobscan/remove", { key, why }); } catch (e) { r = { status: 0, data: {} }; }
    const d = r.data || {};
    if (d.ok && ja.nt) {
        ja.nt.rows = (ja.nt.rows || []).filter((y) => y.key !== key);       // gone straight away (test mode too)
        ja.nt.total = Math.max(0, (ja.nt.total || 1) - 1);
    }
    jaDrawNotTexted(d.ok ? `Job ${x ? x.job : key} taken off the list${d.saved === false ? " (TEST MODE - not saved)" : ""}.${why === "collected" ? " Mark it collected in Optomate too." : ""}`
                         : (d.error || "Couldn't remove it - try again."));
}

/* --- Go ---------------------------------------------------------------------------- */

initStaffPicker();
route();

/* --- To do + Waiting on Mark (work queue, 5 Nov 2026) --------------------------------------
   One list of manual jobs and the questions waiting on Mark. Server: hub/workqueue.py.
   Staff-locked like Check-in (items can name patients). Everything goes through esc().
   Yes / Not now ONLY records Mark's answer in the list - it never sends, merges or runs anything. */

const wq = { tab: "todo", owner: null, data: null, busy: false };

function wqAge(r) {
    if (r.age_days === null || r.age_days === undefined) return `<span class="wq-age wq-unknown">date unknown</span>`;
    const d = r.age_days;
    const label = d === 0 ? "today" : d === 1 ? "1 day" : `${d} days`;
    return `<span class="wq-age${r.stale ? " wq-stale" : ""}">${esc(label)}${r.oldest ? "<small>Oldest</small>" : ""}</span>`;
}

function wqDate(iso) {
    if (!iso) return "date unknown";
    const d = new Date(String(iso).length <= 10 ? iso + "T00:00:00" : iso);
    return isNaN(d) ? esc(iso) : d.toLocaleDateString("en-AU", { day: "numeric", month: "short" });
}

function wqWhen(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    return isNaN(d) ? "" : d.toLocaleDateString("en-AU", { day: "numeric", month: "short" }) + " " +
        d.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" });
}

async function renderWorkQueue(forceState) {
    if (!forceState) {
        view.innerHTML = `<div class="loading-panel">Getting the list…</div>`;
        const r = await ciCall("/api/workqueue");
        if (ciLocked(r)) { ciUnlockPanel(r.data, () => renderWorkQueue(), "To do"); return; }
        if (r.status !== 200) { view.innerHTML = errorPanel(r.data.error || "Couldn't get the list."); return; }
        wq.data = r.data;
    } else {
        wq.data = forceState;
    }
    const d = wq.data;
    if (wq.owner === null) wq.owner = d.owners.includes(d.me) ? d.me : "All";
    const isMark = d.me === "Mark";

    const mine = wq.owner === "All" ? d.todos : d.todos.filter((r) => r.owner === wq.owner);
    const oldest = mine.find((r) => r.age_days !== null);
    const who = wq.owner === "All" ? "Everyone" : wq.owner;
    const answer = wq.tab === "ask"
        ? (d.waiting_on_mark ? `${d.waiting_on_mark} waiting on Mark` : "Nothing waiting on Mark")
        : (mine.length ? `${who}: ${mine.length} ${mine.length === 1 ? "job" : "jobs"} to do` : `${who}: nothing to do`);
    const sub = wq.tab === "ask" ? "" : (oldest && oldest.age_days > 0
        ? `Oldest is ${oldest.age_days} ${oldest.age_days === 1 ? "day" : "days"} old.` : "");

    const chip = (name, n) => `<button class="wq-chip" data-owner="${esc(name)}" aria-pressed="${wq.owner === name}">${esc(name)}<span class="wq-n">${n}</span></button>`;
    const chips = chip("All", d.total_open) + d.owners.map((o) => chip(o, d.counts[o] || 0)).join("");

    const todoRow = (r) => `<tr data-id="${esc(r.id)}">
        <td data-label="Waiting">${wqAge(r)}</td>
        <td data-label="Job"><div class="wq-what">${esc(r.text)}${r.came_back ? `<span class="wq-tag">came back</span>` : ""}</div>
            ${r.detail ? `<div class="wq-detail">${esc(r.detail)}</div>` : ""}</td>
        <td data-label="Owner" class="wq-meta">${esc(r.owner)}</td>
        <td data-label="From" class="wq-meta">${esc(r.source || "")}${r.seen_count > 1 ? `<br>Seen ${r.seen_count} times, last ${esc(wqDate(r.last_seen))}` : ""}</td>
        <td class="wq-act wq-actions"><button class="wq-btn" data-act="done">Done</button></td>
    </tr>`;

    const doneRow = (r) => `<tr data-id="${esc(r.id)}"><td>${esc(r.text)}</td>
        <td class="wq-meta">${esc(r.done_by || "")}</td><td class="wq-meta">${esc(wqWhen(r.done_at))}</td>
        <td class="wq-act"><button class="wq-btn wq-btn-quiet" data-act="reopen">Not done after all</button></td></tr>`;

    const askRow = (r) => `<tr data-id="${esc(r.id)}">
        <td data-label="Asked" class="wq-meta">${esc(wqDate(r.first_seen))}</td>
        <td data-label="Question"><div class="wq-ask">${esc(r.text)}</div>
            ${r.recommendation ? `<div class="wq-rec"><b>Recommended:</b> ${esc(r.recommendation)}</div>` : ""}
            ${r.detail ? `<div class="wq-detail">${esc(r.detail)}</div>` : ""}</td>
        <td data-label="From" class="wq-meta">${esc(r.origin || r.source || "")}</td>
        <td class="wq-act wq-actions">
            <button class="wq-btn" data-act="yes" ${isMark ? "" : "disabled"}>Yes</button>
            <button class="wq-btn wq-btn-grey" data-act="not_now" ${isMark ? "" : "disabled"}>Not now</button></td>
    </tr>`;

    const answeredRow = (r) => `<tr data-id="${esc(r.id)}"><td>${esc(r.text)}</td>
        <td>${r.answer === "yes" ? `<span class="wq-yes">Yes</span>` : `<span class="wq-notnow">Not now</span>`}</td>
        <td class="wq-meta">${esc(r.answered_by || "")} ${esc(wqWhen(r.answered_at))}</td>
        <td class="wq-act"><button class="wq-btn wq-btn-quiet" data-act="undo_answer" ${isMark ? "" : "disabled"}>Undo</button></td></tr>`;

    const todoBody = `
        <form id="wq-add" class="wq-add">
            <input id="wq-text" type="text" maxlength="300" autocomplete="off" aria-label="New job"
                   placeholder="Add a job - e.g. Ring Hoya about the missing credit">
            <select id="wq-owner" aria-label="Owner">${d.owners.map((o) =>
                `<option${o === (wq.owner !== "All" ? wq.owner : "Unassigned") ? " selected" : ""}>${esc(o)}</option>`).join("")}</select>
            <button class="btn" type="submit">Add</button>
        </form>
        ${mine.length ? `<table class="wq-table"><thead><tr><th>Waiting</th><th>Job</th><th>Owner</th><th>From</th><th></th></tr></thead>
            <tbody>${mine.map(todoRow).join("")}</tbody></table>`
            : `<div class="wq-empty">Nothing to do here. Well done.</div>`}
        ${d.done.length ? `<details class="wq-done-list"><summary class="wq-meta">Done recently (${d.done.length}) - kept with who and when</summary>
            <table class="wq-table"><tbody>${d.done.map(doneRow).join("")}</tbody></table></details>` : ""}`;

    const askBody = `
        <div class="wq-note"><b>Yes and Not now only save Mark's answer here.</b>
            They do not merge, send, or change anything. The Claude session that asked reads the answer and carries on from there.
            ${isMark ? "" : "<br>Only Mark can answer: pick Mark in <i>Who's using this?</i> at the top."}</div>
        ${d.asks.length ? `<table class="wq-table"><thead><tr><th>Asked</th><th>Question and recommendation</th><th>From</th><th>Answer</th></tr></thead>
            <tbody>${d.asks.map(askRow).join("")}</tbody></table>`
            : `<div class="wq-empty">Nothing waiting on Mark.</div>`}
        ${d.answered.length ? `<details class="wq-done-list"><summary class="wq-meta">Answered (${d.answered.length})</summary>
            <table class="wq-table"><tbody>${d.answered.map(answeredRow).join("")}</tbody></table></details>` : ""}`;

    view.innerHTML = `
        <a class="btn btn-quiet btn-back" href="#/">← Home</a>
        <h1 class="page-title">To do</h1>
        <div class="card">
            <div class="wq-answer">${esc(answer)}${sub ? `<small>${esc(sub)}</small>` : ""}</div>
            <div class="wq-tabs">
                <button class="wq-tab" data-tab="todo" aria-pressed="${wq.tab === "todo"}">To do<span class="wq-n">${d.total_open}</span></button>
                <button class="wq-tab" data-tab="ask" aria-pressed="${wq.tab === "ask"}">Waiting on Mark<span class="wq-n">${d.waiting_on_mark}</span></button>
            </div>
            ${wq.tab === "todo" ? `<div class="wq-chips" role="group" aria-label="Whose jobs">${chips}</div>` : ""}
            <div id="wq-msg" class="wq-msg" role="alert"></div>
            ${wq.tab === "todo" ? todoBody : askBody}
        </div>`;

    const say = (m) => { const el = document.getElementById("wq-msg"); if (el) el.textContent = m; };
    view.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => { wq.tab = b.dataset.tab; renderWorkQueue(wq.data); }));
    view.querySelectorAll("[data-owner]").forEach((b) => b.addEventListener("click", () => { wq.owner = b.dataset.owner; renderWorkQueue(wq.data); }));
    const send = async (body) => {
        if (wq.busy) return;
        wq.busy = true;
        try {
            const r = await ciCall("/api/workqueue", body);
            if (ciLocked(r)) { ciUnlockPanel(r.data, () => renderWorkQueue(), "To do"); return; }
            if (r.status !== 200) { say(r.data.error || "That didn't work."); return; }
            renderWorkQueue(r.data);
        } finally { wq.busy = false; }
    };
    view.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", () => {
        send({ action: b.dataset.act, id: b.closest("tr").dataset.id });
    }));
    const f = document.getElementById("wq-add");
    if (f) f.addEventListener("submit", (ev) => {
        ev.preventDefault();
        const t = document.getElementById("wq-text").value.trim();
        if (!t) { say("Type what needs doing first."); return; }
        send({ action: "add", text: t, owner: document.getElementById("wq-owner").value });
    });
}
