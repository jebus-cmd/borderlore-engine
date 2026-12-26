// Loads /story.js. A story is an object, or a function that receives the timing of the voice and returns that object:
// this way every second in the film can hang from a word, and moves by itself when a line is recorded again.

async function readJson(file) {
  const res = await fetch('data/' + file);
  return res.ok ? await res.json() : null;
}

const plain = s => s.toLowerCase().replace(/[^a-z0-9']/g, '');

// what the story receives: start('a1'), end('a1'), word('a1', 'rivers') or word('a1', 3), total.
// word('a1', 'subscribe|follow') takes whichever of the two is there: for lines that change from one variant to another
function voiceHelper(timing, variant) {
  const line = id => {
    if (!timing[id])
      throw new Error(`line "${id}" is not in data/timing.json. Available: ${Object.keys(timing).join(', ')}`);
    return timing[id];
  };
  return {
    start: id => line(id).start,
    end: id => line(id).end,
    word(id, which) {
      const { words } = line(id);
      const accepted = String(which).split('|').map(plain);
      const k = typeof which === 'number' ? which : words.findIndex(w => accepted.includes(plain(w[0])));
      if (!words[k]) throw new Error(`line "${id}" has no word "${which}": ${words.map(w => w[0]).join(' ')}`);
      return words[k][1];
    },
    total: timing.total ?? Math.max(0, ...Object.values(timing).map(q => q.end ?? 0)) + 0.3,
    timing,
    variant: variant ?? '',
  };
}

export async function loadStory({ variant, mode }) {
  // a variant is the same film with a few lines changed: timing_NAME.json and lips_NAME.json win over the usual files
  const timing = (variant && (await readJson(`timing_${variant}.json`))) ?? (await readJson('timing.json')) ?? {};
  const lipSync = (variant && (await readJson(`lips_${variant}.json`))) ?? (await readJson('lips.json')) ?? {};
  const voice = voiceHelper(timing, variant);

  const { default: source } = await import('/story.js');
  const story = typeof source === 'function' ? source(voice) : source;
  story.timing = timing;
  story.lipSync = lipSync;
  story.duration ??= voice.total || 5;
  // who speaks each line can also come from the timing file; N is the narrator, who has no mouth to move
  story.voices ??= Object.fromEntries(
    Object.entries(timing)
      .filter(([, q]) => q.who && q.who !== 'N')
      .map(([id, q]) => [id, q.who]),
  );
  if (variant && story.variants?.[variant]) story.lines = { ...story.lines, ...story.variants[variant].lines };
  story.duration = Math.round(story.duration * 30) / 30;

  if (mode === 'cover') {
    if (!story.cover) throw new Error('this story has no "cover"');
    const shot = { name: 'cover', handheld: 0, ...story.cover, start: 0, end: 1, preroll: story.cover.preroll ?? 1.2 };
    const captions = story.cover.captions ?? {};
    Object.assign(story, { duration: 1, shots: [shot], lines: {}, voices: {}, captions, timing: {}, lipSync: {} });
  }
  return story;
}
