"use strict";

const SVG = "http://www.w3.org/2000/svg";
const PHASE_MS = { 1: 1600, 2: 1000, 3: 600, 4: 300, 5: 120 };
const ANGLES = { "→": 0, "↘": 45, "↓": 90, "↙": 135, "←": 180, "↖": 225, "↑": 270, "↗": 315 };

const $ = (id) => document.getElementById(id);
const board = $("board");

const STATES = {
  NOT_FREE: "En espera",
  MOVING_OUT: "Se va a mover",
  WINNER: "Gana la celda",
  LOSER: "Pierde y vuelve a elegir",
  BLOCKED: "Sin salida",
};

// Datos de la ficha. Los que el motor aún no tiene salen como "Not implemented yet":
// cuando la API los envíe en cada organismo, aparecerán solos.
const FIELDS = [
  ["ID", (o) => o.id],
  ["Nombre", (o) => o.name],
  ["Posición", (o) => position(o)],
  ["Estado", (o) => STATES[states.get(o.id)]],
  ["Raza", (o) => races.get(o.race).name],
  ["Edad", (o) => plural(o.age, "turno", "turnos")],
  ["Energía", (o) => `${o.energy} de ${stat(o, "max_energy")}`],
  ["Turnos sin comer", (o) => `${o.turns_without_food} de ${amount(stat(o, "max_turns_without_food"))}`],
  ["Comidas", (o) => o.meals],
  ["Movimientos", (o) => o.moves],
  ["Disputas", (o) => `ganadas ${o.disputes_won}, perdidas ${o.disputes_lost}`],
];

const COUNTERS = ["age", "turns_without_food", "meals", "moves", "disputes_won", "disputes_lost"];
const FIRST_RACE = "basic";

let races = new Map(); // id -> raza que describe el backend
let activeRules = {};
let food = new Set(); // celdas con comida, como "fila,columna"
const cellProbabilities = new Map(); // celdas con probabilidad propia, de 0 a 100
const picked = new Set(); // celdas elegidas para cambiar su probabilidad
let picking = false;

const keyOf = (cell) => `${cell.row},${cell.col}`;
const cellOf = (key) => {
  const [row, col] = key.split(",").map(Number);
  return { row, col };
};
const amount = (value) => (value === null ? "∞" : value);
const stat = (organism, id) => races.get(organism.race).stats.find((s) => s.id === id).total;

let size, organisms, turn, nodes, marks, zones, foodLayer, pickLayer;
let states; // id -> estado en la fase que se está viendo
let selected = null;
let playing = false;
let busy = false;
let game = 0; // cambia al empezar de nuevo, para descartar turnos a medias

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function svg(tag, attributes, parent) {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  parent.append(node);
  return node;
}

function say(text, isError = false) {
  $("status").textContent = text;
  $("status").classList.toggle("error", isError);
}

function randomOrganisms(count) {
  const cells = Array.from({ length: size * size }, (_, i) => i);
  for (let i = 0; i < count; i++) {
    const j = i + Math.floor(Math.random() * (cells.length - i));
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }
  return cells.slice(0, count).map((cell, id) => ({
    id,
    row: Math.floor(cell / size),
    col: cell % size,
    race: FIRST_RACE,
    energy: stat({ race: FIRST_RACE }, "max_energy"),
    ...Object.fromEntries(COUNTERS.map((name) => [name, 0])),
  }));
}

// En pantalla las filas y columnas empiezan en 1
const position = (cell) => `fila ${cell.row + 1}, columna ${cell.col + 1}`;

function setState(id, state) {
  states.set(id, state);
  nodes.get(id).setAttribute("class", `organism ${state}${id === selected ? " selected" : ""}`);
}

function select(id) {
  const previous = selected;
  selected = id;
  for (const changed of [previous, id]) {
    if (changed !== null && nodes.has(changed)) setState(changed, states.get(changed));
  }
  if (id !== null) pickLayer.before(nodes.get(id)); // por encima de los demás
  for (const ref of document.querySelectorAll("#log .ref")) {
    ref.classList.toggle("selected", Number(ref.dataset.id) === id);
  }
  showInfo();
}

function showInfo() {
  const organism = organisms.find((o) => o.id === selected);
  $("info-empty").hidden = Boolean(organism);
  $("info-card").hidden = !organism;
  if (!organism) return;
  $("info-title").textContent = `Organismo ${organism.id}`;
  $("info-fields").replaceChildren(
    ...FIELDS.flatMap(([name, read]) => {
      const value = read(organism);
      const missing = value === undefined || value === null;
      return [
        element("dt", {}, name),
        element("dd", { className: missing ? "pending" : "" }, missing ? "Not implemented yet" : String(value)),
      ];
    }),
  );
}

function element(tag, properties, ...children) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

function place(organism) {
  nodes.get(organism.id).style.transform = `translate(${organism.col + 0.5}px, ${organism.row + 0.5}px)`;
}

function restart() {
  game++;
  setPlaying(false);
  const newSize = Number($("size").value);
  if (newSize !== size) {
    // Las celdas elegidas solo valen para el tablero en el que se eligieron
    cellProbabilities.clear();
    picked.clear();
  }
  size = newSize;
  food = new Set();
  organisms = randomOrganisms(Number($("count").value));
  turn = 0;
  nodes = new Map();
  states = new Map();
  selected = null;

  board.replaceChildren();
  board.setAttribute("viewBox", `0 0 ${size} ${size}`);
  let lines = "";
  for (let i = 1; i < size; i++) lines += `M${i} 0V${size}M0 ${i}H${size}`;
  svg("path", { d: lines, class: "grid" }, board);
  zones = svg("g", {}, board);
  foodLayer = svg("g", {}, board);
  marks = svg("g", {}, board);

  for (const organism of organisms) {
    const { id } = organism;
    const node = svg("g", { tabindex: 0, role: "button", "aria-label": `Organismo ${id}` }, board);
    svg("circle", { r: 0.46, class: "hit" }, node);
    svg("circle", { r: 0.38, class: "body" }, node);
    node.addEventListener("click", () => select(id));
    node.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      select(id);
      node.focus();
    });
    node.style.setProperty("--race", races.get(organism.race).color);
    nodes.set(id, node);
    setState(id, "NOT_FREE");
    place(organism);
  }
  pickLayer = svg("g", {}, board);
  drawZones();
  showRaces();
  $("log").replaceChildren();
  $("log-empty").hidden = false;
  showInfo();
  $("turn").textContent = "Turno 0";
  say("Cada organismo elige una celda vecina. Si dos eligen la misma, solo uno se mueve a ella.");
}

function drawFrame(frame) {
  marks.replaceChildren();
  for (const cell of frame.cells) {
    if (cell.organism !== null) {
      setState(cell.organism, cell.state);
      continue;
    }
    if (frame.phase === "moves" || frame.phase === "eating") continue;
    const at = `translate(${cell.col + 0.5} ${cell.row + 0.5})`;
    if (cell.state === "CONFLICT") {
      svg("path", { class: "cross", d: "M-.2-.2 .2 .2M.2-.2-.2 .2", transform: at }, marks);
    } else if (cell.state === "RESOLVED") {
      svg("path", { class: "arrow", d: "M-.22 0H.22M.05-.17 .22 0 .05 .17", transform: `${at} rotate(${ANGLES[cell.symbol] ?? 0})` }, marks);
    } else if (!food.has(keyOf(cell))) {
      svg("circle", { class: "option", r: 0.07, transform: at }, marks);
    }
  }
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function describe({ phase, events }) {
  if (phase === "food") return `Aparece comida en ${plural(events.spawned.length, "celda", "celdas")}.`;
  if (phase === "eating") return `${plural(events.meals.length, "organismo ha comido", "organismos han comido")}.`;
  if (phase === "moves") {
    return `${plural(events.moves.length, "organismo se ha movido", "organismos se han movido")}.`;
  }
  if (phase === "conflicts") return "Cada celda en disputa ya tiene ganador. Los que pierden vuelven a elegir.";
  const conflicts = events.conflicts.length;
  return conflicts
    ? `Los organismos eligen celda. Hay ${plural(conflicts, "celda en disputa", "celdas en disputa")}.`
    : "Todos han elegido celda y no hay disputas.";
}

// --- Registro de turnos ---

function organismRef(id) {
  const ref = element("button", { type: "button", className: "ref", title: `Ver organismo ${id}` }, `Org. ${id}`);
  ref.dataset.id = id;
  ref.classList.toggle("selected", id === selected);
  ref.addEventListener("click", () => select(id));
  return ref;
}

function organismRefs(ids) {
  return ids.flatMap((id, i) => {
    const separator = i === 0 ? [] : [i === ids.length - 1 ? " y " : ", "];
    return [...separator, organismRef(id)];
  });
}

function explainPhase({ phase, events }, isFirstChoice) {
  if (phase === "food") {
    return {
      title: "Aparece comida",
      summary: `Hay comida nueva en ${plural(events.spawned.length, "celda", "celdas")}.`,
      lines: events.spawned.map((cell) => [`Celda ${position(cell)}`]),
    };
  }
  if (phase === "eating") {
    return {
      title: "Comen",
      summary: `${plural(events.meals.length, "organismo encuentra", "organismos encuentran")} comida.`,
      lines: events.meals.map((meal) => [organismRef(meal.organism), ` come en ${position(meal.cell)}`]),
    };
  }
  if (phase === "moves") {
    return {
      title: "Se mueven",
      summary: `${plural(events.moves.length, "organismo cambia", "organismos cambian")} de celda.`,
      lines: events.moves.map((move) => [organismRef(move.organism), ` de ${position(move.from)} a ${position(move.to)}`]),
    };
  }
  if (phase === "conflicts") {
    return {
      title: "Se resuelven las disputas",
      summary: "Cada celda en disputa se queda con un ganador.",
      lines: events.resolved.map((item) => [
        `Celda ${position(item.cell)}: gana `,
        organismRef(item.winner),
        item.losers.length === 1 ? ", pierde " : ", pierden ",
        ...organismRefs(item.losers),
      ]),
    };
  }
  return {
    title: isFirstChoice ? "Eligen celda" : "Los que perdieron vuelven a elegir",
    summary:
      `${plural(events.choices.length, "organismo elige", "organismos eligen")} una celda vecina al azar. ` +
      (events.conflicts.length ? `Hay ${plural(events.conflicts.length, "disputa", "disputas")}.` : "No hay disputas."),
    lines: [
      ...events.conflicts.map((item) => [`Celda ${position(item.cell)}: la quieren `, ...organismRefs(item.organisms)]),
      ...events.blocked.map((id) => [organismRef(id), " no tiene salida y se queda quieto"]),
    ],
  };
}

function renderPhase(phase, index, phases) {
  const isFirstChoice = phases.findIndex((p) => p.phase === "intentions") === index;
  const { title, summary, lines } = explainPhase(phase, isFirstChoice);
  return element(
    "li",
    {},
    element("h3", {}, title),
    element("p", {}, summary),
    element("ul", {}, ...lines.map((line) => element("li", {}, ...line))),
  );
}

// Añade un turno al registro. Las fases solo se dibujan con el turno abierto,
// para que una partida larga no llene la página de elementos.
function logTurn(number) {
  const phases = [];
  const summary = element("span", {});
  const list = element("ol", {});
  const entry = element("details", { open: true }, element("summary", {}, `Turno ${number}`, summary), list);
  const render = () => list.replaceChildren(...(entry.open ? phases.map(renderPhase) : []));
  entry.addEventListener("toggle", render);

  const latest = $("log").firstElementChild;
  if (latest) latest.open = false;
  $("log").prepend(entry);
  $("log-empty").hidden = true;

  return (frame) => {
    phases.push({ phase: frame.phase, events: frame.events });
    const disputes = phases.reduce((total, p) => total + (p.events.conflicts?.length ?? 0), 0);
    const meals = phases.find((p) => p.phase === "eating")?.events.meals.length ?? 0;
    summary.textContent = `${plural(disputes, "disputa", "disputas")}, ${plural(meals, "comida", "comidas")}`;
    if (entry.open) list.append(renderPhase(phases.at(-1), phases.length - 1, phases));
  };
}

// --- Comida ---

function drawFood() {
  foodLayer.replaceChildren();
  for (const { row, col } of [...food].map(cellOf)) {
    svg("circle", { class: "food", r: 0.17, cx: col + 0.5, cy: row + 0.5 }, foodLayer);
  }
}

function drawZones() {
  zones.replaceChildren();
  for (const [key, percent] of cellProbabilities) {
    const { row, col } = cellOf(key);
    svg("rect", { class: "zone", x: col, y: row, width: 1, height: 1, "fill-opacity": 0.12 + percent / 200 }, zones);
  }
  pickLayer.replaceChildren();
  if (picking) {
    for (const [key, percent] of cellProbabilities) {
      const { row, col } = cellOf(key);
      svg("text", { class: "percent", x: col + 0.5, y: row + 0.5 }, pickLayer).textContent = `${percent}%`;
    }
    for (const { row, col } of [...picked].map(cellOf)) {
      svg("rect", { class: "picked", x: col + 0.05, y: row + 0.05, width: 0.9, height: 0.9 }, pickLayer);
    }
  }
  $("zone-summary").textContent = cellProbabilities.size
    ? `${plural(cellProbabilities.size, "celda tiene", "celdas tienen")} su propia probabilidad. Se ven en verde.`
    : "Todas las celdas usan la probabilidad del tablero.";
  $("zone-count").textContent = picked.size
    ? `${plural(picked.size, "celda elegida", "celdas elegidas")}.`
    : "Pulsa una celda, o arrastra sobre el tablero para elegir una zona.";
  for (const id of ["zone-apply", "zone-reset", "zone-clear"]) $(id).disabled = picked.size === 0;
}

function setPicking(value) {
  picking = value;
  board.classList.toggle("picking", picking);
  $("pick").setAttribute("aria-pressed", picking);
  $("pick").textContent = picking ? "Terminar de elegir" : "Elegir celdas";
  $("zone").hidden = !picking;
  if (!picking) picked.clear();
  drawZones();
  // En móvil el tablero queda por encima de los controles
  if (picking) board.scrollIntoView({ block: "nearest" });
}

function cellAt(event) {
  const box = board.getBoundingClientRect();
  const index = (offset, length) => Math.min(size - 1, Math.max(0, Math.floor((offset / length) * size)));
  return { row: index(event.clientY - box.top, box.height), col: index(event.clientX - box.left, box.width) };
}

let drag = null;

board.addEventListener("pointerdown", (event) => {
  if (!picking) return;
  event.preventDefault();
  board.setPointerCapture(event.pointerId);
  drag = { start: cellAt(event), before: new Set(picked) };
  updateDrag(event);
});

function updateDrag(event) {
  const end = cellAt(event);
  const { start, before } = drag;
  picked.clear();
  before.forEach((key) => picked.add(key));
  if (start.row === end.row && start.col === end.col) {
    // Una sola celda: se añade, o se quita si ya estaba elegida
    const key = keyOf(start);
    if (!picked.delete(key)) picked.add(key);
  } else {
    for (let row = Math.min(start.row, end.row); row <= Math.max(start.row, end.row); row++) {
      for (let col = Math.min(start.col, end.col); col <= Math.max(start.col, end.col); col++) {
        picked.add(keyOf({ row, col }));
      }
    }
  }
  drawZones();
}

board.addEventListener("pointermove", (event) => drag && updateDrag(event));
board.addEventListener("pointerup", () => (drag = null));
board.addEventListener("pointercancel", () => (drag = null));

// --- Razas ---

function average(members, name) {
  const total = members.reduce((sum, organism) => sum + organism[name], 0);
  return (total / members.length).toLocaleString("es", { maximumFractionDigits: 1 });
}

function showRaces() {
  const present = [...races.values()]
    .map((race) => ({ race, members: organisms.filter((o) => o.race === race.id) }))
    .filter(({ members }) => members.length > 0);

  $("race-legend").replaceChildren(
    ...present.map(({ race, members }) => {
      const button = element(
        "button",
        { type: "button", title: "Ver estadísticas de la raza" },
        swatch(race),
        `Raza ${race.name}: ${plural(members.length, "organismo", "organismos")}`,
      );
      button.addEventListener("click", () => openTab("races"));
      return button;
    }),
  );
  $("view-races").replaceChildren(...present.map(({ race, members }) => raceDetails(race, members)));
}

function swatch(race) {
  const node = element("i", { className: "swatch" });
  node.style.background = race.color;
  return node;
}

function table(caption, head, rows) {
  return element(
    "table",
    {},
    element("caption", {}, caption),
    element("thead", {}, element("tr", {}, ...head.map((text) => element("th", { scope: "col" }, text)))),
    element(
      "tbody",
      {},
      ...rows.map(([name, ...values]) =>
        element("tr", {}, element("th", { scope: "row" }, name), ...values.map((value) => element("td", {}, String(value)))),
      ),
    ),
  );
}

function raceDetails(race, members) {
  const upgrades = (s) =>
    s.modifiers.map((m) => `${m.source}: ${m.amount > 0 ? "+" : ""}${m.amount}`).join(", ") || "Ninguna";
  const sum = (name) => members.reduce((total, organism) => total + organism[name], 0);
  const live = [
    ["Energía", "energy"],
    ["Edad en turnos", "age"],
    ["Turnos sin comer", "turns_without_food"],
    ["Comidas", "meals"],
    ["Movimientos", "moves"],
    ["Disputas ganadas", "disputes_won"],
    ["Disputas perdidas", "disputes_lost"],
  ];
  return element(
    "article",
    {},
    element("h2", {}, swatch(race), `Raza ${race.name}`),
    element("p", {}, `${plural(members.length, "organismo", "organismos")} en el tablero.`),
    table(
      "De dónde sale cada estadística",
      ["Estadística", "Base", "Mejoras", "Total"],
      race.stats.map((s) => [s.name, amount(s.base), upgrades(s), amount(s.total)]),
    ),
    table(
      "Cómo va la raza",
      ["Dato", "Media", "Suma"],
      live.map(([label, name]) => [label, average(members, name), sum(name)]),
    ),
  );
}

// --- Mecánicas ---

function showRules(rules) {
  $("rules").replaceChildren(
    ...rules.map((rule) => {
      const input = element("input", {
        type: "checkbox",
        id: `rule-${rule.id}`,
        checked: rule.default,
        disabled: !rule.implemented,
      });
      if (rule.implemented) {
        activeRules[rule.id] = rule.default;
        input.addEventListener("change", () => (activeRules[rule.id] = input.checked));
      }
      return element(
        "div",
        { className: "rule" },
        input,
        element("label", { htmlFor: input.id }, rule.name),
        element("p", {}, rule.description, rule.implemented ? "" : element("em", {}, " Not implemented yet")),
      );
    }),
  );
}

// --- Pestañas ---

const TABS = ["history", "races", "rules", "food"];

function openTab(name) {
  for (const tab of TABS) {
    $(`tab-${tab}`).setAttribute("aria-selected", tab === name);
    $(`tab-${tab}`).tabIndex = tab === name ? 0 : -1;
    $(`view-${tab}`).hidden = tab !== name;
  }
  if (name !== "food" && picking) setPicking(false);
}

async function requestTurn() {
  const response = await fetch("/api/turn", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      width: size,
      height: size,
      organisms,
      rules: activeRules,
      food: [...food].map(cellOf),
      food_probability: Number($("food-probability").value) / 100,
      cell_food_probabilities: [...cellProbabilities].map(([key, percent]) => ({
        ...cellOf(key),
        probability: percent / 100,
      })),
    }),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function runTurn() {
  if (busy) return;
  busy = true;
  $("step").disabled = true;
  const current = game;
  try {
    const result = await requestTurn();
    if (current !== game) return;

    turn++;
    $("turn").textContent = `Turno ${turn}`;
    const logPhase = logTurn(turn);
    if (result.frames.length === 0) {
      say("No ha pasado nada: todas las mecánicas están desactivadas.");
      await wait(PHASE_MS[$("speed").value]);
      if (current !== game) return;
    }
    for (const frame of result.frames) {
      frame.events.spawned?.forEach((cell) => food.add(keyOf(cell)));
      frame.events.meals?.forEach((meal) => food.delete(keyOf(meal.cell)));
      drawFood();
      drawFrame(frame);
      logPhase(frame);
      say(describe(frame));
      if (frame.phase === "moves") {
        for (const move of frame.events.moves) {
          Object.assign(organisms.find((o) => o.id === move.organism), move.to);
        }
        organisms.forEach(place);
      }
      showInfo();
      await wait(PHASE_MS[$("speed").value]);
      if (current !== game) return;
    }
    organisms = result.organisms;
    food = new Set(result.food.map(keyOf));
    showInfo();
    showRaces();
  } catch (error) {
    console.error(error);
    if (current !== game) return;
    setPlaying(false);
    say("No se pudo calcular el turno. Comprueba la conexión y pulsa «Avanzar un turno».", true);
  } finally {
    busy = false;
    $("step").disabled = playing;
  }
}

function setPlaying(value) {
  playing = value;
  $("play").textContent = playing ? "Pausar" : "Reproducir";
  $("step").disabled = playing || busy;
}

async function play() {
  setPlaying(true);
  while (playing) {
    // Si queda un turno a medias, se espera a que termine
    if (busy) await wait(50);
    else await runTurn();
  }
}

function syncSettings() {
  const side = Number($("size").value);
  $("count").max = Math.floor((side * side) / 2);
  $("size-value").textContent = `${side} × ${side}`;
  $("count-value").textContent = $("count").value;
  $("speed-value").textContent = $("speed").value;
  $("food-probability-value").textContent = `${$("food-probability").value} %`;
  $("zone-probability-value").textContent = `${$("zone-probability").value} %`;
}

$("play").addEventListener("click", () => (playing ? setPlaying(false) : play()));
$("step").addEventListener("click", runTurn);
$("info-close").addEventListener("click", () => select(null));
$("settings").addEventListener("input", (event) => {
  syncSettings();
  if (event.target.id !== "speed") restart();
});
$("settings").addEventListener("submit", (event) => {
  event.preventDefault();
  restart();
});

$("food-probability").addEventListener("input", syncSettings);
$("zone-probability").addEventListener("input", syncSettings);
$("pick").addEventListener("click", () => setPicking(!picking));
$("zone-apply").addEventListener("click", () => {
  picked.forEach((key) => cellProbabilities.set(key, Number($("zone-probability").value)));
  picked.clear();
  drawZones();
});
$("zone-reset").addEventListener("click", () => {
  picked.forEach((key) => cellProbabilities.delete(key));
  picked.clear();
  drawZones();
});
$("zone-clear").addEventListener("click", () => {
  picked.clear();
  drawZones();
});
TABS.forEach((tab, i) => {
  $(`tab-${tab}`).addEventListener("click", () => openTab(tab));
  $(`tab-${tab}`).addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    const next = TABS[(i + step + TABS.length) % TABS.length];
    openTab(next);
    $(`tab-${next}`).focus();
  });
});

async function start() {
  try {
    const response = await fetch("/api/config");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const config = await response.json();
    races = new Map(config.races.map((race) => [race.id, race]));
    $("food-probability").value = Math.round(config.food_probability * 100);
    showRules(config.rules);
  } catch (error) {
    console.error(error);
    say("No se pudo cargar el juego. Comprueba la conexión y recarga la página.", true);
    return;
  }
  openTab("history");
  syncSettings();
  restart();
  for (const control of document.querySelectorAll("#play, #step, #settings input, #settings button")) {
    control.disabled = false;
  }
}

// Hasta tener la configuración del backend no hay partida que controlar
for (const control of document.querySelectorAll("#play, #step, #settings input, #settings button")) {
  control.disabled = true;
}
start();
