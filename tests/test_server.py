"""Testes do servidor autoritativo e da fiação cliente/servidor."""
import re
import sys
import time
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import server  # noqa: E402


@pytest.fixture()
def client():
    server.rooms.clear()
    return server.app.test_client()


@pytest.fixture()
def sockets():
    server.rooms.clear()
    a = server.socketio.test_client(server.app)
    b = server.socketio.test_client(server.app)
    yield a, b
    for sock in (a, b):
        if sock.is_connected():
            sock.disconnect()


def room_of(a, b, tc=None):
    res_a = a.emit("create_game", {"name": "A", "color": "w", "time_control": tc}, callback=True)
    assert res_a["ok"], res_a
    code = res_a["roomCode"]
    res_b = b.emit("join_game", {"room_code": code, "name": "B"}, callback=True)
    assert res_b["ok"] and res_b["color"] == "b", res_b
    return code, res_a, res_b


def states(sock):
    return [p["args"][0] for p in sock.get_received() if p["name"] == "room_state"]


def test_http_serve_index_e_core(client):
    assert client.get("/").status_code == 200
    assert b"Xadrez Vetorial" in client.get("/").data
    assert client.get("/index.html").status_code == 200
    for asset in ("/core/controller.js", "/core/chess-core.js", "/core/board-ui.js"):
        assert client.get(asset).status_code == 200, asset
    assert client.get("/health").get_json()["status"] == "ok"
    # não vaza código do servidor nem testes
    assert client.get("/server.py").status_code == 404
    assert client.get("/tests/test_server.py").status_code == 404


def test_motor_servidor_lances_e_roque():
    pos = server.ChessPosition()
    for uci in ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "f8c5"]:
        move = pos.find_move_by_uci(uci)
        assert move, uci
        pos.make_move(move)
    castle = pos.find_move_by_uci("e1g1")
    assert castle and pos.make_move(castle)["san"] == "O-O"
    assert pos.find_move_by_uci("e7e5") is None  # vez das pretas, peão já saiu


def test_online_dois_lados_lance_e_historico(sockets):
    a, b = sockets
    code, _, _ = room_of(a, b)
    assert a.emit("play_move", {"room_code": code, "uci": "e2e4"}, callback=True)["ok"]
    # fora da vez / ilegal rejeitados
    assert not a.emit("play_move", {"room_code": code, "uci": "d2d4"}, callback=True)["ok"]
    assert not b.emit("play_move", {"room_code": code, "uci": "e7e9"}, callback=True)["ok"]
    assert b.emit("play_move", {"room_code": code, "uci": "e7e5"}, callback=True)["ok"]
    last = states(b)[-1]
    assert last["turn"] == "w"
    assert [h["san"] for h in last["history"]] == ["e4", "e5"]
    assert all(h["fen"] for h in last["history"]) and last["initialFen"]


def test_online_empate_desistir_revanche_sair(sockets):
    a, b = sockets
    code, _, _ = room_of(a, b)
    assert a.emit("offer_draw", {"room_code": code}, callback=True)["ok"]
    assert states(b)[-1]["drawOffer"] == "w"
    assert b.emit("decline_draw", {"room_code": code}, callback=True)["ok"]
    assert a.emit("offer_draw", {"room_code": code}, callback=True)["ok"]
    assert b.emit("accept_draw", {"room_code": code}, callback=True)["ok"]
    assert states(a)[-1]["result"]["status"] == "draw"
    # revanche só com os dois, e troca as cores
    assert a.emit("request_rematch", {"room_code": code}, callback=True)["waiting"]
    assert not b.emit("request_rematch", {"room_code": code}, callback=True)["waiting"]
    last_a = states(a)[-1]
    assert last_a["result"] is None and last_a["history"] == []
    assert last_a["yourColor"] == "b"  # cores trocadas
    # agora B (brancas) desiste
    assert b.emit("resign", {"room_code": code}, callback=True)["ok"]
    assert states(a)[-1]["result"] == {"status": "won", "winner": "b", "reason": "resign"}


def test_online_sair_conta_como_desistencia(sockets):
    a, b = sockets
    code, _, _ = room_of(a, b)
    assert a.emit("leave_game", {"room_code": code}, callback=True)["ok"]
    assert states(b)[-1]["result"]["winner"] == "b"


def test_online_reconexao_com_token(sockets):
    a, b = sockets
    code, res_a, _ = room_of(a, b)
    a.disconnect()
    a2 = server.socketio.test_client(server.app)
    try:
        res = a2.emit("join_game", {"room_code": code, "token": res_a["token"]}, callback=True)
        assert res["ok"] and res["color"] == "w"
    finally:
        a2.disconnect()


def test_online_relogio_bandeira(sockets):
    a, b = sockets
    code, _, _ = room_of(a, b, tc={"initial": 60, "increment": 0})
    room = server.rooms[code]
    room.clocks["w"] = 0.01
    room.turn_started_at = time.time() - 5
    res = a.emit("play_move", {"room_code": code, "uci": "e2e4"}, callback=True)
    assert not res["ok"] and res["code"] == "TIMEOUT"
    assert room.result["winner"] == "b"


def test_fiacao_ui_ids_e_eventos():
    index = (ROOT / "index.html").read_text(encoding="utf-8")
    controller = (ROOT / "core/controller.js").read_text(encoding="utf-8")
    ids_html = set(re.findall(r'id="([^"]+)"', index))
    ids_used = set(re.findall(r"getElementById\('([^']+)'\)", controller))
    assert ids_used <= ids_html, f"IDs sem elemento: {ids_used - ids_html}"
    assert "./core/controller.js" in index
    # todo evento que o servidor escuta tem botão/emissão no cliente
    server_src = (ROOT / "server.py").read_text(encoding="utf-8")
    events = set(re.findall(r'@socketio\.on\("([^"]+)"\)', server_src)) - {"connect", "disconnect"}
    for event in events:
        assert f"'{event}'" in controller, f"cliente nunca emite {event}"
    # controles antes mortos agora têm fiação
    for needle in ("only-errors", "btn-analyze", "cancel-premove", "btn-online-resign",
                   "btn-online-rematch", "btn-online-leave", "pointerdown"):
        assert needle in controller, needle


def test_vercelignore_exclui_servidor_do_deploy_estatico():
    entries = [
        line.strip()
        for line in (ROOT / ".vercelignore").read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.strip().startswith("#")
    ]
    # fora do site estatico (o Flask continua no repo p/ rodar fora da Vercel)
    for expected in ("server.py", "requirements.txt", "tests/"):
        assert expected in entries, expected
    # front continua publicado
    for front in ("index.html", "core/", "core/controller.js"):
        assert front not in entries, front
    assert (ROOT / "server.py").exists()


def _run_server_snippet(code, env_extra):
    import os
    import subprocess

    env = {**os.environ, **env_extra}
    env.pop("XV_BACKGROUND_TASKS", None)
    env.update(env_extra)
    proc = subprocess.run(
        [sys.executable, "-c", code], cwd=ROOT, env=env,
        capture_output=True, text=True, timeout=60,
    )
    assert proc.returncode == 0, proc.stderr
    return proc.stdout.strip()


def test_background_tasks_inicia_no_import_gunicorn_e_idempotente():
    # Simula o Gunicorn/Render: importa server:app sem rodar __main__.
    out = _run_server_snippet(
        "import threading, server\n"
        "names = [t.name for t in threading.enumerate() if t.is_alive()]\n"
        "assert names.count('room-tick') == 1, names\n"
        "t1 = server.start_background_tasks()\n"
        "t2 = server.start_background_tasks()\n"
        "assert t1 is t2 and t1.is_alive()\n"
        "names = [t.name for t in threading.enumerate() if t.is_alive()]\n"
        "assert names.count('room-tick') == 1, names\n"
        "print('ok')\n",
        {},
    )
    assert out == "ok"


def test_background_tasks_desligavel_por_env_para_testes():
    out = _run_server_snippet(
        "import threading, server\n"
        "names = [t.name for t in threading.enumerate() if t.is_alive()]\n"
        "assert 'room-tick' not in names, names\n"
        "t = server.start_background_tasks()\n"
        "assert t.is_alive() and server.start_background_tasks() is t\n"
        "print('ok')\n",
        {"XV_BACKGROUND_TASKS": "0"},
    )
    assert out == "ok"
