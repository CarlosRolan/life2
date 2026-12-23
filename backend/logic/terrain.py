"""Tipos de celda.

Para crear uno nuevo basta con añadirlo a TERRAINS: el motor, la API y la
página lo reconocen solos.
"""
from dataclasses import dataclass, field
from typing import Dict, Optional, Tuple

from backend.organism.race import Modifier, Race


@dataclass(frozen=True)
class Terrain:
    id: str
    name: str
    description: str
    color: Optional[str] = None  # None = color normal del tablero
    # Mata a quien termine su movimiento en ella
    deadly: bool = False
    # Habilidad que hace falta para entrar; None = puede entrar cualquiera
    required_ability: Optional[str] = None
    # Estadística -> lo que suma o resta al organismo que combate en ella.
    # Cambian las estadísticas de quien combate en la celda (ver combat.py).
    combat_modifiers: Dict[str, Tuple[Modifier, ...]] = field(default_factory=dict)

    def allows(self, race: Race) -> bool:
        return self.required_ability is None or self.required_ability in race.abilities


NORMAL = Terrain("normal", "Normal", "Sin efectos.")

TERRAINS = {
    terrain.id: terrain
    for terrain in (
        NORMAL,
        Terrain("deadly", "Mortal", "Mata a quien entra.", color="#8c1c3f", deadly=True),
        Terrain("barrier", "Intransitable", "Solo entra quien tiene la habilidad de cruzarla.",
                color="#7d86a8", required_ability="cross_barriers"),
    )
}
