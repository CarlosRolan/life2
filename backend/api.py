"""API HTTP del motor de Life2. No depende de ningún frontend.

La API no guarda estado: el navegador envía dónde está cada organismo y recibe
las fases del turno y las posiciones nuevas. Así funciona en funciones
serverless, donde la memoria no se conserva entre peticiones.
"""
from flask import Blueprint, jsonify, request

from backend.cmd.cmd import set_console_output
from backend.logic.grid import Grid
from backend.logic.gridcell import CellState
from backend.logic.simulation import Simulation
from backend.organism.organism import Organism

MIN_SIZE = 2
MAX_SIZE = 30

set_console_output(False)

api = Blueprint("api", __name__, url_prefix="/api")


def _require_int(value, name, low, high):
    # bool es subclase de int en Python, por eso se comprueba el tipo exacto
    if type(value) is not int or not low <= value <= high:
        raise ValueError(f"'{name}' debe ser un entero entre {low} y {high}")
    return value


def _parse_turn(data):
    if not isinstance(data, dict):
        raise ValueError("El cuerpo debe ser un objeto JSON")
    width = _require_int(data.get("width"), "width", MIN_SIZE, MAX_SIZE)
    height = _require_int(data.get("height"), "height", MIN_SIZE, MAX_SIZE)

    raw = data.get("organisms")
    if not isinstance(raw, list) or not 1 <= len(raw) <= width * height:
        raise ValueError("'organisms' debe tener entre 1 organismo y uno por celda")

    organisms, ids, positions = [], set(), set()
    for item in raw:
        if not isinstance(item, dict):
            raise ValueError("Cada organismo debe ser un objeto")
        org_id = _require_int(item.get("id"), "id", 0, MAX_SIZE * MAX_SIZE)
        row = _require_int(item.get("row"), "row", 0, height - 1)
        col = _require_int(item.get("col"), "col", 0, width - 1)
        if org_id in ids or (row, col) in positions:
            raise ValueError("Hay organismos con el mismo id o en la misma celda")
        ids.add(org_id)
        positions.add((row, col))
        organisms.append(Organism(org_id, (row, col)))
    return width, height, organisms


def _cell(position):
    return {"row": position[0], "col": position[1]}


def _events(phase, details):
    """Lo que ha pasado en una fase, en un formato que se puede enviar como JSON."""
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


@api.post("/turn")
def turn():
    try:
        width, height, organisms = _parse_turn(request.get_json(silent=True))
    except ValueError as error:
        return jsonify(error=str(error)), 400

    grid = Grid(width, height, organisms)
    frames = []
    simulation = Simulation(
        grid, on_phase=lambda phase, details: frames.append(_snapshot(grid, phase, details))
    )
    simulation.pass_turn_2()

    return jsonify(
        frames=frames,
        organisms=[
            {"id": org.id, "row": org.position[0], "col": org.position[1]}
            for org in grid.orgs
        ],
    )
