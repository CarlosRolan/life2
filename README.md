# Life2 Backend — Proyecto (Guía de Configuración y Estructura)

Este documento resume **toda la configuración esencial del proyecto**, incluyendo:

- Cómo está organizada la estructura del proyecto.
- Cómo se debe ejecutar siempre el backend.
- Configuración correcta de VS Code.
- Manejo del entorno virtual.
- Centralización del `__pycache__`.

Es un recordatorio para ti dentro de unos meses, para abrir el proyecto y continuar sin tener que re‑aprender nada.

---

# 🌐 0. Versión web y despliegue en Vercel

El proyecto tiene dos partes separadas:

| Carpeta | Qué es |
| --- | --- |
| `backend/` | **El backend del juego**: motor de la simulación y API. Es la parte principal del repo. |
| `frontend/` | La página web. Solo habla con el backend por la API, así que se puede cambiar o sustituir sin tocar el motor. |

`app.py` une las dos partes. Está en la raíz porque Vercel lo busca ahí, igual que `requirements.txt`, `vercel.json` y `.python-version`.

## API

`GET /api/config` devuelve lo que el cliente necesita para empezar: las razas (con la base, las mejoras y el total de cada estadística, y sus reglas en `behaviors`), las mecánicas, la tienda, los tipos de celda y el ambiente por defecto.

`POST /api/turn` calcula un turno. No guarda estado: el cliente envía el tablero entero y recibe cómo queda.

```json
{
  "width": 12,
  "height": 12,
  "organisms": [{"id": 0, "row": 3, "col": 5, "race": "basic", "energy": 15}],
  "food": [{"row": 1, "col": 1}],
  "turn": 1,
  "environment": {
    "food_probability": 0.03,
    "temperature": 20,
    "variation": 2,
    "oscillation": {"target": 35, "turns": 10},
    "seed": 7,
    "cells": [{"row": 4, "col": 4, "food_probability": 0.5, "temperature": 60, "terrain": "deadly"}]
  },
  "rules": {"movement": true, "food_spawn": true},
  "upgrades": {"basic": {"strength": 1}}
}
```

- Solo son obligatorios `width`, `height` y `organisms` (con `id`, `row` y `col`).
- Las filas y columnas empiezan en 0. El tablero va de 2 a 30 por lado.
- Cada organismo lleva también sus contadores: `age`, `turns_without_food`, `meals`, `moves`, `disputes_won`, `disputes_lost`, `robberies`, `times_robbed` y `kills`. Hay que devolverlos en la petición siguiente.
- Si algo no es válido responde `400` con `{"error": "..."}`.

`upgrades` son los niveles comprados de cada raza. En `environment`:

- `temperature` es la media del tablero, en °C, y `variation` lo que se alejan de ella las celdas, de promedio.
- `oscillation` lleva la media hasta `target` en `turns` turnos y la devuelve en otros tantos, según `turn`. Sin ella, la media no cambia.
- `seed` decide qué zonas son más frías o más cálidas. Hay que enviar la misma en toda la partida.
- `cells` son las celdas con valores propios. Cada una lleva solo los que cambia.

La respuesta tiene `organisms`, `food`, `temperatures` (la de cada celda, fila a fila), `points_earned` (puntos ganados en el turno) y `frames`, una por fase. Cada una lleva `phase`, `cells` (celdas ocupadas o marcadas) y `events`:

| `phase` | `events` |
| --- | --- |
| `food` | `spawned`: celdas con comida nueva |
| `intentions` | `choices` (celda elegida por cada uno), `conflicts` (celdas en disputa), `blocked` (sin salida) |
| `conflicts` | `resolved`: `cell`, `winner` y `losers` de cada disputa |
| `moves` | `moves`: `organism`, `from` y `to` |
| `deaths` | `deaths`: `organism`, `cell`, `cause` (`heat`, `cold`, `deadly_cell` o `hunger`) y `temperature`. Sale después de moverse, por el ambiente, y al final del turno, por hambre. Solo aparece si muere alguien |
| `eating` | `meals`: `organism` y `cell` |
| `combat` | `attacks`: `attacker` (quien roba), `victim`, `from`, `to`, `duel` y `stolen`. `deaths`: como los de arriba, con `cause` `combat` y `killer`. `dropped`: celdas donde queda comida. Solo aparece si hay ataques |

El orden de un turno es: aparece comida, se mueven, mueren por el ambiente, comen, pelean y gastan la energía del turno.

`intentions` y `conflicts` se repiten mientras queden disputas. Las fases de una mecánica desactivada no aparecen.

`POST /api/environment` devuelve `temperatures` sin jugar el turno. Recibe `width`, `height`, `turn` y `environment`.

`POST /api/upgrade` compra un nivel de una mejora. Recibe `race`, `upgrade`, `points` y `levels` (los niveles que ya tiene esa raza), y devuelve `points`, `levels` y `race` actualizados.

## Dónde se toca cada cosa

- **Mecánicas**: `backend/logic/rules.py`. La página muestra sola las que añadas ahí.
- **Razas y estadísticas**: `backend/organism/race.py`. El total de cada estadística es la base más sus mejoras.
- **Tableros**: hay dos para la misma partida. El gráfico (`frontend/graphic.js`) anima cada turno de una vez, sin cuadrícula ni disputas. El debugger (`frontend/app.js`) enseña cada fase.
- **Climas**: `CLIMATES`, en `frontend/graphic.js`. Cada uno tiene un color de fondo y admite una imagen en `image`.
- **Versión móvil**: hasta 64rem de ancho, `frontend/style.css` pone el tablero arriba y una barra fija abajo. Los paneles pasan a ser una hoja que se abre y se cierra, y la partida se ajusta en la pestaña Ajustes (`syncLayout`, en `frontend/app.js`).
- **App instalable**: `frontend/manifest.webmanifest` y `frontend/icons/`. No funciona sin conexión, porque cada turno se calcula en el backend.
- **Ambiente**: `backend/logic/environment.py`. Comida y temperatura.
- **Tipos de celda**: `backend/logic/terrain.py`. Cada tipo dice si mata, qué habilidad pide para entrar y cómo modifica el combate. Su dibujo está en `TERRAIN_MARKS`, en `frontend/app.js`.
- **Reglas de cada raza**: `backend/organism/behaviors.py`. Cómo se mueve, cuándo ataca, a quién y si deja comida al morir en combate. Para una regla nueva, escribe su función y su `Behavior` ahí y asígnaselo a la raza en `race.py`. La pestaña Razas lo muestra sola.
- **Combate**: `backend/logic/combat.py`. Los duelos y los robos, iguales para todas las razas. Lo que se roba es una estadística de la raza. Los `combat_modifiers` de una celda cambian la fuerza en los duelos.
- **Animaciones del tablero gráfico**: `frontend/graphic.js`. `update` decide cuándo pasa cada cosa dentro del turno y `DEATHS` cómo se ve cada muerte.
- **Tienda**: `backend/logic/shop.py`. Precios, mejoras y puntos por turno.

## Uso

Ejecutar en local (abre http://localhost:5000):

```bash
pip install -r requirements.txt
python app.py
```

Pasar los tests:

```bash
python -m unittest
```

Desplegar: importa el repositorio en https://vercel.com/new y pulsa **Deploy**. No hay variables de entorno que configurar.

---

# 📁 1. Estructura del Proyecto

```
/proyecto/
├── app.py                   # Une backend y frontend (entrada de Vercel)
├── requirements.txt
├── vercel.json
├── backend/                 # BACKEND
│   ├── api.py               # API HTTP
│   ├── main.py              # Versión de terminal
│   ├── cmd/
│   │   └── cmd.py           # Colores y salida por consola
│   ├── logic/
│   │   ├── cellPolicy.py    # Transiciones de estado de las celdas
│   │   ├── gridcell.py
│   │   ├── grid.py
│   │   ├── rules.py         # Mecánicas activables
│   │   ├── shop.py          # Puntos y mejoras
│   │   ├── environment.py   # Comida y temperatura
│   │   ├── terrain.py       # Tipos de celda
│   │   ├── combat.py        # Combate
│   │   └── simulation.py    # Fases del turno
│   ├── organism/
│   │   ├── organism.py
│   │   ├── behaviors.py     # Reglas que se asignan a cada raza
│   │   └── race.py          # Razas y estadísticas
│   └── tests/
├── frontend/                # FRONTEND
│   ├── index.html
│   ├── style.css
│   ├── app.js               # Partida, paneles y tablero debugger
│   └── graphic.js           # Tablero gráfico y climas
└── life2-back/              # Entorno virtual (venv), no se sube a Git
```

## 📌 ¿Por qué existen los `__init__.py`?

Estos archivos son necesarios para que Python trate las carpetas como **paquetes importables**.

Gracias a ellos, puedes usar imports como:

```python
from backend.logic.grid import Grid
from backend.organism.organism import Organism
```

Si faltan, Python no reconoce esas carpetas como paquetes → aparecerían errores como:

```
ModuleNotFoundError: No module named 'backend'
```

---

# 🐍 2. Entorno Virtual (`life2-back`)

El entorno virtual se llama:

```
life2-back/
```

Nunca se sube a Git. Se ignora desde `.gitignore`.

Para activarlo:

```bash
source life2-back/bin/activate
```

Desactivarlo:

```bash
deactivate
```

---

# 🧭 3. Ejecución Correcta del Proyecto

IMPORTANTE:  
**Nunca ejecutes `main.py` directamente desde VS Code con “Run Python File”.**

En proyectos con paquetes, eso rompe los imports.

La forma correcta de ejecutar el backend es SIEMPRE:

```bash
python -m backend.main
```

Desde la raíz del proyecto (no desde /backend).

Esto hace que:

- `backend` sea reconocido como paquete.
- Funcione toda la jerarquía de imports.

---

# 🟩 4. Configuración Recomendada de VS Code

En `.vscode/launch.json`:

```json
{
    "version": "0.2.0",
    "configurations": [
        {
            "name": "Run life2 backend",
            "type": "debugpy",
            "request": "launch",

            "module": "backend.main",
            "cwd": "${workspaceFolder}",
            "python": "${workspaceFolder}/life2-back/bin/python",

            "env": {
                "PYTHONPYCACHEPREFIX": "${workspaceFolder}/.pycache"
            },

            "console": "integratedTerminal"
        }
    ]
}
```

Esto permite:

- Ejecutar con **F5**.
- Usar SIEMPRE tu venv.
- Ejecución limpia y correcta del paquete `backend`.
- Breakpoints, debugging, variables, etc.

---

# 🛠️ 5. Configuración de `settings.json`

Archivo: `.vscode/settings.json`

```json
{
    "python.defaultInterpreterPath": "${workspaceFolder}/life2-back/bin/python",
    "python.terminal.activateEnvironment": true,

    "terminal.integrated.env.linux": {
        "PYTHONPYCACHEPREFIX": "${workspaceFolder}/.pycache"
    },

    "files.exclude": {
        "**/__pycache__": true
    }
}
```

### Qué hace:

- Selecciona automáticamente tu venv.
- Activa tu venv al abrir la terminal.
- Envía todo el bytecode (`.pyc`) a una carpeta central `.pycache/`.
- Oculta carpetas `__pycache__` por estética.

---

# 📦 6. `.gitignore` recomendado

```
# Entorno virtual
life2-back/

# Caché de Python
__pycache__/
.pycache/

# VS Code
.vscode/

# Bytecode
*.pyc
```

---

# 🎯 7. Resumen Rápido a Futuro

- Ejecuta siempre con **F5** (debug) o `python -m backend.main`.
- Nunca uses “Run Python File” del editor.
- Mantén tus `__init__.py`.
- Guarda todo el caché en `.pycache/`.
- Tu entorno virtual está en `life2-back/` (ignorado por Git).
- La raíz del proyecto es la carpeta donde están `backend/` y `life2-back/`.

---

# 👍 Fin del documento

Esto es todo lo necesario para reabrir este proyecto y seguir trabajando sin esfuerzo.

