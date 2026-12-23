"""API HTTP del motor de Life2. No depende de ningún frontend.

La API no guarda estado: el navegador envía dónde está cada organismo y recibe
las fases del turno y las posiciones nuevas. Así funciona en funciones
serverless, donde la memoria no se conserva entre peticiones.
"""
from flask import Blueprint, jsonify, request

from backend.logic.environment import Environment, Oscillation
from backend.logic.grid import Grid
from backend.logic.gridcell import CellState
from backend.logic.rules import DEFAULT_RULES, RULES
from backend.logic.shop import POINTS_PER_TURN, STARTING_POINTS, UPGRADES, apply_upgrades, buy
from backend.logic.simulation import Simulation
from backend.logic.terrain import TERRAINS
from backend.organism.organism import Organism
from backend.organism.behaviors import KINDS
from backend.organism.race import ABILITIES, RACES, STATS

MIN_SIZE = 2
MAX_SIZE = 30
MAX_COUNTER = 10**9
MIN_TEMPERATURE, MAX_TEMPERATURE = -100, 200
MAX_VARIATION = 50
MAX_OSCILLATION_TURNS = 1000
# Contadores de cada organismo que el cliente guarda entre turnos
COUNTERS = ("age", "turns_without_food", "meals", "moves", "disputes_won", "disputes_lost",
            "robberies", "times_robbed", "kills")

api = Blueprint("api", __name__, url_prefix="/api")


def _require_int(value, name, low, high):
    # bool es subclase de int en Python, por eso se comprueba el tipo exacto
    if type(value) is not int or not low <= value <= high:
        raise ValueError(f"'{name}' debe ser un entero entre {low} y {high}")
    return value


def _require_number(value, name, low, high):
    if type(value) not in (int, float) or not low <= value <= high:
        raise ValueError(f"'{name}' debe ser un número entre {low} y {high}")
    return value


def _require_temperature(value, name):
    return _require_number(value, name, MIN_TEMPERATURE, MAX_TEMPERATURE)


def _require_object(value, name):
    if not isinstance(value, dict):
        raise ValueError(f"'{name}' debe ser un objeto")
    return value


def _require_list(data, name):
    value = data.get(name, [])
    if not isinstance(value, list) or not all(isinstance(item, dict) for item in value):
        raise ValueError(f"'{name}' debe ser una lista de objetos")
    return value


def _parse_position(item, width, height):
    return (
        _require_int(item.get("row"), "row", 0, height - 1),
        _require_int(item.get("col"), "col", 0, width - 1),
    )


def _require_race(race_id):
    if not isinstance(race_id, str) or race_id not in RACES:
        raise ValueError("Raza desconocida")
    return race_id


def _parse_levels(raw):
    """Niveles comprados de cada mejora para una raza."""
    if not isinstance(raw, dict) or not raw.keys() <= UPGRADES.keys():
        raise ValueError("'upgrades' tiene mejoras desconocidas")
    return {
        upgrade_id: _require_int(level, upgrade_id, 0, len(UPGRADES[upgrade_id].costs))
        for upgrade_id, level in raw.items()
    }


def _parse_races(raw):
    """Todas las razas, con las mejoras compradas ya aplicadas."""
    if not isinstance(raw, dict):
        raise ValueError("'upgrades' debe ser un objeto")
    levels = {_require_race(race_id): _parse_levels(value) for race_id, value in raw.items()}
    return {race_id: apply_upgrades(race, levels.get(race_id, {})) for race_id, race in RACES.items()}


def _parse_organism(item, width, height, races):
    race = races[_require_race(item.get("race", "basic"))]
    max_energy = race.total("max_energy")
    organism = Organism(
        _require_int(item.get("id"), "id", 0, MAX_SIZE * MAX_SIZE),
        _parse_position(item, width, height),
        race,
        _require_number(item.get("energy", max_energy), "energy", 0, max_energy),
    )
    for name in COUNTERS:
        setattr(organism, name, _require_int(item.get(name, 0), name, 0, MAX_COUNTER))
    return organism


def _parse_rules(raw):
    if not isinstance(raw, dict):
        raise ValueError("'rules' debe ser un objeto")
    for name, active in raw.items():
        if name not in DEFAULT_RULES or not isinstance(active, bool):
            raise ValueError("'rules' solo admite mecánicas implementadas, con true o false")
    return {**DEFAULT_RULES, **raw}


def _parse_size(data):
    if not isinstance(data, dict):
        raise ValueError("El cuerpo debe ser un objeto JSON")
    return (
        _require_int(data.get("width"), "width", MIN_SIZE, MAX_SIZE),
        _require_int(data.get("height"), "height", MIN_SIZE, MAX_SIZE),
    )


def _parse_environment(raw):
    default = Environment()
    oscillation = raw.get("oscillation")
    if oscillation is not None:
        _require_object(oscillation, "oscillation")
        oscillation = Oscillation(
            _require_temperature(oscillation.get("target"), "target"),
            _require_int(oscillation.get("turns"), "turns", 1, MAX_OSCILLATION_TURNS),
        )
    return Environment(
        food_probability=_require_number(
            raw.get("food_probability", default.food_probability), "food_probability", 0, 1
        ),
        temperature=_require_temperature(raw.get("temperature", default.temperature), "temperature"),
        variation=_require_number(raw.get("variation", default.variation), "variation", 0, MAX_VARIATION),
        oscillation=oscillation,
        seed=_require_int(raw.get("seed", 0), "seed", 0, MAX_COUNTER),
    )


def _apply_environment(grid, data):
    """Pone en el tablero el ambiente de la petición, con las celdas que tienen valores propios."""
    raw = _require_object(data.get("environment", {}), "environment")
    environment = _parse_environment(raw)
    for item in _require_list(raw, "cells"):
        cell = grid.get_cell(_parse_position(item, grid.width, grid.height))
        if "food_probability" in item:
            cell.food_probability = _require_number(item["food_probability"], "food_probability", 0, 1)
        if "temperature" in item:
            cell.fixed_temperature = _require_temperature(item["temperature"], "temperature")
        if "terrain" in item:
            if not isinstance(item["terrain"], str) or item["terrain"] not in TERRAINS:
                raise ValueError("Tipo de celda desconocido")
            cell.terrain = TERRAINS[item["terrain"]]
    environment.apply(grid, _require_int(data.get("turn", 0), "turn", 0, MAX_COUNTER))


def _parse_turn(data):
    """Devuelve el tablero y las mecánicas activas que describe la petición."""
    width, height = _parse_size(data)
    races = _parse_races(data.get("upgrades", {}))
    organisms = [_parse_organism(item, width, height, races) for item in _require_list(data, "organisms")]
    if not organisms:
        raise ValueError("'organisms' debe tener al menos un organismo")
    if len({org.id for org in organisms}) < len(organisms) or len({org.position for org in organisms}) < len(organisms):
        raise ValueError("Hay organismos con el mismo id o en la misma celda")

    rules = _parse_rules(data.get("rules", {}))
    grid = Grid(width, height, organisms)
    _apply_environment(grid, data)
    for item in _require_list(data, "food"):
        grid.get_cell(_parse_position(item, width, height)).has_food = True
    return grid, rules


def _cell(position):
    return {"row": position[0], "col": position[1]}


def _events(phase, details):
    """Lo que ha pasado en una fase, en un formato que se puede enviar como JSON."""
    if phase == "food":
        return {"spawned": [_cell(pos) for pos in details["spawned"]]}
    if phase == "eating":
        return {"meals": [{**meal, "cell": _cell(meal["cell"])} for meal in details["meals"]]}
    if phase == "deaths":
        return {"deaths": [{**death, "cell": _cell(death["cell"])} for death in details["deaths"]]}
    if phase == "combat":
        return {
            "attacks": [{**item, "from": _cell(item["from"]), "to": _cell(item["to"])} for item in details["attacks"]],
            "deaths": [{**death, "cell": _cell(death["cell"])} for death in details["deaths"]],
            "dropped": [_cell(pos) for pos in details["dropped"]],
        }
    if phase == "intentions":
        return {
            "choices": [{"organism": org_id, "to": _cell(pos)} for org_id, pos in details["choices"].items()],
            "conflicts": [{"cell": _cell(pos), "organisms": ids} for pos, ids in details["conflicts"].items()],
            "blocked": details["blocked"],
        }
    if phase == "conflicts":
        return {"resolved": [{**item, "cell": _cell(item["cell"])} for item in details["resolved"]]}
    return {
        "moves": [
            {"organism": move["organism"], "from": _cell(move["from"]), "to": _cell(move["to"])}
            for move in details["moves"]
        ]
    }


def _snapshot(grid, phase, details):
    """Celdas que no están libres al terminar una fase, y lo que ha pasado en ella."""
    return {
        "phase": phase,
        "events": _events(phase, details),
        "cells": [
            {
                "row": cell.position[0],
                "col": cell.position[1],
                "state": cell.state.name,
                "symbol": cell.symb.strip(),
                "organism": cell.organism.id if cell.organism else None,
            }
            for cell in grid.cells.values()
            if cell.state is not CellState.FREE
        ],
    }


def _organism_json(org):
    return {
        "id": org.id,
        **_cell(org.position),
        "race": org.race.id,
        "energy": org.energy,
        **{name: getattr(org, name) for name in COUNTERS},
    }


def _temperatures(grid):
    """Temperatura de cada celda, fila a fila."""
    return [round(cell.temperature, 1) for cell in grid.cells.values()]


def _modifiers_json(modifiers):
    return [{"source": m.source, "amount": m.amount} for m in modifiers]


def _race_json(race):
    return {
        "id": race.id,
        "name": race.name,
        "color": race.color,
        "stats": [
            {
                "id": stat_id,
                "name": name,
                "base": race.stats[stat_id].base,
                "modifiers": _modifiers_json(race.stats[stat_id].modifiers),
                "total": race.stats[stat_id].total,
            }
            for stat_id, name in STATS.items()
        ],
        "abilities": [name for ability, name in ABILITIES.items() if ability in race.abilities],
        "behaviors": [
            {
                "id": kind,
                "kind": kind_name,
                "name": race.behaviors[kind].name,
                "description": race.behaviors[kind].description,
            }
            for kind, kind_name in KINDS.items()
        ],
    }


@api.get("/config")
def config():
    """Lo que el cliente necesita para empezar: razas, mecánicas y valores por defecto."""
    environment = Environment()
    return jsonify(
        races=[_race_json(race) for race in RACES.values()],
        rules=[
            {
                "id": rule.id,
                "name": rule.name,
                "description": rule.description,
                "default": rule.default,
                "implemented": rule.implemented,
            }
            for rule in RULES
        ],
        terrains=[
            {
                "id": terrain.id,
                "name": terrain.name,
                "description": terrain.description,
                "color": terrain.color,
                # Sitio donde no conviene empezar la partida
                "hostile": terrain.deadly or terrain.required_ability is not None,
                "combat_modifiers": [
                    {"stat": STATS[stat_id], "modifiers": _modifiers_json(modifiers)}
                    for stat_id, modifiers in terrain.combat_modifiers.items()
                ],
            }
            for terrain in TERRAINS.values()
        ],
        environment={
            "food_probability": environment.food_probability,
            "temperature": environment.temperature,
            "variation": environment.variation,
        },
        starting_points=STARTING_POINTS,
        upgrades=[
            {
                "id": upgrade.id,
                "name": upgrade.name,
                "stat": STATS.get(upgrade.stat),
                "ability": ABILITIES.get(upgrade.ability),
                "amount": upgrade.amount,
                "costs": upgrade.costs,
            }
            for upgrade in UPGRADES.values()
        ],
    )


@api.post("/environment")
def environment():
    """Temperatura de cada celda en un turno, sin jugarlo."""
    data = request.get_json(silent=True)
    try:
        # Tablero sin organismos: solo interesa el ambiente
        grid = Grid(*_parse_size(data), empty=True)
        _apply_environment(grid, data)
    except ValueError as error:
        return jsonify(error=str(error)), 400
    return jsonify(temperatures=_temperatures(grid))


@api.post("/upgrade")
def upgrade():
    """Compra un nivel de una mejora para una raza."""
    data = request.get_json(silent=True)
    try:
        if not isinstance(data, dict):
            raise ValueError("El cuerpo debe ser un objeto JSON")
        race_id = _require_race(data.get("race"))
        upgrade_id = data.get("upgrade")
        if not isinstance(upgrade_id, str) or upgrade_id not in UPGRADES:
            raise ValueError("Mejora desconocida")
        points = _require_int(data.get("points"), "points", 0, MAX_COUNTER)
        points, levels = buy(points, _parse_levels(data.get("levels", {})), upgrade_id)
    except ValueError as error:
        return jsonify(error=str(error)), 400
    return jsonify(points=points, levels=levels, race=_race_json(apply_upgrades(RACES[race_id], levels)))


@api.post("/turn")
def turn():
    try:
        grid, rules = _parse_turn(request.get_json(silent=True))
    except ValueError as error:
        return jsonify(error=str(error)), 400

    frames = []
    simulation = Simulation(
        grid,
        on_phase=lambda phase, details: frames.append(_snapshot(grid, phase, details)),
        rules=rules,
    )
    simulation.pass_turn_2()

    return jsonify(
        frames=frames,
        organisms=[_organism_json(org) for org in grid.orgs],
        food=[_cell(cell.position) for cell in grid.cells.values() if cell.has_food],
        temperatures=_temperatures(grid),
        points_earned=POINTS_PER_TURN,
    )
