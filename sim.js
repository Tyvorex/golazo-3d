// Football simulation: ball physics, dribbling, tackling, AI. No DOM / no three.js, so it can be tested in node.
export const C = { L: 70, W: 44, GW: 8, GH: 2.6, GD: 2.6, BR: 0.32 };
const G = 9.81;
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const hyp = Math.hypot;
const goalX = (team) => (team === 0 ? C.L / 2 : -C.L / 2); // goal this team attacks
const ownGoalX = (team) => -goalX(team);
const adir = (team) => (team === 0 ? 1 : -1);

const FORM = [
  ['GK', -32.5, 0],
  ['DEF', -17, 0],
  ['MIDL', -6, -11],
  ['MIDR', -6, 11],
  ['FWD', 7, 0],
];
const KICKOFF = { GK: [-32.5, 0], DEF: [-15, 0], MIDL: [-8, -10], MIDR: [-8, 10], FWD: [-1.2, 0] };

function mkPlayer(team, k, i) {
  const [role, hx, hz] = FORM[i];
  const s = adir(team);
  return {
    id: team * 5 + i, team, role, i,
    x: hx * s, z: hz * s * (team ? -1 : 1) * (team ? -1 : 1), vx: 0, vz: 0, fx: s, fz: 0,
    hx: hx * s, hz,
    lock: 0, touchT: 0, act: null, stun: 0, recover: 0, wantSprint: false, mx: 0, mz: 0,
    aiT: Math.random() * 0.15, tx: hx * s, tz: hz, tackCool: rnd(0.2, 1), speedMult: 1,
    anim: { kick: 0, touch: 0 }, tilt: 0, dive: null, holdT: 0, plan: null, run: 0,
  };
}

export class Sim {
  constructor(opts = {}) {
    this.opts = Object.assign({ difficulty: 1, seconds: 180, humanTeam: 0 }, opts);
    this.events = [];
    this.newMatch();
  }
  newMatch() {
    this.score = [0, 0];
    this.time = this.opts.seconds;
    this.players = [];
    for (let t = 0; t < 2; t++) for (let i = 0; i < 5; i++) this.players.push(mkPlayer(t, 0, i));
    this.ball = { x: 0, y: C.BR, z: 0, vx: 0, vy: 0, vz: 0, wy: 0, owner: null, last: null, lastTeam: null, rollQ: null, inNet: false, scored: false };
    this.input = { mx: 0, mz: 0, sprint: false, shootHeld: false, charge: 0 };
    this.req = null; // queued kick request for human
    this.ctrl = null;
    this.phase = 'ready'; this.phaseT = 1.6;
    this.kickoffTeam = 0;
    this.diffMul = this.opts.difficulty;
    this.placeKickoff(0);
    this.lastScorer = null;
    this.acc = 0; this.clock = 0;
    this.poss = [0, 0];
  }
  placeKickoff(team) {
    this.kickoffTeam = team;
    for (const p of this.players) {
      const s = adir(p.team);
      const k = KICKOFF[p.role];
      p.x = k[0] * s; p.z = k[1]; p.vx = p.vz = 0; p.fx = s; p.fz = 0; p.act = null; p.dive = null; p.stun = p.recover = 0; p.lock = 0; p.tilt = 0; p.plan = null;
      p.tx = p.x; p.tz = p.z;
    }
    const b = this.ball;
    Object.assign(b, { x: 0, y: C.BR, z: 0, vx: 0, vy: 0, vz: 0, wy: 0, owner: null, inNet: false, scored: false });
    this.req = null;
    if (this.opts.humanTeam === team) {
      const f = this.players.find((p) => p.team === team && p.role === 'FWD');
      this.ctrl = f;
    } else if (!this.ctrl || this.ctrl.team !== this.opts.humanTeam) {
      this.ctrl = this.players.find((p) => p.team === this.opts.humanTeam && p.role === 'FWD');
    }
    if (this.opts.humanTeam !== team) this.ctrl = this.players.find((p) => p.team === this.opts.humanTeam && p.role === 'MIDL');
  }

  // ---------- human API ----------
  setInput(mx, mz, sprint) { this.input.mx = mx; this.input.mz = mz; this.input.sprint = sprint; }
  shootDown() { this.input.shootHeld = true; this.input.charge = 0; }
  shootUp() {
    if (!this.input.shootHeld) return;
    this.input.shootHeld = false;
    const pw = clamp(0.25 + this.input.charge / 0.85, 0.25, 1);
    this.queue('shoot', pw);
  }
  pass() { this.queue('pass', 0.5); }
  lob() { this.queue('lob', 0.6); }
  tackle() { if (this.ctrl && !this.ctrl.act && this.ctrl.recover <= 0) this.startTackle(this.ctrl); }
  queue(kind, power) { this.req = { kind, power, t: 0.35, finesse: this.input.sprint }; }
  switchPlayer() {
    const b = this.ball; let best = null, bd = 1e9;
    for (const p of this.players) {
      if (p.team !== this.opts.humanTeam || p.role === 'GK' || p === this.ctrl) continue;
      const d = hyp(p.x - b.x, p.z - b.z);
      if (d < bd) { bd = d; best = p; }
    }
    if (best) { this.ctrl = best; this.manualSwitchT = 1.2; }
  }

  // ---------- main step ----------
  step(dtReal) {
    this.acc += Math.min(dtReal, 0.1);
    const h = 1 / 120;
    while (this.acc >= h) { this.acc -= h; this.tick(h); }
  }
  tick(dt) {
    this.clock += dt;
    if (this.phase === 'end') { this.animOnly(dt); return; }
    if (this.phase === 'ready') {
      this.phaseT -= dt;
      this.animOnly(dt);
      if (this.phaseT <= 0) { this.phase = 'play'; this.events.push({ type: 'whistle' }); }
      return;
    }
    if (this.phase === 'goal') {
      this.phaseT -= dt;
      this.stepBall(dt);
      this.animOnly(dt, true);
      if (this.phaseT <= 0) { this.placeKickoff(1 - this.lastScorer); this.phase = 'ready'; this.phaseT = 1.6; }
      return;
    }
    // play
    this.time -= dt;
    if (this.time <= 0) { this.time = 0; this.phase = 'end'; this.events.push({ type: 'end' }); return; }
    if (this.input.shootHeld) this.input.charge += dt;
    if (this.manualSwitchT > 0) this.manualSwitchT -= dt;
    this.autoSwitch(dt);
    this.humanControl(dt);
    for (const p of this.players) { p.aiT -= dt; if (p !== this.ctrl) { if (p.aiT <= 0) { p.aiT = 0.07 + Math.random() * 0.05; this.think(p); } } }
    this.movePlayers(dt);
    this.ballPlayer(dt);
    this.stepBall(dt);
    this.separate();
    const o = this.ball.owner; if (o) this.poss[o.team] += dt;
  }
  animOnly(dt, celebrate) {
    for (const p of this.players) {
      p.mx = p.mz = 0; p.wantSprint = false;
      if (celebrate && this.phase === 'goal') { if (p.team === this.lastScorer) { /* running celebrate */ } }
      this.integratePlayer(p, dt);
    }
  }

  // ---------- human control ----------
  autoSwitch(dt) {
    const hp = this.ctrl; const b = this.ball;
    if (!hp) return;
    if (this.manualSwitchT > 0) return;
    if (b.owner && b.owner.team === this.opts.humanTeam && b.owner.role !== 'GK') { this.ctrl = b.owner; return; }
    if (this.req || this.input.shootHeld) return;
    this._sw = (this._sw || 0) - dt;
    if (this._sw > 0) return; this._sw = 0.12;
    // predicted ball position
    const px = b.x + b.vx * 0.25, pz = b.z + b.vz * 0.25;
    let best = null, bd = 1e9;
    for (const p of this.players) {
      if (p.team !== this.opts.humanTeam || p.role === 'GK') continue;
      const d = hyp(p.x - px, p.z - pz) - (p === hp ? 2.5 : 0);
      if (d < bd) { bd = d; best = p; }
    }
    if (best && best !== hp) this.ctrl = best;
  }
  humanControl(dt) {
    const p = this.ctrl; if (!p) return;
    const m = hyp(this.input.mx, this.input.mz);
    p.mx = m > 0.15 ? this.input.mx / Math.max(1, m) : 0;
    p.mz = m > 0.15 ? this.input.mz / Math.max(1, m) : 0;
    p.wantSprint = this.input.sprint;
    if (this.req) {
      this.req.t -= dt;
      const b = this.ball;
      if (!p.act && this.reach(p, b, 1.45) && p.lock < 0.12) this.startKick(p, this.req);
      if (this.req && this.req.t <= 0) this.req = null;
    }
  }
  reach(p, b, r) { return hyp(b.x - p.x, b.z - p.z) < r && b.y < 1.1; }

  // ---------- kicks ----------
  startKick(p, req) {
    const m = hyp(p.mx, p.mz);
    let ax, az;
    if (m > 0.2) { ax = p.mx / m; az = p.mz / m; } else { ax = p.fx; az = p.fz; }
    p.act = { type: 'kick', t: 0, rel: 0.13, dur: 0.5, kind: req.kind, power: req.power, ax, az, finesse: !!req.finesse, done: false, fx: ax, fz: az, ai: !!req.ai, tgt: req.tgt, human: p === this.ctrl };
    p.anim.kick = 1;
    this.req = p === this.ctrl ? null : this.req;
    if (p === this.ctrl) this.req = null;
  }
  pressure(p) {
    let d = 99;
    for (const q of this.players) if (q.team !== p.team) d = Math.min(d, hyp(q.x - p.x, q.z - p.z));
    return d;
  }
  releaseKick(p) {
    const a = p.act, b = this.ball;
    if (!this.reach(p, b, 1.6)) return;
    const s = adir(p.team), gx = goalX(p.team);
    let dx = a.ax, dz = a.az, speed, vy, wy = 0, kind = a.kind;
    const press = this.pressure(p);
    const human = a.human;
    let spread = human ? 0.025 : 0.045 / this.diffMul;
    if (kind === 'shoot' || (kind === 'lob' && a.chip)) {
      // aim assist toward goal
      const gdx = gx - p.x, gdz = 0 - p.z, gl = hyp(gdx, gdz);
      let tz;
      if (a.ai) { tz = a.tz; }
      else {
        // pick far corner relative to keeper
        const gk = this.players.find((q) => q.team !== p.team && q.role === 'GK');
        tz = (gk.z > 0 ? -1 : 1) * 2.7;
        // user stick can aim at a post
        if (Math.abs(a.az) > 0.35) tz = Math.sign(a.az) * 3.0 * (adir(p.team));
        if (a.finesse) tz = (Math.sign(tz || 1)) * 3.6;
      }
      const tx = gx, ang = Math.atan2(dz, dx), tang = Math.atan2(tz - p.z, tx - p.x);
      let diff = Math.atan2(Math.sin(tang - ang), Math.cos(tang - ang));
      const cone = human ? 0.6 : 3;
      if (Math.abs(diff) < cone) { const na = ang + diff * (human ? 0.75 : 1); dx = Math.cos(na); dz = Math.sin(na); }
      speed = 13 + 21 * a.power;
      vy = speed * (a.power < 0.75 ? 0.05 + 0.06 * a.power : 0.1 + 0.1 * (a.power - 0.75) * 4 * 0.25);
      if (a.finesse && human) { speed *= 0.82; wy = -Math.sign(dz || 0.01) * 0; }
      if (kind === 'lob') { vy = speed * 0.38; speed *= 0.8; }
      spread += 0.02 * a.power + (press < 2 ? 0.02 : 0);
      if (!a.ai && a.finesse) {
        // curl: aim a bit outside post, spin pulls it in
        const side = Math.sign(tz || 1);
        const ang2 = Math.atan2(dz, dx) + side * 0.07 * -adir(p.team) * -1;
        void ang2;
      }
      this.events.push({ type: 'shot', team: p.team, power: a.power });
    } else {
      // pass: choose teammate
      const t = a.tgt || this.pickPass(p, dx, dz, kind === 'lob');
      let px, pz;
      if (t) {
        const d0 = hyp(t.x - b.x, t.z - b.z);
        const sp0 = clamp(7 + d0 * 0.8, 9, 26);
        const lead = (d0 / sp0) * (kind === 'lob' ? 0.9 : 0.75);
        px = t.x + t.vx * lead; pz = t.z + t.vz * lead;
        px = clamp(px, -C.L / 2 + 1.5, C.L / 2 - 1.5); pz = clamp(pz, -C.W / 2 + 1.5, C.W / 2 - 1.5);
        p.passTarget = t; this.passT = 1.5; this.passTo = t;
      } else {
        const d0 = 14 * (0.5 + a.power);
        px = b.x + dx * d0; pz = b.z + dz * d0;
      }
      const ddx = px - b.x, ddz = pz - b.z, d = hyp(ddx, ddz) || 1;
      dx = ddx / d; dz = ddz / d;
      if (kind === 'lob') {
        const tt = clamp(0.55 + d / 24, 0.8, 2.1);
        speed = (d / tt) * 1.07; vy = 0.5 * G * tt;
        // kicks of lobs land near target
      } else {
        speed = clamp(7 + d * 0.8, 9, 26);
        vy = d > 25 ? 1.2 : 0;
      }
      spread = human ? 0.012 : 0.03 / this.diffMul;
    }
    const ang = Math.atan2(dz, dx) + (Math.random() + Math.random() - 1) * spread * 2;
    b.vx = Math.cos(ang) * speed; b.vz = Math.sin(ang) * speed; b.vy = Math.max(0, vy);
    if (b.y < C.BR + 0.02 && vy < 0.1) b.vy = 0;
    b.wy = wy;
    if (a.kind === 'shoot' && a.finesse && !a.ai) {
      // finesse curl: spin to bend toward the goal centre from the aimed side
      const side = Math.sign((0 - (p.z + dz * 20))) || 1; // curl back toward centre
      b.wy = -side * 38 * Math.sign(b.vx || 1) * -1;
      // rotate aim slightly outward so curl brings it back
      const na = Math.atan2(b.vz, b.vx) - side * 0.085 * Math.sign(b.vx || 1) * -1;
      const sp = hyp(b.vx, b.vz); b.vx = Math.cos(na) * sp; b.vz = Math.sin(na) * sp;
    }
    b.owner = null; b.last = p; b.lastTeam = p.team;
    p.lock = 0.28;
    p.touchT = 0.4;
    this.events.push({ type: 'kick', speed: hyp(b.vx, b.vz), x: b.x, z: b.z, kind: a.kind });
  }
  pickPass(p, dx, dz, lob) {
    let best = null, bs = -1e9;
    const human = p === this.ctrl;
    const opps = this.players.filter((q) => q.team !== p.team);
    const dirA = adir(p.team);
    for (const q of this.players) {
      if (q.team !== p.team || q === p) continue;
      const vx = q.x - p.x, vz = q.z - p.z, d = hyp(vx, vz);
      if (d < 3.5 || d > 48) continue;
      const cos = (vx * dx + vz * dz) / d;
      if (human && cos < 0.55) continue;
      // lane openness
      let open = 20;
      for (const o of opps) {
        const t = clamp(((o.x - p.x) * vx + (o.z - p.z) * vz) / (d * d), 0, 1);
        const lx = p.x + vx * t, lz = p.z + vz * t;
        const od = hyp(o.x - lx, o.z - lz);
        if (!lob || t > 0.9) open = Math.min(open, od);
      }
      let sc;
      if (human) sc = cos * 10 + Math.min(open, 6) * 0.5 - d * 0.03;
      else {
        sc = Math.min(open, 7) * 1.1 + (q.x - p.x) * dirA * 0.18 - d * 0.03 + (q.role === 'GK' ? -20 : 0);
        sc += -hyp(q.x - goalX(p.team), q.z) * 0.05;
        if (open < 1.8) sc -= 8;
      }
      if (sc > bs) { bs = sc; best = q; }
    }
    return best;
  }
  startTackle(p) {
    const sprinting = hyp(p.vx, p.vz) > 6.2 && p.wantSprint;
    const m = hyp(p.mx, p.mz);
    let fx = p.fx, fz = p.fz;
    if (m > 0.3) { fx = p.mx / m; fz = p.mz / m; }
    p.act = { type: sprinting ? 'slide' : 'tackle', t: 0, dur: sprinting ? 0.85 : 0.55, fx, fz, hit: false, done: false };
    this.events.push({ type: 'swish' });
  }

  // ---------- players ----------
  hasBall(p) { return this.ball.owner === p; }
  movePlayers(dt) {
    for (const p of this.players) this.integratePlayer(p, dt);
  }
  integratePlayer(p, dt) {
    p.lock = Math.max(0, p.lock - dt); p.stun = Math.max(0, p.stun - dt); p.recover = Math.max(0, p.recover - dt);
    p.tackCool = Math.max(0, p.tackCool - dt);
    p.anim.kick = Math.max(0, p.anim.kick - dt * 2.2);
    p.anim.touch = Math.max(0, p.anim.touch - dt * 5);
    const diff = p.team === this.opts.humanTeam ? 1 : this.diffMul;
    let maxS = (p.wantSprint ? 7.6 : 5.5) * (p === this.ctrl ? 1 : (p.team === this.opts.humanTeam ? 0.99 : (0.93 + 0.07 * this.diffMul))) * p.speedMult;
    if (this.hasBall(p)) maxS *= p.wantSprint ? 0.92 : 0.95;
    let accel = 24;
    let fixedFace = null;
    const a = p.act;
    let dvx = p.mx * maxS, dvz = p.mz * maxS;
    if (a) {
      a.t += dt;
      if (a.type === 'kick') {
        dvx *= 0.45; dvz *= 0.45; fixedFace = [a.fx, a.fz];
        if (!a.done && a.t >= a.rel) { a.done = true; this.releaseKick(p); }
        if (a.t >= a.dur) p.act = null;
      } else if (a.type === 'tackle') {
        const k = a.t < 0.3 ? 1 : 0;
        dvx = a.fx * 6.8 * k; dvz = a.fz * 6.8 * k; accel = 60; fixedFace = [a.fx, a.fz];
        this.tackleContact(p, a, 1.35);
        if (a.t >= a.dur) { p.act = null; if (!a.hit) p.recover = 0.45; }
      } else if (a.type === 'slide') {
        const k = Math.max(0, 1 - a.t / 0.7);
        dvx = a.fx * 10.5 * k; dvz = a.fz * 10.5 * k; accel = 14; fixedFace = [a.fx, a.fz];
        p.tilt = a.t < 0.12 ? a.t / 0.12 : a.t < 0.55 ? 1 : Math.max(0, 1 - (a.t - 0.55) / 0.3);
        this.tackleContact(p, a, 1.75);
        if (a.t >= a.dur) { p.act = null; p.tilt = 0; if (!a.hit) p.recover = 0.7; }
      } else if (a.type === 'dive') {
        fixedFace = [p.fx, p.fz];
        const k = Math.max(0, 1 - a.t / 0.55);
        dvx = a.vx * k; dvz = a.vz * k; accel = 80;
        p.tilt = a.t < 0.15 ? a.t / 0.15 : a.t < 0.6 ? 1 : Math.max(0, 1 - (a.t - 0.6) / 0.35);
        if (a.t >= a.dur) { p.act = null; p.tilt = 0; p.recover = 0.3; }
      }
    }
    if (p.stun > 0) { dvx *= 0.5; dvz *= 0.5; }
    if (p.recover > 0 && !a) { dvx *= 0.4; dvz *= 0.4; }
    const sp = hyp(p.vx, p.vz), dsp = hyp(dvx, dvz);
    if (a && (a.type === 'tackle' || a.type === 'slide' || a.type === 'dive')) {
      const ex = dvx - p.vx, ez = dvz - p.vz, el = hyp(ex, ez), st = accel * dt;
      if (el <= st) { p.vx = dvx; p.vz = dvz; } else { p.vx += (ex / el) * st; p.vz += (ez / el) * st; }
      p.turnRate = 0;
    } else {
      // heading + speed model: arcs when running, quick pivot when slow, weight when stopping
      let hd = sp > 0.4 ? Math.atan2(p.vz, p.vx) : (dsp > 0.1 ? Math.atan2(dvz, dvx) : Math.atan2(p.fz, p.fx));
      let ns = sp, turn = 0;
      if (dsp > 0.1) {
        const td = Math.atan2(dvz, dvx);
        let diff = Math.atan2(Math.sin(td - hd), Math.cos(td - hd));
        const rate = sp < 1.2 ? 22 : 15 / (1 + 0.5 * sp);
        const step = clamp(diff, -rate * dt, rate * dt);
        hd += step; turn = step / dt;
        const sharp = Math.min(1, Math.abs(diff) / 2.2);
        const ts = dsp * (1 - 0.55 * sharp);
        const acc = (sp < 2.5 ? 13 : 9) * (this.hasBall(p) ? 0.9 : 1);
        ns = sp + clamp(ts - sp, -20 * dt, acc * dt);
      } else {
        ns = Math.max(0, sp - 15 * dt);
      }
      p.vx = Math.cos(hd) * ns; p.vz = Math.sin(hd) * ns;
      p.turnRate = (p.turnRate || 0) * 0.85 + turn * 0.15;
    }
    p.x += p.vx * dt; p.z += p.vz * dt;
    const lim = p.role === 'GK' ? C.L / 2 - 0.6 : C.L / 2 - 1.2;
    p.x = clamp(p.x, -lim, lim); p.z = clamp(p.z, -C.W / 2 + 0.8, C.W / 2 - 0.8);
    // facing
    let tfx = p.fx, tfz = p.fz, rate = 11;
    if (fixedFace) { tfx = fixedFace[0]; tfz = fixedFace[1]; rate = 22; }
    else if (hyp(p.vx, p.vz) > 0.7) { const s2 = hyp(p.vx, p.vz); tfx = p.vx / s2; tfz = p.vz / s2; if (hyp(p.mx, p.mz) > 0.1) { tfx = (tfx + p.mx * 0.7); tfz = (tfz + p.mz * 0.7); const n = hyp(tfx, tfz) || 1; tfx /= n; tfz /= n; } rate = 8 + sp * 0.5; }
    else if (this.phase === 'play' && p.role !== 'GK' && hyp(this.ball.x - p.x, this.ball.z - p.z) < 14) { const d = hyp(this.ball.x - p.x, this.ball.z - p.z) || 1; tfx = (this.ball.x - p.x) / d; tfz = (this.ball.z - p.z) / d; rate = 5; }
    const cur = Math.atan2(p.fz, p.fx), tg = Math.atan2(tfz, tfx);
    let df = Math.atan2(Math.sin(tg - cur), Math.cos(tg - cur));
    const mx = rate * dt; df = clamp(df, -mx, mx);
    p.fx = Math.cos(cur + df); p.fz = Math.sin(cur + df);
    // dribble while owner
    if (this.phase === 'play' && this.ball.owner === p && !p.act) this.dribble(p, dt);
  }
  tackleContact(p, a, reach) {
    if (a.hit || a.t < 0.07 || a.t > 0.5) return;
    const b = this.ball;
    // foot position ahead
    const fx = p.x + a.fx * 0.8, fz = p.z + a.fz * 0.8;
    const d = hyp(b.x - fx, b.z - fz);
    if (d > reach * 0.62 || b.y > 0.8) return;
    const o = b.owner;
    if (o && o.team === p.team) return;
    if (o) {
      const cx = b.x - o.x, cz = b.z - o.z, cl = hyp(cx, cz) || 1;
      const tx = p.x - o.x, tz = p.z - o.z, tl = hyp(tx, tz) || 1;
      const exposed = (cx * tx + cz * tz) / (cl * tl); // ball toward tackler
      let pr = clamp(0.32 + 0.3 * (exposed + 1) + 0.28 * (cl - 0.5), 0.15, 0.97);
      if (a.type === 'slide') pr += 0.12;
      if (p.team !== this.opts.humanTeam) pr *= 0.55 + 0.4 * this.diffMul;
      if (Math.random() > pr) { a.hit = true; p.recover = 0.5; o.anim.touch = 0.5; this.events.push({ type: 'tackleMiss' }); return; }
      o.stun = 0.45; o.lock = 0.5;
    }
    a.hit = true;
    const sp = a.type === 'slide' ? 8 : 5.5;
    const ang = Math.atan2(a.fz, a.fx) + rnd(-0.6, 0.6);
    b.vx = Math.cos(ang) * sp + p.vx * 0.3; b.vz = Math.sin(ang) * sp + p.vz * 0.3; b.vy = rnd(0, 1.2);
    b.owner = null; b.last = p; b.lastTeam = p.team;
    p.lock = 0.1;
    this.events.push({ type: 'tackle', x: b.x, z: b.z });
  }
  dribble(p, dt) {
    const b = this.ball;
    const dx = b.x - p.x, dz = b.z - p.z, d = hyp(dx, dz);
    if (d > 2.6 || b.y > 0.7) { b.owner = null; return; }
    const spd = hyp(p.vx, p.vz);
    p.touchT -= dt;
    const m = hyp(p.mx, p.mz);
    let ux, uz;
    if (m > 0.15) { ux = p.mx / m; uz = p.mz / m; } else if (spd > 1.2) { ux = p.vx / spd; uz = p.vz / spd; } else { ux = p.fx; uz = p.fz; }
    const proj = dx * ux + dz * uz;
    const lat = -dx * uz + dz * ux;
    // intent change: when direction of travel differs from the way the ball is going, touch early
    const bsp = hyp(b.vx, b.vz);
    let turn = 0;
    if (bsp > 1 && m > 0.15) turn = 1 - (b.vx * ux + b.vz * uz) / bsp;
    const sprint = p.wantSprint && m > 0.15;
    const moving = m > 0.15;
    if (p.lock > 0) return;
    const interval = moving ? (sprint ? 0.5 : 0.4) : 0.8;
    const Gt = sprint ? 1.6 : 1.15;
    const need = (moving && (proj < 0.4 || (p.touchT <= 0 && proj < Gt - 0.15) || (turn > 0.6 && p.touchT < 0.12))) || (!moving && (d > 0.75 || p.touchT <= 0) && (spd > 0.5 || d > 0.55));
    if (need && p.touchT <= (proj < 0.4 ? 0.2 : 0.28)) {
      let push, tx = ux, tz = uz;
      if (moving) {
        const bs = Math.max(hyp(b.vx, b.vz), spd);
        const dec = 0.75 + 0.2 * bs;
        const gap = Math.max(0.2, Gt - Math.max(proj, 0.2));
        push = clamp(Math.sqrt(2 * dec * gap), 0.9, 3.4);
        // sharp turns need a firmer, wider touch
        if (turn > 0.6) push = Math.max(push, 1.9);
        const jitter = rnd(-0.06, 0.06);
        const c = Math.cos(jitter), s2 = Math.sin(jitter);
        const rx = tx * c - tz * s2, rz = tx * s2 + tz * c; tx = rx; tz = rz;
        b.vx = p.vx + tx * push; b.vz = p.vz + tz * push;
        if (proj < -0.2 || Math.abs(lat) > 0.9) {
          const fx = p.x + ux * 0.55, fz = p.z + uz * 0.55;
          b.x += (fx - b.x) * 0.5; b.z += (fz - b.z) * 0.5;
        }
      } else {
        const fx = p.x + p.fx * 0.6, fz = p.z + p.fz * 0.6;
        b.vx = p.vx + (fx - b.x) * 5; b.vz = p.vz + (fz - b.z) * 5;
        push = 0;
      }
      p.touchT = interval * rnd(0.9, 1.1);
      p.anim.touch = 1;
      this.events.push({ type: 'touch' });
    } else {
      // gentle magnet: ball only stays loosely with the player, so it can still be won
      if (d < 1.2) {
        const k = 1.6 * dt;
        const rvx = b.vx - p.vx, rvz = b.vz - p.vz;
        // damp only the lateral relative component
        const rl = -rvx * uz + rvz * ux;
        b.vx += uz * rl * k * 1.0; b.vz -= ux * rl * k * 1.0;
        void rl;
      }
    }
  }
  separate() {
    const P = this.players;
    for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
      const a = P[i], b = P[j];
      const dx = b.x - a.x, dz = b.z - a.z, d = hyp(dx, dz);
      const R = 0.7;
      if (d < R && d > 1e-4) {
        let push = (R - d) * 0.5;
        if (a.act && (a.act.type === 'slide')) push *= 0.2;
        if (b.act && (b.act.type === 'slide')) push *= 0.2;
        a.x -= (dx / d) * push; a.z -= (dz / d) * push; b.x += (dx / d) * push; b.z += (dz / d) * push;
        // bump slows the faster one slightly
        const rel = hyp(a.vx - b.vx, a.vz - b.vz);
        if (rel > 5 && Math.random() < 0.01) { a.vx *= 0.8; a.vz *= 0.8; b.vx *= 0.8; b.vz *= 0.8; }
      }
    }
  }

  // ---------- ball / player contact ----------
  ballPlayer(dt) {
    const b = this.ball;
    for (const p of this.players) {
      const dx = b.x - p.x, dz = b.z - p.z, d = hyp(dx, dz);
      // goalkeeper
      if (p.role === 'GK') { this.gkContact(p, d, dx, dz); continue; }
      if (d > 0.9 || b.y > 2.0) continue;
      if (b.owner === p) continue;
      const relv = hyp(b.vx - p.vx, b.vz - p.vz);
      if (p.lock > 0) continue;
      if (b.y < 0.55 && d < (p.act && p.act.type === 'tackle' ? 1.1 : 0.78)) {
        // first touch / trap. Faster balls are harder to control.
        if (p.act && p.act.type === 'kick') continue;
        const q = relv < 8 ? 0.15 : relv < 16 ? 0.15 + (relv - 8) * 0.05 : 0.55 + Math.min(0.3, (relv - 16) * 0.03);
        const prev = b.owner;
        if (prev && prev.team !== p.team && prev.lock <= 0 && hyp(prev.x - b.x, prev.z - b.z) < 0.55 && Math.random() > 0.02) {
          // contested at the carrier's feet: only tackles take it
          continue;
        }
        const keep = 1 - q;
        const tvx = p.vx + p.fx * 0.6, tvz = p.vz + p.fz * 0.6;
        b.vx = b.vx * q + tvx * keep; b.vz = b.vz * q + tvz * keep;
        if (b.vy > 0 && b.y < 0.4) b.vy *= 0.4; else b.vy *= 0.5;
        if (q > 0.6) { // heavy touch, ball bounces off
          const nx = dx / (d || 1), nz = dz / (d || 1);
          b.vx += nx * 2; b.vz += nz * 2;
          b.owner = null; p.lock = 0.2;
        } else { b.owner = p; p.touchT = 0.15; }
        b.last = p; b.lastTeam = p.team;
        this.events.push({ type: 'trap', speed: relv });
        if (this.passTo === p) this.passTo = null;
        continue;
      }
      if (b.y >= 0.55 && b.y < 2.0 && d < 0.55) {
        // body / header
        const nx = dx / (d || 1), nz = dz / (d || 1);
        const vn = (b.vx - p.vx) * nx + (b.vz - p.vz) * nz;
        if (vn < 0) {
          b.vx -= 1.4 * vn * nx; b.vz -= 1.4 * vn * nz;
          if (b.y > 1.4) { // header: send it along facing
            const sp = Math.max(8, Math.abs(vn) * 0.8);
            b.vx = p.fx * sp * 0.8 + p.vx * 0.5; b.vz = p.fz * sp * 0.8 + p.vz * 0.5; b.vy = Math.max(b.vy, 2.5);
          }
          b.last = p; b.lastTeam = p.team; b.owner = null;
          this.events.push({ type: 'body' });
        }
      }
    }
    if (b.owner && (hyp(b.owner.x - b.x, b.owner.z - b.z) > 2.7 || b.y > 0.9)) b.owner = null;
  }
  gkContact(p, d, dx, dz) {
    const b = this.ball;
    if (p.holdT > 0) return;
    const dive = p.act && p.act.type === 'dive';
    const dy = Math.abs(b.y - (dive ? 0.9 : 0.8));
    const r = dive ? 1.55 : 0.95;
    if (b.owner === p) return;
    if (b.last && b.last.team === p.team && b.last !== p && b.lastBackpass) { /* ignore */ }
    if (hyp(dx, dz, dy) > r && !(d < 0.7 && b.y < 2.2)) return;
    if (p.lock > 0) return;
    const sp = hyp(b.vx, b.vz, b.vy);
    // already in the net, or the ball moving away: ignore
    if (b.inNet) return;
    const catchable = sp < 17 + 4 * Math.random() * (this.opts.humanTeam === p.team ? 1 : this.diffMul);
    if (sp < 9 && b.last && b.last.team !== p.team ? true : false) { /* easy catch */ }
    if (catchable || sp < 6) {
      b.owner = p; b.vx = b.vy = b.vz = 0; b.x = p.x + p.fx * 0.4; b.z = p.z + p.fz * 0.4; b.y = 0.9;
      p.holdT = 1.3; p.act = p.act && p.act.type === 'dive' ? p.act : null;
      this.events.push({ type: 'save', catch: true });
    } else {
      // parry: deflect wide / up
      const nx = dx / (d || 1), nz = dz / (d || 1);
      b.vx = -b.vx * 0.25 + nx * 3 + rnd(-3, 3) * 0; b.vz = b.vz * 0.4 + (Math.random() < 0.5 ? -1 : 1) * rnd(3, 7); b.vy = rnd(2, 5);
      b.vx = adir(1 - p.team) * -1 * Math.abs(b.vx) * -1;
      b.vx = (p.team === 0 ? 1 : -1) * Math.abs(b.vx) + (p.team === 0 ? 1 : -1) * 3;
      b.owner = null; p.lock = 0.5; b.last = p; b.lastTeam = p.team;
      this.events.push({ type: 'save', catch: false });
    }
  }

  // ---------- ball physics ----------
  stepBall(dt) {
    const b = this.ball, R = C.BR;
    if (b.owner && b.owner.role === 'GK' && b.owner.holdT > 0) {
      const p = b.owner; b.x = p.x + p.fx * 0.35; b.z = p.z + p.fz * 0.35; b.y = 1.0; b.vx = b.vy = b.vz = 0;
      p.holdT -= dt; p.mx = p.mz = 0;
      if (p.holdT <= 0) this.gkDistribute(p);
      return;
    }
    // gravity & drag
    const onGround = b.y <= R + 0.005 && Math.abs(b.vy) < 0.05;
    if (!onGround) b.vy -= G * dt;
    const sp = hyp(b.vx, b.vy, b.vz);
    const air = onGround ? 0.002 : 0.011;
    const dr = air * sp;
    b.vx -= b.vx * dr * dt; b.vy -= b.vy * dr * dt; b.vz -= b.vz * dr * dt;
    // Magnus (sidespin curve) only in the air
    if (!onGround && b.wy) { b.vx += 0.0036 * b.wy * b.vz * dt; b.vz -= 0.0036 * b.wy * b.vx * dt; b.wy *= 1 - 0.35 * dt; }
    b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
    // ground
    if (b.y < R) {
      b.y = R;
      if (b.vy < -0.8) {
        const imp = -b.vy;
        b.vy = imp * 0.62;
        b.vx *= 0.93; b.vz *= 0.93;
        if (imp > 2.5) this.events.push({ type: 'bounce', v: imp });
      } else b.vy = 0;
    }
    if (b.y <= R + 0.005 && b.vy === 0) {
      // rolling friction on grass
      const s = hyp(b.vx, b.vz);
      if (s > 0) {
        const dec = (0.75 + 0.2 * s) * dt;
        const ns = Math.max(0, s - dec);
        b.vx *= ns / s; b.vz *= ns / s;
      }
    }
    this.boundsAndGoal(b, dt);
  }
  boundsAndGoal(b, dt) {
    const R = C.BR, hl = C.L / 2, hw = C.W / 2, gw = C.GW / 2;
    // sidelines: boards
    if (b.z > hw - R) { b.z = hw - R; if (b.vz > 0) { b.vz *= -0.55; b.vx *= 0.92; this.events.push({ type: 'board', v: Math.abs(b.vz) }); } }
    if (b.z < -hw + R) { b.z = -hw + R; if (b.vz < 0) { b.vz *= -0.55; b.vx *= 0.92; this.events.push({ type: 'board', v: Math.abs(b.vz) }); } }
    // posts
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const px = sx * hl, pz = sz * gw;
      const dx = b.x - px, dz = b.z - pz, d = hyp(dx, dz);
      if (d < R + 0.06 && b.y < C.GH + 0.05 && d > 1e-4) {
        const nx = dx / d, nz = dz / d, vn = b.vx * nx + b.vz * nz;
        b.x = px + nx * (R + 0.062); b.z = pz + nz * (R + 0.062);
        if (vn < 0) { b.vx -= 1.75 * vn * nx; b.vz -= 1.75 * vn * nz; this.events.push({ type: 'post', v: Math.abs(vn) }); }
      }
    }
    // crossbar
    for (const sx of [-1, 1]) {
      if (Math.abs(b.z) < gw) {
        const dx = b.x - sx * hl, dy = b.y - C.GH, d = hyp(dx, dy);
        if (d < R + 0.06 && d > 1e-4) {
          const nx = dx / d, ny = dy / d, vn = b.vx * nx + b.vy * ny;
          b.x = sx * hl + nx * (R + 0.062); b.y = C.GH + ny * (R + 0.062);
          if (vn < 0) { b.vx -= 1.7 * vn * nx; b.vy -= 1.7 * vn * ny; this.events.push({ type: 'post', v: Math.abs(vn) }); }
        }
      }
    }
    // end lines / goals
    const ax = Math.abs(b.x);
    if (ax > hl - R) {
      const sx = Math.sign(b.x);
      const inMouth = Math.abs(b.z) < gw - 0.02 && b.y < C.GH - 0.02;
      if (inMouth || b.inNet) {
        if (ax > hl + R * 0.5 && !b.scored && this.phase === 'play') {
          b.scored = true;
          const scorerTeam = sx > 0 ? 0 : 1; // ball in +x goal = team 0 scores
          this.score[scorerTeam]++; this.lastScorer = scorerTeam; this.phase = 'goal'; this.phaseT = 3.4;
          this.events.push({ type: 'goal', team: scorerTeam, who: b.last && b.last.team === scorerTeam ? b.last.id : null });
          b.owner = null;
        }
        if (ax > hl) b.inNet = true;
        if (b.inNet) {
          // net: back wall, side walls, roof, drag
          const depth = hl + C.GD - R;
          if (ax > depth) { b.x = sx * depth; if (b.vx * sx > 0) b.vx *= -0.12; }
          if (b.z > gw - R) { b.z = gw - R; if (b.vz > 0) b.vz *= -0.2; }
          if (b.z < -gw + R) { b.z = -gw + R; if (b.vz < 0) b.vz *= -0.2; }
          if (b.y > C.GH - R) { b.y = C.GH - R; if (b.vy > 0) b.vy *= -0.2; }
          const k = 1 - 1.8 * dt; b.vx *= k; b.vz *= k;
          if (ax < hl - R) b.inNet = false;
        }
      } else {
        // outside the goal mouth: wall
        b.x = sx * (hl - R);
        if (b.vx * sx > 0) { b.vx *= -0.5; b.vz *= 0.92; this.events.push({ type: 'board', v: Math.abs(b.vx) }); }
      }
    }
  }
  gkDistribute(p) {
    // pass out to the safest defender/mid, else throw
    const tgt = this.pickPass(p, p.fx, p.fz, false);
    const t = tgt || this.players.find((q) => q.team === p.team && q.role === 'DEF');
    const b = this.ball;
    b.owner = null; b.y = 0.5;
    p.act = { type: 'kick', t: 0, rel: 0.0, dur: 0.45, kind: 'pass', power: 0.5, ax: p.fx, az: p.fz, done: false, fx: p.fx, fz: p.fz, ai: true, tgt: t };
    p.anim.kick = 1; p.lock = 0;
    b.x = p.x + p.fx * 0.5; b.z = p.z + p.fz * 0.5; b.y = C.BR;
    p.holdT = 0;
  }

  // ---------- AI ----------
  think(p) {
    if (this.phase !== 'play') { p.mx = p.mz = 0; return; }
    if (p.role === 'GK') return this.thinkGK(p);
    const b = this.ball, T = this.players;
    const dirA = adir(p.team), gx = goalX(p.team), ogx = ownGoalX(p.team);
    const own = b.owner && b.owner.team === p.team;
    const opp = b.owner && b.owner.team !== p.team;
    const diff = p.team === this.opts.humanTeam ? 1.1 : this.diffMul;
    // who is chaser on my team: nearest non-GK (not human controlled) to ball
    const chaser = this.chaserOf(p.team);
    const gotoT = (x, z, arrive = 1.2) => {
      const dx = x - p.x, dz = z - p.z, d = hyp(dx, dz);
      if (d < 0.35) { p.mx = p.mz = 0; return; }
      const m = clamp(d / arrive, 0.0, 1);
      p.mx = (dx / d) * m; p.mz = (dz / d) * m;
    };
    if (p.act) return;
    // I have the ball
    if (b.owner === p) {
      const dg = hyp(gx - p.x, p.z);
      let press = 99, near = null;
      for (const q of T) if (q.team !== p.team) { const d = hyp(q.x - p.x, q.z - p.z); if (d < press) { press = d; near = q; } }
      // shoot
      const shootP = dg < 12 ? 1 : dg < 22 ? 0.7 : dg < 30 ? 0.25 : 0;
      const angleOk = Math.abs(p.z) < 15 || dg < 10;
      p.plan = p.plan || { t: 0 };
      p.plan.t -= 0.1;
      if (angleOk && Math.random() < shootP * 0.25 && p.lock <= 0) {
        const gk = T.find((q) => q.team !== p.team && q.role === 'GK');
        const tz = (gk.z > 0 ? -1 : 1) * rnd(2.4, 3.5);
        this.startAIKick(p, { kind: 'shoot', power: rnd(0.7, 1), tz });
        return;
      }
      // pass
      if (p.lock <= 0 && p.touchT < 0.3) {
        let want = false;
        if (press < 3.2 && Math.random() < 0.25 + 0.08 * diff) want = true;
        if (Math.random() < 0.012 * diff) want = true;
        if (p.role === 'DEF' && Math.random() < 0.03) want = true;
        if (want) {
          const t = this.pickPass(p, dirA, 0, false);
          if (t) { this.startAIKick(p, { kind: Math.random() < 0.15 && hyp(t.x - p.x, t.z - p.z) > 18 ? 'lob' : 'pass', power: 0.5, tgt: t }); return; }
        }
      }
      // dribble toward goal, avoid defenders
      let dxv = dirA * 1.0, dzv = -p.z * 0.045;
      for (const q of T) {
        if (q.team === p.team) continue;
        const rx = p.x - q.x, rz = p.z - q.z, d = hyp(rx, rz);
        if (d < 7 && d > 0.1) {
          const ahead = (q.x - p.x) * dirA > -1.5;
          const w = (7 - d) / 7 * (ahead ? 1.6 : 0.6);
          // sidestep: choose perpendicular
          dxv += (rx / d) * w * 0.9; dzv += (rz / d) * w * 1.6;
          // if directly in front, pick the side with more space
          if (ahead && Math.abs(q.z - p.z) < 1.5 && d < 4) dzv += (p.z >= 0 ? 1 : -1) * w * 1.4;
        }
      }
      // keep inside pitch
      if (Math.abs(p.z) > C.W / 2 - 4) dzv -= Math.sign(p.z) * 1.5;
      const n = hyp(dxv, dzv) || 1;
      p.mx = dxv / n; p.mz = dzv / n;
      p.wantSprint = press > 4 || dg > 25;
      return;
    }
    p.wantSprint = false;
    // loose ball or opponent has it: chaser goes for it
    if (p === chaser && !own) {
      const lead = 0.25;
      const bx = b.x + b.vx * lead, bz = b.z + b.vz * lead;
      const d = hyp(bx - p.x, bz - p.z);
      if (opp) {
        // go goal-side-ish of carrier, tackle in range
        const o = b.owner;
        const reaction = (0.35 / diff);
        if (d < 2.1 && p.tackCool <= 0 && p.recover <= 0 && Math.random() < 0.28 * diff) {
          const ux = (b.x - p.x), uz = (b.z - p.z), ul = hyp(ux, uz) || 1;
          p.mx = ux / ul; p.mz = uz / ul; p.wantSprint = false;
          this.startTackle(p); p.tackCool = rnd(1.1, 2.2) / diff; void reaction;
          return;
        }
        // jockey: aim slightly ahead of carrier toward own goal side
        const tx = bx + (ogx - bx) * 0.05 + o.vx * 0.2, tz = bz + o.vz * 0.2;
        gotoT(tx, tz, 0.6);
        p.wantSprint = d > 5;
      } else {
        gotoT(bx, bz, 0.5); p.wantSprint = d > 4;
      }
      return;
    }
    if (own) {
      // attacking support: run to open space ahead of the ball
      const carrier = b.owner;
      let tx, tz;
      const front = { FWD: 14, MIDL: 6, MIDR: 6, DEF: -10 }[p.role] || 0;
      tx = clamp(carrier.x + dirA * front, -C.L / 2 + 5, C.L / 2 - 5);
      const zs = { FWD: p.id % 5 === 4 ? (carrier.z > 0 ? -9 : 9) : 0, MIDL: -12, MIDR: 12, DEF: carrier.z * -0.4 }[p.role] || 0;
      tz = clamp(zs + (p.role === 'FWD' ? 0 : carrier.z * 0.15), -C.W / 2 + 5, C.W / 2 - 5);
      // avoid clumping
      for (const q of T) if (q.team === p.team && q !== p) { const d = hyp(q.x - tx, q.z - tz); if (d < 6 && d > 0.1) { tx += ((tx - q.x) / d) * (6 - d) * 0.6; tz += ((tz - q.z) / d) * (6 - d) * 0.6; } }
      // do not stand right behind the carrier line of dribble
      gotoT(tx, tz, 2); p.wantSprint = hyp(tx - p.x, tz - p.z) > 8;
      return;
    }
    // defending: mark / drop goal side
    {
      let tx, tz;
      if (p.role === 'DEF') {
        tx = ogx + (b.x - ogx) * 0.35 * 1; tz = b.z * 0.35;
        tx = clamp(tx, Math.min(ogx, ogx + dirA * 18), Math.max(ogx, ogx + dirA * 18));
        if (b.owner == null) tz = b.z * 0.3;
      } else {
        // mark nearest attacker not covered
        let best = null, bd = 1e9;
        for (const q of T) if (q.team !== p.team && q.role !== 'GK' && q !== b.owner) {
          const d = hyp(q.x - p.hx, q.z - p.hz) + hyp(q.x - p.x, q.z - p.z) * 0.5;
          if (d < bd) { bd = d; best = q; }
        }
        if (best) { const ux = ogx - best.x, uz = -best.z, ul = hyp(ux, uz) || 1; tx = best.x + (ux / ul) * 2.4; tz = best.z + (uz / ul) * 2.4; }
        else { tx = p.hx; tz = p.hz; }
        tx = clamp(tx, -C.L / 2 + 4, C.L / 2 - 4);
      }
      gotoT(tx, tz, 2); p.wantSprint = hyp(tx - p.x, tz - p.z) > 9;
    }
  }
  chaserOf(team) {
    const b = this.ball; let best = null, bd = 1e9;
    for (const q of this.players) {
      if (q.team !== team || q.role === 'GK') continue;
      if (q === this.ctrl) continue;
      const d = hyp(q.x - (b.x + b.vx * 0.25), q.z - (b.z + b.vz * 0.25)) + (q.recover > 0 ? 4 : 0);
      if (d < bd) { bd = d; best = q; }
    }
    // if human is closer, AI teammates still press via other roles
    return best;
  }
  startAIKick(p, spec) {
    const m = { ...spec, ai: true };
    // turn body towards target instantly-ish
    const t = spec.tgt;
    let ax = p.fx, az = p.fz;
    if (t) { const d = hyp(t.x - p.x, t.z - p.z) || 1; ax = (t.x - p.x) / d; az = (t.z - p.z) / d; }
    else { const d = hyp(goalX(p.team) - p.x, spec.tz - p.z) || 1; ax = (goalX(p.team) - p.x) / d; az = (spec.tz - p.z) / d; }
    p.act = { type: 'kick', t: 0, rel: 0.16, dur: 0.5, kind: spec.kind, power: spec.power, ax, az, done: false, fx: ax, fz: az, ai: true, tgt: t, tz: spec.tz, human: false };
    p.anim.kick = 1; p.mx = p.mz = 0;
  }
  thinkGK(p) {
    const b = this.ball, ogx = ownGoalX(p.team), s = adir(p.team);
    if (p.act && p.act.type === 'dive') return;
    if (p.holdT > 0) { p.mx = p.mz = 0; return; }
    const diff = p.team === this.opts.humanTeam ? 1.15 : this.diffMul;
    // shot incoming?
    const toward = (b.vx * -s) > 6; // moving toward own goal (own goal at -s side)
    const gl = ogx + s * 0.9; // keeper line
    if (toward && b.last && b.last.team !== p.team) {
      const t = (gl - b.x) / b.vx;
      if (t > 0 && t < 1.6) {
        const zp = b.z + b.vz * t, yp = b.y + b.vy * t - 0.5 * G * t * t;
        if (Math.abs(zp) < C.GW / 2 + 1.5 && yp < C.GH + 0.5) {
          const dz = zp - p.z;
          // move to intercept
          const m = clamp(dz / 1.2, -1, 1);
          p.mx = (gl - p.x) * 0.8; p.mz = m; p.wantSprint = true;
          const nm = hyp(p.mx, p.mz) || 1; if (nm > 1) { p.mx /= nm; p.mz /= nm; }
          if (Math.abs(dz) > 1.1 && t < 0.42 && !p.act && p.recover <= 0 && Math.random() < 0.9 * clamp(diff, 0.5, 1.1)) {
            const dd = Math.sign(dz);
            p.act = { type: 'dive', t: 0, dur: 0.9, vx: 0, vz: dd * clamp(Math.abs(dz) / 0.38, 4, 11), dir: dd };
            this.events.push({ type: 'dive' });
          }
          return;
        }
      }
    }
    // positioning on an arc between ball and goal centre
    const gc = [ogx, 0];
    const dbx = b.x - gc[0], dbz = b.z - gc[1], dd = hyp(dbx, dbz) || 1;
    const out = clamp(1.4 + (dd < 22 ? (22 - dd) * 0.22 : 0), 1.2, 6);
    let tx = gc[0] + (dbx / dd) * out, tz = gc[1] + (dbz / dd) * out * 1.0;
    tz = clamp(tz, -C.GW / 2 + 0.8, C.GW / 2 - 0.8);
    // loose ball in the box: come out and claim it
    if (b.owner == null && Math.abs(b.x - ogx) < 9 && Math.abs(b.z) < 8 && hyp(b.vx, b.vz) < 8 && (!b.last || true)) {
      const near = this.players.some((q) => q.team !== p.team && q.role !== 'GK' && hyp(q.x - b.x, q.z - b.z) < hyp(p.x - b.x, p.z - b.z) - 1.2);
      if (!near) { tx = b.x; tz = b.z; }
    }
    const ex = tx - p.x, ez = tz - p.z, e = hyp(ex, ez);
    if (e < 0.25) { p.mx = p.mz = 0; } else { const m = clamp(e / 1.0, 0, 1); p.mx = (ex / e) * m; p.mz = (ez / e) * m; }
    p.wantSprint = e > 3;
    // face ball
  }
      }
