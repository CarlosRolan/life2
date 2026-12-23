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

class GraphicBoard {
  constructor(canvas, onSelect) {
    this.canvas = canvas;
    this.context = canvas.getContext("2d");
    this.size = 1; // celdas por lado
    this.cells = new Map(); // id -> organismo dibujado
    this.food = new Map(); // "fila,columna" -> comida dibujada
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
  reset(size, organisms, food, colorOf) {
    this.size = size;
    this.cells.clear();
    this.food.clear();
    this.update({ organisms, food, dead: [], duration: 0, colorOf });
  }

  // Anima hasta el final de un turno. `dead` son los que mueren, con la celda en la que mueren.
  update({ organisms, food, dead, attacks = [], dropped = new Set(), duration, colorOf }) {
    const now = performance.now();
    for (const organism of organisms) this.send(organism, now, duration, colorOf(organism));
    for (const death of dead) {
      const cell = this.cells.get(death.id);
      if (!cell) continue;
      this.send({ ...death, race: cell.race }, now, duration, cell.color);
      cell.diesAt = now + duration;
    }
    // Las peleas van casi al final, cuando los rivales ya están juntos
    for (const { attacker, victim } of attacks) {
      const cell = this.cells.get(attacker);
      const target = this.cells.get(victim);
      if (!cell || !target) continue;
      const at = now + duration * (0.55 + Math.random() * 0.15);
      const lasts = Math.min(500, duration * 0.3);
      cell.lunge = { target, at, lasts };
      target.hurtAt = at + lasts / 2;
    }
    // La comida sale al empezar el turno y se la comen al final, cuando llegan a ella
    for (const [key, item] of this.food) {
      if (!food.has(key) && item.eatenAt === undefined) item.eatenAt = now + duration * 0.8;
    }
    for (const key of food) {
      if (this.food.has(key) && this.food.get(key).eatenAt === undefined) continue;
      const [row, col] = key.split(",").map(Number);
      this.food.set(key, {
        x: col + 0.5 + (Math.random() - 0.5) * 0.6,
        y: row + 0.5 + (Math.random() - 0.5) * 0.6,
        // La que deja un muerto sale cuando se deshace
        bornAt: !duration ? -Infinity : now + (dropped.has(key) ? duration : Math.random() * duration * 0.3),
      });
    }
  }

  send({ id, row, col }, now, duration, color) {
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
    const delay = Math.random() * 0.25 * duration;
    Object.assign(cell, { fromX: goal.x, fromY: goal.y, toX: x, toY: y });
    Object.assign(cell, { startsAt: now + delay, travel: duration - delay, stiffness: 13 / Math.max(0.3, duration / 1000) });
    if (!duration) Object.assign(cell, { x, y, vx: 0, vy: 0 });
  }

  create(x, y) {
    const random = (low, high) => low + Math.random() * (high - low);
    return {
      x, y, vx: 0, vy: 0,
      fromX: x, fromY: y, toX: x, toY: y, startsAt: 0, travel: 0, stiffness: 10,
      angle: random(0, 6.3),
      radius: random(0.27, 0.36),
      phase: random(0, 100),
      pace: random(0.8, 1.25),
      granules: Array.from({ length: 5 }, () => ({ angle: random(0, 6.3), distance: random(0.25, 0.7), radius: random(0.05, 0.11) })),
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
      if (cell.diesAt && now > cell.diesAt + 1200) {
        this.cells.delete(id);
        continue;
      }
      const goal = GraphicBoard.goal(cell, now);
      const t = (now / 1000) * cell.pace + cell.phase;
      if (cell.lunge) {
        // Embestida: se echa sobre la víctima y vuelve a su sitio
        const { target, at, lasts } = cell.lunge;
        const progress = (now - at) / lasts;
        if (progress > 1) cell.lunge = null;
        else if (progress > 0) {
          const push = 0.6 * Math.sin(progress * Math.PI);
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
      if (speed > 0.05) {
        // Gira poco a poco hacia donde va, por el lado más corto
        const turn = Math.atan2(cell.vy, cell.vx) - cell.angle;
        cell.angle += Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, dt * steps * (1.5 + speed * 3));
      }
    }
    for (const [key, item] of this.food) if (item.eatenAt && now > item.eatenAt + 350) this.food.delete(key);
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
  }

  drawFood(item, now, time) {
    const born = Math.min(1, Math.max(0, (now - item.bornAt) / 500));
    const left = item.eatenAt ? Math.min(1, Math.max(0, 1 - (now - item.eatenAt) / 350)) : 1;
    const radius = 0.11 * born * left * (1 + 0.08 * Math.sin(time * 2 + item.x * 9));
    if (radius <= 0) return;
    const { context } = this;
    context.fillStyle = "#b6ff8a40";
    context.beginPath();
    context.arc(item.x, item.y, radius * 2, 0, 6.3);
    context.fill();
    context.fillStyle = "#a5f56f";
    context.beginPath();
    context.arc(item.x, item.y, radius, 0, 6.3);
    context.fill();
  }

  drawOrganism(cell, now, time, detailed, selected) {
    const { context } = this;
    // Al morir se hincha un poco y se deshace
    const dying = cell.diesAt ? Math.min(1, Math.max(0, (now - cell.diesAt) / 1200)) : 0;
    const speed = Math.min(1, Math.hypot(cell.vx, cell.vy) / 2.5);
    const t = time * cell.pace + cell.phase;
    const stretch = 1.12 + 0.28 * speed + 0.05 * Math.sin(t * 2.2);
    const radius = cell.radius * (1 + 0.35 * dying);

    context.save();
    context.globalAlpha = 1 - dying;
    context.translate(cell.x, cell.y);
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
      const wave = 1 + 0.07 * Math.sin(angle * 2 + t * 1.6) + 0.05 * Math.sin(angle * 3 - t * 2.3);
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
    context.globalAlpha = 0.55 * (1 - dying);
    context.fillStyle = cell.color;
    context.fill();
    // Destello rojo al recibir un ataque
    const hurt = cell.hurtAt && now > cell.hurtAt ? Math.max(0, 1 - (now - cell.hurtAt) / 500) : 0;
    if (hurt) {
      context.globalAlpha = 0.8 * hurt * (1 - dying);
      context.fillStyle = "#ff2f4b";
      context.fill();
    }
    context.globalAlpha = 0.95 * (1 - dying);
    context.strokeStyle = cell.color;
    context.lineWidth = 0.045;
    context.stroke();

    // Núcleo, que se queda atrás al acelerar, y gránulos
    context.fillStyle = "#16234f";
    context.globalAlpha = 0.55 * (1 - dying);
    context.beginPath();
    context.ellipse(-radius * 0.3 * speed, radius * 0.08 * Math.sin(t), radius * 0.36, radius * 0.28, 0.4, 0, 6.3);
    context.fill();
    if (detailed) {
      context.globalAlpha = 0.28 * (1 - dying);
      for (const granule of cell.granules) {
        const angle = granule.angle + t * 0.25;
        context.beginPath();
        context.arc(
          Math.cos(angle) * granule.distance * radius * stretch,
          Math.sin(angle) * granule.distance * radius * 0.85,
          granule.radius * radius * 1.6, 0, 6.3,
        );
        context.fill();
      }
    }
    context.restore();
  }
}
