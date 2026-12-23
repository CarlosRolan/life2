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
  ["Posición", (o) => position(o)],
  ["Estado", (o) => STATES[states.get(o.id)]],
  ["Nombre", (o) => o.name],
  ["Raza", (o) => o.race],
  ["Edad", (o) => o.age],
  ["Energía", (o) => o.energy],
];

let size, organisms, turn, nodes, marks;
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
  return cells.slice(0, count).map((cell, id) => ({ id, row: Math.floor(cell / size), col: cell % size }));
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
  if (id !== null) nodes.get(id).parentNode.append(nodes.get(id)); // por encima de los demás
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
  size = Number($("size").value);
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
    nodes.set(id, node);
    setState(id, "NOT_FREE");
    place(organism);
  }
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
    if (frame.phase === "moves") continue;
    const at = `translate(${cell.col + 0.5} ${cell.row + 0.5})`;
    if (cell.state === "CONFLICT") {
      svg("path", { class: "cross", d: "M-.2-.2 .2 .2M.2-.2-.2 .2", transform: at }, marks);
    } else if (cell.state === "RESOLVED") {
      svg("path", { class: "arrow", d: "M-.22 0H.22M.05-.17 .22 0 .05 .17", transform: `${at} rotate(${ANGLES[cell.symbol] ?? 0})` }, marks);
    } else {
      svg("circle", { class: "option", r: 0.07, transform: at }, marks);
    }
  }
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function describe({ phase, events }) {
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

function explainPhase({ phase, events }, index) {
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
      summary: "Se elige un ganador al azar para cada celda.",
      lines: events.resolved.map((item) => [
        `Celda ${position(item.cell)}: gana `,
        organismRef(item.winner),
        item.losers.length === 1 ? ", pierde " : ", pierden ",
        ...organismRefs(item.losers),
      ]),
    };
  }
  return {
    title: index === 0 ? "Eligen celda" : "Los que perdieron vuelven a elegir",
    summary:
      `${plural(events.choices.length, "organismo elige", "organismos eligen")} una celda vecina al azar. ` +
      (events.conflicts.length ? `Hay ${plural(events.conflicts.length, "disputa", "disputas")}.` : "No hay disputas."),
    lines: [
      ...events.conflicts.map((item) => [`Celda ${position(item.cell)}: la quieren `, ...organismRefs(item.organisms)]),
      ...events.blocked.map((id) => [organismRef(id), " no tiene salida y se queda quieto"]),
    ],
  };
}

function renderPhase(phase, index) {
  const { title, summary, lines } = explainPhase(phase, index);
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
    const moves = frame.events.moves;
    summary.textContent =
      plural(disputes, "disputa", "disputas") +
      (moves ? `, ${plural(moves.length, "movimiento", "movimientos")}` : "");
    if (entry.open) list.append(renderPhase(phases.at(-1), phases.length - 1));
  };
}

async function requestTurn() {
  const response = await fetch("/api/turn", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ width: size, height: size, organisms }),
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
    for (const frame of result.frames) {
      drawFrame(frame);
      logPhase(frame);
      say(describe(frame));
      if (frame.phase === "moves") {
        organisms = result.organisms;
        organisms.forEach(place);
      }
      showInfo();
      await wait(PHASE_MS[$("speed").value]);
      if (current !== game) return;
    }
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

syncSettings();
restart();
