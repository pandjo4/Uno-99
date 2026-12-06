# Background music / Muzika

**Ovdje ubaci svoju muziku.** / Drop your music files in this folder.

- Podržani formati / Supported: `.mp3` `.ogg` `.m4a` `.wav` `.aac` `.opus` `.flac`
- Možeš ubaciti **jednu ili više** pjesama. Igra ih sama pronađe (nije potrebno mijenjati kod) i vrti ih redom, u petlji.
  One or many tracks work; the game discovers them automatically and loops through them.
- Naziv fajla se prikazuje igraču kao ime pjesme (npr. `chill_night.mp3` → "chill night").
- Ako ubaciš samo jednu pjesmu, ona se ponavlja u petlji.
- Muzika počinje nakon prvog klika/dodira (pravilo browsera). Igrač je može ugasiti/utišati preko ikone ♪ u gornjem desnom uglu.
- Savjet: drži fajlove ispod ~5 MB (npr. mp3 128 kbps) da se brzo učitaju. GitHub limit je 100 MB po fajlu.

Nakon dodavanja: `git add music && git commit -m "add music" && git push` — Render će sam redeploy-ati.
(Git ne prati prazne foldere, zato ovaj README ostaje u folderu.)
