// The second of every gesture in the film, read from the story itself: sound effects and music can be laid on the exact
// frame.
const round = x => +(+x).toFixed(3);

// splashes and shakes are written as [second, strength] or just as a second. The ones made by a jump are left out: the
// jump has its own cue
const list = entries => (entries ?? []).map(x => (Array.isArray(x) ? x : [x, 1])).filter(x => x[2] !== 'jump');

export function listCues(scene) {
  const cues = [];
  for (const [i, shot] of scene.shots.entries()) {
    const end = shot.end ?? scene.story.duration;
    const add = (t, what, extra = {}) => {
      if (Number.isFinite(t) && t > shot.start - 0.02 && t < end)
        cues.push({ t: round(t), what, ...extra, shot: shot.name });
    };

    const whip = i && (shot.whipIn || scene.shots[i - 1].whipOut);
    add(shot.start, i ? 'cut' : 'beginning', { who: shot.name, ...(whip ? { whip: true } : {}) });
    for (const [who, touches] of Object.entries(shot.splashes ?? {}))
      for (const [t, strength = 1] of list(touches)) add(t, 'splash', { who, strength });
    for (const [who, jumps] of Object.entries(shot.jumps ?? {}))
      for (const [t, height = 0.15] of jumps) add(t, 'jump', { who, height });
    for (const [t, strength = 1] of list(shot.shakes)) add(t, 'camera shake', { strength });
    for (const [who, from, to] of shot.wakes ?? []) add(from, 'run', { who, end: round(to) });

    for (const board of shot.boards ?? []) {
      const who = String(board.value);
      const [from, to] = board.run ?? [board.start + 0.1, board.end - 0.5];
      add(board.start, 'board enters', { who });
      add(from, 'numbers run', { who, end: round(to) });
      add(board.end - 0.2, 'board leaves', { who });
    }
    for (const [who, sign] of Object.entries(shot.signs ?? {})) {
      if (sign.plantedAt !== undefined) add(sign.plantedAt, 'sign planted', { who });
      for (const stop of (sign.stops ?? []).slice(1))
        add(stop.start, 'sign jumps', { who, end: round(stop.end), turns: stop.turns ?? 0 });
      for (const t of sign.shakes ?? []) add(t, 'sign shakes', { who });
    }
    for (const [t, what, extra] of shot.cues ?? []) add(t, what, extra);
  }
  return cues.sort((a, b) => a.t - b.t);
}
