# Xadrez Vetorial 9.1

Xadrez no navegador (SVG animado) com IA alfa-beta, Chess960, livro de
aberturas, puzzles de mate, relógio, análise local, campeonato eliminatório
e salas online autoritativas via Socket.IO.

## Rodar local (com online)

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate | Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
python server.py
```

Abra http://127.0.0.1:5000 — a mesma página serve o jogo local e as salas
online (criar sala, compartilhar o código, desistir, empate, revanche).

Variáveis opcionais: `PORT` (padrão 5000), `CORS_ORIGINS` (lista separada
por vírgula), `SECRET_KEY`, `ROOM_TTL_SECONDS`, `DISCONNECT_GRACE_SECONDS`.

> `python server.py` usa o servidor de desenvolvimento do Werkzeug.
> Para produção, sirva com um servidor WSGI (ex.: gunicorn com 1 worker e
> threads, pois as salas vivem em memória) atrás de HTTPS.

## Rodar só o jogo local (sem online)

Sirva a pasta com qualquer servidor estático, por exemplo:

```bash
python -m http.server 8000
```

e abra http://127.0.0.1:8000. Abrir o `index.html` direto do disco
(`file://`) não funciona porque o app usa módulos ES.

## Estrutura

- `index.html` — página e estilos
- `core/chess-core.js` — motor, IA, aberturas e puzzles
- `core/board-ui.js` — peças SVG, tabuleiro, setas, som
- `core/controller.js` — modos, relógio, online, análise, campeonato
- `server.py` — Flask + Flask-SocketIO (salas autoritativas)

## Testes

```bash
node --test tests/engine.test.mjs   # motor/IA/aberturas/puzzles
pip install pytest && python -m pytest tests/test_server.py -q
```
