"""Ambiente del tablero: comida y temperatura."""
import random
from dataclasses import dataclass
from typing import List, Optional

from .grid import Grid

DEFAULT_FOOD_PROBABILITY = 0.03
DEFAULT_TEMPERATURE = 20
DEFAULT_VARIATION = 2

# Cada cuántas celdas cambia de zona el mapa de temperatura
ZONE_SIZE = 4


@dataclass(frozen=True)
class Oscillation:
    """La temperatura media va hasta `target` en `turns` turnos, y vuelve en otros tantos."""
    target: float
    turns: int


@dataclass(frozen=True)
class Environment:
    food_probability: float = DEFAULT_FOOD_PROBABILITY
    temperature: float = DEFAULT_TEMPERATURE  # media del tablero
    variation: float = DEFAULT_VARIATION  # diferencia media de las celdas con la media del tablero
    oscillation: Optional[Oscillation] = None
    seed: int = 0  # la misma semilla da siempre el mismo mapa de zonas frías y cálidas

    def mean_temperature(self, turn: int) -> float:
        if self.oscillation is None:
            return self.temperature
        turns = self.oscillation.turns
        step = turn % (2 * turns)
        progress = (step if step <= turns else 2 * turns - step) / turns
        return self.temperature + (self.oscillation.target - self.temperature) * progress

    def apply(self, grid: Grid, turn: int) -> None:
        """Pone en el tablero la comida y la temperatura que tocan en un turno."""
        grid.food_probability = self.food_probability
        mean = self.mean_temperature(turn)
        offsets = _zone_offsets(grid.width, grid.height, self.seed)
        for cell, offset in zip(grid.cells.values(), offsets):
            cell.temperature = (
                mean + offset * self.variation if cell.fixed_temperature is None else cell.fixed_temperature
            )


def _zone_offsets(width: int, height: int, seed: int) -> List[float]:
    """Un valor por celda, parecido al de sus vecinas, con media 0 y diferencia media 1."""
    rng = random.Random(seed)
    corners = [[rng.uniform(-1, 1) for _ in range(width // ZONE_SIZE + 2)] for _ in range(height // ZONE_SIZE + 2)]
    values = []
    for row in range(height):
        top, down = divmod(row / ZONE_SIZE, 1)
        for col in range(width):
            left, right = divmod(col / ZONE_SIZE, 1)
            i, j = int(top), int(left)
            upper = corners[i][j] * (1 - right) + corners[i][j + 1] * right
            lower = corners[i + 1][j] * (1 - right) + corners[i + 1][j + 1] * right
            values.append(upper * (1 - down) + lower * down)
    average = sum(values) / len(values)
    spread = sum(abs(value - average) for value in values) / len(values)
    return [(value - average) / spread for value in values]
