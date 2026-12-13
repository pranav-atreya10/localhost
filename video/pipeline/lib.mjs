import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const VIDEO_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ROOT = path.resolve(VIDEO_DIR, '..');
export const CONTENT = path.join(ROOT, 'content');
export const QUEUE = path.join(CONTENT, 'queue');
export const POSTED = path.join(CONTENT, 'posted');
export const X_QUEUE = path.join(CONTENT, 'x-queue');
export const X_POSTED = path.join(CONTENT, 'x-posted');
export const OUT = path.join(VIDEO_DIR, 'out');
export const SITE = path.join(ROOT, 'site');
export const STATUS = path.join(ROOT, 'status', 'log.md');

export const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));

export const listJson = (dir) =>
  fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .sort()
    : [];

export const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
export const writeJson = (p, v) => {
  fs.mkdirSync(path.dirname(p), {recursive: true});
  fs.writeFileSync(p, JSON.stringify(v, null, 2) + '\n');
};

export const log = (line) => {
  fs.mkdirSync(path.dirname(STATUS), {recursive: true});
  if (!fs.existsSync(STATUS)) fs.writeFileSync(STATUS, '# Posting log\n\nNewest at the bottom. ✅ = scheduled in Buffer, ❌ = failed.\n\n');
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  fs.appendFileSync(STATUS, `- ${stamp} — ${line}\n`);
  console.log(line);
};

const norm = (s) =>
  s
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9.]+/g, ' ')
    .replace(/\.(?=\s|$)/g, '')
    .trim();

// Checks a reel script before we spend any voice credits on it.
export const validateReel = (s, postedIds = []) => {
  const errs = [];
  const need = ['id', 'seriesBadge', 'voiceover', 'scenes', 'keywords', 'captions'];
  for (const k of need) if (!s[k]) errs.push(`missing "${k}"`);
  if (errs.length) return errs;
  const words = s.voiceover.split(/\s+/).filter(Boolean).length;
  if (words < 55 || words > 135) errs.push(`voiceover is ${words} words (want 55–135)`);
  if (/https?:\/\//i.test(s.voiceover + s.captions.instagram)) errs.push('no links allowed');
  if (/link in bio|buy now|shop now|discount|use code|% off|free shipping|order now|check out our|link in/i.test(s.voiceover + s.captions.instagram)) errs.push('no sales CTAs allowed');
  if (!s.captions.instagram || s.captions.instagram.length > 2000) errs.push('instagram caption missing/too long');
  const tags = (s.captions.instagram.match(/#\w+/g) || []).length;
  if (tags > 5) errs.push(`${tags} hashtags (max 5)`);
  if (!s.captions.youtubeTitle || s.captions.youtubeTitle.length > 100) errs.push('youtube title missing/too long');
  const SCENE_TYPES = ['hook', 'statement', 'code', 'list', 'flow', 'pair', 'compare', 'shirt', 'end'];
  (s.scenes || []).forEach((sc, i) => {
    if (!SCENE_TYPES.includes(sc.type)) errs.push(`scene ${i + 1} has unknown type "${sc.type}"`);
    if (sc.type === 'shirt') {
      if (!['tee', 'hoodie'].includes(sc.item)) errs.push(`scene ${i + 1}: shirt item must be "tee" or "hoodie"`);
      if (i !== s.scenes.length - 1) errs.push(`scene ${i + 1}: shirt must be the last scene`);
    }
  });
  if (postedIds.includes(s.id)) errs.push(`id "${s.id}" was already posted`);
  if (!Array.isArray(s.scenes) || s.scenes.length < 3) errs.push('need at least 3 scenes');
  // Every scene's "at" phrase must appear in the voiceover, in order.
  const vo = norm(s.voiceover).split(' ');
  let from = 0;
  s.scenes.forEach((sc, i) => {
    if (i === 0) return;
    const t = norm(sc.at || '').split(' ').filter(Boolean);
    if (!t.length) return errs.push(`scene ${i + 1} has no "at" phrase`);
    let found = -1;
    for (let j = from; j < vo.length; j++) if (t.every((w, k) => vo[j + k] === w)) { found = j; break; }
    if (found < 0) errs.push(`scene ${i + 1} "at" phrase not found (in order): "${sc.at}"`);
    else from = found + 1;
  });
  return errs;
};

export const validateX = (x) => {
  const errs = [];
  if (!x.text) errs.push('missing text');
  else if ([...x.text].length > 280) errs.push(`X post is ${[...x.text].length} chars (max 280)`);
  if (/https?:\/\//i.test(x.text || '')) errs.push('no links in X posts');
  return errs;
};

// Next hh:mm UTC that's at least 20 minutes away (always within the next 24 hours).
export const slot = (h, m = 0) => {
  const now = new Date();
  const t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), h, m));
  if (t.getTime() - now.getTime() < 20 * 60 * 1000) t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString();
};

// Has something already been scheduled within 2 hours of this time? (Checks posted/ or x-posted/.)
export const slotTaken = (dir, dueISO) => {
  const due = new Date(dueISO).getTime();
  return listJson(dir).some((f) => {
    const at = readJson(dir + '/' + f).scheduledFor;
    return at && Math.abs(new Date(at).getTime() - due) < 2 * 3600 * 1000;
  });
};

// The reel slots this run should fill: [{letter, dueAt}] for slots not already taken.
export const openReelSlots = () =>
  config.schedule.reels
    .map((r) => ({letter: r.letter, dueAt: slot(r.hourUTC, r.minuteUTC)}))
    .filter((r) => !slotTaken(POSTED, r.dueAt));

// The X slots this run should fill, soonest first.
export const openXSlots = () =>
  config.schedule.x
    .map((x) => slot(x.hourUTC, x.minuteUTC))
    .filter((d) => !slotTaken(X_POSTED, d))
    .sort();

// Next queued reel for a slot letter ("a" or "b"), falling back to the oldest reel.
export const nextReelFor = (letter, exclude = []) => {
  const q = listJson(QUEUE).filter((f) => !exclude.includes(f));
  return q.find((f) => f.includes(`-${letter}-`)) || q[0] || null;
};

export const CARDS = ROOT + '/media/cards';
export const cardName = (xFile) => xFile.replace(/\.json$/, '.png');

// ---------- TikTok photo carousels ----------
export const TT_QUEUE = path.join(CONTENT, 'tt-queue');
export const TT_POSTED = path.join(CONTENT, 'tt-posted');
export const SLIDES = ROOT + '/media/slides';
export const slideName = (ttFile, i) => ttFile.replace(/\.json$/, `-${i}.jpeg`);

// The carousel slots this run should fill, soonest first.
export const openTTSlots = () =>
  (config.schedule.tiktok || [])
    .map((t) => slot(t.hourUTC, t.minuteUTC))
    .filter((d) => !slotTaken(TT_POSTED, d))
    .sort();

export const validateTT = (t, postedIds = []) => {
  const errs = [];
  for (const k of ['id', 'tag', 'caption', 'slides']) if (!t[k]) errs.push(`missing "${k}"`);
  if (errs.length) return errs;
  if (!Array.isArray(t.slides) || t.slides.length < 2 || t.slides.length > 10) errs.push('need 2–10 slides');
  if (t.caption.length > 2000) errs.push('caption too long');
  if (/https?:\/\//i.test(t.caption)) errs.push('no links in captions');
  if (/buy now|shop now|discount|use code|% off|order now/i.test(t.caption)) errs.push('no hard-sell CTAs');
  const tags = (t.caption.match(/#\w+/g) || []).length;
  if (tags > 5) errs.push(`${tags} hashtags (max 5)`);
  const TYPES = ['hook', 'statement', 'code', 'list', 'flow', 'compare', 'shirt'];
  (t.slides || []).forEach((sc, i) => {
    if (!TYPES.includes(sc.type)) errs.push(`slide ${i + 1} has type "${sc.type}" (allowed: ${TYPES.join(', ')})`);
    if (sc.type === 'shirt') {
      if (!['tee', 'hoodie'].includes(sc.item)) errs.push(`slide ${i + 1}: shirt item must be "tee" or "hoodie"`);
      if (sc.joke || sc.accent) errs.push(`slide ${i + 1}: carousel shirts show the real front only (no joke/accent back print)`);
      if (i !== t.slides.length - 1) errs.push(`slide ${i + 1}: shirt must be the last slide`);
    }
  });
  if (t.slides?.[0]?.type !== 'hook') errs.push('slide 1 must be a hook');
  if (postedIds.includes(t.id)) errs.push(`id "${t.id}" was already posted`);
  return errs;
};

// ---------- Instagram carousels (4:5, 1080x1350) ----------
export const IG_QUEUE = path.join(CONTENT, 'ig-queue');
export const IG_POSTED = path.join(CONTENT, 'ig-posted');
export const IG_MEDIA = ROOT + '/media/ig';
export const igSlideName = (file, i) => file.replace(/\.json$/, `-${i}.jpeg`);
export const openIGSlots = () =>
  (config.schedule.instagramCarousel || [])
    .map((t) => slot(t.hourUTC, t.minuteUTC))
    .filter((d) => !slotTaken(IG_POSTED, d))
    .sort();
