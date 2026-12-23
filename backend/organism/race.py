"""Razas del juego: sus estadísticas, sus habilidades y sus reglas de comportamiento.

Cada estadística tiene una base y una lista de mejoras. El total siempre se
calcula a partir de ellas, para poder explicar de dónde sale cada punto.
"""
from dataclasses import dataclass, field
from typing import Dict, FrozenSet, Optional, Tuple

from backend.organism.behaviors import LEAVES_FOOD, RANDOM_NEIGHBOUR, RANDOM_STEP, WHEN_HUNGRY, Behavior

# id -> nombre que ve el jugador
STATS = {
    "dispute_strength": "Fuerza en disputas",
    "max_energy": "Energía máxima",
    "energy_cost": "Energía que gasta por turno",
    "food_energy": "Energía que da cada comida",
    "hunger_threshold": "Ataca con esta energía o menos",
    "steal_energy": "Energía que roba en cada ataque",
    "min_temperature": "Temperatura mínima que aguanta (°C)",
    "max_temperature": "Temperatura máxima que aguanta (°C)",
}

# Lo que una raza puede hacer o no, sin puntuación
ABILITIES = {
    "cross_barriers": "Cruzar celdas intransitables",
}


@dataclass(frozen=True)
class Modifier:
    """Mejora de una estadística, por ejemplo una comprada con puntos."""
    source: str
    amount: float


@dataclass(frozen=True)
class Stat:
    base: Optional[float]  # None = infinito
    modifiers: Tuple[Modifier, ...] = ()

    @property
    def total(self) -> Optional[float]:
        if self.base is None:
            return None
        return round(self.base + sum(modifier.amount for modifier in self.modifiers), 2)


@dataclass(frozen=True)
class Race:
    id: str
    name: str
    color: str
    stats: Dict[str, Stat] = field(default_factory=dict)
    abilities: FrozenSet[str] = frozenset()
    # Una por cada apartado de KINDS, en behaviors.py
    behaviors: Dict[str, Behavior] = field(default_factory=dict)

    def total(self, stat_id: str) -> Optional[float]:
        return self.stats[stat_id].total

    def behave(self, kind: str, *args):
        """Lo que decide esta raza en un apartado de su comportamiento."""
        return self.behaviors[kind].run(*args)


# El organismo del tutorial
BASIC = Race(
    id="basic",
    name="Básica",
    color="#f3f5ff",
    stats={
        # Todos con la misma fuerza: cada rival tiene la misma probabilidad de ganar
        "dispute_strength": Stat(1),
        # Con 15 de energía y un gasto de 1, aguanta 15 turnos sin comer
        "max_energy": Stat(15),
        "energy_cost": Stat(1),
        "food_energy": Stat(1),
        "hunger_threshold": Stat(2),
        "steal_energy": Stat(1),
        "min_temperature": Stat(0),
        "max_temperature": Stat(40),
    },
    behaviors={
        "move": RANDOM_STEP,
        "attack": WHEN_HUNGRY,
        "target": RANDOM_NEIGHBOUR,
        "death": LEAVES_FOOD,
    },
)

RACES = {race.id: race for race in (BASIC,)}
