import random
import unittest

from app import app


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
            self.assertEqual(data["frames"][-1]["phase"], "moves")

            before = {o["id"]: o for o in body["organisms"]}
            after = {o["id"]: o for o in data["organisms"]}
            self.assertEqual(before.keys(), after.keys())
            self.assertEqual(len({(o["row"], o["col"]) for o in after.values()}), len(after))
            blocked = {c["organism"] for c in data["frames"][-1]["cells"] if c["state"] == "BLOCKED"}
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
            moves = data["frames"][-1]["events"]["moves"]
            self.assertEqual({m["organism"] for m in moves}, before.keys() - blocked)
            for move in moves:
                self.assertEqual((move["from"]["row"], move["from"]["col"]), before[move["organism"]])
                self.assertEqual((move["to"]["row"], move["to"]["col"]), after[move["organism"]])

    def test_invalid_bodies_return_400(self):
        org = {"id": 0, "row": 0, "col": 0}
        for body in (
            None, [], {}, {"width": 5, "height": 5, "organisms": []},
            {"width": 999, "height": 5, "organisms": [org]},
            {"width": 5, "height": 5, "organisms": [{"id": 0, "row": 5, "col": 0}]},
            {"width": 5, "height": 5, "organisms": [org, {"id": 1, "row": 0, "col": 0}]},
            {"width": 5, "height": 5, "organisms": [org, {"id": 0, "row": 1, "col": 0}]},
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
