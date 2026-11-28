# Orbit

Outil de gestion de projet pour une équipe de game jam : qui fait quoi, dans quelle classe, où en est chaque tâche, et quels commits du jeu y sont liés.

- **Appli de bureau** (Windows, Linux) : bord de mission, mes tâches, tableau kanban, planning par phases, charge de l'équipe, activité.
- **Serveur de synchro** (Docker, sur le mini PC) : tout le monde voit les mêmes données en temps réel.
- **Lien GitHub** : chaque push sur le repo du jeu arrive dans l'appli, et `#12` dans un message de commit relie ce commit à la tâche 12.
- **Discord** (optionnel) : les tâches terminées et les push sont annoncés dans un salon.

Aucune IA n'est utilisée par l'outil : c'est un tableau de suivi, rien n'est généré.

```
orbit/
├── server/      serveur Node.js (WebSocket + webhook GitHub), données dans un fichier JSON
├── ui/          interface (HTML/CSS/JS, sans framework), utilisée par l'appli et le navigateur
├── desktop/     coque Electron + configuration des installeurs
├── Dockerfile, docker-compose.yml, .env.example
└── .github/workflows/build-desktop.yml   construit les installeurs sur GitHub
```

---

## 1. Installer le serveur sur le mini PC

```bash
git clone https://github.com/argannao/Orbit.git orbit && cd orbit
cp .env.example .env        # puis remplis TEAM_CODE et GITHUB_SECRET
docker compose up -d --build
curl http://localhost:8787/health   # → {"ok":true,...}
```

Variables du `.env` :

| Variable | Rôle |
|---|---|
| `TEAM_CODE` | Code que chaque membre tape à la première connexion. Mets quelque chose de long. |
| `GITHUB_SECRET` | Secret partagé avec le webhook GitHub (vérification de signature). |
| `DISCORD_WEBHOOK_URL` | Optionnel. Salon Discord → Modifier le salon → Intégrations → Webhooks → Copier l'URL. |

Les données sont dans le volume Docker `orbit-data` (`/data/state.json`). Pour une sauvegarde : `docker cp orbit:/data/state.json ./sauvegarde.json`.

### Accès depuis l'extérieur (reverse proxy)

Les coéquipiers doivent joindre le serveur depuis chez eux, et GitHub doit pouvoir appeler le webhook. Mets un sous-domaine en HTTPS devant le port 8787, avec le WebSocket autorisé. Exemple Caddy :

```
orbit.mondomaine.fr {
    reverse_proxy localhost:8787
}
```

Exemple Nginx Proxy Manager : nouveau Proxy Host → `localhost:8787`, coche **Websockets Support** et un certificat SSL.

Sans reverse proxy, l'appli marche aussi en réseau local (`http://IP-du-mini-pc:8787`), mais le webhook GitHub ne pourra pas arriver.

L'interface est aussi accessible dans un navigateur à l'adresse du serveur, pratique pour un coéquipier qui ne veut rien installer.

## 2. Brancher le repo GitHub du jeu

Sur le repo **du jeu** : *Settings → Webhooks → Add webhook*

- **Payload URL** : `https://orbit.mondomaine.fr/github/webhook`
- **Content type** : `application/json` (le format formulaire marche aussi)
- **Secret** : la valeur de `GITHUB_SECRET`
- **Events** : *Just the push event*

GitHub envoie un ping qui doit répondre en vert. Renseigne aussi l'URL du repo dans *Réglages → Projet* de l'appli (bouton « Ouvrir le repo »).

### Convention de commits pour l'équipe

| Message | Effet |
|---|---|
| `Ajout du saut #4` | Le commit est relié à la tâche 4 (visible dans la tâche et l'activité). |
| `fix #4 collision du saut` | Relié **et** la tâche passe en « À vérifier ». |
| Aussi reconnus | `fixes`, `closes`, `resolves`, `termine`, `fini` suivis de `#n` |

Le numéro de chaque tâche est affiché sur sa carte (`#4`).

## 3. Installer l'appli de bureau

- **Windows** : `Orbit-Setup-1.0.0.exe` (recommandé, se met à jour tout seul), ou le zip portable `Orbit-1.0.0-win.zip`.
- **Linux** : `Orbit-1.0.0.AppImage` (recommandé, se met à jour tout seul ; `chmod +x` puis double-clic), ou `sudo apt install ./orbit_1.0.0_amd64.deb`.

### Mises à jour automatiques

L'installeur Windows et l'AppImage Linux vérifient au lancement (puis toutes les 30 minutes) s'il existe une release plus récente sur GitHub. La nouvelle version se télécharge en arrière-plan, puis Orbit propose de redémarrer pour l'installer. Le zip portable et le `.deb` se mettent à jour à la main.

Pour publier une mise à jour :

1. Augmente `"version"` dans `desktop/package.json` (ex. `1.0.1`) et pousse sur `main`.
2. Sur GitHub, crée une release avec le tag correspondant (`v1.0.1`). Le workflow construit et attache les fichiers, y compris les `latest*.yml` dont la mise à jour automatique a besoin.

Le numéro du tag doit correspondre à la version du `package.json`, sinon les applis installées ne verront pas la mise à jour.

Au premier lancement : adresse du serveur + code d'équipe, puis « Qui es-tu ? » → choisir son profil ou se créer avec sa classe.

## 4. Utilisation pendant la jam

1. **Réglages → Projet** : nom du jeu, thème, date et heure de début, durée (9 jours), repo.
2. **Réglages → Phases** : découpage de la jam (par défaut prototype J1-2, production J3-6, polish J7-8, rendu J9).
3. **Réglages → Classes** : les rôles (Programmation, Graphisme, Son & musique, Game & level design…). Chaque membre en a une.
4. Créer les tâches avec leur classe, leurs jours de début/fin et leurs sous-tâches.
5. Chacun ouvre **Mes tâches** : ses tâches à lui, les tâches libres de sa classe (« Je prends »), et un bouton pour avancer le statut.

Vues : **Bord** (jour, temps restant, progression par phase et par classe, retards), **Tableau** (glisser-déposer entre colonnes), **Planning** (Gantt sur les 9 jours avec la ligne « maintenant »), **Équipe** (grille membres × jours : qui est chargé quand), **Activité** (commits et changements).

Une tâche est **en retard** quand son jour de fin est passé et qu'elle n'est pas terminée.

## 5. Développer / reconstruire

```bash
# serveur en local
cd server && npm install && TEAM_CODE=test node server.js

# appli de bureau en mode dev (copie ../ui puis lance Electron)
cd desktop && npm install && npm start

# paquets
npm run dist:linux          # AppImage + deb
npm run dist:win            # zip portable (pas besoin de Windows)
npm run dist:win-installer  # installeur .exe (à lancer sous Windows)
npm run dist:win-ci         # installeur + zip, comme sur GitHub
```

Le workflow `.github/workflows/build-desktop.yml` construit l'installeur Windows et les paquets Linux sur les machines de GitHub : pousse un tag (`git tag v1.0.1 && git push --tags`) et les fichiers apparaissent dans la release.

Protocole : le client ouvre `wss://…/ws?code=TEAM_CODE`, reçoit l'état complet (`{type:"state"}`), et envoie des opérations (`task.put`, `task.del`, `member.put`, `member.del`, `class.put`, `class.del`, `project.put`). Le serveur valide, enregistre et rediffuse l'état à tous.
