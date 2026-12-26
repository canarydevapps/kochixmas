# Big DJ stage: your own songs, pictures and videos

**Only add files you have the rights to play** (your own tracks, songs you have
licensed, royalty-free music). Film songs, posters and movie stills are
copyrighted, so nothing is bundled with the project.

While `playlist.json` is empty the stage plays its **own original DJ set**: six
synthesised tracks with chenda, thavil and ilathalam over an EDM kick, with
builds, drops, CO2 jets, confetti and crowd cheers, and the LED wall shows
"പുതുവത്സരാശംസകൾ / KOCHI · HAPPY NEW YEAR" on the drops and an original
"now playing" card (Malayalam + English title, Kerala festival artwork) for
every section.

## Add a song in 3 steps

**Step 1. Put the files in this folder.**
This folder is `public/media/dj/` (the one this README is in). Copy in:

- the song: an `.mp3`, `.m4a` or `.ogg` file (`.wav`, `.aac` and `.opus` work too);
- its cover picture: a `.jpg` or `.png` (wide, 1920 x 1080, looks best);
- optional: a short muted video loop, `.mp4`.

Give them short names with no spaces, for example `kochi-nights.mp3` and
`kochi-nights-cover.jpg`. Letters, numbers and `-` are safest.

**Step 2. Write the song into `playlist.json`.**
Open `playlist.json` (in this same folder) in Notepad or any text editor. It
starts out as:

```json
{
  "tracks": []
}
```

Replace it with this, changing the words in quotes to your song's details.
The file names must match the files from step 1 exactly:

```json
{
  "tracks": [
    {
      "title_ml": "കൊച്ചി രാവുകൾ",
      "title_en": "Kochi Nights",
      "artist": "Your Band",
      "audio": "kochi-nights.mp3",
      "image": "kochi-nights-cover.jpg"
    }
  ]
}
```

For more songs, add another `{ ... }` block after the first one, with a comma
between the blocks. Songs play in the order you list them. Type the Malayalam
title normally (or paste it from a document); it is shown exactly as typed.

**Step 3. Save, then reload the world.**
Save `playlist.json`, reload the page in the browser, press **Turn on sound**
(or **Tap to hear the DJ** at the stage) and walk up to the big stage. The LED
wall shows the cover full screen with a "now playing" strip: the Malayalam
title, the English title and the artist.

**If nothing changes:** the stage keeps playing its own original set when it
cannot use your list. Check that the file name in `"audio"` matches the file
exactly (including `.mp3` and capital letters), that every quote `"`, comma
and bracket is in place as in the example above, and reload the page.

Everyone in the world hears the same song at the same moment: the playlist runs
on the shared world clock, like a radio station, so someone arriving late joins
mid-song in time with everybody else.

## Fields

| field      | needed | what it is |
|------------|--------|------------|
| `audio`    | yes    | The song: `.mp3`, `.m4a`, `.aac`, `.ogg`, `.opus` or `.wav`. |
| `title_ml` | no     | The song's name in Malayalam, shown big on the wall. |
| `title_en` | no     | The song's name in English (or use `title`). Defaults to the file name. |
| `artist`   | no     | Who it is by, shown under the title. |
| `image` / `images` | no | One cover, or a list of up to 8 pictures (`.jpg`, `.png`, `.webp`, `.gif`, `.avif`); they change every 8 bars. |
| `video`    | no     | A short muted loop (`.mp4` or `.webm`, 10-30 s, 720p). Shown instead of the pictures. |
| `bpm`      | no     | The song's tempo (40-240). Lights, wall, DJ and crowd then hit exactly on its beat. Without it the stage follows the song's kick by ear. |
| `offset`   | no     | Seconds from the start of the file to the first beat, to line the beat up exactly. |

A song with no `image` or `video` gets a generated title card (a Kerala
festival motif with its title and artist).

Songs play in order, crossfade into each other (3 s) and loop back to the
start, on the shared world clock, so every visitor hears the same song at the
same second. A song file that is missing or will not play is skipped; if none
of them plays, the stage goes back to its own original set. A missing cover
shows a generated title card instead. Paths are inside this folder only
(subfolders are fine); web links are ignored, so everything stays local.
The music is louder the closer you are to the stage, and the mute button and
the Music slider apply.
