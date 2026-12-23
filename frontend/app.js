"use strict";

const SVG = "http://www.w3.org/2000/svg";
const TURN_MS = { 1: 4000, 2: 2600, 3: 1700, 4: 1000, 5: 500 }; // en el tablero gráfico
const PHASE_MS = { 1: 1600, 2: 1000, 3: 600, 4: 300, 5: 120 };
const ANGLES = { "→": 0, "↘": 45, "↓": 90, "↙": 135, "←": 180, "↖": 225, "↑": 270, "↗": 315 };

const $ = (id) => document.getElementById(id);
const board = $("board"); // tablero debugger: se ve cada fase
const graphicBoard = new GraphicBoard($("graphic"), (id) => select(id)); // tablero gráfico: solo se ve el resultado

const STATES = {
  NOT_FREE: "En espera",
  MOVING_OUT: "Se va a mover",
  WINNER: "Gana la celda",
  LOSER: "Pierde y vuelve a elegir",
  BLOCKED: "Sin salida",
};

const PHASES = {
  food: "aparece comida",
  intentions: "eligen celda",
  conflicts: "se resuelven las disputas",
  moves: "se mueven",
  combat: "combaten",
  deaths: "mueren",
  eating: "comen",
  idle: "no pasa nada",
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
  ["Energía", (o) => `${amount(o.energy)} de ${amount(stat(o, "max_energy"))}`],
  ["Turnos sin comer", (o) => o.turns_without_food],
  ["Temperatura", (o) => `${degrees(temperatureAt(o))} (aguanta de ${stat(o, "min_temperature")} a ${stat(o, "max_temperature")})`],
  ["Comidas", (o) => o.meals],
  ["Movimientos", (o) => o.moves],
  ["Disputas", (o) => `ganadas ${o.disputes_won}, perdidas ${o.disputes_lost}`],
  ["Combate", (o) => `ha robado ${plural(o.robberies, "vez", "veces")}, le han robado ${o.times_robbed}`],
  ["Ha matado a", (o) => plural(o.kills, "organismo", "organismos")],
];

const COUNTERS = ["age", "turns_without_food", "meals", "moves", "disputes_won", "disputes_lost", "robberies", "times_robbed", "kills"];
const FIRST_RACE = "basic";

let baseRaces = []; // razas sin mejoras, como las describe el backend
let races = new Map(); // id -> raza con las mejoras compradas
let shopUpgrades = [];
let startingPoints = 0;
let activeRules = {};
let food = new Set(); // celdas con comida, como "fila,columna"
let temperatures = []; // de cada celda, fila a fila
let terrains = new Map(); // id -> tipo de celda que describe el backend
let seed = 0; // decide qué zonas del tablero son más frías o más cálidas
let deaths = new Map(); // id -> cómo murió
const cellSettings = new Map(); // celda -> lo que tiene distinto del tablero
const picked = new Set(); // celdas elegidas para cambiarlas
let picking = false;

const keyOf = (cell) => `${cell.row},${cell.col}`;
const cellOf = (key) => {
  const [row, col] = key.split(",").map(Number);
  return { row, col };
};
const allCells = () =>
  Array.from({ length: size * size }, (_, i) => ({ row: Math.floor(i / size), col: i % size }));
const temperatureAt = (cell) => temperatures[cell.row * size + cell.col] ?? 0;
const degrees = (value) => `${value.toLocaleString("es", { maximumFractionDigits: 1 })} °C`;
const foodProbabilityAt = (cell) =>
  cellSettings.get(keyOf(cell))?.food_probability ?? Number($("food-probability").value) / 100;
const terrainAt = (cell) => terrains.get(cellSettings.get(keyOf(cell))?.terrain ?? "normal");
const amount = (value) => (value === null ? "∞" : value.toLocaleString("es"));
const stat = (organism, id) => races.get(organism.race).stats.find((s) => s.id === id).total;

let size, organisms, turn, nodes, marks, zones, foodLayer, labels, pickLayer, attackLayer;
let states; // id -> estado en la fase que se está viendo
let selected = null;
let current = null; // turno que se está viendo: resultado del backend y fase actual
let graphic = true; // qué tablero se ve
let playing = false;
let playback = 0; // cambia al pausar, para que la reproducción anterior se detenga
let loading = false; // esperando un turno del backend
let points = 0;
let levels = {}; // raza -> mejora -> nivel comprado
let buying = false;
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
  // Nadie empieza en una celda mortal o intransitable
  const cells = allCells().filter((cell) => !terrainAt(cell).hostile);
  const total = Math.min(count, cells.length);
  for (let i = 0; i < total; i++) {
    const j = i + Math.floor(Math.random() * (cells.length - i));
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }
  return cells.slice(0, total).map((cell, id) => ({
    id,
    ...cell,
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
  graphicBoard.selected = id;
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
  $("info-close").hidden = selected === null;
  $("info").classList.toggle("open", selected !== null);
  fitSheet();
  $("info-empty").textContent = deaths.has(selected)
    ? `El organismo ${selected} ha muerto: ${deaths.get(selected)}.`
    : "Pulsa un organismo para ver su información.";
  if (!organism) return;
  $("info-title").textContent = `Organismo ${organism.id}`;
  $("info-fields").replaceChildren(
    // El estado es de cada fase, y el tablero gráfico no las enseña
    ...FIELDS.filter(([name]) => !graphic || name !== "Estado").flatMap(([name, read]) => {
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
  current = null;
  points = startingPoints;
  levels = {};
  races = new Map(baseRaces.map((race) => [race.id, race]));
  const newSize = Number($("size").value);
  if (newSize !== size) {
    // Las celdas elegidas solo valen para el tablero en el que se eligieron
    cellSettings.clear();
    picked.clear();
  }
  size = newSize;
  food = new Set();
  deaths = new Map();
  seed = Math.floor(Math.random() * 1e6);
  organisms = randomOrganisms(Number($("count").value));
  turn = 0;
  nodes = new Map();
  states = new Map();
  selected = null;
  graphicBoard.selected = null;

  board.replaceChildren();
  board.setAttribute("viewBox", `0 0 ${size} ${size}`);
  let lines = "";
  for (let i = 1; i < size; i++) lines += `M${i} 0V${size}M0 ${i}H${size}`;
  svg("path", { d: lines, class: "grid" }, board);
  zones = svg("g", {}, board);
  labels = svg("g", {}, board);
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
  attackLayer = svg("g", {}, board);
  drawFood();
  refreshEnvironment();
  drawZones();
  showRaces();
  showShop();
  $("log").replaceChildren();
  $("log-empty").hidden = false;
  showInfo();
  stop();
  $("turn").textContent = "Turno 0";
  say("Pulsa Reproducir para que los organismos empiecen a moverse.");
  resetGraphic(true);
}

// Flecha del que roba al que pierde energía, por encima de los organismos
function drawAttacks(attacks) {
  attackLayer.replaceChildren();
  for (const { from, to, duel } of attacks) {
    const angle = (Math.atan2(to.row - from.row, to.col - from.col) * 180) / Math.PI;
    const length = Math.hypot(to.row - from.row, to.col - from.col) - 0.25;
    svg(
      "path",
      {
        class: `attack${duel ? " duel" : ""}`,
        d: `M0 0H${length}M${length - 0.18} -.15 ${length} 0 ${length - 0.18} .15`,
        transform: `translate(${from.col + 0.5} ${from.row + 0.5}) rotate(${angle})`,
      },
      attackLayer,
    );
  }
}

function drawFrame(frame) {
  marks.replaceChildren();
  drawAttacks(frame.events.attacks ?? []);
  for (const cell of frame.cells) {
    if (cell.organism !== null) {
      setState(cell.organism, cell.state);
      continue;
    }
    if (["moves", "deaths", "combat", "eating"].includes(frame.phase)) continue;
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

const CAUSES = {
  heat: (death) => `de calor, a ${degrees(death.temperature)}`,
  cold: (death) => `de frío, a ${degrees(death.temperature)}`,
  deadly_cell: () => "en una celda mortal",
  hunger: () => "de hambre",
  combat: (death) => `en combate contra el organismo ${death.killer}`,
};

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function describe({ phase, events }) {
  if (phase === "idle") return "No ha pasado nada: las mecánicas que mueven el turno están desactivadas.";
  if (phase === "food") return `Aparece comida en ${plural(events.spawned.length, "celda", "celdas")}.`;
  if (phase === "combat") return describeCombat(events);
  if (phase === "deaths") return `${plural(events.deaths.length, "organismo muere", "organismos mueren")}.`;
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

function describeCombat({ attacks, deaths: dead }) {
  const duels = attacks.filter((attack) => attack.duel).length;
  return (
    `${plural(attacks.length, "ataque", "ataques")}, ${plural(duels, "duelo", "duelos")}. ` +
    (dead.length ? `${plural(dead.length, "organismo muere", "organismos mueren")}.` : "No muere nadie.")
  );
}

function explainPhase({ phase, events }, isFirstChoice) {
  if (phase === "idle") {
    return { title: "No pasa nada", summary: "Activa alguna mecánica en el Debugger panel.", lines: [] };
  }
  if (phase === "food") {
    return {
      title: "Aparece comida",
      summary: `Hay comida nueva en ${plural(events.spawned.length, "celda", "celdas")}.`,
      lines: events.spawned.map((cell) => [`Celda ${position(cell)}`]),
    };
  }
  if (phase === "combat") {
    const killed = new Set(events.deaths.map((death) => death.organism));
    return {
      title: "Combaten",
      summary: describeCombat(events),
      lines: events.attacks.map(({ attacker, victim, duel, stolen }) => [
        ...(duel ? ["Duelo: gana "] : []),
        organismRef(attacker),
        `${duel ? " y" : ""} roba ${amount(stolen)} de energía a `,
        organismRef(victim),
        killed.has(victim) ? ", que muere y deja comida" : "",
      ]),
    };
  }
  if (phase === "deaths") {
    return {
      title: "Mueren",
      summary: `${plural(events.deaths.length, "organismo muere", "organismos mueren")}.`,
      lines: events.deaths.map((death) => [
        organismRef(death.organism),
        ` muere ${CAUSES[death.cause](death)}, en ${position(death.cell)}`,
      ]),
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

function renderPhase(record, index) {
  const phase = record.phases[index];
  const isFirstChoice = record.phases.findIndex((p) => p.phase === "intentions") === index;
  const { title, summary, lines } = explainPhase(phase, isFirstChoice);
  const item = element("li", {}, element("h3", {}, title));
  if (current?.record === record) {
    if (current.index === index) item.setAttribute("aria-current", "step");
    const show = element("button", { type: "button", className: "show-phase" }, "Ver en el tablero");
    show.addEventListener("click", () => {
      stop();
      showBoard(false);
      showPhase(index);
    });
    item.firstChild.append(show);
  }
  item.append(
    element("p", {}, summary),
    element("ul", {}, ...lines.map((line) => element("li", {}, ...line))),
  );
  return item;
}

// Añade un turno al registro. Las fases solo se dibujan con el turno abierto,
// para que una partida larga no llene la página de elementos.
function logTurn(number) {
  const record = { number, phases: [], summary: element("span", {}), list: element("ol", {}) };
  record.entry = element(
    "details",
    { open: !graphic }, // plegado mientras se ve el tablero gráfico
    element("summary", {}, `Turno ${number}`, record.summary),
    record.list,
  );
  record.entry.addEventListener("toggle", () => renderRecord(record));

  const latest = $("log").firstElementChild;
  if (latest) latest.open = false;
  $("log").prepend(record.entry);
  $("log-empty").hidden = true;
  return record;
}

function renderRecord(record) {
  const { phases, entry, list, summary } = record;
  const disputes = phases.reduce((total, p) => total + (p.events.conflicts?.length ?? 0), 0);
  const eating = phases.find((p) => p.phase === "eating");
  const dead = phases.reduce((total, p) => total + (p.events.deaths?.length ?? 0), 0);
  const combat = phases.find((p) => p.phase === "combat");
  summary.textContent =
    plural(disputes, "disputa", "disputas") +
    (eating ? `, ${plural(eating.events.meals.length, "comida", "comidas")}` : "") +
    (combat ? `, ${plural(combat.events.attacks.length, "ataque", "ataques")}` : "") +
    (dead ? `, ${plural(dead, "muerte", "muertes")}` : "");
  list.replaceChildren(...(entry.open ? phases.map((_, index) => renderPhase(record, index)) : []));
}

// --- Ambiente ---

function drawFood() {
  showFoodStatus();
  foodLayer.replaceChildren();
  for (const { row, col } of [...food].map(cellOf)) {
    svg("circle", { class: "food", r: 0.17, cx: col + 0.5, cy: row + 0.5 }, foodLayer);
  }
}

function showFoodStatus() {
  $("food-off").hidden = activeRules.food_spawn;
  $("legend-food").hidden = !activeRules.food_spawn && food.size === 0;
}

// Dibujo de cada tipo de celda. Los tipos sin dibujo solo cambian de color.
const TERRAIN_MARKS = {
  deadly: "M.5 .2 .82 .78H.18ZM.5 .42V.58M.5 .67V.68",
  barrier: "M.15 .5 .5 .15M.15 .85 .85 .15M.5 .85 .85 .5",
};

// Azul por debajo de 20 °C y rojo por encima, más intenso cuanto más lejos
function temperatureColor(value) {
  const strength = Math.min(1, Math.abs(value - 20) / 35);
  return { fill: value < 20 ? "#58b4ff" : "#ff5a36", "fill-opacity": (0.08 + 0.8 * strength).toFixed(2) };
}

function drawZones() {
  const layer = $("layer").value;
  zones.replaceChildren();
  labels.replaceChildren();
  for (const cell of allCells()) {
    const { row, col } = cell;
    const terrain = terrainAt(cell);
    const square = { x: col, y: row, width: 1, height: 1 };
    if (terrain.color) {
      svg("rect", { ...square, fill: terrain.color }, zones);
      const mark = TERRAIN_MARKS[terrain.id];
      if (mark) svg("path", { class: "terrain-mark", d: mark, transform: `translate(${col} ${row})` }, zones);
    }
    if (layer === "none") continue;
    const percent = Math.round(foodProbabilityAt(cell) * 100);
    const color =
      layer === "temperature"
        ? temperatureColor(temperatureAt(cell))
        : { class: "zone", "fill-opacity": percent ? 0.12 + percent / 130 : 0 };
    svg("rect", { ...square, ...color }, zones);
    // En tableros grandes los números no se podrían leer
    if (size <= 16) {
      const text = layer === "temperature" ? `${Math.round(temperatureAt(cell))}°` : `${percent}%`;
      svg("text", { class: "cell-label", x: col + 0.95, y: row + 0.93 }, labels).textContent = text;
    }
  }

  pickLayer.replaceChildren();
  for (const { row, col } of [...picked].map(cellOf)) {
    svg("rect", { class: "picked", x: col + 0.05, y: row + 0.05, width: 0.9, height: 0.9 }, pickLayer);
  }
  showEnvironment();
}

function showEnvironment() {
  const layer = $("layer").value;
  $("layer-legend").hidden = layer === "none";
  $("layer-legend").textContent =
    layer === "temperature"
      ? "Azul: por debajo de 20 °C. Rojo: por encima."
      : "Verde más intenso: más probabilidad de que aparezca comida.";

  const mean = temperatures.reduce((sum, value) => sum + value, 0) / (temperatures.length || 1);
  $("temperature-now").textContent = temperatures.length
    ? `Ahora: media de ${degrees(mean)}, de ${degrees(Math.min(...temperatures))} a ${degrees(Math.max(...temperatures))}.`
    : "";

  const used = new Set(allCells().map(terrainAt).filter((terrain) => terrain.color));
  $("legend-terrains").hidden = used.size === 0;
  $("legend-terrains").replaceChildren(
    ...[...used].flatMap((terrain) => {
      const color = element("i", { className: "terrain" });
      color.style.background = terrain.color;
      return [color, element("span", {}, `Celda ${terrain.name.toLowerCase()}`)];
    }),
  );

  $("zone-summary").textContent = cellSettings.size
    ? `${plural(cellSettings.size, "celda tiene", "celdas tienen")} valores propios.`
    : "Todas las celdas usan los valores del tablero.";
  $("zone-count").textContent = describePicked();
  for (const id of ["zone-apply", "zone-reset", "zone-clear"]) $(id).disabled = picked.size === 0;
}

function describePicked() {
  if (picked.size === 0) return "Pulsa una celda, o arrastra sobre el tablero para elegir una zona.";
  if (picked.size > 1) return `${picked.size} celdas elegidas.`;
  const cell = cellOf([...picked][0]);
  const percent = Math.round(foodProbabilityAt(cell) * 100);
  return (
    `Celda ${position(cell)}: ${terrainAt(cell).name.toLowerCase()}, ` +
    `${degrees(temperatureAt(cell))}, ${percent} % de comida.`
  );
}

function environmentSettings() {
  return {
    food_probability: Number($("food-probability").value) / 100,
    temperature: Number($("temperature").value),
    variation: Number($("variation").value),
    oscillation: $("oscillates").checked
      ? { target: Number($("target").value), turns: Number($("target-turns").value) }
      : null,
    seed,
    cells: [...cellSettings].map(([key, settings]) => ({ ...cellOf(key), ...settings })),
  };
}

// Pide al backend la temperatura de cada celda con los ajustes de ahora
let environmentRequest = 0;
async function refreshEnvironment() {
  const mine = ++environmentRequest;
  try {
    const result = await post("/api/environment", {
      width: size,
      height: size,
      turn,
      environment: environmentSettings(),
    });
    if (mine !== environmentRequest) return;
    temperatures = result.temperatures;
    drawZones();
    showInfo();
  } catch (error) {
    console.error(error);
    if (mine === environmentRequest) say("No se pudo actualizar el ambiente. Comprueba la conexión.", true);
  }
}

function changePicked(value) {
  const property = $("zone-property").value;
  for (const key of picked) {
    const settings = { ...cellSettings.get(key) };
    if (value === undefined) delete settings[property];
    else settings[property] = value;
    if (Object.keys(settings).length) cellSettings.set(key, settings);
    else cellSettings.delete(key);
  }
  // Se muestra en el tablero lo que se acaba de cambiar
  if (property === "temperature") $("layer").value = "temperature";
  if (property === "food_probability") $("layer").value = "food";
  drawZones();
  refreshEnvironment();
}

function zoneValue() {
  return {
    terrain: () => $("zone-terrain").value,
    temperature: () => Number($("zone-temperature").value),
    food_probability: () => Number($("zone-food").value) / 100,
  }[$("zone-property").value]();
}

function showZoneProperty() {
  for (const group of document.querySelectorAll("[data-property]")) {
    group.hidden = group.dataset.property !== $("zone-property").value;
  }
  const terrain = terrains.get($("zone-terrain").value);
  const combat = terrain.combat_modifiers.length
    ? terrain.combat_modifiers
        .map(({ stat: name, modifiers }) => `${name}: ${modifiers.map((m) => signed(m.amount)).join(", ")}`)
        .join(". ")
    : "Not implemented yet";
  $("zone-terrain-info").textContent = `${terrain.description} Modificadores en combate: ${combat}.`;
}

function setPicking(value) {
  if (value) showBoard(false); // las celdas solo se distinguen en el tablero debugger
  picking = value;
  board.classList.toggle("picking", picking);
  $("pick").setAttribute("aria-pressed", picking);
  $("pick").textContent = picking ? "Terminar de elegir" : "Elegir celdas";
  $("zone").hidden = !picking;
  if (!picking) picked.clear();
  drawZones();
  document.querySelector("main").classList.toggle("picking", picking);
  if (picking && mobile.matches) $("view-environment").scrollTop = $("zone").offsetTop - 60;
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

const signed = (value) => (value > 0 ? "+" : "") + amount(value);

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
  if (present.length === 0) $("view-races").textContent = "No queda ningún organismo vivo.";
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
    s.modifiers.map((m) => `${m.source}: ${signed(m.amount)}`).join(", ") || "Ninguna";
  const sum = (name) => members.reduce((total, organism) => total + organism[name], 0);
  const counters = [
    ["Energía", "energy"],
    ["Edad en turnos", "age"],
    ["Turnos sin comer", "turns_without_food"],
    ["Comidas", "meals"],
    ["Movimientos", "moves"],
    ["Disputas ganadas", "disputes_won"],
    ["Disputas perdidas", "disputes_lost"],
    ["Robos hechos", "robberies"],
    ["Robos sufridos", "times_robbed"],
    ["Muertes causadas", "kills"],
  ];
  return element(
    "article",
    {},
    element("h2", {}, swatch(race), `Raza ${race.name}`),
    element("p", {}, `${plural(members.length, "organismo", "organismos")} en el tablero.`),
    element("p", {}, `Habilidades: ${race.abilities.join(", ") || "ninguna"}.`),
    table(
      "Cómo se comporta",
      ["Regla", "Esta raza"],
      race.behaviors.map((b) => [b.kind, `${b.name}. ${b.description}`]),
    ),
    table(
      "De dónde sale cada estadística",
      ["Estadística", "Base", "Mejoras", "Total"],
      race.stats.map((s) => [s.name, amount(s.base), upgrades(s), amount(s.total)]),
    ),
    table(
      "Cómo va la raza",
      ["Dato", "Media", "Suma"],
      counters.map(([label, name]) => [label, average(members, name), amount(sum(name))]),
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
        input.addEventListener("change", () => {
          activeRules[rule.id] = input.checked;
          showFoodStatus();
        });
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

// --- Tienda ---

function showShop() {
  $("points").textContent = plural(points, "punto", "puntos");
  $("shop").replaceChildren(
    ...[...races.values()].map((race) =>
      element(
        "article",
        {},
        element("h2", {}, swatch(race), `Raza ${race.name}`),
        ...shopUpgrades.map((upgrade) => shopItem(race, upgrade)),
      ),
    ),
  );
}

function shopItem(race, upgrade) {
  const level = levels[race.id]?.[upgrade.id] ?? 0;
  const cost = upgrade.costs[level];
  const maxed = cost === undefined;
  const button = element(
    "button",
    { type: "button", disabled: maxed || cost > points || buying },
    maxed ? "Al máximo" : `Comprar por ${plural(cost, "punto", "puntos")}`,
  );
  button.addEventListener("click", () => buy(race.id, upgrade.id));
  return element(
    "div",
    { className: "upgrade" },
    element("h3", {}, upgrade.name),
    element("p", {}, upgrade.ability
        ? `${upgrade.ability}. ${level ? "Comprada" : "Sin comprar"}.`
        : `${upgrade.stat}: ${signed(upgrade.amount)} por nivel. Nivel ${level} de ${upgrade.costs.length}.`),
    button,
  );
}

async function buy(race, upgrade) {
  if (buying) return;
  buying = true;
  showShop();
  const started = game;
  const spentFrom = points;
  try {
    const result = await post("/api/upgrade", { race, upgrade, points, levels: levels[race] ?? {} });
    if (started !== game) return;
    points += result.points - spentFrom; // puede haber ganado puntos mientras tanto
    levels[race] = result.levels;
    races.set(race, result.race);
    showInfo();
    showRaces();
  } catch (error) {
    console.error(error);
    if (started === game) say("No se pudo comprar la mejora. Comprueba la conexión y vuelve a intentarlo.", true);
  } finally {
    buying = false;
    showShop();
  }
}

// --- Pestañas ---

const TABS = ["history", "races", "shop", "environment", "settings"];

function openTab(name) {
  for (const tab of TABS) {
    $(`tab-${tab}`).setAttribute("aria-selected", tab === name);
    $(`tab-${tab}`).tabIndex = tab === name || name === null ? 0 : -1;
    $(`view-${tab}`).hidden = tab !== name;
  }
  if (name !== "environment" && picking) setPicking(false);
  fitSheet();
}

// --- Móvil ---
// Los paneles son una hoja que se abre sobre la barra de abajo, y puede estar cerrada.
const mobile = matchMedia("(max-width: 64rem)");

const openedTab = () => TABS.find((tab) => !$(`view-${tab}`).hidden) ?? null;

// Con la hoja abierta el tablero se encoge para verse entero
function fitSheet() {
  const open = mobile.matches && (openedTab() !== null || selected !== null);
  const main = document.querySelector("main");
  if (open && !main.classList.contains("sheet-open")) scrollTo(0, 0);
  main.classList.toggle("sheet-open", open);
}

function syncLayout() {
  if (mobile.matches) {
    $("view-settings").append($("settings"), $("debugger"));
    openTab(null);
  } else {
    document.querySelector(".stage").append($("settings"));
    document.querySelector("main").prepend($("debugger"));
    if (["settings", null].includes(openedTab())) openTab("history");
  }
}

function toggleDebugger(open) {
  $("debugger-toggle").setAttribute("aria-expanded", open);
  $("debugger-content").hidden = !open;
  document.querySelector("main").classList.toggle("debugging", open);
}

// --- Turnos y fases ---

async function post(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

const requestTurn = () =>
  post("/api/turn", {
    width: size,
    height: size,
    organisms,
    rules: activeRules,
    upgrades: levels,
    food: [...food].map(cellOf),
    turn: turn + 1,
    environment: environmentSettings(),
  });

const turnFinished = () => !current || current.index === current.result.frames.length - 1;

const extinct = () => organisms.length === 0;

// Pone el tablero como estaba al terminar una fase del turno actual. Siempre se
// calcula desde el principio del turno, así que sirve para avanzar y para volver.
function showPhase(index) {
  const { result, before, record } = current;
  const frame = result.frames[index];
  const seen = result.frames.slice(0, index + 1);
  current.index = index;

  organisms = before.organisms.map((organism) => ({ ...organism }));
  food = new Set(before.food);
  deaths = new Map(before.deaths);
  temperatures = result.temperatures;
  environmentRequest++; // descarta ajustes pedidos antes que este turno
  for (const { events } of seen) {
    for (const move of events.moves ?? []) {
      Object.assign(organisms.find((o) => o.id === move.organism), move.to);
    }
    events.spawned?.forEach((cell) => food.add(keyOf(cell)));
    events.dropped?.forEach((cell) => food.add(keyOf(cell)));
    events.meals?.forEach((meal) => food.delete(keyOf(meal.cell)));
    for (const death of events.deaths ?? []) {
      organisms = organisms.filter((o) => o.id !== death.organism);
      deaths.set(death.organism, `turno ${record.number}, ${CAUSES[death.cause](death)}`);
    }
  }
  // Los contadores del turno (edad, energía...) se ven al terminarlo
  if (turnFinished()) {
    organisms = result.organisms;
    if (!current.rewarded) {
      current.rewarded = true;
      points += result.points_earned;
      showShop();
    }
  }

  for (const { phase, events } of seen.slice(record.phases.length)) record.phases.push({ phase, events });
  renderRecord(record);
  if (graphic) {
    moveGraphic(result);
    showEnvironment();
  } else {
    drawPhase();
  }
  const text = graphic ? describeTurn(result.frames) : describe(frame);
  say(text + (extinct() ? " No queda ninguno: empieza de nuevo." : ""));
  showInfo();
  showRaces();
  showControls();
}

// Dibuja en el tablero debugger la fase actual
function drawPhase() {
  drawFood();
  if (current) drawFrame(current.result.frames[current.index]);
  const alive = new Set(organisms.map((o) => o.id));
  nodes.forEach((node, id) => (node.style.display = alive.has(id) ? "" : "none"));
  organisms.forEach(place);
  drawZones();
}

// --- Tablero gráfico ---

const raceColor = (organism) => races.get(organism.race).color;

// `appear`: los organismos nacen creciendo, al empezar una partida
function resetGraphic(appear = false) {
  graphicBoard.setTerrain(
    allCells()
      .map((cell) => ({ ...cell, color: terrainAt(cell).color }))
      .filter((cell) => cell.color),
  );
  graphicBoard.reset(size, organisms, food, raceColor, appear);
}

// Anima de una vez todas las fases del turno: van a su celda final, comen y mueren
function moveGraphic({ frames }) {
  const dead = frames
    .flatMap(({ events }) => events.deaths ?? [])
    .map(({ organism, cell, cause }) => ({ id: organism, ...cell, cause }));
  const attacks = frames.flatMap(({ events }) => events.attacks ?? []);
  const dropped = new Set(frames.flatMap(({ events }) => events.dropped ?? []).map(keyOf));
  const meals = new Map(frames.flatMap(({ events }) => events.meals ?? []).map((m) => [keyOf(m.cell), m.organism]));
  const duration = TURN_MS[$("speed").value];
  graphicBoard.update({ organisms, food, dead, attacks, dropped, meals, duration, colorOf: raceColor });
}

function showBoard(value) {
  if (graphic === value) return;
  if (value && picking) setPicking(false);
  graphic = value;
  syncBoard();
  // El tablero que estaba oculto no se ha ido dibujando
  if (graphic) resetGraphic();
  else drawPhase();
  showInfo();
}

function syncBoard() {
  document.querySelector("main").classList.toggle("graphic", graphic);
  $("graphic").toggleAttribute("hidden", !graphic);
  board.toggleAttribute("hidden", graphic);
  $("show-graphic").setAttribute("aria-pressed", graphic);
  $("show-debug").setAttribute("aria-pressed", !graphic);
  if (graphic) graphicBoard.start();
  else graphicBoard.stop();
}

function describeTurn(frames) {
  const count = (name) => frames.reduce((total, { events }) => total + (events[name]?.length ?? 0), 0);
  const parts = [
    [count("moves"), "se mueve", "se mueven"],
    [count("attacks"), "ataca", "atacan"],
    [count("meals"), "come", "comen"],
    [count("deaths"), "muere", "mueren"],
  ];
  const text = parts.filter(([n]) => n > 0).map(([n, one, many]) => plural(n, one, many)).join(", ");
  return text ? `Organismos: ${text}.` : "En este turno no se mueve nadie.";
}

// --- Avance de la partida ---

// Pasa a la fase siguiente. Si el turno ha terminado, pide otro al backend.
async function nextPhase() {
  if (loading) return;
  if (turnFinished()) await newTurn();
  else showPhase(current.index + 1);
}

// Pasa al final del turno. Si ya ha terminado, pide otro y va a su final.
async function nextTurn() {
  if (loading) return;
  if (turnFinished()) await newTurn(true);
  else showPhase(current.result.frames.length - 1);
}

// Pide un turno al backend y enseña su primera fase, o la última
async function newTurn(finish = false) {
  if (extinct()) return stop();
  loading = true;
  showControls();
  const started = game;
  try {
    const result = await requestTurn();
    if (started !== game) return;
    if (result.frames.length === 0) result.frames.push({ phase: "idle", events: {}, cells: [] });
    turn++;
    $("turn").textContent = `Turno ${turn}`;
    const previous = current?.record;
    current = { result, before: { organisms, food, deaths }, record: logTurn(turn), index: -1, rewarded: false };
    if (previous) renderRecord(previous);
    showPhase(finish ? result.frames.length - 1 : 0);
  } catch (error) {
    console.error(error);
    if (started !== game) return;
    stop();
    say("No se pudo calcular el turno. Comprueba la conexión y vuelve a intentarlo.", true);
  } finally {
    loading = false;
    showControls();
  }
}

// Recorre las fases (o los turnos, en el tablero gráfico) solo hasta que se pausa o, con untilTurnEnd, hasta acabar el turno
async function play(untilTurnEnd = false) {
  const mine = ++playback;
  playing = true;
  showControls();
  while (playback === mine) {
    const asked = performance.now();
    await (graphic ? nextTurn() : nextPhase());
    if (playback !== mine) return;
    if (untilTurnEnd && !loading && turnFinished()) return stop();
    const speed = $("speed").value;
    // El turno siguiente se pide antes de que acabe la animación, para que no haya parones
    const delay = performance.now() - asked;
    await wait(graphic ? Math.max(100, TURN_MS[speed] - delay) : PHASE_MS[speed]);
  }
}

function stop() {
  playback++;
  playing = false;
  showControls();
}

function showControls() {
  $("play").textContent = playing ? "Pausar" : "Reproducir";
  $("step").textContent = turnFinished() ? "Avanzar un turno" : "Terminar el turno";
  const over = extinct() && turnFinished();
  $("play").disabled = over && !playing;
  $("step").disabled = playing || loading || over;
  $("phase-next").disabled = playing || loading || over;
  $("phase-previous").disabled = playing || loading || !current || current.index === 0;
  $("phase-name").textContent = current
    ? `Fase ${current.index + 1} de ${current.result.frames.length}: ${PHASES[current.result.frames[current.index].phase]}`
    : "Sin empezar";
}

// En el registro, baja hasta la fase que se está viendo
function scrollToPhase() {
  const view = $("view-history");
  const item = view.querySelector("[aria-current]");
  if (item) view.scrollTop += item.getBoundingClientRect().top - view.getBoundingClientRect().top - 8;
}

function syncSettings() {
  const side = Number($("size").value);
  $("count").max = Math.floor((side * side) / 2);
  $("size-value").textContent = `${side} × ${side}`;
  $("count-value").textContent = $("count").value;
  $("speed-value").textContent = $("speed").value;
  for (const id of ["food-probability", "zone-food"]) $(`${id}-value`).textContent = `${$(id).value} %`;
  for (const id of ["temperature", "variation", "target", "zone-temperature"]) {
    $(`${id}-value`).textContent = `${$(id).value} °C`;
  }
  $("target-turns-value").textContent = plural(Number($("target-turns").value), "turno", "turnos");
  $("oscillation").hidden = !$("oscillates").checked;
}

$("play").addEventListener("click", () => (playing ? stop() : play()));
$("step").addEventListener("click", () => play(true));
$("phase-next").addEventListener("click", async () => {
  await nextPhase();
  scrollToPhase();
});
$("phase-previous").addEventListener("click", () => {
  showPhase(current.index - 1);
  scrollToPhase();
});
$("debugger-toggle").addEventListener("click", () => toggleDebugger($("debugger-content").hidden));
$("show-graphic").addEventListener("click", () => showBoard(true));
$("show-debug").addEventListener("click", () => showBoard(false));
$("climate").replaceChildren(
  ...Object.entries(CLIMATES).map(([value, { name }]) => element("option", { value }, name)),
);
$("climate").addEventListener("change", () => graphicBoard.setClimate($("climate").value));
$("info-close").addEventListener("click", () => select(null));
mobile.addEventListener("change", syncLayout);
$("settings").addEventListener("input", (event) => {
  syncSettings();
  if (event.target.id !== "speed") restart();
});
$("settings").addEventListener("submit", (event) => {
  event.preventDefault();
  restart();
  if (mobile.matches) openTab(null); // para ver la partida nueva
});

for (const id of ["food-probability", "temperature", "variation", "oscillates", "target", "target-turns"]) {
  $(id).addEventListener("input", () => {
    syncSettings();
    drawZones();
    if (id !== "food-probability") refreshEnvironment();
  });
}
for (const id of ["zone-food", "zone-temperature"]) $(id).addEventListener("input", syncSettings);
for (const id of ["zone-property", "zone-terrain"]) $(id).addEventListener("change", showZoneProperty);
$("layer").addEventListener("change", () => {
  if ($("layer").value !== "none") showBoard(false);
  drawZones();
});
$("pick").addEventListener("click", () => setPicking(!picking));
$("zone-apply").addEventListener("click", () => {
  const value = zoneValue();
  // El tipo normal es no tener ninguno propio
  changePicked(value === "normal" ? undefined : value);
});
$("zone-reset").addEventListener("click", () => changePicked(undefined));
$("zone-clear").addEventListener("click", () => {
  picked.clear();
  drawZones();
});
TABS.forEach((tab, i) => {
  $(`tab-${tab}`).addEventListener("click", () => {
    // En móvil, la pestaña abierta cierra la hoja. La ficha del organismo va encima, así que se quita.
    const close = mobile.matches && selected === null && openedTab() === tab;
    if (mobile.matches && selected !== null) select(null);
    openTab(close ? null : tab);
  });
  $(`tab-${tab}`).addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    // En pantallas anchas no hay pestaña de ajustes
    const tabs = mobile.matches ? TABS : TABS.filter((name) => name !== "settings");
    const next = tabs[(i + step + tabs.length) % tabs.length];
    openTab(next);
    $(`tab-${next}`).focus();
  });
});

async function start() {
  syncLayout();
  syncBoard();
  try {
    const response = await fetch("/api/config");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const config = await response.json();
    baseRaces = config.races;
    shopUpgrades = config.upgrades;
    startingPoints = config.starting_points;
    terrains = new Map(config.terrains.map((terrain) => [terrain.id, terrain]));
    $("zone-terrain").replaceChildren(
      ...config.terrains.map((terrain) => element("option", { value: terrain.id }, terrain.name)),
    );
    $("food-probability").value = Math.round(config.environment.food_probability * 100);
    $("temperature").value = config.environment.temperature;
    $("variation").value = config.environment.variation;
    showZoneProperty();
    showRules(config.rules);
  } catch (error) {
    console.error(error);
    say("No se pudo cargar el juego. Comprueba la conexión y recarga la página.", true);
    return;
  }
  syncSettings();
  for (const control of document.querySelectorAll(CONTROLS)) control.disabled = false;
  restart();
}

// Hasta tener la configuración del backend no hay partida que controlar
const CONTROLS = "#play, #step, .stepper button, #settings input, #settings button, #debugger button, #pick";
for (const control of document.querySelectorAll(CONTROLS)) control.disabled = true;
start();
