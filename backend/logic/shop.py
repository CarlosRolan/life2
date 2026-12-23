"""Tienda: puntos y mejoras que se pueden comprar para una raza."""
from dataclasses import dataclass, replace
from typing import Dict, Optional, Tuple

from backend.organism.race import Modifier, Race

STARTING_POINTS = 10
POINTS_PER_TURN = 1


@dataclass(frozen=True)
class Upgrade:
    id: str
    name: str
    costs: Tuple[int, ...]  # precio de cada nivel; al acabarse, está al máximo
    # Una mejora sube una estadística o da una habilidad
    stat: Optional[str] = None
    amount: float = 0  # lo que suma cada nivel
    ability: Optional[str] = None


UPGRADES = {
    upgrade.id: upgrade
    for upgrade in (
        Upgrade("strength", "Más fuerza", (5, 10, 15, 20, 25), "dispute_strength", 1),
        Upgrade("reserves", "Más reservas", (3, 6, 9, 12, 15), "max_energy", 1),
        Upgrade("metabolism", "Metabolismo lento", (5, 10, 15, 20, 25), "energy_cost", -0.1),
        Upgrade("digestion", "Mejor digestión", (4, 8, 12, 16, 20), "food_energy", 1),
        Upgrade("cold", "Resistencia al frío", (4, 8, 12, 16, 20), "min_temperature", -5),
        Upgrade("heat", "Resistencia al calor", (4, 8, 12, 16, 20), "max_temperature", 5),
        Upgrade("climbing", "Todoterreno", (15,), ability="cross_barriers"),
    )
}


def apply_upgrades(race: Race, levels: Dict[str, int]) -> Race:
    """Devuelve la raza con las estadísticas y habilidades que dan sus compras."""
    stats = dict(race.stats)
    abilities = set(race.abilities)
    for upgrade_id, level in levels.items():
        if level == 0:
            continue
        upgrade = UPGRADES[upgrade_id]
        if upgrade.ability:
            abilities.add(upgrade.ability)
            continue
        stat = stats[upgrade.stat]
        modifier = Modifier(f"{upgrade.name} (nivel {level})", upgrade.amount * level)
        stats[upgrade.stat] = replace(stat, modifiers=stat.modifiers + (modifier,))
    return replace(race, stats=stats, abilities=frozenset(abilities))


def buy(points: int, levels: Dict[str, int], upgrade_id: str) -> Tuple[int, Dict[str, int]]:
    """Compra un nivel y devuelve los puntos que quedan y los niveles nuevos."""
    upgrade = UPGRADES[upgrade_id]
    level = levels.get(upgrade_id, 0)
    if level >= len(upgrade.costs):
        raise ValueError("Esta mejora ya está al máximo")
    cost = upgrade.costs[level]
    if cost > points:
        raise ValueError(f"Faltan {cost - points} puntos")
    return points - cost, {**levels, upgrade_id: level + 1}
