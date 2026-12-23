"""Razas del juego y sus estadísticas.

Cada estadística tiene una base y una lista de mejoras. El total siempre se
calcula a partir de ellas, para poder explicar de dónde sale cada punto.
"""
from dataclasses import dataclass, field
from typing import Dict, FrozenSet, Optional, Tuple

# id -> nombre que ve el jugador
STATS = {
    "dispute_strength": "Fuerza en disputas",
    "max_energy": "Energía máxima",
    "move_cost": "Energía que gasta al moverse",
    "food_energy": "Energía que da cada comida",
    "max_turns_without_food": "Turnos que aguanta sin comer",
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
    amount: int


@dataclass(frozen=True)
class Stat:
    base: Optional[int]  # None = infinito
    modifiers: Tuple[Modifier, ...] = ()

    @property
    def total(self) -> Optional[int]:
        if self.base is None:
            return None
        return self.base + sum(modifier.amount for modifier in self.modifiers)


@dataclass(frozen=True)
class Race:
    id: str
    name: str
    color: str
    stats: Dict[str, Stat] = field(default_factory=dict)
    abilities: FrozenSet[str] = frozenset()

    def total(self, stat_id: str) -> Optional[int]:
        return self.stats[stat_id].total


BASIC = Race(
    id="basic",
    name="Básica",
    color="#f3f5ff",
    stats={
        # Todos con la misma fuerza: cada rival tiene la misma probabilidad de ganar
        "dispute_strength": Stat(1),
        "max_energy": Stat(20),
        "move_cost": Stat(1),
        "food_energy": Stat(5),
        # Infinito: de momento los organismos no mueren
        "max_turns_without_food": Stat(None),
        "min_temperature": Stat(0),
        "max_temperature": Stat(40),
    },
)

RACES = {race.id: race for race in (BASIC,)}
