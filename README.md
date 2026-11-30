# Draft Room

Outil de draft League of Legends pour scrims et matchs officiels : bans, picks dans l'ordre, échange de 30 secondes, fearless, séries BO1 à BO5, mode en ligne par liens.

- `index.html` : l'application (un seul fichier).
- `champions.json` : champions et images embarquées, version du jeu indiquée à l'intérieur.
- `config.js` : adresse et clé publique du projet Supabase.
- `supabase.sql` : tables et fonctions à exécuter une fois dans Supabase.
- `src/` et `build.py` : sources, `python build.py web` reconstruit `index.html`.
