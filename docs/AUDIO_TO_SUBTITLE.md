# Audio to Subtitle

This feature converts an audio file into timeline subtitles.

## Entry points

- `Video Editor` toolbar: `Audio -> Subs`
- Audio clip right-click menu: `Transcribe to Subtitles`

Both entry points write subtitles to the active subtitle track (existing cues on that track are replaced).

## Transcription engine

Subtitle transcription now runs in local-only mode using Whisper ASR.

## Local requirements

Local transcription uses `transformers` ASR pipeline and lazily loads the model on first use.

- Optional model override:
  - `LOCAL_ASR_MODEL=openai/whisper-small`

## Smoke test

1. Open any project in `Video Editor`.
2. Create or ensure at least one subtitle track exists.
3. Click `Audio -> Subs`, select an audio file, and confirm subtitle cues appear.
4. Right-click an audio clip, click `Transcribe to Subtitles`, and confirm timing aligns with the clip range.
5. Click `Export SRT` and verify exported subtitle text/timestamps.
