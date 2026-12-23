"use strict";

const SVG = "http://www.w3.org/2000/svg";
const PHASE_MS = { 1: 1600, 2: 1000, 3: 600, 4: 300, 5: 120 };
const ANGLES = { "→": 0, "↘": 45, "↓": 90, "↙": 135, "←": 180, "↖": 225, "↑": 270, "↗": 315 };

const $ = (id) => document.getElementById(id);
const board = $("board");

let size, organisms, turn, nodes, marks;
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

  board.replaceChildren();
  board.setAttribute("viewBox", `0 0 ${size} ${size}`);
  let lines = "";
  for (let i = 1; i < size; i++) lines += `M${i} 0V${size}M0 ${i}H${size}`;
  svg("path", { d: lines, class: "grid" }, board);
  marks = svg("g", {}, board);

  for (const organism of organisms) {
    const node = svg("g", { class: "organism" }, board);
    svg("circle", { r: 0.38 }, node);
    svg("text", {}, node).textContent = organism.id;
    nodes.set(organism.id, node);
    place(organism);
  }
  $("turn").textContent = "Turno 0";
  say("Cada organismo elige una celda vecina. Si dos eligen la misma, solo uno se mueve a ella.");
}

function drawFrame(frame) {
  marks.replaceChildren();
  for (const cell of frame.cells) {
    if (cell.organism !== null) {
      nodes.get(cell.organism).setAttribute("class", `organism ${cell.state}`);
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

function describe(frame, moved) {
  const count = (state) => frame.cells.filter((cell) => cell.state === state).length;
  if (frame.phase === "moves") {
    return `${plural(moved, "organismo se ha movido", "organismos se han movido")}.`;
  }
  if (frame.phase === "conflicts") return "Cada celda en disputa ya tiene ganador. Los que pierden vuelven a elegir.";
  const conflicts = count("CONFLICT");
  return conflicts
    ? `Los organismos eligen celda. Hay ${plural(conflicts, "celda en disputa", "celdas en disputa")}.`
    : "Todos han elegido celda y no hay disputas.";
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

    const before = new Map(organisms.map((o) => [o.id, o]));
    const moved = result.organisms.filter((o) => {
      const old = before.get(o.id);
      return old.row !== o.row || old.col !== o.col;
    }).length;

    turn++;
    $("turn").textContent = `Turno ${turn}`;
    for (const frame of result.frames) {
      drawFrame(frame);
      say(describe(frame, moved));
      if (frame.phase === "moves") {
        organisms = result.organisms;
        organisms.forEach(place);
      }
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
