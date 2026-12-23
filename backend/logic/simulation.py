import random
from typing import Callable, List, Tuple, Dict, Optional

from backend.cmd.cmd import ColorCmd, calculate_cmd_arrow, log, my_debug

from .combat import fight
from .grid import Grid
from .rules import DEFAULT_RULES
from ..organism.organism import Organism
from .gridcell import GridCell, CellState
from .cellPolicy import TransitionKey, TransitionHandler,apply_state_transition, block_org

class Simulation:
    """
    Manages the evolutionary simulation, including grid state, organisms,
    and the turn-based update logic.
    """

    def __init__(self, grid_: Grid = None, on_phase: Optional[Callable[[str, dict], None]] = None, rules: Optional[Dict[str, bool]] = None) :
        self._rules = {**DEFAULT_RULES, **(rules or {})}
        # Se llama al terminar cada fase del turno ("food", "intentions", "conflicts", "moves", "deaths", "eating", "combat")
        # con el nombre de la fase y un dict que explica lo que ha pasado en ella
        self._on_phase = on_phase
        
        self._turn = 0
        self._n_total_intentions = 0
        self._n_total_conflicts = 0
        
        self._chosen_moves: Dict[int: Tuple[int, int]] = {}
        
        self._conflicts: Dict[Tuple[int, int]: List[int]] = {}
        
        self._comfirmed_moves: Dict[Tuple[int, int]: int] = {}
        
        self._grid = grid_ if grid_ else Grid()
        
        #TODO Es una lista comodin que se usa para guardar las celdas intencionadas de cada org en cada turno , SOLO es una lista con las intenciones de 1 SOLO org a la vez, no de todos
        self._intended_cells_for_org = []
        
    # PRIVATE METHODS
    
    def _notify_phase(self, phase: str, details: dict):
        if self._on_phase:
            self._on_phase(phase, details)
    
    def _choose_winner(self, org_ids: List[int]) -> int:
        if not self._rules["dispute_strength"]:
            return random.choice(org_ids)
        # Con la misma fuerza todos tienen la misma probabilidad (50-50 si son dos)
        weights = [self._get_org_in_grid(org_id).race.total("dispute_strength") for org_id in org_ids]
        return random.choices(org_ids, weights=weights)[0]
    
    def _intentions_details(self, orgs: List[Organism]) -> dict:
        return {
            "choices": dict(self._chosen_moves),
            "conflicts": {pos: list(org_ids) for pos, org_ids in self._conflicts.items()},
            "blocked": [org.id for org in orgs if org.id not in self._chosen_moves],
        }
    
    def _get_org_in_grid(self, org_id: int):
        return self._grid.get_organism_by_id(org_id)
    
    def _get_avaliable_cells(self, org: Organism) -> List[GridCell]:
        list_surr_cells: List[GridCell] = self._grid._get_surrounding_cells(org.position)

        list_avaliable_cells = []

        for cell in list_surr_cells:
            if self._rules["barriers"] and not cell.terrain.allows(org.race):
                continue
            if cell.can_be_intended: 
                list_avaliable_cells.append(cell)
            else:
                my_debug(f"Cell {cell.position} cannot be INTENDED, state={cell.state}")
        return list_avaliable_cells
    
    # TODO Implementar la logica de marcar conflictos en una nueva funcnion  
    def _mark_conflicts(self):
        orgs_for_cell = {}
        
        # Gracias a mi logica de estado las celdas en conflicto ya tienen su estado a CONFLICT
        # ORGS_FOR_CELL para caluclar conflictos
        for org_id, pos in self._chosen_moves.items():
            if pos in orgs_for_cell:
                orgs_for_cell[pos].append(org_id)
            else:
                orgs_for_cell[pos] = [org_id]
        
        #AÑADIMOS LOS COINFLICTOS A LA LISTA DE CONFLICTOS
        # Es un conflicto si hay mas de 1 id de organismo(orgs_ids) por posicion de celda(pos)
        self._conflicts = {pos: org_ids for pos, org_ids in orgs_for_cell.items() if len(org_ids) > 1}
        pass
    
    # PUBLIC METHODS
    
    def calculate_intentions(self):
        orgs = self._grid.orgs
        # FASE 1----------------------
        log("CALCULATION PHASE-[START]------------------------)")
        my_debug(f"ORGANISMS to calculate {orgs}")
        
        # Comprobación rapida de que la lista de orgnaismos existe o que hay almenos 1
        if not orgs is None or orgs.lenght > 0:
            for o in orgs:
                org_pos = o.position
                intended_cells_for_org = self._get_avaliable_cells(o)
                
                 # MARKING CELL AS INTEDED = WHITE ARROW FROM ORG 
                for cell in intended_cells_for_org:
                    apply_state_transition(cell, CellState.INTENDED, org_pos=org_pos) # FREE->INTEDED
        self.pritn_grid_state()
        pass
    
    # METODO PARA 1 ORG
    def chose_move_from_intended(self, cells_intended, org):
        # Si no tiene celdas a las que se puede mover bloqueamos a la celda del orgnaismo y queda BLOCKED
        if len(cells_intended) == 0: 
            my_debug(f"{ColorCmd.PURPLE}[{org.id}]{org.position} => BLOCKED")
            
            cell_to_block = self._grid.get_cell(org.position)
            block_org(cell_to_block)
        
    
    def calculate_intentions_2(self, orgs: List[Organism]):
        # FASE 1----------------------
        log("CALCULATION PHASE-[START]------------------------)")
        my_debug(f"ORGANISMS to calculate {orgs}")
        cells_to_intent = []
        # Cada ronda solo mira las elecciones de los organismos que recibe
        self._chosen_moves.clear()
        # Comprobación rapida de que la lista de orgnaismos existe o que hay almenos 1
        if not orgs is None or orgs.lenght > 0:
            for o in orgs:
                org_pos = o.position
                cells_to_intent = self._get_avaliable_cells(o)
                
                # MARKING CELL AS INTEDED = WHITE ARROW FROM ORG 
                for cell in cells_to_intent:
                    apply_state_transition(cell, CellState.INTENDED, org_pos=org_pos) # FREE->INTEDED
                
                # Si no tiene celdas a las que se puede mover bloqueamos a la celda del orgnaismo y queda BLOCKED
                if len(cells_to_intent) == 0: 
                    my_debug(f"{ColorCmd.PURPLE}[{o.id}]{o.position} => BLOCKED")
                    apply_state_transition( self._grid.get_cell(org_pos) , CellState.BLOCKED) # NOT_FREE -> BLOCKED
                    
                    continue
                
                else:
                    my_debug(f"ORG=[{o.id}]{o.position} CELLs=>{cells_to_intent}", False)
                    
                    #==============================LA RAZA ESCOGE UNA CELDA DE LAS DISPONIBLES (INTENDED)
                    chosen_cell = o.race.behave("move", o, cells_to_intent) #aqui es INTEDED o CHOSEN de otro
                    
                    my_debug(f"{ColorCmd.CYAN}CHOSEN_MOVE [{o}]=>[{chosen_cell}]")
                    
                    # INTENDED -> CHOSEN
                    # CHOSEN -> CHOSEN (esto lo setea a conflict)
                    apply_state_transition(chosen_cell, CellState.CHOSEN) 
                    
                    self._chosen_moves[o.id] = chosen_cell.position
                                       
        orgs_for_cell = {}
        
        # Gracias a mi logica de estado las celdas en conflicto ya tienen su estado a CONFLICT
        # ORGS_FOR_CELL para caluclar conflictos
        for org_id, pos in self._chosen_moves.items():
            if pos in orgs_for_cell:
                orgs_for_cell[pos].append(org_id)
            else:
                orgs_for_cell[pos] = [org_id]
        
        #AÑADIMOS LOS COINFLICTOS A LA LISTA DE CONFLICTOS
        # Es un conflicto si hay mas de 1 id de organismo(orgs_ids) por posicion de celda(pos)
        self._conflicts = {pos: org_ids for pos, org_ids in orgs_for_cell.items() if len(org_ids) > 1}
            
        #Si solo hay uno es que nadie más ha escogido la celda y lo marcamos como listo para moverse
        # Celda de destino será -> RESOLVED
        # Celda de origen será -> MOVING_OUT
        new_comfirmed_moves = {pos: org_ids[0] for pos, org_ids in orgs_for_cell.items() if len(org_ids) == 1}
        
        self.validate_comfirmed_cells_2(new_comfirmed_moves)
        
        # Se acumulan con los ya confirmados en rondas anteriores del mismo turno
        self._comfirmed_moves.update(new_comfirmed_moves)
        
        log(f"·INTENTIONS =   (white arrows) {cells_to_intent}")
        log(f"{ColorCmd.CYAN}·CHOSEN_MOVES = (cyan arrows) {self._chosen_moves}{ColorCmd.RESET}")
        log(f"{ColorCmd.RED}·CONFLICTS =    (red crosses) {self._conflicts}{ColorCmd.RESET}")
        self.pritn_grid_state()  
        log("CALCULATION-PHASE-[END]------------------------)\n")
        
    def validate_comfirmed_cells_2(self, comfirmed_moves: Dict[Tuple[int, int], int]):
        
        log("VALIDATION PHASE-[START]------------------------)")
        log("Validating chosen cells...")
        my_debug(f"{ColorCmd.GREEN}CHOSEN = (cyan arrows) {ColorCmd.WHITE} {comfirmed_moves}")
        my_debug(f"Passing {ColorCmd.CYAN}CHOSEN{ColorCmd.RESET} ->{ColorCmd.GREEN}RESOLVED{ColorCmd.WHITE}")
        
        #VALIDAMOS LOS comfirmed moved que era los chosen moves con un solo org id
        for pos, org_id in comfirmed_moves.items():
            
            org_ready = self._get_org_in_grid(org_id)
            cell_of_org = self._grid.get_cell(org_ready.position) 
            
            apply_state_transition(cell_of_org, CellState.MOVING_OUT) # NOT_FREE-> MOVING_OUT
            
            cell_to_move = self._grid.get_cell(pos) 
            
            apply_state_transition(cell_to_move, CellState.RESOLVED, org_pos=org_ready.position) #CHOSEN-> RESOLVED
        
        log("VALIDATION PHASE-[END]------------------------)\n")
    
    def resolve_conflicts_2(self):
        
        i = 0
        
        list_orgs_loosers = []
        resolved = []
        
            
        for conflict_pos, list_orgs_id_in_conflict in self._conflicts.copy().items():
            i += 1
            log(f"{ColorCmd.RED}CONFLICT_{i}_={conflict_pos}{ColorCmd.RESET} ORGS={list_orgs_id_in_conflict}")
            
            #IMPORTANTE SE ESCOGEEEEEE 1 ganador===============================================
            winner_org_id = self._choose_winner(list_orgs_id_in_conflict)
            
            # Sacamos el ganador de la lista de ids en conflicto
            list_orgs_id_in_conflict.remove(winner_org_id)
            resolved.append({"cell": conflict_pos, "winner": winner_org_id, "losers": list(list_orgs_id_in_conflict)})
            
            #Añadimos a COMFIRMED EL GANADOR DEL CONFLICTO
            self._comfirmed_moves[conflict_pos] = winner_org_id
            
            # CELL GANADORA
            org_winner = self._get_org_in_grid(winner_org_id)
            org_winner.disputes_won += 1
            cell_winner = self._grid.get_cell(org_winner.position)
            apply_state_transition(cell_winner, CellState.WINNER) # LOSER->WINNER o  NOT_FREE->WINNER
            
            # CELULA(S) PERDEDORAS            
            for losser_id in list_orgs_id_in_conflict:
                org_looser = self._get_org_in_grid(losser_id)
                org_looser.disputes_lost += 1
                list_orgs_loosers.append(org_looser)
                
                cell_looser = self._grid.get_cell(org_looser.position)
                # LOSER->WINNER o  NOT_FREE->WINNER
                apply_state_transition(cell_looser, CellState.LOSER, org_pos=org_looser.position)
            
            # CELL EN CONFLICTO
            cell_conflict = self._grid.get_cell(conflict_pos)
            # CONFLICT -> RESOLVED
            apply_state_transition(cell_conflict, CellState.RESOLVED, org_pos=org_winner.position)
            
            # Por ultimo eliminamos del diccionario de conflictos el conflicto resuelto en la iteracion
            del self._conflicts[conflict_pos]
            
            log(f"\t{ColorCmd.GREEN}·WINNER=[{winner_org_id}]{ColorCmd.RESET}")
            log(f"{ColorCmd.BLUE}·LOOSERS={list_orgs_id_in_conflict}{ColorCmd.RESET}")
            log(f"{ColorCmd.RED}CONFLICTS-PHASE IN TURN:{self._turn}-[END]------------------------){ColorCmd.RESET}\n")
        
        # Los perdedores se recalculan cuando TODOS los conflictos de la ronda estan resueltos,
        # porque sus nuevos movimientos pueden generar mas conflictos
        self.pritn_grid_state()
        self._notify_phase("conflicts", {"resolved": resolved})
        
        log("LIST_ORG_LOOSERS_ROUND", list_orgs_loosers)
        log("Calculating now moves for LOOSERS")
        self.calculate_intentions_2(list_orgs_loosers)
        self._notify_phase("intentions", self._intentions_details(list_orgs_loosers))
            
    def apply_moves_2(self):
        log("Hay que aplicar acciones ", self._comfirmed_moves)

        if self._comfirmed_moves:        
            log("FASE 3-APLICANDO CAMBIOS")
            log(self._comfirmed_moves)
            #Aplicamos los movimientos aqui
            for pos, list_org in self._comfirmed_moves.items():
                             
                org_to_move = self._get_org_in_grid(list_org)
                
                cell_of_org = self._grid.get_cell(org_to_move.position)
                cell_of_org.empty()
                
                cell_to_move = self._grid.get_cell(pos)
                cell_to_move.place_org(org_to_move)
                
            self.pritn_grid_state()
            log("FASE 4-APLICANDO CAMBIOS-[END]\n")
            
        else:
            log("NOTHING TO CHANGE")
            
    def pass_turn(self):
        self._turn += 1
        
        self.calculate_intentions()
    
    def pass_turn_2(self):
        
        self._turn += 1
        
        for org in self._grid.orgs:
            org.age += 1
        
        if self._rules["food_spawn"]:
            self._notify_phase("food", {"spawned": [cell.position for cell in self._grid.spawn_food()]})
        if self._rules["movement"]:
            self._move_phases()
        deaths = self._die()
        if deaths:
            self._notify_phase("deaths", {"deaths": deaths})
        if self._rules["eating"]:
            food_on_board = any(cell.has_food for cell in self._grid.cells.values())
            meals = self._eat()
            # Sin comida en el tablero la fase no tendría nada que contar
            if food_on_board or self._rules["food_spawn"]:
                self._notify_phase("eating", {"meals": meals})
        # Después de comer: quien se ha llenado ya no necesita atacar
        if self._rules["combat"]:
            combat = fight(self._grid, use_strength=self._rules["dispute_strength"])
            if combat["attacks"]:
                self._notify_phase("combat", combat)
        # Lo último del turno: el siguiente empieza con la energía ya gastada
        if self._rules["energy"]:
            starved = self._spend_energy()
            if starved:
                self._notify_phase("deaths", {"deaths": starved})
    
    def _move_phases(self):
        self._comfirmed_moves.clear()
        self.calculate_intentions_2(self._grid._organisms)  
        self._notify_phase("intentions", self._intentions_details(self._grid._organisms))
        
        while self._conflicts:   
            log(f"{ColorCmd.RED}CONFLICTS-PHASE IN TURN:{self._turn}-[START]------------------------){ColorCmd.RESET}")   
            self.resolve_conflicts_2()
        
        moves = [
            {"organism": org_id, "from": self._get_org_in_grid(org_id).position, "to": pos}
            for pos, org_id in self._comfirmed_moves.items()
        ]
        self.apply_moves_2()
        for move in moves:
            org = self._get_org_in_grid(move["organism"])
            org.moves += 1
        self._notify_phase("moves", {"moves": moves})
    
    def _death_cause(self, org: Organism, cell: GridCell) -> Optional[str]:
        """Por qué muere un organismo en una celda, o None si sobrevive."""
        if self._rules["deadly_cells"] and cell.terrain.deadly:
            return "deadly_cell"
        if self._rules["temperature"]:
            if cell.temperature < org.race.total("min_temperature"):
                return "cold"
            if cell.temperature > org.race.total("max_temperature"):
                return "heat"
        return None
    
    def _die(self) -> List[dict]:
        deaths = []
        for org in list(self._grid.orgs):
            cell = self._grid.get_cell(org.position)
            cause = self._death_cause(org, cell)
            if cause:
                deaths.append(self._kill(org, cause))
        return deaths
    
    def _kill(self, org: Organism, cause: str) -> dict:
        cell = self._grid.get_cell(org.position)
        self._grid.remove_organism(org)
        return {
            "organism": org.id,
            "cell": cell.position,
            "cause": cause,
            "temperature": round(cell.temperature, 1),
        }
    
    def _spend_energy(self) -> List[dict]:
        """Gasto de vivir un turno. Devuelve los que mueren de hambre."""
        deaths = []
        for org in list(self._grid.orgs):
            org.spend_turn_energy()
            if org.energy <= 0:
                deaths.append(self._kill(org, "hunger"))
        return deaths
    
    def _eat(self) -> List[dict]:
        meals = []
        for org in self._grid.orgs:
            cell = self._grid.get_cell(org.position)
            if not cell.has_food:
                org.turns_without_food += 1
                continue
            cell.has_food = False
            org.turns_without_food = 0
            org.meals += 1
            org.recover_food_energy()
            meals.append({"organism": org.id, "cell": cell.position})
        return meals
    
    
    def random_cell_chose(pos_list: List[Tuple]):
        pass
    
    def pritn_grid_state(self):
        self._grid.print_state()
    

    

    