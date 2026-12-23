"use strict";

// Sin sintaxis posterior a ES2020: los móviles con navegadores antiguos no cargarían la página.

// Tablero gráfico: dibuja a los organismos como en una placa vista al microscopio.
// Solo dibuja. Recibe cómo queda el tablero al final de cada turno y anima el camino.

// Fondo de cada clima. Con `image` (la dirección de una imagen) se usa esa imagen
// y el color queda para mientras carga.
const CLIMATES = {
  temperate: { name: "Templado", color: "#3f6f52", image: null },
  dry: { name: "Seco", color: "#a06a35", image: null },
  arctic: { name: "Ártico", color: "#4f8fb3", image: null },
};

// Lo que se aleja cada organismo del centro de su celda, para que no se note la cuadrícula
const WANDER = 0.16;
// Margen alrededor de las celdas, para que nadie salga cortado por el borde
const MARGIN = 0.35;
const OUTLINE_POINTS = 12;
// Tope de gotas, burbujas y ondas a la vez, para que el móvil no se atasque
const MAX_PARTICLES = 500;
// Puntos dorados que se dibujan como mucho dentro de un organismo: uno por unidad de energía
const MAX_GRAINS = 10;
// Cómo se ve cada muerte: lo que dura en milisegundos y el color que toma el cuerpo
const DEATHS = {
  hunger: { lasts: 1300, tint: "#5b5a50" },
  combat: { lasts: 450, tint: "#ff2f4b" },
  heat: { lasts: 1200, tint: "#ff7a1f" },
  cold: { lasts: 1500, tint: "#a8e6ff" },
  deadly_cell: { lasts: 1000, tint: "#4b1466" },
};

const clamp = (value) => Math.min(1, Math.max(0, value));
// Sube de 0 a 1 y vuelve a 0 durante `lasts` milisegundos desde `at`
const pulse = (now, at, lasts) => (now > at && now < at + lasts ? Math.sin(((now - at) / lasts) * Math.PI) : 0);

class GraphicBoard {
  constructor(canvas, onSelect) {
    this.canvas = canvas;
    this.context = canvas.getContext("2d");
    this.size = 1; // celdas por lado
    this.cells = new Map(); // id -> organismo dibujado
    this.food = new Map(); // "fila,columna" -> comida dibujada
    this.particles = []; // gotas, burbujas y ondas
    this.terrain = []; // celdas con color propio: { row, col, color }
    this.selected = null;
    this.climate = "temperate";
    this.running = false;
    this.background = null; // fondo ya pintado; null = hay que volver a pintarlo
    this.calm = matchMedia("(prefers-reduced-motion: reduce)");
    this.specks = Array.from({ length: 40 }, () => ({
      x: Math.random(),
      y: Math.random(),
      radius: 0.0012 + Math.random() * 0.003,
      phase: Math.random() * 6.3,
    }));

    canvas.addEventListener("click", (event) => {
      const id = this.organismAt(event.offsetX, event.offsetY);
      if (id !== null) onSelect(id);
    });
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  // --- Lo que recibe de la página ---

  // Pone el tablero sin animar: partida nueva o cambio de vista
  reset(size, organisms, food, colorOf, appear = false) {
    this.size = size;
    this.cells.clear();
    this.food.clear();
    this.particles = [];
    this.update({ organisms, food, dead: [], duration: 0, colorOf });
    if (!appear || this.calm.matches) return;
    const now = performance.now();
    for (const cell of this.cells.values()) cell.bornAt = now + Math.random() * 500;
  }

  // Anima hasta el final de un turno: primero nadan, luego pelean y al final comen.
  // `dead` son los que mueren, con la celda y la causa. `meals` dice quién se come cada comida.
  update({ organisms, food, dead, attacks = [], dropped = new Set(), meals = new Map(), duration, colorOf }) {
    const now = performance.now();
    // Si hay pelea, llegan antes para que dé tiempo a verla
    const swim = duration * (attacks.length ? 0.6 : 1);
    for (const organism of organisms) this.send(organism, now, swim, duration, colorOf(organism));
    for (const { cause, ...death } of dead) {
      const cell = this.cells.get(death.id);
      if (!cell) continue;
      this.send({ ...death, energy: 0 }, now, swim, duration, cell.color);
      cell.death = cause;
      cell.diesAt = now + (cause === "hunger" ? duration * 0.95 : swim);
    }

    const lasts = Math.min(600, duration * 0.35);
    attacks.forEach(({ attacker, victim, duel, stolen }, i) => {
      const winner = this.cells.get(attacker);
      const loser = this.cells.get(victim);
      if (!winner || !loser) return;
      // En el mismo orden en que ocurren, para que nadie ataque después de muerto
      const at = now + duration * (0.5 + (0.2 * i) / attacks.length);
      const hit = at + lasts / 2;
      winner.lunge = { target: loser, at, lasts, push: duel ? 0.45 : 0.6 };
      // En un duelo se embisten los dos a la vez
      if (duel) loser.lunge = { target: winner, at, lasts, push: 0.45 };
      loser.hurtAt = hit;
      if (loser.death === "combat") loser.diesAt = hit + lasts * 0.3;
      this.schedule(hit, () => {
        if (duel) this.clash(winner, loser, hit);
        this.drain(loser, winner, hit, lasts, stolen);
      });
    });

    // La comida sale al empezar el turno y se la comen al final, cuando llegan a ella
    const eat = (key, item) => {
      item.eatenAt = now + duration * 0.85;
      item.eater = this.cells.get(meals.get(key));
      if (item.eater) item.eater.gulpAt = item.eatenAt + 300;
    };
    const addFood = (key, bornAt) => {
      const [row, col] = key.split(",").map(Number);
      const x = col + 0.5 + (Math.random() - 0.5) * 0.6;
      const y = row + 0.5 + (Math.random() - 0.5) * 0.6;
      this.food.set(key, { x, y, bornAt });
      return this.food.get(key);
    };
    for (const [key, item] of this.food) {
      if (!food.has(key) && item.eatenAt === undefined) eat(key, item);
    }
    for (const key of meals.keys()) {
      // Ha salido y se la han comido en el mismo turno
      if (!this.food.has(key)) eat(key, addFood(key, now));
    }
    for (const key of food) {
      if (this.food.has(key) && this.food.get(key).eatenAt === undefined) continue;
      // La que deja un muerto sale cuando se deshace
      const wait = dropped.has(key) ? duration * 0.95 : Math.random() * duration * 0.3;
      addFood(key, duration ? now + wait : -Infinity);
    }
  }

  send({ id, row, col, energy }, now, swim, duration, color) {
    const x = col + 0.5;
    const y = row + 0.5;
    let cell = this.cells.get(id);
    if (!cell) {
      cell = this.create(x, y);
      this.cells.set(id, cell);
    }
    cell.color = color;
    const goal = GraphicBoard.goal(cell, now);
    // Cada uno arranca un poco antes o después, para que no se muevan todos a la vez
    const delay = Math.random() * 0.25 * swim;
    Object.assign(cell, { fromX: goal.x, fromY: goal.y, toX: x, toY: y });
    Object.assign(cell, { startsAt: now + delay, travel: swim - delay, stiffness: 13 / Math.max(0.3, swim / 1000) });
    // La energía que se ve dentro cambia al final del turno, tras las peleas y la comida
    Object.assign(cell, { energy, energyAt: now + duration * 0.75 });
    if (!duration) Object.assign(cell, { x, y, vx: 0, vy: 0, grains: energy });
  }

  // --- Efectos ---

  // Deja algo para más tarde: se lanza desde `move`, así se para cuando se para el tablero
  schedule(at, run) {
    this.particles.push({ kind: "later", at, lasts: 0, run });
  }

  // Tipos: "drop" vuela de un organismo a otro, "bubble" flota suelta y "ring" es una onda
  emit(particle) {
    if (this.calm.matches || this.particles.length >= MAX_PARTICLES) return;
    this.particles.push(particle);
  }

  // Salpicadura en todas direcciones
  burst(x, y, count, color, now, speed = 1.6) {
    for (let i = 0; i < count; i++) {
      const angle = ((i + Math.random()) / count) * 6.3;
      const force = speed * (0.4 + Math.random() * 0.6);
      this.emit({
        kind: "bubble", x, y, vx: Math.cos(angle) * force, vy: Math.sin(angle) * force,
        radius: 0.03 + Math.random() * 0.05, color, at: now, lasts: 400 + Math.random() * 500,
      });
    }
  }

  // Choque de un duelo, en el punto medio entre los dos
  clash(first, second, now) {
    const x = (first.x + second.x) / 2;
    const y = (first.y + second.y) / 2;
    this.emit({ kind: "ring", x, y, radius: 0.85, color: "#ffd95a", at: now, lasts: 450 });
    this.burst(x, y, 7, "#ffd95a", now, 2.4);
  }

  // Gotas de energía que pasan de la víctima al atacante
  drain(from, to, now, lasts, stolen) {
    if (!stolen) return;
    const flight = Math.max(200, lasts);
    for (let i = 0; i < 5; i++) {
      const bend = (Math.random() - 0.5) * 0.7;
      this.emit({ kind: "drop", from, to, bend, radius: 0.075, color: "#ffd95a", at: now + i * flight * 0.1, lasts: flight });
    }
    to.gulpAt = now + flight;
  }

  // Lo que sale del cuerpo al empezar a morir
  die(cell, now) {
    const { x, y } = cell;
    if (cell.death === "combat") {
      this.emit({ kind: "ring", x, y, radius: 0.7, color: "#ff6a7d", at: now, lasts: 400 });
      this.burst(x, y, 12, cell.color, now, 2);
    } else if (cell.death === "heat") {
      this.burst(x, y, 9, "#ffb27a", now, 0.8);
    } else if (cell.death === "cold") {
      this.emit({ kind: "ring", x, y, radius: 0.55, color: "#d5f4ff", at: now, lasts: 700 });
    } else if (cell.death === "deadly_cell") {
      this.burst(x, y, 10, "#7a2b9c", now, 0.7);
    }
  }

  create(x, y) {
    const random = (low, high) => low + Math.random() * (high - low);
    return {
      x, y, vx: 0, vy: 0,
      energy: 0, grains: 0, energyAt: 0,
      fromX: x, fromY: y, toX: x, toY: y, startsAt: 0, travel: 0, stiffness: 10,
      angle: random(0, 6.3),
      radius: random(0.27, 0.36),
      phase: random(0, 100),
      pace: random(0.8, 1.25),
      granules: Array.from({ length: MAX_GRAINS }, (_, i) => ({ angle: i * 2.4 + random(-0.3, 0.3), distance: random(0.4, 0.72), radius: random(0.08, 0.12) })),
    };
  }

  setTerrain(terrain) {
    this.terrain = terrain;
    this.background = null;
  }

  setClimate(climate) {
    this.climate = climate;
    this.background = null;
    const { image } = CLIMATES[climate];
    this.picture = null;
    if (!image) return;
    const picture = new Image();
    picture.onload = () => {
      if (this.climate !== climate) return;
      this.picture = picture;
      this.background = null;
    };
    picture.src = image;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.resize();
    const frame = (now) => {
      if (!this.running) return;
      this.move(now);
      this.draw(now);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  stop() {
    this.running = false;
  }

  // Lo que mide el tablero dibujado, en celdas
  get span() {
    return this.size + 2 * MARGIN;
  }

  organismAt(offsetX, offsetY) {
    const scale = this.span / this.canvas.clientWidth;
    const x = offsetX * scale - MARGIN;
    const y = offsetY * scale - MARGIN;
    let nearest = null;
    let best = 0.7;
    for (const [id, cell] of this.cells) {
      if (cell.diesAt) continue;
      const distance = Math.hypot(cell.x - x, cell.y - y);
      if (distance < best) [best, nearest] = [distance, id];
    }
    return nearest;
  }

  // --- Movimiento ---

  // Punto que persigue un organismo: va en línea recta de una celda a otra
  static goal(cell, now) {
    const progress = cell.travel ? Math.min(1, Math.max(0, (now - cell.startsAt) / cell.travel)) : 1;
    return {
      x: cell.fromX + (cell.toX - cell.fromX) * progress,
      y: cell.fromY + (cell.toY - cell.fromY) * progress,
    };
  }

  // El cuerpo sigue a su punto como con un muelle, así que las esquinas salen curvas
  move(now) {
    const elapsed = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    const steps = Math.ceil(elapsed / 0.017);
    const dt = elapsed / steps || 0;
    const wander = this.calm.matches ? 0 : WANDER;
    for (const [id, cell] of this.cells) {
      if (cell.diesAt && now > cell.diesAt) {
        if (now > cell.diesAt + DEATHS[cell.death].lasts) {
          this.cells.delete(id);
          continue;
        }
        if (!cell.burst) this.die(cell, now);
        cell.burst = true;
      }
      if (now > cell.energyAt) cell.grains += (cell.energy - cell.grains) * Math.min(1, elapsed * 5);
      const goal = GraphicBoard.goal(cell, now);
      const t = (now / 1000) * cell.pace + cell.phase;
      if (cell.lunge) {
        // Embestida: se echa sobre la víctima y vuelve a su sitio
        const { target, at, lasts, push: reach } = cell.lunge;
        const progress = (now - at) / lasts;
        if (progress > 1) cell.lunge = null;
        else if (progress > 0) {
          const push = reach * Math.sin(progress * Math.PI);
          goal.x += (target.x - cell.x) * push;
          goal.y += (target.y - cell.y) * push;
        }
      }
      goal.x += wander * (Math.sin(t * 0.9) + 0.5 * Math.sin(t * 1.7 + 2));
      goal.y += wander * (Math.cos(t * 0.8 + 1) + 0.5 * Math.sin(t * 1.5));
      for (let i = 0; i < steps; i++) {
        const k = cell.stiffness;
        cell.vx += (k * k * (goal.x - cell.x) - 2 * k * cell.vx) * dt;
        cell.vy += (k * k * (goal.y - cell.y) - 2 * k * cell.vy) * dt;
        cell.x += cell.vx * dt;
        cell.y += cell.vy * dt;
      }
      const speed = Math.hypot(cell.vx, cell.vy);
      // Estela de burbujas al nadar rápido
      if (speed > 0.7 && Math.random() < elapsed * 5) {
        const x = cell.x - (cell.vx / speed) * cell.radius;
        const y = cell.y - (cell.vy / speed) * cell.radius;
        const radius = 0.02 + Math.random() * 0.03;
        this.emit({ kind: "bubble", x, y, vx: -cell.vx * 0.15, vy: -cell.vy * 0.15, radius, color: "#ffffff", at: now, lasts: 900 });
      }
      if (speed > 0.05) {
        // Gira poco a poco hacia donde va, por el lado más corto
        const turn = Math.atan2(cell.vy, cell.vx) - cell.angle;
        cell.angle += Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, dt * steps * (1.5 + speed * 3));
      }
    }
    this.moveParticles(now, elapsed);
    for (const [key, item] of this.food) if (item.eatenAt && now > item.eatenAt + 350) this.food.delete(key);
  }

  moveParticles(now, elapsed) {
    const due = this.particles.filter((p) => p.kind === "later" && now >= p.at);
    this.particles = this.particles.filter((p) => now < p.at + p.lasts);
    // Al volver de otra pestaña, los efectos que ya han pasado no se lanzan todos de golpe
    for (const { at, run } of due) if (now < at + 1000) run();
    for (const p of this.particles) {
      if (p.kind !== "bubble") continue;
      p.x += p.vx * elapsed;
      p.y += p.vy * elapsed;
      // El líquido las frena
      p.vx *= Math.max(0, 1 - 3 * elapsed);
      p.vy *= Math.max(0, 1 - 3 * elapsed);
    }
  }

  // --- Dibujo ---

  resize() {
    const side = Math.round(this.canvas.clientWidth * Math.min(2, devicePixelRatio || 1));
    if (!side || side === this.canvas.width) return;
    this.canvas.width = this.canvas.height = side;
    this.background = null;
  }

  paintBackground() {
    const side = this.canvas.width;
    const background = document.createElement("canvas");
    background.width = background.height = side;
    const context = background.getContext("2d");
    context.fillStyle = CLIMATES[this.climate].color;
    context.fillRect(0, 0, side, side);
    if (this.picture) {
      // La imagen llena el tablero sin deformarse
      const { width, height } = this.picture;
      const scale = side / Math.min(width, height);
      context.drawImage(this.picture, (side - width * scale) / 2, (side - height * scale) / 2, width * scale, height * scale);
    }

    if (this.terrain.length) this.paintTerrain(context, side);

    // Luz del microscopio: más fuerte en el centro
    const light = context.createRadialGradient(side * 0.45, side * 0.42, 0, side / 2, side / 2, side * 0.75);
    light.addColorStop(0, "#ffffff30");
    light.addColorStop(0.5, "#ffffff00");
    light.addColorStop(0.5, "#00000000");
    light.addColorStop(1, "#00000059");
    context.fillStyle = light;
    context.fillRect(0, 0, side, side);
    this.background = background;
  }

  // Tipos de celda como manchas de borde irregular. Se pintan en pequeño y se amplían para difuminarlas.
  paintTerrain(context, side) {
    const small = document.createElement("canvas");
    small.width = small.height = Math.min(side, Math.round(this.span * 7));
    const stains = small.getContext("2d");
    stains.scale(small.width / this.span, small.width / this.span);
    stains.translate(MARGIN, MARGIN);
    for (const { row, col, color } of this.terrain) {
      stains.fillStyle = color;
      stains.beginPath();
      // Radio distinto en cada celda, pero siempre el mismo para la misma
      stains.arc(col + 0.5, row + 0.5, 0.68 + 0.14 * Math.sin(row * 12.9 + col * 78.2), 0, 6.3);
      stains.fill();
    }
    context.globalAlpha = 0.85;
    context.imageSmoothingQuality = "high";
    context.drawImage(small, 0, 0, side, side);
    context.globalAlpha = 1;
  }

  draw(now) {
    const { context, canvas } = this;
    if (!canvas.width) return;
    if (!this.background) this.paintBackground();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.drawImage(this.background, 0, 0);

    // Motas que flotan en el líquido
    const time = this.calm.matches ? 0 : now / 1000;
    context.fillStyle = "#ffffff2e";
    for (const speck of this.specks) {
      const x = (speck.x + 0.02 * Math.sin(time * 0.13 + speck.phase)) * canvas.width;
      const y = (speck.y + 0.02 * Math.cos(time * 0.11 + speck.phase * 2)) * canvas.width;
      context.beginPath();
      context.arc(x, y, speck.radius * canvas.width, 0, 6.3);
      context.fill();
    }

    const unit = canvas.width / this.span;
    context.scale(unit, unit);
    context.translate(MARGIN, MARGIN);
    for (const item of this.food.values()) this.drawFood(item, now, time);
    // En celdas muy pequeñas los detalles no se verían
    for (const [id, cell] of this.cells) this.drawOrganism(cell, now, time, unit > 20, id === this.selected);
    this.drawParticles(now);
  }

  drawParticles(now) {
    const { context } = this;
    for (const p of this.particles) {
      if (p.kind === "later" || now < p.at) continue;
      const progress = clamp((now - p.at) / p.lasts);
      context.beginPath();
      if (p.kind === "ring") {
        context.globalAlpha = 1 - progress;
        context.strokeStyle = p.color;
        context.lineWidth = 0.09 * (1 - progress) + 0.01;
        context.arc(p.x, p.y, p.radius * Math.sqrt(progress), 0, 6.3);
        context.stroke();
        continue;
      }
      let { x, y } = p;
      let radius = p.radius;
      if (p.kind === "drop") {
        // Vuela en curva y siempre acaba en el atacante, aunque se mueva
        const dx = p.to.x - p.from.x;
        const dy = p.to.y - p.from.y;
        const curve = p.bend * Math.sin(progress * Math.PI);
        x = p.from.x + dx * progress - dy * curve;
        y = p.from.y + dy * progress + dx * curve;
        context.globalAlpha = 0.3;
        context.fillStyle = p.color;
        context.arc(x, y, radius * 2.2, 0, 6.3);
        context.fill();
        context.beginPath();
        context.globalAlpha = 1;
      } else {
        context.globalAlpha = 0.75 * (1 - progress);
        radius *= 1 - 0.4 * progress;
      }
      context.fillStyle = p.color;
      context.arc(x, y, radius, 0, 6.3);
      context.fill();
    }
    context.globalAlpha = 1;
  }

  drawFood(item, now, time) {
    const born = clamp((now - item.bornAt) / 500);
    const eaten = item.eatenAt ? clamp((now - item.eatenAt) / 350) : 0;
    // Al salir se pasa un poco de tamaño y vuelve
    const pop = born + 0.5 * Math.sin(born * Math.PI);
    const radius = 0.11 * pop * (1 - eaten * eaten) * (1 + 0.08 * Math.sin(time * 2 + item.x * 9));
    if (radius <= 0) return;
    // Quien se la come la absorbe
    const { eater } = item;
    const x = item.x + (eater ? (eater.x - item.x) * eaten : 0);
    const y = item.y + (eater ? (eater.y - item.y) * eaten : 0);
    const { context } = this;
    context.fillStyle = "#b6ff8a40";
    context.beginPath();
    context.arc(x, y, radius * 2, 0, 6.3);
    context.fill();
    context.fillStyle = "#a5f56f";
    context.beginPath();
    context.arc(x, y, radius, 0, 6.3);
    context.fill();
  }

  drawOrganism(cell, now, time, detailed, selected) {
    const { context } = this;
    const born = cell.bornAt ? clamp((now - cell.bornAt) / 600) : 1;
    if (!born) return;
    const death = DEATHS[cell.death];
    const dying = cell.diesAt ? clamp((now - cell.diesAt) / death.lasts) : 0;
    // De hambre encoge y se arruga; con calor o en combate se hincha; con frío se queda rígido
    const swell = { hunger: -0.5, combat: 0.6, heat: 0.45, cold: 0, deadly_cell: -0.3 }[cell.death] || 0;
    const wrinkle = cell.death === "hunger" || cell.death === "deadly_cell" ? 1 + 3 * dying : 1;
    // Con poca energía adelgaza y tiembla
    const weak = clamp(1 - cell.grains / 3);
    const gulp = pulse(now, cell.gulpAt, 450);
    const hurt = cell.hurtAt && now > cell.hurtAt ? clamp(1 - (now - cell.hurtAt) / 500) : 0;
    const speed = Math.min(1, Math.hypot(cell.vx, cell.vy) / 2.5);
    const t = (cell.death === "cold" && dying ? cell.diesAt / 1000 : time) * cell.pace + cell.phase;
    const stretch = 1.12 + 0.28 * speed + 0.05 * Math.sin(t * 2.2);
    const radius =
      cell.radius * (1 - 0.18 * weak + 0.22 * gulp + swell * dying) * (born + 0.35 * Math.sin(born * Math.PI));

    context.save();
    // Se apaga al final, cuando ya se ha visto de qué muere
    const alpha = 1 - dying * dying;
    const shake = time ? 0.03 * hurt + 0.012 * weak * (1 - dying) : 0;
    context.globalAlpha = alpha;
    context.translate(cell.x + shake * Math.sin(now * 0.05 + cell.phase), cell.y + shake * Math.cos(now * 0.043 + cell.phase));
    if (selected) {
      context.strokeStyle = "#ff4fa3";
      context.lineWidth = 0.07;
      context.beginPath();
      context.arc(0, 0, 0.56, 0, 6.3);
      context.stroke();
    }
    context.rotate(cell.angle);

    const points = [];
    for (let i = 0; i < OUTLINE_POINTS; i++) {
      const angle = (i / OUTLINE_POINTS) * 2 * Math.PI;
      const wave = 1 + wrinkle * (0.07 * Math.sin(angle * 2 + t * 1.6) + 0.05 * Math.sin(angle * 3 - t * 2.3));
      points.push([Math.cos(angle) * radius * wave * stretch, (Math.sin(angle) * radius * wave) / Math.sqrt(stretch)]);
    }

    if (detailed) {
      // Cilios: pelos cortos que baten alrededor del cuerpo
      context.strokeStyle = cell.color;
      context.lineWidth = 0.018;
      context.beginPath();
      points.forEach(([x, y], i) => {
        const next = points[(i + 1) % points.length];
        for (const [px, py] of [[x, y], [(x + next[0]) / 2, (y + next[1]) / 2]]) {
          const beat = 0.35 * Math.sin(t * 9 + i * 1.3) - 0.35;
          const length = 0.075 / (Math.hypot(px, py) || 1);
          context.moveTo(px, py);
          context.lineTo(px + (px - py * beat) * length, py + (py + px * beat) * length);
        }
      });
      context.stroke();
    }

    // Contorno: curva cerrada que pasa por el medio de cada par de puntos
    context.beginPath();
    points.forEach(([x, y], i) => {
      const next = points[(i + 1) % points.length];
      const middle = [(x + next[0]) / 2, (y + next[1]) / 2];
      if (i === 0) {
        const last = points[points.length - 1];
        context.moveTo((last[0] + x) / 2, (last[1] + y) / 2);
      }
      context.quadraticCurveTo(x, y, ...middle);
    });
    context.closePath();
    context.globalAlpha = 0.55 * alpha;
    context.fillStyle = cell.color;
    context.fill();
    // El cuerpo se tiñe: rojo al recibir un ataque, dorado al absorber energía o del color de su muerte
    for (const [color, amount] of [["#ff2f4b", hurt], ["#ffd95a", 0.6 * gulp], [death && death.tint, Math.min(1, dying * 4)]]) {
      if (!amount) continue;
      context.globalAlpha = 0.8 * amount * alpha;
      context.fillStyle = color;
      context.fill();
    }
    context.globalAlpha = 0.95 * alpha;
    context.strokeStyle = cell.color;
    context.lineWidth = 0.045;
    context.stroke();

    // Núcleo, que se queda atrás al acelerar, y gránulos
    context.fillStyle = "#16234f";
    context.globalAlpha = 0.55 * alpha;
    context.beginPath();
    context.ellipse(-radius * 0.3 * speed, radius * 0.08 * Math.sin(t), radius * 0.36, radius * 0.28, 0.4, 0, 6.3);
    context.fill();
    // Un grano dorado por cada unidad de energía
    context.fillStyle = "#ffd95a";
    cell.granules.forEach((grain, i) => {
      const lit = clamp(cell.grains - i);
      if (!lit) return;
      const angle = grain.angle + t * 0.25;
      context.globalAlpha = 0.95 * alpha;
      context.beginPath();
      context.arc(
        Math.cos(angle) * grain.distance * radius * stretch,
        Math.sin(angle) * grain.distance * radius * 0.85,
        grain.radius * radius * 1.5 * lit, 0, 6.3,
      );
      context.fill();
    });
    if (cell.death === "cold" && dying) {
      // Agujas de hielo que crecen desde el centro
      context.globalAlpha = alpha;
      context.strokeStyle = "#f2fcff";
      context.lineWidth = 0.03;
      context.beginPath();
      for (let i = 0; i < 6; i++) {
        const angle = (i / 6) * 2 * Math.PI;
        const length = radius * 1.5 * Math.min(1, dying * 3);
        context.moveTo(0, 0);
        context.lineTo(Math.cos(angle) * length, Math.sin(angle) * length);
      }
      context.stroke();
    }
    context.restore();
  }
}
