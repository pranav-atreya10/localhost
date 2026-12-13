// Keeps reels that are scheduled in Buffer but not yet published hosted on GitHub Pages.
// Every Pages deploy replaces the whole site, and Buffer only downloads the video when it publishes,
// so a reel made in an earlier run must be put back into site/ before each deploy (Nov–Dec 2026: many
// reels failed with "media URL not publicly accessible" because of this).
// For each posted reel due from 6 hours ago onward: copy it from the live site if it's still there,
// otherwise re-make it (make.mjs --file). Returns how many videos it staged.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {ROOT, VIDEO_DIR, POSTED, OUT, SITE, config, listJson, readJson} from './lib.mjs';

export const carryPendingVideos = async () => {
  const since = Date.now() - 6 * 3600 * 1000;
  const pending = listJson(POSTED)
    .filter((f) => !f.startsWith('FAILED-'))
    .map((f) => ({f, item: readJson(path.join(POSTED, f))}))
    .filter(({item}) => item.scheduledFor && new Date(item.scheduledFor).getTime() >= since);
  let staged = 0;
  fs.mkdirSync(path.join(SITE, 'videos'), {recursive: true});
  if (!fs.existsSync(path.join(SITE, 'index.html')))
    fs.writeFileSync(path.join(SITE, 'index.html'), '<!doctype html><title>localhost media</title><p>media host for @localhost.wear</p>');
  for (const {f, item} of pending) {
    const dest = path.join(SITE, 'videos', `${item.id}.mp4`);
    if (fs.existsSync(dest)) continue;
    try {
      const res = await fetch(`${config.pagesBase}/videos/${item.id}.mp4`);
      if (res.ok) {
        fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
        console.log(`Carried ${item.id} forward from the live site.`);
        staged++;
        continue;
      }
    } catch {}
    // Not on the live site any more: re-make it, keeping this run's plan.json intact.
    const planFile = path.join(OUT, 'plan.json');
    const saved = fs.existsSync(planFile) ? fs.readFileSync(planFile) : null;
    try {
      execFileSync('node', ['pipeline/make.mjs', '--file', path.relative(ROOT, path.join(POSTED, f))], {cwd: VIDEO_DIR, stdio: 'inherit'});
      if (fs.existsSync(dest)) {
        console.log(`Re-made ${item.id} so its scheduled post can publish.`);
        staged++;
      }
    } catch (e) {
      console.log(`Could not re-make ${item.id}: ${e.message}`);
    } finally {
      if (saved) fs.writeFileSync(planFile, saved);
      else fs.rmSync(planFile, {force: true});
    }
  }
  return staged;
};
