import random
import unittest
from dataclasses import replace

from app import app
from backend.logic.combat import combat_stat, fight
from backend.logic.grid import Grid
from backend.logic.simulation import Simulation
from backend.logic.terrain import NORMAL
from backend.organism.organism import Organism
from backend.organism.behaviors import KINDS, Behavior
from backend.organism.race import BASIC, Modifier, Stat


def random_turn(width, height, count):
    cells = [(row, col) for row in range(height) for col in range(width)]
    return {
        "width": width,
        "height": height,
        "organisms": [
            {"id": i, "row": row, "col": col}
            for i, (row, col) in enumerate(random.sample(cells, count))
        ],
    }


# Se lee de la raza para poder ajustar el juego sin tocar las pruebas
MAX_ENERGY = BASIC.total("max_energy")


class TurnTest(unittest.TestCase):
    def setUp(self):
        self.client = app.test_client()

    def test_random_games_keep_every_organism_and_move_one_cell_at_most(self):
        for seed in range(150):
            random.seed(seed)
            width, height = random.randint(2, 14), random.randint(2, 14)
            body = random_turn(width, height, random.randint(1, width * height))
            response = self.client.post("/api/turn", json=body)
            self.assertEqual(response.status_code, 200, f"seed {seed}")
            data = response.get_json()
            moves_frame = next(f for f in data["frames"] if f["phase"] == "moves")

            before = {o["id"]: o for o in body["organisms"]}
            after = {o["id"]: o for o in data["organisms"]}
            self.assertEqual(before.keys(), after.keys())
            self.assertEqual(len({(o["row"], o["col"]) for o in after.values()}), len(after))
            blocked = {c["organism"] for c in moves_frame["cells"] if c["state"] == "BLOCKED"}
            for org_id, new in after.items():
                old = before[org_id]
                self.assertTrue(0 <= new["row"] < height and 0 <= new["col"] < width)
                distance = max(abs(new["row"] - old["row"]), abs(new["col"] - old["col"]))
                # Todos se mueven una celda, salvo los que no tienen salida
                self.assertEqual(distance, 0 if org_id in blocked else 1, f"seed {seed}")

    def test_events_explain_the_turn(self):
        for seed in range(100):
            random.seed(seed)
            body = random_turn(8, 6, random.randint(1, 40))
            data = self.client.post("/api/turn", json=body).get_json()
            deciding = {o["id"] for o in body["organisms"]}
            blocked, disputed = set(), {}
            for frame in data["frames"]:
                events = frame["events"]
                if frame["phase"] == "intentions":
                    chose = {c["organism"] for c in events["choices"]}
                    self.assertEqual(chose | set(events["blocked"]), deciding)
                    blocked |= set(events["blocked"])
                    disputed = {(c["cell"]["row"], c["cell"]["col"]): c["organisms"] for c in events["conflicts"]}
                elif frame["phase"] == "conflicts":
                    self.assertEqual(len(events["resolved"]), len(disputed))
                    deciding = set()
                    for item in events["resolved"]:
                        rivals = disputed[item["cell"]["row"], item["cell"]["col"]]
                        self.assertCountEqual([item["winner"], *item["losers"]], rivals)
                        deciding |= set(item["losers"])

            before = {o["id"]: (o["row"], o["col"]) for o in body["organisms"]}
            after = {o["id"]: (o["row"], o["col"]) for o in data["organisms"]}
            moves = next(f for f in data["frames"] if f["phase"] == "moves")["events"]["moves"]
            self.assertEqual({m["organism"] for m in moves}, before.keys() - blocked)
            for move in moves:
                self.assertEqual((move["from"]["row"], move["from"]["col"]), before[move["organism"]])
                self.assertEqual((move["to"]["row"], move["to"]["col"]), after[move["organism"]])

    def play(self, **changes):
        body = {"width": 5, "height": 4, "organisms": [{"id": 0, "row": 1, "col": 1}], **changes}
        body["environment"] = {"food_probability": 0, "variation": 0, **changes.get("environment", {})}
        body["rules"] = {"food_spawn": True, "energy": True, **changes.get("rules", {})}
        response = self.client.post("/api/turn", json=body)
        self.assertEqual(response.status_code, 200, response.get_json())
        return response.get_json()

    def test_food_uses_board_and_cell_probabilities(self):
        overrides = [{"row": 2, "col": 3, "food_probability": 1}, {"row": 0, "col": 0, "food_probability": 1}]
        data = self.play(environment={"cells": overrides}, rules={"movement": False})
        self.assertEqual(data["food"], [{"row": 0, "col": 0}, {"row": 2, "col": 3}])

        everywhere = self.play(
            environment={"food_probability": 1, "cells": [{"row": 0, "col": 0, "food_probability": 0}]},
            rules={"movement": False, "eating": False},
        )
        self.assertEqual(len(everywhere["food"]), 19)
        self.assertNotIn({"row": 0, "col": 0}, everywhere["food"])

    def test_eating_restores_energy_and_resets_hunger(self):
        hungry = {"id": 0, "row": 1, "col": 1, "energy": 3, "turns_without_food": 9}
        food = [{"row": 1, "col": 1}]
        org = self.play(organisms=[hungry], food=food, rules={"movement": False})["organisms"][0]
        self.assertEqual((org["energy"], org["turns_without_food"], org["meals"], org["age"]), (3, 0, 1, 1))

        full = {**hungry, "energy": MAX_ENERGY}
        org = self.play(organisms=[full], food=food, rules={"movement": False})["organisms"][0]
        self.assertEqual(org["energy"], MAX_ENERGY - 1)

    def test_living_spends_energy_until_they_starve(self):
        organisms = [{"id": 0, "row": 1, "col": 1}]
        for energy in range(MAX_ENERGY - 1, 0, -1):
            organisms = self.play(organisms=organisms)["organisms"]
            self.assertEqual(organisms[0]["energy"], energy)
        data = self.play(organisms=organisms)
        self.assertEqual(data["organisms"], [])
        self.assertEqual([d["cause"] for d in self.deaths(data)], ["hunger"])
        self.assertEqual(data["food"], [])  # solo el combate deja comida

        slow = self.play(upgrades={"basic": {"metabolism": 3}})["organisms"][0]
        self.assertEqual(slow["energy"], round(MAX_ENERGY - 0.7, 2))

    def fight(self, energies, row=1, **changes):
        """Un turno sin moverse con organismos en fila, uno al lado de otro."""
        organisms = [{"id": i, "row": row, "col": i, "energy": e} for i, e in enumerate(energies)]
        rules = {"movement": False, "energy": False, **changes.pop("rules", {})}
        data = self.play(organisms=organisms, rules=rules, **changes)
        attacks = [a for frame in data["frames"] for a in frame["events"].get("attacks", [])]
        return data, attacks, {o["id"]: o["energy"] for o in data["organisms"]}

    def test_hungry_organism_always_robs_a_neighbour_that_does_not_attack_it(self):
        for _ in range(20):
            data, attacks, energies = self.fight([2, MAX_ENERGY])
            self.assertEqual(energies, {0: 3, 1: MAX_ENERGY - 1})
            self.assertEqual([(a["attacker"], a["victim"], a["duel"]) for a in attacks], [(0, 1, False)])
        self.assertEqual([o["robberies"] for o in data["organisms"]], [1, 0])
        self.assertEqual([o["times_robbed"] for o in data["organisms"]], [0, 1])

    def test_only_hungry_neighbours_fight(self):
        self.assertEqual(self.fight([MAX_ENERGY, MAX_ENERGY])[1], [])
        self.assertEqual(len(self.fight([MAX_ENERGY - 1, MAX_ENERGY])[1]), 1)
        self.assertEqual(self.fight([1, 1], rules={"combat": False})[1], [])
        apart = [{"id": 0, "row": 0, "col": 0, "energy": 1}, {"id": 1, "row": 0, "col": 2, "energy": 1}]
        self.assertNotIn("combat", [f["phase"] for f in self.play(organisms=apart, rules={"movement": False})["frames"]])

    def test_each_organism_follows_the_rules_of_its_own_race(self):
        calm = replace(BASIC, id="calm", behaviors={
            "move": Behavior("Izquierda", "", lambda organism, cells: min(cells, key=lambda cell: cell.position[1])),
            "attack": Behavior("Nunca", "", lambda organism: False),
            "target": BASIC.behaviors["target"],
            "death": Behavior("Nada", "", lambda organism: False),
        })
        for _ in range(10):
            basic, other = Organism(0, (1, 1), energy=1), Organism(1, (1, 2), calm, energy=1)
            grid = Grid(3, 3, [basic, other])
            combat = fight(grid)
            # Solo ataca la básica, sin duelo, y la otra muere sin dejar comida
            self.assertEqual([(a["attacker"], a["duel"]) for a in combat["attacks"]], [(0, False)])
            self.assertEqual((len(combat["deaths"]), combat["dropped"]), (1, []))

            alone = Organism(0, (2, 3), calm)
            Simulation(Grid(5, 5, [alone])).pass_turn_2()
            self.assertEqual(alone.position[1], 2)

    def test_only_those_who_did_not_find_food_attack(self):
        # Empiezan el turno con el gasto de un turno ya hecho; solo el 0 encuentra comida
        for _ in range(20):
            data, attacks, energies = self.fight(
                [MAX_ENERGY - 1, MAX_ENERGY - 1], food=[{"row": 1, "col": 0}], rules={"energy": True}
            )
            self.assertEqual([(a["attacker"], a["victim"], a["duel"]) for a in attacks], [(1, 0, False)])
            self.assertEqual([f["phase"] for f in data["frames"]], ["food", "eating", "combat"])
            # El gasto es lo último del turno: el atacante llega a llenarse y termina con uno menos
            self.assertEqual(energies, {0: MAX_ENERGY - 2, 1: MAX_ENERGY - 1})

    def test_first_attacks_come_on_the_second_turn(self):
        full = [{"id": 0, "row": 1, "col": 0}, {"id": 1, "row": 1, "col": 1}]
        still = {"movement": False, "food_spawn": False}
        first = self.play(organisms=full, rules=still)
        self.assertEqual(first["frames"], [])
        second = self.play(organisms=first["organisms"], rules=still)
        self.assertEqual([f["phase"] for f in second["frames"]], ["combat"])

    def test_mutual_attack_is_a_duel_with_even_odds(self):
        random.seed(3)
        wins = 0
        for _ in range(600):
            _, attacks, energies = self.fight([2, 2])
            self.assertEqual(len(attacks), 1)
            self.assertTrue(attacks[0]["duel"])
            self.assertEqual(sorted(energies.values()), [1, 3])
            wins += energies[0] == 3
        self.assertTrue(0.43 < wins / 600 < 0.57, wins)

    def test_killed_organism_drops_food_and_nobody_takes_its_cell(self):
        data, _, energies = self.fight([1, 1])
        dead = self.deaths(data)[0]
        killer = data["organisms"][0]
        self.assertEqual((dead["cause"], dead["killer"], killer["kills"]), ("combat", killer["id"], 1))
        self.assertEqual(energies, {killer["id"]: 2})
        self.assertEqual(data["food"], [dead["cell"]])
        self.assertEqual((killer["row"], killer["col"]), (1, killer["id"]))

    def test_each_organism_attacks_once_and_energy_is_only_moved(self):
        random.seed(5)
        for _ in range(200):
            energies = [random.choice((1, 2, 3, MAX_ENERGY)) for _ in range(5)]
            data, attacks, after = self.fight(energies)
            attackers = [a["attacker"] for a in attacks] + [a["victim"] for a in attacks if a["duel"]]
            self.assertEqual(len(attackers), len(set(attackers)))
            self.assertTrue(all(energies[i] < MAX_ENERGY for i in attackers))
            self.assertEqual(sum(after.values()), sum(energies))
            self.assertEqual(len(data["food"]), 5 - len(after))

    def test_rules_can_be_turned_off(self):
        off = {"movement": False, "dispute_strength": False, "food_spawn": False, "eating": False, "energy": False, "combat": False}
        data = self.play(rules=off, environment={"food_probability": 1}, food=[{"row": 1, "col": 1}])
        self.assertEqual(data["frames"], [])
        self.assertEqual(data["food"], [{"row": 1, "col": 1}])
        org = data["organisms"][0]
        self.assertEqual((org["row"], org["col"], org["energy"], org["meals"]), (1, 1, MAX_ENERGY, 0))
        self.assertEqual(self.play(rules={"energy": False})["organisms"][0]["energy"], MAX_ENERGY)

    def test_dispute_strength_changes_the_odds_only_when_active(self):
        strong = replace(BASIC, id="strong", stats={
            **BASIC.stats, "dispute_strength": Stat(1, (Modifier("Mejora", 8),)),
        })
        organisms = [Organism(0, (0, 0), strong), Organism(1, (0, 2))]
        for active, low, high in ((True, 0.85, 0.95), (False, 0.45, 0.55)):
            random.seed(1)
            simulation = Simulation(Grid(3, 3, organisms), rules={"dispute_strength": active})
            wins = sum(simulation._choose_winner([0, 1]) == 0 for _ in range(3000)) / 3000
            self.assertTrue(low < wins < high, wins)

    def test_food_is_off_by_default(self):
        body = {"width": 5, "height": 5, "organisms": [{"id": 0, "row": 1, "col": 1}],
                "environment": {"food_probability": 1}}
        data = self.client.post("/api/turn", json=body).get_json()
        self.assertEqual(data["food"], [])
        self.assertEqual([f["phase"] for f in data["frames"]], ["intentions", "moves"])

    def buy(self, points, levels, upgrade="reserves"):
        return self.client.post(
            "/api/upgrade", json={"race": "basic", "points": points, "levels": levels, "upgrade": upgrade}
        )

    def test_buying_upgrades_spends_points_and_improves_the_race(self):
        data = self.buy(10, {"reserves": 1}).get_json()
        self.assertEqual((data["points"], data["levels"]), (4, {"reserves": 2}))
        energy = next(s for s in data["race"]["stats"] if s["id"] == "max_energy")
        self.assertEqual((energy["base"], energy["total"], len(energy["modifiers"])), (MAX_ENERGY, MAX_ENERGY + 2, 1))

        self.assertEqual(self.buy(2, {}).status_code, 400)
        self.assertEqual(self.buy(999, {"reserves": 5}).status_code, 400)
        self.assertEqual(self.buy(10, {}, "wings").status_code, 400)

    def test_upgrades_apply_in_the_turn(self):
        org = {"id": 0, "row": 1, "col": 1, "energy": MAX_ENERGY}
        body = {"organisms": [org], "food": [{"row": 1, "col": 1}], "rules": {"movement": False, "energy": False}}
        self.assertEqual(self.play(**body)["organisms"][0]["energy"], MAX_ENERGY)
        upgraded = self.play(**body, upgrades={"basic": {"reserves": 1, "digestion": 0}})
        self.assertEqual(upgraded["organisms"][0]["energy"], MAX_ENERGY + 1)
        self.assertEqual(upgraded["points_earned"], 1)

    def deaths(self, data):
        return [death for frame in data["frames"] for death in frame["events"].get("deaths", [])]

    def test_temperature_kills_outside_what_the_race_resists(self):
        still = {"movement": False}
        for temperature, cause in ((41, "heat"), (-1, "cold"), (40, None), (0, None)):
            data = self.play(environment={"temperature": temperature}, rules=still)
            self.assertEqual([d["cause"] for d in self.deaths(data)], [cause] if cause else [])
            self.assertEqual(len(data["organisms"]), 0 if cause else 1)

        hot = {"temperature": 45}
        self.assertEqual(len(self.play(environment=hot, rules={**still, "temperature": False})["organisms"]), 1)
        resistant = self.play(environment=hot, rules=still, upgrades={"basic": {"heat": 1}})
        self.assertEqual(len(resistant["organisms"]), 1)

    def test_one_hot_or_deadly_cell_kills_only_there(self):
        organisms = [{"id": 0, "row": 1, "col": 1}, {"id": 1, "row": 3, "col": 3}]
        for change, cause in (({"temperature": 90}, "heat"), ({"terrain": "deadly"}, "deadly_cell")):
            environment = {"cells": [{"row": 1, "col": 1, **change}]}
            data = self.play(organisms=organisms, environment=environment, rules={"movement": False})
            self.assertEqual([(d["organism"], d["cause"]) for d in self.deaths(data)], [(0, cause)])
            self.assertEqual([o["id"] for o in data["organisms"]], [1])

    def test_barriers_need_an_ability(self):
        around = [{"row": r, "col": c, "terrain": "barrier"} for r in range(3) for c in range(3) if (r, c) != (1, 1)]
        environment = {"cells": around}
        self.assertEqual(self.play(environment=environment)["organisms"][0]["moves"], 0)
        able = self.play(environment=environment, upgrades={"basic": {"climbing": 1}})
        self.assertEqual(able["organisms"][0]["moves"], 1)
        self.assertEqual(self.play(environment=environment, rules={"barriers": False})["organisms"][0]["moves"], 1)

    def test_temperature_varies_between_cells_and_oscillates(self):
        environment = {"temperature": 10, "variation": 4, "seed": 7, "oscillation": {"target": 30, "turns": 5}}
        means = []
        for turn in (0, 5, 8, 10):
            body = {"width": 12, "height": 9, "turn": turn, "environment": environment}
            values = self.client.post("/api/environment", json=body).get_json()["temperatures"]
            self.assertEqual(len(values), 108)
            mean = sum(values) / len(values)
            means.append(round(mean))
            self.assertAlmostEqual(sum(abs(v - mean) for v in values) / len(values), 4, delta=0.1)
        self.assertEqual(means, [10, 30, 18, 10])

    def test_cells_are_ready_to_modify_combat_stats(self):
        cell = Grid(3, 3, empty=True).get_cell((0, 0))
        cell.terrain = replace(NORMAL, combat_modifiers={"dispute_strength": (Modifier("Altura", 2),)})
        organism = Organism(0, (0, 0))
        self.assertEqual(combat_stat(organism, cell, "dispute_strength").total, 3)
        self.assertEqual(combat_stat(organism, cell, "max_energy").total, MAX_ENERGY)

    def test_browsers_cannot_keep_old_page_files(self):
        html = self.client.get("/").get_data(as_text=True)
        for name in ("app.js", "graphic.js", "style.css"):
            self.assertRegex(html, rf'"/{name}\?v=[0-9a-f]{{12}}"')
        old = {"If-Modified-Since": "Sat, 20 Oct 2018 01:46:40 GMT"}
        for path in ("/", "/app.js", "/style.css", "/favicon.svg"):
            with self.client.get(path, headers=old) as response:
                self.assertEqual(response.status_code, 200)
                self.assertNotIn("Last-Modified", response.headers)
                self.assertEqual(response.headers["Cache-Control"], "no-store")

    def test_config_explains_every_stat(self):
        config = self.client.get("/api/config").get_json()
        stats = {stat["id"]: stat for stat in config["races"][0]["stats"]}
        self.assertEqual(stats["dispute_strength"]["total"], 1)
        self.assertEqual((stats["max_energy"]["total"], stats["energy_cost"]["total"]), (15, 1))
        for race in config["races"]:
            self.assertEqual([b["id"] for b in race["behaviors"]], list(KINDS))
            self.assertTrue(all(b["name"] and b["description"] for b in race["behaviors"]))
        rules = {rule["id"]: rule for rule in config["rules"]}
        self.assertTrue(rules["combat"]["default"])
        self.assertFalse(rules["food_spawn"]["default"])

    def test_invalid_bodies_return_400(self):
        org = {"id": 0, "row": 0, "col": 0}
        for body in (
            None, [], {}, {"width": 5, "height": 5, "organisms": []},
            {"width": 999, "height": 5, "organisms": [org]},
            {"width": 5, "height": 5, "organisms": [{"id": 0, "row": 5, "col": 0}]},
            {"width": 5, "height": 5, "organisms": [org, {"id": 1, "row": 0, "col": 0}]},
            {"width": 5, "height": 5, "organisms": [org, {"id": 0, "row": 1, "col": 0}]},
            {"width": 5, "height": 5, "organisms": [{**org, "race": "zebra"}]},
            {"width": 5, "height": 5, "organisms": [{**org, "energy": 999}]},
            {"width": 5, "height": 5, "organisms": [org], "rules": {"mutations": True}},
            {"width": 5, "height": 5, "organisms": [org], "environment": {"food_probability": 2}},
            {"width": 5, "height": 5, "organisms": [org], "environment": {"temperature": "x"}},
            {"width": 5, "height": 5, "organisms": [org], "environment": {"oscillation": {"target": 5, "turns": 0}}},
            {"width": 5, "height": 5, "organisms": [org],
             "environment": {"cells": [{"row": 0, "col": 0, "terrain": "lava"}]}},
            {"width": 5, "height": 5, "organisms": [org], "food": [{"row": 9, "col": 0}]},
            {"width": 5, "height": 5, "organisms": [org], "food": "x"},
            {"width": 5, "height": 5, "organisms": [org], "upgrades": {"basic": {"strength": 6}}},
            {"width": 5, "height": 5, "organisms": [org], "upgrades": {"zebra": {}}},
        ):
            self.assertEqual(self.client.post("/api/turn", json=body).status_code, 400, body)

    def test_page_is_served(self):
        for path in ("/", "/app.js", "/style.css", "/favicon.svg"):
            with self.client.get(path) as response:
                self.assertEqual(response.status_code, 200)


if __name__ == "__main__":
    unittest.main()
