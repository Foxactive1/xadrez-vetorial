"""Desliga a thread de background antes de importar o servidor.

Em producao (Gunicorn/Render) o cleanup_loop inicia no import de
server.py; nos testes ele interferiria nos relogios/salas manipulados
pela suite. O teste do P1 sobe subprocessos proprios para provar o
comportamento de producao.
"""
import os

os.environ.setdefault("XV_BACKGROUND_TASKS", "0")
