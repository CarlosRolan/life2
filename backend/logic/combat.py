"""Preparación del combate. Todavía no hay combate: ninguna fase usa este módulo."""
from dataclasses import replace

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
