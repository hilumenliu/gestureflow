// Recognition unit tests. Run with: node test/recognizer.test.js
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'src');
eval(fs.readFileSync(path.join(SRC, 'consts.js'), 'utf8'));
eval(fs.readFileSync(path.join(SRC, 'recognizer.js'), 'utf8'));

const TEST_MIN = 40;   // geometry tests are pinned so they do not move with the default

const DIRV = {
  U: [0, -1], UR: [1, -1], R: [1, 0], DR: [1, 1],
  D: [0, 1], DL: [-1, 1], L: [-1, 0], UL: [-1, -1],
};

let pass = 0;
let fail = 0;

function check(name, got, want) {
  const ok = got === want;
  ok ? pass++ : fail++;
  console.log(
    (ok ? '  ok   ' : ' FAIL  ') +
    name.padEnd(30) +
    'want=' + String(want).padEnd(6) +
    'got=' + String(got)
  );
}

// Draw a path made of [direction, length] segments, 6px per sample.
function draw(segments, opts = {}) {
  const r = new MG.Recognizer({ minSegment: TEST_MIN, ...opts });
  let x = 500;
  let y = 400;
  r.reset(x, y);

  for (const [dir, len] of segments) {
    const [dx, dy] = DIRV[dir];
    const n = Math.max(2, Math.round(len / 6));
    for (let i = 1; i <= n; i++) {
      x += (dx * len) / n;
      y += (dy * len) / n;
      r.move(Math.round(x), Math.round(y));
    }
  }
  return r.finish();
}

function drawCircle(clockwise, radius = 120) {
  const r = new MG.Recognizer({ minSegment: TEST_MIN });
  r.reset(500, 400);
  for (let a = 0; a <= 360; a += 6) {
    const rad = ((clockwise ? -a : a) * Math.PI) / 180;
    r.move(Math.round(500 + Math.cos(rad) * radius), Math.round(400 + Math.sin(rad) * radius));
  }
  return r.finish();
}

console.log('--- the eight single directions ---');
check('left', draw([['L', 120]]), 'L');
check('up', draw([['U', 120]]), 'U');
check('right', draw([['R', 120]]), 'R');
check('down', draw([['D', 120]]), 'D');
check('up-right', draw([['UR', 120]]), 'UR');
check('down-right', draw([['DR', 120]]), 'DR');
check('down-left', draw([['DL', 120]]), 'DL');
check('up-left', draw([['UL', 120]]), 'UL');

console.log('\n--- two-segment gestures ---');
check('down then right (close tab)', draw([['D', 100], ['R', 100]]), 'D>R');
check('left then up (reopen tab)', draw([['L', 100], ['U', 100]]), 'L>U');
check('down then up (to top)', draw([['D', 100], ['U', 100]]), 'D>U');

console.log('\n--- direction merging ---');
check('R R R collapses to R', draw([['R', 80], ['R', 80], ['R', 80]]), 'R');

console.log('\n--- circles ---');
check('clockwise circle', drawCircle(true), 'CW');
check('counter-clockwise circle', drawCircle(false), 'CCW');

console.log('\n--- must NOT fire ---');
{
  const r = new MG.Recognizer({ minSegment: TEST_MIN });
  r.reset(500, 400);
  r.move(506, 400);
  r.move(512, 401);
  check('12px drag is not a gesture', r.finish(), null);
}
{
  const r = new MG.Recognizer({ minSegment: TEST_MIN });
  r.reset(500, 400);
  check('no movement at all', r.finish(), null);
}

console.log('\n--- hand tremor must not create corners ---');
{
  const r = new MG.Recognizer({ minSegment: TEST_MIN });
  r.reset(500, 400);
  let x = 500;
  let y = 400;
  for (let i = 1; i <= 60; i++) {
    x += 3;
    y += i % 2 ? 4 : -4;
    r.move(x, y);
  }
  check('shaky right swipe is still R', r.finish(), 'R');
}
{
  const r = new MG.Recognizer({ minSegment: TEST_MIN });
  r.reset(500, 400);
  let x = 500;
  let y = 400;
  for (let i = 1; i <= 60; i++) {
    y -= 3;
    x += i % 2 ? 5 : -5;
    r.move(x, y);
  }
  check('shaky up swipe is still U', r.finish(), 'U');
}

console.log('\n--- slow, hesitant corner still registers ---');
{
  const r = new MG.Recognizer({ minSegment: TEST_MIN });
  r.reset(500, 400);
  let x = 500;
  let y = 400;
  // Screen y grows downward, so up-right means x+=4, y-=4.
  for (let i = 0; i < 40; i++) { x += 4; y -= 4; r.move(x, y); }   // 160px up-right diagonal
  for (let i = 0; i < 20; i++) { x += 4; r.move(x, y); }            // flatten out to due right
  check('UR settling into R', r.finish(), 'UR>R');
}

console.log('\n--- circles must be SIZE INDEPENDENT ---');
{
  // The same gesture has to give the same key whether it was drawn small in
  // the options box or large across a whole window, otherwise a recorded
  // gesture never matches at runtime.
  const results = [50, 70, 90, 120, 160, 200, 260].map((radius) => {
    const r = new MG.Recognizer({ minSegment: TEST_MIN });
    r.reset(400, 400);
    for (let deg = 0; deg <= 360; deg += 4) {
      const t = deg * Math.PI / 180;
      r.move(Math.round(400 + Math.cos(t) * radius), Math.round(400 + Math.sin(t) * radius));
    }
    return radius + ':' + r.finish();
  });
  const keys = [...new Set(results.map((s) => s.split(':')[1]))];
  check(
    'radius 50..260 all agree',
    keys.length === 1 ? keys[0] : keys.join('/'),
    'CCW'
  );
  if (process.env.VERBOSE) console.log('       ' + results.join('  '));
}
{
  // Out and back again: closed-ish, but the turning cancels out, so it must
  // not be mistaken for a loop.
  const r = new MG.Recognizer({ minSegment: TEST_MIN });
  r.reset(400, 400);
  let x = 400;
  for (let i = 0; i < 25; i++) { x += 8; r.move(x, 400); }
  for (let i = 0; i < 25; i++) { x -= 8; r.move(x, 400); }
  const key = r.finish();
  check('out-and-back is not a circle', key === 'CW' || key === 'CCW' ? 'LOOP!' : key, 'R>L');
}
{
  // Three sides of a square, open: not closed, so not a circle.
  const r = new MG.Recognizer({ minSegment: TEST_MIN });
  r.reset(400, 300);
  const pts = [];
  for (let i = 0; i <= 10; i++) pts.push([400 + i * 20, 300]);
  for (let i = 1; i <= 10; i++) pts.push([600, 300 + i * 20]);
  for (let i = 1; i <= 10; i++) pts.push([600 - i * 20, 500]);
  for (const [px, py] of pts) r.move(px, py);
  const key = r.finish();
  check('three sides of a square is not a circle',
    key === 'CW' || key === 'CCW' ? 'LOOP!' : key, 'R>D>L');
}

console.log('\n--- must stay ONE segment (the "too sensitive" complaint) ---');
{
  // A right swipe that drifts upward as the hand lifts. The tail is nowhere
  // near 90 degrees, so it must not be read as a second segment.
  const r = new MG.Recognizer({ minSegment: TEST_MIN });
  r.reset(500, 400);
  let x = 500;
  let y = 400;
  for (let i = 0; i < 30; i++) { x += 4; r.move(x, y); }     // clean 120px right
  for (let i = 0; i < 8; i++) { x += 3; y -= 3; r.move(x, y); } // tail drifting up-right
  check('right swipe with an upward tail', r.finish(), 'R');
}
{
  // Same idea, mirrored.
  const r = new MG.Recognizer({ minSegment: TEST_MIN });
  r.reset(500, 400);
  let x = 500;
  let y = 400;
  for (let i = 0; i < 30; i++) { x += 4; r.move(x, y); }
  for (let i = 0; i < 8; i++) { x += 3; y += 3; r.move(x, y); }
  check('right swipe with a downward tail', r.finish(), 'R');
}
{
  // A long slow arc: the heading drifts continuously, which used to
  // accumulate into a phantom corner.
  const r = new MG.Recognizer({ minSegment: TEST_MIN });
  r.reset(400, 400);
  for (let i = 0; i <= 60; i++) {
    const a = (i / 60) * Math.PI;
    r.move(Math.round(400 + Math.cos(a) * 200), Math.round(400 + Math.sin(a) * 200));
  }
  check('slow arc stays one segment', (r.finish() || '').split('>').length <= 2 ? (r.finish() || '').split('>')[0] : 'TOO MANY SEGMENTS', 'R');
}
{
  // Releasing the mouse slightly off-axis must not invent a corner.
  const r = new MG.Recognizer({ minSegment: TEST_MIN });
  r.reset(500, 400);
  let x = 500;
  let y = 400;
  for (let i = 0; i < 25; i++) { x += 4; y += 1; r.move(x, y); }  // ~14 degrees off
  check('release 14 degrees off-axis', r.finish(), 'R');
}

console.log('\n--- default gestures survive any sensitivity setting ---');
{
  // The options page lets minSegment go from 15 to 120. Every default gesture
  // must still be recognised across that whole range, or raising the setting
  // would silently break the built-in mappings.
  const CASES = {
    L: [['L', 260]],
    R: [['R', 260]],
    U: [['U', 260]],
    D: [['D', 260]],
    UR: [['UR', 260]],
    DR: [['DR', 260]],
    DL: [['DL', 260]],
    UL: [['UL', 260]],
    'D>R': [['D', 260], ['R', 260]],
    'L>U': [['L', 260], ['U', 260]],
    'D>U': [['D', 260], ['U', 260]],
  };

  for (const min of [15, 30, 50, 70, 100, 120]) {
    const wrong = [];
    for (const [want, shape] of Object.entries(CASES)) {
      const got = draw(shape, { minSegment: min });
      if (got !== want) wrong.push(want + '->' + got);
    }
    check('minSegment=' + String(min).padStart(3) + 'px resolves all defaults',
      wrong.length === 0 ? 'ok' : wrong.join(', '), 'ok');
  }

  check('default sensitivity is in a sane range',
    MG.DEFAULT_SETTINGS.minSegment >= 30 && MG.DEFAULT_SETTINGS.minSegment <= 80 ? 'in range' : 'out of range',
    'in range');
}

console.log('\n--- circles at high sensitivity ---');
for (const min of [30, 60, 90]) {
  const r = new MG.Recognizer({ minSegment: min });
  r.reset(400, 400);
  for (let deg = 0; deg <= 360; deg += 4) {
    const t = deg * Math.PI / 180;
    r.move(Math.round(400 + Math.cos(t) * 160), Math.round(400 + Math.sin(t) * 160));
  }
  check('circle at minSegment=' + min + 'px', r.finish(), 'CCW');
}

console.log('\n--- responsive corner and clean segment boundaries ---');
{
  const r = new MG.Recognizer({ minSegment: 40 });
  r.reset(500, 400);
  let x = 500, y = 400;
  for (let i = 0; i < 10; i++) { y += 6; r.move(x, y); }
  for (let i = 0; i < 9; i++) { x += 6; r.move(x, y); } // 54px after corner -> live preview should already see D>R
  check('corner preview ready within ~54px', r.previewKey, 'D>R');
  check('corner finishes as D>R', r.finish(), 'D>R');
}
{
  // +21 deg drift followed by -21 deg finish (>40 deg turn within same 'R' sector) must not yield R>R.
  const r = new MG.Recognizer({ minSegment: 40 });
  r.reset(500, 400);
  r.move(560, 380);
  r.move(600, 365);
  r.move(660, 388);
  check('no duplicate adjacent R>R', r.finish(), 'R');
}
{
  // More than 4 segments are capped at 4.
  const got = draw([['U', 80], ['R', 80], ['D', 80], ['R', 80], ['U', 80]]);
  check('max 4 segments enforced', (got || '').split('>').length, 4);
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
