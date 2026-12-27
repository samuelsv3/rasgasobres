const main = document.getElementById("main"), msg = document.getElementById("msg");
let me, timer, session = JSON.parse(sessionStorage.getItem("rs") || localStorage.getItem("rs") || "null"),
  remember = !sessionStorage.getItem("rs"), hue = 280;
const setHue = code => { hue = [...code].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) % 360; };

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(Boolean));
  return e;
}
const btn = (text, fn, cls = "") => el("button", { textContent: text, className: cls, type: "button", onclick: fn });
const field = (text, input) => el("label", { className: "field" }, el("span", { textContent: text }), input);
const show = (...n) => { main.replaceChildren(...n.filter(Boolean)); };
const say = t => { msg.textContent = t || ""; };

async function http(path, body) {
  const r = await fetch(CONFIG.url + path, { method: "POST", body: JSON.stringify(body),
    headers: { "Content-Type": "application/json", apikey: CONFIG.key,
      ...(session ? { Authorization: "Bearer " + session.access_token } : {}) } });
  const text = await r.text(), data = text ? JSON.parse(text) : null;
  if (!r.ok) throw new Error(data?.message || data?.msg || data?.error_description || "Error " + r.status);
  return data;
}
function keep(data) {
  session = data?.access_token ? { access_token: data.access_token, refresh_token: data.refresh_token, expires_at: data.expires_at } : null;
  localStorage.removeItem("rs"); sessionStorage.removeItem("rs");
  if (session) (remember ? localStorage : sessionStorage).setItem("rs", JSON.stringify(session));
}
let renewing;
async function rpc(name, args = {}) {
  if (session && session.expires_at * 1000 < Date.now() + 60000) {
    const old = session; session = null;
    renewing = http("/auth/v1/token?grant_type=refresh_token", { refresh_token: old.refresh_token })
      .then(keep).catch(() => keep(null)).finally(() => { renewing = null; });
  }
  await renewing;
  try { const d = await http("/rest/v1/rpc/" + name, args); return d; }
  catch (e) { say(e.message); throw e; }
}

function auth() {
  const email = el("input", { type: "email", placeholder: "tu@correo.es", autocomplete: "username", required: true });
  const pw = el("input", { type: "password", placeholder: "10 caracteres o más", autocomplete: "current-password", minLength: 10, required: true });
  const inv = el("input", { placeholder: "Código de invitación", autocomplete: "off" });
  const rem = el("input", { type: "checkbox", checked: true });
  const go = async signup => {
    remember = rem.checked;
    try {
      keep(await http(signup ? "/auth/v1/signup" : "/auth/v1/token?grant_type=password",
        { email: email.value, password: pw.value, ...(signup ? { data: { invite: inv.value.trim() } } : {}) }));
    } catch (e) { return say(signup ? "No se pudo crear la cuenta. Revisa la invitación y la contraseña." : "Correo o contraseña incorrectos"); }
    say(); boot();
  };
  show(el("section", { className: "auth" },
    el("span", { className: "auth-tag", textContent: "Mesa privada · Acceso" }),
    el("div", { className: "auth-head" },
      el("span", { className: "auth-star" }),
      el("h2", { textContent: "Entra a la mesa" }),
      el("p", { className: "hint", textContent: "Inicia sesión para abrir sobres y jugar tus drafts." })),
    el("form", { className: "form", onsubmit: e => { e.preventDefault(); go(false); } },
      field("Correo", email), field("Contraseña", pw),
      el("label", { className: "check" }, rem, " Recordarme en este dispositivo"),
      el("button", { className: "main", type: "submit", textContent: "Entrar" })),
    el("details", { className: "signup" },
      el("summary", { textContent: "Crear cuenta con invitación" }),
      el("div", { className: "form" }, field("Código de invitación", inv), btn("Crear cuenta", () => go(true))))));
}

async function importSet(code) {
  const get = async url => {
    await new Promise(r => setTimeout(r, 500));
    const r = await fetch(url);
    if (r.status === 404) return { data: [] };
    if (!r.ok) throw new Error("Scryfall no responde");
    return r.json();
  };
  say("Importando, tarda unos segundos…");
  const info = await get("https://api.scryfall.com/sets/" + encodeURIComponent(code));
  const cards = [];
  let url = "https://api.scryfall.com/cards/search?unique=cards&q=" + encodeURIComponent(`set:${code} is:booster -type:basic`);
  while (url) {
    const page = await get(url);
    for (const c of page.data) {
      const face = c.card_faces?.[0] || c;
      cards.push({ name: c.layout === "split" ? c.name : c.name.split(" // ")[0],
        img: (c.image_uris || face.image_uris)?.normal || "", rarity: c.rarity });
    }
    url = page.has_more ? page.next_page : null;
  }
  await rpc("import_set", { p_code: info.code, p_name: info.name, p_cards: cards });
  await home();
  say(`${info.name}: ${cards.length} cartas importadas`);
}

async function home() {
  clearInterval(timer);
  show(el("p", { className: "hint", textContent: "Cargando colecciones…" }));
  const sets = await rpc("list_sets");
  const setSelect = () => el("select", {}, ...sets.map(s => el("option", { value: s.code, textContent: s.name })));
  const draftSet = setSelect(), sealedSet = setSelect();
  const picks = el("select", {},
    el("option", { value: 2, textContent: "Pick-Two (2 cartas por turno)" }),
    el("option", { value: 1, textContent: "Draft clásico (1 carta)" }));
  const n = el("select", {}, ...[6, 5, 4, 3, 1].map(v => el("option", { value: v, textContent: v + " sobres" })));
  const saved = JSON.parse(localStorage.getItem("rsdeck") || "null");
  const draft = el("section", { className: "panel panel-draft" },
    el("span", { className: "panel-tag", textContent: "01 / Draft" }),
    el("h3", { textContent: "Draft con amigos" }),
    el("p", { className: "panel-desc", textContent: "Crea una sala, comparte el enlace y elegid cartas por turnos." }),
    field("Colección", draftSet), field("Modalidad", picks),
    btn("Crear sala", async () => {
      const r = await rpc("create_room", { p_set: draftSet.value, p_picks: +picks.value });
      location.search = "?sala=" + r.code;
    }, "main"));
  const sealed = el("section", { className: "panel panel-sealed" },
    el("span", { className: "panel-tag", textContent: "02 / Sellado" }),
    el("h3", { textContent: "Sellado" }),
    el("p", { className: "panel-desc", textContent: "Abre sobres y monta tu mazo con las cartas que te toquen." }),
    field("Colección", sealedSet), field("Sobres", n),
    btn("Abrir sobres", async () => {
      setHue(sealedSet.value);
      const r = await rpc("sealed", { p_set: sealedSet.value, p_packs: +n.value });
      localStorage.setItem("rsdeck", JSON.stringify(r.packs.flat()));
      openPacks(r.packs, 0);
    }, "main"),
    saved ? btn("Recuperar mis últimas cartas", () => builder(saved)) : null);
  const nodes = [
    el("div", { className: "home-head" },
      el("h2", { textContent: "Elige tu partida" }),
      el("p", { className: "hint", textContent: "Abre sobres para un sellado o crea una sala de draft con amigos." })),
    el("div", { className: "panels" }, draft, sealed)];
  if (me.admin) {
    const code = el("input", { placeholder: "Código de colección (p. ej. fdn)" });
    nodes.push(el("section", { className: "panel panel-admin" },
      el("span", { className: "panel-tag", textContent: "Admin" }),
      el("h3", { textContent: "Administración" }),
      el("p", { className: "panel-desc", textContent: "Invita a más jugadores o importa una colección de Scryfall." }),
      el("div", { className: "row" },
        btn("Crear invitación", async () => say("Invitación (7 días, un uso): " + (await rpc("create_invite")).code)),
        code, btn("Importar colección", () => importSet(code.value.trim().toLowerCase())))));
  }
  show(...nodes);
}

function cardEl(c, onclick, cls = "") {
  const face = el("span", { className: "face" }, el("img", { src: c.img, alt: c.name, loading: "lazy" }));
  const e = el("button", { type: "button", className: `card ${c.rarity} ${cls}`, title: c.name },
    el("span", { className: "inner" }, face, el("span", { className: "back" })));
  e.onclick = () => onclick?.(e);
  addZoom(e, c);
  e.onpointermove = ev => face.style.setProperty("--x", (100 * ev.offsetX / e.clientWidth) + "%");
  return e;
}

function openPacks(packs, i) {
  const pool = packs.flat();
  if (i >= packs.length) return builder(pool);
  const reveal = () => {
    const cards = packs[i].map(c => cardEl(c, e => e.classList.remove("down"), "down"));
    const pips = packs.map((_, j) => el("span", { className: "pip" + (j <= i ? " on" : ""), textContent: String(j + 1) }));
    show(el("div", { className: "pack-head" },
        el("h2", { textContent: `Sobre ${i + 1} de ${packs.length}` }),
        el("div", { className: "pack-pips" }, ...pips)),
      el("div", { className: "pack-actions" },
        btn("Girar todas", () => cards.forEach(c => c.classList.remove("down"))),
        btn("Saltar animaciones", () => builder(pool), "link"),
        btn(i + 1 < packs.length ? "Siguiente sobre" : "Montar mazo", () => openPacks(packs, i + 1), "main")),
      el("div", { className: "grid reveal" }, ...cards));
  };
  packScreen(`Sobre ${i + 1}`, reveal);
}

function packScreen(label, done) {
  let startX = null, opened = false;
  const open = () => { if (opened) return; opened = true; wrap.classList.add("open"); setTimeout(done, 800); };
  const pack = el("div", { className: "pack" },
    el("div", { className: "top", textContent: "" }),
    el("div", { className: "body" }, el("span", { className: "emblem" }),
      el("b", { textContent: "Rasgasobres" }), el("span", { textContent: label })));
  const wrap = el("div", { className: "stage" }, pack);
  pack.style.setProperty("--tono", hue);
  pack.onpointerdown = e => { startX = e.clientX; pack.setPointerCapture(e.pointerId); };
  pack.onpointermove = e => {
    pack.style.setProperty("--luz", (100 * e.offsetX / pack.clientWidth) + "%");
    if (startX !== null && Math.abs(e.clientX - startX) > 90) open();
  };
  pack.onpointerup = () => { startX = null; };
  show(wrap, el("div", { className: "stage-actions" }, el("span", { className: "hint", textContent: "Desliza por arriba para rasgar" }), btn("Abrir sobre", open, "main")));
}

async function room(code) {
  let seenRound = 0, last = "", busy = false;
  const render = async () => {
    const s = await rpc("room_state", { p_code: code });
    setHue(code);
    const key = JSON.stringify(s.pack.length && s.status === "drafting" ? { ...s, waiting: 0 } : s);
    if (key === last || busy) return;
    last = key;
    if (s.status === "finished") { clearInterval(timer); return builder(s.pool); }
    if (s.status === "waiting") {
      const link = `${location.origin}${location.pathname}?sala=${code}`;
      return show(el("h2", { textContent: `Sala de espera: ${s.players} de 8` }), el("p", { textContent: link }),
        el("div", { className: "row" }, btn("Copiar enlace", () => navigator.clipboard.writeText(link)),
          s.host ? btn("Empezar draft", () => rpc("start_room", { p_code: code }), "main") : el("span", { textContent: "Esperando al anfitrión" })));
    }
    const draw = () => {
      const need = Math.min(s.picks, s.pack.length), chosen = [];
      const ok = btn("Confirmar", async () => {
        ok.disabled = true;
        await rpc("pick", { p_code: code, p_cards: chosen, p_round: s.round, p_size: s.pack.length });
        render();
      }, "main");
      ok.disabled = true;
      const cards = s.pack.map((c, i) => cardEl(c, e => {
        const at = chosen.indexOf(i);
        if (at >= 0) chosen.splice(at, 1); else if (chosen.length < need) chosen.push(i);
        e.classList.toggle("sel", chosen.includes(i));
        ok.disabled = chosen.length !== need;
      }));
      show(el("h2", { textContent: `Sobre ${s.round} de 3` }),
        el("p", { textContent: s.pack.length ? `Elige ${need}. Llevas ${s.pool.length} cartas.` : `Esperando a ${s.waiting} jugador(es)…` }),
        s.pack.length ? ok : null, el("div", { className: "grid" }, ...cards),
        el("h2", { textContent: "Tus cartas" }), el("p", { textContent: s.pool.map(c => c.name).join(", ") }));
    };
    if (s.round !== seenRound && s.pack.length) {
      seenRound = s.round; busy = true;
      return packScreen(`Sobre ${s.round}`, () => { busy = false; draw(); last = ""; });
    }
    draw();
  };
  await rpc("join_room", { p_code: code });
  await render();
  timer = setInterval(() => { if (!document.hidden) render().catch(() => {}); }, 2000);
}

function builder(pool) {
  localStorage.setItem("rsdeck", JSON.stringify(pool));
  const inDeck = pool.map(() => false);
  const landInfo = [["Plains", "Llanura"], ["Island", "Isla"], ["Swamp", "Pantano"], ["Mountain", "Montaña"], ["Forest", "Bosque"]];
  const lands = Object.fromEntries(landInfo.map(([k]) => [k, 0]));
  const spells = () => inDeck.filter(Boolean).length;
  const landTotal = () => Object.values(lands).reduce((a, b) => a + b, 0);
  const total = () => spells() + landTotal();
  const count = el("h2", { className: "deck-title" }), status = el("span", { className: "deck-status" });
  const fill = el("span", { className: "deck-fill" });
  const ticket = el("section", { className: "deck-ticket" });
  const download = () => {
    const n = {};
    pool.forEach((c, i) => { if (inDeck[i]) n[c.name] = (n[c.name] || 0) + 1; });
    Object.entries(lands).forEach(([k, v]) => { if (v) n[k] = (n[k] || 0) + v; });
    const text = Object.entries(n).map(([name, q]) => `${q} ${name}`).join("\n") + "\n";
    el("a", { href: URL.createObjectURL(new Blob([text], { type: "text/plain" })), download: "mazo.txt" }).click();
  };
  const dl = btn("Descargar .txt", download, "main");
  const update = () => {
    const t = total();
    count.textContent = `Tu mazo: ${t} / 40`;
    status.textContent = t === 40 ? "Listo para jugar" : t === 0 ? "Elige cartas y añade tierras" : `Faltan ${40 - t} cartas para 40`;
    ticket.classList.toggle("ok", t === 40);
    ticket.classList.remove("warn");
    fill.style.width = (100 * t / 40) + "%";
    dl.disabled = t !== 40;
  };
  const cards = pool.map((c, i) => {
    const e = cardEl(c, e => {
      if (!inDeck[i] && total() >= 40) {
        ticket.classList.add("warn");
        status.textContent = "Mazo completo: quita una carta o una tierra";
        return;
      }
      inDeck[i] = !inDeck[i];
      e.classList.toggle("sel", inDeck[i]);
      e.setAttribute("aria-pressed", String(inDeck[i]));
      update();
    });
    e.setAttribute("aria-pressed", "false");
    return e;
  });
  const inputs = landInfo.map(([k, label]) => el("label", { className: `land land-${k}` },
    el("span", { className: "land-pip" }), el("span", { className: "land-name", textContent: label }),
    el("input", { type: "number", min: 0, max: 40, value: 0, size: 3,
      oninput: e => {
        const n = Math.max(0, parseInt(e.target.value) || 0);
        const max = Math.max(0, 40 - spells() - (landTotal() - lands[k]));
        lands[k] = Math.min(n, max);
        if (n > max) e.target.value = max;
        update();
      } })));
  ticket.append(
    el("span", { className: "panel-tag", textContent: "Mazo de 40 cartas" }),
    el("div", { className: "deck-top" }, count, status),
    el("span", { className: "deck-bar" }, fill),
    el("div", { className: "row" }, dl, btn("Volver al inicio", () => { location.href = location.pathname; })));
  const landsBox = el("section", { className: "lands" },
    el("span", { className: "panel-tag", textContent: "Tierras básicas" }),
    el("div", { className: "land-grid" }, ...inputs));
  update();
  show(ticket,
    el("p", { className: "hint builder-hint", textContent: "Toca las cartas que quieras incluir y reparte el hueco que quede con tierras básicas hasta sumar 40." }),
    landsBox, el("div", { className: "grid" }, ...cards));
}

const out = document.getElementById("logout");
out.onclick = async () => {
  // Anula la sesión también en el servidor, no solo en este navegador
  await http("/auth/v1/logout?scope=local", {}).catch(() => {});
  keep(null); location.href = location.pathname;
};

async function boot() {
  if (!session) return auth();
  try { me = await rpc("whoami"); } catch { keep(null); return auth(); }
  out.hidden = false;
  const code = new URLSearchParams(location.search).get("sala");
  if (code) room(code).catch(() => show(btn("Volver al inicio", () => { location.href = location.pathname; })));
  else home();
}
window.addEventListener("unhandledrejection", e => say(e.reason.message));
boot();

function addZoom(card, c) {
  const lupa = el("span", { className: "lupa", textContent: "🔍", title: "Ampliar " + c.name });
  lupa.onclick = ev => {
    ev.stopPropagation();
    const close = () => { zoom.remove(); removeEventListener("keydown", esc); };
    const esc = k => { if (k.key === "Escape") close(); };
    const zoom = el("div", { className: "zoom", onclick: close }, el("img", { src: c.img, alt: c.name }));
    addEventListener("keydown", esc);
    document.body.append(zoom);
  };
  card.append(lupa);
}
