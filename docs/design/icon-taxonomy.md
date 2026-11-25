# Icons for how u liking?

This is the vocabulary for the beta. A destination, an action, and a template tag have different jobs. The same job gets the same glyph across screens. Text carries the meaning in both appearances and at large text sizes.

| Family | Meaning and placement |
| --- | --- |
| Navigation | Home, New round, Profile and the top-right Notifications bell identify destinations. Back and Forward follow reading direction. |
| Account and library | History, Templates, Friends, Groups, Settings and Privacy identify rows. Selection and confirmation use familiar check marks. |
| Actions and states | Search, share, edit, reorder, crop, choose a photo, show or hide, and overflow use one outline family. A check, radio, or switch reports selection. Destructive actions retain their text label. |
| Ratings | Five identical stars form a cumulative input. The ballot also offers an independent zero. Unanswered starts with no selection. Aggregates use a labeled numeric scale. |
| Template topics | The directory supplies the tag ID, label, group, availability and order. Artwork is keyed to the stable ID. New or retired IDs can use the general tag glyph. |
| Posters | The cassette, pizza, dice and sticker star belong to illustrated covers and celebrations. They do not stand in for navigation buttons or field labels. |

## Template topics

| Directory group | Tag and glyph |
| --- | --- |
| Activity | Karaoke · microphone, Games · die, Gym · dumbbell, Cooking · saucepan, Food · fork and knife, Brunch · coffee cup |
| Company | Friends · two people, Family · people of different heights, Couples · heart, Teammates · jersey |
| Occasion or setting | Daytime · sun, Night · crescent, Outdoors · mountains, At home · house, Celebration · party popper |

## Editing and delivery

[Open the editable SVG artboard](assets/ui-icons.svg). Each named group holds a 24-unit glyph. Keep the rounded caps and joins, the two-unit stroke and generous interior spaces. Reuse existing artwork for shared meanings such as Friends and At home. Save path edits and run `python3 scripts/export-ui-icons.py` from the repository root. The exporter updates the path data used by the native SVG component and the original gallery icons. Device and mock choose ink, muted and action colors from the surrounding surface. The rating control adds a contrasting outline around the yellow fill. Text labels and control states supply accessible names. Decorative SVGs stay out of the accessibility tree.

The [directory seed](../../db-migrations/src/main/resources/db/migration/V38__template_directory.sql) defines the initial topics. When the directory adds a tag, check the existing vocabulary before commissioning another glyph.

On November 26 the artboard, native JSON and gallery data matched across all 56 glyphs. The 15 template topics reuse that vocabulary. A TypeScript check restricted to the mapped icon names passed for current callers. The production component still accepts additional Ionicons names and falls back to a font glyph for them. The beta checklist tracks closing that gap so a new screen cannot silently introduce a different drawing. The decorative poster stickers remain illustrations. [Native renderer](../../apps/mobile/src/components/gallery-icon.tsx) · [Follow-up](../../TODO.md#mobile-presentation-follow-up)

## Launcher mark

Edit the question mark and its star as two named paths on a transparent 1024-unit artboard. The launcher has a filled silhouette that stays recognizable at a small size. Navigation and action glyphs retain the thinner outline needed beside text. [Editable launcher SVG](assets/app-mark.svg) · [Launcher comparison at 48 and 24 pixels](app-icon-review.png)

The current app package uses raster artwork. The new master was traced from the existing launcher. At 1024 pixels its dark silhouette has 99.3% overlap with the original, measured as intersection over union. The current Android background is warm gold, `#FFD451`. The proposal uses the app’s light-theme accent, `#FFE600`. Android supplies the colors for a themed icon.

From the repository root, with Python 3 and librsvg’s `rsvg-convert` installed, render into a new directory. The default is warm gold. To compare the brighter proposal, pass its color explicitly.

```sh
python3 scripts/export-app-icon.py /tmp/howuliking-gold
python3 scripts/export-app-icon.py /tmp/howuliking-yellow --background '#FFE600'
```

| Export | Intended use |
| --- | --- |
| `app-icon.png` | Opaque 1024 × 1024 square for the app’s current Expo icon configuration |
| `google-play-icon.png` | Opaque 512 × 512 store listing artwork |
| `adaptive-icon.png` | Transparent 1024 × 1024 Android foreground, paired with the selected background in Expo |
| `monochrome-icon.png` | Same inset and alpha silhouette, ready for Android’s themed launcher |

The adaptive and monochrome exports have a maximum ink radius of 28.5 dp on Android’s 108 dp layer, inside the 33 dp safe radius. Launcher masks belong to the OS. The comparison uses illustrative masks and a sample device tint. When adopting the exports, copy each file to its delivery location, set `android.adaptiveIcon.backgroundColor` and `monochromeImage`, and check the installed Android launcher. [Expo launcher configuration](https://docs.expo.dev/develop/user-interface/splash-screen-and-app-icon/#app-icon) · [Android adaptive icon sizing](https://developer.android.com/develop/ui/compose/system/icon_design_adaptive)
