# The brand's map styles for the panel

The panel draws raster tiles, which come already painted by Mapbox. The brand's
colours (night blue in the dark theme) and "La Habana" need two styles saved in
the TriciGo account of Mapbox Studio. Until they are set, the panel draws
Mapbox's own `light-v11` and `dark-v11`: nothing breaks.

The two files are those styles with the colours of `mapBasePaint`
(`packages/utils/src/mapBrand.ts`, TG-8) and the names in Spanish. A place
without a Spanish name keeps its own.

## Put them in use

1. In [Mapbox Studio](https://studio.mapbox.com/), with the account that owns
   the public token of the panel: **Upload style**, next to *New style*, and
   pick `tricigo-panel-claro.json`. Repeat with `tricigo-panel-oscuro.json`.
2. Open each one and press **Publish**. They can stay private: the token is of
   the same account.
3. In each one, **Share** → copy the *Style URL*
   (`mapbox://styles/<account>/<id>`).
4. In GitHub, *Settings → Secrets and variables → Actions → Variables*, create:
   - `NEXT_PUBLIC_MAPBOX_PANEL_STYLE_LIGHT` with the URL of *claro*;
   - `NEXT_PUBLIC_MAPBOX_PANEL_STYLE_DARK` with the URL of *oscuro*.
5. Run **Deploy Admin** from `master`.

A style URL is not a secret. A value that is not a style URL is ignored and the
panel keeps Mapbox's own. To go back, delete the variables and deploy again.

A later change to a published style can take up to 12 hours to reach the panel.
