// Content plan page. One login per person (username and password) opens the page and lets them make changes:
// the item list and previews are encrypted under a content key that each person's password unwraps in the browser
// (items.enc), and the same login is checked by the Google Sheet's Apps Script (config.js) for every read and change,
// which it records under their name.
(() => {
  const API = (window.PLAN_API || "").trim();
  const STATUSES = ["Ready for review", "Approved", "Scheduled", "Published", "Hold"];
  const HI = {"Ready for review": "To review", "Approved": "Approved", "Scheduled": "Scheduled", "Published": "Published", "Hold": "On hold"};
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const $ = (s, el = document) => el.querySelector(s);
  let items = [], state = {}, filter = "all";
  const TABS = [["all", "All", "All"], ["reels", "Reels / Shorts", "Reels"], ["cards", "Cards / Posts", "Cards"], ["timeline", "Timeline", "Timeline"]];
  let tab = TABS.some((t) => "#" + t[0] === location.hash) ? location.hash.slice(1) : "all";
  const kind = (it) => (it.media.some((m) => m.kind === "video") ? "reels" : "cards");
  const inTab = (it) => tab === "all" || tab === "timeline" || kind(it) === tab;
  const me = {user: "", code: "", ok: false};
  const canEdit = () => !!(API && me.ok);
  const call = (body) => fetch(API, {method: "POST", body: JSON.stringify(body)}).then((r) => r.json());

  const toast = (msg, err) => {
    const t = $("#toast"); t.textContent = msg; t.className = "toast show" + (err ? " err" : "");
    clearTimeout(toast.h); toast.h = setTimeout(() => (t.className = "toast"), 2200);
  };
  const val = (it, k) => (state[it.id] && state[it.id][k] != null && state[it.id][k] !== "" ? state[it.id][k] : (it.defaults[k] ?? ""));
  const order = (it) => Number(val(it, "order")) || 999;

  // ---- unlocking: the item list and every preview are AES-256-GCM under a key from the password ----
  let key = null;
  const b64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
  async function unwrap(pw, w, iter) {  // one person's password -> the content key
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveKey"]);
    const kek = await crypto.subtle.deriveKey({name: "PBKDF2", salt: b64(w.salt), iterations: iter, hash: "SHA-256"},
      base, {name: "AES-GCM", length: 256}, false, ["decrypt"]);
    const raw = await crypto.subtle.decrypt({name: "AES-GCM", iv: b64(w.iv)}, kek, b64(w.wk));
    return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  }
  const open = (k, iv, ct) => crypto.subtle.decrypt({name: "AES-GCM", iv}, k, ct);
  const urls = new Map();
  function mediaUrl(m) {  // m = {src, mime}: fetch, decrypt, hand back a blob URL (once per file)
    if (!urls.has(m.src)) urls.set(m.src, fetch(m.src).then((r) => r.arrayBuffer()).then(async (buf) => {
      const plain = await open(key, new Uint8Array(buf, 0, 12), new Uint8Array(buf, 12));
      return URL.createObjectURL(new Blob([plain], {type: m.mime}));
    }));
    return urls.get(m.src);
  }
  const seen = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    seen.unobserve(e.target);
    mediaUrl(JSON.parse(e.target.dataset.m)).then((u) => (e.target.src = u));
  }), {rootMargin: "600px"});

  function askLogin(err) {
    return new Promise((res) => {
      const d = $("#signin");
      $("#inPass").value = "";
      $("#unlockErr").hidden = !err;
      d.oncancel = (e) => e.preventDefault();  // the page shows nothing until someone signs in
      d.onclose = () => res({user: $("#inUser").value.trim().toLowerCase(), pw: $("#inPass").value, remember: $("#inRemember").checked});
      d.showModal();
      $(err ? "#inPass" : "#inUser").focus();
    });
  }

  async function load() {
    const enc = await fetch("items.enc", {cache: "no-store"}).then((r) => r.json());
    let user = localStorage.getItem("plan.user") || "", pw = localStorage.getItem("plan.code") || "", remember = true, err = false;
    for (;;) {
      if (!user || !pw) ({user, pw, remember} = await askLogin(err));
      $("#list").innerHTML = '<p class="loading">Opening…</p>';
      try {
        const w = (enc.users || {})[user];
        if (!w) throw new Error("no such user");
        key = await unwrap(pw, w, enc.iter);
        items = JSON.parse(new TextDecoder().decode(await open(key, b64(enc.iv), b64(enc.ct)))).items;
        break;
      } catch (e) {
        pw = ""; err = true;
        localStorage.removeItem("plan.code");
        $("#inUser").value = user;
      }
    }
    Object.assign(me, {user, code: pw, ok: true});
    localStorage.setItem("plan.user", user);
    if (remember) localStorage.setItem("plan.code", pw);
    if (API) {
      try {
        const r = await call({action: "read", user, code: pw});
        if (!r.ok) throw new Error(r.error);
        me.name = r.name;
        state = Object.fromEntries((r.rows || []).map((x) => [x.id, x]));
      } catch (e) {
        me.ok = false;
        banner("Could not reach the shared sheet, so changes are off for now. Please reload the page.");
      }
    } else {
      banner("View only: editing opens once the shared sheet is connected.");
    }
    render();
  }
  function banner(t) { const b = $("#banner"); b.textContent = t; b.hidden = false; }

  function whoBox() {
    const w = $("#who");
    w.innerHTML = "";
    w.append(el("span", {className: "me", textContent: me.name || me.user}));
    const b = el("button", {textContent: "Sign out", title: "Forget the login on this device"});
    b.onclick = () => { localStorage.removeItem("plan.code"); location.reload(); };
    w.append(b);
    document.body.classList.toggle("ro", !canEdit());
  }

  async function save(updates) {
    if (!canEdit()) { render(); return false; }
    if (!updates.length) return true;
    updates.forEach((u) => { state[u.id] = Object.assign({}, state[u.id] || {id: u.id}, u.set, {updated_by: me.name || me.user, updated_at: "just now"}); });
    render();
    try {
      const r = await call({action: "save", user: me.user, code: me.code, updates});
      if (!r.ok) {
        if (r.error === "login") { toast("Your login has changed: please sign in again", true); localStorage.removeItem("plan.code"); setTimeout(() => location.reload(), 1500); }
        else toast("Not saved: " + (r.error || ""), true);
        return false;
      }
      state = Object.fromEntries((r.rows || []).map((x) => [x.id, x]));
      toast("Saved ✓");
      render();
      return true;
    } catch (e) { toast("Not saved (network)", true); return false; }
  }

  function renumber(list) {
    return list.map((it, i) => ({id: it.id, set: {order: String(i + 1)}})).filter((u, i) => String(order(list[i])) !== u.set.order);
  }
  // a new arrangement of the items on screen: they swap their own order numbers among themselves, so items in other
  // tabs or filters keep theirs
  function reorderShown(before, after) {
    const slots = before.map(order).sort((a, b) => a - b);
    return after.map((it, i) => ({id: it.id, set: {order: String(slots[i])}})).filter((u, i) => String(order(after[i])) !== u.set.order);
  }
  function tabs() {
    const t = $("#tabs"); t.innerHTML = "";
    TABS.forEach(([k, hi, en]) => {
      const n = items.filter((it) => k === "all" || k === "timeline" || kind(it) === k).length;
      const b = el("button", {className: "tab" + (tab === k ? " on" : ""), role: "tab"});
      b.setAttribute("aria-selected", tab === k);
      b.innerHTML = `${hi} <b>${n}</b>`;
      b.onclick = () => { tab = k; history.replaceState(null, "", "#" + k); render(); };
      t.append(b);
    });
  }

  function chips() {
    const c = $("#chips"); c.innerHTML = "";
    const pool = items.filter(inTab);
    const counts = {all: pool.length};
    STATUSES.forEach((s) => (counts[s] = pool.filter((it) => val(it, "status") === s).length));
    [["all", "All"], ...STATUSES.map((s) => [s, HI[s]])].forEach(([k, label]) => {
      const b = document.createElement("button");
      b.className = "chip" + (filter === k ? " on" : "");
      b.innerHTML = `${label}<b>${counts[k]}</b>`;
      b.onclick = () => { filter = k; render(); };
      c.append(b);
    });
  }

  function niceDate(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s || "";
    const d = new Date(s + "T00:00:00");
    return `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}`;
  }

  function el(tag, attrs = {}, kids = []) {
    const e = document.createElement(tag);
    Object.entries(attrs).forEach(([k, v]) => (k in e && k !== "list" ? (e[k] = v) : e.setAttribute(k, v)));
    kids.forEach((k) => e.append(k));
    return e;
  }

  function field(label, input, cls = "") { return el("label", {className: cls}, [label, input]); }

  function card(it, idx, all) {
    const st = val(it, "status");
    const root = el("article", {className: "item st-" + st.split(" ")[0].toLowerCase(), draggable: false});
    root.dataset.id = it.id;
    // order and moving
    const up = el("button", {textContent: "↑", title: "Move up"}), down = el("button", {textContent: "↓", title: "Move down"});
    const handle = el("span", {className: "handle", textContent: "⠿", title: "Drag to reorder"});
    up.onclick = () => move(all, idx, -1); down.onclick = () => move(all, idx, 1);
    handle.onmousedown = () => (root.draggable = true);
    root.ondragstart = (e) => { root.classList.add("dragging"); e.dataTransfer.setData("text/plain", it.id); };
    root.ondragend = () => { root.classList.remove("dragging"); root.draggable = false; };
    root.ondragover = (e) => { e.preventDefault(); root.classList.add("over"); };
    root.ondragleave = () => root.classList.remove("over");
    root.ondrop = (e) => {
      e.preventDefault(); root.classList.remove("over");
      const from = all.findIndex((x) => x.id === e.dataTransfer.getData("text/plain"));
      if (from < 0 || from === idx) return;
      const list = all.slice(); const [m] = list.splice(from, 1); list.splice(idx, 0, m);
      save(reorderShown(all, list));
    };
    root.append(el("div", {className: "grip"}, [el("span", {className: "n", textContent: String(order(it))}), handle, up, down]));

    // media
    const media = el("div", {className: "media" + (it.media.length > 1 ? " multi" : "")});
    it.media.forEach((m) => {
      if (m.kind === "video") {
        const box = el("div", {className: "vid"});
        const poster = el("img", {alt: it.title});
        poster.dataset.m = JSON.stringify(m.poster);
        seen.observe(poster);
        const play = el("button", {className: "play", textContent: "▶", title: "Play"});
        play.onclick = async () => {
          play.textContent = "…"; play.disabled = true;
          const v = el("video", {src: await mediaUrl(m.src), controls: true, autoplay: true, playsInline: true});
          box.replaceWith(v);
        };
        box.append(poster, play);
        media.append(box);
      } else {
        const img = el("img", {alt: it.title});
        img.dataset.m = JSON.stringify(m.src);
        seen.observe(img);
        img.onclick = () => { if (!img.src) return; const z = el("div", {className: "zoom"}, [el("img", {src: img.src})]); z.onclick = () => z.remove(); document.body.append(z); };
        media.append(img);
      }
    });
    root.append(media);

    // body
    const body = el("div", {className: "body"});
    body.append(el("div", {className: "head"}, [el("h3", {textContent: it.title}), el("span", {className: "tag", textContent: it.type}), el("span", {className: "tag", textContent: it.platform})]));
    body.append(el("p", {className: "master", textContent: it.master}));
    const w = el("p", {className: "words more", textContent: "“" + it.words + "”"});
    w.onclick = () => w.classList.toggle("more");
    body.append(w);

    const f = el("div", {className: "fields"});
    const date = el("input", {type: "date", value: val(it, "date")});
    date.onchange = () => save([{id: it.id, set: {date: date.value}}]);
    const time = el("input", {type: "text", value: val(it, "time"), placeholder: "7:00 am"});
    time.onchange = () => save([{id: it.id, set: {time: time.value}}]);
    const sel = el("select", {className: "s-" + st.split(" ")[0].toLowerCase()});
    STATUSES.forEach((s) => sel.append(el("option", {value: s, textContent: HI[s], selected: s === st})));
    sel.onchange = () => save([{id: it.id, set: {status: sel.value}}]);
    const approved = val(it, "approved") === "true";
    const chk = el("input", {type: "checkbox", checked: approved});
    chk.onchange = () => save([{id: it.id, set: chk.checked
      ? {approved: "true", approved_by: me.name || me.user, status: st === "Ready for review" || st === "Hold" ? "Approved" : st}
      : {approved: "false", approved_by: ""}}]);
    const appr = el("label", {className: "approve"}, [chk, approved ? el("span", {className: "ok", textContent: "Approved" + (val(it, "approved_by") ? " · " + val(it, "approved_by") : "")}) : "Approve"]);
    const pub = el("input", {type: "date", value: val(it, "published_on")});
    pub.onchange = () => save([{id: it.id, set: pub.value ? {published_on: pub.value, status: "Published"} : {published_on: ""}}]);
    const link = el("input", {type: "url", value: val(it, "link"), placeholder: "https://…"});
    link.onchange = () => save([{id: it.id, set: {link: link.value}}]);
    const notes = el("textarea", {value: val(it, "notes"), rows: 1, placeholder: "Notes"});
    notes.onchange = () => save([{id: it.id, set: {notes: notes.value}}]);
    f.append(field("Planned date", date), field("Time", time), field("Status", sel), appr,
      field("Published on", pub), field("Post link", link), field("Notes", notes, "wide"));
    if (!canEdit()) f.querySelectorAll("input, select, textarea").forEach((x) => (x.disabled = true));
    body.append(f);
    if (val(it, "link")) body.append(el("p", {className: "meta"}, [el("a", {href: val(it, "link"), target: "_blank", rel: "noopener", textContent: "View post ↗"})]));
    const s = state[it.id];
    if (s && s.updated_by) body.append(el("p", {className: "meta", textContent: `Last change: ${s.updated_by}, ${s.updated_at || ""}`}));
    root.append(body);
    return root;
  }

  function move(all, idx, d) {
    const j = idx + d;
    if (j < 0 || j >= all.length) return;
    const list = all.slice(); [list[idx], list[j]] = [list[j], list[idx]];
    save(reorderShown(all, list));
  }

  function render() {
    tabs(); chips(); whoBox();
    const all = items.slice().sort((a, b) => order(a) - order(b));
    const shown = all.filter((it) => inTab(it) && (filter === "all" || val(it, "status") === filter));
    const L = $("#list"); L.innerHTML = "";
    if (tab === "timeline") return timeline(shown, L);
    let month = "";
    shown.forEach((it) => {
      const d = val(it, "date");
      const m = /^\d{4}-\d{2}/.test(d) ? MONTHS[Number(d.slice(5, 7)) - 1] + " " + d.slice(0, 4) : "";
      if (m !== month) { month = m; L.append(el("h2", {className: "month", textContent: m || "No date yet"})); }
      const c = card(it, shown.indexOf(it), shown);
      $(".head", c).append(el("span", {className: "tag", textContent: niceDate(d)}));
      L.append(c);
    });
    if (!shown.length) L.append(el("p", {className: "loading", textContent: "Nothing here."}));
  }

  // ---- timeline: every item on its planned day, cards and reels together ----
  const short = (it) => (it.id.startsWith("babuji-") ? "Babuji " + it.id.split("-")[1] : it.id);
  const mins = (t) => { const m = /(\d+):(\d+)\s*(am|pm)?/i.exec(t || ""); if (!m) return 9999; let h = +m[1] % 12; if (/pm/i.test(m[3] || "")) h += 12; return h * 60 + +m[2]; };
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  function jump(id) {
    tab = "all"; filter = "all"; history.replaceState(null, "", "#all"); render();
    const a = document.querySelector(`.item[data-id="${id}"]`);
    if (a) { a.scrollIntoView({block: "center"}); a.classList.add("flash"); setTimeout(() => a.classList.remove("flash"), 1600); }
  }
  function chip(it) {
    const st = val(it, "status");
    const c = el("button", {className: `tl-chip k-${kind(it)} s-${st.split(" ")[0].toLowerCase()}`, title: `${it.title} · ${HI[st]} · ${it.master}`});
    const m = it.media[0], th = el("img", {alt: ""});
    th.dataset.m = JSON.stringify(m.kind === "video" ? m.poster : m.src);
    seen.observe(th);
    c.append(th, el("span", {className: "tl-name", textContent: short(it)}), el("span", {className: "tl-time", textContent: val(it, "time")}));
    c.onclick = () => jump(it.id);
    if (canEdit()) { c.draggable = true; c.ondragstart = (e) => e.dataTransfer.setData("text/plain", it.id); }
    return c;
  }
  function dropDay(cell, day) {
    if (!canEdit()) return;
    cell.ondragover = (e) => { e.preventDefault(); cell.classList.add("over"); };
    cell.ondragleave = () => cell.classList.remove("over");
    cell.ondrop = (e) => {
      e.preventDefault(); cell.classList.remove("over");
      const id = e.dataTransfer.getData("text/plain");
      const it = items.find((x) => x.id === id);
      if (it && val(it, "date") !== day) save([{id, set: {date: day}}]);
    };
  }
  function timeline(list, L) {
    const byDay = {};
    list.forEach((it) => { const d = val(it, "date"); if (/^\d{4}-\d{2}-\d{2}$/.test(d)) (byDay[d] = byDay[d] || []).push(it); });
    Object.values(byDay).forEach((a) => a.sort((x, y) => mins(val(x, "time")) - mins(val(y, "time")) || order(x) - order(y)));
    const days = Object.keys(byDay).sort(), today = iso(new Date());
    L.append(el("div", {className: "tl-legend"}, [el("span", {className: "k k-cards", textContent: "Card / post"}), el("span", {className: "k k-reels", textContent: "Reel / Short"}),
      el("span", {className: "hint", textContent: canEdit() && !matchMedia("(max-width: 720px)").matches ? "Click an item to open it. Drag it to another day to move it." : "Click an item to open it."})]));
    if (!days.length) { L.append(el("p", {className: "loading", textContent: "Nothing dated here."})); }
    else if (matchMedia("(max-width: 720px)").matches) {  // phones: one line per day
      days.forEach((d) => {
        const row = el("div", {className: "tl-day-row" + (d === today ? " today" : "")}, [el("div", {className: "tl-date", textContent: niceDate(d)}), el("div", {className: "tl-chips"}, byDay[d].map(chip))]);
        L.append(row);
      });
    } else {
      // one continuous calendar, from the week of the first planned item to the week of the last
      const start = new Date(days[0] + "T00:00:00"), end = new Date(days[days.length - 1] + "T00:00:00");
      start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
      end.setDate(end.getDate() + (6 - ((end.getDay() + 6) % 7)));
      const grid = el("div", {className: "tl-grid"});
      ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].forEach((w) => grid.append(el("div", {className: "tl-wd", textContent: w})));
      for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
        const key = iso(d), label = d.getDate() === 1 || +d === +start ? `${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}` : String(d.getDate());
        const cell = el("div", {className: "tl-cell" + (d.getMonth() % 2 ? " alt" : "") + (key === today ? " today" : "") + (key < today ? " past" : "")},
          [el("div", {className: "tl-n" + (label.length > 2 ? " m" : ""), textContent: label})]);
        (byDay[key] || []).forEach((it) => cell.append(chip(it)));
        dropDay(cell, key);
        grid.append(cell);
      }
      L.append(grid);
    }
    const undated = list.filter((it) => !/^\d{4}-\d{2}-\d{2}$/.test(val(it, "date")));
    if (undated.length) L.append(el("h2", {className: "month", textContent: "No date yet"}), el("div", {className: "tl-chips"}, undated.map(chip)));
  }

  $("#byDate").onclick = () => {
    const list = items.slice().sort((a, b) => (val(a, "date") || "9").localeCompare(val(b, "date") || "9") || order(a) - order(b));
    save(renumber(list));
  };
  load();
})();
