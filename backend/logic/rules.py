"""Mecánicas del juego que se pueden activar o desactivar en cada turno."""
from dataclasses import dataclass


@dataclass(frozen=True)
class Rule:
    id: str
    name: str
    description: str
    default: bool = False
    implemented: bool = True


RULES = (
    Rule("movement", "Movimiento", "Cada organismo elige una celda vecina y se mueve.", True),
    Rule("dispute_strength", "Fuerza en disputas",
         "La fuerza de la raza sube la probabilidad de ganar. Desactivada, gana uno al azar.", True),
    Rule("food_spawn", "Aparición de comida", "Las celdas pueden generar comida en cada turno."),
    Rule("eating", "Comer", "Quien termina el turno en una celda con comida se la come.", True),
    Rule("energy", "Energía", "Moverse gasta energía y comer la recupera. Quedarse a cero aún no tiene efecto."),
    Rule("temperature", "Temperatura mortal",
         "Mueren si la celda está más fría o más caliente de lo que aguanta su raza.", True),
    Rule("deadly_cells", "Celdas mortales", "Las celdas de tipo mortal matan a quien entra.", True),
    Rule("barriers", "Celdas intransitables", "Solo las cruzan las razas con la habilidad necesaria.", True),
    Rule("starvation", "Muerte por hambre", "Mueren al superar los turnos que aguantan sin comer.", implemented=False),
    Rule("combat", "Combate", "Las disputas entre razas pueden hacer daño.", implemented=False),
    Rule("reproduction", "Reproducción", "Los organismos crean otros de su raza.", implemented=False),
    Rule("mutations", "Mutaciones", "Los hijos heredan los rasgos con cambios.", implemented=False),
)

DEFAULT_RULES = {rule.id: rule.default for rule in RULES if rule.implemented}
