export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
export const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
export const PVAL = { P: 100, N: 320, B: 330, R: 500, Q: 900, K: 20000 };

export class ChessEngine {
  constructor(fen = START_FEN) { this.loadFen(fen); }

  loadFen(fen) {
    const p = (fen || START_FEN).trim().split(/\s+/);
    this.board = Array.from({ length: 8 }, () => Array(8).fill(null));
    const rows = (p[0] || '').split('/');
    if (rows.length === 8) {
      for (let r = 0; r < 8; r++) {
        let c = 0;
        for (const ch of rows[r]) {
          if (ch >= '1' && ch <= '8') c += parseInt(ch, 10);
          else if (c < 8) {
            this.board[r][c] = (ch === ch.toUpperCase() ? 'w' : 'b') + ch.toUpperCase();
            c++;
          }
        }
      }
    }
    this.turn = (p[1] === 'w' || p[1] === 'b') ? p[1] : 'w';
    this.castling = p[2] || '-';
    this.ep = (p[3] && p[3] !== '-') ? this.algToRC(p[3]) : null;
    this.halfmove = Math.max(0, parseInt(p[4], 10) || 0);
    this.fullmove = Math.max(1, parseInt(p[5], 10) || 1);
    this.history = [];
    this.snapshots = [this.toFen()];
  }

  toFen() {
    const rows = [];
    for (let r = 0; r < 8; r++) {
      let e = 0, s = '';
      for (let c = 0; c < 8; c++) {
        const p = this.board[r][c];
        if (!p) e++;
        else {
          if (e) { s += e; e = 0; }
          s += p[0] === 'w' ? p[1] : p[1].toLowerCase();
        }
      }
      if (e) s += e;
      rows.push(s);
    }
    return `${rows.join('/')} ${this.turn} ${this.castling || '-'} ${this.ep ? this.rcToAlg(this.ep.r, this.ep.c) : '-'} ${this.halfmove} ${this.fullmove}`;
  }

  algToRC(a) { return { r: 8 - parseInt(a[1], 10), c: FILES.indexOf(a[0]) }; }
  rcToAlg(r, c) { return FILES[c] + (8 - r); }
  clone() { return new ChessEngine(this.toFen()); }

  findKing(col) {
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if (this.board[r][c] === col + 'K') return { r, c };
    return null;
  }

  isAttacked(tr, tc, by) {
    const pr = by === 'w' ? tr + 1 : tr - 1;
    if (pr >= 0 && pr < 8) {
      if (tc - 1 >= 0 && this.board[pr][tc - 1] === by + 'P') return true;
      if (tc + 1 < 8 && this.board[pr][tc + 1] === by + 'P') return true;
    }
    for (const [dr, dc] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
      const nr = tr + dr, nc = tc + dc;
      if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8 && this.board[nr][nc] === by + 'N') return true;
    }
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (dr || dc) {
      const nr = tr + dr, nc = tc + dc;
      if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8 && this.board[nr][nc] === by + 'K') return true;
    }
    for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      let nr = tr + dr, nc = tc + dc;
      while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
        const p = this.board[nr][nc];
        if (p) { if (p === by + 'R' || p === by + 'Q') return true; break; }
        nr += dr; nc += dc;
      }
    }
    for (const [dr, dc] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
      let nr = tr + dr, nc = tc + dc;
      while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
        const p = this.board[nr][nc];
        if (p) { if (p === by + 'B' || p === by + 'Q') return true; break; }
        nr += dr; nc += dc;
      }
    }
    return false;
  }

  inCheck(col = this.turn) {
    const k = this.findKing(col);
    return k ? this.isAttacked(k.r, k.c, col === 'w' ? 'b' : 'w') : false;
  }

  pseudoMoves(col = this.turn) {
    const moves = [], opp = col === 'w' ? 'b' : 'w';
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const p = this.board[r][c];
      if (!p || p[0] !== col) continue;
      const t = p[1];
      if (t === 'P') {
        const dir = col === 'w' ? -1 : 1, sr = col === 'w' ? 6 : 1, pr = col === 'w' ? 0 : 7, nr = r + dir;
        if (nr >= 0 && nr < 8) {
          if (!this.board[nr][c]) {
            if (nr === pr) ['Q', 'R', 'B', 'N'].forEach(x => moves.push({ from: { r, c }, to: { r: nr, c }, piece: p, promo: x }));
            else {
              moves.push({ from: { r, c }, to: { r: nr, c }, piece: p });
              if (r === sr && !this.board[r + dir * 2][c]) moves.push({ from: { r, c }, to: { r: r + dir * 2, c }, piece: p, dbl: true });
            }
          }
          for (const dc of [-1, 1]) {
            const nc = c + dc;
            if (nc >= 0 && nc < 8) {
              const tg = this.board[nr][nc];
              if (tg && tg[0] === opp && tg[1] !== 'K') {
                if (nr === pr) ['Q', 'R', 'B', 'N'].forEach(x => moves.push({ from: { r, c }, to: { r: nr, c: nc }, piece: p, cap: tg, promo: x }));
                else moves.push({ from: { r, c }, to: { r: nr, c: nc }, piece: p, cap: tg });
              } else if (this.ep && this.ep.r === nr && this.ep.c === nc) {
                moves.push({ from: { r, c }, to: { r: nr, c: nc }, piece: p, cap: opp + 'P', ep: true });
              }
            }
          }
        }
      } else if (t === 'N') {
        for (const [dr, dc] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
          const nr = r + dr, nc = c + dc;
          if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
            const tg = this.board[nr][nc];
            if (!tg || (tg[0] === opp && tg[1] !== 'K')) moves.push({ from: { r, c }, to: { r: nr, c: nc }, piece: p, cap: tg || null });
          }
        }
      } else if (t === 'B' || t === 'R' || t === 'Q') {
        const dirs = [];
        if (t !== 'R') dirs.push([-1, -1], [-1, 1], [1, -1], [1, 1]);
        if (t !== 'B') dirs.push([-1, 0], [1, 0], [0, -1], [0, 1]);
        for (const [dr, dc] of dirs) {
          let nr = r + dr, nc = c + dc;
          while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
            const tg = this.board[nr][nc];
            if (!tg) moves.push({ from: { r, c }, to: { r: nr, c: nc }, piece: p });
            else {
              if (tg[0] === opp && tg[1] !== 'K') moves.push({ from: { r, c }, to: { r: nr, c: nc }, piece: p, cap: tg });
              break;
            }
            nr += dr; nc += dc;
          }
        }
      } else if (t === 'K') {
        for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (dr || dc) {
          const nr = r + dr, nc = c + dc;
          if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
            const tg = this.board[nr][nc];
            if (!tg || (tg[0] === opp && tg[1] !== 'K')) moves.push({ from: { r, c }, to: { r: nr, c: nc }, piece: p, cap: tg || null });
          }
        }
        const home = col === 'w' ? 7 : 0;
        if (r === home && !this.isAttacked(r, c, opp)) {
          const rights = col === 'w' ? 'KQABCDEFGH' : 'kqabcdefgh';
          for (const right of this.castling) {
            if (!rights.includes(right)) continue;
            const upper = right.toUpperCase();
            const rf = upper === 'K' ? 7 : upper === 'Q' ? 0 : upper.charCodeAt(0) - 65;
            if (rf < 0 || rf > 7 || rf === c || this.board[r][rf] !== col + 'R') continue;
            const kingside = rf > c, kt = kingside ? 6 : 2, rt = kingside ? 5 : 3;
            let ok = true;
            for (const [a, b] of [[c, kt], [rf, rt]]) {
              for (let f = Math.min(a, b); f <= Math.max(a, b); f++) {
                if (f !== c && f !== rf && this.board[r][f]) ok = false;
              }
            }
            const old = this.board[r][c]; this.board[r][c] = null;
            for (let f = Math.min(c, kt); f <= Math.max(c, kt); f++) if (this.isAttacked(r, f, opp)) ok = false;
            this.board[r][c] = old;
            if (ok) {
              const castle = col === 'w' ? (kingside ? 'K' : 'Q') : (kingside ? 'k' : 'q');
              moves.push({ from: { r, c }, to: { r, c: kt }, piece: p, castle, rookFile: rf });
            }
          }
        }
      }
    }
    return moves;
  }

  legalMoves(col = this.turn) {
    return this.pseudoMoves(col).filter(m => { const c = this.clone(); c.applyRaw(m); return !c.inCheck(col); });
  }

  applyRaw(m) {
    const p = this.board[m.from.r][m.from.c];
    if (!p) return;
    this.board[m.from.r][m.from.c] = null;
    if (m.ep) this.board[m.from.r][m.to.c] = null;
    if (m.castle) {
      const row = m.from.r, ks = m.castle.toUpperCase() === 'K';
      const rf = m.rookFile ?? (ks ? 7 : 0), rt = ks ? 5 : 3;
      this.board[row][rf] = null;
      this.board[row][rt] = p[0] + 'R';
    }
    this.board[m.to.r][m.to.c] = m.promo ? (p[0] + m.promo) : p;
    const strip = (ch) => { this.castling = this.castling.split('').filter(x => x !== ch).join(''); };
    if (p === 'wK') this.castling = this.castling.replace(/[KQA-H]/g, '');
    if (p === 'bK') this.castling = this.castling.replace(/[kqa-h]/g, '');
    for (const [pos, color] of [[m.from, p[0]], [m.to, p[0] === 'w' ? 'b' : 'w']]) {
      if (pos.r !== (color === 'w' ? 7 : 0)) continue;
      const letter = String.fromCharCode((color === 'w' ? 65 : 97) + pos.c); strip(letter);
      if (pos.c === 0) strip(color === 'w' ? 'Q' : 'q');
      if (pos.c === 7) strip(color === 'w' ? 'K' : 'k');
    }
    if (!this.castling) this.castling = '-';
    this.ep = m.dbl ? { r: (m.from.r + m.to.r) / 2, c: m.from.c } : null;
    this.halfmove = (p[1] === 'P' || m.cap) ? 0 : this.halfmove + 1;
    this.turn = this.turn === 'w' ? 'b' : 'w';
    if (this.turn === 'w') this.fullmove += 1;
  }

  move(m) {
    const prevFen = this.toFen();
    let san = m.castle === 'K' || m.castle === 'k' ? 'O-O' : m.castle === 'Q' || m.castle === 'q' ? 'O-O-O' : '';
    if (!san) {
      const pt = m.piece[1];
      if (pt !== 'P') {
        san += pt;
        const others = this.legalMoves().filter(x => x.piece === m.piece && x.to.r === m.to.r && x.to.c === m.to.c && (x.from.r !== m.from.r || x.from.c !== m.from.c));
        if (others.length) san += !others.some(x => x.from.c === m.from.c) ? FILES[m.from.c] : !others.some(x => x.from.r === m.from.r) ? String(8 - m.from.r) : this.rcToAlg(m.from.r, m.from.c);
      }
      if (m.cap) { if (pt === 'P') san += FILES[m.from.c]; san += 'x'; }
      san += this.rcToAlg(m.to.r, m.to.c);
      if (m.promo) san += '=' + m.promo;
    }
    this.applyRaw(m);
    const chk = this.inCheck(this.turn);
    const lm = this.legalMoves(this.turn);
    if (chk && lm.length === 0) san += '#';
    else if (chk) san += '+';
    const entry = { move: m, san, prevFen, fen: this.toFen() };
    this.history.push(entry);
    this.snapshots.push(entry.fen);
    return entry;
  }

  moveToUci(m) {
    if (!m) return '';
    let uci = this.rcToAlg(m.from.r, m.from.c) + this.rcToAlg(m.to.r, m.to.c);
    if (m.promo) uci += m.promo.toLowerCase();
    return uci;
  }

  moveUci(uci) {
    if (!uci || uci.length < 4) return null;
    const f = this.algToRC(uci.slice(0, 2)), t = this.algToRC(uci.slice(2, 4)), pr = uci[4] ? uci[4].toUpperCase() : null;
    const m = this.legalMoves().find(x => x.from.r === f.r && x.from.c === f.c && ((x.to.r === t.r && x.to.c === t.c) || (x.castle && x.to.r === t.r && x.rookFile === t.c)) && (pr ? x.promo === pr : !x.promo));
    return m ? this.move(m) : null;
  }

  undo() {
    if (!this.history.length) return null;
    const last = this.history.pop();
    this.snapshots.pop();
    const h = this.history, s = this.snapshots;
    this.loadFen(last.prevFen);
    this.history = h; this.snapshots = s;
    return last;
  }

  insufficientMaterial() {
    const pieces = [];
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const p = this.board[r][c];
      if (p && p[1] !== 'K') pieces.push({ p, sq: (r + c) % 2 });
    }
    if (!pieces.length) return true;
    if (pieces.length === 1 && 'BN'.includes(pieces[0].p[1])) return true;
    if (pieces.length === 2 && pieces.every(x => x.p[1] === 'B') && pieces[0].p[0] !== pieces[1].p[0] && pieces[0].sq === pieces[1].sq) return true;
    return false;
  }

  status() {
    const lm = this.legalMoves(this.turn), chk = this.inCheck(this.turn);
    if (!lm.length) return chk ? { state: 'mate', winner: this.turn === 'w' ? 'b' : 'w' } : { state: 'stale' };
    if (this.insufficientMaterial()) return { state: 'draw', reason: 'insufficient-material' };
    if (this.halfmove >= 100) return { state: 'draw', reason: '50-move' };
    const key = (fen) => fen.split(' ').slice(0, 4).join(' ');
    const cur = key(this.toFen());
    if (this.snapshots.filter(f => key(f) === cur).length >= 3) return { state: 'draw', reason: 'threefold-repetition' };
    return { state: chk ? 'check' : 'playing' };
  }
}

export function validateFen(fen) {
  if (!fen || typeof fen !== 'string') return { ok: false, error: 'FEN vazio.' };
  const p = fen.trim().split(/\s+/);
  const rows = (p[0] || '').split('/');
  if (rows.length !== 8) return { ok: false, error: 'FEN precisa de 8 fileiras.' };
  let wk = 0, bk = 0;
  for (let r = 0; r < 8; r++) {
    let sum = 0;
    for (const ch of rows[r]) {
      if (ch >= '1' && ch <= '8') sum += Number(ch);
      else if ('pnbrqkPNBRQK'.includes(ch)) {
        sum++;
        if (ch === 'K') wk++;
        if (ch === 'k') bk++;
        if ((ch === 'P' || ch === 'p') && (r === 0 || r === 7)) return { ok: false, error: 'Peão não pode estar na 1ª/8ª fileira.' };
      } else return { ok: false, error: `Caractere inválido no FEN: ${ch}` };
    }
    if (sum !== 8) return { ok: false, error: `Fileira ${8 - r} não soma 8 casas.` };
  }
  if (wk !== 1 || bk !== 1) return { ok: false, error: 'FEN precisa de exatamente um rei de cada cor.' };
  if (p[1] && !['w', 'b'].includes(p[1])) return { ok: false, error: 'Vez inválida no FEN (w ou b).' };
  if (p[2] && p[2] !== '-' && !/^[KQkqA-Ha-h]+$/.test(p[2])) return { ok: false, error: 'Direitos de roque inválidos no FEN.' };
  if (p[3] && p[3] !== '-' && !/^[a-h][36]$/.test(p[3])) return { ok: false, error: 'Casa en passant inválida no FEN.' };
  const eng = new ChessEngine(fen);
  const opp = eng.turn === 'w' ? 'b' : 'w';
  if (eng.inCheck(opp)) return { ok: false, error: 'Posição ilegal: rei de quem não joga está em xeque.' };
  return { ok: true };
}

const PST_P = [[0,0,0,0,0,0,0,0],[50,50,50,50,50,50,50,50],[10,10,20,30,30,20,10,10],[5,5,10,25,25,10,5,5],[0,0,0,20,20,0,0,0],[5,-5,-10,0,0,-10,-5,5],[5,10,10,-20,-20,10,10,5],[0,0,0,0,0,0,0,0]];
const PST_N = [[-50,-40,-30,-30,-30,-30,-40,-50],[-40,-20,0,0,0,0,-20,-40],[-30,0,10,15,15,10,0,-30],[-30,5,15,20,20,15,5,-30],[-30,0,15,20,20,15,0,-30],[-30,5,10,15,15,10,5,-30],[-40,-20,0,5,5,0,-20,-40],[-50,-40,-30,-30,-30,-30,-40,-50]];
const PST_B = [[-20,-10,-10,-10,-10,-10,-10,-20],[-10,0,0,0,0,0,0,-10],[-10,0,5,10,10,5,0,-10],[-10,5,5,10,10,5,5,-10],[-10,0,10,10,10,10,0,-10],[-10,10,10,10,10,10,10,-10],[-10,5,0,0,0,0,5,-10],[-20,-10,-10,-10,-10,-10,-10,-20]];
const PST_R = [[0,0,0,0,0,0,0,0],[5,10,10,10,10,10,10,5],[-5,0,0,0,0,0,0,-5],[-5,0,0,0,0,0,0,-5],[-5,0,0,0,0,0,0,-5],[-5,0,0,0,0,0,0,-5],[-5,0,0,0,0,0,0,-5],[0,0,0,5,5,0,0,0]];
const PST_Q = [[-20,-10,-10,-5,-5,-10,-10,-20],[-10,0,0,0,0,0,0,-10],[-10,0,5,5,5,5,0,-10],[-5,0,5,5,5,5,0,-5],[0,0,5,5,5,5,0,-5],[-10,5,5,5,5,5,0,-10],[-10,0,5,0,0,0,0,-10],[-20,-10,-10,-5,-5,-10,-10,-20]];
const PST_K_MG = [[-30,-40,-40,-50,-50,-40,-40,-30],[-30,-40,-40,-50,-50,-40,-40,-30],[-30,-40,-40,-50,-50,-40,-40,-30],[-30,-40,-40,-50,-50,-40,-40,-30],[-20,-30,-30,-40,-40,-30,-30,-20],[-10,-20,-20,-20,-20,-20,-20,-10],[20,20,0,0,0,0,20,20],[20,30,10,0,0,10,30,20]];
const PST_K_EG = [[-50,-40,-30,-20,-20,-30,-40,-50],[-30,-20,-10,0,0,-10,-20,-30],[-30,-10,20,30,30,20,-10,-30],[-30,-10,30,40,40,30,-10,-30],[-30,-10,30,40,40,30,-10,-30],[-30,-10,20,30,30,20,-10,-30],[-30,-30,0,0,0,0,-30,-30],[-50,-30,-30,-30,-30,-30,-30,-50]];
const PST_MAP = { P: PST_P, N: PST_N, B: PST_B, R: PST_R, Q: PST_Q };

export function evalEng(eng) {
  let sc = 0, wB = 0, bB = 0, nonPawnMat = 0;
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const p = eng.board[r][c]; if (!p) continue;
    const t = p[1], w = p[0] === 'w';
    if (t === 'B') { if (w) wB++; else bB++; }
    if (t !== 'P' && t !== 'K') nonPawnMat += PVAL[t];
  }
  const isEG = nonPawnMat <= 2600;
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const p = eng.board[r][c]; if (!p) continue;
    const t = p[1], w = p[0] === 'w';
    let v = PVAL[t];
    if (t === 'K') v += w ? (isEG ? PST_K_EG[r][c] : PST_K_MG[r][c]) : (isEG ? PST_K_EG[7 - r][c] : PST_K_MG[7 - r][c]);
    else v += w ? PST_MAP[t][r][c] : PST_MAP[t][7 - r][c];
    sc += w ? v : -v;
  }
  if (wB >= 2) sc += 32;
  if (bB >= 2) sc -= 32;
  return sc;
}

const moveKey = (m) => m.from.r * 512 + m.from.c * 64 + m.to.r * 8 + m.to.c + (m.promo || '');
const mvvLva = (m) => (m.cap ? PVAL[m.cap[1]] * 10 - PVAL[m.piece[1]] : 0) + (m.promo ? PVAL[m.promo] * 8 : 0) + (m.castle ? 60 : 0);

export function bestAIMove(eng, depth, opts = {}) {
  const ms = eng.legalMoves();
  if (!ms.length) return null;
  if (ms.length === 1) return ms[0];
  const maxDepth = Math.max(1, Math.min(6, depth));
  const timeBudgetMs = Number.isFinite(opts.timeBudgetMs) ? opts.timeBudgetMs : 750;
  const deadline = performance.now() + timeBudgetMs;
  const style = opts.style || 'balanced';
  const sign = eng.turn === 'w' ? 1 : -1;
  const tt = new Map();
  const killers = Array.from({ length: 16 }, () => []);
  const history = new Map();
  let best = ms[0], nodes = 0;

  const checkTime = () => { if ((++nodes & 1023) === 0 && performance.now() > deadline) throw 'timeout'; };
  const scoreMove = (m, ply, ttKey) => {
    const mk = moveKey(m);
    if (mk === ttKey) return 1000000;
    if (m.cap || m.promo) return 500000 + mvvLva(m);
    if (killers[ply]?.[0] === mk) return 400000;
    if (killers[ply]?.[1] === mk) return 350000;
    return (history.get(mk) || 0) + (m.castle ? 200 : 0);
  };
  const quiescence = (e, a, b, sgn, qd) => {
    checkTime();
    const stand = evalEng(e) * sgn;
    if (stand >= b) return b;
    if (a < stand) a = stand;
    if (qd <= 0) return a;
    const caps = e.legalMoves().filter(m => m.cap || m.promo).sort((x, y) => mvvLva(y) - mvvLva(x));
    for (const m of caps) {
      const c = e.clone(); c.applyRaw(m);
      const v = -quiescence(c, -b, -a, -sgn, qd - 1);
      if (v >= b) return b;
      if (v > a) a = v;
    }
    return a;
  };
  const search = (e, d, a, b, sgn, ply) => {
    checkTime();
    const aOrig = a;
    const key = e.toFen().split(' ').slice(0, 4).join(' ');
    const entry = tt.get(key);
    if (entry && entry.d >= d) {
      if (entry.flag === 0) return entry.v;
      if (entry.flag === 1) a = Math.max(a, entry.v);
      else if (entry.flag === 2) b = Math.min(b, entry.v);
      if (a >= b) return entry.v;
    }
    const moves = e.legalMoves();
    if (!moves.length) return e.inCheck() ? -100000 + ply : 0;
    if (d <= 0) return quiescence(e, a, b, sgn, 4);
    const ttKey = entry?.mk || null;
    moves.sort((x, y) => scoreMove(y, ply, ttKey) - scoreMove(x, ply, ttKey));
    let bestVal = -Infinity, bestMk = moveKey(moves[0]);
    for (const m of moves) {
      const c = e.clone(); c.applyRaw(m);
      const v = -search(c, d - 1, -b, -a, -sgn, ply + 1);
      if (v > bestVal) { bestVal = v; bestMk = moveKey(m); }
      if (v > a) a = v;
      if (a >= b) {
        if (!m.cap && !m.promo) {
          const k = killers[ply];
          if (k && k[0] !== bestMk) { k[1] = k[0]; k[0] = bestMk; }
          history.set(bestMk, (history.get(bestMk) || 0) + d * d);
        }
        break;
      }
    }
    const flag = bestVal <= aOrig ? 2 : bestVal >= b ? 1 : 0;
    if (tt.size > 60000) tt.clear();
    tt.set(key, { d, v: bestVal, flag, mk: bestMk });
    return bestVal;
  };

  for (let d = 1; d <= maxDepth; d++) {
    let candidate = best, score = -Infinity;
    try {
      const bestMk = moveKey(best);
      ms.sort((x, y) => scoreMove(y, 0, bestMk) - scoreMove(x, 0, bestMk));
      for (const m of ms) {
        const c = eng.clone(); c.applyRaw(m);
        let v = -search(c, d - 1, -Infinity, Infinity, -sign, 1);
        if (style === 'attack' && c.inCheck()) v += 18;
        if (style === 'defense' && m.piece[1] === 'K' && m.castle) v += 25;
        if (v > score) { score = v; candidate = m; }
      }
      best = candidate;
    } catch (e) {
      if (e !== 'timeout') throw e;
      break;
    }
  }
  return best;
}

// Busca exata de mate em N (puzzles): retorna o lance ou null.
export function findMateMove(eng, mateIn) {
  const memo = new Map();
  const ordered = (e) => e.legalMoves().sort((a, b) => {
    const score = (m) => { const c = e.clone(); c.applyRaw(m); return (c.inCheck(c.turn) ? 2 : 0) + (m.cap ? 1 : 0); };
    return score(b) - score(a);
  });
  const search = (e, n) => {
    if (n <= 0) return null;
    const key = e.toFen().split(' ').slice(0, 4).join(' ') + '|' + n;
    if (memo.has(key)) return memo.get(key);
    let found = null;
    for (const m of ordered(e)) {
      const c = e.clone(); c.applyRaw(m);
      const replies = c.legalMoves();
      if (!replies.length && c.inCheck(c.turn)) { found = m; break; }
      if (n > 1 && replies.length && replies.every(r => {
        const d = c.clone(); d.applyRaw(r);
        return search(d, n - 1) !== null;
      })) { found = m; break; }
    }
    memo.set(key, found);
    return found;
  };
  return search(eng, mateIn);
}

export function random960() {
  const row = Array(8).fill(''); const pick = a => a[Math.floor(Math.random() * a.length)];
  const free = () => row.map((v, i) => v ? null : i).filter(v => v !== null);
  row[pick([0, 2, 4, 6])] = 'B'; row[pick([1, 3, 5, 7])] = 'B';
  row[pick(free())] = 'Q'; row[pick(free())] = 'N'; row[pick(free())] = 'N';
  const f = free().sort((a, b) => a - b); row[f[0]] = 'R'; row[f[1]] = 'K'; row[f[2]] = 'R';
  const w = row.join(''), rights = String.fromCharCode(65 + f[2], 65 + f[0]);
  return w.toLowerCase() + '/pppppppp/8/8/8/8/PPPPPPPP/' + w + ' w ' + rights + rights.toLowerCase() + ' - 0 1';
}

export const OPENINGS = [
  { eco: 'C50', name: 'Abertura Italiana', san: '1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5', desc: 'Desenvolvimento rápido e pressão direta sobre f7.', uci: ['e2e4','e7e5','g1f3','b8c6','f1c4','f8c5'] },
  { eco: 'C60', name: 'Ruy Lopez / Espanhola', san: '1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 4.Ba4', desc: 'Clássica e profunda: pressiona o cavalo que defende e5.', uci: ['e2e4','e7e5','g1f3','b8c6','f1b5','a7a6','b5a4'] },
  { eco: 'B20', name: 'Defesa Siciliana', san: '1.e4 c5 2.Nf3 d6 3.d4 cxd4 4.Nxd4', desc: 'Resposta combativa e assimétrica contra 1.e4.', uci: ['e2e4','c7c5','g1f3','d7d6','d2d4','c5d4','f3d4'] },
  { eco: 'B90', name: 'Siciliana Najdorf', san: '1.e4 c5 2.Nf3 d6 3.d4 cxd4 4.Nxd4 Nf6 5.Nc3 a6', desc: 'Flexível e tática, preparando ...e5 e expansão na ala da dama.', uci: ['e2e4','c7c5','g1f3','d7d6','d2d4','c5d4','f3d4','g8f6','b1c3','a7a6'] },
  { eco: 'C00', name: 'Defesa Francesa', san: '1.e4 e6 2.d4 d5 3.Nc3 Nf6', desc: 'Estrutura sólida buscando contra-ataque no centro.', uci: ['e2e4','e7e6','d2d4','d7d5','b1c3','g8f6'] },
  { eco: 'B10', name: 'Defesa Caro-Kann', san: '1.e4 c6 2.d4 d5 3.Nc3 dxe4 4.Nxe4', desc: 'Firme, preservando o bispo de casas claras ativo.', uci: ['e2e4','c7c6','d2d4','d7d5','b1c3','d5e4','c3e4'] },
  { eco: 'D06', name: 'Gambito da Dama', san: '1.d4 d5 2.c4 e6 3.Nc3 Nf6', desc: 'Oferece um peão lateral para domínio central.', uci: ['d2d4','d7d5','c2c4','e7e6','b1c3','g8f6'] },
  { eco: 'C30', name: 'Gambito do Rei', san: '1.e4 e5 2.f4 exf4 3.Nf3', desc: 'Abertura romântica visando ataque na coluna f.', uci: ['e2e4','e7e5','f2f4','e5f4','g1f3'] },
  { eco: 'E60', name: 'Defesa Índia do Rei', san: '1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.e4 d6', desc: 'Fianqueto dinâmico e contra-ataque na ala do rei.', uci: ['d2d4','g8f6','c2c4','g7g6','b1c3','f8g7','e2e4','d7d6'] },
  { eco: 'E20', name: 'Defesa Nimzo-Índia', san: '1.d4 Nf6 2.c4 e6 3.Nc3 Bb4', desc: 'Crava o cavalo em c3 disputando casas escuras.', uci: ['d2d4','g8f6','c2c4','e7e6','b1c3','f8b4'] },
  { eco: 'D10', name: 'Defesa Eslava', san: '1.d4 d5 2.c4 c6 3.Nf3 Nf6', desc: 'Resposta sólida ao Gambito da Dama.', uci: ['d2d4','d7d5','c2c4','c7c6','g1f3','g8f6'] },
  { eco: 'B01', name: 'Defesa Escandinava', san: '1.e4 d5 2.exd5 Qxd5 3.Nc3 Qa5', desc: 'Desafia e4 imediatamente ativando a dama.', uci: ['e2e4','d7d5','e4d5','d8d5','b1c3','d5a5'] },
  { eco: 'A10', name: 'Abertura Inglesa', san: '1.c4 e5 2.Nc3 Nf6 3.g3 d5', desc: 'Abertura de flanco flexível controlando d5.', uci: ['c2c4','e7e5','b1c3','g8f6','g2g3','d7d5'] },
  { eco: 'A04', name: 'Abertura Réti', san: '1.Nf3 d5 2.c4 d4 3.e3', desc: 'Estratégia hipermoderna atacando o centro à distância.', uci: ['g1f3','d7d5','c2c4','d5d4','e2e3'] },
  { eco: 'B07', name: 'Defesa Pirc', san: '1.e4 d6 2.d4 Nf6 3.Nc3 g6', desc: 'Permite o centro branco para contra-atacar.', uci: ['e2e4','d7d6','d2d4','g8f6','b1c3','g7g6'] },
  { eco: 'B02', name: 'Defesa Alekhine', san: '1.e4 Nf6 2.e5 Nd5 3.d4 d6', desc: 'Provoca o avanço dos peões brancos.', uci: ['e2e4','g8f6','e4e5','f6d5','d2d4','d7d6'] },
  { eco: 'D80', name: 'Defesa Grunfeld', san: '1.d4 Nf6 2.c4 g6 3.Nc3 d5', desc: 'Contra-ataca o centro na grande diagonal.', uci: ['d2d4','g8f6','c2c4','g7g6','b1c3','d7d5'] },
  { eco: 'C47', name: 'Abertura dos Quatro Cavalos', san: '1.e4 e5 2.Nf3 Nc6 3.Nc3 Nf6', desc: 'Desenvolvimento clássico e simétrico.', uci: ['e2e4','e7e5','g1f3','b8c6','b1c3','g8f6'] },
  { eco: 'C45', name: 'Abertura Escocesa', san: '1.e4 e5 2.Nf3 Nc6 3.d4 exd4 4.Nxd4', desc: 'Abre linhas centrais buscando iniciativa.', uci: ['e2e4','e7e5','g1f3','b8c6','d2d4','e5d4','f3d4'] },
  { eco: 'A80', name: 'Defesa Holandesa', san: '1.d4 f5 2.c4 Nf6 3.g3 e6', desc: 'Resposta assimétrica lutando por e4.', uci: ['d2d4','f7f5','c2c4','g8f6','g2g3','e7e6'] },
  { eco: 'D02', name: 'Sistema London', san: '1.d4 d5 2.Bf4 Nf6 3.e3 c5 4.c3', desc: 'Sistema sólido com pirâmide de peões e bispo ativo.', uci: ['d2d4','d7d5','c1f4','g8f6','e2e3','c7c5','c2c3'] },
  { eco: 'A00', name: 'Abertura Bird', san: '1.f4', desc: 'Flanco agressivo controlando e5.', uci: ['f2f4'] },
  { eco: 'B06', name: 'Defesa Moderna', san: '1.e4 g6 2.d4 Bg7', desc: 'Fianqueto flexível sem comprometer o centro cedo.', uci: ['e2e4','g7g6','d2d4','f8g7'] },
  { eco: 'C42', name: 'Defesa Petrov', san: '1.e4 e5 2.Nf3 Nf6', desc: 'Contra-ataque simétrico sólido.', uci: ['e2e4','e7e5','g1f3','g8f6'] }
];

export const PUZZLES = {
  m1: [
    { title: 'Mate em 1 · Dama · Estudo 1', fen: '4k3/8/4K3/3Q4/8/8/8/8 w - - 0 1', mate: 1, slider: 'Q', solution: ["d5a8"] },
    { title: 'Mate em 1 · Torre · Estudo 1', fen: '2k5/8/2K4R/8/8/8/8/8 w - - 0 1', mate: 1, slider: 'R', solution: ["h6h8"] }
  ],
  m2: [
    { title: 'Mate em 2 · Dama · Estudo 1', fen: '8/8/3Q4/8/5K2/8/8/7k w - - 0 1', mate: 2, slider: 'Q', solution: ["f4g3", "h1g1", "d6d1"] },
    { title: 'Mate em 2 · Torre · Estudo 1', fen: 'R7/8/8/8/8/K7/8/1k6 w - - 0 1', mate: 2, slider: 'R', solution: ["a8c8", "b1a1", "c8c1"] }
  ],
  m3: [
    { title: 'Mate em 3 · Dama · Estudo 1', fen: '8/8/8/6Q1/8/8/1k1K4/8 w - - 0 1', mate: 3, slider: 'Q', solution: ["g5b5", "b2a3", "d2c3", "a3a2", "b5b2"] },
    { title: 'Mate em 3 · Torre · Estudo 1', fen: '3k4/8/8/3K4/8/8/7R/8 w - - 0 1', mate: 3, slider: 'R', solution: ["d5d6", "d8e8", "h2f2", "e8d8", "f2f8"] }
  ],
  m4: [{ title: 'Torre · Mate em 4 · 1', fen: '7k/3R4/8/8/5K2/8/8/8 w - - 0 1', mate: 4, slider: 'R', solution: ["f4g5", "h8g8", "g5f6", "g8h8", "f6g6", "h8g8", "d7d8"] }],
  m5: [{ title: 'Torre · Mate em 5 · 1', fen: '8/8/8/8/5K2/8/4R3/1k6 w - - 0 1', mate: 5, slider: 'R', solution: ["f4e4", "b1c1", "e4d3", "c1d1", "e2e8", "d1c1", "e8b8", "c1d1", "b8b1"] }]
};
