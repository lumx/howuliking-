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
| Company | Friends · two people, Family · people of different heights, Couples · heart, Teammates · jersey, Coworkers · briefcase |
| Food & drink | Brunch · cup and saucer, Coffee · takeaway cup, Cooking · saucepan, Drinks · cocktail glass, Food · fork and knife |
| Games & entertainment | Games · die, Karaoke · microphone, Movies · clapperboard, Music · musical notes, Trivia · question bubble |
| Occasion | Birthday · cake, Celebration · party popper, Date night · heart and sparkle |
| Setting | At home · house, Outdoors · mountains, Restaurant · serving dome |
| Sports & fitness | Gym · dumbbell, Sports · ball, Walking · walking figure |
| Time of day | Daytime · sun, Night · crescent |

## Editing and delivery

Every app-owned graphic has an editable SVG master in [mobile assets](../../apps/mobile/assets/vectors). Preserve the viewBox, named layers and editable paths, shapes or text. Embedding a bitmap inside an SVG defeats resolution independence. Photography and screenshots keep their image formats. Launcher and store submissions use generated exports at the platform’s required dimensions.

| Artwork | Edit here | Delivery |
| --- | --- | --- |
| Navigation, action and template topic glyphs | [Named glyph artboard](../../apps/mobile/assets/vectors/ui-icons.svg) | The native path registry and gallery registry use the same outlines. |
| Poster and celebration stickers | [Star](../../apps/mobile/assets/vectors/star.svg), [cassette](../../apps/mobile/assets/vectors/tape.svg), [pizza](../../apps/mobile/assets/vectors/pizza.svg), [dice](../../apps/mobile/assets/vectors/dice.svg), [New round rating card](../../apps/mobile/assets/vectors/new-round-sticker.svg) | Expo draws the SVG layers at the displayed size. The gallery uses the same SVGs in its generated stylesheet. |
| Section banners | [Friends](../../apps/mobile/assets/vectors/friend-sticker.svg), [Groups](../../apps/mobile/assets/vectors/group-sticker.svg), [Notifications](../../apps/mobile/assets/vectors/bell-sticker.svg) | Haptic feedback uses the vibrating phone from the glyph artboard. Host and voter results use the star sticker. |
| Template rankings | [Gold](../../apps/mobile/assets/vectors/gold-medal.svg), [silver](../../apps/mobile/assets/vectors/silver-medal.svg), [bronze](../../apps/mobile/assets/vectors/bronze-medal.svg) | Each medal carries its rank as a numeral. The row also announces the rank and measured use count. |
| Poster texture | [Halftone dots](../../apps/mobile/assets/vectors/poster-halftone.svg) | The gallery uses the SVG. Native draws a shared transparent PNG to avoid recompositing the pattern and mask on every poster. |
| App and store icon | [Question mark and star](../../apps/mobile/assets/vectors/app-mark.svg) | One master produces the four launcher and Play icon exports below. |
| Play feature graphic | [Editable banner](../../apps/mobile/assets/vectors/google-play-feature.svg) | Run `rsvg-convert apps/mobile/assets/vectors/google-play-feature.svg -o apps/mobile/store/artwork/google-play-feature.png` for the 1024 × 500 listing. |

After editing a glyph, sticker or texture, run `python3 scripts/export-ui-icons.py` from the repository root. Commit the master and its generated files together. The repository check runs `python3 scripts/export-ui-icons.py --check` to catch stale files and embedded bitmap layers. The gallery’s local stylesheet embeds the SVGs so the design folder still works when copied on its own.

After changing the halftone master, regenerate its native texture from the repository root.

```sh
magick -background none -density 192 RSVG:apps/mobile/assets/vectors/poster-halftone.svg -strip -define png:compression-level=9 PNG32:apps/mobile/assets/poster-halftone.png
```

[Open the editable SVG artboard](../../apps/mobile/assets/vectors/ui-icons.svg). Each named group holds a 24-unit glyph. Keep the rounded caps and joins, the two-unit stroke and generous interior spaces. Reuse existing artwork for shared meanings such as Friends and At home. Device and mock choose ink, muted and action colors from the surrounding surface. The rating control adds a contrasting outline around the yellow fill. Text labels and control states supply accessible names. Decorative SVGs stay out of the accessibility tree.

The [directory seed](../../db-migrations/src/main/resources/db/migration/V38__template_directory.sql) and [beta tag expansion](../../db-migrations/src/main/resources/db/migration/V54__expand_template_tags.sql) define the topics. When the directory adds a tag, check the existing vocabulary before commissioning another glyph.

`GalleryIcon` accepts only the mapped `GalleryIconName` union; an isolated TypeScript check assigning `not-a-gallery-icon` to that type failed with `TS2322`, as intended. Add a name by editing the SVG source, regenerating both registries, and mapping the name before using it in a screen. [Native renderer](../../apps/mobile/src/design-system/icons/gallery-icon.tsx)

## Launcher mark

Edit the question mark and its star as two named paths on a transparent 1024-unit artboard. The launcher has a filled silhouette that stays recognizable at a small size. Navigation and action glyphs retain the thinner outline needed beside text. [Editable launcher SVG](../../apps/mobile/assets/vectors/app-mark.svg) · [Launcher comparison at 48 and 24 pixels](app-icon-review.png)

The approved background is the app’s yellow, `#FFE600`. One SVG generates the opaque app and Play icons, the inset adaptive foreground and the white-on-transparent monochrome foreground. Expo supplies the yellow adaptive background and Android supplies the themed palette. The new master was traced from the existing launcher; at 1024 pixels its dark silhouette has 99.3% overlap with the original, measured as intersection over union.

From the repository root, with Python 3 and librsvg’s `rsvg-convert` installed, regenerate the complete launcher delivery into a disposable directory. Keep the background argument explicit so the release color cannot drift with a script default.

```sh
python3 scripts/export-app-icon.py /tmp/howuliking-icons --background '#FFE600'
cmp /tmp/howuliking-icons/app-icon.png apps/mobile/assets/app-icon.png
cmp /tmp/howuliking-icons/google-play-icon.png apps/mobile/store/artwork/google-play-icon.png
cmp /tmp/howuliking-icons/adaptive-icon.png apps/mobile/assets/adaptive-icon.png
cmp /tmp/howuliking-icons/monochrome-icon.png apps/mobile/assets/monochrome-icon.png
```

A successful comparison prints nothing. After editing the SVG, regenerate all four files and review them together.

| Export | Intended use |
| --- | --- |
| `app-icon.png` | Opaque 1024 × 1024 square for the app’s current Expo icon configuration |
| `google-play-icon.png` | Opaque 512 × 512 store listing artwork |
| `adaptive-icon.png` | Transparent 1024 × 1024 Android foreground, paired with the selected background in Expo |
| `monochrome-icon.png` | Same inset and alpha silhouette, ready for Android’s themed launcher |

The adaptive and monochrome exports have a maximum ink radius of 28.5 dp on Android’s 108 dp layer, inside the 33 dp safe radius. Launcher masks and themed-icon tint belong to the OS. The comparison uses illustrative masks and a sample device tint. When changing the launcher, keep the four destination paths and Expo’s adaptive background/monochrome references aligned, then check the installed Android launcher in the release verification owned by the mobile build workflow. [Expo launcher configuration](https://docs.expo.dev/develop/user-interface/splash-screen-and-app-icon/#app-icon) · [Android adaptive icon sizing](https://developer.android.com/develop/ui/compose/system/icon_design_adaptive)
