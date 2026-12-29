// Writes the DOCTORS_KEY secret into the published copy of key.js: node add-key.mjs <path of key.js>
// Everyone can read a published key, so it is refused unless it opens the doctor list and no other private repository.
// The log of this step is public: it never prints the key or the name of another repository.
import { writeFileSync } from 'node:fs';

const LIST_REPO = 'YBK1998/doctors-data';

async function main() {
  const secret = (process.env.DOCTORS_KEY ?? '').trim();
  const key = secret.split('#k=').at(-1).trim(); // the whole link may have been pasted
  if (!key) return 'DOCTORS_KEY is not set: the page keeps asking for a link.';
  if (!/^github_pat_\w+$/.test(key)) throw new Error('DOCTORS_KEY is not a fine-grained token (they start with github_pat_).');

  const api = path => fetch(`https://api.github.com/${path}`, {
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/vnd.github+json', 'User-Agent': 'doctors-editor' },
  });
  const list = await api(`repos/${LIST_REPO}/contents/doctors.csv`);
  if (!list.ok) throw new Error(`the token cannot open the doctor list (GitHub answered ${list.status}).`);

  const repos = await api('user/repos?visibility=private&per_page=100');
  if (!repos.ok) throw new Error(`could not check what else the token opens (GitHub answered ${repos.status}).`);
  const others = (await repos.json()).filter(r => r.full_name !== LIST_REPO).length;
  if (others) throw new Error(`the token also opens ${others} other private repositories. Limit it to doctors-data.`);

  writeFileSync(process.argv[2], `export const PUBLIC_KEY = ${JSON.stringify(key)};\n`);
  return 'The key was added: the page opens for everyone.';
}

main().then(console.log, e => {
  console.error(`Not published: ${e.message}`);
  process.exitCode = 1;
});
