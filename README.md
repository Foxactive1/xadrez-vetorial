# Xadrez Vetorial 9.6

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


## Academia 9.6

A aba **Aulas** apresenta uma trilha guiada com sequências de abertura e fundamentos. As brancas pertencem ao usuário e as pretas respondem automaticamente. A seta verde indica o lance esperado; o motor valida todas as sequências nos testes. O Professor Vetorial só produz comentários quando a partida termina, por meio do painel Histórico.

A Academia registra localmente as aulas concluídas no navegador. Para executar o projeto, use sempre um servidor HTTP (não abra o HTML diretamente via `file://`).


## Configuração do servidor de produção (Render)

O projeto inclui `render.yaml` para criar o serviço web no Render.

1. Faça login no Render e selecione **New → Blueprint**.
2. Conecte o repositório `Foxactive1/xadrez-vetorial`.
3. O Render detectará `render.yaml`; revise e confirme a criação.
4. Aguarde o deploy e abra a URL `https://...` fornecida pelo Render.
5. Confirme que `/health` retorna JSON com `"status": "ok"`.

O serviço usa Gunicorn com worker **gthread**, um único worker e 100 threads. Essa configuração é intencional: o Socket.IO está em modo threading e as salas são armazenadas em memória no processo. Não aumente o número de workers nem crie múltiplas instâncias sem migrar o estado das salas para um armazenamento compartilhado e configurar um message queue (por exemplo, Redis).

### Variáveis de ambiente

- `SECRET_KEY`: chave aleatória privada; o Blueprint gera uma automaticamente no Render.
- `PORT`: fornecida automaticamente pelo Render.
- `CORS_ORIGINS`: origens permitidas separadas por vírgula. Deixe sem valor quando frontend e servidor estiverem no mesmo domínio.
- `ROOM_TTL_SECONDS`: validade máxima de uma sala sem atividade (padrão 7200).
- `DISCONNECT_GRACE_SECONDS`: tolerância para reconexão (padrão 60).
- `RATE_LIMIT_WINDOW_SECONDS` e `RATE_LIMIT_MAX_EVENTS`: limite de eventos por conexão.
- `MAX_ROOMS_PER_SOCKET`: máximo de salas por conexão.

### Execução local

```bash
python -m venv .venv
# Windows: .venv\\Scripts\\activate
# Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
python server.py
```

Para simular produção localmente:

```bash
gunicorn --worker-class gthread --workers 1 --threads 100 --bind 0.0.0.0:5000 server:app
```

### Limitações importantes

- O plano gratuito do Render pode suspender o serviço após inatividade; a primeira abertura pode demorar.
- As salas são mantidas em memória. Reinício, suspensão ou novo deploy pode encerrar partidas online ativas.
- Para partidas persistentes e disponibilidade contínua, use uma instância paga sempre ativa e, antes de escalar horizontalmente, implemente armazenamento compartilhado para salas e Redis como message queue do Socket.IO.
- Não publique `.env` nem compartilhe `SECRET_KEY`. Em produção, mantenha HTTPS habilitado.
