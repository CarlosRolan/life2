"""Formas de comportarse que puede tener una raza.

Cada raza elige una por apartado (ver KINDS) en `race.py`. Para dar otra regla a
otra raza basta con escribir aquí la función, crear su `Behavior` y asignársela.
"""
import random
from dataclasses import dataclass
from typing import Callable

# Apartado -> cómo lo ve el jugador, y qué recibe y devuelve su función
KINDS = {
    "move": "Movimiento",  # (organismo, celdas libres vecinas) -> celda a la que quiere ir
    "attack": "Cuándo ataca",  # (organismo) -> si quiere atacar este turno
    "target": "A quién ataca",  # (organismo, organismos vecinos) -> su víctima
    "death": "Si muere en combate",  # (organismo) -> si deja comida en su celda
}


@dataclass(frozen=True)
class Behavior:
    name: str
    description: str
    run: Callable


RANDOM_STEP = Behavior(
    "Paso al azar",
    "Da un paso por turno a una celda vecina libre, elegida al azar.",
    lambda organism, cells: random.choice(cells),
)

WHEN_HUNGRY = Behavior(
    "Solo con hambre",
    "Ataca una vez por turno si su energía ha bajado hasta su límite de hambre.",
    lambda organism: organism.is_hungry,
)

RANDOM_NEIGHBOUR = Behavior(
    "Vecino al azar",
    "Elige al azar entre los organismos de las celdas pegadas, también en diagonal.",
    lambda organism, neighbours: random.choice(neighbours),
)

LEAVES_FOOD = Behavior(
    "Deja comida",
    "Aparece una unidad de comida en su celda.",
    lambda organism: True,
)
