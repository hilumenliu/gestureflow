// Gesture recognition: turns a raw mouse trail into a gesture key.
//
// Pipeline:
//   1. drop jitter (movements under ~3px)
//   2. measure direction from a tracking anchor, not from the previous point,
//      so hand tremor does not invent corners
//   3. commit a direction only after the trail has travelled minSegment px
//      away from the anchor
//   4. merge consecutive identical directions ("RRRR" -> "R")
//   5. detect circles separately via signed area, since a circle's direction
//      sequence does not identify it
//
// This file runs in the content script and in the options page (for the
// gesture recorder), so it must not touch extension APIs.
(function () {
  const MG = (globalThis.MG = globalThis.MG || {});

  const JITTER_PX = 3;
  const CORNER_RAD = (40 * Math.PI) / 180;  // a turn sharper than this is a corner
  const ANGLE_SMOOTHING = 0.35;             // resists gradual drift into corners
  const CLOSE_RATIO = 0.25;      // start/end gap vs path length for a circle
  const MIN_CIRCLE_PATH = 70;    // px, shorter than this is never a deliberate loop
  const MIN_CIRCLE_TURN = (300 * Math.PI) / 180;  // must go ~right around
  const MIN_CIRCLE_FILL = 0.22;   // area vs the area the loop's path could enclose

  // Quantize a movement vector to one of MG.DIRS.
  //
  // Screen y grows downward, so we negate dy to get a standard math angle
  // (0 = right, +PI/2 = up). DIRS is ordered clockwise from Up starting at
  // index 0, which means index = round(2 - angle / 45deg).
  function toDirection(dx, dy) {
    const angle = Math.atan2(-dy, dx);
    const step = Math.PI / 4;
    const idx = ((2 - Math.round(angle / step)) % 8 + 8) % 8;
    return MG.DIRS[idx];
  }

  // Smallest absolute difference between two angles, in radians.
  function angleDiff(a, b) {
    let d = (a - b) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return Math.abs(d);
  }

  // Move the current angle a fraction of the way toward target, wrapping
  // correctly across the +/-PI seam.
  function blendAngle(current, target, t) {
    let d = target - current;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return current + d * t;
  }

  // Shoelace formula. Returns a negative area for clockwise loops on screen,
  // because screen y points down.
  function signedArea(points) {
    let sum = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      sum += a.x * b.y - b.x * a.y;
    }
    return sum / 2;
  }

  // Total signed turning along the trail, in radians. A closed loop that
  // really went round accumulates several times PI; an out-and-back wiggle
  // cancels out and stays near zero. This is what makes circle detection
  // independent of how many segments the corner logic happened to commit.
  function totalTurning(points) {
    let sum = 0;
    for (let i = 2; i < points.length; i++) {
      const a1 = Math.atan2(-(points[i - 1].y - points[i - 2].y), points[i - 1].x - points[i - 2].x);
      const a2 = Math.atan2(-(points[i].y - points[i - 1].y), points[i].x - points[i - 1].x);
      let d = a2 - a1;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      sum += d;
    }
    return sum;
  }

  const MAX_SEGMENTS = 4;

  class Recognizer {
    #points = [];
    #segments = [];
    #pathLen = 0;
    #anchor = null;        // reference point the current direction is measured from
    #lastCommitted = null;
    #angle = null;         // smoothed angle of the segment in progress
    #dev = null;           // candidate turn awaiting confirmation: {angle,x,y}
    #origin = null;
    #minSegment = 40;

    constructor(options = {}) {
      this.#minSegment = options.minSegment ?? 40;
    }

    reset(x, y) {
      this.#points = [];
      this.#segments = [];
      this.#pathLen = 0;
      this.#lastCommitted = null;
      this.#origin = x == null ? null : { x, y };
      this.#anchor = x == null ? null : { x, y };
      this.#angle = null;
      this.#dev = null;
      if (x != null) this.#points.push({ x, y });
    }

    get points() { return this.#points; }
    get segments() { return this.#segments; }
    get distance() { return this.#pathLen; }

    // Best guess so far, for the live hint under the cursor.
    get liveKey() {
      return this.#segments.length ? this.#segments.join('>') : null;
    }

    // Live preview may indicate a circle before mouseup, without committing a result.
    get previewKey() { return this.#detectCircle() || this.liveKey; }

    #commit(dir, x, y) {
      const last = this.#segments[this.#segments.length - 1];
      if (last !== dir && this.#segments.length < MAX_SEGMENTS) this.#segments.push(dir);
      this.#lastCommitted = this.#segments[this.#segments.length - 1] || dir;
      this.#anchor = { x, y };
      return this.#segments.join('>');
    }

    /**
     * Feed one mousemove. Returns the gesture key if the trail just became
     * recognisable, otherwise null.
     */
    move(x, y) {
      const pts = this.#points;
      const prev = pts[pts.length - 1];
      const stepDist = prev ? Math.hypot(x - prev.x, y - prev.y) : 0;

      if (prev && stepDist < JITTER_PX) {
        return null;
      }

      if (this.#origin == null) {
        this.#origin = { x, y };
        this.#anchor = { x, y };
      }
      pts.push({ x, y });
      this.#pathLen += stepDist;

      // Direction is measured from the anchor, which only advances once the
      // committed direction has been sustained. This is what keeps a shaky
      // hand from producing a zig-zag of bogus corners.
      const dx = x - this.#anchor.x;
      const dy = y - this.#anchor.y;
      const anchorDist = Math.hypot(dx, dy);

      // First segment: wait for full minSegment so tiny twitches never arm a direction.
      if (this.#angle === null) {
        if (anchorDist < this.#minSegment) return null;
        this.#angle = Math.atan2(-dy, dx);
        return this.#commit(toDirection(dx, dy), x, y);
      }

      // A candidate turn exists. Measure progress from where the turn actually
      // began (#dev) so leftover motion before the bend does not bias the new leg.
      if (this.#dev !== null) {
        const ddx = x - this.#dev.x;
        const ddy = y - this.#dev.y;
        const devDist = Math.hypot(ddx, ddy);
        const turnDir = devDist >= JITTER_PX ? Math.atan2(-ddy, ddx) : this.#dev.angle;

        if (angleDiff(turnDir, this.#dev.angle) < CORNER_RAD) {
          if (devDist >= this.#minSegment) {
            this.#angle = turnDir;
            this.#dev = null;
            return this.#commit(toDirection(ddx, ddy), x, y);
          }
          return null;
        }

        const cont = Math.atan2(-dy, dx);
        if (angleDiff(cont, this.#angle) < CORNER_RAD) {
          // Went back the way it came; abandon the turn.
          this.#dev = null;
          if (anchorDist >= this.#minSegment) {
            this.#angle = blendAngle(this.#angle, cont, ANGLE_SMOOTHING);
            this.#anchor = { x, y };
          }
          return null;
        }

        // Different direction again: re-anchor the candidate from here.
        this.#dev = { angle: turnDir, x: prev.x, y: prev.y };
        return null;
      }

      // Start watching for a corner earlier than a full minSegment so multi-segment
      // gestures do not require ~2x minSegment travel before reacting.
      const turnDetect = Math.max(14, Math.round(this.#minSegment * 0.42));
      if (anchorDist < turnDetect) return null;

      const cont = Math.atan2(-dy, dx);

      if (angleDiff(cont, this.#angle) < CORNER_RAD) {
        // Same direction, just not perfectly straight. Advance anchor only after
        // a full minSegment so small tremors cannot erode the heading.
        if (anchorDist >= this.#minSegment) {
          this.#angle = blendAngle(this.#angle, cont, ANGLE_SMOOTHING);
          this.#anchor = { x, y };
        }
        return null;
      }

      // A turn may be starting. Measure it from the previous point, not from
      // the old anchor, so the candidate starts where the bend actually is.
      this.#dev = { angle: Math.atan2(-(y - prev.y), x - prev.x), x: prev.x, y: prev.y };
      return null;
    }

    /**
     * Final recognition on mouseup. Returns a gesture key, or null when the
     * trail was too short to mean anything.
     */
    finish() {
      if (this.#segments.length === 0) return null;

      const circle = this.#detectCircle();
      if (circle) return circle;

      // A corner the user started but did not have time to finish still
      // counts, provided it is a genuine turn and not a leftover wobble.
      if (this.#lastCommitted == null) return null;

      const last = this.#points[this.#points.length - 1];
      let dx = last.x - this.#anchor.x;
      let dy = last.y - this.#anchor.y;
      if (this.#dev !== null) {
        const ddx = last.x - this.#dev.x;
        const ddy = last.y - this.#dev.y;
        if (Math.hypot(ddx, ddy) >= Math.hypot(dx, dy)) {
          dx = ddx;
          dy = ddy;
        }
      }
      // Deliberately strict: a turn only counts here if it is as long and as
      // sharp as one committed during move(). Releasing the mouse with the
      // hand drifting is the single biggest source of phantom second
      // segments, and a missed gesture is far less annoying than a wrong one.
      if (Math.hypot(dx, dy) >= this.#minSegment && this.#segments.length < MAX_SEGMENTS) {
        const cont = Math.atan2(-dy, dx);
        const dir = toDirection(dx, dy);
        if (angleDiff(cont, this.#angle) >= CORNER_RAD && dir !== this.#segments[this.#segments.length - 1]) {
          this.#segments.push(dir);
        }
      }

      return this.#segments.join('>');
    }

    // A circle is judged purely from the shape of the trail: it must come
    // back near where it started, must have gone right around, and must
    // enclose a decent chunk of the area its own path could enclose.
    //
    // Every threshold here is relative to the trail itself. An absolute
    // pixel threshold would make the same gesture recognise differently
    // depending on how big the user drew it, which is exactly the bug that
    // made circles recordable in the options box but unusable on a page.
    #detectCircle() {
      const pts = this.#points;
      if (pts.length < 8 || !this.#origin) return null;

      const len = this.distance;
      if (len < MIN_CIRCLE_PATH) return null;

      const end = pts[pts.length - 1];
      const gap = Math.hypot(end.x - this.#origin.x, end.y - this.#origin.y);
      if (gap > len * CLOSE_RATIO) return null;

      const turning = totalTurning(pts);
      if (Math.abs(turning) < MIN_CIRCLE_TURN) return null;

      // Radius implied by the path length, then require the enclosed area to
      // be a real fraction of the disc that radius would describe. This
      // rejects thin out-and-back shapes no matter how long they are.
      const impliedR = len / (2 * Math.PI);
      const area = Math.abs(signedArea(pts));
      if (area < Math.PI * impliedR * impliedR * MIN_CIRCLE_FILL) return null;

      return signedArea(pts) < 0 ? 'CW' : 'CCW';
    }
  }

  // Render a gesture key as arrows, for the options UI and the live hint.
  // Segments are joined with a middle dot rather than another arrow, because
  // an arrow separator is indistinguishable from the right-arrow direction.
  function keyToArrows(key) {
    if (!key) return '';
    if (key === 'CW' || key === 'CCW') return MG.CIRCLE_LABELS[key] || key;
    return key.split('>').map((d) => MG.DIR_LABELS[d] || d).join('  \u00b7  ');
  }

  MG.Recognizer = Recognizer;
  MG.keyToArrows = keyToArrows;
})();
