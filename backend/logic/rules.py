"""Mecánicas del juego que se pueden activar o desactivar en cada turno.

Son interruptores para todo el tablero. Cómo se comporta cada raza está en organism/behaviors.py.
"""
from dataclasses import dataclass


@dataclass(frozen=True)
class Rule:
    id: str
    name: str
    description: str
    default: bool = False
    implemented: bool = True


RULES = (
    Rule("movement", "Movimiento", "Los organismos se mueven según las reglas de su raza.", True),
    Rule("dispute_strength", "Fuerza en disputas",
         "La fuerza de la raza sube la probabilidad de ganar. Desactivada, gana uno al azar.", True),
    Rule("food_spawn", "Aparición de comida", "Las celdas pueden generar comida en cada turno."),
    Rule("eating", "Comer", "Quien termina el turno en una celda con comida se la come.", True),
    Rule("energy", "Energía",
         "Vivir gasta energía en cada turno y comer la recupera. Al quedarse a cero, mueren de hambre.", True),
    Rule("combat", "Combate",
         "Los organismos atacan según las reglas de su raza. Si dos se atacan entre sí, solo gana uno.", True),
    Rule("temperature", "Temperatura mortal",
         "Mueren si la celda está más fría o más caliente de lo que aguanta su raza.", True),
    Rule("deadly_cells", "Celdas mortales", "Las celdas de tipo mortal matan a quien entra.", True),
    Rule("barriers", "Celdas intransitables", "Solo las cruzan las razas con la habilidad necesaria.", True),
    Rule("reproduction", "Reproducción", "Los organismos crean otros de su raza.", implemented=False),
    Rule("mutations", "Mutaciones", "Los hijos heredan los rasgos con cambios.", implemented=False),
)

DEFAULT_RULES = {rule.id: rule.default for rule in RULES if rule.implemented}
