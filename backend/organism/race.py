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

    def total(self, stat_id: str) -> Optional[float]:
        return self.stats[stat_id].total


BASIC = Race(
    id="basic",
    name="Básica",
    color="#f3f5ff",
    stats={
        # Todos con la misma fuerza: cada rival tiene la misma probabilidad de ganar
        "dispute_strength": Stat(1),
        # Con 5 de energía y un gasto de 1, aguanta 5 turnos sin comer
        "max_energy": Stat(5),
        "energy_cost": Stat(1),
        "food_energy": Stat(1),
        "hunger_threshold": Stat(2),
        "steal_energy": Stat(1),
        "min_temperature": Stat(0),
        "max_temperature": Stat(40),
    },
)

RACES = {race.id: race for race in (BASIC,)}
