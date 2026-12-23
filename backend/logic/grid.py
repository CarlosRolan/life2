import random
from typing import List, Optional, Tuple

from backend.cmd.cmd import ColorCmd, console_enabled, log, my_debug
from backend.organism.organism import Organism
from .gridcell import CellState, GridCell

class Grid:
    
    """
    Represents the simulation grid as a 2D array of GridCell objects.
    """
    
    # CONSTANTS
    _SCALE = 10
    _DEFAULT_WIDTH = _SCALE
    _DEFAULT_HEIGHT = _SCALE
    _DEFAULT_ORGS_DIAGONAL = [Organism(i, (i,i)) for i in range(_SCALE)]
    _DEFAULT_TRIPLE = [Organism(0, (0,0)),Organism(1, (1,0)), Organism(2, (0,1))]
    
    def __init__(self, width_: int = None, height_: int = None, organisms_: List[Organism]= None, empty: bool = False) -> None:
        """
        Initializes a new grid of given dimensions, filling it with empty cells.

        Args:
            width (int): Number of columns in the grid.
            height (int): Number of rows in the grid.
            empty (bool): Leave the grid without organisms.
        """
            
        self._height = height_ if height_ else self._DEFAULT_HEIGHT
        self._width = width_ if width_ else self._DEFAULT_WIDTH
        self._organisms = [] if empty else list(organisms_ or self._DEFAULT_ORGS_DIAGONAL)
        self._organisms_by_id = {org.id: org for org in self._organisms}
        
        # Probabilidad de que una celda sin comida genere una en cada turno
        self.food_probability: float = 0.0
        
        self._cells: dict[str:GridCell] = {}
        #Relleno el dict
        for i in range(self._height):
            for j in range(self._width):
                id_key = f"{i}_{j}"
                self._cells[id_key] = GridCell(id_key,(i,j))
        self.place_orgs_init()
        #TODO tener un array seria interesante?
        
    @property
    def orgs(self) -> List[Organism]:
        return self._organisms
        
    @property
    def width(self) -> int:
        """
        Returns the number of columns in the grid.

        Returns:
            int: Grid width.
        """
        return self._width

    @property
    def height(self) -> int:
        """
        Returns the number of rows in the grid.

        Returns:
            int: Grid height.
        """
        return self._height
    
    @property
    def cells(self)->dict:
        return self._cells
    
    @property
    def cmd_state(self):
        rows = []
        for y in range(self.height):
            row = ''
            for x in range(self.width):
                key = self._get_key_from_pos((y,x))
                cell: GridCell = self._cells.get(key)
                if cell is None:
                    row += "."
                    continue
                row += cell.cmd_symb
            rows.append(row)
        return '\n'.join(rows)
        
    def print_state(self) -> str:
        """
        Returns a string representation of the grid as a 2D map,
        using the current state of each GridCell (e.g., '.' for free, 'O' for occupied).
        """
        # Construir el texto recorre todo el tablero: solo si se va a imprimir
        if console_enabled():
            log(self.cmd_state)

    def get_organism_by_id(self, org_id: int) -> Optional[Organism]:
        """
        Retrieves an organism by its unique ID.

        Args:
            org_id (int): Organism ID.

        Returns:
            Optional[Organism]: The organism or None.
        """
        return self._organisms_by_id.get(org_id)

    def get_cell(self, 
                    position: Optional[Tuple[int, int]] = None, 
                    cell_id: Optional[int] = None,
                    cell: Optional[GridCell] = None) -> Optional[GridCell]:
            """Get a cell from the grid using position, ID, or a GridCell object."""

            if position is not None:
                key = self._get_key_from_pos(position)
                return self._cells.get(key)
            
            elif cell_id is not None:
                return self._cells.get(cell_id)
            
            elif cell is not None:
                key = self._get_key_from_pos(cell.position)
                return self._cells.get(key)
            
            return None
        
    def remove_organism(self, organism: Organism) -> None:
        self.get_cell(organism.position).empty()
        self._organisms.remove(organism)
        del self._organisms_by_id[organism.id]

    def spawn_food(self) -> List[GridCell]:
        """Genera comida en las celdas que no tienen y devuelve las que la han generado."""
        spawned = []
        for cell in self._cells.values():
            probability = self.food_probability if cell.food_probability is None else cell.food_probability
            if not cell.has_food and random.random() < probability:
                cell.has_food = True
                spawned.append(cell)
        return spawned

    def _get_adjacent_positions(self, position: Tuple[int, int]) -> List[Tuple[int, int]]:
        """
        Returns a list of all 8 adjacent positions (including diagonals)
        that are within bounds of the grid.
        """
        # position es (fila, columna): la fila se limita con height y la columna con width
        x, y = position
        directions = [
            (-1, -1), (0, -1), (1, -1),
            (-1,  0),          (1,  0),
            (-1,  1), (0,  1), (1,  1)
        ]

        adjacent_positions = [
            (x + dx, y + dy)
            for dx, dy in directions
            if 0 <= x + dx < self._height and 0 <= y + dy < self._width
        ]
        return adjacent_positions
    
    def _get_surrounding_cells(self, origin:Tuple[int, int] = None)->List[GridCell]:
        adjacent_positions: List[Tuple[int, int]] = self._get_adjacent_positions(origin)
        list_surr_cells: List[GridCell] = []

        for pos in adjacent_positions:
            cell = self.get_cell(pos)
            list_surr_cells.append(cell)
            
        return list_surr_cells
    
    def _get_key_from_pos(self, position: Tuple[int,int] = (0,0))-> str:
        return f"{position[0]}_{position[1]}"
            
    def place_orgs_init(self): 
        for org in self._organisms:
            cell = self.get_cell(org.position)
            if cell.is_free:
                cell.place_org(organism=org)
        log("FASE 0-Se colocan los organismos")
        log(self._organisms)
        self.print_state()
        log("FASE-0-END")
        
