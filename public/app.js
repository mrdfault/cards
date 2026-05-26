// ─── Particles ────────────────────────────────────────────────────────────────
(function () {
  const canvas = document.getElementById('particleCanvas');
  const ctx = canvas.getContext('2d');
  let W, H;
  const COLORS = ['#ff2d78','#ff6eb0','#00f0ff','#ffd700'];
  const particles = Array.from({ length: 55 }, () => ({
    x: Math.random() * 1920, y: Math.random() * 1080,
    vx: (Math.random() - 0.5) * 0.35, vy: -Math.random() * 0.45 - 0.1,
    r: Math.random() * 1.8 + 0.4, life: Math.random(),
    c: COLORS[Math.floor(Math.random() * COLORS.length)],
  }));
  function resize() { W = canvas.width = innerWidth; H = canvas.height = innerHeight; }
  window.addEventListener('resize', resize); resize();
  (function frame() {
    ctx.clearRect(0, 0, W, H);
    particles.forEach(p => {
      p.x += p.vx; p.y += p.vy; p.life += 0.003;
      if (p.y < -10 || p.life > 1) { p.x = Math.random() * W; p.y = H + 10; p.life = 0; }
      ctx.save(); ctx.globalAlpha = Math.sin(p.life * Math.PI) * 0.55;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = p.c; ctx.fill(); ctx.restore();
    });
    requestAnimationFrame(frame);
  })();
})();

// ─── Intro Screen ─────────────────────────────────────────────────────────────
(function () {
  const introScreen = document.getElementById('screen-intro');
  const lobbyScreen = document.getElementById('screen-lobby');
  const skipBtn = document.getElementById('skipBtn');

  function goLobby() {
    introScreen.classList.remove('active');
    lobbyScreen.classList.add('active');
  }

  skipBtn.addEventListener('click', goLobby);

  // Auto-advance after 6 seconds (matches the bg zoom animation)
  setTimeout(goLobby, 6000);
})();

// ─── Socket & State ───────────────────────────────────────────────────────────
const socket = io();

let myId = null;
let myName = '';
let roomState = null;
let myHand = [];
let selectedCards = [];
let blanksNeeded = 1;
let hasJoined = false;

const $ = id => document.getElementById(id);

// ─── Screens ──────────────────────────────────────────────────────────────────
const SCREENS = ['screen-intro', 'screen-lobby', 'screen-game'];
function showScreen(name) {
  SCREENS.forEach(id => {
    const el = document.getElementById(id);
    el.classList.toggle('active', id === name);
  });
}

// ─── Join ─────────────────────────────────────────────────────────────────────
$('joinBtn').addEventListener('click', doJoin);
$('nameInput').addEventListener('keydown', e => { if (e.key === 'Enter') doJoin(); });

function doJoin() {
  const name = $('nameInput').value.trim();
  if (!name) { $('joinError').textContent = 'Enter your name first.'; return; }
  myName = name;
  $('joinBtn').disabled = true;
  $('joinError').textContent = '';
  socket.emit('join', { name });
}

$('startBtn').addEventListener('click', () => socket.emit('startGame'));
$('restartBtn').addEventListener('click', () => socket.emit('startGame'));

// ─── Socket Events ────────────────────────────────────────────────────────────
socket.on('connect', () => { myId = socket.id; });

socket.on('error', msg => {
  $('joinError').textContent = msg;
  $('joinBtn').disabled = false;
  showToast('⚠ ' + msg);
});

socket.on('hand', hand => {
  myHand = hand;
  if (roomState) renderHand();
});

socket.on('roomState', state => {
  roomState = state;
  const iAmHere = state.players.find(p => p.id === myId);
  if (iAmHere && !hasJoined) {
    hasJoined = true;
    $('waitingPlayers').style.display = 'flex';
    $('waitingPlayers').style.flexDirection = 'column';
    $('waitingPlayers').style.gap = '0.8rem';
  }
  updateLobby(state);
  if (state.phase !== 'lobby') {
    showScreen('screen-game');
    updateGame(state);
  } else if (hasJoined) {
    showScreen('screen-lobby');
  }
});

socket.on('timer', val => {
  if (roomState) roomState.timerVal = val;
  updateTimer(val, roomState?.phase === 'picking' ? 90 : 60);
});

// ─── Lobby ────────────────────────────────────────────────────────────────────
function updateLobby(state) {
  const roster = $('playerRoster');
  roster.innerHTML = '';
  state.players.forEach(p => {
    const el = document.createElement('div');
    el.className = 'roster-player';
    el.innerHTML = `<span>${p.avatar}</span><span>${esc(p.name)}</span>`;
    roster.appendChild(el);
  });
  $('playerCount').textContent = state.players.length;
  const iAmHere = state.players.find(p => p.id === myId);
  $('startBtn').style.display = (iAmHere && state.players.length >= 2) ? 'flex' : 'none';
}

// ─── Timer ────────────────────────────────────────────────────────────────────
function updateTimer(val, total) {
  $('timerNum').textContent = val > 0 ? val : '--';
  const arc = $('timerCircle');
  if (val > 0 && total > 0) {
    arc.style.strokeDashoffset = 163.36 * (1 - val / total);
    arc.style.stroke = val <= 10 ? '#ff4444' : val <= 20 ? '#ffd700' : '#ff2d78';
  } else {
    arc.style.strokeDashoffset = 0;
  }
}

// ─── Game Render ──────────────────────────────────────────────────────────────
function updateGame(state) {
  updateHUD(state);
  updateScoreboard(state);
  renderHand();

  // Hide all phases
  document.querySelectorAll('.phase-block').forEach(el => el.classList.remove('visible'));

  if (state.phase === 'picking')  renderPicking(state);
  else if (state.phase === 'judging') renderJudging(state);
  else if (state.phase === 'results') renderResults(state);
  else if (state.phase === 'ended')   renderEnded(state);
}

function updateHUD(state) {
  $('hudRound').textContent = state.round;
  $('hudPhase').textContent = {
    picking: '🃏 PICKING', judging: '👑 JUDGING',
    results: '🏆 RESULTS', ended: '🎉 GAME OVER',
  }[state.phase] || state.phase.toUpperCase();
  updateTimer(state.timerVal, state.phase === 'picking' ? 90 : 60);
}

function updateScoreboard(state) {
  const list = $('scoreList');
  list.innerHTML = '';
  [...state.players].sort((a, b) => b.score - a.score).forEach(p => {
    const el = document.createElement('div');
    el.className = 'score-item' + (p.isCardCzar ? ' czar' : '') + (p.id === myId ? ' me' : '');
    el.innerHTML = `
      <span class="score-avatar">${p.avatar}</span>
      <div class="score-info">
        <div class="score-name">${esc(p.name)}${p.id === myId ? ' (you)' : ''}</div>
        <div class="score-pts">${p.score} pts · ${p.handCount} cards</div>
      </div>
      <span class="score-badge">${p.isCardCzar ? '👑' : p.submitted ? '✅' : ''}</span>`;
    list.appendChild(el);
  });
}

// ─── Picking ──────────────────────────────────────────────────────────────────
function renderPicking(state) {
  $('phase-picking').classList.add('visible');
  const bc = state.blackCard || '';
  blanksNeeded = (bc.match(/________/g) || ['']).length;
  $('blackCardText').innerHTML = bc.replace(/________/g,
    '<span style="background:#444;color:#444;border-radius:3px;padding:0 3px">________</span>');

  const me = state.players.find(p => p.id === myId);
  const isCzar = me?.isCardCzar;
  const submitted = state.submissions.find(s => s.playerId === myId);

  $('czarWait').style.display = isCzar ? 'flex' : 'none';
  $('czarWait').style.flexDirection = 'column';
  $('czarWait').style.alignItems = 'center';
  $('pickingInfo').style.display = isCzar ? 'none' : 'block';

  if (isCzar) {
    const nonCzar = state.players.filter(p => !p.isCardCzar).length;
    $('submissionCounter').textContent = `${state.submissions.length} / ${nonCzar} submitted`;
    $('handActions').style.display = 'none';
  } else if (submitted) {
    $('pickingInfo').textContent = '✅ Cards submitted! Waiting for others…';
    $('handActions').style.display = 'none';
  } else {
    $('pickingInfo').textContent = `Select ${blanksNeeded} card${blanksNeeded > 1 ? 's' : ''} from your hand below`;
    $('handActions').style.display = 'flex';
  }
  renderHand();
}

// ─── Judging ──────────────────────────────────────────────────────────────────
function renderJudging(state) {
  $('phase-judging').classList.add('visible');
  $('blackCardMini').textContent = state.blackCard || '';
  const me = state.players.find(p => p.id === myId);
  const isCzar = me?.isCardCzar;
  $('judgeInstruction').textContent = isCzar
    ? '👑 YOU ARE THE CZAR\nPick the funniest answer!'
    : '⏳ Waiting for the Czar to judge…';

  const grid = $('submissionsGrid');
  grid.innerHTML = '';

  state.submissions.forEach((sub, i) => {
    const wrap = document.createElement('div');
    wrap.className = 'submission-wrap';
    wrap.style.animationDelay = `${i * 0.07}s`;

    sub.cards.forEach(text => {
      const card = document.createElement('div');
      card.className = 'card card-white';
      card.innerHTML = `<div class="card-text">${esc(text)}</div>`;
      wrap.appendChild(card);
    });

    if (isCzar) {
      wrap.title = 'Pick this as the winner!';
      wrap.addEventListener('click', () => {
        document.querySelectorAll('.submission-wrap').forEach(w => {
          w.querySelectorAll('.card-white').forEach(c => c.style.boxShadow = '');
        });
        wrap.querySelectorAll('.card-white').forEach(c => {
          c.style.boxShadow = '0 0 0 3px #ffd700, 0 16px 40px rgba(255,215,0,0.5)';
        });
        setTimeout(() => socket.emit('pickWinner', { playerId: sub.playerId }), 400);
      });
    }
    grid.appendChild(wrap);
  });

  $('handActions').style.display = 'none';
}

// ─── Results ──────────────────────────────────────────────────────────────────
function renderResults(state) {
  $('phase-results').classList.add('visible');
  $('handActions').style.display = 'none';
  const lw = state.lastWinner;
  if (lw) {
    $('winnerName').textContent = lw.name;
    const wc = $('winnerCards');
    wc.innerHTML = '';
    (lw.cards || []).forEach(t => {
      const c = document.createElement('div');
      c.className = 'card card-white';
      c.style.cssText = 'width:130px;min-height:150px;cursor:default';
      c.innerHTML = `<div class="card-text" style="font-size:0.75rem">${esc(t)}</div>`;
      wc.appendChild(c);
    });
    showToast(lw.id === myId ? '🏆 You won this round!' : `🏆 ${lw.name} wins the round!`);
  }
}

// ─── Ended ────────────────────────────────────────────────────────────────────
function renderEnded(state) {
  $('phase-ended').classList.add('visible');
  $('handActions').style.display = 'none';
  if (state.winner) {
    $('gameWinnerName').textContent = state.winner.name.toUpperCase();
    showToast(state.winner.id === myId ? '🎉 YOU WIN THE WHOLE GAME!' : `🎉 ${state.winner.name} wins!`);
  }
  const fs = $('finalScores');
  fs.innerHTML = '';
  [...state.players].sort((a, b) => b.score - a.score).forEach((p, i) => {
    const el = document.createElement('div');
    el.className = 'final-score-item';
    el.innerHTML = `<span>${['🥇','🥈','🥉'][i] || '·'} ${p.avatar} ${esc(p.name)}</span><span class="final-score-pts">${p.score} pts</span>`;
    fs.appendChild(el);
  });
}

// ─── Hand ─────────────────────────────────────────────────────────────────────
function renderHand() {
  const container = $('handCards');
  container.innerHTML = '';
  const me = roomState?.players.find(p => p.id === myId);
  const isCzar = me?.isCardCzar;
  const phase = roomState?.phase;
  const submitted = roomState?.submissions?.find(s => s.playerId === myId);

  if (isCzar && phase === 'picking') {
    const msg = document.createElement('div');
    msg.className = 'czar-hand-msg';
    msg.textContent = '👑 You are the Card Czar — sit back and wait.';
    container.appendChild(msg);
    return;
  }

  if (submitted || phase === 'judging' || phase === 'results' || phase === 'ended') {
    selectedCards = [];
    updateSubmitBtn();
  }

  myHand.forEach(text => {
    const card = document.createElement('div');
    card.className = 'card card-white';
    card.innerHTML = `<div class="card-text">${esc(text)}</div>`;
    if (selectedCards.includes(text)) card.classList.add('selected');
    if (phase === 'picking' && !submitted && !isCzar) {
      card.addEventListener('click', () => toggleCard(text, card));
    } else {
      card.style.cursor = 'default';
    }
    container.appendChild(card);
  });

  updateSubmitBtn();
}

function toggleCard(text, el) {
  const idx = selectedCards.indexOf(text);
  if (idx === -1) {
    if (selectedCards.length < blanksNeeded) {
      selectedCards.push(text);
      el.classList.add('selected');
    } else {
      showToast(`Pick exactly ${blanksNeeded} card${blanksNeeded > 1 ? 's' : ''}`);
    }
  } else {
    selectedCards.splice(idx, 1);
    el.classList.remove('selected');
  }
  updateSubmitBtn();
}

function updateSubmitBtn() {
  const btn = $('submitBtn');
  btn.disabled = selectedCards.length !== blanksNeeded;
  btn.querySelector('.btn-text').textContent = `PLAY ${selectedCards.length}/${blanksNeeded} CARD${blanksNeeded > 1 ? 'S' : ''}`;
}

$('submitBtn').addEventListener('click', () => {
  if (selectedCards.length !== blanksNeeded) return;
  socket.emit('submitCards', { cards: [...selectedCards] });
  selectedCards = [];
  $('handActions').style.display = 'none';
  showToast('🃏 Cards submitted!');
});

$('clearSelBtn').addEventListener('click', () => {
  selectedCards = [];
  renderHand();
});

// ─── Toast ────────────────────────────────────────────────────────────────────
let toastTimer;
function showToast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3000);
}

function esc(str) {
  return String(str)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;')
    .replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
