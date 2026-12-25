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

1. Copy the song and its cover into this folder (`public/media/dj/`). Use
   simple names without spaces, for example:

   ```
   public/media/dj/kochi-nights.mp3        the song
   public/media/dj/kochi-nights-cover.jpg  its cover image (1920 x 1080 is ideal)
   public/media/dj/kochi-nights-loop.mp4   optional: a short muted video loop
   ```

2. List it in `playlist.json` (one `{ ... }` block per song, in play order):

   ```json
   {
     "tracks": [
       {
         "title_ml": "കൊച്ചി രാവുകൾ",
         "title_en": "Kochi Nights",
         "artist": "Your Band",
         "audio": "kochi-nights.mp3",
         "image": "kochi-nights-cover.jpg",
         "video": "kochi-nights-loop.mp4",
         "bpm": 128
       }
     ]
   }
   ```

3. Reload the page, press **Turn on sound** (or **Tap to hear the DJ** at the
   stage) and walk up to the stage. The big wall shows the cover (or video)
   full screen with a "Now playing" strip: the Malayalam and English title and
   the artist.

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
start. A file that will not load is skipped. Paths are inside this folder only
(subfolders are fine); web links are ignored, so everything stays local.
The music is louder the closer you are to the stage, and the mute button and
the Music slider apply.
