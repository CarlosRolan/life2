"""Punto de entrada: une el backend (API) con el frontend (página web).

Vercel busca la variable `app` en este archivo, por eso está en la raíz.
"""
import hashlib
import os
import re

from flask import Flask, send_from_directory

from backend.api import api

FRONTEND_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "frontend")

app = Flask(__name__, static_folder=None)
app.config["MAX_CONTENT_LENGTH"] = 256 * 1024
app.register_blueprint(api)


def _frontend_version():
    """Cambia cuando cambia cualquier archivo de la página."""
    digest = hashlib.sha256()
    for name in sorted(os.listdir(FRONTEND_DIR)):
        path = os.path.join(FRONTEND_DIR, name)
        if os.path.isfile(path):
            with open(path, "rb") as file:
                digest.update(file.read())
    return digest.hexdigest()[:12]


@app.get("/")
def index():
    # La versión en la dirección impide que un navegador mezcle la página nueva
    # con el código o los estilos viejos que tenga guardados.
    with open(os.path.join(FRONTEND_DIR, "index.html"), encoding="utf-8") as file:
        html = re.sub(r'"(/[\w-]+\.(?:js|css))"', rf'"\1?v={_frontend_version()}"', file.read())
    return html, {"Cache-Control": "no-store"}


@app.get("/<path:filename>")
def frontend_file(filename):
    response = send_from_directory(FRONTEND_DIR, filename, conditional=False, etag=False)
    # Vercel pone la misma fecha a todos los archivos. Con ella, el navegador creería
    # que no han cambiado y seguiría usando los viejos.
    del response.headers["Last-Modified"]
    response.headers["Cache-Control"] = "no-store"
    return response


if __name__ == "__main__":
    app.run(port=5000)
