# Filigrane Local (PWA)

Application web installable (**Mac, Android et iPhone**) pour appliquer un filigrane en quinconce sur vos images et PDF — **100 % localement**, sans aucun serveur ni envoi de fichiers sur Internet.

## Fonctionnalités

- **Tous formats** : `JPEG`, `PNG`, `WebP`, `HEIC` (photos iPhone), et `PDF` multi-pages.
- **Prévisualisation en direct** : aperçu instantané à 60 fps + bouton *Original / Aperçu* pour comparer avant/après.
- **Texte & modèles rapides** : texte libre, modèles pré-enregistrés (Copie exclusive, Dossier location, Banque, Assurance, Candidature / RH, Administration) et ajout automatique de la date du jour.
- **Réglages complets** : couleur (palettes + sélecteur libre), opacité, inclinaison, taille du texte, espacement des lignes, épaisseur.
- **Sécurité anti-suppression** : mode *Aplatir le PDF* activé par défaut (fusionne le filigrane dans l’image de chaque page pour empêcher son retrait avec un éditeur PDF).
- **Multi-fichiers & fusion** : importez par exemple recto + verso d’une pièce d’identité et fusionnez tout en **1 seul PDF filigrané**.
- **100 % hors-ligne** : Service Worker + workers PDF/HEIC embarqués localement (utilisable même en mode avion).

## Lancer en local sur Mac

```bash
npm install
npm run dev
```

Pour générer la version de production (dossier `dist/`) :

```bash
npm run build
npm run preview
```

## Partager gratuitement à un ami sur iPhone (sans licence Apple à 99 €/an)

Comme l’application est purement statique (aucun backend), vous pouvez l’héberger gratuitement en 2 minutes :

- **Netlify Drop / Cloudflare Pages (recommandé)** : déposez le dossier `dist/` sur [app.netlify.com/drop](https://app.netlify.com/drop) ou connectez le dépôt sur Cloudflare Pages — les en-têtes de sécurité HTTP définis dans `public/_headers` (`frame-ancestors 'none'`, `X-Frame-Options`, `COOP`, `CORP`, `Permissions-Policy`) y sont appliqués nativement.
- **GitHub Pages** : poussez ce dépôt (`.gitignore` exclut `data/` ainsi que `permis*.pdf` pour protéger vos documents personnels de test) et déployez le dossier `dist/`. Note : GitHub Pages n’applique pas `public/_headers` ; la protection repose alors sur la balise `<meta http-equiv="Content-Security-Policy">` et le garde-fou anti-iframe côté client.

Une fois le lien ouvert sur l’appareil :
- **iPhone / iPad (Safari)** : *Partager* → *Sur l’écran d’accueil* → *Ajouter*.
- **Android (Chrome)** : menu *⋮* → *Installer l’application*.
- **Mac (Safari)** : *Fichier* → *Ajouter au Dock…*
