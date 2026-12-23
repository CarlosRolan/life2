import random
import unittest
from dataclasses import replace

from app import app
from backend.logic.grid import Grid
from backend.logic.simulation import Simulation
from backend.organism.organism import Organism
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
        body = {"width": 5, "height": 4, "organisms": [{"id": 0, "row": 1, "col": 1}], "food_probability": 0, **changes}
        body["rules"] = {"food_spawn": True, "energy": True, **changes.get("rules", {})}
        response = self.client.post("/api/turn", json=body)
        self.assertEqual(response.status_code, 200, response.get_json())
        return response.get_json()

    def test_food_uses_board_and_cell_probabilities(self):
        overrides = [{"row": 2, "col": 3, "probability": 1}, {"row": 0, "col": 0, "probability": 1}]
        data = self.play(cell_food_probabilities=overrides, rules={"movement": False})
        self.assertEqual(data["food"], [{"row": 0, "col": 0}, {"row": 2, "col": 3}])

        everywhere = self.play(
            food_probability=1,
            cell_food_probabilities=[{"row": 0, "col": 0, "probability": 0}],
            rules={"movement": False, "eating": False},
        )
        self.assertEqual(len(everywhere["food"]), 19)
        self.assertNotIn({"row": 0, "col": 0}, everywhere["food"])

    def test_eating_restores_energy_and_resets_hunger(self):
        hungry = {"id": 0, "row": 1, "col": 1, "energy": 3, "turns_without_food": 9}
        food = [{"row": 1, "col": 1}]
        org = self.play(organisms=[hungry], food=food, rules={"movement": False})["organisms"][0]
        self.assertEqual((org["energy"], org["turns_without_food"], org["meals"], org["age"]), (8, 0, 1, 1))

        full = {**hungry, "energy": 18}
        org = self.play(organisms=[full], food=food, rules={"movement": False})["organisms"][0]
        self.assertEqual(org["energy"], 20)

    def test_moving_spends_energy_down_to_zero_and_nobody_dies(self):
        for energy, expected in ((3, 2), (0, 0)):
            org = self.play(organisms=[{"id": 0, "row": 1, "col": 1, "energy": energy}])["organisms"][0]
            self.assertEqual((org["energy"], org["moves"], org["turns_without_food"]), (expected, 1, 1))

    def test_rules_can_be_turned_off(self):
        off = {"movement": False, "dispute_strength": False, "food_spawn": False, "eating": False, "energy": False}
        data = self.play(rules=off, food_probability=1, food=[{"row": 1, "col": 1}])
        self.assertEqual(data["frames"], [])
        self.assertEqual(data["food"], [{"row": 1, "col": 1}])
        org = data["organisms"][0]
        self.assertEqual((org["row"], org["col"], org["energy"], org["meals"]), (1, 1, 20, 0))
        self.assertEqual(self.play(rules={"energy": False})["organisms"][0]["energy"], 20)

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
        body = {"width": 5, "height": 5, "organisms": [{"id": 0, "row": 1, "col": 1}], "food_probability": 1}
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
        self.assertEqual((energy["base"], energy["total"], len(energy["modifiers"])), (20, 30, 1))

        self.assertEqual(self.buy(2, {}).status_code, 400)
        self.assertEqual(self.buy(999, {"reserves": 5}).status_code, 400)
        self.assertEqual(self.buy(10, {}, "wings").status_code, 400)

    def test_upgrades_apply_in_the_turn(self):
        org = {"id": 0, "row": 1, "col": 1, "energy": 20}
        body = {"organisms": [org], "food": [{"row": 1, "col": 1}], "rules": {"movement": False}}
        self.assertEqual(self.play(**body)["organisms"][0]["energy"], 20)
        upgraded = self.play(**body, upgrades={"basic": {"reserves": 1, "digestion": 0}})
        self.assertEqual(upgraded["organisms"][0]["energy"], 25)
        self.assertEqual(upgraded["points_earned"], 1)

    def test_config_explains_every_stat(self):
        config = self.client.get("/api/config").get_json()
        stats = {stat["id"]: stat for stat in config["races"][0]["stats"]}
        self.assertEqual(stats["dispute_strength"]["total"], 1)
        self.assertIsNone(stats["max_turns_without_food"]["total"])
        self.assertFalse({r["id"]: r for r in config["rules"]}["combat"]["implemented"])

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
            {"width": 5, "height": 5, "organisms": [org], "rules": {"combat": True}},
            {"width": 5, "height": 5, "organisms": [org], "food_probability": 2},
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
                modified = response.headers["Last-Modified"]
            with self.client.get(path, headers={"If-Modified-Since": modified}) as response:
                self.assertEqual(response.status_code, 200)


if __name__ == "__main__":
    unittest.main()
