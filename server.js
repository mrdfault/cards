const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(express.static(path.join(__dirname, 'public')));

// ─── Load Cards ───────────────────────────────────────────────────────────────
function loadCards(filename) {
  const raw = fs.readFileSync(path.join(__dirname, filename), 'utf8');
  return raw
    .split('\n')
    .map(l => l.trim())
    .filter(l => l
      && !l.startsWith('Black Cards')
      && !l.startsWith('White Cards')
      && !l.includes('Scandals, PR')
      && !l.includes('Business Grime')
      && !l.includes('Pure Chaos'));
}

const ALL_BLACK = loadCards('Black Cards.txt');
const ALL_WHITE = loadCards('White Cards.txt');

// ─── Interleaved shuffle: mix short + long cards evenly ──────────────────────
function interleavedShuffle(arr) {
  const short = shuffle(arr.filter(c => c.length <= 40));
  const long  = shuffle(arr.filter(c => c.length > 40));
  const result = [];
  let si = 0, li = 0;
  // Alternate 2 short, 1 long pattern
  while (si < short.length || li < long.length) {
    if (si < short.length) result.push(short[si++]);
    if (si < short.length) result.push(short[si++]);
    if (li < long.length)  result.push(long[li++]);
  }
  return result;
}

// ─── Game State ───────────────────────────────────────────────────────────────
const MAX_PLAYERS = 5;
const HAND_SIZE = 7;
const POINTS_TO_WIN = 8;

let room = {
  players: [],
  phase: 'lobby',
  blackDeck: [],
  whiteDeck: [],
  burnedWhite: new Set(),   // cards permanently removed this session
  blackCard: null,
  submissions: [],
  round: 0,
  czarIndex: 0,
  winner: null,
  lastWinner: null,
  timer: null,
  timerVal: 0,
};

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function initDecks() {
  room.burnedWhite = new Set();
  room.blackDeck  = interleavedShuffle(ALL_BLACK);
  room.whiteDeck  = interleavedShuffle(ALL_WHITE);
}

function replenishWhite() {
  // Only use cards not yet burned this session
  const available = ALL_WHITE.filter(c => !room.burnedWhite.has(c));
  if (available.length === 0) {
    // If we burned everything somehow, reset burns and reshuffle
    room.burnedWhite = new Set();
    room.whiteDeck = interleavedShuffle(ALL_WHITE);
  } else {
    room.whiteDeck = interleavedShuffle(available);
  }
}

function dealWhite(count = 1) {
  const cards = [];
  for (let i = 0; i < count; i++) {
    if (room.whiteDeck.length === 0) replenishWhite();
    cards.push(room.whiteDeck.pop());
  }
  return cards;
}

function drawBlack() {
  if (room.blackDeck.length === 0) room.blackDeck = interleavedShuffle(ALL_BLACK);
  return room.blackDeck.pop();
}

function burnCards(cards) {
  // Permanently remove played cards from the session pool
  cards.forEach(c => room.burnedWhite.add(c));
}

function countBlanks(card) {
  const m = card.match(/________/g);
  return m ? m.length : 1;
}

function getPlayer(id) { return room.players.find(p => p.id === id); }

function getPublicRoom() {
  return {
    phase: room.phase,
    blackCard: room.blackCard,
    round: room.round,
    submissions: room.phase === 'judging'
      ? room.submissions.map(s => ({
          playerId: s.playerId,
          cards: s.cards,
          playerName: getPlayer(s.playerId)?.name || '?'
        }))
      : room.submissions.map(s => ({ playerId: s.playerId })),
    players: room.players.map(p => ({
      id: p.id,
      name: p.name,
      score: p.score,
      isCardCzar: p.isCardCzar,
      avatar: p.avatar,
      submitted: room.submissions.some(s => s.playerId === p.id),
      handCount: p.hand.length,
    })),
    czarId: room.players[room.czarIndex]?.id || null,
    winner: room.winner,
    lastWinner: room.lastWinner,
    timerVal: room.timerVal,
  };
}

// ─── Round Flow ───────────────────────────────────────────────────────────────
function startRound() {
  room.phase = 'picking';
  room.submissions = [];
  room.blackCard = drawBlack();
  const blanks = countBlanks(room.blackCard);
  room.players.forEach(p => {
    if (!p.isCardCzar) {
      const needed = HAND_SIZE - p.hand.length;
      if (needed > 0) p.hand.push(...dealWhite(needed));
    }
  });
  room.round++;
  startTimer(90, () => {
    const blanksN = countBlanks(room.blackCard);
    room.players.forEach(p => {
      if (!p.isCardCzar && !room.submissions.find(s => s.playerId === p.id)) {
        const cards = p.hand.splice(0, Math.min(blanksN, p.hand.length));
        room.submissions.push({ playerId: p.id, cards });
        burnCards(cards);
      }
    });
    if (room.submissions.length > 0) startJudging();
    else nextRound();
  });
  broadcastAll();
}

function startJudging() {
  room.phase = 'judging';
  room.submissions = shuffle(room.submissions);
  clearTimer();
  startTimer(60, () => {
    if (room.submissions.length > 0) {
      const pick = room.submissions[Math.floor(Math.random() * room.submissions.length)];
      selectWinner(pick.playerId);
    } else nextRound();
  });
  broadcastAll();
}

function selectWinner(playerId) {
  clearTimer();
  const winner = getPlayer(playerId);
  if (!winner) return;
  winner.score++;

  const winSub = room.submissions.find(s => s.playerId === playerId);
  room.lastWinner = {
    id: winner.id,
    name: winner.name,
    cards: winSub?.cards || [],
  };

  // Burn ALL submitted cards (winners and losers alike)
  room.submissions.forEach(s => burnCards(s.cards));

  if (winner.score >= POINTS_TO_WIN) {
    room.phase = 'ended';
    room.winner = { id: winner.id, name: winner.name, score: winner.score };
    broadcastAll();
  } else {
    room.phase = 'results';
    broadcastAll();
    setTimeout(() => nextRound(), 5000);
  }
}

function nextRound() {
  clearTimer();
  room.czarIndex = (room.czarIndex + 1) % room.players.length;
  room.players.forEach((p, i) => p.isCardCzar = i === room.czarIndex);
  if (room.players.length >= 2) startRound();
  else { room.phase = 'lobby'; broadcastAll(); }
}

function startTimer(secs, cb) {
  clearTimer();
  room.timerVal = secs;
  room.timer = setInterval(() => {
    room.timerVal--;
    io.emit('timer', room.timerVal);
    if (room.timerVal <= 0) { clearTimer(); cb(); }
  }, 1000);
}

function clearTimer() {
  if (room.timer) { clearInterval(room.timer); room.timer = null; }
  room.timerVal = 0;
}

function broadcastAll() {
  const pub = getPublicRoom();
  io.emit('roomState', pub);
  room.players.forEach(p => io.to(p.id).emit('hand', p.hand));
}

// ─── Avatars ──────────────────────────────────────────────────────────────────
const AVATARS = ['🎸','🥁','🎤','🎹','🎺','🎻','🎷','🪗','🤘','🎶'];

// ─── Socket Events ────────────────────────────────────────────────────────────
io.on('connection', (socket) => {
  console.log('connect', socket.id);

  socket.on('join', ({ name }) => {
    if (room.players.find(p => p.id === socket.id)) return;
    if (room.players.length >= MAX_PLAYERS) {
      socket.emit('error', 'Room is full (5 players max).'); return;
    }
    const avatar = AVATARS[room.players.length % AVATARS.length];
    const player = { id: socket.id, name: name.slice(0, 20), score: 0, hand: [], isCardCzar: false, avatar };
    room.players.push(player);

    if (room.phase === 'picking' || room.phase === 'judging') {
      player.hand = dealWhite(HAND_SIZE);
    }
    console.log(`joined: ${player.name} | total: ${room.players.length}`);
    broadcastAll();
  });

  socket.on('startGame', () => {
    if (room.phase !== 'lobby' && room.phase !== 'ended') return;
    if (room.players.length < 2) { socket.emit('error', 'Need at least 2 players.'); return; }
    room.phase = 'lobby';
    room.submissions = [];
    room.round = 0;
    room.winner = null;
    room.lastWinner = null;
    room.czarIndex = 0;
    room.players.forEach((p, i) => { p.score = 0; p.hand = []; p.isCardCzar = i === 0; });
    initDecks();
    startRound();
  });

  socket.on('submitCards', ({ cards }) => {
    const player = getPlayer(socket.id);
    if (!player || player.isCardCzar || room.phase !== 'picking') return;
    if (room.submissions.find(s => s.playerId === socket.id)) return;
    const blanks = countBlanks(room.blackCard);
    if (!Array.isArray(cards) || cards.length !== blanks) return;
    for (const c of cards) if (!player.hand.includes(c)) return;

    // Remove from hand and burn permanently
    cards.forEach(c => { const i = player.hand.indexOf(c); if (i !== -1) player.hand.splice(i, 1); });
    burnCards(cards);
    room.submissions.push({ playerId: socket.id, cards });

    const nonCzar = room.players.filter(p => !p.isCardCzar);
    if (room.submissions.length >= nonCzar.length) { clearTimer(); startJudging(); }
    else broadcastAll();
  });

  socket.on('pickWinner', ({ playerId }) => {
    const czar = getPlayer(socket.id);
    if (!czar || !czar.isCardCzar || room.phase !== 'judging') return;
    selectWinner(playerId);
  });

  socket.on('disconnect', () => {
    console.log('disconnect', socket.id);
    room.players = room.players.filter(p => p.id !== socket.id);
    room.submissions = room.submissions.filter(s => s.playerId !== socket.id);
    if (room.players.length === 0) {
      clearTimer(); room.phase = 'lobby'; room.round = 0; room.winner = null; room.lastWinner = null;
    } else {
      if (room.czarIndex >= room.players.length) room.czarIndex = 0;
      room.players.forEach((p, i) => p.isCardCzar = i === room.czarIndex);
      if (room.phase === 'picking') {
        const nonCzar = room.players.filter(p => !p.isCardCzar);
        if (nonCzar.length > 0 && room.submissions.length >= nonCzar.length) {
          clearTimer(); startJudging(); return;
        }
      }
    }
    broadcastAll();
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`🎮 Cards running on http://localhost:${PORT}`));
