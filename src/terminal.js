import readline from 'node:readline';

readline.emitKeypressEvents(process.stdin);
let promptQueue = Promise.resolve();
let promptState = null;
let dashboardState = null;
let dashboardReady = false;
let lastRenderedRows = null;

const ANSI = {
  reset: '\x1b[0m', cyan: '\x1b[36m', magenta: '\x1b[35m', green: '\x1b[32m',
  yellow: '\x1b[33m', dim: '\x1b[2m', bold: '\x1b[1m'
};
const paint = (color, value) => `${color}${value}${ANSI.reset}`;
const fit = (value, width = 76) => {
  const text = String(value ?? '').replace(/[\r\n]/g, ' ');
  const visible = text.replace(/\x1b\[[0-9;]*m/g, '');
  return visible.length > width ? `${text.slice(0, width)}` : text + ' '.repeat(width - visible.length);
};
const isBoosting = status => status === 'BOOSTING' || status === 'ONLINE';

function dashboardRows(state) {
  const width = Math.max(54, Math.min(100, (process.stdout.columns || 80) - 2));
  const inner = width - 2;
  const border = paint(ANSI.cyan, `+${'-'.repeat(inner)}+`);
  const line = value => `${paint(ANSI.cyan, '|')} ${fit(value, inner - 2)} ${paint(ANSI.cyan, '|')}`;
  const centered = value => value.padStart(Math.floor((inner - 2 + value.length) / 2)).padEnd(inner - 2);
  const title = 'Steam Hour Boost by Zyphyne';
  const link = 'https://steamcommunity.com/id/Zyphyne';
  const rows = [
    border,
    line(paint(ANSI.bold + ANSI.magenta, centered(`--> ${title} <--`))),
    line(paint(ANSI.dim, centered(link))),
    border,
    '',
    `${paint(ANSI.yellow, 'CLI Timer      :')} ${paint(ANSI.bold + ANSI.green, state.appTimer)}`,
    '',
    `${paint(ANSI.yellow, 'Boosting Timer :')} ${paint(ANSI.bold + ANSI.green, state.boostTimer)}`,
    '',
    `${paint(ANSI.cyan, 'ACCOUNT')} : ${paint(ANSI.bold, state.accountName)}`,
    '',
    `${paint(ANSI.cyan, 'STATUS')}  : ${paint(isBoosting(state.status) ? ANSI.green : ANSI.yellow, state.status)}`,
    '',
    `${paint(ANSI.yellow, 'Disconnect Counter    :')} ${state.disconnectCount}`,
    `${paint(ANSI.yellow, 'Reconnect Attempt     :')} ${state.reconnectAttempts}`,
    `${paint(ANSI.yellow, 'Successful Reconnects :')} ${state.successfulReconnects}`,
    '',
    fit(state.message, width),
    '',
    ...(isBoosting(state.status) ? [paint(ANSI.dim, 'Press CTRL + C to stop ...')] : [])
  ];
  if (promptState) rows.push(`${promptState.question}${promptState.masked}`);
  return rows;
}

function renderScreen() {
  if (!dashboardReady || !dashboardState || !process.stdout.isTTY) return;
  const rows = dashboardRows(dashboardState);
  const output = process.stdout;
  const writeRow = (rowNumber, value) => {
    readline.cursorTo(output, 0, rowNumber - 1);
    readline.clearLine(output, 0);
    output.write(value);
  };

  if (lastRenderedRows === null) {
    output.write('\x1b[?25l\x1b[2J\x1b[H');
    rows.forEach((value, index) => {
      if (index > 0) output.write('\n');
      output.write(value);
    });
    output.write('\n');
    lastRenderedRows = [...rows];
  } else {
    // Dashboard rows never move: update the exact existing line, rather than
    // printing a new line. Node's readline helpers emit the cursor/clear
    // sequences used by Windows terminals.
    const fixedRows = [1, 2, 3, 4, 6, 8, 10, 12, 14, 15, 16, 18, 20];
    for (const rowNumber of fixedRows) {
      const current = rows[rowNumber - 1] ?? '';
      const previous = lastRenderedRows[rowNumber - 1] ?? '';
      if (current !== previous) writeRow(rowNumber, current);
    }

    // The prompt occupies a temporary row beneath the dashboard. Remove it
    // cleanly when the user submits the password/Guard code; never retain a
    // transcript of masked credentials on screen.
    if (lastRenderedRows.length > rows.length) {
      for (let row = rows.length + 1; row <= lastRenderedRows.length; row += 1) {
        if (!fixedRows.includes(row)) writeRow(row, '');
      }
    }
    lastRenderedRows = [...rows];
  }

  if (promptState) {
    const promptRow = rows.length;
    const promptColumn = promptState.question.length + promptState.masked.length;
    readline.cursorTo(output, Math.min(promptColumn, (output.columns || 80) - 1), promptRow - 1);
  } else {
    readline.cursorTo(output, 0, Math.max(rows.length, 20));
  }
}

export function drawDashboard(state) {
  dashboardState = { ...state };
  dashboardReady = true;
  if (!process.stdout.isTTY) {
    const rows = dashboardRows(dashboardState);
    process.stdout.write(`\nSteam Hour Boost by Zyphyne\n${rows.filter(Boolean).join('\n')}\n`);
    return;
  }
  lastRenderedRows = null;
  renderScreen();
}

export function clearAuthPrompts() {
  promptState = null;
  renderScreen();
}

export function updateDashboard(state) {
  dashboardState = { ...(dashboardState ?? {}), ...state };
  if (!process.stdout.isTTY) return;
  renderScreen();
}

function maskedPrompt(question, mask = 'X') {
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    const output = process.stdout;
    if (!input.isTTY || typeof input.setRawMode !== 'function') {
      promptState = { question, masked: '' };
      renderScreen();
      const rl = readline.createInterface({ input, output });
      rl.question(question, answer => {
        rl.close();
        promptState = null;
        renderScreen();
        resolve(answer.trim());
      });
      return;
    }

    let answer = '';
    const wasRaw = Boolean(input.isRaw);
    let finished = false;
    const redrawPrompt = () => {
      if (!promptState) return;
      promptState.masked = mask.repeat(answer.length);
      renderScreen();
    };
    const cleanup = () => {
      if (finished) return;
      finished = true;
      input.off('keypress', onKeypress);
      try { input.setRawMode(wasRaw); } catch {}
      input.pause();
      promptState = null;
      renderScreen();
    };
    const onKeypress = (character, key = {}) => {
      if (finished) return;
      if (key.ctrl && key.name === 'c') {
        cleanup();
        reject(new Error('Input cancelled.'));
      } else if (key.name === 'return' || key.name === 'enter') {
        const result = answer.trim();
        cleanup();
        resolve(result);
      } else if (key.name === 'backspace' || key.name === 'delete') {
        if (answer.length) answer = answer.slice(0, -1);
        redrawPrompt();
      } else if (!key.ctrl && !key.meta && typeof character === 'string' && character.length === 1 && character >= ' ') {
        answer += character;
        redrawPrompt();
      }
    };

    promptState = { question, masked: '' };
    input.pause();
    try {
      input.setRawMode(true);
      input.on('keypress', onKeypress);
      renderScreen();
      input.resume();
    } catch (error) {
      input.off('keypress', onKeypress);
      promptState = null;
      try { input.setRawMode(wasRaw); } catch {}
      reject(error);
    }
  });
}

export function askMasked(question, mask = 'X') {
  const next = promptQueue.then(() => maskedPrompt(question, mask));
  promptQueue = next.catch(() => {});
  return next;
}

export function closeTerminal() {
  try { if (process.stdin.isTTY && process.stdin.isRaw) process.stdin.setRawMode(false); } catch {}
  if (process.stdout.isTTY) process.stdout.write('\x1b[?25h\x1b[0m\n');
}
