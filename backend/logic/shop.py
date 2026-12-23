"""Tienda: puntos y mejoras que se pueden comprar para una raza."""
from dataclasses import dataclass, replace
from typing import Dict, Tuple

from backend.organism.race import Modifier, Race

STARTING_POINTS = 10
POINTS_PER_TURN = 1


@dataclass(frozen=True)
class Upgrade:
    id: str
    name: str
    stat: str
    amount: int  # lo que suma cada nivel
    costs: Tuple[int, ...]  # precio de cada nivel; al acabarse, está al máximo


UPGRADES = {
    upgrade.id: upgrade
    for upgrade in (
        Upgrade("strength", "Más fuerza", "dispute_strength", 1, (5, 10, 15, 20, 25)),
        Upgrade("reserves", "Más reservas", "max_energy", 5, (3, 6, 9, 12, 15)),
        Upgrade("digestion", "Mejor digestión", "food_energy", 1, (4, 8, 12, 16, 20)),
    )
}


def apply_upgrades(race: Race, levels: Dict[str, int]) -> Race:
    """Devuelve la raza con una mejora en la estadística por cada compra."""
    stats = dict(race.stats)
    for upgrade_id, level in levels.items():
        if level == 0:
            continue
        upgrade = UPGRADES[upgrade_id]
        stat = stats[upgrade.stat]
        modifier = Modifier(f"{upgrade.name} (nivel {level})", upgrade.amount * level)
        stats[upgrade.stat] = replace(stat, modifiers=stat.modifiers + (modifier,))
    return replace(race, stats=stats)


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
