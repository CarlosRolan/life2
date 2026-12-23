from enum import Enum
from typing import Optional, Tuple

from backend.logic.gridcell import CellState, GridCell
from backend.organism.race import BASIC, Race

class OrgState(Enum):
    READY = 0
    MOVING_OUT = 1
    BLOCKED = 2
    WINNER = 3
    LOSER = 4
    
    

class Organism:
    """
    Represents a single organism within the simulation.
    Each organism has a unique ID and a position in the grid.
    """

    def __init__(self, id_: int, position: Tuple[int, int], race: Race = BASIC, energy: Optional[float] = None) -> None:
        self._id = id_
        self._position = position
        self._state: OrgState = OrgState.READY
        #Para el futuro
        self._cellRef: GridCell = None  # Reference to the cell it occupies, if any
        
        self.race = race
        self.energy = race.total("max_energy") if energy is None else energy
        # Contadores de toda la partida
        self.age = 0
        self.turns_without_food = 0
        self.meals = 0
        self.moves = 0
        self.disputes_won = 0
        self.disputes_lost = 0
        self.robberies = 0
        self.times_robbed = 0
        self.kills = 0

    @property
    def id(self) -> int:
        """
        Returns the unique identifier of the organism.

        Returns:
            int: The organism's ID.
        """
        return self._id

    @property
    def position(self) -> Tuple[int, int]:
        """
        Returns the current position of the organism in the grid.

        Returns:
            Tuple[int, int]: (x, y) position.
        """
        return self._position

    @property
    def is_hungry(self) -> bool:
        return self.energy <= self.race.total("hunger_threshold")

    def _change_energy(self, amount: float) -> None:
        energy = min(self.race.total("max_energy"), max(0, self.energy + amount))
        # El gasto por turno puede tener decimales: se redondea para no arrastrar errores
        self.energy = round(energy, 2)

    def spend_turn_energy(self) -> None:
        self._change_energy(-self.race.total("energy_cost"))

    def recover_food_energy(self) -> None:
        self._change_energy(self.race.total("food_energy"))

    def steal_from(self, victim: "Organism") -> float:
        """Roba energía a otro organismo y devuelve cuánta."""
        stolen = min(victim.energy, self.race.total("steal_energy"))
        victim._change_energy(-stolen)
        self._change_energy(stolen)
        self.turns_without_food = 0
        self.robberies += 1
        victim.times_robbed += 1
        return stolen

    def __repr__(self) -> str:
        return f"_ORG({self._id}, {self._position})_"
    
    def move_to(self, cell: GridCell):
        if cell._state == CellState.RESOLVED:
            self._position = cell.position
            cell.place_org(organism=self)
        else:
            raise ValueError("Cannot move ORG to a cell not RESOLVED")