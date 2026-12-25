// Content plan page: the items are fixed (items.enc, decrypted in the browser with the password); what people change (order, dates, status, approval, links,
// notes) is kept in a Google Sheet through an Apps Script web app (config.js). Without one, changes stay on this device.
(() => {
  const API = (window.PLAN_API || "").trim();
  const STATUSES = ["Ready for review", "Approved", "Scheduled", "Published", "Hold"];
  const HI = {"Ready for review": "समीक्षा बाकी", "Approved": "स्वीकृत", "Scheduled": "शेड्यूल", "Published": "प्रकाशित", "Hold": "रोका गया"};
  const MONTHS = ["जनवरी", "फ़रवरी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर", "दिसंबर"];
  const DAYS = ["रवि", "सोम", "मंगल", "बुध", "गुरु", "शुक्र", "शनि"];
  const $ = (s, el = document) => el.querySelector(s);
  let items = [], state = {}, filter = "all";
  const TABS = [["all", "सब", "All"], ["reels", "रील / Shorts", "Reels"], ["cards", "कार्ड / Posts", "Cards"]];
  let tab = TABS.some((t) => "#" + t[0] === location.hash) ? location.hash.slice(1) : "all";
  const kind = (it) => (it.media.some((m) => m.kind === "video") ? "reels" : "cards");
  const inTab = (it) => tab === "all" || kind(it) === tab;
  const me = {name: localStorage.getItem("plan.name") || "", pass: localStorage.getItem("plan.pass") || ""};

  const toast = (msg, err) => {
    const t = $("#toast"); t.textContent = msg; t.className = "toast show" + (err ? " err" : "");
    clearTimeout(toast.h); toast.h = setTimeout(() => (t.className = "toast"), 2200);
  };
  const val = (it, k) => (state[it.id] && state[it.id][k] != null && state[it.id][k] !== "" ? state[it.id][k] : (it.defaults[k] ?? ""));
  const order = (it) => Number(val(it, "order")) || 999;

  // ---- unlocking: the item list and every preview are AES-256-GCM under a key from the password ----
  let key = null;
  const b64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
  async function deriveKey(pw, enc) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({name: "PBKDF2", salt: b64(enc.salt), iterations: enc.iter, hash: "SHA-256"},
      base, {name: "AES-GCM", length: 256}, false, ["decrypt"]);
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

  function askUnlock(err) {
    return new Promise((res) => {
      const d = $("#signin");
      $("#inName").value = me.name;
      $("#inPass").value = "";
      $("#unlockErr").hidden = !err;
      d.oncancel = (e) => e.preventDefault();  // the page shows nothing until it is unlocked
      d.onclose = () => {
        me.name = $("#inName").value.trim();
        localStorage.setItem("plan.name", me.name);
        res({pw: $("#inPass").value, remember: $("#inRemember").checked});
      };
      d.showModal();
    });
  }

  async function load() {
    const enc = await fetch("items.enc", {cache: "no-store"}).then((r) => r.json());
    let pw = localStorage.getItem("plan.pass") || "", remember = true, err = false;
    for (;;) {
      if (!pw) ({pw, remember} = await askUnlock(err));
      $("#list").innerHTML = '<p class="loading">खुल रहा है…</p>';
      try {
        const k = await deriveKey(pw, enc);
        const plain = await open(k, b64(enc.iv), b64(enc.ct));
        key = k;
        items = JSON.parse(new TextDecoder().decode(plain)).items;
        break;
      } catch (e) { pw = ""; err = true; localStorage.removeItem("plan.pass"); }
    }
    me.pass = pw;
    if (remember) localStorage.setItem("plan.pass", pw);
    if (API) {
      try {
        const r = await fetch(API, {method: "POST", body: JSON.stringify({pass: me.pass, updates: []})}).then((r) => r.json());
        if (!r.ok) throw new Error(r.error);
        state = Object.fromEntries((r.rows || []).map((x) => [x.id, x]));
      } catch (e) {
        banner("साझा शीट से जुड़ नहीं पाए; पेज फिर से खोलें। (Could not reach the shared sheet.)");
      }
    } else {
      state = JSON.parse(localStorage.getItem("plan.local") || "{}");
      banner("अभी यह पेज केवल इस डिवाइस पर बदलाव रखता है। (Not connected to the shared sheet yet: changes stay on this device.)");
    }
    render();
  }
  function banner(t) { const b = $("#banner"); b.textContent = t; b.hidden = false; }

  function whoBox() {
    const w = $("#who");
    w.innerHTML = "";
    w.append(Object.assign(document.createElement("span"), {textContent: (me.name || "") + " "}));
    const b = Object.assign(document.createElement("button"), {textContent: "लॉक करें", title: "इस डिवाइस पर पासवर्ड भूल जाएँ"});
    b.onclick = () => { localStorage.removeItem("plan.pass"); location.reload(); };
    w.append(b);
  }

  async function save(updates) {
    updates.forEach((u) => { state[u.id] = Object.assign({}, state[u.id] || {id: u.id}, u.set, {updated_by: me.name || "", updated_at: "अभी"}); });
    if (!API) { localStorage.setItem("plan.local", JSON.stringify(state)); toast("इस डिवाइस पर सहेजा"); render(); return true; }
    render();
    try {
      const r = await fetch(API, {method: "POST", body: JSON.stringify({pass: me.pass, who: me.name, updates})}).then((r) => r.json());
      if (!r.ok) {
        if (r.error === "passcode") toast("शीट का पासवर्ड पेज से अलग है: व्यवस्थापक को बताएँ", true);
        else toast("सहेजा नहीं गया: " + (r.error || ""), true);
        return false;
      }
      state = Object.fromEntries((r.rows || []).map((x) => [x.id, x]));
      toast("सहेजा गया ✓");
      render();
      return true;
    } catch (e) { toast("सहेजा नहीं गया (नेटवर्क)", true); return false; }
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
      const n = items.filter((it) => k === "all" || kind(it) === k).length;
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
    [["all", "सब"], ...STATUSES.map((s) => [s, HI[s]])].forEach(([k, label]) => {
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
    return `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`;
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
    const up = el("button", {textContent: "↑", title: "ऊपर"}), down = el("button", {textContent: "↓", title: "नीचे"});
    const handle = el("span", {className: "handle", textContent: "⠿", title: "खींचकर क्रम बदलें"});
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
        const play = el("button", {className: "play", textContent: "▶", title: "चलाएँ"});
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
    STATUSES.forEach((s) => sel.append(el("option", {value: s, textContent: HI[s] + " · " + s, selected: s === st})));
    sel.onchange = () => save([{id: it.id, set: {status: sel.value}}]);
    const approved = val(it, "approved") === "true";
    const chk = el("input", {type: "checkbox", checked: approved});
    chk.onchange = () => save([{id: it.id, set: chk.checked
      ? {approved: "true", approved_by: me.name || "", status: st === "Ready for review" || st === "Hold" ? "Approved" : st}
      : {approved: "false", approved_by: ""}}]);
    const appr = el("label", {className: "approve"}, [chk, approved ? el("span", {className: "ok", textContent: "स्वीकृत" + (val(it, "approved_by") ? " · " + val(it, "approved_by") : "")}) : "स्वीकृत करें"]);
    const pub = el("input", {type: "date", value: val(it, "published_on")});
    pub.onchange = () => save([{id: it.id, set: pub.value ? {published_on: pub.value, status: "Published"} : {published_on: ""}}]);
    const link = el("input", {type: "url", value: val(it, "link"), placeholder: "https://…"});
    link.onchange = () => save([{id: it.id, set: {link: link.value}}]);
    const notes = el("textarea", {value: val(it, "notes"), rows: 1, placeholder: "टिप्पणी"});
    notes.onchange = () => save([{id: it.id, set: {notes: notes.value}}]);
    f.append(field("तारीख़ (planned)", date), field("समय", time), field("स्थिति", sel), appr,
      field("प्रकाशित हुआ (date)", pub), field("पोस्ट का लिंक", link), field("टिप्पणी", notes, "wide"));
    body.append(f);
    if (val(it, "link")) body.append(el("p", {className: "meta"}, [el("a", {href: val(it, "link"), target: "_blank", rel: "noopener", textContent: "पोस्ट देखें ↗"})]));
    const s = state[it.id];
    if (s && s.updated_by) body.append(el("p", {className: "meta", textContent: `आख़िरी बदलाव: ${s.updated_by}, ${s.updated_at || ""}`}));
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
    let month = "";
    shown.forEach((it) => {
      const d = val(it, "date");
      const m = /^\d{4}-\d{2}/.test(d) ? MONTHS[Number(d.slice(5, 7)) - 1] + " " + d.slice(0, 4) : "";
      if (m !== month) { month = m; L.append(el("h2", {className: "month", textContent: m || "तारीख़ तय नहीं"})); }
      const c = card(it, shown.indexOf(it), shown);
      $(".head", c).append(el("span", {className: "tag", textContent: niceDate(d)}));
      L.append(c);
    });
    if (!shown.length) L.append(el("p", {className: "loading", textContent: "इस स्थिति में कुछ नहीं।"}));
  }

  $("#byDate").onclick = () => {
    const list = items.slice().sort((a, b) => (val(a, "date") || "9").localeCompare(val(b, "date") || "9") || order(a) - order(b));
    save(renumber(list));
  };
  load();
})();
