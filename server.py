"""Servidor autoritativo — Xadrez Vetorial 9.1 (online)."""

from __future__ import annotations

import os
import secrets
import threading
import time
from pathlib import Path
from typing import Any

from flask import Flask, abort, jsonify, request, send_from_directory
from flask_socketio import SocketIO, join_room, leave_room

BASE_DIR = Path(__file__).resolve().parent

# ---------- Config ----------
ROOM_TTL_SECONDS = int(os.environ.get("ROOM_TTL_SECONDS", "7200"))
DISCONNECT_GRACE_SECONDS = int(os.environ.get("DISCONNECT_GRACE_SECONDS", "60"))
TICK_INTERVAL_SECONDS = float(os.environ.get("TICK_INTERVAL_SECONDS", "1.0"))
DRAW_OFFER_TIMEOUT_SECONDS = int(os.environ.get("DRAW_OFFER_TIMEOUT_SECONDS", "30"))
REMATCH_TIMEOUT_SECONDS = int(os.environ.get("REMATCH_TIMEOUT_SECONDS", "30"))
RATE_LIMIT_WINDOW_SECONDS = float(os.environ.get("RATE_LIMIT_WINDOW_SECONDS", "1.0"))
RATE_LIMIT_MAX_EVENTS = int(os.environ.get("RATE_LIMIT_MAX_EVENTS", "30"))
MAX_ROOMS_PER_SOCKET = int(os.environ.get("MAX_ROOMS_PER_SOCKET", "3"))
_cors_env = os.environ.get("CORS_ORIGINS", "").strip()
CORS_ORIGINS = [o.strip() for o in _cors_env.split(",") if o.strip()] or None

CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
FILES = "abcdefgh"
START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
ALLOWED_ASSET_FILES = {"manifest.webmanifest", "service-worker.js", "index.html"}
ALLOWED_ASSET_DIRS = ("assets/", "css/", "js/", "core/")

app = Flask(__name__, static_folder=None)
app.config["SECRET_KEY"] = os.environ.get("SECRET_KEY", secrets.token_hex(32))
app.config["MAX_CONTENT_LENGTH"] = 16 * 1024
socketio = SocketIO(app, cors_allowed_origins=CORS_ORIGINS, async_mode="threading")

rooms: dict[str, "Room"] = {}
rooms_lock = threading.RLock()
_rate: dict[str, list[float]] = {}
_rate_lock = threading.Lock()


# ============================================================
# MOTOR DE XADREZ (validação autoritativa)
# ============================================================

class ChessPosition:
    def __init__(self, fen: str = START_FEN):
        self.load_fen(fen)

    def load_fen(self, fen: str) -> None:
        parts = (fen or START_FEN).strip().split()
        rows = parts[0].split("/") if parts else []
        if len(rows) != 8:
            parts = START_FEN.split()
            rows = parts[0].split("/")
        self.board: list[list[str | None]] = [[None] * 8 for _ in range(8)]
        for r in range(8):
            c = 0
            for ch in rows[r]:
                if ch.isdigit():
                    c += int(ch)
                elif c < 8:
                    color = "w" if ch.isupper() else "b"
                    self.board[r][c] = color + ch.upper()
                    c += 1
        self.turn = parts[1] if len(parts) > 1 and parts[1] in ("w", "b") else "w"
        self.castling = parts[2] if len(parts) > 2 else "-"
        self.ep: tuple[int, int] | None = None
        if len(parts) > 3 and parts[3] != "-":
            try:
                self.ep = self.sq_to_rc(parts[3])
            except (ValueError, IndexError):
                self.ep = None
        try:
            self.halfmove = max(0, int(parts[4])) if len(parts) > 4 else 0
        except ValueError:
            self.halfmove = 0
        try:
            self.fullmove = max(1, int(parts[5])) if len(parts) > 5 else 1
        except ValueError:
            self.fullmove = 1

    def to_fen(self) -> str:
        rows = []
        for r in range(8):
            empty = 0
            s = ""
            for c in range(8):
                p = self.board[r][c]
                if not p:
                    empty += 1
                else:
                    if empty:
                        s += str(empty)
                        empty = 0
                    s += p[1] if p[0] == "w" else p[1].lower()
            if empty:
                s += str(empty)
            rows.append(s)
        ep = self.rc_to_sq(*self.ep) if self.ep else "-"
        return f"{'/'.join(rows)} {self.turn} {self.castling or '-'} {ep} {self.halfmove} {self.fullmove}"

    @staticmethod
    def sq_to_rc(sq: str) -> tuple[int, int]:
        if len(sq) < 2 or sq[0] not in FILES or sq[1] not in "12345678":
            raise ValueError(f"Casa inválida: {sq}")
        return (8 - int(sq[1]), FILES.index(sq[0]))

    @staticmethod
    def rc_to_sq(r: int, c: int) -> str:
        return FILES[c] + str(8 - r)

    def clone(self) -> "ChessPosition":
        return ChessPosition(self.to_fen())

    def find_king(self, color: str) -> tuple[int, int] | None:
        for r in range(8):
            for c in range(8):
                if self.board[r][c] == color + "K":
                    return (r, c)
        return None

    def is_attacked(self, tr: int, tc: int, by: str) -> bool:
        pr = tr + 1 if by == "w" else tr - 1
        if 0 <= pr < 8:
            if tc - 1 >= 0 and self.board[pr][tc - 1] == by + "P":
                return True
            if tc + 1 < 8 and self.board[pr][tc + 1] == by + "P":
                return True
        for dr, dc in ((-2, -1), (-2, 1), (-1, -2), (-1, 2), (1, -2), (1, 2), (2, -1), (2, 1)):
            nr, nc = tr + dr, tc + dc
            if 0 <= nr < 8 and 0 <= nc < 8 and self.board[nr][nc] == by + "N":
                return True
        for dr in (-1, 0, 1):
            for dc in (-1, 0, 1):
                if dr == 0 and dc == 0:
                    continue
                nr, nc = tr + dr, tc + dc
                if 0 <= nr < 8 and 0 <= nc < 8 and self.board[nr][nc] == by + "K":
                    return True
        for dr, dc in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            nr, nc = tr + dr, tc + dc
            while 0 <= nr < 8 and 0 <= nc < 8:
                p = self.board[nr][nc]
                if p:
                    if p == by + "R" or p == by + "Q":
                        return True
                    break
                nr += dr
                nc += dc
        for dr, dc in ((-1, -1), (-1, 1), (1, -1), (1, 1)):
            nr, nc = tr + dr, tc + dc
            while 0 <= nr < 8 and 0 <= nc < 8:
                p = self.board[nr][nc]
                if p:
                    if p == by + "B" or p == by + "Q":
                        return True
                    break
                nr += dr
                nc += dc
        return False

    def in_check(self, color: str) -> bool:
        k = self.find_king(color)
        return k is not None and self.is_attacked(k[0], k[1], "b" if color == "w" else "w")

    def pseudo_moves(self, color: str | None = None) -> list[dict]:
        if color is None:
            color = self.turn
        opp = "b" if color == "w" else "w"
        moves: list[dict] = []
        for r in range(8):
            for c in range(8):
                p = self.board[r][c]
                if not p or p[0] != color:
                    continue
                t = p[1]
                if t == "P":
                    d = -1 if color == "w" else 1
                    sr = 6 if color == "w" else 1
                    pr = 0 if color == "w" else 7
                    nr = r + d
                    if 0 <= nr < 8:
                        if not self.board[nr][c]:
                            if nr == pr:
                                for x in "QRBN":
                                    moves.append({"from": (r, c), "to": (nr, c), "piece": p, "promo": x})
                            else:
                                moves.append({"from": (r, c), "to": (nr, c), "piece": p})
                                if r == sr and not self.board[r + d * 2][c]:
                                    moves.append({"from": (r, c), "to": (r + d * 2, c), "piece": p, "dbl": True})
                        for dc in (-1, 1):
                            nc = c + dc
                            if 0 <= nc < 8:
                                tg = self.board[nr][nc]
                                if tg and tg[0] == opp and tg[1] != "K":
                                    if nr == pr:
                                        for x in "QRBN":
                                            moves.append({"from": (r, c), "to": (nr, nc), "piece": p, "cap": tg, "promo": x})
                                    else:
                                        moves.append({"from": (r, c), "to": (nr, nc), "piece": p, "cap": tg})
                                elif self.ep and self.ep == (nr, nc):
                                    moves.append({"from": (r, c), "to": (nr, nc), "piece": p, "cap": opp + "P", "ep": True})
                elif t == "N":
                    for dr, dc in ((-2, -1), (-2, 1), (-1, -2), (-1, 2), (1, -2), (1, 2), (2, -1), (2, 1)):
                        nr, nc = r + dr, c + dc
                        if 0 <= nr < 8 and 0 <= nc < 8:
                            tg = self.board[nr][nc]
                            if not tg or (tg[0] == opp and tg[1] != "K"):
                                moves.append({"from": (r, c), "to": (nr, nc), "piece": p, "cap": tg})
                elif t in ("B", "R", "Q"):
                    dirs: list[tuple[int, int]] = []
                    if t != "R":
                        dirs += [(-1, -1), (-1, 1), (1, -1), (1, 1)]
                    if t != "B":
                        dirs += [(-1, 0), (1, 0), (0, -1), (0, 1)]
                    for dr, dc in dirs:
                        nr, nc = r + dr, c + dc
                        while 0 <= nr < 8 and 0 <= nc < 8:
                            tg = self.board[nr][nc]
                            if not tg:
                                moves.append({"from": (r, c), "to": (nr, nc), "piece": p})
                            else:
                                if tg[0] == opp and tg[1] != "K":
                                    moves.append({"from": (r, c), "to": (nr, nc), "piece": p, "cap": tg})
                                break
                            nr += dr
                            nc += dc
                elif t == "K":
                    for dr in (-1, 0, 1):
                        for dc in (-1, 0, 1):
                            if dr == 0 and dc == 0:
                                continue
                            nr, nc = r + dr, c + dc
                            if 0 <= nr < 8 and 0 <= nc < 8:
                                tg = self.board[nr][nc]
                                if not tg or (tg[0] == opp and tg[1] != "K"):
                                    moves.append({"from": (r, c), "to": (nr, nc), "piece": p, "cap": tg})
                    home = 7 if color == "w" else 0
                    if r == home and c == 4 and not self.is_attacked(r, c, opp):
                        for cr in ("KQ" if color == "w" else "kq"):
                            if cr not in self.castling:
                                continue
                            ks = cr.upper() == "K"
                            rf = 7 if ks else 0
                            if self.board[r][rf] != color + "R":
                                continue
                            kt = 6 if ks else 2
                            empty = [5, 6] if ks else [1, 2, 3]
                            if any(self.board[r][f] for f in empty if f != rf):
                                continue
                            path = [5, 6] if ks else [3, 2]
                            old = self.board[r][4]
                            self.board[r][4] = None
                            ok = not any(self.is_attacked(r, f, opp) for f in path)
                            self.board[r][4] = old
                            if ok:
                                moves.append({"from": (r, 4), "to": (r, kt), "piece": p, "castle": cr})
        return moves

    def legal_moves(self, color: str | None = None) -> list[dict]:
        if color is None:
            color = self.turn
        out: list[dict] = []
        for m in self.pseudo_moves(color):
            c = self.clone()
            c.apply_move_raw(m)
            if not c.in_check(color):
                out.append(m)
        return out

    def apply_move_raw(self, m: dict) -> None:
        fr, fc = m["from"]
        tr, tc = m["to"]
        p = self.board[fr][fc]
        assert p is not None
        self.board[fr][fc] = None
        if m.get("ep"):
            self.board[fr][tc] = None
        if m.get("castle"):
            ks = m["castle"].upper() == "K"
            rf = 7 if ks else 0
            rt = 5 if ks else 3
            self.board[fr][rf] = None
            self.board[fr][rt] = p[0] + "R"
        self.board[tr][tc] = (p[0] + m["promo"]) if m.get("promo") else p

        def strip(ch: str) -> None:
            self.castling = "".join(x for x in self.castling if x != ch)

        if p[1] == "K":
            if p[0] == "w":
                strip("K")
                strip("Q")
            else:
                strip("k")
                strip("q")
        if p[1] == "R":
            if fr == 7 and fc == 0:
                strip("Q")
            elif fr == 7 and fc == 7:
                strip("K")
            elif fr == 0 and fc == 0:
                strip("q")
            elif fr == 0 and fc == 7:
                strip("k")
        if m.get("cap") and m["cap"][1] == "R":
            if tr == 7 and tc == 0:
                strip("Q")
            elif tr == 7 and tc == 7:
                strip("K")
            elif tr == 0 and tc == 0:
                strip("q")
            elif tr == 0 and tc == 7:
                strip("k")
        if not self.castling:
            self.castling = "-"

        self.ep = ((fr + tr) // 2, fc) if m.get("dbl") else None
        self.turn = "b" if self.turn == "w" else "w"
        if p[1] == "P" or m.get("cap"):
            self.halfmove = 0
        else:
            self.halfmove += 1
        if self.turn == "w":
            self.fullmove += 1

    def _move_to_uci(self, m: dict) -> str:
        uci = self.rc_to_sq(*m["from"]) + self.rc_to_sq(*m["to"])
        if m.get("promo"):
            uci += m["promo"].lower()
        return uci

    def _compute_san(self, m: dict) -> str:
        if m.get("castle"):
            return "O-O" if m["castle"].upper() == "K" else "O-O-O"
        piece = m["piece"][1]
        san = piece if piece != "P" else ""
        if piece != "P":
            same = [
                x for x in self.legal_moves()
                if x["piece"] == m["piece"] and x["to"] == m["to"] and x["from"] != m["from"]
            ]
            if same:
                if not any(x["from"][1] == m["from"][1] for x in same):
                    san += FILES[m["from"][1]]
                elif not any(x["from"][0] == m["from"][0] for x in same):
                    san += str(8 - m["from"][0])
                else:
                    san += self.rc_to_sq(*m["from"])
        if m.get("cap"):
            if piece == "P":
                san += FILES[m["from"][1]]
            san += "x"
        san += self.rc_to_sq(*m["to"])
        if m.get("promo"):
            san += "=" + m["promo"]
        return san

    def make_move(self, m: dict) -> dict:
        prev_fen = self.to_fen()
        san = self._compute_san(m)
        self.apply_move_raw(m)
        probe = self.clone()
        chk = probe.in_check(probe.turn)
        if not probe.legal_moves(probe.turn):
            san += "#" if chk else ""
        elif chk:
            san += "+"
        return {
            "uci": self._move_to_uci(m),
            "san": san,
            "fen": self.to_fen(),
            "prevFen": prev_fen,
        }

    def find_move_by_uci(self, uci: Any) -> dict | None:
        if not isinstance(uci, str) or len(uci) < 4:
            return None
        uci = uci.strip().lower()
        try:
            fr = self.sq_to_rc(uci[:2])
            to = self.sq_to_rc(uci[2:4])
        except (ValueError, IndexError):
            return None
        promo = uci[4].upper() if len(uci) >= 5 else None
        for m in self.legal_moves():
            if m["from"] == fr and m["to"] == to:
                if promo:
                    if m.get("promo") == promo:
                        return m
                elif not m.get("promo"):
                    return m
        return None

    def status(self) -> dict[str, Any]:
        lm = self.legal_moves()
        chk = self.in_check(self.turn)
        if not lm:
            if chk:
                return {"state": "mate", "winner": "b" if self.turn == "w" else "w"}
            return {"state": "stale"}
        if self.halfmove >= 100:
            return {"state": "draw", "reason": "50-move"}
        pieces = [(p, (r + c) % 2) for r, row in enumerate(self.board) for c, p in enumerate(row) if p and p[1] != "K"]
        if not pieces or (len(pieces) == 1 and pieces[0][0][1] in "BN") or (
            len(pieces) == 2 and all(x[0][1] == "B" for x in pieces)
            and pieces[0][0][0] != pieces[1][0][0] and pieces[0][1] == pieces[1][1]
        ):
            return {"state": "draw", "reason": "insufficient-material"}
        return {"state": "check" if chk else "playing"}


# ============================================================
# SALA / JOGADORES
# ============================================================

class Room:
    def __init__(self, code: str, time_control: dict | None):
        self.code = code
        self.position = ChessPosition()
        self.history: list[dict] = []
        self.players: dict[str, dict | None] = {"w": None, "b": None}
        self.time_control = time_control
        self.clocks: dict[str, float] | None = None
        self.turn_started_at: float | None = None
        self.result: dict | None = None
        self.rematch: dict[str, Any] = {}
        self.draw_offer: str | None = None
        self.draw_offer_at: float | None = None
        self.created_at = time.time()
        self.last_activity = time.time()
        if time_control:
            self.clocks = {"w": float(time_control["initial"]), "b": float(time_control["initial"])}


# ---------- Helpers ----------

def sanitize_name(value: Any, fallback: str) -> str:
    if not isinstance(value, str):
        return fallback
    clean = " ".join(value.strip().split())[:24]
    return clean or fallback


def validate_room_code(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    return value.strip().upper()[:12]


def parse_time_control(value: Any) -> dict | None:
    if not isinstance(value, dict):
        return None
    try:
        initial = int(value.get("initial", 0))
        increment = int(value.get("increment", 0))
    except (TypeError, ValueError):
        return None
    if initial <= 0 or initial > 7200 or increment < 0 or increment > 600:
        return None
    return {"initial": initial, "increment": increment}


def generate_room_code() -> str:
    for _ in range(50):
        code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(6))
        if code not in rooms:
            return code
    raise RuntimeError("Não foi possível gerar código único.")


def rate_limit_ok(sid: str) -> bool:
    if not sid:
        return False
    now = time.monotonic()
    with _rate_lock:
        events = [t for t in _rate.get(sid, []) if now - t < RATE_LIMIT_WINDOW_SECONDS]
        if len(events) >= RATE_LIMIT_MAX_EVENTS:
            _rate[sid] = events
            return False
        events.append(now)
        _rate[sid] = events
        return True


def error(message: str, code: str) -> dict[str, Any]:
    return {"ok": False, "error": message, "code": code}


def find_color_by_sid(room: Room, sid: str) -> str | None:
    for color, player in room.players.items():
        if player and player.get("sid") == sid:
            return color
    return None


def rooms_for_socket(sid: str) -> list[str]:
    with rooms_lock:
        return [
            code for code, room in rooms.items()
            if any(p and p.get("sid") == sid for p in room.players.values())
        ]


def both_connected(room: Room) -> bool:
    return all(room.players.get(c) and room.players[c].get("connected") for c in ("w", "b"))


def current_clocks(room: Room) -> dict[str, float] | None:
    if not room.clocks:
        return None
    now = time.time()
    snap = dict(room.clocks)
    if room.turn_started_at and not room.result:
        cur = room.position.turn
        if cur in snap:
            elapsed = now - room.turn_started_at
            snap[cur] = max(0.0, snap[cur] - elapsed)
    return {k: round(v, 2) for k, v in snap.items()}


def public_player(player: dict | None) -> dict | None:
    if not player:
        return None
    return {"name": player["name"], "connected": player["connected"]}


def state_for(room: Room, color: str) -> dict[str, Any]:
    last = room.history[-1] if room.history else None
    return {
        "roomCode": room.code,
        "fen": room.position.to_fen(),
        "turn": room.position.turn,
        "yourColor": color,
        "players": {
            "w": public_player(room.players.get("w")),
            "b": public_player(room.players.get("b")),
        },
        "history": [{"uci": h["uci"], "san": h["san"], "fen": h.get("fen"), "prevFen": h.get("prevFen")} for h in room.history],
        "initialFen": room.history[0].get("prevFen") if room.history else room.position.to_fen(),
        "lastMove": last["uci"] if last else None,
        "lastSan": last["san"] if last else None,
        "result": room.result,
        "status": "playing" if both_connected(room) else "waiting",
        "clocks": current_clocks(room),
        "timeControl": room.time_control,
        "drawOffer": room.draw_offer,
        "rematch": room.rematch,
        "serverTime": time.time(),
    }


def collect_room_payloads(room: Room) -> list[tuple[str, dict]]:
    out: list[tuple[str, dict]] = []
    for color in ("w", "b"):
        p = room.players.get(color)
        if p and p.get("sid") and p.get("connected"):
            out.append((p["sid"], state_for(room, color)))
    return out


def emit_payloads(payloads: list[tuple[str, dict]]) -> None:
    for sid, payload in payloads:
        try:
            socketio.emit("room_state", payload, to=sid)
        except Exception:
            pass


def emit_room_state(room: Room) -> None:
    """Deve ser chamado fora de rooms_lock."""
    with rooms_lock:
        payloads = collect_room_payloads(room)
    emit_payloads(payloads)


# ---------- Ciclo de vida ----------

def cleanup_expired_rooms() -> None:
    now = time.time()
    expired: list[str] = []
    for code, room in rooms.items():
        if room.last_activity < now - ROOM_TTL_SECONDS:
            expired.append(code)
            continue
        if room.result and room.last_activity < now - ROOM_TTL_SECONDS / 4:
            expired.append(code)
    for code in expired:
        rooms.pop(code, None)


def tick_room(room: Room) -> bool:
    now = time.time()
    changed = False

    if room.draw_offer_at and now - room.draw_offer_at > DRAW_OFFER_TIMEOUT_SECONDS:
        room.draw_offer = None
        room.draw_offer_at = None
        changed = True

    if room.rematch.get("started_at") and now - room.rematch["started_at"] > REMATCH_TIMEOUT_SECONDS:
        room.rematch = {}
        changed = True

    if room.result:
        return changed

    for color in ("w", "b"):
        p = room.players.get(color)
        if not p or p.get("connected") or not p.get("disconnected_at"):
            continue
        if now - p["disconnected_at"] <= DISCONNECT_GRACE_SECONDS:
            continue
        opp = "b" if color == "w" else "w"
        opp_p = room.players.get(opp)
        if not opp_p or not opp_p.get("connected"):
            continue
        room.result = {"status": "won", "winner": opp, "reason": "forfeit"}
        room.turn_started_at = None
        room.draw_offer = None
        room.draw_offer_at = None
        return True

    if room.clocks and room.turn_started_at:
        cur = room.position.turn
        opp = "b" if cur == "w" else "w"
        elapsed = now - room.turn_started_at
        if room.clocks[cur] - elapsed <= 0:
            opp_p = room.players.get(opp)
            if opp_p and opp_p.get("connected"):
                room.clocks[cur] = 0.0
                room.result = {"status": "won", "winner": opp, "reason": "timeout"}
                room.turn_started_at = None
                return True
        changed = True

    return changed


def cleanup_loop() -> None:
    while True:
        time.sleep(TICK_INTERVAL_SECONDS)
        try:
            pending_payloads: list[tuple[str, dict]] = []
            with rooms_lock:
                cleanup_expired_rooms()
                for room in list(rooms.values()):
                    if tick_room(room):
                        pending_payloads.extend(collect_room_payloads(room))
            emit_payloads(pending_payloads)
        except Exception:
            pass


_background_lock = threading.Lock()
_background_thread: threading.Thread | None = None


def start_background_tasks() -> threading.Thread:
    """Inicia o cleanup_loop uma unica vez (idempotente).

    Precisa rodar tambem quando o modulo e importado (Gunicorn/Render
    usa ``server:app`` e nunca executa o bloco ``__main__``); sem isso
    nao ha timeout de relogio, forfeit por desconexao, expiracao de
    empate/revanche nem limpeza de salas em producao.
    """
    global _background_thread
    with _background_lock:
        if _background_thread is not None and _background_thread.is_alive():
            return _background_thread
        _background_thread = threading.Thread(
            target=cleanup_loop, daemon=True, name="room-tick"
        )
        _background_thread.start()
        return _background_thread


# ============================================================
# HTTP
# ============================================================

@app.get("/")
def index():
    return send_from_directory(BASE_DIR, "index.html")


@app.get("/health")
def health():
    with rooms_lock:
        cleanup_expired_rooms()
        return jsonify({"status": "ok", "activeRooms": len(rooms)})


@app.get("/<path:asset_path>")
def static_assets(asset_path: str):
    if ".." in Path(asset_path).parts:
        abort(404)
    target = (BASE_DIR / asset_path).resolve()
    if not target.is_relative_to(BASE_DIR) or not target.is_file():
        abort(404)
    if asset_path in ALLOWED_ASSET_FILES or asset_path.startswith(ALLOWED_ASSET_DIRS):
        return send_from_directory(BASE_DIR, asset_path)
    abort(404)


# ============================================================
# SOCKET.IO
# ============================================================

@socketio.on("connect")
def on_connect(auth=None):
    if CORS_ORIGINS is not None:
        origin = request.headers.get("Origin")
        if origin and origin not in CORS_ORIGINS:
            return False
    return True


@socketio.on("disconnect")
def on_disconnect():
    sid = request.sid
    payloads: list[tuple[str, dict]] = []
    with rooms_lock:
        for room in rooms.values():
            color = find_color_by_sid(room, sid)
            if color:
                p = room.players[color]
                p.update({"connected": False, "sid": None, "disconnected_at": time.time()})
                room.last_activity = time.time()
                payloads.extend(collect_room_payloads(room))
    emit_payloads(payloads)
    with _rate_lock:
        _rate.pop(sid, None)


@socketio.on("create_game")
def create_game(data: Any = None):
    if not rate_limit_ok(request.sid):
        return error("Muitas requisições.", "RATE_LIMITED")
    payload = data if isinstance(data, dict) else {}
    name = sanitize_name(payload.get("name"), "Jogador 1")
    time_control = parse_time_control(payload.get("time_control"))
    color_pref = payload.get("color") or "w"
    if color_pref not in ("w", "b"):
        color_pref = "w"

    with rooms_lock:
        cleanup_expired_rooms()
        active_for_sid = sum(
            1 for room in rooms.values()
            if any(p and p.get("sid") == request.sid for p in room.players.values())
        )
        if active_for_sid >= MAX_ROOMS_PER_SOCKET:
            return error("Limite de salas simultâneas atingido.", "TOO_MANY_ROOMS")
        code = generate_room_code()
        token = secrets.token_urlsafe(24)
        room = Room(code, time_control)
        room.players[color_pref] = {
            "name": name, "token": token, "sid": request.sid,
            "connected": True, "disconnected_at": None,
        }
        rooms[code] = room
        join_room(code)
        payloads = collect_room_payloads(room)
    emit_payloads(payloads)
    return {"ok": True, "roomCode": code, "token": token, "color": color_pref}


@socketio.on("join_game")
def join_game(data: Any = None):
    if not rate_limit_ok(request.sid):
        return error("Muitas requisições.", "RATE_LIMITED")
    payload = data if isinstance(data, dict) else {}
    code = validate_room_code(payload.get("room_code") or payload.get("roomCode"))
    token = payload.get("token")
    name = sanitize_name(payload.get("name"), "Jogador 2")

    with rooms_lock:
        cleanup_expired_rooms()
        room = rooms.get(code)
        if not room:
            return error("Sala não encontrada ou expirada.", "ROOM_NOT_FOUND")

        recon_color: str | None = None
        if isinstance(token, str) and token:
            for color, p in room.players.items():
                if p and secrets.compare_digest(p["token"], token):
                    recon_color = color
                    break

        if recon_color:
            color = recon_color
            p = room.players[color]
            old_sid = p.get("sid")
            p.update({"sid": request.sid, "connected": True, "disconnected_at": None})
            if isinstance(payload.get("name"), str) and payload["name"].strip():
                p["name"] = sanitize_name(payload["name"], p["name"])
            if old_sid and old_sid != request.sid:
                try:
                    leave_room(code, sid=old_sid)
                except Exception:
                    pass
        else:
            free = [c for c in ("w", "b") if room.players.get(c) is None]
            if not free:
                return error("Sala já possui dois jogadores.", "ROOM_FULL")
            color = free[0]
            token = secrets.token_urlsafe(24)
            room.players[color] = {
                "name": name, "token": token, "sid": request.sid,
                "connected": True, "disconnected_at": None,
            }

        room.last_activity = time.time()
        join_room(code)

        if room.clocks and not room.result and room.turn_started_at is None and both_connected(room):
            room.turn_started_at = time.time()

        payloads = collect_room_payloads(room)
    emit_payloads(payloads)
    return {"ok": True, "roomCode": code, "token": token, "color": color}


@socketio.on("play_move")
def play_move(data: Any = None):
    if not rate_limit_ok(request.sid):
        return error("Muitas requisições.", "RATE_LIMITED")
    payload = data if isinstance(data, dict) else {}
    code = validate_room_code(payload.get("room_code") or payload.get("roomCode"))
    uci = payload.get("uci")

    with rooms_lock:
        room = rooms.get(code)
        if not room:
            return error("Sala não encontrada.", "ROOM_NOT_FOUND")
        color = find_color_by_sid(room, request.sid)
        if not color:
            return error("Você não pertence a esta sala.", "NOT_A_PLAYER")
        if not both_connected(room):
            return error("Aguardando o segundo jogador.", "WAITING_OPPONENT")
        if room.result:
            return error("A partida já terminou.", "GAME_FINISHED")
        if room.position.turn != color:
            return error("Não é a sua vez.", "NOT_YOUR_TURN")

        m = room.position.find_move_by_uci(uci)
        if not m:
            return error("Lance ilegal.", "ILLEGAL_MOVE")

        now = time.time()
        if room.clocks and room.turn_started_at:
            elapsed = now - room.turn_started_at
            if room.clocks[color] - elapsed <= 0:
                room.clocks[color] = 0.0
                opp = "b" if color == "w" else "w"
                room.result = {"status": "won", "winner": opp, "reason": "timeout"}
                room.turn_started_at = None
                room.last_activity = now
                payloads = collect_room_payloads(room)
                emit_payloads(payloads)
                return error("Tempo esgotado.", "TIMEOUT")
            room.clocks[color] = max(0.0, room.clocks[color] - elapsed)
            if room.time_control and room.time_control.get("increment"):
                room.clocks[color] += room.time_control["increment"]

        entry = room.position.make_move(m)
        room.history.append(entry)
        room.draw_offer = None
        room.draw_offer_at = None

        st = room.position.status()
        if st["state"] == "mate":
            room.result = {"status": "won", "winner": st["winner"], "reason": "checkmate"}
            room.turn_started_at = None
        elif st["state"] == "stale":
            room.result = {"status": "draw", "winner": None, "reason": "stalemate"}
            room.turn_started_at = None
        elif st["state"] == "draw":
            room.result = {"status": "draw", "winner": None, "reason": st.get("reason", "draw")}
            room.turn_started_at = None
        else:
            room.turn_started_at = now

        room.last_activity = now
        payloads = collect_room_payloads(room)
    emit_payloads(payloads)
    return {"ok": True, "uci": entry["uci"], "san": entry["san"]}


@socketio.on("resign")
def resign(data: Any = None):
    if not rate_limit_ok(request.sid):
        return error("Muitas requisições.", "RATE_LIMITED")
    payload = data if isinstance(data, dict) else {}
    code = validate_room_code(payload.get("room_code") or payload.get("roomCode"))
    with rooms_lock:
        room = rooms.get(code)
        if not room:
            return error("Sala não encontrada.", "ROOM_NOT_FOUND")
        color = find_color_by_sid(room, request.sid)
        if not color:
            return error("Você não pertence a esta sala.", "NOT_A_PLAYER")
        if room.result:
            return {"ok": True}
        opp = "b" if color == "w" else "w"
        room.result = {"status": "won", "winner": opp, "reason": "resign"}
        room.turn_started_at = None
        room.last_activity = time.time()
        payloads = collect_room_payloads(room)
    emit_payloads(payloads)
    return {"ok": True}


@socketio.on("offer_draw")
def offer_draw(data: Any = None):
    if not rate_limit_ok(request.sid):
        return error("Muitas requisições.", "RATE_LIMITED")
    payload = data if isinstance(data, dict) else {}
    code = validate_room_code(payload.get("room_code") or payload.get("roomCode"))
    with rooms_lock:
        room = rooms.get(code)
        if not room:
            return error("Sala não encontrada.", "ROOM_NOT_FOUND")
        color = find_color_by_sid(room, request.sid)
        if not color:
            return error("Você não pertence a esta sala.", "NOT_A_PLAYER")
        if room.result:
            return error("A partida já terminou.", "GAME_FINISHED")
        room.draw_offer = color
        room.draw_offer_at = time.time()
        room.last_activity = time.time()
        payloads = collect_room_payloads(room)
    emit_payloads(payloads)
    return {"ok": True}


@socketio.on("accept_draw")
def accept_draw(data: Any = None):
    if not rate_limit_ok(request.sid):
        return error("Muitas requisições.", "RATE_LIMITED")
    payload = data if isinstance(data, dict) else {}
    code = validate_room_code(payload.get("room_code") or payload.get("roomCode"))
    with rooms_lock:
        room = rooms.get(code)
        if not room:
            return error("Sala não encontrada.", "ROOM_NOT_FOUND")
        color = find_color_by_sid(room, request.sid)
        if not color:
            return error("Você não pertence a esta sala.", "NOT_A_PLAYER")
        if room.result:
            return error("A partida já terminou.", "GAME_FINISHED")
        if room.draw_offer != ("b" if color == "w" else "w"):
            return error("Nenhuma oferta de empate para aceitar.", "NO_DRAW_OFFER")
        room.result = {"status": "draw", "winner": None, "reason": "agreement"}
        room.draw_offer = None
        room.draw_offer_at = None
        room.turn_started_at = None
        room.last_activity = time.time()
        payloads = collect_room_payloads(room)
    emit_payloads(payloads)
    return {"ok": True}


@socketio.on("decline_draw")
def decline_draw(data: Any = None):
    if not rate_limit_ok(request.sid):
        return error("Muitas requisições.", "RATE_LIMITED")
    payload = data if isinstance(data, dict) else {}
    code = validate_room_code(payload.get("room_code") or payload.get("roomCode"))
    with rooms_lock:
        room = rooms.get(code)
        if not room:
            return error("Sala não encontrada.", "ROOM_NOT_FOUND")
        color = find_color_by_sid(room, request.sid)
        if not color:
            return error("Você não pertence a esta sala.", "NOT_A_PLAYER")
        if room.draw_offer != ("b" if color == "w" else "w"):
            return error("Nenhuma oferta de empate para recusar.", "NO_DRAW_OFFER")
        room.draw_offer = None
        room.draw_offer_at = None
        room.last_activity = time.time()
        payloads = collect_room_payloads(room)
    emit_payloads(payloads)
    return {"ok": True}


@socketio.on("request_rematch")
def request_rematch(data: Any = None):
    if not rate_limit_ok(request.sid):
        return error("Muitas requisições.", "RATE_LIMITED")
    payload = data if isinstance(data, dict) else {}
    code = validate_room_code(payload.get("room_code") or payload.get("roomCode"))
    with rooms_lock:
        room = rooms.get(code)
        if not room:
            return error("Sala não encontrada.", "ROOM_NOT_FOUND")
        color = find_color_by_sid(room, request.sid)
        if not color:
            return error("Você não pertence a esta sala.", "NOT_A_PLAYER")
        if not room.result:
            return error("A partida ainda está em andamento.", "GAME_IN_PROGRESS")
        room.rematch[color] = True
        room.rematch.setdefault("started_at", time.time())
        both = bool(room.rematch.get("w")) and bool(room.rematch.get("b"))
        if both:
            room.players["w"], room.players["b"] = room.players["b"], room.players["w"]
            room.position = ChessPosition()
            room.history = []
            room.result = None
            room.rematch = {}
            room.draw_offer = None
            room.draw_offer_at = None
            if room.time_control:
                room.clocks = {
                    "w": float(room.time_control["initial"]),
                    "b": float(room.time_control["initial"]),
                }
            room.turn_started_at = time.time() if both_connected(room) else None
            room.last_activity = time.time()
        payloads = collect_room_payloads(room)
    emit_payloads(payloads)
    return {"ok": True, "waiting": not both}


@socketio.on("leave_game")
def leave_game(data: Any = None):
    if not rate_limit_ok(request.sid):
        return error("Muitas requisições.", "RATE_LIMITED")
    payload = data if isinstance(data, dict) else {}
    code = validate_room_code(payload.get("room_code") or payload.get("roomCode"))
    payloads: list[tuple[str, dict]] = []
    with rooms_lock:
        room = rooms.get(code)
        if not room:
            return {"ok": True}
        color = find_color_by_sid(room, request.sid)
        if color:
            opp = "b" if color == "w" else "w"
            if not room.result and room.players.get(opp):
                room.result = {"status": "won", "winner": opp, "reason": "resign"}
                room.turn_started_at = None
            p = room.players[color]
            if not room.players.get(opp):
                room.players[color] = None
            else:
                p.update({"connected": False, "sid": None, "disconnected_at": time.time()})
            room.last_activity = time.time()
            try:
                leave_room(code)
            except Exception:
                pass
            payloads = collect_room_payloads(room)
    emit_payloads(payloads)
    return {"ok": True}


# Inicia no import para cobrir Gunicorn/Render (server:app), nao so o
# __main__. Testes desligam com XV_BACKGROUND_TASKS=0 (ver tests/conftest.py)
# para a thread nao interferir nos relogios manipulados pela suite.
if os.environ.get("XV_BACKGROUND_TASKS", "1") != "0":
    start_background_tasks()


if __name__ == "__main__":
    debug = os.environ.get("FLASK_DEBUG", "0") == "1"
    port = int(os.environ.get("PORT", "5000"))
    start_background_tasks()  # idempotente: nao duplica a thread do import
    socketio.run(app, host="0.0.0.0", port=port, debug=debug, allow_unsafe_werkzeug=True)
