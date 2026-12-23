"""Combate: los organismos roban energía a un vecino.

1. Cada raza decide cuándo ataca y a qué vecino (ver organism/behaviors.py). Atacar es gratis.
2. Si dos se eligen el uno al otro hay un duelo: el que gana roba al que pierde.
3. Si la víctima no ataca a quien la ataca, el robo sale siempre.
4. Quien se queda sin energía muere. Su raza decide si deja comida. Nadie ocupa su sitio.
"""
import random
from dataclasses import replace
from typing import Dict, List

from backend.logic.grid import Grid
from backend.logic.gridcell import GridCell
from backend.organism.organism import Organism
from backend.organism.race import Stat


def combat_stat(organism: Organism, cell: GridCell, stat_id: str) -> Stat:
    """Estadística de un organismo cuando combate en una celda.

    Suma los modificadores de la celda a los de la raza y los conserva por
    separado, para poder explicar de dónde sale cada punto.
    """
    stat = organism.race.stats[stat_id]
    return replace(stat, modifiers=stat.modifiers + cell.terrain.combat_modifiers.get(stat_id, ()))


def choose_targets(grid: Grid) -> Dict[int, int]:
    """A quién ataca cada organismo que quiere atacar y tiene algún vecino."""
    targets = {}
    for org in grid.orgs:
        if not org.race.behave("attack", org):
            continue
        neighbours = [cell.organism for cell in grid._get_surrounding_cells(org.position) if cell.organism]
        if neighbours:
            targets[org.id] = org.race.behave("target", org, neighbours).id
    return targets


def _duel_winner(grid: Grid, first: Organism, second: Organism, use_strength: bool) -> Organism:
    if not use_strength:
        return random.choice((first, second))
    # Con la misma fuerza es un 50-50. Una celda puede bajarla, pero nunca de cero.
    weights = [
        max(0, combat_stat(org, grid.get_cell(org.position), "dispute_strength").total) for org in (first, second)
    ]
    return random.choices((first, second), weights=weights if any(weights) else None)[0]


def fight(grid: Grid, use_strength: bool = True) -> Dict[str, List[dict]]:
    """Resuelve los combates de un turno, de uno en uno y en un orden al azar."""
    targets = choose_targets(grid)
    order = list(targets)
    random.shuffle(order)
    alive = {org.id: org for org in grid.orgs}
    done = set()  # quienes ya han gastado su ataque
    attacks, deaths, dropped = [], [], []

    for org_id in order:
        target_id = targets[org_id]
        # Quien muere antes de su ataque ya no ataca, y a un muerto no se le roba
        if org_id in done or org_id not in alive or target_id not in alive:
            continue
        attacker, victim = alive[org_id], alive[target_id]
        done.add(org_id)
        duel = targets.get(target_id) == org_id
        if duel:
            done.add(target_id)
            if _duel_winner(grid, attacker, victim, use_strength) is victim:
                attacker, victim = victim, attacker

        stolen = attacker.steal_from(victim)
        attacks.append({
            "attacker": attacker.id,
            "victim": victim.id,
            "from": attacker.position,
            "to": victim.position,
            "duel": duel,
            "stolen": stolen,
        })
        if victim.energy <= 0:
            cell = grid.get_cell(victim.position)
            attacker.kills += 1
            grid.remove_organism(victim)
            del alive[victim.id]
            if victim.race.behave("death", victim):
                cell.has_food = True
                dropped.append(cell.position)
            deaths.append({
                "organism": victim.id,
                "cell": cell.position,
                "cause": "combat",
                "temperature": round(cell.temperature, 1),
                "killer": attacker.id,
            })
    return {"attacks": attacks, "deaths": deaths, "dropped": dropped}
