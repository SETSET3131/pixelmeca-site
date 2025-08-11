# PixelMécanique — Pack Netlify (réparé + cache)

## Déploiement (Netlify)
1. Crée un site sur Netlify (ou ouvre le tien).
2. Glisse-dépose le contenu de ce ZIP (ou pousse via Git).
3. Aucune commande de build n'est nécessaire (site statique + fonctions).
4. Netlify va exposer l'API à `/api/getFeeds`.

## Dépendances (installées par Netlify)
- `rss-parser` (déclaré dans package.json). Node >= 18 (fetch natif).

## Fonction serverless
- Fichier : `netlify/functions/getFeeds.js`
- Lit `netlify/functions/feeds.json` (copie fiable du fichier de racine).
- Cache en mémoire 5 minutes (paramétrable via `CACHE_TTL_MS`).
- Mode debug : `/api/getFeeds?debug=1` retourne `debug.feedsTried` et `debug.errors`.

## Tester
- Ouvre `/actu.html`.
- Si rien ne s’affiche, regarde `/api/getFeeds?limit=10&debug=1` pour voir le diagnostic.