"""Punto de entrada: une el backend (API) con el frontend (página web).

Vercel busca la variable `app` en este archivo, por eso está en la raíz.
"""
import os

from flask import Flask, send_from_directory

from backend.api import api

FRONTEND_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "frontend")

app = Flask(__name__, static_folder=None)
app.config["MAX_CONTENT_LENGTH"] = 256 * 1024
app.register_blueprint(api)


@app.get("/", defaults={"filename": "index.html"})
@app.get("/<path:filename>")
def frontend_file(filename):
    # Vercel pone la misma fecha a todos los archivos, así que Flask no puede saber
    # si uno ha cambiado: se envía siempre entero para no dejar versiones viejas.
    return send_from_directory(FRONTEND_DIR, filename, conditional=False, etag=False)


if __name__ == "__main__":
    app.run(port=5000)
