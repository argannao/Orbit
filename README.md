<p align="center"><img src="docs/images/banniere.png" alt="Orbit, gestion de projet d'équipe" width="100%"></p>

<p align="center">
  <a href="https://github.com/argannao/Orbit/releases/latest"><b>Télécharger Orbit</b></a> ·
  <a href="#1-installer-le-serveur">Installer le serveur</a> ·
  <a href="#2-créer-un-espace">Créer un espace</a> ·
  <a href="#6-utilisation">Utilisation</a>
</p>

# Orbit

Orbit est né avant une game jam de neuf jours. L'équipe se parlait sur Discord, une partie ne touchait jamais à GitHub, et il fallait quand même savoir qui bossait sur quoi, et si on allait finir à temps.

Il a grandi depuis. Aujourd'hui il sert aussi bien pour un week-end de jam que pour un projet de six mois. Chaque membre installe l'appli, rejoint l'espace de l'équipe avec un code, et tout le monde voit le même tableau en direct.

<p align="center"><img src="docs/images/bord.png" alt="Le bord de mission : jour en cours, temps restant, progression par phase et par classe" width="100%"></p>

## Ce que fait Orbit

### Chacun sait ce qu'il a à faire

Chaque membre a une ou plusieurs **classes** (programmation, graphisme, son, game design, ou celles que vous inventez). L'écran *Mes tâches* montre ses tâches, celles qu'il peut prendre dans ses classes, et un bouton pour avancer d'une étape. Pas besoin de fouiller le tableau entier.

<p align="center"><img src="docs/images/mes-taches.png" alt="Mes tâches : la classe du membre, ses tâches actives et les tâches libres" width="100%"></p>

### Le planning tient sur un écran

Le projet est découpé en phases. Les tâches s'affichent sur une frise avec la ligne « maintenant », par jour pour une jam, par semaine ou par tranche de 30 jours pour un projet long. Une tâche dont la date est passée se hachure en orange : impossible de la rater.

<p align="center"><img src="docs/images/planning.png" alt="Planning par phases avec la ligne du jour" width="100%"></p>

### On voit qui est débordé

La grille *Équipe* croise les membres et les jours. On repère d'un coup d'œil celui qui a trois tâches sur la même journée, et celle qui n'a rien de prévu jeudi.

<p align="center"><img src="docs/images/equipe.png" alt="Charge de l'équipe : grille membres par jours" width="100%"></p>

### Les fichiers partent sur GitHub depuis la tâche

Pensé pour ceux qui travaillent dans Blender, Aseprite ou un séquenceur plutôt que dans un terminal. On glisse son `.fbx`, sa texture ou son son dans la tâche, et Orbit crée le commit au nom de la personne, avec le numéro de la tâche. Pas de terminal, pas de Git à installer. Les gros fichiers passent par Git LFS.

Dans l'autre sens, chaque push du repo revient dans Orbit. Écrire `#12` dans un message de commit le range dans la tâche 12, et `fix #12` la passe en « À vérifier ».

<p align="center"><img src="docs/images/fichiers.png" alt="Section Fichiers d'une tâche : glisser-déposer, dossier du repo, envoi sur GitHub" width="100%"></p>

### Un serveur, plusieurs projets

Un même serveur héberge autant d'espaces que vous voulez. On en crée un depuis l'appli : nom, type de projet, début, durée ou deadline, lien GitHub. Orbit donne alors un code à partager avec l'équipe.

<p align="center"><img src="docs/images/creer-espace.png" alt="Création d'un espace : serveur, nom, type, dates, lien GitHub" width="80%"></p>

### Les mises à jour arrivent toutes seules

L'appli surveille les releases de ce repo. Une nouvelle version se télécharge en arrière-plan, puis Orbit propose de redémarrer. La version installée est toujours écrite en bas à droite.

<p align="center"><img src="docs/images/mise-a-jour.png" alt="Fenêtre de mise à jour avec la progression du téléchargement" width="45%"></p>

## Comment ça marche

<p align="center"><img src="docs/images/fonctionnement.png" alt="Schéma : appli sur chaque PC, serveur Orbit, GitHub et Discord" width="100%"></p>

Le serveur est léger : chez nous il tourne sur une carte Arduino UNO Q, derrière un tunnel Cloudflare, à côté d'autres services. Un mini PC, un Raspberry Pi ou n'importe quelle machine Linux avec Docker fera l'affaire.

Orbit n'utilise aucune IA et ne génère rien. Tout ce qu'il affiche vient de l'équipe ou de GitHub.

## En bref

| | |
|---|---|
| **Appli** | Windows et Linux, mise à jour automatique |
| **Serveur** | Node.js dans Docker, un fichier JSON par espace |
| **Synchro** | WebSocket, temps réel |
| **GitHub** | webhook pour les push, envoi de fichiers par compte (Device Flow), Git LFS |
| **Discord** | annonces optionnelles, réglables par espace |

```
Orbit/
├── server/      serveur Node.js (WebSocket + API + webhook GitHub)
├── ui/          interface (HTML/CSS/JS, sans framework), utilisée par l'appli et le navigateur
├── desktop/     coque Electron, connexion GitHub, configuration des installeurs
├── docs/images/ captures de cette page
├── Dockerfile, docker-compose.yml, .env.example
└── .github/workflows/build-desktop.yml   construit les installeurs et les attache aux releases
```

---

## 1. Installer le serveur

```bash
git clone https://github.com/argannao/Orbit.git orbit && cd orbit
cp .env.example .env        # puis remplis ADMIN_CODE et GITHUB_SECRET
docker compose up -d --build
curl http://localhost:8787/health   # → {"ok":true,"app":"orbit",...}
```

| Variable | Rôle |
|---|---|
| `ADMIN_CODE` | Autorise la création d'espaces. À garder pour toi (ou pour les chefs de projet). Vide = création désactivée. |
| `GITHUB_SECRET` | Secret des webhooks GitHub, le même pour tous les repos branchés sur ce serveur. |
| `DISCORD_WEBHOOK_URL` | Optionnel. Salon Discord par défaut pour les espaces qui n'ont pas configuré le leur. |

Les données sont dans le volume Docker `orbit-data`, un fichier par espace dans `/data/spaces/`. Sauvegarde : `docker cp orbit:/data ./sauvegarde-orbit`.

Mise à jour du serveur : `git pull && docker compose up -d --build`.

### Accès depuis l'extérieur (reverse proxy)

Les coéquipiers doivent joindre le serveur depuis chez eux, et GitHub doit pouvoir appeler le webhook. Mets un sous-domaine en HTTPS devant le port 8787, **avec le WebSocket autorisé**. Exemple Caddy :

```
orbit.mondomaine.fr {
    reverse_proxy localhost:8787
}
```

Avec Nginx Proxy Manager : Proxy Host → `localhost:8787`, coche **Websockets Support** et un certificat SSL.

L'interface est aussi accessible dans un navigateur à l'adresse du serveur, pratique pour quelqu'un qui ne veut rien installer.

## 2. Créer un espace

Dans l'appli, écran de connexion → **Créer un espace** :

- adresse du serveur et `ADMIN_CODE` ;
- nom du projet et type : **Game jam**, **Projet logiciel** ou **Vide** (le type pré-remplit les classes et découpe les phases sur la durée) ;
- **début**, **durée en jours** ou **deadline** (les deux restent synchronisées) ;
- lien GitHub du projet (optionnel, modifiable ensuite).

Orbit affiche alors le **code de l'espace** (`ABCD-EFGH-JKLM`) à donner à l'équipe. Les autres membres choisissent **Rejoindre un espace** avec l'adresse du serveur et ce code. Le code reste visible dans *Réglages → Espace & connexion*.

Les espaces déjà utilisés sur un ordinateur apparaissent dans « Espaces récents » pour s'y reconnecter en un clic.

## 3. Brancher un repo GitHub

Sur le repo du projet : *Settings → Webhooks → Add webhook*

- **Payload URL** : `https://orbit.mondomaine.fr/github/webhook`
- **Content type** : `application/json` (le format formulaire marche aussi)
- **Secret** : la valeur de `GITHUB_SECRET`
- **Events** : *Just the push event*

Le serveur envoie chaque push vers l'espace dont le **lien GitHub** (Réglages → Projet) correspond à ce repo. Plusieurs projets peuvent donc partager le même serveur et la même URL de webhook.

### Convention de commits

| Message | Effet |
|---|---|
| `Ajout du saut #4` | Le commit est relié à la tâche 4 (visible dans la tâche et l'activité). |
| `fix #4 collision du saut` | Relié **et** la tâche passe en « À vérifier ». |
| Aussi reconnus | `fixes`, `closes`, `resolves`, `termine`, `fini` suivis de `#n` |

## 4. Envoyer des fichiers depuis l'appli (modèles 3D, textures, sons…)

Pour les logiciels qui n'ont pas d'intégration Git (Blender, Aseprite, Substance, un séquenceur…), chaque membre envoie ses exports directement dans le repo depuis la tâche concernée.

1. Bouton **Connecter GitHub** (barre latérale) : Orbit affiche un code et ouvre GitHub dans le navigateur, on entre le code et on valide. Le jeton est chiffré sur le PC (trousseau du système) et ne passe jamais par le serveur Orbit.
2. Dans une tâche, section **Fichiers** : glisser-déposer ses fichiers, choisir le dossier du repo (retenu par classe), un message facultatif, et éventuellement « Passer la tâche en À vérifier ».
3. Orbit crée **un commit au nom de la personne**, avec `#12` dans le message. Le webhook le relie ensuite à la tâche, où les fichiers apparaissent avec un lien vers GitHub.

Chaque membre doit avoir le droit d'écrire sur le repo (collaborateur, ou membre de l'organisation).

**Gros fichiers : Git LFS.** GitHub refuse les fichiers de plus de 100 Mo et un repo plein de binaires devient lent. Le bouton **Activer LFS** (compte GitHub ou section Fichiers) ajoute au `.gitattributes` les formats courants (`.fbx`, `.blend`, `.obj`, `.glb`, `.psd`, `.wav`, `.zip`…). Ensuite, ces fichiers passent par le stockage LFS de GitHub, dont le quota gratuit est limité. Sans LFS, Orbit bloque les fichiers de plus de 50 Mo.

### Configuration (une fois, par le mainteneur d'Orbit)

La connexion utilise une *OAuth App* GitHub avec le **Device Flow** :

1. GitHub → *Settings → Developer settings → OAuth Apps → New OAuth App*.
2. Nom `Orbit`, Homepage `https://github.com/argannao/Orbit`, Callback URL identique (non utilisée).
3. Après création, coche **Enable Device Flow** et enregistre.
4. Copie le **Client ID** dans `GITHUB_CLIENT_ID` en haut de `desktop/main.js`. Ce n'est pas un secret : aucun *client secret* n'est utilisé.

## 5. Installer l'appli de bureau

Sur la page **Releases** du repo :

- **Windows** : `Orbit-Setup-x.y.z.exe` (recommandé, se met à jour tout seul), ou le zip portable `Orbit-x.y.z-win.zip`.
- **Linux** : `Orbit-x.y.z.AppImage` (recommandé, se met à jour tout seul ; `chmod +x` puis double-clic), ou `sudo apt install ./orbit_x.y.z_amd64.deb`.

L'appli n'est pas encore signée : Windows peut afficher « Windows a protégé votre ordinateur » → *Informations complémentaires* → *Exécuter quand même*. Ce message vient de SmartScreen, pas d'un virus : il apparaît pour tout programme sans signature numérique.

Côté build, l'exécutable Windows porte ses métadonnées (nom, éditeur, version, copyright), s'installe sans droits administrateur, et les options Electron sensibles (exécution en mode Node, options d'inspection, `NODE_OPTIONS`) sont désactivées.

### Mises à jour automatiques

La version installée est affichée en bas à droite de l'appli. Un clic dessus lance une recherche de mise à jour.

L'installeur Windows et l'AppImage vérifient au lancement (puis toutes les 30 minutes) s'il existe une release plus récente. Elle se télécharge en arrière-plan avec une fenêtre de progression, puis Orbit propose de redémarrer (ou l'installe à la prochaine fermeture). Le zip portable et le `.deb` signalent la nouvelle version avec un lien de téléchargement, mais se remplacent à la main.

Pour publier une mise à jour :

1. Augmente `"version"` dans `desktop/package.json` (ex. `1.1.1`) et pousse sur `main`.
2. Sur GitHub, crée une release avec le tag correspondant (`v1.1.1`). Le workflow construit et attache les fichiers, y compris les `latest*.yml` dont la mise à jour automatique a besoin.

Le tag doit correspondre à la version du `package.json`, sinon les applis installées ne verront pas la mise à jour. Si besoin, le workflow se relance à la main : *Actions → Build desktop → Run workflow*, avec le tag de la release à compléter.

## 6. Utilisation

1. **Réglages → Projet** : nom, description, début, durée ou deadline, lien GitHub, webhook Discord.
2. **Réglages → Phases** : les grandes étapes, avec leurs dates.
3. **Réglages → Classes** : les rôles (Programmation, Graphisme, Développement, Tests…). Chaque membre peut en avoir plusieurs, et en créer une nouvelle directement depuis son profil.
4. Créer les tâches avec leur classe, leurs dates et leurs sous-tâches.
5. Chacun ouvre **Mes tâches** : ses tâches, les tâches libres de sa classe (« Je prends »), et un bouton pour avancer le statut.

Vues : **Bord** (jour, temps restant, progression par phase et par classe, retards), **Tableau** (glisser-déposer), **Planning** (Gantt avec la ligne « maintenant »), **Équipe** (qui est chargé quand), **Activité** (commits et changements). Le planning et la grille d'équipe s'affichent par jour pour un projet d'un mois maximum, par semaine jusqu'à 5 mois, puis par tranches de 30 jours.

Une tâche est **en retard** quand sa date de fin est passée et qu'elle n'est pas terminée.

## 7. Développer / reconstruire

```bash
# serveur en local
cd server && npm install && ADMIN_CODE=test node server.js

# appli de bureau en mode dev (copie ../ui puis lance Electron)
cd desktop && npm install && npm start

# paquets
npm run dist:linux          # AppImage + deb
npm run dist:win            # zip portable (pas besoin de Windows)
npm run dist:win-ci         # installeur + zip, comme sur GitHub (sous Windows)
```

### API

| Route | Rôle |
|---|---|
| `GET /api/info` | État du serveur, création d'espaces possible ou non |
| `POST /api/spaces` | Crée un espace : `{adminCode, name, template, start, end, days, repo}` → `{id, code}` |
| `WS /ws?code=CODE` | Rejoint un espace : reçoit l'état complet (`{type:"state"}`) et envoie des opérations (`task.put`, `task.del`, `member.put`, `member.del`, `class.put`, `class.del`, `project.put`) |
| `POST /github/webhook` | Webhook GitHub (`push`), routé vers les espaces dont le repo correspond |

### Passage de la 1.0 à la 1.1

Au premier démarrage, le serveur 1.1 transforme l'ancien `state.json` en espace. Si `TEAM_CODE` est encore défini dans le `.env`, il devient le code de cet espace ; sinon un code est généré et affiché dans les logs (`docker logs orbit`). Pense à ajouter `ADMIN_CODE` au `.env`.
